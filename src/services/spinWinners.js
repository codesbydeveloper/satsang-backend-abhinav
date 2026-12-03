const config = require('../config');
const { query } = require('../db');
const { readText, writeText } = require('../utils/appSettings');
const { loadWords, wordReason } = require('../utils/usernameFilter');
const { TZ, toSql, dateIn, startOfDayIn } = require('../utils/time');
const dailySpin = require('./dailySpin');

/**
 * Daily Spin "today's top winners" (client approved, 3 Dec 2026: usernames only). The usernames of the profiles whose
 * Daily Spin TODAY (game day, America/New_York, DST-aware: the same day as streaks) landed on the highest reward of
 * the current wheel, newest first, each profile once, at most MAX_WINNERS. Nothing else about a profile ever leaves
 * this module: no ids, names, ages, avatars or emails.
 *
 * Left out: deleted profiles (their spins are deleted with them), accounts with a pending deletion request, and
 * usernames that fail the blocked-words check (the list may have grown since the username was chosen).
 * On/off: SPIN_WINNERS_ENABLED (default true); a Full Admin's toggle (app_settings spin_winners_enabled) wins.
 */

const MAX_WINNERS = 5;
const CACHE_MS = 60 * 1000;
const SETTING_KEY = 'spin_winners_enabled';

let cache = null;   // { day, at, value }
const clearCache = () => { cache = null; };

/** { enabled, isDefault, defaultEnabled, updatedBy, updatedAt } */
async function getSetting() {
  const s = await readText(SETTING_KEY, '');
  const saved = !s.isDefault && s.value !== '';
  return {
    enabled: saved ? s.value === '1' : config.spinWinnersEnabled,
    isDefault: s.isDefault, defaultEnabled: config.spinWinnersEnabled, updatedBy: s.updatedBy, updatedAt: s.updatedAt,
  };
}

/** Saves the toggle; returns { from, to } (booleans). */
async function setEnabled(enabled, adminId) {
  const from = (await getSetting()).enabled;
  await writeText(SETTING_KEY, enabled ? '1' : '0', adminId);
  clearCache();
  return { from, to: enabled };
}

/** Uncached: { topReward, winners: [username, ...] } for the game day of `now`. */
async function compute(now = new Date()) {
  const { segments } = await dailySpin.getSegments();
  const topReward = Math.max(...segments.map((s) => s.sparks));
  if (!(await getSetting()).enabled) return { topReward, winners: [] };

  const day = dateIn(TZ, now);
  const start = startOfDayIn(TZ, day);
  const next = new Date(start.getTime() + 36 * 3600 * 1000);   // some time tomorrow (a day is 23–25 h with DST)
  const end = startOfDayIn(TZ, dateIn(TZ, next));
  const rows = await query(
    `SELECT p.username, MAX(ds.spun_at) AS last_at, MAX(ds.id) AS last_id
       FROM daily_spins ds
       JOIN profiles p ON p.id = ds.profile_id
      WHERE ds.sparks = ? AND ds.spun_at >= ? AND ds.spun_at < ?
        AND NOT EXISTS (SELECT 1 FROM account_deletion_requests r
                         WHERE r.account_id = p.account_id AND r.status = 'pending' AND r.target = 'account')
      GROUP BY p.id, p.username
      ORDER BY last_at DESC, last_id DESC
      LIMIT 100`,
    [topReward, toSql(start), toSql(end)]);
  const words = await loadWords();
  const winners = rows.map((r) => r.username).filter((u) => !wordReason(u, words)).slice(0, MAX_WINNERS);
  return { topReward, winners };
}

/** Cached for CACHE_MS per game day (the public endpoint). */
async function today(now = new Date()) {
  const day = dateIn(TZ, now);
  if (cache && cache.day === day && now.getTime() - cache.at < CACHE_MS && now.getTime() >= cache.at) return cache.value;
  const value = await compute(now);
  cache = { day, at: now.getTime(), value };
  return value;
}

module.exports = { MAX_WINNERS, CACHE_MS, SETTING_KEY, getSetting, setEnabled, compute, today, clearCache };
