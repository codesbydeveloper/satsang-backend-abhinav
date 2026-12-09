const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const config = require('../config');
const { query, tx } = require('../db');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { authLimiter, codeLimiter } = require('../middleware/rateLimit');
const S = require('../utils/schemas');
const { badRequest, unauthorized, forbidden, conflict, tooMany } = require('../utils/errors');
const loginThrottle = require('../utils/loginThrottle');
const { issueCode, consumeCode } = require('../utils/emailCodes');
const { sendVerificationCode, sendPasswordResetCode } = require('../utils/mailer');
const { revokeAllRefreshTokens, sha256 } = require('../utils/tokens');
const { ageOn, ageGroupForDob, isValidDob } = require('../utils/ageGroup');
const { grantSignupBonus } = require('../utils/signupBonus');
const { ensureReferralCode } = require('../utils/referrals');
const { checkUsername, lowerKey, USERNAME_RE } = require('../utils/usernameFilter');
const { startSession, createRefresh, buildAuthResponse } = require('../utils/session');
const { loadProfiles } = require('../utils/profiles');
const { toSql } = require('../utils/time');

const router = express.Router();

// Used so a login for an unknown email takes the same time as a wrong password.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', config.bcryptRounds);

const registerSchema = z.object({
  email: S.email,
  password: S.password,
  accountType: z.enum(['adult', 'parent']),
  phone: S.phone.optional(),
  language: S.language.default('en'),
  acceptPrivacyPolicy: z.literal(true, { error: 'You must accept the privacy policy' }),
  confirmAdult: z.boolean().optional(),                       // parents confirm they are 18+
  // Both account types: the account owner's own name and gender. Private: GET /me and the admin user detail only.
  firstName: S.personName,
  lastName: S.personName,
  gender: S.gender,
  // Independent ("adult") accounts: date of birth only. Username and avatar come later (POST /me/profile).
  dob: S.dob.optional(),
  // Older one-step form for independent accounts (username, avatar and dob together). Still accepted.
  profile: z.object({
    username: S.username, avatarId: S.avatarId, dob: S.dob, mode: S.mode.optional(),
  }).optional(),
}).superRefine((v, ctx) => {
  if (v.accountType === 'adult' && !v.dob && !v.profile) ctx.addIssue({ code: 'custom', path: ['dob'], message: 'Date of birth is required' });
  if (v.accountType === 'adult' && v.dob && v.profile) ctx.addIssue({ code: 'custom', path: ['dob'], message: 'Send either dob or profile, not both' });
  if (v.accountType === 'parent' && v.profile) ctx.addIssue({ code: 'custom', path: ['profile'], message: 'Parent accounts add child profiles after signing up' });
  if (v.accountType === 'parent' && v.dob) ctx.addIssue({ code: 'custom', path: ['dob'], message: 'Parent accounts do not give a date of birth' });
  if (v.accountType === 'parent' && v.confirmAdult !== true) ctx.addIssue({ code: 'custom', path: ['confirmAdult'], message: 'Parents must confirm they are 18 or older' });
});

// Neutral wording: never reveals the cut-off age (contract 4.1).
const PARENT_ACCOUNT_MESSAGE = 'Please ask a parent to create a Parent account for you.';

/**
 * Independent accounts: the age gate runs first, before any other field is validated, looked at or stored. Under the
 * regional consent age the user needs a parent account: 400 PARENT_ACCOUNT_REQUIRED, nothing is saved and nothing is
 * revealed (not whether the email is registered, nor which other field would have been wrong). A missing or invalid
 * dob is left to the schema (VALIDATION_ERROR).
 */
const ageGateFirst = (req, _res, next) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.accountType !== 'adult') return next();
  const dob = typeof b.dob === 'string' ? b.dob : (b.profile && typeof b.profile.dob === 'string' ? b.profile.dob : null);
  if (dob && isValidDob(dob) && ageOn(dob) < config.parentalConsentAge) return next(badRequest('PARENT_ACCOUNT_REQUIRED', PARENT_ACCOUNT_MESSAGE));
  next();
};

router.post('/register', authLimiter, ageGateFirst, validate(registerSchema), async (req, res) => {
  const b = req.body;
  if (b.profile) {
    const u = await checkUsername(b.profile.username);
    if (!u.ok) throw badRequest('USERNAME_' + u.reason, 'That username cannot be used');
  }
  if ((await query('SELECT 1 FROM accounts WHERE email = ?', [b.email])).length) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');

  const hash = await bcrypt.hash(b.password, config.bcryptRounds);
  const accountId = await tx(async (c) => {
    const r = await c.query(
      `INSERT INTO accounts (email, password_hash, account_type, phone, preferred_language, first_name, last_name, gender, dob,
                             privacy_policy_version, consent_accepted_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())`,
      // the dob waits on the account only until POST /me/profile creates the profile (it is then cleared)
      [b.email, hash, b.accountType, b.phone || null, b.language, b.firstName, b.lastName, b.gender,
        b.accountType === 'adult' && !b.profile ? b.dob : null, config.privacyPolicyVersion]);
    if (b.profile) {
      const p = b.profile;
      await c.query(
        `INSERT INTO profiles (account_id, username, username_lower, avatar_id, dob, age_group, is_child, language, content_language, mode)
         VALUES (?,?,?,?,?,?,0,?,?,?)`,
        [r.insertId, p.username.normalize('NFC'), lowerKey(p.username), p.avatarId, p.dob, ageGroupForDob(p.dob), b.language, b.language, p.mode || null]);
    }
    return r.insertId;
  });

  await sendVerificationCode(b.email, await issueCode(accountId, 'verify_email'));
  res.status(201).json({ needsEmailVerification: true, email: b.email });
});

router.post('/verify-email', authLimiter, validate(z.object({ email: S.email, code: S.code })), async (req, res) => {
  const account = (await query('SELECT * FROM accounts WHERE email = ?', [req.body.email]))[0];
  if (!account) throw badRequest('CODE_INVALID', 'That code is invalid or has expired. Request a new one.');
  await consumeCode(account.id, 'verify_email', req.body.code);
  await query('UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ?', [account.id]);
  await grantSignupBonus(account.id);   // "Receive 100 Sparks": once per account, credited to the first profile's ledger
  await ensureReferralCode(account.id);    // every account has its own referral code
  account.email_verified_at = account.email_verified_at || toSql();
  res.json(await startSession(account));
});

router.post('/resend-code', codeLimiter, validate(z.object({ email: S.email })), async (req, res) => {
  const account = (await query('SELECT * FROM accounts WHERE email = ?', [req.body.email]))[0];
  if (account && !account.email_verified_at) await sendVerificationCode(account.email, await issueCode(account.id, 'verify_email'));
  res.json({ ok: true }); // same answer whether or not the email exists
});

// identifier = email or username in one field. "email" is the deprecated name of the same field (app builds before
// Dec 2026); identifier wins when both are sent. Only the shape is checked here: a malformed email or username is not
// a 400, it gets the same 401 as a wrong password (below), so the answer never tells what kind of value failed.
const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(254).optional(),
  email: z.string().trim().min(1).max(254).optional(),
  password: z.string().min(1).max(200),
}).refine((v) => v.identifier || v.email, { path: ['identifier'], message: 'Enter your email or username' });

const emailShape = z.email();

/**
 * The account an identifier logs in to, or null. Containing "@" → an email (usernames never contain "@").
 * Otherwise a username, and only the username of an independent account's own profile: a child's username never
 * logs in (child profiles have no login of their own), and a parent account has no username.
 */
async function accountForIdentifier(normalised) {
  if (normalised.includes('@')) {
    if (!emailShape.safeParse(normalised).success) return null;
    return (await query('SELECT * FROM accounts WHERE email = ?', [normalised]))[0] || null;
  }
  if (!USERNAME_RE.test(normalised)) return null;
  return (await query(
    `SELECT a.* FROM profiles p JOIN accounts a ON a.id = p.account_id
      WHERE p.username_lower = ? AND p.is_child = 0 AND a.account_type = 'adult' LIMIT 1`, [normalised]))[0] || null;
}

router.post('/login', authLimiter, validate(loginSchema), async (req, res) => {
  const normalised = loginThrottle.normaliseIdentifier(req.body.identifier || req.body.email);
  const key = loginThrottle.keyFor(normalised);
  const wait = await loginThrottle.lockedSeconds(key);
  if (wait) {
    res.set('Retry-After', String(wait));
    throw tooMany('RATE_LIMITED', 'Too many attempts. Please wait and try again.');
  }
  const account = await accountForIdentifier(normalised);
  // unknown, malformed, a child's username or a wrong password: the same bcrypt work and the same 401
  const ok = await bcrypt.compare(req.body.password, account ? account.password_hash : DUMMY_HASH);
  if (!account || !ok) {
    await loginThrottle.recordFailure(key);
    throw unauthorized('INVALID_CREDENTIALS', 'Username/email or password is incorrect');
  }
  if (!account.email_verified_at) throw forbidden('EMAIL_NOT_VERIFIED', 'Please verify your email first');
  // a successful login clears the counters of both ways into this account (its email and its own username)
  const own = (await query('SELECT username_lower FROM profiles WHERE account_id = ? AND is_child = 0 ORDER BY id LIMIT 1', [account.id]))[0];
  const keys = [loginThrottle.keyFor(account.email.toLowerCase())];
  if (own && account.account_type === 'adult') keys.push(loginThrottle.keyFor(own.username_lower));
  await loginThrottle.clearFailures([...new Set([key, ...keys])]);
  res.json(await startSession(account));
});

router.post('/refresh', authLimiter, validate(z.object({ refreshToken: z.string().min(20).max(200) })), async (req, res) => {
  const row = (await query('SELECT * FROM refresh_tokens WHERE token_hash = ?', [sha256(req.body.refreshToken)]))[0];
  if (!row || row.revoked_at || row.expires_at <= toSql()) throw unauthorized('REFRESH_INVALID', 'Please log in again');
  const account = (await query('SELECT * FROM accounts WHERE id = ?', [row.account_id]))[0];
  if (!account) throw unauthorized('REFRESH_INVALID', 'Please log in again');

  // rotate: the old token dies, the session (and its active profile) continues
  await query('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE id = ?', [row.id]);
  const profiles = await loadProfiles(account.id);
  // An independent account always plays as its own profile. A session that started before that profile existed
  // (created on another device, or a POST /me/profile retry that got 409 PROFILE_EXISTS) is moved into it here.
  const profileId = row.profile_id || (account.account_type === 'adult' && profiles[0] ? profiles[0].id : null);
  const { raw } = await createRefresh(account.id, { sessionId: row.session_id, profileId });
  res.json(buildAuthResponse(account, profiles, profileId, raw, row.session_id));
});

router.post('/logout', requireAuth, async (req, res) => {
  await query('UPDATE refresh_tokens SET revoked_at = UTC_TIMESTAMP() WHERE session_id = ? AND revoked_at IS NULL', [req.sessionId]);
  res.json({ ok: true });
});

router.post('/forgot-password', codeLimiter, validate(z.object({ email: S.email })), async (req, res) => {
  const account = (await query('SELECT * FROM accounts WHERE email = ?', [req.body.email]))[0];
  if (account && account.email_verified_at) await sendPasswordResetCode(account.email, await issueCode(account.id, 'reset_password'));
  res.json({ ok: true }); // never reveals whether the email is registered
});

router.post('/reset-password', authLimiter,
  validate(z.object({ email: S.email, code: S.code, newPassword: S.password })), async (req, res) => {
    const account = (await query('SELECT * FROM accounts WHERE email = ?', [req.body.email]))[0];
    if (!account) throw badRequest('CODE_INVALID', 'That code is invalid or has expired. Request a new one.');
    await consumeCode(account.id, 'reset_password', req.body.code);
    const hash = await bcrypt.hash(req.body.newPassword, config.bcryptRounds);
    await tx(async (c) => {
      await c.query('UPDATE accounts SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [hash, account.id]);
      await revokeAllRefreshTokens(account.id, c);   // logs out every device
    });
    res.json({ ok: true });
  });

module.exports = router;
