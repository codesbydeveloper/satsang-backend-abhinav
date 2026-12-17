const { query } = require('../db');

/**
 * Settings a Full Admin changes in the Admin Panel (table app_settings, audited). Each key has a default (used when
 * the row is missing) and a range; a NULL value means "not limited" where `nullable` is set.
 */
const REFERRAL_SETTINGS = {
  referral_new_user_sparks: { default: 25, min: 0, max: 10000 },
  referral_referrer_sparks: { default: 50, min: 0, max: 10000 },
  referral_window_hours: { default: 48, min: 1, max: 24 * 365 },
  referral_max_per_referrer: { default: null, min: 1, max: 1000000, nullable: true },   // unlimited until Loyadham decides
};

/** Quiz length and when a quiz earns Sparks (Admin → Sparks config, quizRules). Reward defaults TO BE CONFIRMED BY LOYADHAM. */
const QUIZ_SETTINGS = {
  quiz_min_score_percent: { default: 50, min: 0, max: 100 },
  quiz_rewards_per_group_per_day: { default: 1, min: 1, max: 100 },
  quiz_repeat_reward_percent: { default: 50, min: 0, max: 100 },   // of the full reward, once the group earned it before
  quiz_questions_per_quiz: { default: 20, min: 5, max: 50 },       // contract 6.5: 20
};

/** When a puzzle earns Sparks (Admin → Sparks config, puzzleRules). Defaults TO BE CONFIRMED BY LOYADHAM. */
const PUZZLE_SETTINGS = {
  puzzle_min_seconds_per_word: { default: 3, min: 0, max: 60 },
  puzzle_min_seconds_per_difference: { default: 4, min: 0, max: 60 },   // Guess the Difference
  puzzle_min_seconds_per_piece: { default: 2, min: 0, max: 60 },        // Jigsaw
  puzzle_jigsaw_session_minutes: { default: 60, min: 10, max: 1440 },   // Jigsaw: a started puzzle is valid this long, pauses included
  puzzle_rewards_per_day: { default: 1, min: 1, max: 100 },
  puzzle_featured_bonus: { default: 10, min: 0, max: 10000 },
};

/**
 * Jigsaw (puzzleRules.jigsawPieces / jigsawRotation): pieces and rotation (0 / 1) per age group, one setting each:
 * puzzle_jigsaw_pieces_<slug>, puzzle_jigsaw_rotation_<slug>. Defaults TO BE CONFIRMED BY LOYADHAM.
 */
const JIGSAW_AGES = {
  Shishu: { slug: 'shishu', pieces: 9, rotation: 0 },
  'Bals/Balikas A': { slug: 'bals_a', pieces: 12, rotation: 0 },
  'Bals/Balikas B': { slug: 'bals_b', pieces: 16, rotation: 0 },
  'Bals/Balikas C': { slug: 'bals_c', pieces: 25, rotation: 1 },
  'Kishors/Kishoris': { slug: 'kishor', pieces: 36, rotation: 1 },
  'Yuvak/Yuvatis A': { slug: 'yuvak_a', pieces: 49, rotation: 1 },
  'Yuvaks/Yuvatis B': { slug: 'yuvak_b', pieces: 49, rotation: 1 },
  Vadil: { slug: 'vadil', pieces: 25, rotation: 1 },
};
const jigsawPiecesKey = (ageGroup) => `puzzle_jigsaw_pieces_${JIGSAW_AGES[ageGroup].slug}`;
const jigsawRotationKey = (ageGroup) => `puzzle_jigsaw_rotation_${JIGSAW_AGES[ageGroup].slug}`;
for (const [ageGroup, d] of Object.entries(JIGSAW_AGES)) {
  PUZZLE_SETTINGS[jigsawPiecesKey(ageGroup)] = { default: d.pieces, min: 4, max: 100 };
  PUZZLE_SETTINGS[jigsawRotationKey(ageGroup)] = { default: d.rotation, min: 0, max: 1 };
}

const toValue = (def, raw) => {
  if (raw === null || raw === undefined) return def.nullable ? null : def.default;
  const n = Number(raw);
  return Number.isInteger(n) ? n : def.default;
};

/** { key: number|null } for the given definitions. */
async function readSettings(defs = REFERRAL_SETTINGS, conn = null) {
  const keys = Object.keys(defs);
  const q = conn ? conn.query : query;
  const rows = await q(`SELECT setting_key, value FROM app_settings WHERE setting_key IN (${keys.map(() => '?').join(',')})`, keys);
  const byKey = new Map(rows.map((r) => [r.setting_key, r]));
  return Object.fromEntries(keys.map((k) => [k, byKey.has(k) ? toValue(defs[k], byKey.get(k).value) : defs[k].default]));
}

/** Saves the given values (already validated). Returns the settings after the change. */
async function writeSettings(values, adminId, defs = REFERRAL_SETTINGS) {
  for (const [k, v] of Object.entries(values)) {
    if (!defs[k]) continue;
    await query(
      'INSERT INTO app_settings (setting_key, value, updated_by) VALUES (?,?,?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)',
      [k, v === null ? null : String(v), adminId]);
  }
  return readSettings(defs);
}

/** A text setting (e.g. donate_url): the stored value, or `fallback` when no admin has saved one. */
async function readText(key, fallback = '') {
  const r = (await query('SELECT value, updated_by, updated_at FROM app_settings WHERE setting_key = ?', [key]))[0];
  return r ? { value: r.value ?? '', isDefault: false, updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at }
    : { value: fallback, isDefault: true, updatedBy: null, updatedAt: null };
}
async function writeText(key, value, adminId) {
  await query(
    'INSERT INTO app_settings (setting_key, value, updated_by) VALUES (?,?,?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)',
    [key, value, adminId]);
}

module.exports = { REFERRAL_SETTINGS, QUIZ_SETTINGS, PUZZLE_SETTINGS, jigsawPiecesKey, jigsawRotationKey, readSettings, writeSettings, readText, writeText };
