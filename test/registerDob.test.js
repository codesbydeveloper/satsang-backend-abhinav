// Independent accounts: date of birth first (neutral age gate), profile later with POST /me/profile.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const config = require('../src/config');
const { api, bearer } = h;

beforeEach(h.resetDb);
after(() => h.pool.end());

const register = (email, dob, extra = {}) => api().post('/api/v1/auth/register')
  .send({ ...h.NAMES, email, password: 'Secret123', accountType: 'adult', acceptPrivacyPolicy: true, dob, ...extra });

/** Register with dob only + verify; returns the AuthResponse (no profile yet). */
async function independentLogin(email = 'meera@example.org', years = 25) {
  const reg = await register(email, h.dobYearsAgo(years));
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const v = await api().post('/api/v1/auth/verify-email').send({ email, code: h.lastCode(email) });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return v.body;
}

test('independent register needs only the date of birth; the session starts without a profile', async () => {
  const body = await independentLogin();
  assert.deepEqual(body.profiles, []);
  assert.equal(body.activeProfileId, null);
  assert.equal(body.account.accountType, 'adult');
  assert.equal(JSON.stringify(body).includes('dob'), false, 'the DOB is never returned');
  const me = await api().get('/api/v1/me').set(bearer(body.accessToken));
  assert.equal(me.status, 200);
  assert.equal(JSON.stringify(me.body).includes('dob'), false);
});

test('under the consent age: PARENT_ACCOUNT_REQUIRED, nothing stored, no email, cut-off age not revealed', async () => {
  const kid = await register('kid@example.org', h.dobYearsAgo(config.parentalConsentAge, -1));   // reaches the consent age tomorrow
  assert.equal(kid.status, 400);
  assert.equal(kid.body.error.code, 'PARENT_ACCOUNT_REQUIRED');
  assert.equal(/\d/.test(kid.body.error.message), false, 'no age in the message');
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM accounts'))[0].n, 0);
  assert.equal(h.outbox.length, 0, 'no verification email');
});

test('the age gate comes before the email check (an existing email is not revealed to a child)', async () => {
  await independentLogin('taken@example.org');
  const kid = await register('taken@example.org', h.dobYearsAgo(9));
  assert.equal(kid.status, 400);
  assert.equal(kid.body.error.code, 'PARENT_ACCOUNT_REQUIRED');
});

test('test helper dobYearsAgo: exactly that age on the New York game day, on any date', () => {
  const { ageOn } = require('../src/utils/ageGroup');
  const { etDate } = require('../src/utils/time');
  assert.equal(ageOn(h.dobYearsAgo(13)), 13);
  assert.equal(ageOn(h.dobYearsAgo(30)), 30);
  assert.equal(h.dobYearsAgo(30, 0, etDate()), h.dobYearsAgo(30));
  for (const today of ['2026-12-08', '2026-01-01', '2026-12-31', '2028-02-29', '2027-03-01']) {
    for (const years of [8, 13, 30]) assert.equal(ageOn(h.dobYearsAgo(years, 0, today), today), years, `${years} on ${today}`);
    assert.equal(ageOn(h.dobYearsAgo(13, -1, today), today), 12, `13 tomorrow on ${today}`);   // birthday tomorrow
  }
  assert.equal(h.dobYearsAgo(13, 0, '2028-02-29'), '2015-02-28');
});

test('exactly the consent age may hold an independent account', async () => {
  const teen = await register('teen@example.org', h.dobYearsAgo(config.parentalConsentAge));
  assert.equal(teen.status, 201);
});

test('dob rules: required for independent, not accepted for parents, not both dob and profile', async () => {
  const none = await api().post('/api/v1/auth/register').send({ ...h.NAMES, email: 'x@example.org', password: 'Secret123', accountType: 'adult', acceptPrivacyPolicy: true });
  assert.equal(none.status, 400); assert.equal(none.body.error.code, 'VALIDATION_ERROR');
  assert.equal(none.body.error.details[0].field, 'dob');

  const parent = await api().post('/api/v1/auth/register').send({ ...h.NAMES, email: 'p@example.org', password: 'Secret123', accountType: 'parent', acceptPrivacyPolicy: true, confirmAdult: true, dob: h.dobYearsAgo(40) });
  assert.equal(parent.status, 400); assert.equal(parent.body.error.code, 'VALIDATION_ERROR');

  const both = await register('b@example.org', h.dobYearsAgo(30), { profile: { username: 'both_ways', avatarId: 1, dob: h.dobYearsAgo(30) } });
  assert.equal(both.status, 400);

  const future = await register('f@example.org', '2999-01-01');
  assert.equal(future.status, 400); assert.equal(future.body.error.code, 'VALIDATION_ERROR');
});

test('POST /me/profile creates the profile from the stored dob, activates it and clears the dob from the account', async () => {
  const s = await independentLogin('meera@example.org', 25);
  const r = await api().post('/api/v1/me/profile').set(bearer(s.accessToken)).send({ username: 'Meera_P', avatarId: 7, mode: 'sanatan' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.accessToken);
  assert.equal(r.body.activeProfileId, r.body.profile.id);
  assert.equal(r.body.profile.username, 'Meera_P');
  assert.equal(r.body.profile.avatarId, 7);
  assert.equal(r.body.profile.mode, 'sanatan');
  assert.equal(r.body.profile.isChild, false);
  assert.equal(r.body.profile.ageGroup, 'Kishors/Kishoris', '25 is Kishor/Kishori since 12 Dec 2026');
  assert.equal(r.body.profile.dob, h.dobYearsAgo(25), 'own view includes the dob, taken from registration');

  assert.equal((await h.query('SELECT dob FROM accounts WHERE email = ?', ['meera@example.org']))[0].dob, null, 'dob lives on the profile only');

  // The new token plays as the profile; refreshing keeps it active.
  const me = await api().get('/api/v1/me').set(bearer(r.body.accessToken));
  assert.equal(me.body.activeProfileId, r.body.profile.id);
  const refreshed = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refreshToken });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.activeProfileId, r.body.profile.id);

  // A later login also starts in the profile.
  const login = await api().post('/api/v1/auth/login').send({ email: 'meera@example.org', password: 'Secret123' });
  assert.equal(login.body.activeProfileId, r.body.profile.id);
});

test('POST /me/profile: only once, only independent accounts, username rules apply', async () => {
  const s = await independentLogin();
  const auth = bearer(s.accessToken);
  const badName = await api().post('/api/v1/me/profile').set(auth).send({ username: 'no spaces!', avatarId: 1 });
  assert.equal(badName.status, 400);
  const ok = await api().post('/api/v1/me/profile').set(auth).send({ username: 'first_one', avatarId: 1 });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.profile.mode, null);
  const again = await api().post('/api/v1/me/profile').set(bearer(ok.body.accessToken)).send({ username: 'second_one', avatarId: 2 });
  assert.equal(again.status, 409); assert.equal(again.body.error.code, 'PROFILE_EXISTS');

  const taken = await independentLogin('other@example.org');
  const dup = await api().post('/api/v1/me/profile').set(bearer(taken.accessToken)).send({ username: 'FIRST_ONE', avatarId: 1 });
  assert.equal(dup.status, 400); assert.equal(dup.body.error.code, 'USERNAME_TAKEN');

  const parent = await h.parentLogin();
  const p = await api().post('/api/v1/me/profile').set(parent.auth).send({ username: 'parent_me', avatarId: 1 });
  assert.equal(p.status, 403); assert.equal(p.body.error.code, 'INDEPENDENT_ONLY');

  const legacy = await h.adultLogin('legacy@example.org', 'legacy_one');   // registered with the one-step profile
  const l = await api().post('/api/v1/me/profile').set(bearer(legacy.accessToken)).send({ username: 'legacy_two', avatarId: 1 });
  assert.equal(l.status, 409);

  const anon = await api().post('/api/v1/me/profile').send({ username: 'nobody', avatarId: 1 });
  assert.equal(anon.status, 401);
});

test('a session started before the profile existed is moved into it on refresh (PROFILE_EXISTS recovery)', async () => {
  // Two devices log in before the profile exists; device B creates it; device A then gets 409 and refreshes.
  const a = await independentLogin('two@example.org');
  const b = await api().post('/api/v1/auth/login').send({ email: 'two@example.org', password: 'Secret123' });
  const created = await api().post('/api/v1/me/profile').set(bearer(b.body.accessToken)).send({ username: 'two_devices', avatarId: 4, mode: 'satsang' });
  assert.equal(created.status, 201);

  const again = await api().post('/api/v1/me/profile').set(bearer(a.accessToken)).send({ username: 'two_devices_a', avatarId: 5 });
  assert.equal(again.status, 409); assert.equal(again.body.error.code, 'PROFILE_EXISTS');

  const refreshed = await api().post('/api/v1/auth/refresh').send({ refreshToken: a.refreshToken });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.activeProfileId, created.body.profile.id);
  const me = await api().get('/api/v1/me').set(bearer(refreshed.body.accessToken));
  assert.equal(me.body.activeProfileId, created.body.profile.id, 'the access token and the session agree');
  assert.equal(me.body.profiles[0].ageGroup, 'Kishors/Kishoris', 'GET /me carries the age group (25: Kishor/Kishori)');
  assert.equal(me.body.profiles[0].mode, 'satsang');
});

test('parents stay in parent mode when they refresh', async () => {
  const parent = await h.parentLogin();
  const r = await api().post('/api/v1/auth/refresh').send({ refreshToken: parent.refreshToken });
  assert.equal(r.status, 200);
  assert.equal(r.body.activeProfileId, null);
});

test('/api-docs.json documents the dob field and POST /me/profile', async () => {
  const r = await api().get('/api-docs.json');
  assert.equal(r.status, 200);
  assert.ok(r.body.paths['/auth/register'].post.requestBody.content['application/json'].schema.properties.dob);
  assert.ok(r.body.paths['/me/profile'].post);
});
