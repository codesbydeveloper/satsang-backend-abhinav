const crypto = require('crypto');
const config = require('../config');
const { query, tx } = require('../db');
const { toSql, addMinutes, fromSql } = require('./time');

/**
 * App login failure throttle (POST /auth/login), one counter per typed identifier (email or username), whether or
 * not it belongs to an account: MAX_FAILURES wrong logins within WINDOW_MINUTES block that identifier for
 * LOCK_MINUTES. Known and unknown identifiers behave the same, so the block reveals nothing. The email and the
 * username of one account have separate counters on purpose: a shared counter would let anyone link the two.
 */
const MAX_FAILURES = 10;
const WINDOW_MINUTES = 15;
const LOCK_MINUTES = 15;

/** Normalised identifier: an email lower-cased; a username NFC + lower-cased (the profiles.username_lower form). */
const normaliseIdentifier = (raw) => {
  const s = String(raw).trim();
  return s.includes('@') ? s.toLowerCase() : s.normalize('NFC').toLowerCase();
};

/** HMAC (not a bare hash) so a stored key cannot be matched to an email by hashing a list of addresses. */
const keyFor = (normalised) => crypto.createHmac('sha256', config.jwtSecret).update('app-login:' + normalised).digest('hex');

/** Seconds left on the block, or 0 when the identifier may try to log in. */
async function lockedSeconds(key) {
  const row = (await query('SELECT locked_until FROM login_failures WHERE key_hash = ?', [key]))[0];
  const until = row && fromSql(row.locked_until);
  const left = until ? Math.ceil((until - Date.now()) / 1000) : 0;
  return left > 0 ? left : 0;
}

/** Count one failure; the 10th within the window starts the block (and a fresh window after it). */
async function recordFailure(key) {
  const now = new Date();
  await tx(async (c) => {
    // INSERT IGNORE + FOR UPDATE: two parallel failures for the same identifier are both counted
    await c.query('INSERT IGNORE INTO login_failures (key_hash, failures, window_started_at) VALUES (?, 0, ?)', [key, toSql(now)]);
    const row = (await c.query('SELECT * FROM login_failures WHERE key_hash = ? FOR UPDATE', [key]))[0];
    const windowStart = fromSql(row.window_started_at);
    const fresh = !windowStart || windowStart <= addMinutes(now, -WINDOW_MINUTES);
    const failures = (fresh ? 0 : row.failures) + 1;
    if (failures >= MAX_FAILURES) {
      await c.query('UPDATE login_failures SET failures = 0, window_started_at = ?, locked_until = ? WHERE key_hash = ?',
        [toSql(now), toSql(addMinutes(now, LOCK_MINUTES)), key]);
    } else {
      await c.query('UPDATE login_failures SET failures = ?, window_started_at = ? WHERE key_hash = ?',
        [failures, toSql(fresh ? now : windowStart), key]);
    }
  });
}

/** A successful login clears the counters of the identifiers given (the one typed, and the account's other one). */
async function clearFailures(keys) {
  if (keys.length) await query('DELETE FROM login_failures WHERE key_hash IN (?)', [keys]);
}

/** Housekeeping: rows whose window and block are both over (called opportunistically, never needed for correctness). */
async function purgeOld() {
  await query('DELETE FROM login_failures WHERE window_started_at < UTC_TIMESTAMP() - INTERVAL ? MINUTE AND (locked_until IS NULL OR locked_until < UTC_TIMESTAMP())',
    [WINDOW_MINUTES + LOCK_MINUTES]);
}

module.exports = { MAX_FAILURES, WINDOW_MINUTES, LOCK_MINUTES, normaliseIdentifier, keyFor, lockedSeconds, recordFailure, clearFailures, purgeOld };
