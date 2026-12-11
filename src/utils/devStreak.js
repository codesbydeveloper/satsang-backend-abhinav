const config = require('../config');
const { tx } = require('../db');
const { etDate } = require('./time');
const { dayBefore } = require('../services/streak');

/**
 * TEST HELPER, never in production: puts a profile's streak where a tester needs it (e.g. 29, last active yesterday, so
 * the next check-in counts day 30). Pays nothing and leaves the unclaimed bonus and the paid milestones alone. There
 * is deliberately no API endpoint: only scripts/dev-set-streak.js (npm run dev:set-streak) calls it.
 */
async function setTestStreak(profileId, streak, lastActiveDay = 'yesterday') {
  if (!['development', 'test'].includes(config.env)) throw new Error('Refused: the streak test helper is disabled in production');
  if (!Number.isInteger(profileId) || profileId < 1) throw new Error('profileId must be a whole number above 0');
  if (!Number.isInteger(streak) || streak < 1 || streak > 5000) throw new Error('streak must be a whole number from 1 to 5000');
  const today = etDate();
  const day = { today, yesterday: dayBefore(today) }[lastActiveDay] || lastActiveDay;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day || day > today) {
    throw new Error('lastActiveDay must be today, yesterday or a past date YYYY-MM-DD');
  }
  return tx(async (c) => {
    if (!(await c.query('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [profileId])).length) throw new Error(`Profile ${profileId} not found`);
    await c.query(
      `INSERT INTO profile_streaks (profile_id, current_streak, best_streak, last_active_day, updated_at) VALUES (?,?,?,?,UTC_TIMESTAMP())
       ON DUPLICATE KEY UPDATE current_streak = VALUES(current_streak), best_streak = GREATEST(best_streak, VALUES(best_streak)),
         last_active_day = VALUES(last_active_day), updated_at = VALUES(updated_at)`, [profileId, streak, streak, day]);
    return { profileId, currentStreak: streak, lastActiveDay: day };
  });
}

module.exports = { setTestStreak };
