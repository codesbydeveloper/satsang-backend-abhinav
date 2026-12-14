// Milestone 3, Puzzles part 2 (contract 6.6): Guess the Difference — the positions never reach the app, every tap is
// checked by the server (hit / miss maths, no double counting, wrong-tap limit, per-session rate limit), hints, complete
// only when everything was found, too fast, Sparks once per day, Featured bonus, admin validation and picture uploads.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const sharp = require('sharp');
const h = require('./helpers');
const { api, bearer } = h;
const P = require('../src/utils/puzzles');
const config = require('../src/config');
const { tx } = require('../src/db');
const rateLimits = require('../src/middleware/rateLimit');
const { etDate } = require('../src/utils/time');

beforeEach(h.resetDb);
after(() => h.pool.end());

const KID = 'Bals/Balikas B';   // 8 years; puzzle reward 5
const DIFFS = [{ x: 0.2, y: 0.2, r: 0.05 }, { x: 0.5, y: 0.2, r: 0.05 }, { x: 0.8, y: 0.2, r: 0.05 }, { x: 0.3, y: 0.7, r: 0.08 }, { x: 0.7, y: 0.7, r: 0.08 }];
const img = (w, h2, seed = `${w}x${h2}`) => {
  const sha = createHash('sha256').update(seed).digest('hex');
  return { path: `puzzles/${sha}.png`, sha256: sha, width: w, height: h2, size: 1000 };
};
const CONTENT = { imageA: img(1000, 1000, 'a'), imageB: img(1000, 1000, 'b'), differences: DIFFS };
let seq = 0;

const addPuzzle = ({ content = CONTENT, status = 'published', ageGroups = [KID] } = {}) => tx((c) => P.insertPuzzle(c, {
  type: 'guess_difference', titleEn: `Spot ${++seq}`, titleGu: `તફાવત ${seq}`, ageGroups, content: P.parseContent('guess_difference', content) }, { status }));
const addWordSearch = () => tx((c) => P.insertPuzzle(c, { type: 'word_search', titleEn: 'Words', titleGu: 'શબ્દો', ageGroups: [KID],
  content: P.parseContent('word_search', { wordsEn: ['Diwali', 'Holi', 'Navratri', 'Seva', 'Sabha'].map((word) => ({ word })) }) }, { status: 'published' }));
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
const tap = (k, s, x, y) => api().post(`/api/v1/puzzle-sessions/${s}/tap`).set(k.auth).send({ x, y });
const hint = (k, s) => api().post(`/api/v1/puzzle-sessions/${s}/hint`).set(k.auth);
const complete = (k, s, body) => api().post(`/api/v1/puzzle-sessions/${s}/complete`).set(k.auth).send({ durationSeconds: 60, hintsUsed: 0, ...body });
const age = (s, seconds = 60) => h.query('UPDATE puzzle_sessions SET created_at = created_at - INTERVAL ? SECOND WHERE id = ?', [seconds, s]);
const fails = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.error.code, code); };
async function started(k, id) {
  const r = await start(k, id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await age(r.body.sessionId);
  return r.body.sessionId;
}
async function findAll(k, s, diffs = DIFFS) {
  for (const d of diffs) {
    const r = await tap(k, s, d.x, d.y);
    assert.equal(r.body.hit, true, JSON.stringify(r.body));
  }
}
async function play(k, id) {
  const s = await started(k, id);
  await findAll(k, s);
  const r = await complete(k, s);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

test('list and start: the pictures and the NUMBER of differences, never the positions', async () => {
  const id = await addPuzzle();
  await addPuzzle({ status: 'draft' });
  const ws = await addWordSearch();
  const { kids: [kid] } = await family();

  const l = await api().get('/api/v1/puzzles').set(kid.auth);
  assert.equal(l.status, 200, JSON.stringify(l.body));
  const gd = l.body.types.find((t) => t.type === 'guess_difference');
  assert.deepEqual([gd.comingSoon, gd.puzzles.map((p) => p.id)], [false, [id]]);
  assert.deepEqual(l.body.types.find((t) => t.type === 'word_search').puzzles.map((p) => p.id), [ws]);
  assert.ok(!/differences|"r":|0\.05/.test(JSON.stringify(l.body)));

  const r = await start(kid, id);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.puzzle.type, 'guess_difference');
  assert.deepEqual(Object.keys(r.body.content).sort(), ['differenceCount', 'height', 'imageA', 'imageB', 'width']);
  assert.deepEqual([r.body.content.differenceCount, r.body.content.width, r.body.content.height], [5, 1000, 1000]);
  assert.deepEqual(r.body.content.imageA, { url: `${config.publicBaseUrl}/media/${CONTENT.imageA.path}`, version: CONTENT.imageA.sha256.slice(0, 16), width: 1000, height: 1000 });
  assert.equal(r.body.content.imageB.url.endsWith(CONTENT.imageB.path), true);
  const raw = JSON.stringify(r.body);
  for (const bad of ['differences', '"x"', '"y"', '"r"', 'path', 'sha256']) assert.ok(!raw.includes(bad), `start leaks ${bad}: ${raw}`);
  // the server keeps the circles in the session
  const row = (await h.query('SELECT content, progress FROM puzzle_sessions WHERE id = ?', [r.body.sessionId]))[0];
  assert.deepEqual(P.fromJson(row.content).differences, DIFFS);
  assert.deepEqual(P.fromJson(row.progress), { found: [], hinted: [], wrongTaps: 0 });
});

test('tap maths: inside the circle hits, outside misses; circles stay round on a wide picture', async () => {
  const hit = (content, x, y) => P.HANDLERS.guess_difference.hitIndex(P.parseContent('guess_difference', content), { x, y });
  assert.equal(hit(CONTENT, 0.2, 0.2), 0);
  assert.equal(hit(CONTENT, 0.249, 0.2), 0);
  assert.equal(hit(CONTENT, 0.2, 0.25), 0, 'on the edge');
  assert.equal(hit(CONTENT, 0.252, 0.2), -1);
  assert.equal(hit(CONTENT, 0.235, 0.235), 0, 'diagonal inside (0.0495)');
  assert.equal(hit(CONTENT, 0.237, 0.237), -1, 'diagonal outside (0.0523)');
  assert.equal(hit(CONTENT, 0.7, 0.77), 4);
  assert.equal(hit(CONTENT, 0.5, 0.5), -1);

  // 1200 × 800: r = 0.1 of the shorter side (80 px) = 0.0667 of the width, 0.1 of the height
  const wide = { imageA: img(1200, 800), imageB: img(1200, 800, 'b'), differences: [{ x: 0.5, y: 0.5, r: 0.1 }, { x: 0.1, y: 0.1, r: 0.05 }, { x: 0.9, y: 0.9, r: 0.05 }] };
  assert.equal(hit(wide, 0.566, 0.5), 0);
  assert.equal(hit(wide, 0.568, 0.5), -1);
  assert.equal(hit(wide, 0.5, 0.599), 0);
  assert.equal(hit(wide, 0.5, 0.602), -1);
  // portrait 800 × 1200: the other way round
  const tall = { ...wide, imageA: img(800, 1200), imageB: img(800, 1200, 'b') };
  assert.equal(hit(tall, 0.599, 0.5), 0);
  assert.equal(hit(tall, 0.5, 0.566), 0);
  assert.equal(hit(tall, 0.5, 0.568), -1);

  // the same through the API
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const s = await started(kid, id);
  // a hit: the area of THAT difference (not the tap point), so the app can draw the ring exactly on it
  assert.deepEqual((await tap(kid, s, 0.24, 0.2)).body, { hit: true, index: 0, x: 0.2, y: 0.2, r: 0.05, found: 1, total: 5, alreadyFound: false });
  // a miss: never an area
  const miss = await tap(kid, s, 0.26, 0.2);
  assert.deepEqual(miss.body, { hit: false, found: 1, total: 5, wrongTapsLeft: 49 });
  for (const key of ["index", "x", "y", "r"]) assert.ok(!(key in miss.body), `a miss returns no ${key}`);
  // only the one difference hit: no other area, no list
  const other = await tap(kid, s, 0.72, 0.75);
  assert.deepEqual(other.body, { hit: true, index: 4, x: 0.7, y: 0.7, r: 0.08, found: 2, total: 5, alreadyFound: false });
  assert.ok(!/differences|\[/.test(JSON.stringify(other.body)));
  for (const bad of [{ x: 1.5, y: 0.2 }, { x: -0.1, y: 0.2 }, { x: '0.2', y: 0.2 }, { x: 0.2 }]) {
    fails(await api().post(`/api/v1/puzzle-sessions/${s}/tap`).set(kid.auth).send(bad), 400, 'VALIDATION_ERROR');
  }
});

test('taps: a found difference counts once (also two taps at the same time)', async () => {
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const s = await started(kid, id);
  assert.equal((await tap(kid, s, 0.5, 0.2)).body.found, 1);
  const again = await tap(kid, s, 0.51, 0.21);
  assert.deepEqual(again.body, { hit: true, index: 1, x: 0.5, y: 0.2, r: 0.05, found: 1, total: 5, alreadyFound: true });
  const both = await Promise.all([tap(kid, s, 0.8, 0.2), tap(kid, s, 0.8, 0.2), tap(kid, s, 0.3, 0.7)]);
  assert.deepEqual(both.map((r) => r.status), [200, 200, 200]);
  assert.deepEqual(both.filter((r) => r.body.index === 2).map((r) => r.body.alreadyFound).sort(), [false, true]);
  const row = (await h.query('SELECT progress FROM puzzle_sessions WHERE id = ?', [s]))[0];
  assert.deepEqual(P.fromJson(row.progress).found.sort(), [1, 2, 3]);
  assert.equal(P.fromJson(row.progress).wrongTaps, 0);
});

test('taps: after 50 wrong taps every tap is refused (TOO_MANY_WRONG_TAPS); a new start plays again', async () => {
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const s = await started(kid, id);
  await tap(kid, s, 0.2, 0.2);
  for (let i = 1; i <= P.MAX_WRONG_TAPS; i++) {
    const r = await tap(kid, s, 0.5, 0.5);
    assert.deepEqual(r.body, { hit: false, found: 1, total: 5, wrongTapsLeft: P.MAX_WRONG_TAPS - i });
  }
  const no = await tap(kid, s, 0.5, 0.2);   // even a hit
  fails(no, 409, 'TOO_MANY_WRONG_TAPS');
  assert.deepEqual(no.body.error.details, { maxWrongTaps: 50 });
  fails(await complete(kid, s), 400, 'PUZZLE_NOT_COMPLETE');
  const s2 = await started(kid, id);
  assert.equal((await tap(kid, s2, 0.5, 0.2)).body.hit, true);
});

test('hint: one difference not found yet, the same until found, counted once each', async () => {
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const s = await started(kid, id);
  await tap(kid, s, 0.2, 0.2);   // difference 0 found
  const h1 = await hint(kid, s);
  assert.equal(h1.status, 200, JSON.stringify(h1.body));
  assert.equal(h1.headers['cache-control'], 'no-store');
  assert.deepEqual(h1.body, { index: 1, ...DIFFS[1], hintsUsed: 1, found: 1, total: 5 });
  assert.deepEqual((await hint(kid, s)).body, h1.body, 'asked again: the same one, not counted again');
  assert.equal((await tap(kid, s, 0.5, 0.2)).body.found, 2, 'a hint does not find it: the tap does');
  assert.deepEqual((await hint(kid, s)).body, { index: 2, ...DIFFS[2], hintsUsed: 2, found: 2, total: 5 });
  await findAll(kid, s);
  fails(await hint(kid, s), 409, 'ALL_DIFFERENCES_FOUND');

  // completes with the server's hint count, whatever the app says
  const r = await complete(kid, s, { hintsUsed: 0 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await h.query('SELECT hints_used FROM puzzle_sessions WHERE id = ?', [s]))[0].hints_used, 2);
  fails(await hint(kid, s), 409, 'PUZZLE_ALREADY_COMPLETED');
});

test('complete: only when the server recorded every difference; not too fast; once', async () => {
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const s = await started(kid, id);
  await findAll(kid, s, DIFFS.slice(0, 4));
  const no = await complete(kid, s, { foundWords: ['anything'] });
  fails(no, 400, 'PUZZLE_NOT_COMPLETE');
  assert.deepEqual(no.body.error.details, { found: 4, total: 5 });
  await tap(kid, s, 0.7, 0.7);

  // 5 differences × 4 seconds = 20
  fails(await complete(kid, s, { durationSeconds: 19 }), 400, 'PUZZLE_TOO_FAST');
  await h.query('UPDATE puzzle_sessions SET created_at = UTC_TIMESTAMP() WHERE id = ?', [s]);
  const fast = await complete(kid, s, { durationSeconds: 500 });
  fails(fast, 400, 'PUZZLE_TOO_FAST');
  assert.deepEqual(fast.body.error.details, { minSeconds: 20 });
  await age(s, 20);
  const r = await complete(kid, s, { durationSeconds: 20 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.puzzleId, r.body.sparksEarned, r.body.reason], [id, 5, null]);
  fails(await complete(kid, s), 409, 'PUZZLE_ALREADY_COMPLETED');
  fails(await tap(kid, s, 0.2, 0.2), 409, 'PUZZLE_ALREADY_COMPLETED');

  // the rule comes from the Sparks config
  await h.query("REPLACE INTO app_settings (setting_key, value) VALUES ('puzzle_min_seconds_per_difference', '10')");
  const s2 = await started(kid, id);
  await findAll(kid, s2);
  const slow = await complete(kid, s2, { durationSeconds: 49 });
  fails(slow, 400, 'PUZZLE_TOO_FAST');
  assert.deepEqual(slow.body.error.details, { minSeconds: 50 });
});

test('sessions: only the owner, only Guess the Difference, not expired', async () => {
  const id = await addPuzzle();
  const ws = await addWordSearch();
  const { kids: [kid, sibling] } = await family([8, 8]);
  const s = await started(kid, id);
  fails(await tap(sibling, s, 0.2, 0.2), 404, 'PUZZLE_SESSION_NOT_FOUND');
  fails(await hint(sibling, s), 404, 'PUZZLE_SESSION_NOT_FOUND');
  fails(await tap(kid, randomUUID(), 0.2, 0.2), 404, 'PUZZLE_SESSION_NOT_FOUND');
  fails(await tap(kid, 'abc', 0.2, 0.2), 400, 'VALIDATION_ERROR');
  assert.equal((await api().post(`/api/v1/puzzle-sessions/${s}/tap`).send({ x: 0.2, y: 0.2 })).status, 401);
  assert.equal((await api().post(`/api/v1/puzzle-sessions/${s}/hint`)).status, 401);
  const w = await started(kid, ws);
  fails(await tap(kid, w, 0.2, 0.2), 400, 'PUZZLE_TYPE_MISMATCH');
  fails(await hint(kid, w), 400, 'PUZZLE_TYPE_MISMATCH');
  await h.query('UPDATE puzzle_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE id = ?', [s]);
  fails(await tap(kid, s, 0.2, 0.2), 409, 'PUZZLE_SESSION_EXPIRED');
  fails(await hint(kid, s), 409, 'PUZZLE_SESSION_EXPIRED');
});

test('Sparks: once per puzzle and day, Featured bonus once', async () => {
  const a = await addPuzzle();
  const b = await addPuzzle();
  await feature(b);
  const { kids: [kid] } = await family();
  assert.deepEqual(Object.values(await play(kid, a)).slice(2, 5), [5, 0, null]);
  const again = await play(kid, a);
  assert.deepEqual([again.sparksEarned, again.reason], [0, 'ALREADY_EARNED_TODAY']);
  const f = await play(kid, b);
  assert.deepEqual([f.sparksEarned, f.featuredBonus], [15, 10]);
  assert.equal((await play(kid, b)).sparksEarned, 0);
  const txs = await h.query("SELECT amount, reference FROM sparks_transactions WHERE profile_id = ? AND type = 'puzzle' ORDER BY id", [kid.id]);
  assert.deepEqual(txs.map((t) => [Number(t.amount), t.reference]), [[5, `puzzle:${a}`], [15, `puzzle:${b}`]]);
  assert.equal((await api().get('/api/v1/puzzles').set(kid.auth)).body.types.find((t) => t.type === 'guess_difference').puzzles.every((p) => p.doneToday), true);
});

test('content rules: 3–10 differences, 0..1, radius 0.02–0.2, no overlap; publish needs both pictures of one shape', async () => {
  const parse = (differences, images = {}) => {
    try { P.parseContent('guess_difference', { differences, ...images }); return null; } catch (e) { return e.details.map((d) => [d.field, d.code]); }
  };
  assert.equal(parse(DIFFS), null);
  assert.deepEqual(parse([{ x: 1.2, y: -0.1, r: 0.05 }]), [['content.differences.0.x', 'DIFFERENCE_OUT_OF_RANGE'], ['content.differences.0.y', 'DIFFERENCE_OUT_OF_RANGE']]);
  assert.deepEqual(parse([{ x: 0.5, y: 0.5, r: 0.01 }, { x: 0.1, y: 0.1, r: 0.21 }]), [['content.differences.0.r', 'DIFFERENCE_RADIUS_INVALID'], ['content.differences.1.r', 'DIFFERENCE_RADIUS_INVALID']]);
  assert.equal(parse([{ x: 0.5, y: 0.5, r: 0.02 }, { x: 0.1, y: 0.1, r: 0.2 }]), null, 'the limits themselves');
  assert.deepEqual(parse([{ x: 0.5, y: 0.5, r: 0.1 }, { x: 0.69, y: 0.5, r: 0.1 }]), [['content.differences.1', 'DIFFERENCES_OVERLAP']]);
  assert.equal(parse([{ x: 0.5, y: 0.5, r: 0.1 }, { x: 0.7, y: 0.5, r: 0.1 }]), null, 'touching is fine');
  // on a wide picture x distances count 1.5 ×: 0.14 apart = 0.21 > 0.2
  assert.equal(parse([{ x: 0.5, y: 0.5, r: 0.1 }, { x: 0.64, y: 0.5, r: 0.1 }], { imageA: img(1200, 800) }), null);
  assert.deepEqual(parse([{ x: 0.5, y: 0.5, r: 0.1 }, { x: 0.5, y: 0.69, r: 0.1 }], { imageA: img(1200, 800) }), [['content.differences.1', 'DIFFERENCES_OVERLAP']]);
  const eleven = Array.from({ length: 11 }, (_, i) => ({ x: 0.05 + i * 0.09, y: 0.5, r: 0.03 }));
  assert.deepEqual(parse(eleven), [['content.differences', 'TOO_MANY_DIFFERENCES']]);
  assert.equal(parse(eleven.slice(0, 10)), null);
  assert.deepEqual(parse([{ x: 0.5, y: 0.5 }]).map((d) => d[1]), ['VALIDATION_ERROR']);
  assert.equal(P.parseContent('guess_difference', { differences: [{ x: 0.123456, y: 0.5, r: 0.05 }] }).differences[0].x, 0.1235, 'rounded');

  const problems = (content) => P.HANDLERS.guess_difference.publishProblems(P.parseContent('guess_difference', content)).map((x) => [x.field, x.code]);
  assert.deepEqual(problems({ differences: DIFFS.slice(0, 2) }), [['content.imageA', 'IMAGE_MISSING'], ['content.imageB', 'IMAGE_MISSING'], ['content.differences', 'NOT_ENOUGH_DIFFERENCES']]);
  assert.deepEqual(problems({ ...CONTENT, imageB: img(1000, 800) }), [['content.imageB', 'IMAGE_ASPECT_MISMATCH']]);
  assert.deepEqual(problems({ ...CONTENT, imageB: img(2000, 2010) }), [], 'same shape within 1 %, any size');
  assert.deepEqual(problems({ ...CONTENT, differences: DIFFS.slice(0, 3) }), []);
});

const png = (w, h2, background = '#e53935') => sharp({ create: { width: w, height: h2, channels: 3, background } }).png().toBuffer();
const mediaFile = (rel) => path.join(config.mediaDir, rel);

test('admin: create, differences editor, picture uploads A and B, publish, Featured, audit', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const URL = '/api/v1/admin/puzzles';
  const upload = (id, side, buffer, filename = `${side}.png`, contentType = 'image/png') =>
    api().put(`${URL}/${id}/images/${side}`).set(E).attach('file', buffer, { filename, contentType });
  const publish = (id) => api().post(`${URL}/${id}/publish`).set(E);

  fails(await api().post(URL).set(E).send({ type: 'guess_difference', titleEn: 'x', content: { differences: [{ x: 2, y: 0.5, r: 0.05 }] } }), 400, 'DIFFERENCE_OUT_OF_RANGE');
  const c = await api().post(URL).set(E).send({ type: 'guess_difference', titleEn: 'Village', titleGu: 'ગામ', ageGroups: [KID],
    content: { differences: DIFFS.slice(0, 2), imageA: img(10, 10, 'sneaky') } });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const { id } = c.body.puzzle;
  assert.deepEqual(c.body.puzzle.content, { imageA: null, imageB: null, differences: DIFFS.slice(0, 2) }, 'pictures only by upload');
  assert.deepEqual(c.body.puzzle.publishProblems.map((x) => x.code), ['IMAGE_MISSING', 'IMAGE_MISSING', 'NOT_ENOUGH_DIFFERENCES']);
  const nope = await publish(id);
  fails(nope, 400, 'PUZZLE_NOT_PUBLISHABLE');

  // uploads
  fails(await upload(id, 'c', await png(100, 100)), 400, 'VALIDATION_ERROR');
  fails(await upload(id, 'a', Buffer.from('hello'), 'a.txt', 'text/plain'), 400, 'FILE_TYPE_NOT_ALLOWED');
  fails(await upload(id, 'a', Buffer.from('not a png'), 'a.png'), 400, 'IMAGE_INVALID');
  const ws = await addWordSearch();
  fails(await upload(ws, 'a', await png(100, 100)), 400, 'PUZZLE_TYPE_MISMATCH');
  const ua = await upload(id, 'a', await png(1200, 800));
  assert.equal(ua.status, 200, JSON.stringify(ua.body));
  const a = ua.body.puzzle.content.imageA;
  assert.deepEqual([a.width, a.height, a.fileName, a.url, a.version], [1200, 800, 'a.png', `${config.publicBaseUrl}/media/${a.path}`, a.sha256.slice(0, 16)]);
  assert.ok(fs.existsSync(mediaFile(a.path)));
  const ub = await upload(id, 'b', await png(1000, 1000, '#1e88e5'));
  assert.equal(ub.status, 200, JSON.stringify(ub.body));
  const wrongB = ub.body.puzzle.content.imageB;
  assert.deepEqual(ub.body.puzzle.publishProblems.map((x) => x.code), ['IMAGE_ASPECT_MISMATCH', 'NOT_ENOUGH_DIFFERENCES']);
  const rb = await upload(id, 'b', await png(600, 400, '#43a047'), 'b.jpg.png');
  assert.equal(rb.status, 200, JSON.stringify(rb.body));
  assert.ok(!fs.existsSync(mediaFile(wrongB.path)), 'the replaced picture is removed');

  // the differences editor: the whole list; the stored pictures stay
  const patch = (b) => api().patch(`${URL}/${id}`).set(E).send(b);
  fails(await patch({ content: { differences: [{ x: 0.5, y: 0.5, r: 0.1 }, { x: 0.6, y: 0.5, r: 0.1 }] } }), 400, 'DIFFERENCES_OVERLAP');
  const u = await patch({ content: { ...rb.body.puzzle.content, differences: DIFFS, imageB: null } });
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.deepEqual([u.body.puzzle.content.differences, u.body.puzzle.content.imageB.path, u.body.puzzle.publishProblems], [DIFFS, rb.body.puzzle.content.imageB.path, []]);
  assert.equal((await publish(id)).body.puzzle.status, 'published');

  // published: must stay publishable
  fails(await patch({ content: { differences: DIFFS.slice(0, 2) } }), 400, 'PUZZLE_NOT_PUBLISHABLE');
  const bad = await upload(id, 'b', await png(500, 500));
  fails(bad, 400, 'PUZZLE_NOT_PUBLISHABLE');
  assert.equal(bad.body.error.details[0].code, 'IMAGE_ASPECT_MISMATCH');
  fails(await api().delete(`${URL}/${id}/images/a`).set(E), 400, 'PUZZLE_NOT_PUBLISHABLE');
  assert.equal(fs.readdirSync(path.join(config.mediaDir, 'puzzles')).length, 2, 'the refused upload left no file');

  // Featured and the app
  assert.equal((await api().put(`${URL}/featured/${etDate()}`).set(E).send({ puzzleId: id })).status, 200);
  const { kids: [kid] } = await family();
  const l = await api().get('/api/v1/puzzles').set(kid.auth);
  assert.deepEqual([l.body.featured.id, l.body.featured.type], [id, 'guess_difference']);
  const s = await start(kid, id);
  assert.deepEqual([s.body.puzzle.featured, s.body.content.width, s.body.content.height, s.body.content.differenceCount], [true, 1200, 800, 5]);

  // unpublish, remove a picture, delete: the files go
  assert.equal((await api().post(`${URL}/${id}/unpublish`).set(E)).status, 200);
  const d = await api().delete(`${URL}/${id}/images/a`).set(E);
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.puzzle.content.imageA, null);
  fails(await api().delete(`${URL}/${id}/images/a`).set(E), 404, 'IMAGE_NOT_FOUND');
  assert.equal((await api().delete(`${URL}/${id}`).set(A)).status, 200);
  assert.ok(fs.existsSync(mediaFile(rb.body.puzzle.content.imageB.path)), 'still being played: kept');
  await h.query('UPDATE puzzle_sessions SET completed_at = UTC_TIMESTAMP()');
  await P.removeImageIfUnused(rb.body.puzzle.content.imageB.path);
  assert.ok(!fs.existsSync(mediaFile(rb.body.puzzle.content.imageB.path)), 'then removed');

  const log = (await h.query("SELECT action FROM audit_log WHERE action LIKE 'puzzle.%' ORDER BY id")).map((x) => x.action);
  assert.deepEqual(log.filter((x) => x.startsWith('puzzle.image')), ['puzzle.image_uploaded', 'puzzle.image_uploaded', 'puzzle.image_replaced', 'puzzle.image_removed']);
  assert.equal((await api().get(`${URL}?type=guess_difference`).set(E)).body.total, 0);
});

test('sample Guess the Difference puzzles: pictures stored, playable to the end', async () => {
  const { seedSamples } = require('../src/utils/puzzleSamples');
  await seedSamples();
  const rows = await P.hydrate(await h.query("SELECT * FROM puzzles WHERE type = 'guess_difference' ORDER BY id"));
  assert.equal(rows.length, 5);
  for (const { row, p } of rows) {
    assert.ok(row.title_en.startsWith('[Sample]') && row.is_sample && row.status === 'published');
    assert.deepEqual(p.ageGroups.length, 8);
    assert.equal(p.content.differences.length, 5);
    for (const side of ['imageA', 'imageB']) assert.ok(fs.existsSync(mediaFile(p.content[side].path)), side);
    assert.notEqual(p.content.imageA.sha256, p.content.imageB.sha256);
  }
  const { kids: [kid] } = await family();
  const { row, p } = rows[0];
  const s = await started(kid, row.id);
  await findAll(kid, s, p.content.differences);
  const r = await complete(kid, s);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sparksEarned, 5);
});

test('taps are rate limited per session (120 a minute), hints per IP', async (t) => {
  t.after(() => { rateLimits.testing.enabled = false; });
  rateLimits.testing.enabled = true;
  const one = randomUUID();
  let r;
  for (let i = 0; i < 121; i++) r = await api().post(`/api/v1/puzzle-sessions/${one}/tap`).send({ x: 0.5, y: 0.5 });
  fails(r, 429, 'RATE_LIMITED');
  assert.equal((await api().post(`/api/v1/puzzle-sessions/${one.toUpperCase()}/tap`)).status, 429, 'any case');
  assert.equal((await api().post(`/api/v1/puzzle-sessions/${randomUUID()}/tap`)).status, 401, 'another session is not limited');
  for (let i = 0; i < 61; i++) r = await api().post(`/api/v1/puzzle-sessions/${randomUUID()}/hint`);
  fails(r, 429, 'RATE_LIMITED');
});
