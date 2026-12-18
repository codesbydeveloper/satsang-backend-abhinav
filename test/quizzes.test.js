// Milestone 3, chunk 3.2: quiz play — list (age filtering), start (no answers), submit (owner, once, not expired,
// grading of every type, Sparks rules), the referral hook and the quiz rules in the Sparks config.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const h = require('./helpers');
const { api, bearer } = h;
const config = require('../src/config');
const Q = require('../src/utils/questions');
const { tx } = require('../src/db');
const rateLimits = require('../src/middleware/rateLimit');
const { etDate } = require('../src/utils/time');
const referrals = require('../src/utils/referrals');
const svc = require('../src/services/quizzes');

beforeEach(h.resetDb);
after(() => h.pool.end());

const KID = 'Bals/Balikas B';       // 8 years
const OLDER = 'Kishors/Kishoris'; // 14 years
const TYPES = ['multiple_choice', 'multi_select', 'true_false', 'arrange_order'];
let seq = 0;

/** Inserts n published questions (the four types in turn). */
async function addQuestions(groupId, n, { ageGroups = [KID], useIn = 'both', status = 'published' } = {}) {
  const ids = [];
  for (let i = 0; i < n; i++) {
    const type = TYPES[i % 4];
    const o = (k, extra) => ({ textEn: `Option ${k}`, textGu: `વિકલ્પ ${k}`, isCorrect: false, correctPosition: null, ...extra });
    const options = {
      multiple_choice: [o(1), o(2, { isCorrect: true }), o(3)],
      multi_select: [o(1, { isCorrect: true }), o(2), o(3, { isCorrect: true })],
      true_false: [o(1), o(2, { isCorrect: true })],
      arrange_order: [o(1, { correctPosition: 1 }), o(2, { correctPosition: 2 }), o(3, { correctPosition: 3 })],
    }[type];
    const q = Q.normalise({ mode: 'satsang', quizGroupId: groupId, type, textEn: `Question ${++seq}`, textGu: `પ્રશ્ન ${seq}`, explanationEn: `SECRET ${seq}`, explanationGu: `રહસ્ય ${seq}`,
      difficulty: 'easy', useIn, ageGroups, options });
    ids.push(await tx((c) => Q.insertQuestion(c, q, { status })));
  }
  return ids;
}
const groups = async () => (await h.query("SELECT id FROM quiz_groups WHERE mode = 'satsang' ORDER BY sort_order")).map((g) => Number(g.id));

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

const list = (k, qs = '') => api().get(`/api/v1/quizzes${qs}`).set(k.auth);
const start = (k, g) => api().post(`/api/v1/quizzes/${g}/start`).set(k.auth);
const submit = (k, id, answers) => api().post(`/api/v1/quiz-sessions/${id}/submit`).set(k.auth).send({ answers });
const balance = async (id) => Number((await h.query('SELECT balance FROM profile_sparks WHERE profile_id = ?', [id]))[0]?.balance || 0);
const quizTx = (id) => h.query("SELECT * FROM sparks_transactions WHERE profile_id = ? AND type = 'quiz'", [id]);

/** Answers for a started quiz: the first `right` questions right (from the DB), the others wrong. */
async function answersFor(started, right) {
  const out = [];
  for (const [i, q] of started.questions.entries()) {
    const ids = Q.correctIds((await Q.loadQuestion(q.id)).q);
    const wrong = q.type === 'arrange_order' ? [...ids].reverse() : [q.options.find((o) => !ids.includes(o.id)).id];
    out.push({ questionId: q.id, optionIds: i < right ? ids : wrong });
  }
  return out;
}
async function play(k, g, right) {
  const s = await start(k, g);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const r = await submit(k, s.body.sessionId, await answersFor(s.body, right));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

test('GET /quizzes: groups with 5+ usable questions for the profile\'s age group', async () => {
  const [g1, g2, g3, g4] = await groups();
  await addQuestions(g1, 6);
  await addQuestions(g1, 3, { ageGroups: [OLDER] });
  await addQuestions(g2, 4);                                   // too few ...
  await addQuestions(g2, 3, { status: 'draft' });              // ... drafts,
  await addQuestions(g2, 3, { useIn: 'games' });               // ... games-only and archived do not count
  await addQuestions(g2, 3, { status: 'archived' });
  await addQuestions(g3, 5, { ageGroups: [OLDER], useIn: 'quizzes' });
  await addQuestions(g4, 5);
  await h.query('UPDATE quiz_groups SET is_active = 0 WHERE id = ?', [g4]);
  const { kids: [kid, teen], parent } = await family([8, 14]);

  const r = await list(kid);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ageGroup, KID);
  assert.deepEqual(r.body.quizzes, [{ id: g1, mode: 'satsang', name: { en: 'Sabha 1-10', gu: null }, type: 'sabha_range', questionCount: 6, doneToday: false }]);
  assert.deepEqual((await list(teen)).body.quizzes.map((q) => [q.id, q.questionCount]), [[g3, 5]]);
  assert.deepEqual((await list(kid, '?mode=sanatan')).body.quizzes, []);

  // start follows the same rules
  for (const g of [g2, g3, g4, 999999]) {
    const s = await start(kid, g);
    assert.equal(s.status, 404);
    assert.equal(s.body.error.code, 'QUIZ_NOT_FOUND');
  }
  const own = new Set((await h.query('SELECT question_id AS id FROM question_age_groups WHERE age_group = ?', [KID])).map((x) => Number(x.id)));
  const s = await start(kid, g1);
  assert.equal(s.body.total, 6);
  assert.ok(s.body.questions.every((q) => own.has(q.id)), 'only this age group\'s questions');

  // login and an active profile are needed
  assert.equal((await api().get('/api/v1/quizzes')).status, 401);
  assert.equal((await api().post(`/api/v1/quizzes/${g1}/start`)).status, 401);
  assert.equal((await api().post(`/api/v1/quiz-sessions/${randomUUID()}/submit`).send({ answers: [] })).status, 401);
  const area = await api().get('/api/v1/quizzes').set(parent.auth);
  assert.equal(area.status, 403);
  assert.equal(area.body.error.code, 'PROFILE_NOT_ACTIVE');
});

test('start: at most 20 questions, 30 minutes, and never an answer or explanation', async () => {
  const [g] = await groups();
  await addQuestions(g, 24);
  const { kids: [kid] } = await family();
  const r = await start(kid, g);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body).sort(), ['expiresAt', 'questions', 'quizGroup', 'sessionId', 'total']);
  assert.equal(r.body.total, 20);
  assert.equal(r.body.questions.length, 20);
  assert.equal(new Set(r.body.questions.map((q) => q.id)).size, 20);
  assert.ok(Math.abs(Date.parse(r.body.expiresAt) - Date.now() - 30 * 60000) < 60000);
  for (const q of r.body.questions) {
    assert.deepEqual(Object.keys(q).sort(), ['difficulty', 'id', 'image', 'mode', 'modes', 'options', 'quizGroup', 'quizGroups', 'text', 'type']);
    for (const o of q.options) assert.deepEqual(Object.keys(o).sort(), ['id', 'text']);
    if (q.type === 'arrange_order') assert.notDeepEqual(q.options.map((o) => o.id), Q.correctIds((await Q.loadQuestion(q.id)).q));
  }
  assert.doesNotMatch(JSON.stringify(r.body), /isCorrect|correct|explanation|SECRET|રહસ્ય/i);
});

test('submit: every type graded, Sparks credited once, answers and explanations returned', async () => {
  const [g] = await groups();
  await addQuestions(g, 8);
  const { kids: [kid] } = await family();
  const before = await balance(kid.id);
  const s = (await start(kid, g)).body;
  const answers = await answersFor(s, 8);
  for (const a of answers) if (s.questions.find((q) => q.id === a.questionId).type === 'multi_select') a.optionIds.reverse();   // any order
  const r = await submit(kid, s.sessionId, answers);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.score, { correct: 8, total: 8, percent: 100 });
  assert.equal(r.body.sparksEarned, 20);
  assert.equal(r.body.reason, 'FULL');
  assert.equal(r.body.practice, false);
  assert.equal(r.body.balance.balance, before + 20);
  assert.equal(await balance(kid.id), before + 20);
  for (const x of r.body.results) {
    assert.equal(x.correct, true);
    assert.equal(x.correctAnswer.length, x.correctOptionIds.length);
    assert.match(x.correctAnswer[0].en, /^Option/);
    assert.match(x.correctAnswer[0].gu, /^વિકલ્પ/);
    assert.match(x.explanation.en, /^SECRET/);
    assert.match(x.explanation.gu, /^રહસ્ય/);
  }
  const t = await quizTx(kid.id);
  assert.equal(t.length, 1);
  assert.equal(t[0].transaction_id, `quiz-${s.sessionId}`);
  assert.equal((await list(kid)).body.quizzes[0].doneToday, true);

  // all wrong: every type graded wrong too
  const none = await play(kid, g, 0);
  assert.equal(none.score.correct, 0);
});

test('submit: another child, the same family or not → 404; nothing is submitted', async () => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [a, b] } = await family([8, 8]);
  const { kids: [stranger] } = await family([8], 'other@example.org');
  const s = (await start(a, g)).body;
  const answers = await answersFor(s, 5);
  for (const k of [b, stranger]) {
    const r = await submit(k, s.sessionId, answers);
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, 'QUIZ_SESSION_NOT_FOUND');
  }
  assert.equal((await submit(a, randomUUID(), [])).status, 404);
  assert.equal((await submit(a, s.sessionId, answers)).body.sparksEarned, 20, 'the owner still can');
});

test('submit: once only, also when two arrive together', async () => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const s = (await start(kid, g)).body;
  const answers = await answersFor(s, 5);
  const both = await Promise.all([submit(kid, s.sessionId, answers), submit(kid, s.sessionId, answers)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const again = await submit(kid, s.sessionId, answers);
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'QUIZ_ALREADY_SUBMITTED');
  assert.equal(again.body.results, undefined);
  assert.equal((await quizTx(kid.id)).length, 1);
});

test('submit: expired session → 409, no Sparks', async () => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const s = (await start(kid, g)).body;
  await h.query('UPDATE quiz_sessions SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE id = ?', [s.sessionId]);
  const r = await submit(kid, s.sessionId, await answersFor(s, 5));
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'QUIZ_SESSION_EXPIRED');
  assert.equal((await quizTx(kid.id)).length, 0);
});

test('submit: bad answers (a question twice, not in the quiz, invalid) → 400 and the quiz stays open', async () => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const s = (await start(kid, g)).body;
  const a = await answersFor(s, 5);
  assert.equal((await submit(kid, s.sessionId, [a[0], a[0]])).body.error.code, 'DUPLICATE_QUESTION');
  assert.equal((await submit(kid, s.sessionId, [{ questionId: 999999, optionIds: [1] }])).body.error.code, 'QUESTION_NOT_IN_QUIZ');
  assert.equal((await submit(kid, s.sessionId, 'x')).status, 400);
  assert.equal((await submit(kid, 'not-a-uuid', a)).status, 400);
  // unanswered questions are wrong
  assert.deepEqual((await submit(kid, s.sessionId, a.slice(0, 4))).body.score, { correct: 4, total: 5, percent: 80 });
});

test('low score: below 50% = 0 Sparks; exactly 50% earns', async () => {
  const [g] = await groups();
  await addQuestions(g, 10);
  const { kids: [kid] } = await family();
  const low = await play(kid, g, 4);
  assert.deepEqual([low.score.percent, low.sparksEarned, low.reason], [40, 0, 'LOW_SCORE']);
  assert.equal((await list(kid)).body.quizzes[0].doneToday, false, 'a low score can be tried again');
  const half = await play(kid, g, 5);
  assert.deepEqual([half.score.percent, half.sparksEarned, half.reason], [50, 20, 'FULL'], 'the low score did not use up the full reward');
});

test('Sparks once per quiz group, profile and game day', async () => {
  const [g1, g2] = await groups();
  await addQuestions(g1, 5);
  await addQuestions(g2, 5);
  const { kids: [kid, sibling] } = await family([8, 8]);
  assert.equal((await play(kid, g1, 5)).sparksEarned, 20);
  const again = await play(kid, g1, 5);
  assert.deepEqual([again.sparksEarned, again.reason], [0, 'ALREADY_EARNED_TODAY']);
  assert.equal((await play(kid, g2, 5)).sparksEarned, 20, 'another quiz group');
  assert.equal((await play(sibling, g1, 5)).sparksEarned, 20, 'another child');
  assert.equal(String((await h.query('SELECT quiz_day FROM quiz_sessions LIMIT 1'))[0].quiz_day), etDate());

  // two quizzes of one group submitted together: one reward
  await h.query('UPDATE quiz_sessions SET quiz_day = quiz_day - INTERVAL 1 DAY');   // yesterday: earns again, the repeat reward
  const [a, b] = [(await start(kid, g1)).body, (await start(kid, g1)).body];
  const [aa, bb] = [await answersFor(a, 5), await answersFor(b, 5)];
  const both = await Promise.all([submit(kid, a.sessionId, aa), submit(kid, b.sessionId, bb)]);
  assert.deepEqual(both.map((r) => r.body.sparksEarned).sort((x, y) => x - y), [0, 10]);
});

test('the day changes at midnight in New York (DST-aware, as streaks), not in UTC or DASHBOARD_TIMEZONE', async (t) => {
  const tz = config.dashboardTimeZone;
  t.after(() => { config.dashboardTimeZone = tz; });
  config.dashboardTimeZone = 'Asia/Kolkata';
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const profile = (await h.query('SELECT * FROM profiles WHERE id = ?', [kid.id]))[0];
  const at = async (iso) => {
    const now = new Date(iso);
    const s = await svc.start(profile, g, now);
    return (await svc.submit(kid.id, s.sessionId, await answersFor(s, 5), now)).sparksEarned;
  };
  // winter (UTC-5): the day is 05:00Z to 05:00Z
  assert.equal(await at('2026-12-07T18:00:00Z'), 20);   // 7 Dec 13:00 New York (23:30 in India)
  assert.equal(await at('2026-12-07T18:31:00Z'), 0);    // midnight in India: the same game day
  assert.equal(await at('2026-12-08T04:59:00Z'), 0);    // 7 Dec 23:59 New York (a new UTC day)
  assert.equal(await at('2026-12-08T05:01:00Z'), 10);   // 8 Dec 00:01 New York (a repeat: 50%)
  // summer (UTC-4)
  assert.equal(await at('2026-07-08T03:58:00Z'), 10);   // 7 Jul 23:58 New York
  assert.equal(await at('2026-07-08T03:59:00Z'), 0);
  assert.equal(await at('2026-07-08T04:01:00Z'), 10);   // 8 Jul 00:01 New York
});

test('an admin edit during the quiz does not change the grading', async () => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const s = (await start(kid, g)).body;
  const answers = await answersFor(s, 5);
  for (const q of s.questions) {
    const cur = await Q.loadQuestion(q.id);
    await tx((c) => Q.updateQuestion(c, q.id, Q.normalise(cur.q), null));   // new option ids
  }
  await h.query("UPDATE questions SET status = 'archived'");
  assert.equal((await submit(kid, s.sessionId, answers)).body.score.correct, 5);
});

test('referral hook: called once, on the first quiz with every question answered; the referrer gets their 50', async (t) => {
  const friend = await h.adultLogin('friend@example.org', 'friend_1');
  const friendAuth = bearer(friend.accessToken);
  const code = (await api().get('/api/v1/me/referral').set(friendAuth)).body.code;
  const [g] = await groups();
  await addQuestions(g, 5);
  const { parent, kids: [kid] } = await family();
  const ap = await api().post('/api/v1/me/referral/apply').set(parent.auth).send({ code });
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  const friendProfile = Number((await h.query("SELECT p.id FROM profiles p JOIN accounts a ON a.id = p.account_id WHERE a.email = 'friend@example.org'"))[0].id);
  const before = await balance(friendProfile);

  const hook = t.mock.method(referrals, 'onFirstQuizCompleted');
  await start(kid, g);
  assert.equal(hook.mock.callCount(), 0, 'starting is not completing');
  // incomplete quizzes do not count: one left out, one empty, one with an option of no question
  for (const spoil of [(a) => a.slice(1), (a) => [{ ...a[0], optionIds: [] }, ...a.slice(1)], (a) => [{ ...a[0], optionIds: [99999999] }, ...a.slice(1)], () => []]) {
    const s = (await start(kid, g)).body;
    assert.equal((await submit(kid, s.sessionId, spoil(await answersFor(s, 5)))).status, 200);
  }
  assert.equal(hook.mock.callCount(), 0, 'not every question answered');
  assert.equal(await balance(friendProfile), before);
  assert.equal((await play(kid, g, 0)).score.correct, 0);   // every question answered, all wrong
  assert.equal(hook.mock.callCount(), 1);
  assert.equal(Number(hook.mock.calls[0].arguments[0]), Number(kid.id));
  assert.equal(await balance(friendProfile), before + 50);
  await play(kid, g, 5);
  assert.equal(hook.mock.callCount(), 1, 'only the first completed quiz');
  assert.equal(await balance(friendProfile), before + 50);
});

test('Sparks and submit are one transaction: a failure undoes both and the quiz can be sent again', async (t) => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const s = (await start(kid, g)).body;
  const answers = await answersFor(s, 5);
  t.mock.method(console, 'error', () => {});
  const broken = t.mock.method(referrals, 'onFirstQuizCompleted', async () => { throw new Error('boom'); });
  assert.equal((await submit(kid, s.sessionId, answers)).status, 500);
  assert.equal((await quizTx(kid.id)).length, 0);
  broken.mock.restore();
  assert.equal((await submit(kid, s.sessionId, answers)).body.sparksEarned, 20);
});

test('question stats: each question once per submit (unanswered = wrong), nothing on start, double or failed submits', async (t) => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const stats = async (id) => (await api().get(`/api/v1/admin/questions/${id}`).set(A)).body.question.stats;
  const [g] = await groups();
  const ids = await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  const s = (await start(kid, g)).body;
  for (const id of ids) assert.deepEqual(await stats(id), { timesAnswered: 0, timesCorrect: 0, correctRate: null });

  // a failed submit counts nothing
  t.mock.method(console, 'error', () => {});
  const broken = t.mock.method(referrals, 'onFirstQuizCompleted', async () => { throw new Error('boom'); });
  assert.equal((await submit(kid, s.sessionId, await answersFor(s, 5))).status, 500);
  broken.mock.restore();

  // one unanswered, one multi-select with only part of the set (wrong), the others right
  const all = await answersFor(s, 5);
  const typeOf = (a) => s.questions.find((q) => q.id === a.questionId).type;
  const multi = all.find((a) => typeOf(a) === 'multi_select');
  multi.optionIds = multi.optionIds.slice(0, 1);
  const skipped = all.find((a) => typeOf(a) === 'true_false');
  const answers = all.filter((a) => a !== skipped);
  const both = await Promise.all([submit(kid, s.sessionId, answers), submit(kid, s.sessionId, answers)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await submit(kid, s.sessionId, answers)).status, 409);
  for (const id of ids) {
    const right = id !== skipped.questionId && id !== multi.questionId ? 1 : 0;
    assert.deepEqual(await stats(id), { timesAnswered: 1, timesCorrect: right, correctRate: right }, `question ${id}`);
  }

  // the next quiz adds to them; a question deleted during the quiz does not break the submit
  const s2 = (await start(kid, g)).body;
  const a2 = await answersFor(s2, 5);
  await h.query('DELETE FROM questions WHERE id = ?', [ids[0]]);
  assert.equal((await submit(kid, s2.sessionId, a2)).body.score.correct, 5);
  assert.deepEqual(await stats(skipped.questionId), { timesAnswered: 2, timesCorrect: 1, correctRate: 0.5 });
});

test('quiz rules in the Sparks config: defaults, change (audited), validation, effect', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const URL = '/api/v1/admin/sparks/config';
  const put = (b) => api().put(URL).set(A).send(b);
  assert.deepEqual((await api().get(URL).set(A)).body.quizRules, { minScorePercent: 50, rewardsPerGroupPerDay: 1, quizRepeatRewardPercent: 50, questionsPerQuiz: 20 });
  for (const bad of [{}, { quizRules: {} }, { quizRules: { minScorePercent: 101 } }, { quizRules: { rewardsPerGroupPerDay: 0 } }, { quizRules: { quizRepeatRewardPercent: 101 } },
    { quizRules: { quizRepeatRewardPercent: -1 } }, { quizRules: { questionsPerQuiz: 4 } }, { quizRules: { questionsPerQuiz: 51 } }]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  const r = await put({ quizRules: { minScorePercent: 80, rewardsPerGroupPerDay: 2 }, rewards: [{ activity: 'quiz', ageGroup: KID, sparks: 30 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.quizRules, { minScorePercent: 80, rewardsPerGroupPerDay: 2, quizRepeatRewardPercent: 50, questionsPerQuiz: 20 });
  assert.equal(r.body.quizRulesChanged.length, 2);
  const log = (await h.query("SELECT details FROM audit_log WHERE action = 'sparks.config_changed'"))[0].details;
  assert.equal((typeof log === 'string' ? JSON.parse(log) : log).quizRules.length, 2);

  const [g] = await groups();
  await addQuestions(g, 10);
  const { kids: [kid] } = await family();
  assert.equal((await play(kid, g, 7)).reason, 'LOW_SCORE');
  assert.equal((await play(kid, g, 8)).sparksEarned, 30);
  assert.deepEqual(await play(kid, g, 8).then((x) => [x.sparksEarned, x.reason]), [15, 'REPEAT_REDUCED'], 'twice a day now');
  assert.equal((await play(kid, g, 8)).reason, 'ALREADY_EARNED_TODAY');
});

test('a group with fewer than 20 usable questions: all of them, each once, reused in every quiz; the number is a rule', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const [g1, g2] = await groups();
  const ids = await addQuestions(g1, 7);
  await addQuestions(g1, 3, { ageGroups: [OLDER] });   // another age group: not in the pool
  await addQuestions(g2, 24);                          // another group: not in the pool
  const { kids: [kid] } = await family();
  for (let i = 0; i < 2; i++) {
    const s = (await start(kid, g1)).body;
    assert.equal(s.total, 7);
    assert.deepEqual(s.questions.map((q) => q.id).sort((a, b) => a - b), ids);
  }
  // all 20 of a long quiz can be submitted and earn
  const r = await play(kid, g2, 20);
  assert.deepEqual([r.score.total, r.score.percent, r.reason], [20, 100, 'FULL']);

  const put = await api().put('/api/v1/admin/sparks/config').set(A).send({ quizRules: { questionsPerQuiz: 6 } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal((await start(kid, g1)).body.total, 6);
});

test('rewards: FULL once per group, then REPEAT_REDUCED on later days; the % is a Full Admin rule', async () => {
  const A = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const E = bearer((await h.adminLogin(await h.makeAdmin('editor@example.org', 'content_editor'))).token);
  const URL = '/api/v1/admin/sparks/config';
  const percent = (n, who = A) => api().put(URL).set(who).send({ quizRules: { quizRepeatRewardPercent: n } });
  const nextDay = () => h.query('UPDATE quiz_sessions SET quiz_day = quiz_day - INTERVAL 1 DAY WHERE quiz_day IS NOT NULL');
  const [g1, g2] = await groups();
  await addQuestions(g1, 6);
  await addQuestions(g2, 6);
  const { kids: [kid, sibling] } = await family([8, 8]);
  const got = async (k, g, right = 6) => { const r = await play(k, g, right); return [r.sparksEarned, r.reason]; };

  assert.deepEqual(await got(kid, g1, 2), [0, 'LOW_SCORE']);
  assert.deepEqual(await got(kid, g1), [20, 'FULL']);
  assert.deepEqual(await got(kid, g1), [0, 'ALREADY_EARNED_TODAY']);
  await nextDay();
  assert.deepEqual(await got(kid, g1, 2), [0, 'LOW_SCORE']);
  assert.deepEqual(await got(kid, g1), [10, 'REPEAT_REDUCED']);
  assert.deepEqual(await got(kid, g1), [0, 'ALREADY_EARNED_TODAY']);
  assert.deepEqual(await got(kid, g2), [20, 'FULL'], 'another group');
  assert.deepEqual(await got(sibling, g1), [20, 'FULL'], 'another child');
  assert.deepEqual((await quizTx(kid.id)).map((t) => Number(t.amount)), [20, 10, 20]);

  assert.equal((await percent(25, E)).status, 403);
  const p = await percent(33);
  assert.deepEqual(p.body.quizRulesChanged, [{ rule: 'quizRepeatRewardPercent', from: 50, to: 33 }]);
  await nextDay();
  assert.deepEqual(await got(kid, g1), [7, 'REPEAT_REDUCED'], '6.6 is rounded up');
  await percent(0);
  await nextDay();
  assert.deepEqual(await got(kid, g1), [0, 'NO_REWARD_SET']);
  // no reward set for the activity: nothing earned, so the full reward is still to come
  await api().put(URL).set(A).send({ rewards: [{ activity: 'quiz', ageGroup: KID, sparks: 0 }] });
  await nextDay();
  assert.deepEqual(await got(sibling, g2), [0, 'NO_REWARD_SET']);
  await api().put(URL).set(A).send({ rewards: [{ activity: 'quiz', ageGroup: KID, sparks: 20 }] });
  assert.deepEqual(await got(sibling, g2), [20, 'FULL']);
});

const missed = (k, qs = '') => api().get(`/api/v1/me/missed-questions${qs}`).set(k.auth);
const practice = (k) => api().post('/api/v1/me/missed-questions/practice/start').set(k.auth);
const missedIds = async (k) => (await missed(k)).body.items.map((x) => x.questionId).sort((a, b) => a - b);

test('missed questions: wrong and unanswered ones are listed with the answer, and leave when right in a later quiz', async () => {
  const [g] = await groups();
  await addQuestions(g, 8);
  const { kids: [kid, sibling], parent } = await family([8, 8]);
  assert.deepEqual((await missed(kid)).body, { profileId: kid.id, page: 1, pageSize: 25, total: 0, items: [] });

  const s = (await start(kid, g)).body;
  assert.equal((await missed(kid)).body.total, 0, 'starting is not answering');
  const a = await answersFor(s, 5);                                  // 5 right, 3 wrong ...
  await submit(kid, s.sessionId, a.slice(0, 7));                     // ... one of them left out
  const wrong = a.slice(5).map((x) => x.questionId).sort((x, y) => x - y);
  const r = await missed(kid);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.body.total, 3);
  assert.deepEqual(await missedIds(kid), wrong);
  for (const x of r.body.items) {
    assert.deepEqual(Object.keys(x).sort(), ['correctAnswer', 'correctOptionIds', 'difficulty', 'explanation', 'image', 'missedAt', 'options', 'questionId', 'quizGroup', 'text', 'type']);
    const { q } = await Q.loadQuestion(x.questionId);
    assert.deepEqual(x.text, { en: q.textEn, gu: q.textGu });
    assert.deepEqual(x.options.map((o) => o.id).sort(), q.options.map((o) => o.id).sort());
    assert.match(x.options[0].text.gu, /^વિકલ્પ/);
    assert.deepEqual(x.correctOptionIds, Q.correctIds(q));
    assert.match(x.correctAnswer[0].en, /^Option/);
    assert.deepEqual(x.explanation, { en: q.explanationEn, gu: q.explanationGu });
    assert.deepEqual(x.quizGroup, { id: g, mode: 'satsang', name: { en: 'Sabha 1-10', gu: null }, type: 'sabha_range' });
    assert.ok(Math.abs(Date.parse(x.missedAt) - Date.now()) < 60000, x.missedAt);
  }

  // pages, last missed first
  await h.query('UPDATE profile_missed_questions SET missed_at = missed_at - INTERVAL 1 DAY WHERE question_id = ?', [wrong[0]]);
  const p1 = (await missed(kid, '?pageSize=2')).body;
  const p2 = (await missed(kid, '?pageSize=2&page=2')).body;
  assert.deepEqual([p1.total, p1.items.length, p2.items.map((x) => x.questionId)], [3, 2, [wrong[0]]]);
  assert.equal((await missed(kid, '?pageSize=101')).status, 400);

  // own list only; login and a playing profile are needed
  assert.equal((await missed(sibling)).body.total, 0);
  assert.equal((await api().get('/api/v1/me/missed-questions')).status, 401);
  assert.equal((await missed({ auth: parent.auth })).body.error.code, 'PROFILE_NOT_ACTIVE');
  assert.equal((await practice({ auth: parent.auth })).status, 403);

  // the next quiz: only wrong[0] wrong again (new date), the others right → off the list
  const s2 = (await start(kid, g)).body;
  const right = await answersFor(s2, 8);
  const bad = await answersFor(s2, 0);
  await submit(kid, s2.sessionId, right.map((x, i) => (x.questionId === wrong[0] ? bad[i] : x)));
  const left = (await missed(kid)).body.items;
  assert.deepEqual(left.map((x) => x.questionId), [wrong[0]]);
  assert.ok(Math.abs(Date.parse(left[0].missedAt) - Date.now()) < 60000, 'the date of the last miss');
  await play(kid, g, 8);
  assert.equal((await missed(kid)).body.total, 0);
});

test('missed questions: only questions a quiz can still ask; deleted with the question or the profile', async () => {
  const [g] = await groups();
  const ids = await addQuestions(g, 6);
  const { kids: [kid] } = await family();
  await play(kid, g, 0);
  assert.equal((await missed(kid)).body.total, 6);
  await h.query("UPDATE questions SET status = 'archived' WHERE id = ?", [ids[0]]);
  await h.query('UPDATE question_age_groups SET age_group = ? WHERE question_id = ?', [OLDER, ids[1]]);
  await h.query('DELETE FROM questions WHERE id = ?', [ids[2]]);
  assert.deepEqual(await missedIds(kid), ids.slice(3));
  assert.deepEqual((await practice(kid)).body.questions.map((q) => q.id).sort((a, b) => a - b), ids.slice(3));
  await h.query('UPDATE quiz_groups SET is_active = 0 WHERE id = ?', [g]);
  assert.equal((await missed(kid)).body.total, 0);
  assert.equal((await practice(kid)).status, 404);
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM profile_missed_questions'))[0].n, 5);
  await h.query('DELETE FROM profiles WHERE id = ?', [kid.id]);
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM profile_missed_questions'))[0].n, 0);
});

test('practice: graded, but no Sparks, quiz reward, referral or stats change; once and only its owner', async (t) => {
  const [g] = await groups();
  await addQuestions(g, 8);
  const { kids: [kid, sibling] } = await family([8, 8]);
  const none = await practice(kid);
  assert.deepEqual([none.status, none.body.error.code], [404, 'NO_MISSED_QUESTIONS']);

  // an unfinished quiz, so the first COMPLETED quiz (referral) is still to come
  const s = (await start(kid, g)).body;
  await submit(kid, s.sessionId, (await answersFor(s, 2)).slice(0, 7));   // 2 right, 6 missed
  const before = { ids: await missedIds(kid), balance: await balance(kid.id), stats: await h.query('SELECT * FROM question_stats ORDER BY question_id') };
  assert.equal(before.ids.length, 6);

  const hook = t.mock.method(referrals, 'onFirstQuizCompleted');
  const r = await practice(kid);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body).sort(), ['expiresAt', 'practice', 'questions', 'quizGroup', 'sessionId', 'total']);
  assert.deepEqual([r.body.practice, r.body.quizGroup, r.body.total], [true, null, 6]);
  assert.deepEqual(r.body.questions.map((q) => q.id).sort((a, b) => a - b), before.ids);
  assert.doesNotMatch(JSON.stringify(r.body), /isCorrect|correct|explanation|SECRET|રહસ્ય/i);

  const answers = await answersFor(r.body, 6);
  assert.equal((await submit(sibling, r.body.sessionId, answers)).status, 404);
  const done = await submit(kid, r.body.sessionId, answers);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([done.body.practice, done.body.quizGroupId, done.body.score.percent, done.body.sparksEarned, done.body.reason], [true, null, 100, 0, null]);
  assert.deepEqual([done.body.removedFromMissed, done.body.missedRemaining], [6, 0]);
  assert.match(done.body.results[0].explanation.en, /^SECRET/);
  assert.equal((await submit(kid, r.body.sessionId, answers)).body.error.code, 'QUIZ_ALREADY_SUBMITTED');

  assert.deepEqual({ balance: await balance(kid.id), stats: await h.query('SELECT * FROM question_stats ORDER BY question_id') }, { balance: before.balance, stats: before.stats });
  assert.deepEqual(await missedIds(kid), [], 'all answered right: the list is empty');
  assert.equal(hook.mock.callCount(), 0);
  assert.equal((await list(kid)).body.quizzes[0].doneToday, false);
  const quiz = await play(kid, g, 8);
  assert.deepEqual([quiz.sparksEarned, quiz.reason], [20, 'FULL'], 'the full reward is still there after practice');
  assert.equal(hook.mock.callCount(), 1);
});

test('practice cleans up My Missed Questions: right = removed, wrong = stays (new date), 0 Sparks, own profile only', async () => {
  const [g] = await groups();
  await addQuestions(g, 8);
  const { kids: [kid, sibling] } = await family([8, 8]);
  await play(kid, g, 0);                                   // kid: all 8 missed, and the day's quiz reward is still open
  await play(sibling, g, 0);                               // sibling: the same 8 missed
  const listOf = async (k) => (await missed(k)).body.items.map((x) => [x.questionId, x.missedAt]).sort((a, b) => a[0] - b[0]);
  const siblingBefore = await listOf(sibling);
  assert.equal(siblingBefore.length, 8);
  await h.query('UPDATE profile_missed_questions SET missed_at = missed_at - INTERVAL 2 DAY WHERE profile_id = ?', [kid.id]);
  const balanceBefore = await balance(kid.id);

  const r = (await practice(kid)).body;
  const answers = await answersFor(r, 3);                  // first 3 right, the other 5 wrong
  const rightIds = answers.slice(0, 3).map((a) => a.questionId).sort((a, b) => a - b);
  const wrongIds = answers.slice(3).map((a) => a.questionId).sort((a, b) => a - b);
  const done = await submit(kid, r.sessionId, answers);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.removedFromMissed, 3);
  assert.equal(done.body.missedRemaining, 5);
  assert.deepEqual([done.body.sparksEarned, done.body.reason], [0, null]);
  assert.equal(await balance(kid.id), balanceBefore, 'practice gives 0 Sparks');
  assert.equal((await quizTx(kid.id)).length, 0);

  // right answers are gone, wrong ones stay with the date of this practice
  const left = (await missed(kid)).body;
  assert.deepEqual(left.items.map((x) => x.questionId).sort((a, b) => a - b), wrongIds);
  assert.equal(left.total, done.body.missedRemaining);
  for (const x of left.items) assert.ok(Math.abs(Date.parse(x.missedAt) - Date.now()) < 60000, x.missedAt);
  for (const id of rightIds) assert.ok(!wrongIds.includes(id));

  // the other profile's list is untouched (same questions, same dates)
  assert.deepEqual(await listOf(sibling), siblingBefore);

  // the daily quiz reward is still there after practice
  const quiz = await play(kid, g, 8);
  assert.deepEqual([quiz.sparksEarned, quiz.reason], [20, 'FULL']);
  assert.equal((await missed(kid)).body.total, 0, 'right in a normal quiz: removed too');
  assert.equal((await missed(sibling)).body.total, 8);

  // a practice all wrong: nothing removed, all stay
  await play(kid, g, 0);
  const p2 = (await practice(kid)).body;
  const allWrong = await submit(kid, p2.sessionId, await answersFor(p2, 0));
  assert.deepEqual([allWrong.body.removedFromMissed, allWrong.body.missedRemaining], [0, 8]);
  assert.equal((await missed(kid)).body.total, 8);
});

test('a normal quiz removes a missed question answered right and keeps the others', async () => {
  const [g] = await groups();
  await addQuestions(g, 5);
  const { kids: [kid] } = await family();
  await play(kid, g, 0);
  assert.equal((await missed(kid)).body.total, 5);
  const s = (await start(kid, g)).body;
  const answers = await answersFor(s, 2);
  const done = await submit(kid, s.sessionId, answers);
  assert.equal(done.body.practice, false);
  assert.equal(done.body.removedFromMissed, undefined, 'the normal submit response is unchanged');
  assert.deepEqual(await missedIds(kid), answers.slice(2).map((a) => a.questionId).sort((a, b) => a - b));
});

test('start and submit are rate limited (60 a minute per IP, separately)', async (t) => {
  rateLimits.testing.enabled = true;
  t.after(() => { rateLimits.testing.enabled = false; });
  for (const url of ['/api/v1/quizzes/1/start', `/api/v1/quiz-sessions/${randomUUID()}/submit`]) {
    let last;
    for (let i = 0; i < 61; i++) {
      last = await api().post(url).send({ answers: [] });
      if (i < 60) assert.equal(last.status, 401);
    }
    assert.equal(last.status, 429);
    assert.equal(last.body.error.code, 'RATE_LIMITED');
  }
});

test('/api-docs.json documents the quiz endpoints', async () => {
  const d = (await api().get('/api-docs.json')).body;
  assert.ok(d.paths['/quizzes'].get && d.paths['/quizzes/{groupId}/start'].post && d.paths['/quiz-sessions/{id}/submit'].post);
  assert.ok(d.paths['/me/missed-questions'].get && d.paths['/me/missed-questions/practice/start'].post && d.components.schemas.MissedQuestion);
});
