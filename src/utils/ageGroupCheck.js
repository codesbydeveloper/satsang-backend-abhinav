const { query } = require('../db');
const { AGE_GROUPS, AGE_GROUP_KEYS, ageOn } = require('./ageGroup');
const { REWARD_ACTIVITIES } = require('../services/sparks');
const quizzes = require('../services/quizzes');
const puzzles = require('../services/puzzles');

/**
 * Age-group health check (new age groups, 12 Dec 2026; migration 037). `npm run migrate` prints it after 037 runs;
 * `npm run check:age-groups` prints it any time. Reads only.
 *  - unknownKeys: rows still holding a key that is not in AGE_GROUPS (expected: none)
 *  - rewardRows / expectedRewardRows: reward config rows for the current groups (4 activities x 8 groups = 32)
 *  - profilesPerGroup: stored profiles.age_group per group
 *  - yuvakOverrides: admin overrides to Yuvak A / B, kept by decision; the admins review them (id, age, override)
 *  - kishor: quiz groups and puzzles a Kishor profile can play now
 */
async function ageGroupCheck() {
  const known = AGE_GROUP_KEYS;
  const unknown = async (table, column) => (await query(
    `SELECT ${column} AS ageGroup, COUNT(*) AS n FROM ${table} WHERE ${column} IS NOT NULL AND ${column} NOT IN (?) GROUP BY ${column}`, [known]))
    .map((r) => ({ table, column, ageGroup: r.ageGroup, rows: Number(r.n) }));
  const unknownKeys = [
    ...await unknown('profiles', 'age_group'), ...await unknown('profiles', 'age_group_override'),
    ...await unknown('question_age_groups', 'age_group'), ...await unknown('puzzle_age_groups', 'age_group'),
    ...await unknown('sparks_reward_config', 'age_group'),
  ];
  const rewardRows = Number((await query('SELECT COUNT(*) AS n FROM sparks_reward_config WHERE activity IN (?) AND age_group IN (?)',
    [REWARD_ACTIVITIES, known]))[0].n);
  const counts = await query('SELECT age_group AS k, COUNT(*) AS n FROM profiles GROUP BY age_group');
  const profilesPerGroup = AGE_GROUPS.map((g) => ({ ageGroup: g.key, label: g.label, profiles: Number(counts.find((c) => c.k === g.key)?.n || 0) }));
  const yuvakOverrides = (await query(
    `SELECT id, dob, age_group_override FROM profiles WHERE age_group_override IN ('Yuvak/Yuvatis A', 'Yuvaks/Yuvatis B') ORDER BY id`))
    .map((p) => ({ profileId: Number(p.id), age: p.dob ? ageOn(String(p.dob).slice(0, 10)) : null, override: p.age_group_override }));
  // the same queries the app gets, for a Kishor profile that has played nothing (id 0)
  const kishorProfile = { id: 0, dob: null, age_group_override: 'Kishors/Kishoris' };
  const q = await quizzes.list(kishorProfile);
  const p = await puzzles.list(kishorProfile);
  return {
    unknownKeys, rewardRows, expectedRewardRows: REWARD_ACTIVITIES.length * known.length, profilesPerGroup, yuvakOverrides,
    kishor: {
      quizGroups: q.quizzes.map((g) => ({ id: g.id, mode: g.mode, name: g.name.en, questions: g.questionCount })),
      puzzles: p.types.flatMap((t) => t.puzzles).length,
    },
  };
}

/** The check as lines for the console. ok = no unknown keys and every reward row present. */
function formatCheck(c) {
  const ok = !c.unknownKeys.length && c.rewardRows === c.expectedRewardRows;
  const lines = ['---- age groups check (migration 037) ----'];
  lines.push(c.unknownKeys.length ? `FAIL old/unknown keys left: ${c.unknownKeys.map((u) => `${u.table}.${u.column}="${u.ageGroup}" x${u.rows}`).join('; ')}`
    : 'ok   no old or unknown age-group keys left');
  lines.push(`${c.rewardRows === c.expectedRewardRows ? 'ok  ' : 'FAIL'} reward rows: ${c.rewardRows} (expected ${c.expectedRewardRows})`);
  lines.push('     profiles per group: ' + c.profilesPerGroup.map((g) => `${g.label} ${g.profiles}`).join(', '));
  lines.push(c.yuvakOverrides.length
    ? `     Yuvak overrides kept (please review): ${c.yuvakOverrides.map((o) => `profile ${o.profileId} (age ${o.age ?? '?'}) -> ${o.override}`).join('; ')}`
    : '     Yuvak overrides kept: none');
  lines.push(`     Kishor quiz groups playable: ${c.kishor.quizGroups.length}${c.kishor.quizGroups.length ? ' (' + c.kishor.quizGroups.map((g) => `${g.name} [${g.mode}] ${g.questions}q`).join(', ') + ')' : ''}`);
  lines.push(`     Kishor puzzles playable: ${c.kishor.puzzles}`);
  lines.push(ok ? 'RESULT ok' : 'RESULT FAIL');
  return { ok, lines };
}

module.exports = { ageGroupCheck, formatCheck };
