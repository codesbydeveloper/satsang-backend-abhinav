const crypto = require('crypto');
const { query, tx } = require('../db');
const { ApiError, badRequest, conflict, notFound } = require('../utils/errors');
const { toSql, addMinutes, fromSql, etDate } = require('../utils/time');
const { effectiveAgeGroup } = require('../utils/profiles');
const { AGE_GROUP_KEYS } = require('../utils/ageGroup');
const { readSettings, PUZZLE_SETTINGS, jigsawPiecesKey, jigsawRotationKey } = require('../utils/appSettings');
const P = require('../utils/puzzles');
const sparks = require('./sparks');

/**
 * Puzzles (Milestone 3, contract 6.6): list, start, complete, for the profile that is playing. The session keeps the
 * content as it was at the start, so an admin edit during play changes nothing. This is the ONLY place that awards
 * puzzle Sparks: rewardFor('puzzle', age group), puzzle_rewards_per_day times per puzzle and game day
 * (America/New_York), plus puzzle_featured_bonus for today's Featured puzzle (once per profile and game day).
 */
const SESSION_MINUTES = 30;   // every type but Jigsaw (puzzleRules.jigsawSessionMinutes)

const perAge = (value) => Object.fromEntries(AGE_GROUP_KEYS.map((g) => [g, value(g)]));
const rulesView = (s) => ({
  minSecondsPerWord: s.puzzle_min_seconds_per_word, minSecondsPerDifference: s.puzzle_min_seconds_per_difference, minSecondsPerPiece: s.puzzle_min_seconds_per_piece,
  rewardsPerPuzzlePerDay: s.puzzle_rewards_per_day, featuredBonus: s.puzzle_featured_bonus,
  jigsawSessionMinutes: s.puzzle_jigsaw_session_minutes,
  jigsawPieces: perAge((g) => s[jigsawPiecesKey(g)]), jigsawRotation: perAge((g) => s[jigsawRotationKey(g)] === 1) });
const getRules = async (c) => rulesView(await readSettings(PUZZLE_SETTINGS, c));

/** Published, playable and for an age group. Params: [PLAYABLE, ageGroup]. */
const USABLE = `FROM puzzles p JOIN puzzle_age_groups a ON a.puzzle_id = p.id
  WHERE p.status = 'published' AND p.type IN (?) AND a.age_group = ?`;

/** The id of a game day's Featured puzzle (0 = none). */
const featuredOn = async (day, q = query) => Number((await q('SELECT puzzle_id FROM featured_puzzles WHERE featured_date = ?', [day]))[0]?.puzzle_id || 0);

/**
 * A profile's order of the puzzles on a game day: today's Featured puzzle first, the others shuffled (difficulties mixed).
 * Sorted by a hash of profile + day + puzzle: the same all day, another order the next day, and a puzzle published or
 * unpublished during the day does not move the others. The admin's sortOrder only orders the Admin Panel list.
 */
function shuffledFor(profileId, day, puzzles) {
  const key = (p) => crypto.createHash('sha256').update(`${profileId}|${day}|${p.id}`).digest('hex');
  return puzzles.map((p) => ({ p, k: key(p) }))
    .sort((a, b) => Number(b.p.featured) - Number(a.p.featured) || (a.k < b.k ? -1 : 1)).map(({ p }) => p);
}

async function list(profile, now = new Date()) {
  const ageGroup = effectiveAgeGroup(profile);
  const day = etDate(now);
  const rows = await query(`SELECT p.id, p.type, p.difficulty, p.title_en, p.title_gu ${USABLE}`, [P.PLAYABLE, ageGroup]);
  const done = await query('SELECT puzzle_id AS id, COUNT(*) AS n FROM puzzle_sessions WHERE profile_id = ? AND puzzle_day = ? AND rewarded = 1 GROUP BY puzzle_id', [profile.id, day]);
  const rules = await getRules();
  const featuredId = await featuredOn(day);
  const puzzles = shuffledFor(Number(profile.id), day, rows.map((r) => ({
    id: Number(r.id), type: r.type, difficulty: r.difficulty, title: P.title(r),
    doneToday: Number(done.find((d) => Number(d.id) === Number(r.id))?.n || 0) >= rules.rewardsPerPuzzlePerDay,
    featured: Number(r.id) === featuredId,
  })));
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
  const ageGroup = effectiveAgeGroup(profile);
  const row = (await query(`SELECT p.* ${USABLE} AND p.id = ?`, [P.PLAYABLE, ageGroup, puzzleId]))[0];
  if (!row) throw notFound('PUZZLE_NOT_FOUND', 'This puzzle is not available');
  const handler = P.HANDLERS[row.type];
  const rules = await getRules();
  const content = handler.play(P.fromJson(row.content), profile.content_language, { ageGroup, rules, difficulty: row.difficulty });
  const progress = handler.initialProgress ? handler.initialProgress() : null;
  const id = crypto.randomUUID();
  const expires = addMinutes(now, handler.sessionMinutes ? handler.sessionMinutes(rules) : SESSION_MINUTES);
  // abandoned puzzles of this profile are not kept
  await query('DELETE FROM puzzle_sessions WHERE profile_id = ? AND completed_at IS NULL AND expires_at < ?', [profile.id, toSql(addMinutes(now, -24 * 60))]);
  await query('INSERT INTO puzzle_sessions (id, profile_id, puzzle_id, type, content, progress, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)',
    [id, profile.id, row.id, row.type, JSON.stringify(content), progress && JSON.stringify(progress), toSql(now), toSql(expires)]);
  return {
    sessionId: id, expiresAt: toSql(expires),
    puzzle: { id: Number(row.id), type: row.type, difficulty: row.difficulty, title: P.title(row), featured: (await featuredOn(etDate(now))) === Number(row.id) },
    content: handler.view ? handler.view(content) : content,
  };
}

/**
 * An open Guess the Difference session of the profile, locked for the rest of the transaction (taps and hints of one
 * session queue up, so a difference is never counted twice). Returns { s, played, progress }.
 */
async function openDifferenceSession(c, profileId, sessionId, now) {
  const s = (await c.query('SELECT * FROM puzzle_sessions WHERE id = ? AND profile_id = ? FOR UPDATE', [sessionId, profileId]))[0];
  if (!s) throw notFound('PUZZLE_SESSION_NOT_FOUND', 'Puzzle not found');
  if (s.type !== 'guess_difference') throw badRequest('PUZZLE_TYPE_MISMATCH', 'Only Guess the Difference is played with taps and hints');
  if (s.completed_at) throw conflict('PUZZLE_ALREADY_COMPLETED', 'This puzzle was already completed');
  if (fromSql(s.expires_at) <= now) throw conflict('PUZZLE_SESSION_EXPIRED', 'The time for this puzzle is over: start it again');
  return { s, played: P.fromJson(s.content), progress: P.fromJson(s.progress) || P.HANDLERS.guess_difference.initialProgress() };
}
const saveProgress = (c, id, progress) => c.query('UPDATE puzzle_sessions SET progress = ? WHERE id = ?', [JSON.stringify(progress), id]);

/**
 * A tap at { x, y } (0..1 of the picture): { hit: true, index, x, y, r, found, total, alreadyFound } or { hit: false, found,
 * total, wrongTapsLeft }. A hit returns the area of THAT difference only (x, y its centre, r of the shorter side), so the app
 * draws the ring exactly on it; a miss never returns an area. A found difference counts once. After MAX_WRONG_TAPS misses
 * every tap is refused (start again).
 */
async function tap(profileId, sessionId, point, now = new Date()) {
  return tx(async (c) => {
    const { s, played, progress } = await openDifferenceSession(c, profileId, sessionId, now);
    const total = played.differences.length;
    if (progress.wrongTaps >= P.MAX_WRONG_TAPS) {
      throw new ApiError(409, 'TOO_MANY_WRONG_TAPS', 'Too many wrong taps: start this puzzle again', { maxWrongTaps: P.MAX_WRONG_TAPS });
    }
    const index = P.HANDLERS.guess_difference.hitIndex(played, point);
    if (index < 0) {
      progress.wrongTaps += 1;
      await saveProgress(c, s.id, progress);
      return { hit: false, found: progress.found.length, total, wrongTapsLeft: P.MAX_WRONG_TAPS - progress.wrongTaps };
    }
    const alreadyFound = progress.found.includes(index);
    if (!alreadyFound) {
      progress.found.push(index);
      await saveProgress(c, s.id, progress);
    }
    const { x, y, r } = played.differences[index];
    return { hit: true, index, x, y, r, found: progress.found.length, total, alreadyFound };
  });
}

/**
 * A hint: the area of ONE difference not found yet, for the app to highlight. Asking again before it is found returns
 * the same one and is not counted again; hintsUsed = the differences shown this way.
 */
async function hint(profileId, sessionId, now = new Date()) {
  return tx(async (c) => {
    const { s, played, progress } = await openDifferenceSession(c, profileId, sessionId, now);
    const open = played.differences.map((_, i) => i).filter((i) => !progress.found.includes(i));
    if (!open.length) throw conflict('ALL_DIFFERENCES_FOUND', 'Every difference is already found');
    let index = progress.hinted.find((i) => open.includes(i));
    if (index === undefined) {
      [index] = open;
      progress.hinted.push(index);
      await saveProgress(c, s.id, progress);
    }
    const { x, y, r } = played.differences[index];
    return { index, x, y, r, hintsUsed: progress.hinted.length, found: progress.found.length, total: played.differences.length };
  });
}

/**
 * result: { durationSeconds, hintsUsed, foundWords (Word Search), moves (Jigsaw: the board itself is checked by the app) }. Guess the Difference: every difference must have been
 * found by taps, and hintsUsed is the server's count. A refused result leaves the session open.
 */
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
    const progress = P.fromJson(s.progress);
    handler.check(played, result, progress);
    const hintsUsed = handler.hintsUsed ? handler.hintsUsed(progress) : result.hintsUsed;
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
    await c.query('UPDATE puzzle_sessions SET completed_at = ?, puzzle_day = ?, duration_seconds = ?, hints_used = ?, moves = ?, rewarded = ?, sparks_earned = ?, featured_bonus = ? WHERE id = ?',
      [toSql(now), day, result.durationSeconds, hintsUsed, s.type === 'jigsaw' ? result.moves : null, earned ? 1 : 0, earned, featuredBonus, s.id]);
    return {
      sessionId: s.id, puzzleId: s.puzzle_id == null ? null : Number(s.puzzle_id),
      sparksEarned: earned, featuredBonus, reason, balance: await sparks.getBalance(profileId, c),
    };
  });
}

module.exports = { SESSION_MINUTES, getRules, list, start, tap, hint, complete };
