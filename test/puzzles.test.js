// Milestone 3, Puzzles part 1 (contract 6.6): the puzzle framework + Word Search — list (age filtering, Featured, Coming
// Soon), start (language, whole Gujarati letters), complete (owner, once, not expired, not too fast, Sparks), admin, seed.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const h = require('./helpers');
const { api, bearer } = h;
const P = require('../src/utils/puzzles');
const { tx } = require('../src/db');
const rateLimits = require('../src/middleware/rateLimit');
const { etDate } = require('../src/utils/time');
const svc = require('../src/services/puzzles');

beforeEach(h.resetDb);
after(() => h.pool.end());

const KID = 'Bals/Balikas B';       // 8 years; puzzle reward 5
const OLDER = 'Kishors/Kishoris'; // 14 years
const EN = ['Diwali', 'Holi', 'Navratri', 'Janmashtami', 'Uttarayan'];
const GU = ['સ્વામિનારાયણ', 'કૃષ્ણ', 'લક્ષ્મી', 'રામ', 'સત્સંગ'];
const words = (list) => list.map((word) => ({ word, hint: `hint ${word}` }));
const CONTENT = { wordsEn: words(EN), wordsGu: words(GU) };
let seq = 0;

const addPuzzle = ({ ageGroups = [KID], status = 'published', content = CONTENT } = {}) => tx((c) => P.insertPuzzle(c, {
  type: 'word_search', titleEn: `Puzzle ${++seq}`, titleGu: `કોયડો ${seq}`, ageGroups, content: P.parseContent('word_search', content) }, { status }));
const ids = (puzzles) => puzzles.map((p) => p.id).sort((x, y) => x - y);   // the app's order is shuffled (puzzleDifficulty.test.js)
const feature = (id, date = etDate()) => h.query('REPLACE INTO featured_puzzles (featured_date, puzzle_id) VALUES (?,?)', [date, id]);

/** A parent with children of these ages; each child has its own device session. */
async function family(ages = [8], email = 'parent@example.org') {
  const p = await h.parentLogin(email);
  const kids = [];
  for (const [i, age] of ages.entries()) {
    const r = await api().post('/api/v1/profiles').set(p.auth)
      .send({ username: `kid_${email.slice(0, 3)}_${i}`, avatarId: 2, dob: h.dobYearsAgo(age, 5), parentalConsent: true, pin: '1234' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const l = await api().post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    const s = await api().post('/api/v1/me/active-profile').set(bearer(l.body.accessToken)).send({ profileId: r.body.profile.id });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    kids.push({ id: r.body.profile.id, auth: bearer(s.body.accessToken) });
  }
  return { parent: p, kids };
}

const list = (k) => api().get('/api/v1/puzzles').set(k.auth);
const start = (k, id) => api().post(`/api/v1/puzzles/${id}/start`).set(k.auth);
const complete = (k, id, body) => api().post(`/api/v1/puzzle-sessions/${id}/complete`).set(k.auth).send({ foundWords: EN, durationSeconds: 60, hintsUsed: 0, ...body });
const age = (id, seconds = 60) => h.query('UPDATE puzzle_sessions SET created_at = created_at - INTERVAL ? SECOND WHERE id = ?', [seconds, id]);
const puzzleTx = (id) => h.query("SELECT * FROM sparks_transactions WHERE profile_id = ? AND type = 'puzzle'", [id]);
const fails = (r, status, code) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.error.code, code); };
async function started(k, id) {
  const s = await start(k, id);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  await age(s.body.sessionId);
  return s.body.sessionId;
}
async function play(k, id) {
  const r = await complete(k, await started(k, id));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

test('GET /puzzles: published puzzles of the age group by type, Featured, Coming Soon', async () => {
  const a = await addPuzzle();
  const b = await addPuzzle({ ageGroups: [KID, OLDER] });
  const c = await addPuzzle({ ageGroups: [OLDER] });
  const draft = await addPuzzle({ status: 'draft' });
  await feature(a);
  const { kids: [kid, teen], parent } = await family([8, 14]);

  const r = await list(kid);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ageGroup, KID);
  assert.equal(r.body.date, etDate());
  assert.deepEqual(r.body.types.map((t) => [t.type, t.comingSoon, ids(t.puzzles)]), [
    ['word_search', false, [a, b]], ['guess_difference', false, []], ['jigsaw', false, []],
    ['connect_dots', true, []], ['coloring', true, []], ['crossword', true, []]]);
  const item = r.body.types[0].puzzles[0];
  assert.deepEqual(Object.keys(item), ['id', 'type', 'difficulty', 'title', 'doneToday', 'featured']);
  assert.ok(item.title.en && item.title.gu);
  assert.deepEqual(r.body.featured, { ...item, featured: true, bonusSparks: 10 });

  const t = await list(teen);
  assert.deepEqual(ids(t.body.types[0].puzzles), [b, c]);
  assert.equal(t.body.featured, null, 'the Featured puzzle is not for this age group');
  await feature(a, '2020-01-01');
  await h.query('DELETE FROM featured_puzzles WHERE featured_date = ?', [etDate()]);
  assert.equal((await list(kid)).body.featured, null, 'another day');

  for (const id of [c, draft, 999999]) fails(await start(kid, id), 404, 'PUZZLE_NOT_FOUND');
  assert.equal((await start(kid, 'x')).status, 400);
  assert.equal((await api().get('/api/v1/puzzles')).status, 401);
  assert.equal((await api().post(`/api/v1/puzzles/${a}/start`)).status, 401);
  assert.equal((await api().post(`/api/v1/puzzle-sessions/${randomUUID()}/complete`).send({})).status, 401);
  fails(await api().get('/api/v1/puzzles').set(parent.auth), 403, 'PROFILE_NOT_ACTIVE');
});

test('Gujarati words are sent as whole letters, English in capitals', () => {
  assert.deepEqual(P.lettersOf('સ્વામિનારાયણ'), ['સ્વા', 'મિ', 'ના', 'રા', 'ય', 'ણ']);
  assert.deepEqual(P.lettersOf('લક્ષ્મી'), ['લ', 'ક્ષ્મી']);
  assert.deepEqual(P.lettersOf('કૃષ્ણ'), ['કૃ', 'ષ્ણ']);
  assert.deepEqual(P.lettersOf('જન્માષ્ટમી'), ['જ', 'ન્મા', 'ષ્ટ', 'મી']);
  assert.deepEqual(P.lettersOf('સત્સંગ'), ['સ', 'ત્સં', 'ગ']);
  assert.deepEqual(P.lettersOf('રામ નવમી'), ['રા', 'મ', 'ન', 'વ', 'મી'], 'no cell for a space');
  assert.deepEqual(P.lettersOf('ભગવત્'), ['ભ', 'ગ', 'વ', 'ત્'], 'a halant at the end stays');
  assert.deepEqual(P.lettersOf('Ram-Sita'), [...'RAMSITA']);
  for (const w of GU) {
    assert.equal(P.lettersOf(w).join(''), w);
    assert.ok(P.lettersOf(w).every((l) => !/^\p{M}/u.test(l)), 'no letter starts with a vowel sign');
  }
});

test('start: 30 minutes, words in the content language, fallback to the other language', async () => {
  const both = await addPuzzle();
  const enOnly = await addPuzzle({ content: { wordsEn: words(EN) } });
  const guOnly = await addPuzzle({ content: { wordsGu: words(GU) } });
  const { kids: [kid] } = await family();
  const lang = (l) => h.query('UPDATE profiles SET content_language = ? WHERE id = ?', [l, kid.id]);

  await lang('gu');
  const r = await start(kid, both);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body).sort(), ['content', 'expiresAt', 'puzzle', 'sessionId']);
  const minutes = (new Date(r.body.expiresAt) - Date.now()) / 60000;
  assert.ok(minutes > 29 && minutes <= 30, String(minutes));
  assert.equal(r.body.content.language, 'gu');
  assert.deepEqual(r.body.content.words[0], { word: GU[0], letters: ['સ્વા', 'મિ', 'ના', 'રા', 'ય', 'ણ'], hint: `hint ${GU[0]}` });
  assert.equal((await start(kid, enOnly)).body.content.language, 'en');

  // played in Gujarati, admin edit meanwhile: the session keeps its words
  await h.query('UPDATE puzzles SET content = ? WHERE id = ?', [JSON.stringify({ wordsEn: words(EN), wordsGu: [] }), both]);
  await age(r.body.sessionId);
  const done = await complete(kid, r.body.sessionId, { foundWords: GU.map((w) => w.normalize('NFD')) });
  assert.equal(done.status, 200, JSON.stringify(done.body));

  await lang('en');
  const e = (await start(kid, both)).body.content;
  assert.deepEqual([e.language, e.words.map((w) => w.word), e.words[2].letters.join('')], ['en', EN, 'NAVRATRI']);
  assert.equal((await start(kid, guOnly)).body.content.language, 'gu');
});

test('complete: every word, only the owner, once, not expired', async () => {
  const id = await addPuzzle();
  const { kids: [kid, sibling] } = await family([8, 8]);
  const { kids: [stranger] } = await family([8], 'other@example.org');
  const s = await started(kid, id);

  for (const other of [sibling, stranger]) fails(await complete(other, s), 404, 'PUZZLE_SESSION_NOT_FOUND');
  fails(await complete(kid, randomUUID()), 404, 'PUZZLE_SESSION_NOT_FOUND');
  fails(await complete(kid, 'abc'), 400, 'VALIDATION_ERROR');
  for (const bad of [{ durationSeconds: -1 }, { durationSeconds: undefined }, { durationSeconds: '60' }, { hintsUsed: -1 }, { foundWords: 'Holi' }]) fails(await complete(kid, s, bad), 400, 'VALIDATION_ERROR');
  fails(await complete(kid, s, { foundWords: EN.slice(1) }), 400, 'PUZZLE_NOT_COMPLETE');
  fails(await complete(kid, s, { foundWords: ['Holi', 'Holi', 'holi'] }), 400, 'PUZZLE_NOT_COMPLETE');
  fails(await complete(kid, s, { foundWords: undefined }), 400, 'PUZZLE_NOT_COMPLETE');
  fails(await complete(kid, s, { foundWords: [...EN, 'Krishna'] }), 400, 'WORD_NOT_IN_PUZZLE');
  assert.equal((await puzzleTx(kid.id)).length, 0);

  // any case; two at the same time: one wins
  const both = await Promise.all([1, 2].map(() => complete(kid, s, { foundWords: EN.map((w) => w.toUpperCase()), hintsUsed: 2 })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  fails(both.find((r) => r.status === 409), 409, 'PUZZLE_ALREADY_COMPLETED');
  fails(await complete(kid, s), 409, 'PUZZLE_ALREADY_COMPLETED');
  assert.equal((await puzzleTx(kid.id)).length, 1);
  const row = (await h.query('SELECT * FROM puzzle_sessions WHERE id = ?', [s]))[0];
  assert.deepEqual([row.duration_seconds, row.hints_used, row.sparks_earned, String(row.puzzle_day)], [60, 2, 5, etDate()]);

  const late = await started(sibling, id);
  await h.query('UPDATE puzzle_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE id = ?', [late]);
  fails(await complete(sibling, late), 409, 'PUZZLE_SESSION_EXPIRED');
  assert.equal((await puzzleTx(sibling.id)).length, 0);
});

test('complete: too fast is refused by the app\'s time and by the server\'s clock', async () => {
  const id = await addPuzzle();   // 5 words: 15 seconds
  const { kids: [kid] } = await family();
  const s = (await start(kid, id)).body.sessionId;
  const fast = await complete(kid, s, { durationSeconds: 500 });
  fails(fast, 400, 'PUZZLE_TOO_FAST');   // the server's clock: just started
  assert.deepEqual(fast.body.error.details, { minSeconds: 15 });
  await age(s);
  fails(await complete(kid, s, { durationSeconds: 14 }), 400, 'PUZZLE_TOO_FAST');
  assert.equal((await puzzleTx(kid.id)).length, 0);
  const r = await complete(kid, s, { durationSeconds: 15 });   // the session stayed open
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sparksEarned, 5);
});

test('Sparks: once per puzzle, profile and New York day', async () => {
  const a = await addPuzzle();
  const b = await addPuzzle();
  const { kids: [kid, sibling] } = await family([8, 8]);
  const before = Number((await h.query('SELECT balance FROM profile_sparks WHERE profile_id = ?', [kid.id]))[0]?.balance || 0);
  const first = await play(kid, a);
  assert.deepEqual([first.puzzleId, first.sparksEarned, first.featuredBonus, first.reason, first.balance.balance], [a, 5, 0, null, before + 5]);
  const items = (await list(kid)).body.types[0].puzzles;
  assert.deepEqual(Object.fromEntries(items.map((p) => [p.id, p.doneToday])), { [a]: true, [b]: false });
  const again = await play(kid, a);
  assert.deepEqual([again.sparksEarned, again.reason, again.balance.balance], [0, 'ALREADY_EARNED_TODAY', before + 5]);

  // two sessions of one puzzle at the same time: one reward
  const s1 = await started(kid, b);
  const s2 = await started(kid, b);
  const both = await Promise.all([complete(kid, s1), complete(kid, s2)]);
  assert.deepEqual(both.map((r) => r.body.sparksEarned).sort(), [0, 5]);
  assert.equal((await play(sibling, a)).sparksEarned, 5, 'each child on their own');

  await h.query('UPDATE puzzle_sessions SET puzzle_day = puzzle_day - INTERVAL 1 DAY');
  assert.equal((await list(kid)).body.types[0].puzzles.some((p) => p.doneToday), false);
  assert.equal((await play(kid, a)).sparksEarned, 5, 'a new day');

  await h.query("UPDATE sparks_reward_config SET sparks = 0 WHERE activity = 'puzzle'");
  const none = await play(sibling, b);
  assert.deepEqual([none.sparksEarned, none.reason], [0, 'NO_REWARD_SET']);
});

test('Sparks: the day is the New York day (both sides of midnight)', async () => {
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  const profile = (await h.query('SELECT * FROM profiles WHERE id = ?', [kid.id]))[0];
  const done = async (at) => {
    const s = await svc.start(profile, id, new Date(new Date(at).getTime() - 60000));
    return svc.complete(kid.id, s.sessionId, { foundWords: EN, durationSeconds: 60, hintsUsed: 0 }, new Date(at));
  };
  assert.equal((await done('2027-01-15T04:50:00Z')).sparksEarned, 5);                    // 14 Jan, 23:50
  assert.equal((await done('2027-01-15T05:05:00Z')).sparksEarned, 5);                    // 15 Jan, 00:05
  assert.equal((await done('2027-01-16T04:50:00Z')).reason, 'ALREADY_EARNED_TODAY');     // 15 Jan, 23:50
});

test('Featured bonus: today only, once per profile and day', async () => {
  const a = await addPuzzle();
  const b = await addPuzzle();
  const { kids: [kid, sibling] } = await family([8, 8]);
  await feature(a, '2020-01-01');
  await feature(b);
  assert.equal((await play(kid, a)).sparksEarned, 5, 'featured on another day');
  const s = await start(kid, b);
  assert.equal(s.body.puzzle.featured, true);
  const r = await play(kid, b);
  assert.deepEqual([r.sparksEarned, r.featuredBonus, r.reason], [15, 10, null]);
  assert.equal(Number((await puzzleTx(kid.id)).find((t) => t.reference === `puzzle:${b}`).amount), 15);
  const again = await play(kid, b);
  assert.deepEqual([again.sparksEarned, again.featuredBonus], [0, 0]);

  // the Featured puzzle changes during the day: no second bonus
  await play(sibling, b);
  await feature(a);
  assert.deepEqual([(await play(sibling, a)).featuredBonus], [0]);
});

const JIGSAW_RULES = {
  jigsawSessionMinutes: 60,
  jigsawPieces: { Shishu: 9, 'Bals/Balikas A': 12, 'Bals/Balikas B': 16, 'Bals/Balikas C': 25, 'Kishors/Kishoris': 36, 'Yuvak/Yuvatis A': 49, 'Yuvaks/Yuvatis B': 49, Vadil: 25 },
  jigsawRotation: { Shishu: false, 'Bals/Balikas A': false, 'Bals/Balikas B': false, 'Bals/Balikas C': true, 'Kishors/Kishoris': true, 'Yuvak/Yuvatis A': true, 'Yuvaks/Yuvatis B': true, Vadil: true },
};
test('puzzle rules in the Sparks config: defaults, change (audited), validation, effect', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const URL = '/api/v1/admin/sparks/config';
  const put = (b) => api().put(URL).set(A).send(b);
  assert.deepEqual((await api().get(URL).set(A)).body.puzzleRules, { minSecondsPerWord: 3, minSecondsPerDifference: 4, minSecondsPerPiece: 2, rewardsPerPuzzlePerDay: 1, featuredBonus: 10, ...JIGSAW_RULES });
  for (const bad of [{ puzzleRules: {} }, { puzzleRules: { minSecondsPerWord: -1 } }, { puzzleRules: { rewardsPerPuzzlePerDay: 0 } }, { puzzleRules: { featuredBonus: 1.5 } }, { puzzleRules: { minSecondsPerDifference: 61 } }]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  const r = await put({ puzzleRules: { minSecondsPerWord: 0, rewardsPerPuzzlePerDay: 2, featuredBonus: 7 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.puzzleRules, { minSecondsPerWord: 0, minSecondsPerDifference: 4, minSecondsPerPiece: 2, rewardsPerPuzzlePerDay: 2, featuredBonus: 7, ...JIGSAW_RULES });
  assert.deepEqual(r.body.quizRules, { minScorePercent: 50, rewardsPerGroupPerDay: 1, quizRepeatRewardPercent: 50, questionsPerQuiz: 20 });
  const log = P.fromJson((await h.query("SELECT details FROM audit_log WHERE action = 'sparks.config_changed'"))[0].details);
  assert.equal(log.puzzleRules.length, 3);

  const id = await addPuzzle();
  await feature(id);
  const { kids: [kid] } = await family();
  const s = (await start(kid, id)).body.sessionId;
  assert.equal((await complete(kid, s, { durationSeconds: 0 })).body.sparksEarned, 12);
  assert.equal((await play(kid, id)).sparksEarned, 5, 'the second reward without a second bonus');
  assert.equal((await play(kid, id)).reason, 'ALREADY_EARNED_TODAY');
});

test('admin: CRUD, publish / unpublish, roles, audit', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const URL = '/api/v1/admin/puzzles';
  assert.equal((await api().get(URL)).status, 401);
  const post = (b) => api().post(URL).set(E).send({ type: 'word_search', titleEn: 'Festivals', ...b });

  for (const [bad, field, code = 'VALIDATION_ERROR'] of [[{ type: 'crossword' }, 'type'], [{ titleEn: ' ' }, 'titleEn'], [{ ageGroups: ['Kids'] }, 'ageGroups.0'],
    [{ content: { wordsEn: [{ word: 'દિવાળી' }] } }, 'content.wordsEn.0.word', 'WORD_WRONG_SCRIPT'], [{ content: { wordsGu: [{ word: 'Diwali' }] } }, 'content.wordsGu.0.word', 'WORD_WRONG_SCRIPT'],
    [{ content: { wordsGu: [{ word: 'ાકર' }] } }, 'content.wordsGu.0.word', 'WORD_WRONG_SCRIPT'], [{ content: { wordsEn: [{ word: 'A' }] } }, 'content.wordsEn.0.word', 'WORD_LENGTH_INVALID'],
    [{ content: { wordsEn: [{ word: '' }] } }, 'content.wordsEn.0.word'], [{ content: { wordsEn: [{ word: 'Abcdefghijklm' }] } }, 'content.wordsEn.0.word', 'WORD_LENGTH_INVALID'],
    [{ content: { wordsEn: [{ word: 'Holi' }, { word: 'HOLI' }] } }, 'content.wordsEn.1.word', 'DUPLICATE_WORD']]) {
    const r = await post(bad);
    fails(r, 400, code);
    assert.equal(r.body.error.details[0].field, field, JSON.stringify(r.body));
  }

  const c = await post({});
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const { id } = c.body.puzzle;
  assert.deepEqual([c.body.puzzle.status, c.body.puzzle.sortOrder, c.body.puzzle.content], ['draft', 1, { wordsEn: [], wordsGu: [] }]);
  const nope = await api().post(`${URL}/${id}/publish`).set(E);
  fails(nope, 400, 'PUZZLE_NOT_PUBLISHABLE');
  assert.deepEqual(nope.body.error.details.map((x) => x.field), ['titleGu', 'ageGroups', 'content.wordsEn', 'content.wordsGu']);
  const patch = (b) => api().patch(`${URL}/${id}`).set(E).send(b);
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ type: 'jigsaw' })).status, 400);
  const u = await patch({ titleGu: 'તહેવારો', ageGroups: [OLDER, KID], sortOrder: 4, content: CONTENT });
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.deepEqual([u.body.puzzle.ageGroups, u.body.puzzle.sortOrder, u.body.puzzle.content, u.body.puzzle.publishProblems], [[KID, OLDER], 4, CONTENT, []]);
  assert.equal((await api().post(`${URL}/${id}/publish`).set(E)).body.puzzle.status, 'published');
  fails(await api().post(`${URL}/${id}/publish`).set(E), 409, 'STATUS_CONFLICT');
  fails(await patch({ ageGroups: [] }), 400, 'PUZZLE_NOT_PUBLISHABLE');
  fails(await patch({ content: { wordsEn: words(EN.slice(1)) } }), 400, 'PUZZLE_NOT_PUBLISHABLE');
  assert.deepEqual((await api().get(`${URL}/${id}`).set(E)).body.puzzle.content, CONTENT, 'nothing half-saved');

  await addPuzzle({ status: 'draft', ageGroups: [OLDER] });
  const count = async (qs) => (await api().get(URL + qs).set(E)).body.puzzles.map((p) => p.id).length;
  assert.deepEqual([await count(''), await count('?status=draft'), await count(`?ageGroup=${encodeURIComponent(KID)}`), await count('?search=festiv'), await count('?pageSize=1')], [2, 1, 1, 1, 1]);

  // a started session survives unpublish and delete
  const { kids: [kid] } = await family();
  const s = await started(kid, id);
  fails(await api().delete(`${URL}/${id}`).set(E), 403, 'ROLE_FORBIDDEN');
  fails(await api().delete(`${URL}/${id}`).set(A), 409, 'PUZZLE_PUBLISHED');
  assert.equal((await api().post(`${URL}/${id}/unpublish`).set(E)).body.puzzle.status, 'draft');
  fails(await start(kid, id), 404, 'PUZZLE_NOT_FOUND');
  assert.deepEqual((await api().delete(`${URL}/${id}`).set(A)).body, { deleted: true, id });
  fails(await api().get(`${URL}/${id}`).set(A), 404, 'PUZZLE_NOT_FOUND');
  const r = await complete(kid, s);
  assert.deepEqual([r.status, r.body.puzzleId], [200, null]);

  const log = (await h.query("SELECT action FROM audit_log WHERE action LIKE 'puzzle.%' ORDER BY id")).map((x) => x.action);
  assert.deepEqual(log, ['puzzle.created', 'puzzle.updated', 'puzzle.published', 'puzzle.unpublished', 'puzzle.deleted']);
});

test('admin: Word Search words — no spaces or duplicates on any save, 5 per language to publish', async () => {
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const URL = '/api/v1/admin/puzzles';
  const post = (content) => api().post(URL).set(E).send({ type: 'word_search', titleEn: 'Festivals', titleGu: 'તહેવારો', ageGroups: [KID], content });
  const patch = (id, b) => api().patch(`${URL}/${id}`).set(E).send(b);
  const publish = (id) => api().post(`${URL}/${id}/publish`).set(E);

  // an incomplete draft is fine; spaces around a word are trimmed
  const d = await post({ wordsEn: [{ word: ' Holi ' }] });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  assert.equal(d.body.puzzle.content.wordsEn[0].word, 'Holi');
  const { id } = d.body.puzzle;

  const bad = [
    [{ wordsEn: [{ word: 'Ram Navami' }] }, 'WORD_HAS_SPACE', 'content.wordsEn.0.word', 'English: "Ram Navami" has a space: use one word'],
    [{ wordsEn: [{ word: 'Ram\u00a0Navami' }] }, 'WORD_HAS_SPACE', 'content.wordsEn.0.word'],
    [{ wordsEn: [{ word: 'Ram\tNavami' }] }, 'WORD_HAS_SPACE', 'content.wordsEn.0.word'],
    [{ wordsGu: [{ word: 'રામ નવમી' }] }, 'WORD_HAS_SPACE', 'content.wordsGu.0.word', 'Gujarati: "રામ નવમી" has a space: use one word'],
    [{ wordsEn: [{ word: 'Holi' }, { word: 'hOLI' }] }, 'DUPLICATE_WORD', 'content.wordsEn.1.word', 'English: "hOLI" is in the list twice'],
    [{ wordsGu: [{ word: 'હોળી' }, { word: 'રામ' }, { word: 'હોળી ' }] }, 'DUPLICATE_WORD', 'content.wordsGu.2.word'],
  ];
  for (const [content, code, field, message] of bad) {
    for (const r of [await post(content), await patch(id, { content })]) {
      fails(r, 400, code);
      assert.deepEqual(r.body.error.details.map((x) => [x.field, x.code]), [[field, code]]);
      assert.equal(r.body.error.message, message ?? r.body.error.details[0].message);
    }
  }
  const many = await post({ wordsEn: [{ word: 'Ram Navami' }, { word: 'Holi' }, { word: 'HOLI' }] });
  fails(many, 400, 'WORD_HAS_SPACE');
  assert.deepEqual(many.body.error.details.map((x) => x.code), ['WORD_HAS_SPACE', 'DUPLICATE_WORD'], 'every problem is listed');

  // publish: 5 words in both languages
  for (const [content, fields] of [[{ wordsEn: words(EN) }, ['content.wordsGu']], [{ wordsGu: words(GU) }, ['content.wordsEn']],
    [{ wordsEn: words(EN.slice(1)), wordsGu: words(GU.slice(1)) }, ['content.wordsEn', 'content.wordsGu']]]) {
    const u = await patch(id, { content });
    assert.equal(u.status, 200, JSON.stringify(u.body));
    assert.deepEqual(u.body.puzzle.publishProblems.map((x) => x.field), fields);
    const r = await publish(id);
    fails(r, 400, 'PUZZLE_NOT_PUBLISHABLE');
    assert.deepEqual(r.body.error.details.map((x) => [x.field, x.code]), fields.map((f) => [f, 'NOT_ENOUGH_WORDS']));
  }
  assert.equal((await publish(id)).body.error.message, 'Add at least 5 English words (now 4)');
  await patch(id, { content: CONTENT });
  assert.equal((await publish(id)).status, 200);

  // a published puzzle stays publishable
  for (const content of [{ ...CONTENT, wordsGu: words(GU.slice(1)) }, { ...CONTENT, wordsEn: [] }]) fails(await patch(id, { content }), 400, 'PUZZLE_NOT_PUBLISHABLE');
  fails(await patch(id, { content: { ...CONTENT, wordsEn: words([...EN, 'Ram Navami']) } }), 400, 'WORD_HAS_SPACE');
  assert.equal((await patch(id, { content: { ...CONTENT, wordsEn: words([...EN, 'Seva']) } })).status, 200);

  // words saved before these rules: any save or publish asks to fix them
  const store = (status, list) => h.query('UPDATE puzzles SET status = ?, content = ? WHERE id = ?', [status, JSON.stringify({ ...CONTENT, wordsEn: words(list) }), id]);
  await store('draft', [...EN, 'Ram Navami']);
  fails(await patch(id, { sortOrder: 3 }), 400, 'WORD_HAS_SPACE');
  const old = await publish(id);
  fails(old, 400, 'PUZZLE_NOT_PUBLISHABLE');
  assert.equal(old.body.error.details[0].code, 'WORD_HAS_SPACE');
  await store('published', EN.slice(2));
  fails(await patch(id, { sortOrder: 3 }), 400, 'PUZZLE_NOT_PUBLISHABLE');
  assert.equal((await patch(id, { content: CONTENT })).status, 200, 'fixed');
});

test('admin: the Featured puzzle of a day', async () => {
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const URL = '/api/v1/admin/puzzles/featured';
  const a = await addPuzzle();
  const b = await addPuzzle();
  const draft = await addPuzzle({ status: 'draft' });
  const put = (date, puzzleId) => api().put(`${URL}/${date}`).set(E).send({ puzzleId });
  assert.equal((await api().put(`${URL}/${etDate()}`).send({ puzzleId: a })).status, 401);
  for (const bad of ['tomorrow', '2030-02-30', '2030-13-01']) assert.equal((await put(bad, a)).status, 400, bad);
  fails(await put('2020-01-01', a), 400, 'DATE_IN_PAST');
  fails(await put(etDate(), draft), 409, 'PUZZLE_NOT_PUBLISHED');
  fails(await put(etDate(), 999999), 404, 'PUZZLE_NOT_FOUND');

  const r = await put(etDate(), a);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.date, r.body.puzzle.id], [etDate(), a]);
  assert.equal((await put(etDate(), b)).body.puzzle.id, b, 'replaces');
  await put('2030-01-01', a);
  const all = (await api().get(URL).set(E)).body;
  assert.deepEqual(all.featured.map((f) => [f.date, f.puzzle.id]), [[etDate(), b], ['2030-01-01', a]]);
  assert.deepEqual((await api().get(`${URL}?from=2030-01-01&to=2030-01-31`).set(E)).body.featured.length, 1);
  const { kids: [kid] } = await family();
  assert.equal((await list(kid)).body.featured.id, b);
  assert.deepEqual((await api().delete(`${URL}/${etDate()}`).set(E)).body, { cleared: true, date: etDate() });
  fails(await api().delete(`${URL}/${etDate()}`).set(E), 404, 'FEATURED_NOT_FOUND');
  assert.equal((await list(kid)).body.featured, null);
  assert.equal((await h.query("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('puzzle.featured_set', 'puzzle.featured_cleared')"))[0].n, 4);
});

test('sample seed: 5 Word Search + 5 Guess the Difference + 5 Jigsaw puzzles, published, safe to run again, removable', async () => {
  const { seedSamples, removeSamples } = require('../src/utils/puzzleSamples');
  assert.deepEqual(await seedSamples(), { created: 15, skipped: 0 });
  assert.deepEqual(await seedSamples(), { created: 0, skipped: 15 });
  for (const { p } of await P.hydrate(await h.query("SELECT * FROM puzzles WHERE type = 'word_search'"))) {
    assert.doesNotThrow(() => { P.parseContent(p.type, p.content); P.assertPublishable(p); }, p.titleEn);
    assert.ok(p.content.wordsEn.length >= 5 && p.content.wordsGu.length >= 5, p.titleEn);
  }
  const own = await addPuzzle();
  const { kids: [kid] } = await family();
  const items = (await list(kid)).body.types[0].puzzles;
  assert.equal(items.length, 6);
  assert.equal(items.filter((p) => p.title.en.startsWith('[Sample]')).length, 5);
  assert.deepEqual(await removeSamples(), { removed: 15 });
  assert.deepEqual((await list(kid)).body.types[0].puzzles.map((p) => p.id), [own]);
});

test('deleting a profile deletes its puzzle sessions; start and complete are rate limited', async (t) => {
  const id = await addPuzzle();
  const { kids: [kid] } = await family();
  await started(kid, id);
  t.after(() => { rateLimits.testing.enabled = false; });
  rateLimits.testing.enabled = true;
  let r;
  for (let i = 0; i < 61; i++) r = await api().post('/api/v1/puzzles/1/start');
  fails(r, 429, 'RATE_LIMITED');
  for (let i = 0; i < 61; i++) r = await api().post(`/api/v1/puzzle-sessions/${randomUUID()}/complete`);
  fails(r, 429, 'RATE_LIMITED');
  await h.query('DELETE FROM profiles WHERE id = ?', [kid.id]);
  assert.equal((await h.query('SELECT id FROM puzzle_sessions')).length, 0);
});
