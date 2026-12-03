const { query } = require('../db');

// Letters/marks from any script (covers Gujarati), digits, underscore, dot. 3–20 characters.
const USERNAME_RE = /^[\p{L}\p{M}\p{N}_.]{3,20}$/u;

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', '$': 's', '!': 'i' };

/** Normalise for matching: NFC, lowercase, undo common letter-for-digit swaps, drop separators. */
function normalise(s) {
  return s.normalize('NFC').toLowerCase()
    .replace(/[0134577@$!]/g, (c) => LEET[c])
    .replace(/[_.\-\s]/g, '');
}

function lowerKey(username) { return username.normalize('NFC').toLowerCase(); }

const loadWords = () => query('SELECT word, kind FROM blocked_words');

/**
 * The blocked-words list check alone: 'BLOCKED_WORD' | 'RESERVED' | null. `words` = rows of blocked_words (load them
 * once with loadWords() when checking many names). Reserved names block an exact match; blocked words block when
 * they appear anywhere.
 */
function wordReason(username, words) {
  const norm = normalise(String(username).normalize('NFC'));
  for (const { word, kind } of words) {
    const w = normalise(word);
    if (!w) continue;
    if (kind === 'reserved' ? norm === w : norm.includes(w)) return kind === 'reserved' ? 'RESERVED' : 'BLOCKED_WORD';
  }
  return null;
}

/**
 * Check a username. Returns { ok: true } or { ok: false, reason }.
 * reason is one of: INVALID_FORMAT | BLOCKED_WORD | RESERVED | TAKEN
 */
async function checkUsername(username, { excludeProfileId = null } = {}) {
  const name = username.normalize('NFC');
  if (!USERNAME_RE.test(name)) return { ok: false, reason: 'INVALID_FORMAT' };

  const hit = wordReason(name, await loadWords());
  if (hit) return { ok: false, reason: hit };

  const rows = await query(
    'SELECT id FROM profiles WHERE username_lower = ?' + (excludeProfileId ? ' AND id <> ?' : '') + ' LIMIT 1',
    excludeProfileId ? [lowerKey(name), excludeProfileId] : [lowerKey(name)],
  );
  if (rows.length) return { ok: false, reason: 'TAKEN' };
  return { ok: true };
}

module.exports = { USERNAME_RE, normalise, lowerKey, checkUsername, loadWords, wordReason };
