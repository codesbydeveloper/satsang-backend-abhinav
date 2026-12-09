const crypto = require('crypto');
const { query, tx } = require('../db');
const { badRequest, conflict, notFound } = require('../utils/errors');
const { toSql, addMinutes, fromSql, etDate } = require('../utils/time');
const { effectiveAgeGroup } = require('../utils/profiles');
const { readSettings, QUIZ_SETTINGS } = require('../utils/appSettings');
const referrals = require('../utils/referrals');
const Q = require('../utils/questions');
const sparks = require('./sparks');

/**
 * Quizzes (Milestone 3, chunk 3.2): list, start, submit, for the profile that is playing. The server picks the
 * questions, keeps the answer key in the session and grades; this is the ONLY place that awards quiz Sparks.
 *
 * Sparks = rewardFor('quiz', age group) when the score reaches quiz_min_score_percent and the profile has had fewer
 * than quiz_rewards_per_group_per_day rewards for this group today (game day: America/New_York, as streaks).
 */
const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = 10;
const SESSION_MINUTES = 30;

const rulesView = (s) => ({ minScorePercent: s.quiz_min_score_percent, rewardsPerGroupPerDay: s.quiz_rewards_per_group_per_day });
const getRules = async (c) => rulesView(await readSettings(QUIZ_SETTINGS, c));

/**
 * Usable in a quiz for an age group: published, use in quizzes / both, in an active group of one of its modes (a question
 * in a Satsang group and a Sanatan group is in both modes' quizzes; migration 034). Params: [ageGroup].
 */
const USABLE = `FROM questions q JOIN question_quiz_groups qg ON qg.question_id = q.id
  JOIN quiz_groups g ON g.id = qg.quiz_group_id AND g.is_active = 1 AND FIND_IN_SET(g.mode, q.modes)
  JOIN question_age_groups a ON a.question_id = q.id AND a.age_group = ?
  WHERE q.status = 'published' AND q.use_in IN ('quizzes', 'both')`;

async function list(profile, { mode = null } = {}, now = new Date()) {
  const ageGroup = effectiveAgeGroup(profile);
  const groups = await query(
    `SELECT g.id, g.mode, g.name_en, g.name_gu, g.group_type, g.sort_order, COUNT(*) AS n ${USABLE} ${mode ? 'AND g.mode = ?' : ''}
     GROUP BY g.id HAVING n >= ? ORDER BY g.mode, g.sort_order, g.id`, [ageGroup, ...(mode ? [mode] : []), MIN_QUESTIONS]);
  const done = await query('SELECT quiz_group_id AS id, COUNT(*) AS n FROM quiz_sessions WHERE profile_id = ? AND quiz_day = ? AND rewarded = 1 GROUP BY quiz_group_id',
    [profile.id, etDate(now)]);
  const { rewardsPerGroupPerDay } = await getRules();
  return {
    profileId: Number(profile.id), ageGroup,
    quizzes: groups.map((g) => ({
      ...Q.groupView(g), questionCount: Number(g.n),
      doneToday: Number(done.find((d) => Number(d.id) === Number(g.id))?.n || 0) >= rewardsPerGroupPerDay,
    })),
  };
}

async function start(profile, groupId, now = new Date()) {
  const rows = await query(`SELECT q.* ${USABLE} AND qg.quiz_group_id = ? ORDER BY RAND() LIMIT ?`, [effectiveAgeGroup(profile), groupId, MAX_QUESTIONS]);
  if (rows.length < MIN_QUESTIONS) throw notFound('QUIZ_NOT_FOUND', 'This quiz is not available');
  const picked = await Q.hydrate(rows);
  const key = picked.map(({ row, q }) => ({ id: Number(row.id), type: q.type, options: q.options, explanationEn: q.explanationEn, explanationGu: q.explanationGu }));
  const id = crypto.randomUUID();
  const expires = addMinutes(now, SESSION_MINUTES);
  // abandoned quizzes of this profile are not kept
  await query('DELETE FROM quiz_sessions WHERE profile_id = ? AND submitted_at IS NULL AND expires_at < ?', [profile.id, toSql(addMinutes(now, -24 * 60))]);
  await query('INSERT INTO quiz_sessions (id, profile_id, quiz_group_id, questions, total, created_at, expires_at) VALUES (?,?,?,?,?,?,?)',
    [id, profile.id, groupId, JSON.stringify(key), key.length, toSql(now), toSql(expires)]);
  const group = (await query('SELECT * FROM quiz_groups WHERE id = ?', [groupId]))[0];   // the quiz's group (a question may have several)
  return { sessionId: id, quizGroup: Q.groupView(group), expiresAt: toSql(expires), total: key.length, questions: picked.map(Q.appView) };
}

/** answers: [{ questionId, optionIds }]; a question left out counts as wrong. */
async function submit(profileId, sessionId, answers, now = new Date()) {
  return tx(async (c) => {
    // The profile lock first (the ledger's lock): two submits of one profile queue up, so "once per day" holds.
    const p = (await c.query('SELECT * FROM profiles WHERE id = ? FOR UPDATE', [profileId]))[0];
    const s = p && (await c.query('SELECT * FROM quiz_sessions WHERE id = ? AND profile_id = ? FOR UPDATE', [sessionId, profileId]))[0];
    if (!s) throw notFound('QUIZ_SESSION_NOT_FOUND', 'Quiz not found');
    if (s.submitted_at) throw conflict('QUIZ_ALREADY_SUBMITTED', 'This quiz was already submitted');
    if (fromSql(s.expires_at) <= now) throw conflict('QUIZ_SESSION_EXPIRED', 'The time for this quiz is over: start it again');

    const key = JSON.parse(s.questions);
    const given = new Map(answers.map((a) => [a.questionId, a.optionIds]));
    if (given.size !== answers.length) throw badRequest('DUPLICATE_QUESTION', 'Send each question once');
    const extra = [...given.keys()].find((id) => !key.some((q) => q.id === id));
    if (extra !== undefined) throw badRequest('QUESTION_NOT_IN_QUIZ', `Question ${extra} is not part of this quiz`);

    const results = key.map((q) => {
      const correctOptionIds = Q.correctIds(q);
      const yourOptionIds = given.get(q.id) || [];
      return {
        questionId: q.id, type: q.type, correct: Q.isRight(q, yourOptionIds), yourOptionIds, correctOptionIds,
        correctAnswer: correctOptionIds.map((id) => {
          const o = q.options.find((x) => x.id === id);
          return { en: o.textEn ?? null, gu: o.textGu ?? null };
        }),
        explanation: { en: q.explanationEn ?? null, gu: q.explanationGu ?? null },
      };
    });
    const correct = results.filter((r) => r.correct).length;

    const rules = await getRules(c);
    const day = etDate(now);
    const rewardsToday = Number((await c.query('SELECT COUNT(*) AS n FROM quiz_sessions WHERE profile_id = ? AND quiz_group_id <=> ? AND quiz_day = ? AND rewarded = 1',
      [profileId, s.quiz_group_id, day]))[0].n);
    // completed = every question answered with at least one of its own options, right or wrong
    const completed = key.every((q) => (given.get(q.id) || []).some((id) => q.options.some((o) => o.id === id)));
    const firstCompleted = completed && !(await c.query('SELECT id FROM quiz_sessions WHERE profile_id = ? AND completed = 1 LIMIT 1', [profileId]))[0];

    let reason = null;
    let earned = 0;
    if (correct * 100 < rules.minScorePercent * key.length) reason = 'LOW_SCORE';
    else if (rewardsToday >= rules.rewardsPerGroupPerDay) reason = 'ALREADY_EARNED_TODAY';
    else {
      earned = await sparks.rewardFor('quiz', effectiveAgeGroup(p));
      if (!earned) reason = 'NO_REWARD_SET';
    }
    if (earned) await sparks.credit({ profileId, amount: earned, type: 'quiz', transactionId: `quiz-${s.id}`, reference: `quiz-group:${s.quiz_group_id}` }, c);
    await c.query('UPDATE quiz_sessions SET submitted_at = ?, quiz_day = ?, correct_count = ?, completed = ?, rewarded = ?, sparks_earned = ? WHERE id = ?',
      [toSql(now), day, correct, completed ? 1 : 0, earned ? 1 : 0, earned, s.id]);
    if (firstCompleted) await referrals.onFirstQuizCompleted(profileId, c);   // the friend who referred this account gets their Sparks

    // Question stats (Admin Panel: times answered, % correct): each question once per submit, unanswered = wrong. Last,
    // and in id order, so these shared rows are locked briefly and never deadlock; a question deleted meanwhile is skipped.
    for (const r of [...results].sort((x, y) => x.questionId - y.questionId)) {
      await c.query(`INSERT INTO question_stats (question_id, times_answered, times_correct, last_answered_at)
        SELECT id, 1, ?, ? FROM questions WHERE id = ?
        ON DUPLICATE KEY UPDATE times_answered = times_answered + 1, times_correct = times_correct + VALUES(times_correct), last_answered_at = VALUES(last_answered_at)`,
      [r.correct ? 1 : 0, toSql(now), r.questionId]);
    }

    return {
      sessionId: s.id, quizGroupId: s.quiz_group_id == null ? null : Number(s.quiz_group_id),
      score: { correct, total: key.length, percent: Math.round((correct / key.length) * 100) },
      sparksEarned: earned, reason, balance: await sparks.getBalance(profileId, c), results,
    };
  });
}

module.exports = { MIN_QUESTIONS, MAX_QUESTIONS, SESSION_MINUTES, getRules, list, start, submit };
