const crypto = require('crypto');
const { query, tx } = require('../db');
const { badRequest, conflict, notFound } = require('../utils/errors');
const { toSql, addMinutes, fromSql, etDate } = require('../utils/time');
const { effectiveAgeGroup } = require('../utils/profiles');
const { readSettings, PUZZLE_SETTINGS } = require('../utils/appSettings');
const P = require('../utils/puzzles');
const sparks = require('./sparks');

/**
 * Puzzles (Milestone 3, contract 6.6): list, start, complete, for the profile that is playing. The session keeps the
 * content as it was at the start, so an admin edit during play changes nothing. This is the ONLY place that awards
 * puzzle Sparks: rewardFor('puzzle', age group), puzzle_rewards_per_day times per puzzle and game day
 * (America/New_York), plus puzzle_featured_bonus for today's Featured puzzle (once per profile and game day).
 */
const SESSION_MINUTES = 30;

const rulesView = (s) => ({ minSecondsPerWord: s.puzzle_min_seconds_per_word, rewardsPerPuzzlePerDay: s.puzzle_rewards_per_day, featuredBonus: s.puzzle_featured_bonus });
const getRules = async (c) => rulesView(await readSettings(PUZZLE_SETTINGS, c));

/** Published, playable and for an age group. Params: [PLAYABLE, ageGroup]. */
const USABLE = `FROM puzzles p JOIN puzzle_age_groups a ON a.puzzle_id = p.id
  WHERE p.status = 'published' AND p.type IN (?) AND a.age_group = ?`;

/** The id of a game day's Featured puzzle (0 = none). */
const featuredOn = async (day, q = query) => Number((await q('SELECT puzzle_id FROM featured_puzzles WHERE featured_date = ?', [day]))[0]?.puzzle_id || 0);

async function list(profile, now = new Date()) {
  const ageGroup = effectiveAgeGroup(profile);
  const day = etDate(now);
  const rows = await query(`SELECT p.id, p.type, p.title_en, p.title_gu ${USABLE} ORDER BY p.sort_order, p.id`, [P.PLAYABLE, ageGroup]);
  const done = await query('SELECT puzzle_id AS id, COUNT(*) AS n FROM puzzle_sessions WHERE profile_id = ? AND puzzle_day = ? AND rewarded = 1 GROUP BY puzzle_id', [profile.id, day]);
  const rules = await getRules();
  const featuredId = await featuredOn(day);
  const puzzles = rows.map((r) => ({
    id: Number(r.id), type: r.type, title: P.title(r),
    doneToday: Number(done.find((d) => Number(d.id) === Number(r.id))?.n || 0) >= rules.rewardsPerPuzzlePerDay,
    featured: Number(r.id) === featuredId,
  }));
  const featured = puzzles.find((p) => p.featured);
  return {
    profileId: Number(profile.id), ageGroup, date: day,
    featured: featured ? { ...featured, bonusSparks: rules.featuredBonus } : null,
    types: [
      ...P.TYPES.map((type) => ({ type, comingSoon: false, puzzles: puzzles.filter((p) => p.type === type) })),
      ...P.COMING_SOON.map((type) => ({ type, comingSoon: true, puzzles: [] })),
    ],
  };
}

async function start(profile, puzzleId, now = new Date()) {
  const row = (await query(`SELECT p.* ${USABLE} AND p.id = ?`, [P.PLAYABLE, effectiveAgeGroup(profile), puzzleId]))[0];
  if (!row) throw notFound('PUZZLE_NOT_FOUND', 'This puzzle is not available');
  const content = P.HANDLERS[row.type].play(P.fromJson(row.content), profile.content_language);
  const id = crypto.randomUUID();
  const expires = addMinutes(now, SESSION_MINUTES);
  // abandoned puzzles of this profile are not kept
  await query('DELETE FROM puzzle_sessions WHERE profile_id = ? AND completed_at IS NULL AND expires_at < ?', [profile.id, toSql(addMinutes(now, -24 * 60))]);
  await query('INSERT INTO puzzle_sessions (id, profile_id, puzzle_id, type, content, created_at, expires_at) VALUES (?,?,?,?,?,?,?)',
    [id, profile.id, row.id, row.type, JSON.stringify(content), toSql(now), toSql(expires)]);
  return {
    sessionId: id, expiresAt: toSql(expires),
    puzzle: { id: Number(row.id), type: row.type, title: P.title(row), featured: (await featuredOn(etDate(now))) === Number(row.id) },
    content,
  };
}

/** result: { durationSeconds, hintsUsed, foundWords (Word Search) }. A refused result leaves the session open. */
async function complete(profileId, sessionId, result, now = new Date()) {
  return tx(async (c) => {
    // The profile lock first (the ledger's lock): two completes of one profile queue up, so "once per day" holds.
    const p = (await c.query('SELECT * FROM profiles WHERE id = ? FOR UPDATE', [profileId]))[0];
    const s = p && (await c.query('SELECT * FROM puzzle_sessions WHERE id = ? AND profile_id = ? FOR UPDATE', [sessionId, profileId]))[0];
    if (!s) throw notFound('PUZZLE_SESSION_NOT_FOUND', 'Puzzle not found');
    if (s.completed_at) throw conflict('PUZZLE_ALREADY_COMPLETED', 'This puzzle was already completed');
    if (fromSql(s.expires_at) <= now) throw conflict('PUZZLE_SESSION_EXPIRED', 'The time for this puzzle is over: start it again');

    const handler = P.HANDLERS[s.type];
    const played = P.fromJson(s.content);
    const rules = await getRules(c);
    handler.check(played, result);
    // The app's time is not trusted on its own: the server's clock since the start must allow it too.
    const minSeconds = handler.minSeconds(played, rules);
    const elapsed = (now - fromSql(s.created_at)) / 1000;
    if (Math.min(result.durationSeconds, elapsed) < minSeconds) throw badRequest('PUZZLE_TOO_FAST', 'This puzzle was completed too fast', { minSeconds });

    const day = etDate(now);
    const today = await c.query('SELECT puzzle_id, featured_bonus FROM puzzle_sessions WHERE profile_id = ? AND puzzle_day = ? AND rewarded = 1', [profileId, day]);
    let reason = null;
    let reward = 0;
    let featuredBonus = 0;
    if (today.filter((t) => t.puzzle_id === s.puzzle_id).length >= rules.rewardsPerPuzzlePerDay) reason = 'ALREADY_EARNED_TODAY';
    else {
      reward = await sparks.rewardFor('puzzle', effectiveAgeGroup(p));
      const isFeatured = s.puzzle_id != null && (await featuredOn(day, c.query)) === Number(s.puzzle_id);
      if (isFeatured && !today.some((t) => Number(t.featured_bonus) > 0)) featuredBonus = rules.featuredBonus;
      if (!(reward + featuredBonus)) reason = 'NO_REWARD_SET';
    }
    const earned = reward + featuredBonus;
    if (earned) {
      await sparks.credit({ profileId, amount: earned, type: 'puzzle', transactionId: `puzzle-${s.id}`, reference: `puzzle:${s.puzzle_id}`,
        note: featuredBonus ? `Includes Featured bonus ${featuredBonus}` : null }, c);
    }
    await c.query('UPDATE puzzle_sessions SET completed_at = ?, puzzle_day = ?, duration_seconds = ?, hints_used = ?, rewarded = ?, sparks_earned = ?, featured_bonus = ? WHERE id = ?',
      [toSql(now), day, result.durationSeconds, result.hintsUsed, earned ? 1 : 0, earned, featuredBonus, s.id]);
    return {
      sessionId: s.id, puzzleId: s.puzzle_id == null ? null : Number(s.puzzle_id),
      sparksEarned: earned, featuredBonus, reason, balance: await sparks.getBalance(profileId, c),
    };
  });
}

module.exports = { SESSION_MINUTES, getRules, list, start, complete };
