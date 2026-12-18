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
 * Length (contract 6.5): quiz_questions_per_quiz (20) random questions. A group with fewer usable ones is still played:
 * the quiz is all of its questions, each once, and every next quiz reuses them.
 *
 * Sparks when the score reaches quiz_min_score_percent and the profile has had fewer than quiz_rewards_per_group_per_day
 * rewards for this group today (game day: America/New_York, as streaks): the first time the group earns, the full
 * rewardFor('quiz', age group); after that, on any day, quiz_repeat_reward_percent of it.
 *
 * My Missed Questions: what was answered wrong in a submitted quiz, until it is answered right in a quiz or a practice.
 * Practice sessions (made from that list) are graded by the same submit and only clean up the list (right = off it,
 * wrong = stays with a new date): no Sparks, rewards, referral or question stats.
 */
const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = QUIZ_SETTINGS.quiz_questions_per_quiz.max;   // the most answers a submit can have
const SESSION_MINUTES = 30;

const rulesView = (s) => ({
  minScorePercent: s.quiz_min_score_percent, rewardsPerGroupPerDay: s.quiz_rewards_per_group_per_day,
  quizRepeatRewardPercent: s.quiz_repeat_reward_percent, questionsPerQuiz: s.quiz_questions_per_quiz,
});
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

/** Saves a session with the answer key of these question rows; returns what the app gets (no answers). */
async function openSession(profile, rows, { groupId = null, practice = false }, now) {
  const picked = await Q.hydrate(rows);
  const key = picked.map(({ row, q }) => ({ id: Number(row.id), type: q.type, options: q.options, explanationEn: q.explanationEn, explanationGu: q.explanationGu }));
  const id = crypto.randomUUID();
  const expires = addMinutes(now, SESSION_MINUTES);
  // abandoned quizzes of this profile are not kept
  await query('DELETE FROM quiz_sessions WHERE profile_id = ? AND submitted_at IS NULL AND expires_at < ?', [profile.id, toSql(addMinutes(now, -24 * 60))]);
  await query('INSERT INTO quiz_sessions (id, profile_id, quiz_group_id, practice, questions, total, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)',
    [id, profile.id, groupId, practice ? 1 : 0, JSON.stringify(key), key.length, toSql(now), toSql(expires)]);
  return { sessionId: id, expiresAt: toSql(expires), total: key.length, questions: picked.map(Q.appView) };
}

async function start(profile, groupId, now = new Date()) {
  const { questionsPerQuiz } = await getRules();
  const rows = await query(`SELECT q.* ${USABLE} AND qg.quiz_group_id = ? ORDER BY RAND() LIMIT ?`, [effectiveAgeGroup(profile), groupId, questionsPerQuiz]);
  if (rows.length < MIN_QUESTIONS) throw notFound('QUIZ_NOT_FOUND', 'This quiz is not available');
  const session = await openSession(profile, rows, { groupId }, now);
  const group = (await query('SELECT * FROM quiz_groups WHERE id = ?', [groupId]))[0];   // the quiz's group (a question may have several)
  return { ...session, quizGroup: Q.groupView(group) };
}

/**
 * My Missed Questions that are still usable in the group they were missed in, for the profile's age group today: so
 * never an unpublished question, and always one a quiz can ask again. Params: [ageGroup, profileId].
 */
const MISSED = `${USABLE} AND EXISTS (SELECT 1 FROM profile_missed_questions m
  WHERE m.profile_id = ? AND m.question_id = q.id AND m.quiz_group_id = g.id)`;

/** The list, last missed first, WITH the right answers and explanations (the question was already graded). */
async function missed(profile, { page = 1, pageSize = 25 } = {}) {
  const params = [effectiveAgeGroup(profile), profile.id];
  const total = Number((await query(`SELECT COUNT(*) AS n ${MISSED}`, params))[0].n);
  const rows = await query(`SELECT q.* ${MISSED} ORDER BY
    (SELECT x.missed_at FROM profile_missed_questions x WHERE x.profile_id = ? AND x.question_id = q.id) DESC, q.id LIMIT ? OFFSET ?`,
  [...params, profile.id, pageSize, (page - 1) * pageSize]);
  const misses = rows.length ? await query(`SELECT m.question_id, m.missed_at, g.* FROM profile_missed_questions m JOIN quiz_groups g ON g.id = m.quiz_group_id
    WHERE m.profile_id = ? AND m.question_id IN (?)`, [profile.id, rows.map((r) => r.id)]) : [];
  return {
    profileId: Number(profile.id), page, pageSize, total,
    items: (await Q.hydrate(rows)).flatMap((h) => {
      const m = misses.find((x) => Number(x.question_id) === Number(h.row.id));
      if (!m) return [];   // answered right on another request between the two reads
      const { id, type, difficulty, text, image, options } = Q.appView(h);
      return [{ questionId: id, type, difficulty, text, image, options, ...answerView(h.q), quizGroup: Q.groupView(m), missedAt: m.missed_at }];
    }),
  };
}

/** Practice: up to questionsPerQuiz random missed questions, as a quiz (no answers); submitted at the same endpoint. */
async function startPractice(profile, now = new Date()) {
  const { questionsPerQuiz } = await getRules();
  const rows = await query(`SELECT q.* ${MISSED} ORDER BY RAND() LIMIT ?`, [effectiveAgeGroup(profile), profile.id, questionsPerQuiz]);
  if (!rows.length) throw notFound('NO_MISSED_QUESTIONS', 'There are no missed questions to practice');
  return { ...(await openSession(profile, rows, { practice: true }, now)), practice: true, quizGroup: null };
}

/** The right answer (option ids and texts) and the explanation of a question, for after it was graded. */
function answerView(q) {
  const correctOptionIds = Q.correctIds(q);
  return {
    correctOptionIds,
    correctAnswer: correctOptionIds.map((id) => {
      const o = q.options.find((x) => x.id === id);
      return { en: o.textEn ?? null, gu: o.textGu ?? null };
    }),
    explanation: { en: q.explanationEn ?? null, gu: q.explanationGu ?? null },
  };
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
      const yourOptionIds = given.get(q.id) || [];
      return { questionId: q.id, type: q.type, correct: Q.isRight(q, yourOptionIds), yourOptionIds, ...answerView(q) };
    });
    const correct = results.filter((r) => r.correct).length;
    const reply = async (sparksEarned, reason) => ({
      sessionId: s.id, practice: !!s.practice, quizGroupId: s.quiz_group_id == null ? null : Number(s.quiz_group_id),
      score: { correct, total: key.length, percent: Math.round((correct / key.length) * 100) },
      sparksEarned, reason, balance: await sparks.getBalance(profileId, c), results,
    });

    if (s.practice) {
      await c.query('UPDATE quiz_sessions SET submitted_at = ?, quiz_day = ?, correct_count = ? WHERE id = ?', [toSql(now), etDate(now), correct, s.id]);
      // Practice cleans up the list of THIS profile only: right = off it; wrong (or left out) = stays, with the latest
      // date. It never adds a question (a practice question is already on the list, or was answered right meanwhile).
      const right = results.filter((r) => r.correct).map((r) => r.questionId);
      const wrong = results.filter((r) => !r.correct).map((r) => r.questionId);
      const removed = right.length
        ? (await c.query('DELETE FROM profile_missed_questions WHERE profile_id = ? AND question_id IN (?)', [profileId, right])).affectedRows : 0;
      if (wrong.length) await c.query('UPDATE profile_missed_questions SET missed_at = ? WHERE profile_id = ? AND question_id IN (?)', [toSql(now), profileId, wrong]);
      const remaining = Number((await c.query(`SELECT COUNT(*) AS n ${MISSED}`, [effectiveAgeGroup(p), profileId]))[0].n);
      return { ...(await reply(0, null)), removedFromMissed: removed, missedRemaining: remaining };
    }

    const rules = await getRules(c);
    const day = etDate(now);
    const rewardsToday = Number((await c.query('SELECT COUNT(*) AS n FROM quiz_sessions WHERE profile_id = ? AND quiz_group_id <=> ? AND quiz_day = ? AND rewarded = 1',
      [profileId, s.quiz_group_id, day]))[0].n);
    // completed = every question answered with at least one of its own options, right or wrong
    const completed = key.every((q) => (given.get(q.id) || []).some((id) => q.options.some((o) => o.id === id)));
    const firstCompleted = completed && !(await c.query('SELECT id FROM quiz_sessions WHERE profile_id = ? AND completed = 1 LIMIT 1', [profileId]))[0];

    let reason;
    let earned = 0;
    if (correct * 100 < rules.minScorePercent * key.length) reason = 'LOW_SCORE';
    else if (rewardsToday >= rules.rewardsPerGroupPerDay) reason = 'ALREADY_EARNED_TODAY';
    else {
      const full = await sparks.rewardFor('quiz', effectiveAgeGroup(p));
      // repeat = this group already earned its full reward, on any day (a low score before that does not use it up)
      const repeat = !!(await c.query('SELECT id FROM quiz_sessions WHERE profile_id = ? AND quiz_group_id <=> ? AND rewarded = 1 LIMIT 1', [profileId, s.quiz_group_id]))[0];
      earned = repeat ? Math.ceil((full * rules.quizRepeatRewardPercent) / 100) : full;
      if (!earned) reason = 'NO_REWARD_SET';
      else reason = repeat ? 'REPEAT_REDUCED' : 'FULL';
    }
    if (earned) await sparks.credit({ profileId, amount: earned, type: 'quiz', transactionId: `quiz-${s.id}`, reference: `quiz-group:${s.quiz_group_id}` }, c);
    await c.query('UPDATE quiz_sessions SET submitted_at = ?, quiz_day = ?, correct_count = ?, completed = ?, rewarded = ?, sparks_earned = ? WHERE id = ?',
      [toSql(now), day, correct, completed ? 1 : 0, earned ? 1 : 0, earned, s.id]);
    if (firstCompleted) await referrals.onFirstQuizCompleted(profileId, c);   // the friend who referred this account gets their Sparks

    // My Missed Questions: wrong (or left out) = on the list, with the latest date; right = off it
    const idsOf = (right) => results.filter((r) => r.correct === right).map((r) => r.questionId);
    if (idsOf(true).length) await c.query('DELETE FROM profile_missed_questions WHERE profile_id = ? AND question_id IN (?)', [profileId, idsOf(true)]);
    if (idsOf(false).length && s.quiz_group_id != null) {
      await c.query(`INSERT INTO profile_missed_questions (profile_id, question_id, quiz_group_id, missed_at)
        SELECT ?, id, ?, ? FROM questions WHERE id IN (?) ORDER BY id
        ON DUPLICATE KEY UPDATE quiz_group_id = VALUES(quiz_group_id), missed_at = VALUES(missed_at)`,
      [profileId, s.quiz_group_id, toSql(now), idsOf(false)]);
    }

    // Question stats (Admin Panel: times answered, % correct): each question once per submit, unanswered = wrong. Last,
    // and in id order, so these shared rows are locked briefly and never deadlock; a question deleted meanwhile is skipped.
    for (const r of [...results].sort((x, y) => x.questionId - y.questionId)) {
      await c.query(`INSERT INTO question_stats (question_id, times_answered, times_correct, last_answered_at)
        SELECT id, 1, ?, ? FROM questions WHERE id = ?
        ON DUPLICATE KEY UPDATE times_answered = times_answered + 1, times_correct = times_correct + VALUES(times_correct), last_answered_at = VALUES(last_answered_at)`,
      [r.correct ? 1 : 0, toSql(now), r.questionId]);
    }

    return reply(earned, reason);
  });
}

module.exports = { MIN_QUESTIONS, MAX_QUESTIONS, SESSION_MINUTES, getRules, list, start, missed, startPractice, submit };
