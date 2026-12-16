// Puzzle difficulty (client request, migration 040): easy / medium / hard — admin create, edit, filter; the app's list
// (difficulty, shuffled per profile and game day, Featured first) and start; Jigsaw pieces by age group and difficulty.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const h = require('./helpers');
const { api, bearer } = h;
const P = require('../src/utils/puzzles');
const svc = require('../src/services/puzzles');
const { tx } = require('../src/db');
const { AGE_GROUP_KEYS } = require('../src/utils/ageGroup');
const { etDate } = require('../src/utils/time');

beforeEach(h.resetDb);
after(() => h.pool.end());

const KID = 'Bals/Balikas B';   // 8 years: 16 pieces
const URL = '/api/v1/admin/puzzles';
const sha = createHash('sha256').update('difficulty').digest('hex');
const CONTENT = {
  word_search: { wordsEn: ['Diwali', 'Holi', 'Navratri', 'Seva', 'Sabha'].map((word) => ({ word })), wordsGu: ['દિવાળી', 'હોળી', 'સેવા', 'સભા', 'રામ'].map((word) => ({ word })) },
  jigsaw: { image: { path: `puzzles/${sha}.png`, sha256: sha, width: 1200, height: 1200, size: 1000 } },
};
let seq = 0;
const addPuzzle = (type, difficulty) => tx((c) => P.insertPuzzle(c, { type, difficulty, titleEn: `Puzzle ${++seq}`, titleGu: `કોયડો ${seq}`,
  ageGroups: AGE_GROUP_KEYS, content: P.parseContent(type, CONTENT[type]) }, { status: 'published' }));
const feature = (id) => h.query('REPLACE INTO featured_puzzles (featured_date, puzzle_id) VALUES (?,?)', [etDate(), id]);

async function family(n = 1) {
  const email = 'parent@example.org';
  const p = await h.parentLogin(email);
  const kids = [];
  for (let i = 0; i < n; i++) {
    const r = await api().post('/api/v1/profiles').set(p.auth).send({ username: `kid_diff_${i}`, avatarId: 2, dob: h.dobYearsAgo(8, 5), parentalConsent: true, pin: '1234' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const l = await api().post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    const s = await api().post('/api/v1/me/active-profile').set(bearer(l.body.accessToken)).send({ profileId: r.body.profile.id });
    kids.push({ id: r.body.profile.id, auth: bearer(s.body.accessToken) });
  }
  return kids;
}
const list = async (k) => (await api().get('/api/v1/puzzles').set(k.auth)).body;
const start = async (k, id) => {
  const r = await api().post(`/api/v1/puzzles/${id}/start`).set(k.auth);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const profileRow = async (id) => (await h.query('SELECT * FROM profiles WHERE id = ?', [id]))[0];
const order = (body, type = 'word_search') => body.types.find((t) => t.type === type).puzzles.map((p) => p.id);
const sorted = (a) => [...a].sort((x, y) => x - y);

test('admin: create (default medium), edit, validation, list and filter, audit', async () => {
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const post = (b) => api().post(URL).set(E).send({ titleEn: 'Festivals', ...b });
  const bad = (r) => {
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.deepEqual([r.body.error.code, r.body.error.details[0].field], ['VALIDATION_ERROR', 'difficulty']);
  };
  const made = {};
  for (const type of P.PLAYABLE) {
    for (const difficulty of [undefined, 'easy', 'hard']) {
      const r = await post({ type, difficulty });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.puzzle.difficulty, difficulty || 'medium');
      made[`${type} ${difficulty || 'medium'}`] = r.body.puzzle.id;
    }
    for (const difficulty of ['Easy', 'expert', '', null, 1]) bad(await post({ type, difficulty }));
  }

  const id = made['word_search medium'];
  const patch = (b) => api().patch(`${URL}/${id}`).set(E).send(b);
  for (const difficulty of ['expert', null]) bad(await patch({ difficulty }));
  assert.equal((await patch({ difficulty: 'hard' })).body.puzzle.difficulty, 'hard');
  assert.equal((await patch({ sortOrder: 7 })).body.puzzle.difficulty, 'hard', 'another edit keeps it');
  assert.equal((await api().get(`${URL}/${id}`).set(E)).body.puzzle.difficulty, 'hard');
  const log = await h.query("SELECT details FROM audit_log WHERE action = 'puzzle.updated' ORDER BY id");
  assert.deepEqual(P.fromJson(log[0].details), { fields: ['difficulty'], difficulty: { from: 'medium', to: 'hard' } });
  const created = await h.query("SELECT details FROM audit_log WHERE action = 'puzzle.created' ORDER BY id");
  assert.deepEqual(created.slice(0, 3).map((r) => P.fromJson(r.details).difficulty), ['medium', 'easy', 'hard']);

  const get = async (qs) => (await api().get(URL + qs).set(E)).body;
  assert.ok((await get('')).puzzles.every((p) => P.DIFFICULTIES.includes(p.difficulty)));
  const hard = await get('?difficulty=hard');
  assert.deepEqual([hard.total, hard.puzzles.every((p) => p.difficulty === 'hard')], [4, true]);
  assert.deepEqual(sorted((await get('?difficulty=hard&type=word_search')).puzzles.map((p) => p.id)), sorted([id, made['word_search hard']]));
  assert.equal((await get('?difficulty=medium&type=word_search')).total, 0);
  bad(await api().get(`${URL}?difficulty=expert`).set(E));
});

test('app: the list, featured and start return the difficulty', async () => {
  const ids = {};
  for (const d of P.DIFFICULTIES) ids[d] = await addPuzzle('word_search', d);
  await feature(ids.hard);
  const [kid] = await family();
  const l = await list(kid);
  assert.deepEqual(Object.fromEntries(l.types[0].puzzles.map((p) => [p.difficulty, p.id])), ids);
  assert.deepEqual([l.featured.id, l.featured.difficulty], [ids.hard, 'hard']);
  for (const d of P.DIFFICULTIES) {
    const s = await start(kid, ids[d]);
    assert.deepEqual([s.puzzle.id, s.puzzle.difficulty, s.content.words.length], [ids[d], d, 5], 'a label only');
  }
});

test('app: shuffled per profile and New York day, stable during the day, Featured first in its type', async () => {
  const all = [];
  for (let i = 0; i < 12; i++) all.push(await addPuzzle('word_search', P.DIFFICULTIES[Math.floor(i / 4)]));   // easy ×4, medium ×4, hard ×4
  const jigsaws = [];
  for (let i = 0; i < 4; i++) jigsaws.push(await addPuzzle('jigsaw', 'medium'));
  const [kid, sibling] = await family(2);

  const today = await list(kid);
  assert.deepEqual(sorted(order(today)), all, 'every puzzle once');
  assert.deepEqual(order(await list(kid)), order(today), 'the same when asked again');

  const profile = await profileRow(kid.id);
  const other = await profileRow(sibling.id);
  const at = async (p, iso) => order(await svc.list(p, new Date(iso)));
  const morning = await at(profile, '2027-01-15T05:05:00Z');                                        // 15 Jan, 00:05
  assert.deepEqual(await at(profile, '2027-01-16T04:50:00Z'), morning, '15 Jan, 23:50: the same day');
  assert.notDeepEqual(await at(profile, '2027-01-16T05:05:00Z'), morning, '16 Jan, 00:05: another order');
  const mine = [];
  const theirs = [];
  for (let d = 10; d < 20; d++) {
    mine.push(await at(profile, `2027-02-${d}T17:00:00Z`));
    theirs.push(await at(other, `2027-02-${d}T17:00:00Z`));
  }
  assert.equal(new Set(mine.map(String)).size, 10, 'changes daily');
  assert.ok(mine.every((o, i) => String(o) !== String(theirs[i])), 'each profile has its own order');
  // difficulties are mixed: on most days not just three blocks easy, medium, hard (2 changes)
  const level = (id) => Math.floor(all.indexOf(id) / 4);
  const changes = mine.map((o) => o.filter((id, i) => i && level(id) !== level(o[i - 1])).length);
  assert.ok(changes.filter((n) => n > 2).length >= 8, String(changes));

  // Featured first in its type; the rest, and the other types, keep their places
  const last = order(today).at(-1);
  await feature(last);
  const f = await list(kid);
  assert.deepEqual(order(f), [last, ...order(today).slice(0, -1)]);
  assert.deepEqual(order(f, 'jigsaw'), order(today, 'jigsaw'));
  assert.deepEqual(sorted(order(f, 'jigsaw')), jigsaws);
  // a puzzle unpublished during the day leaves the others in place
  const gone = order(f)[5];
  await h.query("UPDATE puzzles SET status = 'draft' WHERE id = ?", [gone]);
  assert.deepEqual(order(await list(kid)), order(f).filter((id) => id !== gone));
});

test('Jigsaw pieces: one step smaller / the age group / one step bigger, within 4 to 100', async () => {
  assert.deepEqual([P.piecesFor(16, 'easy'), P.piecesFor(16, 'medium'), P.piecesFor(16, 'hard')], [12, 16, 20]);
  assert.deepEqual([P.piecesFor(4, 'easy'), P.piecesFor(4, 'hard'), P.piecesFor(100, 'easy'), P.piecesFor(100, 'hard')], [4, 6, 90, 100]);
  for (const n of P.JIGSAW_PIECES) for (const d of P.DIFFICULTIES) assert.ok(P.JIGSAW_PIECES.includes(P.piecesFor(n, d)), `${n} ${d}`);

  const ids = [];
  for (const d of P.DIFFICULTIES) ids.push(await addPuzzle('jigsaw', d));
  const [kid] = await family();
  const want = { Shishu: [6, 9, 12], 'Bals/Balikas A': [9, 12, 16], 'Bals/Balikas B': [12, 16, 20], 'Bals/Balikas C': [20, 25, 30],
    'Kishors/Kishoris': [30, 36, 42], 'Yuvak/Yuvatis A': [42, 49, 56], 'Yuvaks/Yuvatis B': [42, 49, 56], Vadil: [20, 25, 30] };
  assert.deepEqual(Object.keys(want), AGE_GROUP_KEYS);
  for (const [group, pieces] of Object.entries(want)) {
    await h.query('UPDATE profiles SET age_group_override = ? WHERE id = ?', [group, kid.id]);
    for (const [i, id] of ids.entries()) {
      const { puzzle, content } = await start(kid, id);
      assert.deepEqual([puzzle.difficulty, content.pieces, content.rows * content.cols], [P.DIFFICULTIES[i], pieces[i], pieces[i]], `${group} ${P.DIFFICULTIES[i]}`);
    }
  }
});

test('Jigsaw: time and moves follow the difficulty; a started one keeps its pieces; the ends of the piece list', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const easy = await addPuzzle('jigsaw', 'easy');
  const hard = await addPuzzle('jigsaw', 'hard');
  const [kid] = await family();
  const s = await start(kid, hard);   // 20 pieces: 40 seconds, 19 moves
  const set = async (difficulty) => assert.equal((await api().patch(`${URL}/${hard}`).set(A).send({ difficulty })).status, 200);
  await set('easy');
  await h.query('UPDATE puzzle_sessions SET created_at = created_at - INTERVAL 100 SECOND WHERE id = ?', [s.sessionId]);
  const done = (body) => api().post(`/api/v1/puzzle-sessions/${s.sessionId}/complete`).set(kid.auth).send({ durationSeconds: 40, moves: 19, ...body });
  assert.deepEqual((await done({ moves: 18 })).body.error.details, { minMoves: 19 });
  assert.deepEqual((await done({ durationSeconds: 39 })).body.error.details, { minSeconds: 40 });
  assert.equal((await done({})).status, 200);
  assert.equal((await start(kid, hard)).content.pieces, 12, 'easy from the next start');
  await set('hard');

  for (const [pieces, e, m] of [[4, 4, 6], [100, 90, 100]]) {
    assert.equal((await api().put('/api/v1/admin/sparks/config').set(A).send({ puzzleRules: { jigsawPieces: { [KID]: pieces } } })).status, 200);
    assert.deepEqual([(await start(kid, easy)).content.pieces, (await start(kid, hard)).content.pieces], [e, m], String(pieces));
  }
});

test('samples: a mix in every type; migration 040 gives samples seeded earlier the same mix, other puzzles stay medium', async () => {
  const { seedSamples } = require('../src/utils/puzzleSamples');
  await seedSamples();
  const read = () => h.query('SELECT type, title_en, difficulty FROM puzzles WHERE is_sample = 1 ORDER BY id');
  const seeded = await read();
  for (const type of P.PLAYABLE) {
    assert.deepEqual(seeded.filter((r) => r.type === type).map((r) => r.difficulty), ['easy', 'medium', 'hard', 'medium', 'easy'], type);
  }
  const own = await tx((c) => P.insertPuzzle(c, { type: 'jigsaw', titleEn: '[Sample] Temple', ageGroups: [], content: { image: null } }));
  await h.query("UPDATE puzzles SET difficulty = 'medium'");
  const sql = fs.readFileSync(path.join(__dirname, '../db/migrations/040_puzzle_difficulty.sql'), 'utf8').replace(/\r\n/g, '\n');
  const updates = sql.match(/^UPDATE [\s\S]*?;$/gm);
  assert.equal(updates.length, 2);
  for (const u of updates) await h.query(u);
  assert.deepEqual(await read(), seeded);
  assert.equal((await P.loadPuzzle(own)).p.difficulty, 'medium');
});
