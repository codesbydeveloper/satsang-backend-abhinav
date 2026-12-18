// Question text limits (client approved, 16 Dec 2026): question 120, option 75 characters, English and Gujarati, counted as
// code points after NFC: admin create / edit / publish / duplicate, both import layouts, the admin config, and questions
// saved before the limits (untouched, playable, listed by npm run check:question-lengths).
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const h = require('./helpers');
const { api, bearer } = h;
const { tx } = require('../src/db');
const config = require('../src/config');
const Q = require('../src/utils/questions');
const I = require('../src/utils/questionImport');

beforeEach(h.resetDb);
after(() => h.pool.end());

const URL = '/api/v1/admin/questions';
const admin = async (role = 'full_admin', email = 'boss@example.org') => bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
/** Gujarati text of exactly n code points: "સ્વામી " repeated (6 + a space), never ending in a space. */
const gu = (n) => { const s = [...'સ્વામી '.repeat(Math.ceil(n / 7))].slice(0, n).join(''); return s.endsWith(' ') ? `${s.slice(0, -1)}મ` : s; };
const en = (n) => 'Abcdefghi '.repeat(Math.ceil(n / 10)).slice(0, n).replace(/ $/, 'x');
const OPTIONS = [{ textEn: 'One', textGu: 'એક', isCorrect: true }, { textEn: 'Two', textGu: 'બે' }, { textEn: 'Three', textGu: 'ત્રણ' }];
const body = (extra = {}) => ({ modes: ['satsang'], type: 'multiple_choice', difficulty: 'easy', useIn: 'both', textEn: 'Question?', textGu: 'પ્રશ્ન?',
  ageGroups: ['Bals/Balikas B'], options: OPTIONS, ...extra });
const withOption = (i, o) => OPTIONS.map((x, k) => (k === i ? { ...x, ...o } : x));
const invalid = (r, details) => {
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.error.code, 'QUESTION_INVALID');
  assert.equal(r.body.error.message, details[0][1]);
  assert.deepEqual(r.body.error.details.map((d) => [d.field, d.message]), details);
};

test('counting: code points after NFC, not UTF-16 units or bytes', () => {
  assert.deepEqual(config.questionLimits, { QUESTION_MAX: 120, OPTION_MAX: 75 });
  assert.deepEqual([Q.textLength('સ્વામી'), Q.textLength('  ક્ષ  '), Q.textLength(''), Q.textLength(null)], [6, 3, 0, 0]);
  assert.equal(Q.textLength('é'), 1, 'NFC: e + accent = é');
  assert.deepEqual(['🪔'.length, Q.textLength('🪔')], [2, 1]);
  assert.deepEqual([Q.textLength(gu(120)), Q.textLength(gu(75)), Q.textLength(en(121))], [120, 75, 121]);
  assert.ok(Buffer.byteLength(gu(120)) > 300);
});

test('admin: exactly 120 / 75 is saved and published, 121 / 76 is refused with a message per field', async () => {
  const A = await admin('content_editor');
  const post = (b) => api().post(URL).set(A).send(body(b));
  const full = await post({ textEn: en(120), textGu: gu(120), options: OPTIONS.map((o) => ({ ...o, textEn: en(75), textGu: gu(75) })) });
  assert.equal(full.status, 201, JSON.stringify(full.body));
  const { id } = full.body.question;
  const row = (await h.query('SELECT text_gu FROM questions WHERE id = ?', [id]))[0];
  assert.equal(row.text_gu, gu(120), 'stored whole');
  assert.equal((await api().post(`${URL}/${id}/publish`).set(A)).status, 200);
  // spaces around the text and decomposed or 2-unit characters do not count extra
  assert.equal((await post({ textEn: `  ${en(120)}  `, options: withOption(0, { textEn: 'é'.repeat(75), textGu: '🪔'.repeat(75) }) })).status, 201);

  invalid(await post({ textEn: en(121) }), [['textEn', 'English question is 121 characters (max 120)']]);
  invalid(await post({ textGu: gu(121) }), [['textGu', 'Gujarati question is 121 characters (max 120)']]);
  invalid(await post({ options: withOption(0, { textEn: en(76) }) }), [['options.0.textEn', 'English option 1 is 76 characters (max 75)']]);
  invalid(await post({ options: withOption(2, { textGu: gu(82) }) }), [['options.2.textGu', 'Gujarati option 3 is 82 characters (max 75)']]);
  invalid(await post({ textGu: gu(700), options: withOption(1, { textEn: en(600), textGu: gu(76) }) }), [['textGu', 'Gujarati question is 700 characters (max 120)'],
    ['options.1.textEn', 'English option 2 is 600 characters (max 75)'], ['options.1.textGu', 'Gujarati option 2 is 76 characters (max 75)']]);

  const patch = (b) => api().patch(`${URL}/${id}`).set(A).send(b);
  invalid(await patch({ textGu: gu(121) }), [['textGu', 'Gujarati question is 121 characters (max 120)']]);
  invalid(await patch({ options: withOption(1, { textGu: gu(76) }) }), [['options.1.textGu', 'Gujarati option 2 is 76 characters (max 75)']]);
  assert.equal((await api().get(`${URL}/${id}`).set(A)).body.question.text.gu, gu(120), 'nothing half-saved');

  // explanations keep their limit
  assert.equal((await patch({ explanationEn: en(2000), explanationGu: gu(2000) })).status, 200);
  assert.equal((await patch({ explanationEn: en(2001) })).body.error.code, 'VALIDATION_ERROR');
});

test('admin config: the limits, for both roles; the DB columns are wide enough', async () => {
  for (const [role, email] of [['full_admin', 'boss@example.org'], ['content_editor', 'editor@example.org']]) {
    const r = await api().get(`${URL}/config`).set(await admin(role, email));
    assert.deepEqual([r.status, r.body], [200, { limits: { questionMax: 120, optionMax: 75, explanationMax: 2000 }, quizRules: { questionsPerQuiz: 20, quizRepeatRewardPercent: 50 } }]);
  }
  assert.equal((await api().get(`${URL}/config`)).status, 401);
  const cols = await h.query(`SELECT TABLE_NAME AS t, CHARACTER_MAXIMUM_LENGTH AS n, CHARACTER_SET_NAME AS cs FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('questions', 'question_options') AND COLUMN_NAME IN ('text_en', 'text_gu')`);
  assert.equal(cols.length, 4);
  for (const c of cols) assert.ok(c.cs === 'utf8mb4' && Number(c.n) >= (c.t === 'questions' ? 120 : 75), JSON.stringify(c));
});

test('admin config: quizRules read only for both roles, from the saved Sparks settings; editing stays Full Admin', async () => {
  const A = await admin();
  const E = await admin('content_editor', 'editor@example.org');
  const read = async (auth) => (await api().get(`${URL}/config`).set(auth)).body;
  const sparksRules = async () => (await api().get('/api/v1/admin/sparks/config').set(A)).body.quizRules;
  const change = (auth, quizRules) => api().put('/api/v1/admin/sparks/config').set(auth).send({ quizRules });

  // the defaults, the same for both roles and the same as the Sparks config
  const editor = await read(E);
  assert.deepEqual(editor.quizRules, { questionsPerQuiz: 20, quizRepeatRewardPercent: 50 });
  assert.deepEqual((await read(A)).quizRules, editor.quizRules);
  const s = await sparksRules();
  assert.deepEqual(editor.quizRules, { questionsPerQuiz: s.questionsPerQuiz, quizRepeatRewardPercent: s.quizRepeatRewardPercent });
  assert.deepEqual(editor.limits, { questionMax: 120, optionMax: 75, explanationMax: 2000 }, 'the limits are unchanged');

  // a Full Admin changes them: both roles see the new values at once
  const put = await change(A, { questionsPerQuiz: 25, quizRepeatRewardPercent: 40 });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  for (const auth of [E, A]) assert.deepEqual((await read(auth)).quizRules, { questionsPerQuiz: 25, quizRepeatRewardPercent: 40 });

  // a Content Editor still cannot change (or read) the Sparks settings
  const denied = await change(E, { questionsPerQuiz: 30 });
  assert.equal(denied.status, 403, JSON.stringify(denied.body));
  assert.equal((await api().get('/api/v1/admin/sparks/config').set(E)).status, 403);
  assert.deepEqual((await read(E)).quizRules, { questionsPerQuiz: 25, quizRepeatRewardPercent: 40 }, 'nothing changed');
  assert.equal((await sparksRules()).questionsPerQuiz, 25);
});

const csv = (columns, rows) => Buffer.from([columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => r[c.key] ?? ''))]
  .map((cells) => cells.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n'), 'utf8');
const NEW = { textEn: 'New question?', textGu: 'નવો પ્રશ્ન?', o1en: 'One', o1gu: 'એક', o2en: 'Two', o2gu: 'બે', o3en: 'Three', o3gu: 'ત્રણ', correct: '1', mode: 'Satsang',
  group: 'Sabha 1-10', ages: 'All Age Groups', difficulty: 'Easy', type: 'Multiple Choice', useIn: 'Both', status: 'Reviewed - Ready to Import' };

for (const [name, columns, headers] of [
  ['new', I.NEW_COLUMNS, { textEn: 'ENG. QUESTION', textGu: 'GUJ. QUESTION', o1en: 'ENG. OPT. 1', o3gu: 'GUJ. OPT. 3' }],
  ['old', I.OLD_COLUMNS, { textEn: 'Question (English)', textGu: 'Question (Gujarati)', o1en: 'Option 1 (English)', o3gu: 'Option 3 (Gujarati)' }],
]) {
  test(`import, ${name} layout: 120 / 75 is ready, 121 / 76 is a row error under its column`, async () => {
    const A = await admin();
    const rows = [
      { ...NEW, textEn: en(120), textGu: gu(120), o1en: en(75), o3gu: gu(75) },
      { ...NEW, textEn: en(121) }, { ...NEW, textGu: gu(121) }, { ...NEW, o1en: en(76) }, { ...NEW, o3gu: gu(82) },
      { ...NEW, textEn: en(130), textGu: gu(125), o3gu: gu(76) },
    ];
    const r = await api().post(`${URL}/import/preview`).set(A).attach('file', csv(columns, rows), { filename: 'q.csv' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.summary.ready, r.body.summary.errors], [1, 5], JSON.stringify(r.body.rows));
    assert.deepEqual(r.body.rows.slice(1).map((x) => x.errors), [
      [{ column: headers.textEn, message: 'English question is 121 characters (max 120)' }],
      [{ column: headers.textGu, message: 'Gujarati question is 121 characters (max 120)' }],
      [{ column: headers.o1en, message: 'English option 1 is 76 characters (max 75)' }],
      [{ column: headers.o3gu, message: 'Gujarati option 3 is 82 characters (max 75)' }],
      [{ column: headers.textEn, message: 'English question is 130 characters (max 120)' }, { column: headers.textGu, message: 'Gujarati question is 125 characters (max 120)' },
        { column: headers.o3gu, message: 'Gujarati option 3 is 76 characters (max 75)' }],
    ]);
    const c = await api().post(`${URL}/import/${r.body.importId}/confirm`).set(A);
    assert.equal(c.body.imported, 1, JSON.stringify(c.body));
    assert.equal((await h.query('SELECT text_gu FROM questions'))[0].text_gu, gu(120));
  });
}

test('questions from before the limits: untouched and playable; edit, publish and copy need shorter texts; the check lists them', async () => {
  const A = await admin();
  const groupId = Number((await h.query("SELECT id FROM quiz_groups WHERE mode = 'satsang' AND name_en = 'Sabha 1-10'"))[0].id);
  const long = { textEn: en(400), textGu: gu(300), options: withOption(2, { textGu: gu(200) }), quizGroupIds: [groupId] };
  const add = (b, status) => tx((c) => Q.insertQuestion(c, Q.normalise(body(b)), { status }));   // as saved before the limits
  const id = await add(long, 'published');
  const draft = await add({ ...long, textEn: en(390) }, 'draft');
  for (let i = 0; i < 4; i++) await add({ quizGroupIds: [groupId] }, 'published');   // these fit (a quiz needs 5 questions)
  const stored = async () => [await h.query('SELECT * FROM questions WHERE id IN (?) ORDER BY id', [[id, draft]]), await h.query('SELECT * FROM question_options WHERE question_id IN (?) ORDER BY id', [[id, draft]])];
  const before = await stored();

  // played in full
  const p = await h.parentLogin('parent@example.org');
  const kid = await api().post('/api/v1/profiles').set(p.auth).send({ username: 'kid_long', avatarId: 2, dob: h.dobYearsAgo(8, 5), parentalConsent: true, pin: '1234' });
  const s = await api().post('/api/v1/me/active-profile').set(p.auth).send({ profileId: kid.body.profile.id });
  const quiz = await api().post(`/api/v1/quizzes/${groupId}/start`).set(bearer(s.body.accessToken)).send({});
  assert.equal(quiz.status, 201, JSON.stringify(quiz.body));
  const played = quiz.body.questions.find((q) => q.id === id);
  assert.deepEqual([played.text, played.options.some((o) => o.text.gu === gu(200))], [{ en: en(400), gu: gu(300) }, true]);

  const problems = [['textEn', 'English question is 400 characters (max 120)'], ['textGu', 'Gujarati question is 300 characters (max 120)'],
    ['options.2.textGu', 'Gujarati option 3 is 200 characters (max 75)']];
  const view = (await api().get(`${URL}/${id}`).set(A)).body.question;
  assert.equal(view.status, 'published');
  assert.deepEqual(view.publishProblems.map((x) => [x.field, x.message]), problems, 'the Admin Panel can show what to shorten');
  // any edit, publish or copy: shorten first
  const patch = (b) => api().patch(`${URL}/${id}`).set(A).send(b);
  invalid(await patch({ difficulty: 'hard' }), problems);
  invalid(await patch({ textEn: 'Short?' }), problems.slice(1));
  invalid(await api().post(`${URL}/${draft}/publish`).set(A), [['textEn', 'English question is 390 characters (max 120)'], ...problems.slice(1)]);
  invalid(await api().post(`${URL}/${id}/duplicate`).set(A), problems);
  assert.deepEqual(await stored(), before, 'nothing cut or changed');

  // npm run check:question-lengths: reads only
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'check-question-lengths.js')], { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test' } });
  assert.match(out, new RegExp(`#${id}  published  satsang`));
  assert.match(out, new RegExp(`#${draft}  draft  satsang`));
  assert.match(out, /- Gujarati option 3 is 200 characters \(max 75\)/);
  assert.match(out, /2 question\(s\) to shorten \(published: 1\)/);
  assert.deepEqual(await stored(), before);

  // unpublish still works; shortened: saved and published again
  assert.equal((await api().post(`${URL}/${id}/unpublish`).set(A)).status, 200);
  const fixed = await patch({ textEn: en(120), textGu: gu(120), options: OPTIONS });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal((await api().post(`${URL}/${id}/publish`).set(A)).status, 200);
  assert.deepEqual((await Q.longQuestions()).map((q) => q.id), [draft]);
});
