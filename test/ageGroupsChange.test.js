// New age groups (Loyadham, approved in writing 12 Dec 2026): 9 groups → 8. Kishors/Kishoris A + B → one Kishor group
// (key "Kishors/Kishoris", 13-25); Yuvak A 26-39, Yuvak B 40-55 (same keys). Covers migration 037 (backups, the reward
// guard, profiles / overrides / question and puzzle tags, dedupe), refreshAllAgeGroups (DOB moves, overrides kept), the
// post-migrate check, the importer (new labels, old 9-group names and columns, "All Age Groups" = 8), and the API.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const h = require('./helpers');
const { api, bearer } = h;
const config = require('../src/config');
const { tx } = require('../src/db');
const Q = require('../src/utils/questions');
const P = require('../src/utils/puzzles');
const I = require('../src/utils/questionImport');
const { AGE_GROUPS, AGE_GROUP_KEYS } = require('../src/utils/ageGroup');
const { refreshAllAgeGroups } = require('../src/utils/profiles');
const { ageGroupCheck, formatCheck } = require('../src/utils/ageGroupCheck');

beforeEach(h.resetDb);
after(() => h.pool.end());

const A = 'Kishors/Kishoris A';
const B = 'Kishors/Kishoris B';
const KISHOR = 'Kishors/Kishoris';
const MIGRATION = fs.readFileSync(path.join(__dirname, '..', 'db', 'migrations', '037_age_groups_kishor_merge.sql'), 'utf8');
const BACKUPS = ['bak_037_profiles', 'bak_037_question_age_groups', 'bak_037_puzzle_age_groups', 'bak_037_sparks_reward_config'];
const DEFAULTS = { quiz: 20, game: 15, puzzle: 5, learn: 10 };   // migration 019's seeded Kishor A and B values

/** Runs migration 037 again, as `npm run migrate` does (one connection, several statements). */
async function runMigration() {
  const c = await mysql.createConnection({ ...config.db, multipleStatements: true, charset: 'utf8mb4' });
  try { await c.query(MIGRATION); } finally { await c.end(); }
}
const tableExists = async (t) => Number((await h.query(
  'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [t]))[0].n) > 0;
const dropBackups = async () => { for (const t of BACKUPS) await h.query(`DROP TABLE IF EXISTS ${t}`); };

/** The reward table as it was before 037: Kishor A + B rows (b = B's values), no Kishor row. */
async function oldRewards(b = DEFAULTS) {
  await h.query('DELETE FROM sparks_reward_config WHERE age_group IN (?)', [[KISHOR, A, B]]);
  for (const [activity, sparks] of Object.entries(DEFAULTS)) {
    await h.query('INSERT INTO sparks_reward_config (activity, age_group, sparks, default_sparks) VALUES (?,?,?,?), (?,?,?,?)',
      [activity, A, sparks, sparks, activity, B, b[activity], DEFAULTS[activity]]);
  }
}
/** Back to what migration 037 left, whatever a test did (other test files rely on the 32 rows). */
async function restoreRewards() {
  await h.query('DELETE FROM sparks_reward_config WHERE age_group IN (?)', [[A, B]]);
  for (const [activity, sparks] of Object.entries(DEFAULTS)) {
    await h.query('INSERT IGNORE INTO sparks_reward_config (activity, age_group, sparks, default_sparks) VALUES (?,?,?,?)', [activity, KISHOR, sparks, sparks]);
  }
}

/** An adult account whose own profile has this DOB (and stored group / override, written directly as old data would be). */
let seq = 0;
async function profile({ age, extraDays = 0, ageGroup, override = null }) {
  const n = ++seq;
  const a = await h.adultLogin(`p${n}@example.org`, `player_${n}`);
  const id = a.profiles[0].id;
  await h.query('UPDATE profiles SET dob = ?, age_group = ?, age_group_override = ? WHERE id = ?',
    [h.dobYearsAgo(age, extraDays), ageGroup, override, id]);
  return id;
}
const stored = async (id) => (await h.query('SELECT age_group, age_group_override FROM profiles WHERE id = ?', [id]))[0];

async function question(ageGroups = ['Vadil'], groupId = null) {
  const o = (k, isCorrect = false) => ({ textEn: `Option ${k}`, textGu: `વિકલ્પ ${k}`, isCorrect, correctPosition: null });
  const n = ++seq;
  const q = Q.normalise({ mode: 'satsang', quizGroupId: groupId, type: 'multiple_choice', textEn: `Question ${n}`, textGu: `પ્રશ્ન ${n}`,
    difficulty: 'easy', useIn: 'both', ageGroups, options: [o(1, true), o(2), o(3)] });
  return tx((c) => Q.insertQuestion(c, q, { status: 'published' }));
}
const tag = (table, column, id, groups) => Promise.all(groups.map((g) => h.query(`INSERT INTO ${table} (${column}, age_group) VALUES (?,?)`, [id, g])));
const tagsOf = async (table, column, id) => (await h.query(`SELECT age_group FROM ${table} WHERE ${column} = ? ORDER BY age_group`, [id])).map((r) => r.age_group);

test('migration 037: backups first; profiles, overrides, question and puzzle tags A/B → Kishor (deduped); rewards from the identical A/B rows; Yuvak overrides kept', async () => {
  try {
    await oldRewards();
    await dropBackups();
    const kA = await profile({ age: 14, ageGroup: A });
    const kB = await profile({ age: 17, ageGroup: B });
    const ovB = await profile({ age: 30, ageGroup: B, override: B });              // an admin override to B
    const yuvak = await profile({ age: 22, ageGroup: 'Yuvak/Yuvatis A', override: 'Yuvak/Yuvatis A' });   // kept
    const sabha = Number((await h.query("SELECT id FROM quiz_groups WHERE mode = 'satsang' ORDER BY sort_order LIMIT 1"))[0].id);
    const both = await question(['Vadil'], sabha);
    await tag('question_age_groups', 'question_id', both, [A, B]);
    const onlyB = await question(['Shishu'], sabha);
    await tag('question_age_groups', 'question_id', onlyB, [B]);
    const yuvakOnly = await question(['Yuvak/Yuvatis A'], sabha);
    for (let i = 0; i < 3; i++) await tag('question_age_groups', 'question_id', await question(['Vadil'], sabha), [i ? A : B]);
    const puzzle = await tx((c) => P.insertPuzzle(c, { type: 'word_search', titleEn: 'P', titleGu: 'પ', ageGroups: ['Vadil'],
      content: P.parseContent('word_search', { wordsEn: ['Diwali', 'Holi', 'Navratri', 'Janmashtami', 'Uttarayan'].map((word) => ({ word, hint: `hint ${word}` })),
        wordsGu: ['સ્વામિનારાયણ', 'કૃષ્ણ', 'લક્ષ્મી', 'રામ', 'સત્સંગ'].map((word) => ({ word, hint: `hint ${word}` })) }) }, { status: 'published' }));
    await tag('puzzle_age_groups', 'puzzle_id', puzzle, [A, B]);

    await runMigration();

    // backups hold the data as it was
    assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM bak_037_question_age_groups'))[0].n), 6);
    assert.deepEqual((await h.query('SELECT age_group FROM bak_037_puzzle_age_groups ORDER BY age_group')).map((r) => r.age_group), [A, B]);
    assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM bak_037_sparks_reward_config'))[0].n), 8);
    assert.deepEqual(await h.query('SELECT age_group, age_group_override FROM bak_037_profiles WHERE profile_id = ?', [ovB]), [{ age_group: B, age_group_override: B }]);

    // profiles and overrides
    assert.deepEqual(await stored(kA), { age_group: KISHOR, age_group_override: null });
    assert.deepEqual(await stored(kB), { age_group: KISHOR, age_group_override: null });
    assert.deepEqual(await stored(ovB), { age_group: KISHOR, age_group_override: KISHOR });
    assert.deepEqual(await stored(yuvak), { age_group: 'Yuvak/Yuvatis A', age_group_override: 'Yuvak/Yuvatis A' });

    // content: A + B → one Kishor row; Yuvak A content is not re-tagged
    assert.deepEqual(await tagsOf('question_age_groups', 'question_id', both), [KISHOR, 'Vadil']);
    assert.deepEqual(await tagsOf('question_age_groups', 'question_id', onlyB), [KISHOR, 'Shishu']);
    assert.deepEqual(await tagsOf('question_age_groups', 'question_id', yuvakOnly), ['Yuvak/Yuvatis A']);
    assert.deepEqual(await tagsOf('puzzle_age_groups', 'puzzle_id', puzzle), [KISHOR, 'Vadil']);

    // rewards: 4 Kishor rows with the A/B values, no A/B rows, 32 in all
    const rewards = await h.query('SELECT activity, sparks, default_sparks, is_default FROM sparks_reward_config WHERE age_group = ? ORDER BY activity', [KISHOR]);
    assert.deepEqual(rewards.map((r) => [r.activity, r.sparks, r.default_sparks, r.is_default]),
      [['game', 15, 15, 1], ['learn', 10, 10, 1], ['puzzle', 5, 5, 1], ['quiz', 20, 20, 1]]);
    assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM sparks_reward_config WHERE age_group IN (?)', [[A, B]]))[0].n), 0);

    // the post-migrate check: clean, the Yuvak override listed, Kishor can play the quiz group (5 questions) and the puzzle
    const c = await ageGroupCheck();
    assert.deepEqual(c.unknownKeys, []);
    assert.deepEqual([c.rewardRows, c.expectedRewardRows], [32, 32]);
    assert.deepEqual(c.yuvakOverrides, [{ profileId: yuvak, age: 22, override: 'Yuvak/Yuvatis A' }]);
    assert.deepEqual(c.profilesPerGroup.find((g) => g.ageGroup === KISHOR), { ageGroup: KISHOR, label: 'Kishor/Kishori', profiles: 3 });
    assert.equal(c.profilesPerGroup.length, 8);
    assert.deepEqual(c.kishor.quizGroups.map((g) => [g.id, g.questions]), [[sabha, 5]]);
    assert.equal(c.kishor.puzzles, 1);
    const f = formatCheck(c);
    assert.equal(f.ok, true);
    assert.ok(f.lines.includes('RESULT ok'));
    assert.ok(f.lines.some((l) => l.includes(`profile ${yuvak} (age 22) -> Yuvak/Yuvatis A`)));

    // an old key left anywhere makes the check fail and names it
    await h.query('UPDATE profiles SET age_group = ? WHERE id = ?', [A, kA]);
    const bad = formatCheck(await ageGroupCheck());
    assert.equal(bad.ok, false);
    assert.ok(bad.lines.some((l) => l.startsWith('FAIL') && l.includes(`profiles.age_group="${A}" x1`)), bad.lines.join('\n'));
  } finally {
    await restoreRewards();
  }
});

test('migration 037 stops before changing anything when the Kishor A and B rewards differ (Loyadham must choose)', async () => {
  try {
    await oldRewards({ ...DEFAULTS, game: 12 });
    await dropBackups();
    const kA = await profile({ age: 14, ageGroup: A });
    const q = await question();
    await tag('question_age_groups', 'question_id', q, [A]);

    await assert.rejects(runMigration(), /m037_kishor_a_b_rewards_differ_ask_loyadham/);

    assert.deepEqual(await stored(kA), { age_group: A, age_group_override: null });
    assert.deepEqual(await tagsOf('question_age_groups', 'question_id', q), [A, 'Vadil']);
    assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM sparks_reward_config WHERE age_group IN (?)', [[A, B]]))[0].n), 8);
    assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM sparks_reward_config WHERE age_group = ?', [KISHOR]))[0].n), 0);
    for (const t of BACKUPS) assert.equal(await tableExists(t), false, `${t} not created`);
  } finally {
    await restoreRewards();
  }
});

test('refreshAllAgeGroups: 19-25 → Kishor, 36-39 → Yuvak A, 40+ → Yuvak B; admin overrides win and are kept', async () => {
  const p22 = await profile({ age: 22, ageGroup: 'Yuvak/Yuvatis A' });
  const p25 = await profile({ age: 25, ageGroup: 'Yuvak/Yuvatis A' });
  const p26 = await profile({ age: 26, ageGroup: 'Yuvak/Yuvatis A' });
  const p37 = await profile({ age: 37, ageGroup: 'Yuvaks/Yuvatis B' });
  const p40 = await profile({ age: 40, ageGroup: 'Yuvaks/Yuvatis B' });
  const p39 = await profile({ age: 40, extraDays: -1, ageGroup: 'Yuvaks/Yuvatis B' });   // turns 40 tomorrow: still 39
  const over = await profile({ age: 22, ageGroup: 'Yuvaks/Yuvatis B', override: 'Yuvaks/Yuvatis B' });

  assert.equal(await refreshAllAgeGroups(), 4);
  assert.equal((await stored(p22)).age_group, KISHOR);
  assert.equal((await stored(p25)).age_group, KISHOR);
  assert.equal((await stored(p26)).age_group, 'Yuvak/Yuvatis A');
  assert.equal((await stored(p37)).age_group, 'Yuvak/Yuvatis A');
  assert.equal((await stored(p39)).age_group, 'Yuvak/Yuvatis A');
  assert.equal((await stored(p40)).age_group, 'Yuvaks/Yuvatis B');
  assert.deepEqual(await stored(over), { age_group: 'Yuvaks/Yuvatis B', age_group_override: 'Yuvaks/Yuvatis B' });
  assert.equal(await refreshAllAgeGroups(), 0, 'nothing left to move');
});

test('API: /meta/config lists the 8 groups with ages; a child gets Kishor; the admin override takes the new key and refuses the old ones; openapi enum = AGE_GROUP_KEYS', async () => {
  const m = await api().get('/api/v1/meta/config');
  assert.equal(m.status, 200);
  assert.deepEqual(m.body.ageGroups.map((g) => [g.key, g.label, g.minAge, g.maxAge]), [
    ['Shishu', 'Shishu', 0, 4], ['Bals/Balikas A', 'Bals/Balikas A', 5, 7], ['Bals/Balikas B', 'Bals/Balikas B', 8, 9], ['Bals/Balikas C', 'Bals/Balikas C', 10, 12],
    ['Kishors/Kishoris', 'Kishor/Kishori', 13, 25], ['Yuvak/Yuvatis A', 'Yuvak/Yuvati A', 26, 39], ['Yuvaks/Yuvatis B', 'Yuvak/Yuvati B', 40, 55], ['Vadil', 'Vadil', 56, 200]]);

  const parent = await h.parentLogin();
  const kid = await api().post('/api/v1/profiles').set(parent.auth)
    .send({ pin: '1234', username: 'teen_one', avatarId: 2, dob: h.dobYearsAgo(16), parentalConsent: true });
  assert.equal(kid.status, 201, JSON.stringify(kid.body));
  assert.equal(kid.body.profile.ageGroup, KISHOR);

  const auth = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const set = (ageGroup) => api().patch(`/api/v1/admin/users/profiles/${kid.body.profile.id}/age-group`).set(auth).send({ ageGroup, reason: 'testing groups' });
  assert.equal((await set(A)).status, 400, 'a retired key is refused');
  const ok = await set('Yuvak/Yuvatis A');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const cleared = await set(null);
  assert.equal(cleared.body.ageGroup, KISHOR, 'cleared → the DOB group');

  assert.deepEqual(require('../src/openapi').components.schemas.AgeGroup.enum, AGE_GROUP_KEYS);
});

// ---------------------------------------------------------------- importer

test('importer lists: AGE_HEADERS and AGE_LABELS follow AGE_GROUPS one for one (same name, same ages)', () => {
  assert.equal(I.AGE_HEADERS.length, AGE_GROUPS.length);
  assert.equal(I.AGE_LABELS.length, AGE_GROUPS.length);
  const squash = (s) => s.replace(/\s+/g, '');
  AGE_GROUPS.forEach((g, i) => {
    assert.ok(squash(I.AGE_LABELS[i]).startsWith(squash(g.label)), `${I.AGE_LABELS[i]} ↔ ${g.label}`);
    const range = g.max >= 200 ? `(${g.min}+)` : `(${g.min}-${g.max})`;
    assert.ok(I.AGE_LABELS[i].endsWith(range), `${I.AGE_LABELS[i]} ends with ${range}`);
    if (i) assert.ok(I.AGE_HEADERS[i].endsWith(range), `${I.AGE_HEADERS[i]} ends with ${range}`);
  });
});

const NEW_HEADER = I.NEW_COLUMNS.map((c) => c.header);
const csvOf = (rows) => Buffer.from('﻿' + rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\r\n'), 'utf8');
const upload = (auth, file) => api().post('/api/v1/admin/questions/import/preview').set(auth).attach('file', file, { filename: 'bank.csv' });
const READY = 'Reviewed - Ready to Import';

test('import, new layout: new labels; old Kishors A (13-15) / B (16-18) and plural Yuvak names still work; A + B gives one Kishor; "All Age Groups" = all 8', async () => {
  const auth = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const row = (n, ages) => NEW_HEADER.map((hd) => ({
    'ENG. QUESTION': `Question ${n}?`, 'GUJ. QUESTION': `પ્રશ્ન ${n}?`, 'ENG. OPT. 1': 'Yes', 'GUJ. OPT. 1': 'હા', 'ENG. OPT. 2': 'No', 'GUJ. OPT. 2': 'ના',
    'CORRECT ANSWER': '1', MODE: 'Satsang', 'QUIZ GROUP / TOPIC': 'Sabha 1-10', 'AGE GROUPS': ages, DIFFICULTY: 'Easy',
    'QUESTION TYPE': 'Multiple Choice', 'USE IN': 'Both', STATUS: READY }[hd] ?? ''));
  const cases = [
    ['Kishor / Kishori (13-25), Yuvak / Yuvati A (26-39), Yuvak / Yuvati B (40-55)', [KISHOR, 'Yuvak/Yuvatis A', 'Yuvaks/Yuvatis B']],
    ['Kishors / Kishoris A (13-15), Kishors / Kishoris B (16-18)', [KISHOR]],
    ['Kishors/Kishoris B (16-18), Yuvaks / Yuvatis A (19-35), Yuvaks/Yuvatis B (36-55)', [KISHOR, 'Yuvak/Yuvatis A', 'Yuvaks/Yuvatis B']],
    ['Kishor/Kishori, Kishors/Kishoris, Vadil', [KISHOR, 'Vadil']],
    ['All Age Groups', AGE_GROUP_KEYS],
  ];
  const r = await upload(auth, csvOf([NEW_HEADER, ...cases.map(([ages], i) => row(i, ages))]));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.summary.ready, cases.length, JSON.stringify(r.body.rows.filter((x) => x.status !== 'ready')));
  cases.forEach(([ages, keys], i) => assert.deepEqual(r.body.rows.find((x) => x.row === i + 2).question.ageGroups, keys, ages));
  assert.equal(AGE_GROUP_KEYS.length, 8);

  // export writes the new labels, and "All Age Groups" for all 8
  const c = await api().post(`/api/v1/admin/questions/import/${r.body.importId}/confirm`).set(auth);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const csv = (await api().get('/api/v1/admin/questions/export.csv').set(auth)).text;
  assert.match(csv, /Kishor \/ Kishori \(13-25\), Yuvak \/ Yuvati A \(26-39\), Yuvak \/ Yuvati B \(40-55\)/);
  assert.match(csv, /,All Age Groups,/);
  assert.doesNotMatch(csv, /Kishors \/ Kishoris [AB]|19-35|36-55/);
});

test('import, old layout: the 9-group sheet (Kishors A and B columns, Yuvak 19-35 / 36-55) and an 8-group one both read; A or B ticked = Kishor', async () => {
  const auth = bearer((await h.adminLogin(await h.makeAdmin('boss@example.org'))).token);
  const nineHeader = require('../src/utils/sheetReader').readXlsx(fs.readFileSync(path.join(__dirname, '..', 'docs', 'question-template',
    'Satsang-Spark-Question-Template-old-layout.xlsx')), 'Questions')[0];
  assert.ok(nineHeader.includes('Kishors/Kishoris A (13-15)') && nineHeader.includes('Kishors/Kishoris B (16-18)'), 'the client’s old 9-group template');
  const base = (n) => ({ Status: READY, Mode: 'Satsang', 'Quiz group / Topic': 'Sabha 1-10', Difficulty: 'Easy', 'Question type': 'Multiple Choice',
    'Use in': 'Both', 'Question (English)': `Old ${n}?`, 'Question (Gujarati)': `જૂનો ${n}?`, 'Option 1 (English)': 'Yes', 'Option 1 (Gujarati)': 'હા',
    'Option 2 (English)': 'No', 'Option 2 (Gujarati)': 'ના', 'Correct answer': '1' });
  const row = (header, values) => header.map((hd) => values[hd] ?? '');
  const nine = [nineHeader,
    row(nineHeader, { ...base(1), 'Kishors/Kishoris A (13-15)': 'Y' }),
    row(nineHeader, { ...base(2), 'Kishors/Kishoris B (16-18)': 'Y', 'Yuvaks/Yuvatis A (19-35)': 'Y' }),
    row(nineHeader, { ...base(3), 'Kishors/Kishoris A (13-15)': 'Y', 'Kishors/Kishoris B (16-18)': 'yes', 'Yuvaks/Yuvatis B (36-55)': 'Y', 'Vadil (56+)': 'Y' }),
  ];
  const r9 = await upload(auth, csvOf(nine));
  assert.equal(r9.status, 200, JSON.stringify(r9.body));
  const ages9 = (n) => r9.body.rows.find((x) => x.row === n).question.ageGroups;
  assert.deepEqual([ages9(2), ages9(3), ages9(4)], [[KISHOR], [KISHOR, 'Yuvak/Yuvatis A'], [KISHOR, 'Yuvaks/Yuvatis B', 'Vadil']]);

  const eightHeader = nineHeader.filter((hd) => !/^Kishors\/Kishoris [AB]/.test(hd))
    .map((hd) => ({ 'Yuvaks/Yuvatis A (19-35)': 'Yuvak/Yuvati A (26-39)', 'Yuvaks/Yuvatis B (36-55)': 'Yuvak/Yuvati B (40-55)' }[hd] || hd));
  eightHeader.splice(eightHeader.indexOf('Yuvak/Yuvati A (26-39)'), 0, 'Kishor/Kishori (13-25)');
  const r8 = await upload(auth, csvOf([eightHeader, row(eightHeader, { ...base(4), 'Kishor/Kishori (13-25)': 'Y', 'Yuvak/Yuvati B (40-55)': 'Y' })]));
  assert.equal(r8.status, 200, JSON.stringify(r8.body));
  assert.deepEqual(r8.body.rows[0].question.ageGroups, [KISHOR, 'Yuvaks/Yuvatis B']);
});
