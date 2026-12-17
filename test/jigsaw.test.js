// Milestone 3, Puzzles part 3 (contract 6.6): Jigsaw — picture, rows, cols and rotation per age group, minimum time and
// moves, Sparks once per day, Featured bonus, the rules in the Sparks config, admin validation and picture upload.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const h = require('./helpers');
const { api, bearer } = h;
const P = require('../src/utils/puzzles');
const config = require('../src/config');
const { AGE_GROUP_KEYS } = require('../src/utils/ageGroup');
const { tx } = require('../src/db');
const { etDate } = require('../src/utils/time');

beforeEach(h.resetDb);
after(() => h.pool.end());

const KID = 'Bals/Balikas B';   // 8 years: 4 × 4, no rotation; puzzle reward 5
const sha = createHash('sha256').update('jigsaw').digest('hex');
const IMAGE = { path: `puzzles/${sha}.png`, sha256: sha, width: 1200, height: 900, size: 1000 };
let seq = 0;

const addPuzzle = ({ image = IMAGE, status = 'published', ageGroups = AGE_GROUP_KEYS, titles = true } = {}) => tx((c) => P.insertPuzzle(c, {
  type: 'jigsaw', ...(titles ? { titleEn: `Jigsaw ${++seq}`, titleGu: `જીગ્સૉ ${seq}` } : {}), ageGroups, content: P.parseContent('jigsaw', { image }) }, { status }));
const feature = (id) => h.query('REPLACE INTO featured_puzzles (featured_date, puzzle_id) VALUES (?,?)', [etDate(), id]);

async function family(ages = [8], email = 'parent@example.org') {
  const p = await h.parentLogin(email);
  const kids = [];
  for (const [i, a] of ages.entries()) {
    const r = await api().post('/api/v1/profiles').set(p.auth)
      .send({ username: `kid_${email.slice(0, 3)}_${i}`, avatarId: 2, dob: h.dobYearsAgo(a, 5), parentalConsent: true, pin: '1234' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const l = await api().post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    const s = await api().post('/api/v1/me/active-profile').set(bearer(l.body.accessToken)).send({ profileId: r.body.profile.id });
    kids.push({ id: r.body.profile.id, auth: bearer(s.body.accessToken) });
  }
  return { parent: p, kids };
}

const start = (k, id) => api().post(`/api/v1/puzzles/${id}/start`).set(k.auth);
const complete = (k, s, body) => api().post(`/api/v1/puzzle-sessions/${s}/complete`).set(k.auth).send({ durationSeconds: 200, hintsUsed: 0, moves: 60, ...body });
const age = (s, seconds = 200) => h.query('UPDATE puzzle_sessions SET created_at = UTC_TIMESTAMP() - INTERVAL ? SECOND WHERE id = ?', [seconds, s]);
const fails = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.error.code, code); };
async function started(k, id) {
  const r = await start(k, id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await age(r.body.sessionId);
  return r.body.sessionId;
}
async function play(k, id) {
  const r = await complete(k, await started(k, id));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

test('list and start: the picture, rows, cols and rotation of each age group', async () => {
  const id = await addPuzzle();
  const bare = await addPuzzle({ titles: false });
  await addPuzzle({ status: 'draft' });
  const { kids: [kid] } = await family();
  const l = await api().get('/api/v1/puzzles').set(kid.auth);
  const section = l.body.types.find((t) => t.type === 'jigsaw');
  assert.deepEqual([section.comingSoon, section.puzzles.map((p) => p.id).sort((a, b) => a - b)], [false, [id, bare]]);
  assert.deepEqual(section.puzzles.find((p) => p.id === bare).title, { en: null, gu: null }, 'titles are optional');

  const r = await start(kid, id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.puzzle.type, 'jigsaw');
  assert.deepEqual(r.body.content, {
    image: { url: `${config.publicBaseUrl}/media/${IMAGE.path}`, version: sha.slice(0, 16), width: 1200, height: 900 },
    width: 1200, height: 900, rows: 4, cols: 4, pieces: 16, rotation: false });

  const want = { Shishu: [3, 3, false], 'Bals/Balikas A': [3, 4, false], 'Bals/Balikas B': [4, 4, false], 'Bals/Balikas C': [5, 5, true],
    'Kishors/Kishoris': [6, 6, true], 'Yuvak/Yuvatis A': [7, 7, true], 'Yuvaks/Yuvatis B': [7, 7, true], Vadil: [5, 5, true] };
  assert.deepEqual(Object.keys(want), AGE_GROUP_KEYS);
  for (const [group, [rows, cols, rotation]] of Object.entries(want)) {
    await h.query('UPDATE profiles SET age_group_override = ? WHERE id = ?', [group, kid.id]);
    const { content } = (await start(kid, id)).body;
    assert.deepEqual([content.rows, content.cols, content.pieces, content.rotation], [rows, cols, rows * cols, rotation], group);
  }
});

test('complete: too fast, too few moves, then once; hints and moves are stored', async () => {
  const id = await addPuzzle();
  const { kids: [kid, sibling] } = await family([8, 8]);
  const s = await started(kid, id);
  // 16 pieces × 2 seconds = 32
  const fast = await complete(kid, s, { durationSeconds: 31 });
  fails(fast, 400, 'PUZZLE_TOO_FAST');
  assert.deepEqual(fast.body.error.details, { minSeconds: 32 });
  await age(s, 5);
  fails(await complete(kid, s), 400, 'PUZZLE_TOO_FAST');   // the server's clock
  await age(s, 40);
  // moves ≥ 15
  const few = await complete(kid, s, { durationSeconds: 32, moves: 14 });
  fails(few, 400, 'TOO_FEW_MOVES');
  assert.deepEqual(few.body.error.details, { minMoves: 15 });
  const none = await complete(kid, s, { moves: undefined });
  fails(none, 400, 'VALIDATION_ERROR');
  assert.equal(none.body.error.details[0].field, 'moves');
  for (const moves of [-1, 1.5, '20']) fails(await complete(kid, s, { moves }), 400, 'VALIDATION_ERROR');
  fails(await complete(sibling, s), 404, 'PUZZLE_SESSION_NOT_FOUND');
  fails(await api().post(`/api/v1/puzzle-sessions/${s}/hint`).set(kid.auth), 400, 'PUZZLE_TYPE_MISMATCH');   // the app gives the hints

  const r = await complete(kid, s, { durationSeconds: 32, moves: 15, hintsUsed: 3 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.puzzleId, r.body.sparksEarned, r.body.reason], [id, 5, null]);
  const row = (await h.query('SELECT moves, hints_used, duration_seconds FROM puzzle_sessions WHERE id = ?', [s]))[0];
  assert.deepEqual([row.moves, row.hints_used, row.duration_seconds], [15, 3, 32]);
  fails(await complete(kid, s), 409, 'PUZZLE_ALREADY_COMPLETED');
});

test('Sparks: once per puzzle and day, Featured bonus', async () => {
  const a = await addPuzzle();
  const b = await addPuzzle();
  await feature(b);
  const { kids: [kid] } = await family();
  const first = await play(kid, a);
  assert.deepEqual([first.sparksEarned, first.featuredBonus, first.reason], [5, 0, null]);
  const again = await play(kid, a);
  assert.deepEqual([again.sparksEarned, again.reason], [0, 'ALREADY_EARNED_TODAY']);
  const l = await api().get('/api/v1/puzzles').set(kid.auth);
  assert.deepEqual([l.body.featured.id, l.body.featured.type, l.body.featured.bonusSparks], [b, 'jigsaw', 10]);
  const f = await play(kid, b);
  assert.deepEqual([f.sparksEarned, f.featuredBonus], [15, 10]);
  assert.equal((await play(kid, b)).sparksEarned, 0);
  const txs = await h.query("SELECT amount, reference FROM sparks_transactions WHERE profile_id = ? AND type = 'puzzle' ORDER BY id", [kid.id]);
  assert.deepEqual(txs.map((t) => [Number(t.amount), t.reference]), [[5, `puzzle:${a}`], [15, `puzzle:${b}`]]);
});

test('Sparks config: seconds per piece, pieces and rotation per age group (partial, validated, audited, used)', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const URL = '/api/v1/admin/sparks/config';
  const put = (puzzleRules) => api().put(URL).set(A).send({ puzzleRules });
  for (const bad of [{ minSecondsPerPiece: 61 }, { minSecondsPerPiece: -1 }, { jigsawSessionMinutes: 9 }, { jigsawSessionMinutes: 1441 }, { jigsawSessionMinutes: null }, { jigsawPieces: {} }, { jigsawPieces: { [KID]: 13 } }, { jigsawPieces: { [KID]: 2 } }, { jigsawPieces: { [KID]: 110 } },
    { jigsawPieces: { 'Kishors/Kishoris A': 16 } }, { jigsawPieces: 16 }, { jigsawRotation: { [KID]: 1 } }, { jigsawRotation: {} }]) {
    fails(await put(bad), 400, 'VALIDATION_ERROR');
  }
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const before = await started(kid, id);   // 4 × 4, keeps its own grid

  const r = await put({ minSecondsPerPiece: 3, jigsawPieces: { [KID]: 20, Vadil: 25 }, jigsawRotation: { [KID]: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.puzzleRulesChanged, [{ rule: 'minSecondsPerPiece', from: 2, to: 3 },
    { rule: 'jigsawPieces', ageGroup: KID, from: 16, to: 20 }, { rule: 'jigsawRotation', ageGroup: KID, from: false, to: true }]);
  assert.deepEqual([r.body.puzzleRules.jigsawPieces[KID], r.body.puzzleRules.jigsawPieces.Shishu, r.body.puzzleRules.jigsawRotation[KID], r.body.puzzleRules.jigsawRotation.Shishu], [20, 9, true, false]);
  const log = await h.query("SELECT details FROM audit_log WHERE action = 'sparks.config_changed'");
  assert.equal(log.length, 1);
  assert.equal(P.fromJson(log[0].details).puzzleRules.length, 3);
  assert.deepEqual((await put({ jigsawRotation: { [KID]: true } })).body.puzzleRulesChanged, [], 'nothing changed');

  const { content } = (await start(kid, id)).body;
  assert.deepEqual([content.rows, content.cols, content.rotation], [4, 5, true]);
  const s = await started(kid, id);
  fails(await complete(kid, s, { moves: 18 }), 400, 'TOO_FEW_MOVES');
  const fast = await complete(kid, s, { durationSeconds: 59 });
  assert.deepEqual(fast.body.error.details, { minSeconds: 60 });
  assert.equal((await complete(kid, before, { moves: 15 })).status, 200, 'a started puzzle keeps its pieces');
});

test('admin puzzles config: both roles read the piece settings; only a Full Admin changes them', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const read = (auth) => api().get('/api/v1/admin/puzzles/config').set(auth);
  const change = (auth, puzzleRules) => api().put('/api/v1/admin/sparks/config').set(auth).send({ puzzleRules });

  const first = await read(E);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const { puzzleRules } = (await api().get('/api/v1/admin/sparks/config').set(A)).body;
  const { minSecondsPerPiece, jigsawPieces, jigsawRotation } = puzzleRules;
  assert.deepEqual(first.body, { puzzleRules: { minSecondsPerPiece, jigsawPieces, jigsawRotation } }, 'these three and nothing else');
  assert.deepEqual(Object.keys(first.body.puzzleRules.jigsawPieces), AGE_GROUP_KEYS);

  assert.equal((await change(A, { minSecondsPerPiece: 5, jigsawPieces: { [KID]: 25 }, jigsawRotation: { [KID]: true } })).status, 200);
  for (const auth of [E, A]) {
    const r = (await read(auth)).body.puzzleRules;
    assert.deepEqual([r.minSecondsPerPiece, r.jigsawPieces[KID], r.jigsawRotation[KID]], [5, 25, true], 'the current values');
  }

  assert.equal((await change(E, { jigsawPieces: { [KID]: 4 } })).status, 403);
  assert.equal((await api().get('/api/v1/admin/sparks/config').set(E)).status, 403, 'the Sparks settings stay closed');
  for (const method of ['put', 'patch']) {
    const r = await api()[method]('/api/v1/admin/puzzles/config').set(E).send({ puzzleRules: { minSecondsPerPiece: 1 } });
    assert.ok([400, 404].includes(r.status), `${method}: ${r.status}`);
  }
  assert.equal((await read(E)).body.puzzleRules.minSecondsPerPiece, 5, 'nothing changed');
  assert.equal((await read({})).status, 401);
  const { kids: [kid] } = await family();
  assert.equal((await read(kid.auth)).status, 401, 'not for players');
});

test('sessions: 60 minutes (configurable) for a Jigsaw, 30 for the other puzzles', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const id = await addPuzzle();
  const ws = await tx((c) => P.insertPuzzle(c, { type: 'word_search', titleEn: 'Words', titleGu: 'શબ્દો', ageGroups: [KID],
    content: P.parseContent('word_search', { wordsEn: ['Diwali', 'Holi', 'Navratri', 'Seva', 'Sabha'].map((word) => ({ word })) }) }, { status: 'published' }));
  const { kids: [kid] } = await family();
  const minutes = async (puzzle) => {
    const { sessionId } = (await start(kid, puzzle)).body;
    return Number((await h.query('SELECT TIMESTAMPDIFF(MINUTE, created_at, expires_at) AS m FROM puzzle_sessions WHERE id = ?', [sessionId]))[0].m);
  };
  assert.deepEqual([await minutes(id), await minutes(ws)], [60, 30]);
  // the whole session moved into the past: 59 minutes after the start it completes, 61 minutes after it is over
  const later = (s, m) => h.query('UPDATE puzzle_sessions SET created_at = created_at - INTERVAL ? MINUTE, expires_at = expires_at - INTERVAL ? MINUTE WHERE id = ?', [m, m, s]);
  const inTime = (await start(kid, id)).body.sessionId;
  await later(inTime, 59);
  assert.equal((await complete(kid, inTime)).status, 200);
  const late = (await start(kid, id)).body.sessionId;
  await later(late, 61);
  fails(await complete(kid, late), 409, 'PUZZLE_SESSION_EXPIRED');

  const r = await api().put('/api/v1/admin/sparks/config').set(A).send({ puzzleRules: { jigsawSessionMinutes: 90 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.puzzleRulesChanged, r.body.puzzleRules.jigsawSessionMinutes], [[{ rule: 'jigsawSessionMinutes', from: 60, to: 90 }], 90]);
  assert.deepEqual([await minutes(id), await minutes(ws)], [90, 30]);
});

test('grids: every allowed piece count is rows × cols, nearly square', () => {
  assert.deepEqual(P.JIGSAW_PIECES, [4, 6, 9, 12, 16, 20, 25, 30, 36, 42, 49, 56, 64, 72, 81, 90, 100]);
  for (const n of P.JIGSAW_PIECES) {
    const { rows, cols } = P.gridOf(n);
    assert.ok(rows * cols === n && Number.isInteger(cols) && cols - rows >= 0 && cols - rows <= 1, String(n));
  }
});

const png = (w, h2, background = '#e53935') => sharp({ create: { width: w, height: h2, channels: 3, background } }).png().toBuffer();
const mediaFile = (rel) => path.join(config.mediaDir, rel);

test('admin: create without titles, picture upload, publish, replace, Featured, delete, audit', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const URL = '/api/v1/admin/puzzles';
  const upload = (id, buffer, filename = 'temple.png', contentType = 'image/png') => api().put(`${URL}/${id}/image`).set(E).attach('file', buffer, { filename, contentType });
  const post = (b) => api().post(URL).set(E).send(b);

  fails(await post({ type: 'word_search', ageGroups: [KID] }), 400, 'VALIDATION_ERROR');   // the other types still need a title
  fails(await post({ type: 'jigsaw', content: 'x' }), 400, 'VALIDATION_ERROR');
  const c = await post({ type: 'jigsaw', content: { image: IMAGE } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const { id } = c.body.puzzle;
  assert.deepEqual(c.body.puzzle.content, { image: null }, 'the picture only by upload');
  assert.deepEqual(c.body.puzzle.publishProblems.map((x) => x.code), ['AGE_GROUP_MISSING', 'IMAGE_MISSING']);
  fails(await api().post(`${URL}/${id}/publish`).set(E), 400, 'PUZZLE_NOT_PUBLISHABLE');

  fails(await upload(id, Buffer.from('hello'), 'a.txt', 'text/plain'), 400, 'FILE_TYPE_NOT_ALLOWED');
  fails(await upload(id, Buffer.from('not a png')), 400, 'IMAGE_INVALID');
  fails(await upload(id, await png(4097, 10)), 400, 'IMAGE_TOO_LARGE');
  fails(await api().put(`${URL}/${id}/image`).set(E), 400, 'FILE_REQUIRED');
  assert.equal((await api().put(`${URL}/${id}/image`).attach('file', await png(10, 10), 'a.png')).status, 401);
  fails(await api().put(`${URL}/${id}/images/a`).set(E).attach('file', await png(10, 10), 'a.png'), 400, 'PUZZLE_TYPE_MISMATCH');
  const gd = (await post({ type: 'guess_difference', titleEn: 'Spot' })).body.puzzle.id;
  fails(await upload(gd, await png(100, 100)), 400, 'PUZZLE_TYPE_MISMATCH');

  const u1 = await upload(id, await png(4096, 300));
  assert.equal(u1.status, 200, JSON.stringify(u1.body));
  const first = u1.body.puzzle.content.image;
  assert.deepEqual([first.width, first.height, first.fileName, first.url], [4096, 300, 'temple.png', `${config.publicBaseUrl}/media/${first.path}`]);
  // the same file in a Guess the Difference: replacing it here must not delete it there
  assert.equal((await api().put(`${URL}/${gd}/images/a`).set(E).attach('file', await png(4096, 300), 'a.png')).body.puzzle.content.imageA.path, first.path);
  const jpg = await sharp(await png(800, 800, '#1e88e5')).jpeg().toBuffer();
  const u2 = await upload(id, jpg, 'peacock.jpg', 'image/jpeg');
  const second = u2.body.puzzle.content.image;
  assert.ok(second.path.endsWith('.jpg') && fs.existsSync(mediaFile(second.path)));
  assert.ok(fs.existsSync(mediaFile(first.path)), 'still used by the other puzzle');
  assert.equal((await api().delete(`${URL}/${gd}/images/a`).set(E)).status, 200);
  assert.ok(!fs.existsSync(mediaFile(first.path)), 'then removed');

  // editing keeps the picture; publish without titles
  const p = await api().patch(`${URL}/${id}`).set(E).send({ ageGroups: [KID], content: { image: null } });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.deepEqual([p.body.puzzle.content.image.path, p.body.puzzle.publishProblems], [second.path, []]);
  assert.equal((await api().post(`${URL}/${id}/publish`).set(E)).body.puzzle.status, 'published');
  const t = await api().patch(`${URL}/${id}`).set(E).send({ titleEn: 'Peacock', titleGu: 'મોર' });
  assert.deepEqual(t.body.puzzle.title, { en: 'Peacock', gu: 'મોર' });
  assert.equal((await api().patch(`${URL}/${id}`).set(E).send({ titleEn: null, titleGu: null })).status, 200);
  fails(await api().delete(`${URL}/${id}/image`).set(E), 400, 'PUZZLE_NOT_PUBLISHABLE');

  // Featured and the app
  assert.equal((await api().put(`${URL}/featured/${etDate()}`).set(E).send({ puzzleId: id })).status, 200);
  const { kids: [kid] } = await family();
  const s = await start(kid, id);
  assert.deepEqual([s.body.puzzle.featured, s.body.content.width, s.body.content.height], [true, 800, 800]);
  assert.equal((await api().get(`${URL}?type=jigsaw&status=published`).set(E)).body.total, 1);

  // unpublish, delete: the file stays while it is being played
  assert.equal((await api().post(`${URL}/${id}/unpublish`).set(E)).status, 200);
  fails(await start(kid, id), 404, 'PUZZLE_NOT_FOUND');
  assert.equal((await api().delete(`${URL}/${id}`).set(A)).status, 200);
  assert.ok(fs.existsSync(mediaFile(second.path)), 'still being played: kept');
  await h.query('UPDATE puzzle_sessions SET completed_at = UTC_TIMESTAMP()');
  await P.removeImageIfUnused(second.path);
  assert.ok(!fs.existsSync(mediaFile(second.path)));

  const other = (await post({ type: 'jigsaw', titleEn: 'Draft' })).body.puzzle.id;
  fails(await api().delete(`${URL}/${other}/image`).set(E), 404, 'IMAGE_NOT_FOUND');
  await upload(other, await png(50, 50));
  assert.equal((await api().delete(`${URL}/${other}/image`).set(E)).body.puzzle.content.image, null);
  const log = (await h.query("SELECT action FROM audit_log WHERE entity_type = 'puzzle' AND entity_id IN (?) AND action LIKE 'puzzle.image%' ORDER BY id", [[String(id), String(other)]])).map((x) => x.action);
  assert.deepEqual(log, ['puzzle.image_uploaded', 'puzzle.image_replaced', 'puzzle.image_uploaded', 'puzzle.image_removed']);
});

test('sample Jigsaws: 5 pictures stored, every age group, playable; removed with their files', async () => {
  const { seedSamples, removeSamples } = require('../src/utils/puzzleSamples');
  await seedSamples();
  const rows = await P.hydrate(await h.query("SELECT * FROM puzzles WHERE type = 'jigsaw' ORDER BY id"));
  assert.deepEqual(rows.map((r) => r.row.title_en), ['[Sample] Temple', '[Sample] Diya', '[Sample] Peacock', '[Sample] Lotus Pond', '[Sample] Kites']);
  for (const { row, p } of rows) {
    assert.ok(row.is_sample && row.status === 'published');
    assert.equal(p.ageGroups.length, 8);
    const meta = await sharp(mediaFile(p.content.image.path)).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['png', p.content.image.width, p.content.image.height]);
  }
  const { kids: [kid] } = await family();
  assert.equal((await play(kid, rows[0].row.id)).sparksEarned, 5);
  await removeSamples();
  assert.deepEqual(fs.readdirSync(path.join(config.mediaDir, 'puzzles')), []);
});
