process.env.NODE_ENV = 'test';
const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const { query, pool } = require('../src/db');
const { outbox } = require('../src/utils/mailer');
const { flushLoginAlerts } = require('../src/utils/adminSessions');
const { etDate } = require('../src/utils/time');

const app = createApp();
const api = () => request(app);

/** Runs one db/migrations file again on the test database (migrations that are safe to re-run). */
async function runMigration(file) {
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({ ...require('../src/config').db, multipleStatements: true, charset: 'utf8mb4' });
  try {
    await conn.query(require('fs').readFileSync(require('path').join(__dirname, '..', 'db', 'migrations', file), 'utf8'));
  } finally {
    await conn.end();
  }
}

async function resetDb() {
  // tests TRUNCATE tables — never allow them to run against a real database
  if (!/_test$/.test(require('../src/config').db.database)) throw new Error('Refusing to run tests: DB_NAME in .env.test must end with _test');
  await flushLoginAlerts();   // background login alerts from the previous test must not land in this one
  await query('SET FOREIGN_KEY_CHECKS = 0');
  for (const t of ['sanatan_pdfs', 'puzzle_sessions', 'featured_puzzles', 'puzzle_age_groups', 'puzzles', 'profile_missed_questions', 'quiz_sessions', 'question_imports', 'question_stats', 'question_age_groups', 'question_options', 'question_quiz_groups', 'questions', 'quiz_groups', 'profile_shangar_items', 'profile_shangars', 'profile_dressup_items', 'dressup_items', 'music_tracks', 'audio_jingle', 'audio_sounds', 'daily_spins', 'spin_segments', 'profile_streaks', 'profile_streak_milestones', 'streak_milestones', 'streak_bonus_amounts', 'news', 'feedback', 'sparks_transactions', 'profile_sparks', 'profile_sparks_rewards', 'referrals', 'explore_import_items', 'explore_imports', 'account_deletion_requests', 'audit_log', 'admin_login_codes', 'admin_trusted_devices', 'admin_refresh_tokens', 'profile_activity_minutes', 'profile_daily_activity', 'login_failures', 'refresh_tokens', 'email_codes', 'signup_bonuses', 'profiles', 'accounts', 'admins']) await query(`TRUNCATE TABLE ${t}`);
  await query('SET FOREIGN_KEY_CHECKS = 1');
  await query('INSERT INTO streak_milestones (day, sparks) VALUES (30, 25), (100, 50), (365, 150)');   // as seeded by migration 035
  // Quiz groups are seeded by migration 027: put them back as seeded
  const { DEFAULT_GROUPS, defaultGroupType } = require('../src/utils/questions');
  const order = { satsang: 0, sanatan: 0 };
  await query('INSERT INTO quiz_groups (mode, name_en, group_type, sort_order) VALUES ?', [DEFAULT_GROUPS.map(([m, n]) => [m, n, defaultGroupType(m), ++order[m]])]);
  // Dress Up idols and categories are seeded by migration 024: put them back as seeded
  await query(`UPDATE dressup_idols SET name_en = CASE idol_key WHEN 'thakorji' THEN 'Thakorji' ELSE 'Krishna' END, canvas_width = 2048, canvas_height = 2048,
    base_path = NULL, base_sha256 = NULL, base_thumb_path = NULL, base_is_placeholder = 0, is_active = 1, updated_by = NULL, updated_at = NULL`);
  await query(`UPDATE dressup_categories SET name_gu = CASE category_key WHEN 'upper_wear' THEN 'વાઘા' WHEN 'lower_wear' THEN 'નીચેના વાઘા' WHEN 'shoes' THEN 'મોજડી'
    WHEN 'earrings' THEN 'કુંડળ' WHEN 'bracelets' THEN 'કડાં' WHEN 'headwear' THEN 'મુગટ / પાઘ' WHEN 'accessories' THEN 'આભૂષણ' WHEN 'backgrounds' THEN 'પૃષ્ઠભૂમિ' ELSE 'વાંસળી' END,
    is_locked = (category_key = 'backgrounds'), updated_by = NULL, updated_at = NULL, layer_order = CASE category_key WHEN 'backgrounds' THEN 0 WHEN 'lower_wear' THEN 1
    WHEN 'upper_wear' THEN 2 WHEN 'shoes' THEN 3 WHEN 'bracelets' THEN 4 WHEN 'earrings' THEN 5 WHEN 'accessories' THEN 6 WHEN 'headwear' THEN 7 ELSE 8 END,
    name_en = CASE category_key WHEN 'lower_wear' THEN 'Lower Wear' WHEN 'upper_wear' THEN 'Upper Wear' WHEN 'shoes' THEN 'Shoes' WHEN 'bracelets' THEN 'Bracelets'
    WHEN 'earrings' THEN 'Earrings' WHEN 'accessories' THEN 'Accessories' WHEN 'headwear' THEN 'Headwear' WHEN 'backgrounds' THEN 'Backgrounds' ELSE 'Flute' END`);
  // Thakorji Shangar items are seeded by migration 043: run it again (it must be safe to re-run)
  await runMigration('043_thakorji_shangar.sql');
  await query("UPDATE app_settings SET value = CASE setting_key WHEN 'referral_new_user_sparks' THEN '25' WHEN 'referral_referrer_sparks' THEN '50' WHEN 'referral_window_hours' THEN '48' ELSE NULL END, updated_by = NULL");
  await query("DELETE FROM app_settings WHERE setting_key IN ('donate_url', 'spin_winners_enabled')");
  require('../src/services/spinWinners').clearCache();
  await query('UPDATE sparks_reward_config SET sparks = default_sparks, is_default = 1, updated_by = NULL, updated_at = NULL');
  // uploaded test media (default tmp/test-media); never a folder that does not look like a test folder
  const { mediaDir } = require('../src/config');
  if (/test/i.test(require('path').basename(mediaDir))) require('fs').rmSync(mediaDir, { recursive: true, force: true });
  outbox.length = 0;
}

const lastCode = (to) => {
  const m = [...outbox].reverse().find((x) => x.to === to);
  return m && m.text.match(/CODE:\n(\d{6})\n/)[1];
};

/**
 * A DOB exactly `years` old today (minus `extraDays`), counted from today in America/New_York: the day ageOn() uses.
 * (Built from the UTC date it was a day ahead every evening in New York, so "30 years ago" came out as 29.)
 * 29 February in a non-leap year becomes 28 February (not 1 March), so the age is still `years` on a 29 February.
 */
const dobYearsAgo = (years, extraDays = 0, today = etDate()) => {
  const [y, m, day] = today.split('-').map(Number);
  const lastOfMonth = new Date(Date.UTC(y - years, m, 0)).getUTCDate();
  const d = new Date(Date.UTC(y - years, m - 1, Math.min(day, lastOfMonth)));
  d.setUTCDate(d.getUTCDate() - extraDays);
  return d.toISOString().slice(0, 10);
};

/** Register + verify an adult account; returns the AuthResponse body. */
async function adultLogin(email = 'ravi@example.org', username = 'ravi_k', extra = {}) {
  const reg = await api().post('/api/v1/auth/register').send({
    email, password: 'Secret123', accountType: 'adult', acceptPrivacyPolicy: true, ...NAMES,
    profile: { username, avatarId: 3, dob: dobYearsAgo(30), mode: 'satsang' }, ...extra });
  if (reg.status !== 201) throw new Error('register failed: ' + JSON.stringify(reg.body));
  const v = await api().post('/api/v1/auth/verify-email').send({ email, code: lastCode(email) });
  if (v.status !== 200) throw new Error('verify failed: ' + JSON.stringify(v.body));
  return v.body;
}

/** Register + verify a parent, set PIN 1234. */
async function parentLogin(email = 'parent@example.org') {
  const reg = await api().post('/api/v1/auth/register').send({ email, password: 'Secret123', accountType: 'parent', acceptPrivacyPolicy: true, confirmAdult: true, ...NAMES });
  if (reg.status !== 201) throw new Error('register failed: ' + JSON.stringify(reg.body));
  const v = await api().post('/api/v1/auth/verify-email').send({ email, code: lastCode(email) });
  const auth = { Authorization: `Bearer ${v.body.accessToken}` };
  const pin = await api().post('/api/v1/parent/pin').set(auth).send({ pin: '1234', password: 'Secret123' });
  if (pin.status !== 201) throw new Error('pin failed: ' + JSON.stringify(pin.body));
  return { ...v.body, auth };
}

/** The private Sign Up details every register now sends (both account types). */
const NAMES = { firstName: 'Ravi', lastName: 'Kumar', gender: 'male' };

const bearer = (t) => ({ Authorization: `Bearer ${t}` });

async function makeAdmin(email, role = 'full_admin', password = 'AdminPassphrase1!') {
  const r = await query('INSERT INTO admins (email, name, password_hash, role) VALUES (?,?,?,?)', [email, email.split('@')[0], await bcrypt.hash(password, 4), role]);
  return { id: r.insertId, email, password };
}

/** The 6-digit admin login code in the latest email to `to`. */
const lastAdminCode = (to) => {
  const m = [...outbox].reverse().find((x) => x.to === to && /^Use \d{6} to sign in to Satsang Spark Admin$/.test(x.subject));
  return m && m.text.match(/^Use (\d{6}) to sign in to Satsang Spark Admin\./)[1];
};

/** Full admin login: password, then the emailed code. Returns { token, admin }. */
async function adminLogin(admin) {
  const l = await api().post('/api/v1/admin/auth/login').send({ email: admin.email, password: admin.password });
  if (l.status !== 200) throw new Error('admin login failed: ' + JSON.stringify(l.body));
  const v = await api().post('/api/v1/admin/auth/verify-otp').send({ challengeToken: l.body.challengeToken, code: lastAdminCode(admin.email) });
  if (v.status !== 200) throw new Error('verify-otp failed: ' + JSON.stringify(v.body));
  return { token: v.body.token, admin: v.body.admin };
}

module.exports = { NAMES, api, resetDb, runMigration, lastCode, dobYearsAgo, adultLogin, parentLogin, bearer, makeAdmin, adminLogin, lastAdminCode, flushLoginAlerts, query, pool, outbox };
