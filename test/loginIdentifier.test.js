const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const h = require('./helpers');
const { api, bearer } = h;

beforeEach(h.resetDb);
after(() => h.pool.end());

const login = (body) => api().post('/api/v1/auth/login').send(body);
const INVALID = { error: { code: 'INVALID_CREDENTIALS', message: 'Username/email or password is incorrect' } };

/** A parent with one child "little_ram" (password Secret123, PIN 1234). */
async function parentWithChild() {
  const p = await h.parentLogin('parent@example.org');
  const c = await api().post('/api/v1/profiles').set(p.auth)
    .send({ pin: '1234', username: 'little_ram', avatarId: 2, dob: h.dobYearsAgo(8, 30), parentalConsent: true });
  assert.equal(c.status, 201);
  return p;
}

test('login by email (identifier and the deprecated email field) and by username in any case', async () => {
  await h.adultLogin('ravi@example.org', 'Ravi_K');
  for (const body of [
    { identifier: 'ravi@example.org', password: 'Secret123' },
    { identifier: '  RAVI@Example.org ', password: 'Secret123' },
    { email: 'ravi@example.org', password: 'Secret123' },      // older app builds
    { identifier: 'ravi_k', password: 'Secret123' },
    { identifier: 'RAVI_K', password: 'Secret123' },
    { identifier: ' Ravi_K ', password: 'Secret123' },
    { email: 'ravi_k', password: 'Secret123' },                // the old field takes a username too
  ]) {
    const r = await login(body);
    assert.equal(r.status, 200, JSON.stringify(body) + ' → ' + JSON.stringify(r.body));
    assert.equal(r.body.account.email, 'ravi@example.org');
    assert.equal(r.body.activeProfileId, r.body.profiles[0].id);   // an adult plays as their own profile
    assert.equal((await api().get('/api/v1/me').set(bearer(r.body.accessToken))).status, 200);
  }
  // identifier wins when both are sent
  assert.equal((await login({ identifier: 'ravi_k', email: 'nobody@example.org', password: 'Secret123' })).status, 200);
  assert.deepEqual((await login({ identifier: 'nobody_x', email: 'ravi@example.org', password: 'Secret123' })).body, INVALID);
});

test('login by a Gujarati username', async () => {
  await h.adultLogin('guj@example.org', 'રવિ_૧૨');
  const r = await login({ identifier: 'રવિ_૧૨', password: 'Secret123' });
  assert.equal(r.status, 200);
  assert.equal(r.body.account.email, 'guj@example.org');
  // decomposed input (NFD) is normalised to NFC before the lookup
  assert.equal((await login({ identifier: 'રવિ_૧૨'.normalize('NFD'), password: 'Secret123' })).status, 200);
});

test("a child's username never logs in: the same 401 as an unknown username, even with the parent's password", async () => {
  await parentWithChild();
  assert.deepEqual((await login({ identifier: 'little_ram', password: 'Secret123' })).body, INVALID);
  assert.deepEqual((await login({ identifier: 'LITTLE_RAM', password: 'Secret123' })).body, INVALID);
  // the parent logs in with the email and starts in parent mode
  const p = await login({ identifier: 'parent@example.org', password: 'Secret123' });
  assert.equal(p.status, 200); assert.equal(p.body.activeProfileId, null);
});

test('an independent account without a profile yet logs in by email; it has no username', async () => {
  const reg = await api().post('/api/v1/auth/register').send({
    ...h.NAMES, email: 'new@example.org', password: 'Secret123', accountType: 'adult', acceptPrivacyPolicy: true, dob: h.dobYearsAgo(25) });
  assert.equal(reg.status, 201);
  await api().post('/api/v1/auth/verify-email').send({ email: 'new@example.org', code: h.lastCode('new@example.org') });
  const r = await login({ identifier: 'new@example.org', password: 'Secret123' });
  assert.equal(r.status, 200); assert.equal(r.body.profiles.length, 0); assert.equal(r.body.activeProfileId, null);
  // after profile setup the username works too
  await api().post('/api/v1/me/profile').set(bearer(r.body.accessToken)).send({ username: 'newbie_1', avatarId: 4 });
  assert.equal((await login({ identifier: 'newbie_1', password: 'Secret123' })).status, 200);
});

test('every failure is the same 401 after the same password check; unverified only after the right password', async () => {
  await h.adultLogin('ravi@example.org', 'ravi_k');
  await parentWithChild();
  const calls = [];
  const orig = bcrypt.compare;
  bcrypt.compare = (...a) => { calls.push(a[1]); return orig(...a); };
  try {
    const failures = [
      { identifier: 'ravi@example.org', password: 'Wrong1234' },     // wrong password, by email
      { identifier: 'ravi_k', password: 'Wrong1234' },               // wrong password, by username
      { identifier: 'nobody@example.org', password: 'Secret123' },   // unknown email
      { identifier: 'nobody_here', password: 'Secret123' },          // unknown username
      { identifier: 'a@@b', password: 'Secret123' },                 // malformed email
      { identifier: 'not a name!', password: 'Secret123' },          // malformed username
      { identifier: 'ab', password: 'Secret123' },                   // too short for a username
      { identifier: 'little_ram', password: 'Secret123' },           // a child's username + the parent's password
      { email: 'not-an-email', password: 'Secret123' },              // old field, malformed
    ];
    for (const body of failures) {
      calls.length = 0;
      const r = await login(body);
      assert.equal(r.status, 401, JSON.stringify(body));
      assert.deepEqual(r.body, INVALID, JSON.stringify(body));
      assert.equal(calls.length, 1, 'one bcrypt compare for ' + JSON.stringify(body));   // same work → same timing
    }
  } finally { bcrypt.compare = orig; }

  // only a missing / empty field is a 400
  assert.equal((await login({ password: 'Secret123' })).body.error.code, 'VALIDATION_ERROR');
  assert.equal((await login({ identifier: '   ', password: 'Secret123' })).body.error.code, 'VALIDATION_ERROR');
  assert.equal((await login({ identifier: 'ravi_k' })).body.error.code, 'VALIDATION_ERROR');

  // unverified: 403 only after the correct password; a wrong one is the usual 401
  await api().post('/api/v1/auth/register').send({ ...h.NAMES, email: 'u@example.org', password: 'Secret123', accountType: 'adult', acceptPrivacyPolicy: true,
    profile: { username: 'unverified_u', avatarId: 1, dob: h.dobYearsAgo(25) } });
  assert.equal((await login({ identifier: 'unverified_u', password: 'Secret123' })).body.error.code, 'EMAIL_NOT_VERIFIED');
  assert.deepEqual((await login({ identifier: 'unverified_u', password: 'Wrong1234' })).body, INVALID);
});

test('throttle: 10 failures in 15 minutes block that identifier for 15 minutes, known or unknown alike', async () => {
  await h.adultLogin('ravi@example.org', 'ravi_k');
  for (const identifier of ['ravi_k', 'nobody_here']) {
    for (let i = 0; i < 10; i++) assert.equal((await login({ identifier, password: 'Wrong1234' })).status, 401);
    const blocked = await login({ identifier, password: 'Secret123' });   // even the right password waits
    assert.equal(blocked.status, 429);
    assert.deepEqual(blocked.body, { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait and try again.' } });
    const wait = Number(blocked.headers['retry-after']);
    assert.ok(wait > 14 * 60 && wait <= 15 * 60, 'Retry-After ' + wait);
  }
  // the key is the normalised identifier: another case of the same username is blocked too
  assert.equal((await login({ identifier: 'RAVI_K', password: 'Secret123' })).status, 429);
  // the account's email has its own counter, and its success clears the username's block
  assert.equal((await login({ identifier: 'ravi@example.org', password: 'Secret123' })).status, 200);
  assert.equal((await login({ identifier: 'ravi_k', password: 'Secret123' })).status, 200);

  // no email or username is stored, only HMAC keys
  const rows = await h.query('SELECT * FROM login_failures');
  assert.equal(rows.length, 1);   // nobody_here's block; ravi's rows were cleared
  assert.match(rows[0].key_hash, /^[0-9a-f]{64}$/);

  // the block ends after 15 minutes
  await h.query('UPDATE login_failures SET locked_until = UTC_TIMESTAMP() - INTERVAL 1 SECOND');
  assert.equal((await login({ identifier: 'nobody_here', password: 'Wrong1234' })).status, 401);
});

test('throttle: failures older than the 15-minute window and a successful login reset the count', async () => {
  await h.adultLogin('ravi@example.org', 'ravi_k');
  for (let i = 0; i < 9; i++) await login({ identifier: 'ravi_k', password: 'Wrong1234' });
  await h.query('UPDATE login_failures SET window_started_at = UTC_TIMESTAMP() - INTERVAL 16 MINUTE');
  for (let i = 0; i < 9; i++) assert.equal((await login({ identifier: 'ravi_k', password: 'Wrong1234' })).status, 401);
  assert.equal((await h.query('SELECT failures FROM login_failures'))[0].failures, 9);   // a new window started

  assert.equal((await login({ identifier: 'ravi_k', password: 'Secret123' })).status, 200);
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM login_failures'))[0].n, 0);     // success clears it
  for (let i = 0; i < 9; i++) assert.equal((await login({ identifier: 'ravi_k', password: 'Wrong1234' })).status, 401);
  assert.equal((await login({ identifier: 'ravi_k', password: 'Secret123' })).status, 200);
});

test('forgot-password, resend-code and verify-email stay email-only', async () => {
  await h.adultLogin('ravi@example.org', 'ravi_k');
  for (const path of ['forgot-password', 'resend-code']) {
    const r = await api().post('/api/v1/auth/' + path).send({ email: 'ravi_k' });
    assert.equal(r.status, 400, path); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
  }
  assert.equal((await api().post('/api/v1/auth/verify-email').send({ email: 'ravi_k', code: '123456' })).status, 400);
});
