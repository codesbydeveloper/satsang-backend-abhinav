// Question import, the client's NEW template layout (Dec 2026): header detection by name, multi-select MODE / QUIZ GROUP /
// AGE GROUPS, per-row checks, True / False without options, statuses, duplicates; one question in BOTH modes (migration
// 034) in the Admin Panel editor, the quiz list / start of both modes, the app sample, the admin list and counts.
// The old layout keeps its own tests in questions.test.js.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { api, bearer } = h;
const { readXlsx } = require('../src/utils/sheetReader');
const { makeXlsx } = require('../src/utils/xlsxWriter');
const { AGE_GROUP_KEYS } = require('../src/utils/ageGroup');

beforeEach(h.resetDb);
after(() => h.pool.end());

const TEMPLATE = path.join(__dirname, '..', 'docs', 'question-template', 'Satsang-Spark-Question-Template.xlsx');
const HEADER = ['ENG. QUESTION', 'GUJ. QUESTION', 'ENG. OPT. 1', 'ENG. OPT. 2', 'ENG. OPT. 3', 'ENG. OPT. 4', 'ENG. OPT. 5', 'ENG. OPT. 6',
  'GUJ. OPT. 1', 'GUJ. OPT. 2', 'GUJ. OPT. 3', 'GUJ. OPT. 4', 'GUJ. OPT. 5', 'GUJ. OPT. 6', 'CORRECT ANSWER', 'MODE', 'QUIZ GROUP / TOPIC',
  'AGE GROUPS', 'DIFFICULTY', 'QUESTION TYPE', 'USE IN', 'IMAGE FILE NAME', 'WRITTEN BY', 'STATUS', 'NOTES', 'Q NO.', 'CHECK'];
const READY = 'Reviewed - Ready to Import';

const admin = async () => bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
const upload = (auth, file, name = 'bank.csv') => api().post('/api/v1/admin/questions/import/preview').set(auth).attach('file', file, { filename: name });
const confirm = (auth, id) => api().post(`/api/v1/admin/questions/import/${id}/confirm`).set(auth);
const csvOf = (rows) => Buffer.from('﻿' + rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\r\n'), 'utf8');
/** A data row in HEADER order from { header: value }. */
const rowOf = (values, header = HEADER) => header.map((hd) => values[hd] ?? '');
const groupId = async (mode, name) => Number((await h.query('SELECT id FROM quiz_groups WHERE mode = ? AND name_en = ?', [mode, name]))[0].id);
const opts = (pairs) => Object.fromEntries(pairs.flatMap(([en, gu], i) => [[`ENG. OPT. ${i + 1}`, en], [`GUJ. OPT. ${i + 1}`, gu]]));

/** A complete, valid Multiple Choice row (override anything). */
const good = (extra = {}) => ({
  'ENG. QUESTION': 'Who founded the Sampraday?', 'GUJ. QUESTION': 'સંપ્રદાયની સ્થાપના કોણે કરી?',
  ...opts([['Bhagwan Swaminarayan', 'ભગવાન સ્વામિનારાયણ'], ['Muktanand Swami', 'મુક્તાનંદ સ્વામી'], ['Gopalanand Swami', 'ગોપાળાનંદ સ્વામી']]),
  'CORRECT ANSWER': '1', MODE: 'Satsang', 'QUIZ GROUP / TOPIC': 'Sabha 1-10', 'AGE GROUPS': 'Bals / Balikas A (5-7)',
  DIFFICULTY: 'Easy', 'QUESTION TYPE': 'Multiple Choice', 'USE IN': 'Both', STATUS: READY, ...extra,
});

test('the new template file: exact headers A … AA, EXAMPLE rows skipped; marked ready → 5 drafts incl. one in both modes', async () => {
  const auth = await admin();
  const file = fs.readFileSync(TEMPLATE);
  const rows = readXlsx(file, 'Questions');
  assert.deepEqual(rows[0], HEADER);

  const as = await upload(auth, file, 'Satsang-Spark-Question-Template.xlsx');
  assert.equal(as.status, 200, JSON.stringify(as.body));
  assert.deepEqual(as.body.summary, { rows: 5, ready: 0, errors: 0, skipped: 5, newQuizGroups: [] });
  assert.ok(as.body.rows.every((x) => x.reason === 'example'));

  // the same examples marked ready (status with an en dash and odd case: still ready)
  const st = HEADER.indexOf('STATUS');
  const ready = rows.map((r, i) => (i && r.length ? r.map((v, c) => (c === st ? 'reviewed – ready to IMPORT' : v)) : r));
  const p = await upload(auth, makeXlsx([{ name: 'How to fill', rows: [['read me']] }, { name: 'Questions', rows: ready }]), 'ready.xlsx');
  assert.deepEqual(p.body.summary, { rows: 5, ready: 5, errors: 0, skipped: 0, newQuizGroups: [] }, JSON.stringify(p.body.rows));
  const both = p.body.rows.find((x) => x.row === 6).question;
  assert.deepEqual(both.modes, ['sanatan', 'satsang']);
  assert.deepEqual(both.quizGroups, ['Sabha 1-10', 'Festivals']);
  assert.deepEqual(both.ageGroups, AGE_GROUP_KEYS);
  assert.equal(both.options, 2);   // True / False without options: True / False added
  const c = await confirm(auth, p.body.importId);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal(c.body.imported, 5);

  const qs = (await api().get('/api/v1/admin/questions?sort=oldest').set(auth)).body.questions;
  assert.equal(qs.length, 5);   // the both-mode question is ONE question
  const tf = qs[4];
  assert.deepEqual(tf.modes, ['sanatan', 'satsang']);
  assert.deepEqual(tf.quizGroups.map((g) => [g.mode, g.name.en]), [['satsang', 'Sabha 1-10'], ['sanatan', 'Festivals']]);
  assert.deepEqual(tf.options.map((o) => [o.text.en, o.text.gu, o.isCorrect]), [['True', 'સાચું', true], ['False', 'ખોટું', false]]);
  assert.equal(tf.notes, 'One question in BOTH modes: choose both modes and a quiz group of each mode.');
  assert.equal(qs[0].writtenBy, 'Example');
  assert.deepEqual(qs[2].options.filter((o) => o.isCorrect).map((o) => o.text.en), ['Rigveda', 'Samaveda', 'Yajurveda']);   // 1,2,4
  const yugas = qs[3];
  assert.deepEqual([...yugas.options].sort((a, b) => a.correctPosition - b.correctPosition).map((o) => o.text.en), ['Satya Yuga', 'Treta Yuga', 'Dvapara Yuga', 'Kali Yuga']);
  assert.ok(qs.every((q) => q.status === 'draft' && q.publishProblems.length === 0));

  // uploading the same sheet again: every row is already in the bank
  const again = await upload(auth, makeXlsx([{ name: 'Questions', rows: ready }]), 'ready.xlsx');
  assert.deepEqual(again.body.summary, { rows: 5, ready: 0, errors: 0, skipped: 5, newQuizGroups: [] });
  assert.ok(again.body.rows.every((x) => x.reason === 'already_in_bank' && x.questionId));
});

test('layout detection by header names: any case, spaces, dots, column order; another tab name; old layout still detected', async () => {
  const auth = await admin();
  const loose = ['eng question', 'Guj Question', 'Eng Opt 1', 'eng. option 2', 'ENG.OPT.3', 'GUJ. OPT. 1', 'guj opt 2', 'Guj. Opt. 3', 'correct  answer',
    'Mode', 'Quiz Group/Topic', 'age groups', 'Difficulty', 'question type', 'Use In', 'Status'];   // optional columns left out, A … in another order
  const map = { 'eng question': 'ENG. QUESTION', 'Guj Question': 'GUJ. QUESTION', 'Eng Opt 1': 'ENG. OPT. 1', 'eng. option 2': 'ENG. OPT. 2', 'ENG.OPT.3': 'ENG. OPT. 3',
    'GUJ. OPT. 1': 'GUJ. OPT. 1', 'guj opt 2': 'GUJ. OPT. 2', 'Guj. Opt. 3': 'GUJ. OPT. 3', 'correct  answer': 'CORRECT ANSWER', Mode: 'MODE', 'Quiz Group/Topic': 'QUIZ GROUP / TOPIC',
    'age groups': 'AGE GROUPS', Difficulty: 'DIFFICULTY', 'question type': 'QUESTION TYPE', 'Use In': 'USE IN', Status: 'STATUS' };
  const g = good();
  // ENG./GUJ. OPT. 4-6 missing: the importer needs every one of the 12 option columns
  const short = await upload(auth, csvOf([loose, loose.map((hd) => g[map[hd]] ?? '')]));
  assert.equal(short.body.error.code, 'SHEET_COLUMNS_MISSING');
  assert.deepEqual(short.body.error.details.missing, ['ENG. OPT. 4', 'ENG. OPT. 5', 'ENG. OPT. 6', 'GUJ. OPT. 4', 'GUJ. OPT. 5', 'GUJ. OPT. 6']);
  assert.match(short.body.error.message, /missing ENG. OPT. 4, ENG. OPT. 5, ENG. OPT. 6, GUJ. OPT. 4, GUJ. OPT. 5…$/);

  const full = [...loose, 'ENG OPT 4', 'ENG OPT 5', 'ENG OPT 6', 'GUJ OPT 4', 'GUJ OPT 5', 'GUJ OPT 6'];
  const r = await upload(auth, makeXlsx([{ name: 'Read me', rows: [['How to fill']] }, { name: 'Sheet1', rows: [full, full.map((hd) => g[map[hd]] ?? '')] }]), 'bank.xlsx');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.summary.ready, 1, JSON.stringify(r.body.rows));
  assert.deepEqual(r.body.rows[0].question.modes, ['satsang']);
});

test('row checks: missing EN / GU, option pairs, gaps, answers pointing to blank options, unknown dropdown values, groups and modes', async () => {
  const auth = await admin();
  const cases = [
    [{ 'ENG. QUESTION': '' }, 'ENG. QUESTION', 'Write the English question'],
    [{ 'GUJ. QUESTION': '' }, 'GUJ. QUESTION', 'Write the Gujarati question'],
    [{ 'GUJ. OPT. 2': '' }, 'GUJ. OPT. 2', 'Option 2 has English but no Gujarati text (English and Gujarati options must match)'],
    [{ 'ENG. OPT. 3': '' }, 'ENG. OPT. 3', 'Option 3 has Gujarati but no English text (English and Gujarati options must match)'],
    [{ 'ENG. OPT. 2': '', 'GUJ. OPT. 2': '' }, 'ENG. OPT. 2', 'Option 2 is blank but a later option is filled'],
    [{ 'CORRECT ANSWER': '4' }, 'CORRECT ANSWER', 'Answer 4 points to option 4, which is blank'],
    [{ 'CORRECT ANSWER': '7' }, 'CORRECT ANSWER', 'Answer 7 is not an option number (1 to 6)'],
    [{ 'CORRECT ANSWER': '1,2' }, 'CORRECT ANSWER', 'Multiple Choice has one correct answer: write one option number (not "1,2")'],
    [{ 'CORRECT ANSWER': '' }, 'CORRECT ANSWER', 'Write the correct answer'],
    [{ 'CORRECT ANSWER': 'one' }, 'CORRECT ANSWER', 'Multiple Choice: write one option number, e.g. 2 (not "one")'],
    [{ 'QUESTION TYPE': 'Multi-Select', 'CORRECT ANSWER': '1,3,5' }, 'CORRECT ANSWER', 'Answer 5 points to option 5, which is blank'],
    [{ 'QUESTION TYPE': 'Multi-Select', 'CORRECT ANSWER': '1,1' }, 'CORRECT ANSWER', 'The answer "1,1" names an option twice'],
    [{ 'QUESTION TYPE': 'Arrange in Order', 'CORRECT ANSWER': '1,2,3' }, 'CORRECT ANSWER', 'Arrange in Order: enter the items in the correct order and write IN ORDER (not "1,2,3")'],
    [{ 'QUESTION TYPE': 'True / False', ...opts([['', ''], ['', ''], ['', '']]), 'CORRECT ANSWER': '3' }, 'CORRECT ANSWER', 'Answer 3 is not an option number (1 to 2)'],
    [{ MODE: '' }, 'MODE', 'Choose the mode: Satsang, Sanatan or both'],
    [{ MODE: 'Satsang, Jain' }, 'MODE', 'Unknown mode "Jain" (Satsang, Sanatan or both)'],
    [{ 'QUESTION TYPE': 'Essay' }, 'QUESTION TYPE', 'Unknown question type "Essay" (Multiple Choice, Multi-Select, True / False or Arrange in Order)'],
    [{ DIFFICULTY: 'Very hard' }, 'DIFFICULTY', 'Difficulty "Very hard" is not Easy, Medium or Hard'],
    [{ 'USE IN': 'Everywhere' }, 'USE IN', 'USE IN must be Quizzes, Games or Both (not "Everywhere")'],
    [{ 'AGE GROUPS': 'Bals / Balikas A (5-7), Teens' }, 'AGE GROUPS', 'Unknown age group "Teens" (e.g. "Bals / Balikas A (5-7)", or "All Age Groups")'],
    [{ 'AGE GROUPS': '' }, 'AGE GROUPS', 'Choose at least one age group (or "All Age Groups")'],
    [{ 'QUIZ GROUP / TOPIC': '' }, 'QUIZ GROUP / TOPIC', 'Choose at least one quiz group / topic (needed for Quizzes)'],
    [{ 'QUIZ GROUP / TOPIC': 'Sabha 99' }, 'QUIZ GROUP / TOPIC', 'Quiz group "Sabha 99" does not exist: create it in the Admin Panel first (Quiz groups) or fix the name'],
    [{ 'QUIZ GROUP / TOPIC': 'Sabha 1-10, Ramayana' }, 'QUIZ GROUP / TOPIC', 'Quiz group "Ramayana" is a Sanatan group, but MODE is Satsang: add Sanatan to MODE or choose another group'],
  ];
  const rows = [HEADER, ...cases.map(([extra]) => rowOf(good(extra)))];
  const r = await upload(auth, csvOf(rows));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  cases.forEach(([extra, column, message], i) => {
    const row = r.body.rows.find((x) => x.row === i + 2);
    assert.equal(row.status, 'error', `${JSON.stringify(extra)} → ${JSON.stringify(row)}`);
    assert.ok(row.errors.some((e) => e.column === column && e.message === message), `${JSON.stringify(extra)}: ${JSON.stringify(row.errors)}`);
  });
  assert.equal(r.body.summary.errors, cases.length);
});

test('valid variants: games without a group, multi-select, True / False written out, All Age Groups, labels with odd spacing / dashes, both modes', async () => {
  const auth = await admin();
  const variants = [
    good({ 'ENG. QUESTION': 'Games only?', 'GUJ. QUESTION': 'માત્ર રમત?', 'QUIZ GROUP / TOPIC': '', 'USE IN': 'Games' }),
    good({ 'ENG. QUESTION': 'Pick two', 'GUJ. QUESTION': 'બે પસંદ કરો', 'QUESTION TYPE': 'multi-select', 'CORRECT ANSWER': '1, 3' }),
    good({ 'ENG. QUESTION': 'Is it true?', 'GUJ. QUESTION': 'સાચું છે?', 'QUESTION TYPE': 'True/False', ...opts([['True', 'સાચું'], ['False', 'ખોટું'], ['', '']]), 'CORRECT ANSWER': 'False' }),
    good({ 'ENG. QUESTION': 'All ages?', 'GUJ. QUESTION': 'બધી ઉંમર?', 'AGE GROUPS': 'all age groups' }),
    good({ 'ENG. QUESTION': 'Spacing?', 'GUJ. QUESTION': 'અંતર?', 'AGE GROUPS': 'Bals/Balikas A (5–7),  Kishors /Kishoris B (16 - 18); Yuvak/Yuvatis A, Shishu (4 & below)' }),
    good({ 'ENG. QUESTION': 'Both modes?', 'GUJ. QUESTION': 'બંને?', MODE: 'Sanatan, Satsang', 'QUIZ GROUP / TOPIC': 'Ramayana, Sabha 1-10' }),
    good({ 'ENG. QUESTION': 'Both, one group?', 'GUJ. QUESTION': 'બંને, એક જૂથ?', MODE: 'Satsang, Sanatan', 'WRITTEN BY': 'Asha', NOTES: 'Check spelling', 'Q NO.': '99', CHECK: 'whatever' }),
  ];
  const r = await upload(auth, csvOf([HEADER, ...variants.map((v) => rowOf(v))]));
  assert.equal(r.body.summary.ready, variants.length, JSON.stringify(r.body.rows.filter((x) => x.status !== 'ready')));
  const q = (n) => r.body.rows.find((x) => x.row === n).question;
  assert.deepEqual(q(2).quizGroupIds, []);
  assert.deepEqual(q(5).ageGroups, AGE_GROUP_KEYS);
  assert.deepEqual(q(6).ageGroups, ['Shishu', 'Bals/Balikas A', 'Kishors/Kishoris B', 'Yuvak/Yuvatis A']);
  assert.deepEqual(q(7).modes, ['sanatan', 'satsang']);
  assert.deepEqual(q(7).quizGroups, ['Ramayana', 'Sabha 1-10']);
  // both modes but only a Satsang group: imported, with a warning that it is not in Sanatan quizzes
  assert.ok(r.body.rows.find((x) => x.row === 8).warnings.some((w) => w.message === 'Sanatan is chosen in MODE but no Sanatan quiz group is: the question will not be in Sanatan quizzes'));

  const c = await confirm(auth, r.body.importId);
  assert.equal(c.status, 201);
  const all = (await api().get('/api/v1/admin/questions?sort=oldest').set(auth)).body.questions;
  const tf = all.find((x) => x.text.en === 'Is it true?');
  assert.deepEqual(tf.options.map((o) => o.isCorrect), [false, true]);
  const notes = all.find((x) => x.text.en === 'Both, one group?');
  assert.equal(notes.writtenBy, 'Asha'); assert.equal(notes.notes, 'Check spelling');
  assert.ok(!JSON.stringify(notes).includes('whatever'));   // CHECK is ignored
  assert.equal(all.find((x) => x.text.en === 'Pick two').options.filter((o) => o.isCorrect).length, 2);
});

test('status: only "Reviewed - Ready to Import" (any case, - or –) is imported; the others are listed as skipped', async () => {
  const auth = await admin();
  const statuses = ['Reviewed - Ready to Import', 'REVIEWED – READY TO IMPORT', 'reviewed-ready to import', 'Draft', 'Ready for review', '', 'EXAMPLE - delete before import'];
  const rows = [HEADER, ...statuses.map((s, i) => rowOf(good({ STATUS: s, 'ENG. QUESTION': `Q${i}`, 'GUJ. QUESTION': `પ્ર${i}` })))];
  const r = await upload(auth, csvOf(rows));
  assert.deepEqual(r.body.rows.map((x) => [x.status, x.reason ?? null, x.sheetStatus ?? null]), [
    ['ready', null, null], ['ready', null, null], ['ready', null, null],
    ['skipped', 'not_ready', 'Draft'], ['skipped', 'not_ready', 'Ready for review'], ['skipped', 'not_ready', ''], ['skipped', 'example', null]]);
});

test('duplicates: same text in a shared mode is skipped (bank and sheet); the same text only in another mode is a new question', async () => {
  const auth = await admin();
  const first = await upload(auth, csvOf([HEADER, rowOf(good())]));
  assert.equal((await confirm(auth, first.body.importId)).status, 201);
  const r = await upload(auth, csvOf([HEADER,
    rowOf(good()),                                                                         // already in the bank (Satsang)
    rowOf(good({ MODE: 'Satsang, Sanatan', 'QUIZ GROUP / TOPIC': 'Sabha 1-10, Ramayana' })), // overlaps Satsang → in the bank
    rowOf(good({ MODE: 'Sanatan', 'QUIZ GROUP / TOPIC': 'Ramayana' })),                      // only Sanatan → new
    rowOf(good({ MODE: 'Sanatan', 'QUIZ GROUP / TOPIC': 'Festivals' })),                     // the same as the row above
  ]));
  assert.deepEqual(r.body.rows.map((x) => [x.status, x.reason ?? null]), [['skipped', 'already_in_bank'], ['skipped', 'already_in_bank'], ['ready', null], ['error', null]]);
  assert.equal(r.body.rows[3].errors[0].message, 'The same question as row 4');
});

test('Admin Panel editor: both modes, groups of both modes; mismatches refused; the older mode / quizGroupId fields still work', async () => {
  const auth = await admin();
  const sabha = await groupId('satsang', 'Sabha 1-10');
  const gita = await groupId('sanatan', 'Bhagavad Gita');
  const body = {
    modes: ['satsang', 'sanatan'], quizGroupIds: [sabha, gita], type: 'true_false', difficulty: 'easy', textEn: 'Both?', textGu: 'બંને?',
    ageGroups: ['Vadil'], options: [{ textEn: 'True', textGu: 'સાચું', isCorrect: true }, { textEn: 'False', textGu: 'ખોટું' }],
  };
  const c = await api().post('/api/v1/admin/questions').set(auth).send(body);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const q = c.body.question;
  assert.deepEqual(q.modes, ['sanatan', 'satsang']);
  assert.deepEqual(q.quizGroups.map((g) => g.id), [sabha, gita]);
  assert.equal(q.mode, 'sanatan'); assert.equal(q.quizGroup.id, sabha);   // older single fields: the first of each

  // a group outside the question's modes
  const bad = await api().post('/api/v1/admin/questions').set(auth).send({ ...body, modes: ['satsang'] });
  assert.equal(bad.status, 400); assert.equal(bad.body.error.code, 'QUIZ_GROUP_MODE_MISMATCH');
  assert.match(bad.body.error.message, /"Bhagavad Gita" belongs to Sanatan mode/);
  assert.equal((await api().post('/api/v1/admin/questions').set(auth).send({ ...body, quizGroupIds: [9999] })).body.error.code, 'QUIZ_GROUP_NOT_FOUND');
  assert.equal((await api().post('/api/v1/admin/questions').set(auth).send({ ...body, modes: [] })).body.error.code, 'VALIDATION_ERROR');
  const { modes, quizGroupIds, ...noMode } = body;
  assert.equal((await api().post('/api/v1/admin/questions').set(auth).send(noMode)).body.error.code, 'VALIDATION_ERROR');

  // PATCH: dropping Sanatan while the Gita group stays → refused; dropping both → fine
  const patch = (b) => api().patch(`/api/v1/admin/questions/${q.id}`).set(auth).send(b);
  assert.equal((await patch({ modes: ['satsang'] })).body.error.code, 'QUIZ_GROUP_MODE_MISMATCH');
  const one = await patch({ modes: ['satsang'], quizGroupIds: [sabha] });
  assert.equal(one.status, 200); assert.deepEqual(one.body.question.modes, ['satsang']);
  // the older single field replaces the whole list
  const legacy = await patch({ mode: 'sanatan', quizGroupId: gita });
  assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
  assert.deepEqual(legacy.body.question.modes, ['sanatan']);
  assert.deepEqual(legacy.body.question.quizGroups.map((g) => g.id), [gita]);
  const old = await api().post('/api/v1/admin/questions').set(auth).send({ ...noMode, textEn: 'Old style', textGu: 'જૂનું', mode: 'satsang', quizGroupId: sabha });
  assert.equal(old.status, 201); assert.deepEqual(old.body.question.modes, ['satsang']);

  // a group in use (through the link table) cannot be deleted
  const del = await api().delete(`/api/v1/admin/quiz-groups/${gita}`).set(auth);
  assert.equal(del.status, 409); assert.equal(del.body.error.code, 'QUIZ_GROUP_IN_USE');
  const groups = (await api().get('/api/v1/admin/quiz-groups?mode=sanatan').set(auth)).body.quizGroups;
  assert.equal(groups.find((g) => g.id === gita).questions, 1);
});

test('one question in both modes appears in both modes: quiz list and start, app sample, admin list filter, counts', async () => {
  const auth = await admin();
  const sabha = await groupId('satsang', 'Sabha 1-10');
  const festivals = await groupId('sanatan', 'Festivals');
  for (let i = 0; i < 5; i++) {
    const c = await api().post('/api/v1/admin/questions').set(auth).send({
      modes: ['satsang', 'sanatan'], quizGroupIds: [sabha, festivals], type: 'multiple_choice', difficulty: 'easy', useIn: 'quizzes',
      textEn: `Both ${i}?`, textGu: `બંને ${i}?`, ageGroups: AGE_GROUP_KEYS,
      options: [{ textEn: 'A', textGu: 'અ', isCorrect: true }, { textEn: 'B', textGu: 'બ' }] });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal((await api().post(`/api/v1/admin/questions/${c.body.question.id}/publish`).set(auth)).status, 200);
  }
  const me = await h.adultLogin();
  const user = bearer(me.accessToken);
  for (const [mode, group] of [['satsang', sabha], ['sanatan', festivals]]) {
    const l = await api().get(`/api/v1/quizzes?mode=${mode}`).set(user);
    assert.deepEqual(l.body.quizzes.map((x) => [x.id, x.questionCount]), [[group, 5]], mode);
    const s = await api().post(`/api/v1/quizzes/${group}/start`).set(user);
    assert.equal(s.status, 201, JSON.stringify(s.body));
    assert.equal(s.body.total, 5); assert.equal(s.body.quizGroup.id, group);
    const sample = await api().get(`/api/v1/questions/sample?mode=${mode}`).set('X-Forwarded-For', `10.0.0.${mode.length}`);
    assert.equal(sample.body.count, 5);
    assert.ok(sample.body.questions.every((x) => x.modes.join() === 'sanatan,satsang'));
    const list = await api().get(`/api/v1/admin/questions?mode=${mode}`).set(auth);
    assert.equal(list.body.total, 5);
  }
  assert.equal((await api().get(`/api/v1/admin/questions?quizGroupId=${festivals}`).set(auth)).body.total, 5);
  const counts = (await api().get('/api/v1/admin/questions/counts').set(auth)).body;
  for (const m of counts.modes) {
    assert.equal(m.published, 5, m.mode);
    assert.equal(m.withoutGroup, 0);
    assert.equal(m.ageGroups.find((g) => g.key === 'Vadil').published, 5);
  }
  assert.equal(counts.modes.find((m) => m.mode === 'sanatan').quizGroups.find((g) => g.id === festivals).published, 5);
  // an inactive Festivals group hides it from Sanatan (its only Sanatan group), not from Satsang
  await api().patch(`/api/v1/admin/quiz-groups/${festivals}`).set(auth).send({ active: false });
  assert.equal((await api().get('/api/v1/questions/sample?mode=sanatan').set('X-Forwarded-For', '10.0.1.1')).body.count, 0);
  assert.equal((await api().get('/api/v1/questions/sample?mode=satsang').set('X-Forwarded-For', '10.0.1.2')).body.count, 5);
});
