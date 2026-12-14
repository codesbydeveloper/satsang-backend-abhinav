// Daily Spin: today's top winners (client approved 3 Dec 2026: usernames only).
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, bearer } = h;
const spinWinners = require('../src/services/spinWinners');
const { toSql, TZ, startOfDayIn } = require('../src/utils/time');

beforeEach(h.resetDb);
after(() => h.pool.end());

let seq = 0;
async function profile(username) {
  const b = await h.adultLogin(`${username.replace(/\W/g, '')}@example.org`, username);
  return { id: b.profiles[0].id, accountId: b.account.id, username };
}
/** A spin row written directly, so the reward and the time are exact. */
async function spinRow(profileId, sparks, at) {
  seq += 1;
  await h.query('INSERT INTO daily_spins (profile_id, transaction_id, segment_index, label, sparks, spun_at) VALUES (?,?,?,?,?,?)',
    [profileId, `win-${seq}`, 0, `${sparks} Sparks`, sparks, toSql(at)]);
}
const ago = (ms) => new Date(Date.now() - ms);
async function admin(role = 'full_admin', email = 'boss@example.org') {
  return bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
}

test('only today\'s top-reward spins, newest first, each profile once, at most 5, usernames only', async () => {
  const ps = [];
  for (const u of ['asha_a', 'bina_b', 'chetan_c', 'dev_d', 'esha_e', 'farid_f', 'gopi_g']) ps.push(await profile(u));
  // spun_at is stored to the whole second: every spin gets its own second, counted back from ONE base time (a
  // millisecond Date.now() per insert could put two spins in the same second, ordered by id). The base is at least
  // 20 s into the New York day, so all of them are today whatever the time of day (later today is fine too).
  const base = Math.max(Math.floor(Date.now() / 1000) * 1000, startOfDayIn(TZ).getTime() + 20000);
  const at = (s) => new Date(base - s * 1000);
  // 100 is the top of the default wheel; a lower reward does not count
  await spinRow(ps[0].id, 50, at(0));
  // asha wins twice: listed once, at her newest win
  await spinRow(ps[0].id, 100, at(10));
  for (let i = 1; i < 7; i++) await spinRow(ps[i].id, 100, at(i + 1));
  await spinRow(ps[0].id, 100, at(1));

  const r = await api().get('/api/v1/spin/winners/today');
  assert.equal(r.status, 200);
  assert.match(r.headers['cache-control'], /max-age=60/);
  assert.deepEqual(Object.keys(r.body).sort(), ['topReward', 'winners']);
  assert.equal(r.body.topReward, 100);
  assert.deepEqual(r.body.winners, ['asha_a', 'bina_b', 'chetan_c', 'dev_d', 'esha_e']);
  for (const w of r.body.winners) assert.equal(typeof w, 'string', 'plain usernames, no objects with private fields');
  const raw = JSON.stringify(r.body);
  for (const bad of ['@example.org', 'Ravi', 'Kumar', 'avatar', 'dob', 'ageGroup', '"id"', 'profileId']) assert.ok(!raw.includes(bad), `no ${bad}`);
});

test('the top reward follows the current wheel', async () => {
  const a = await profile('asha_a');
  const b = await profile('bina_b');
  await spinRow(a.id, 100, ago(2000));
  await spinRow(b.id, 300, ago(1000));
  const r = await spinWinners.compute();
  assert.deepEqual(r, { topReward: 100, winners: ['asha_a'] });

  const auth = await admin();
  const put = await api().put('/api/v1/admin/home/spin-segments').set(auth)
    .send({ segments: [{ sparks: 10, weight: 5 }, { sparks: 300, weight: 1 }] });
  assert.equal(put.status, 200);
  assert.deepEqual((await api().get('/api/v1/spin/winners/today')).body, { topReward: 300, winners: ['bina_b'] });
});

test('deleted profiles, accounts awaiting deletion and blocked-word usernames are left out', async () => {
  const a = await profile('asha_a');
  const gone = await profile('gone_g');
  const leaving = await profile('leaving_l');
  const rude = await profile('kaboom_k');
  for (const p of [a, gone, leaving, rude]) await spinRow(p.id, 100, ago(1000));
  await h.query('DELETE FROM accounts WHERE id = ?', [gone.accountId]);   // profile and spins go with it
  await h.query("INSERT INTO account_deletion_requests (account_id, account_type, source) VALUES (?, 'adult', 'app')", [leaving.accountId]);
  await h.query("INSERT INTO blocked_words (word, kind) VALUES ('kaboom', 'blocked')");   // added after the username was taken
  try {
    const r = await api().get('/api/v1/spin/winners/today');
    assert.deepEqual(r.body.winners, ['asha_a']);
  } finally { await h.query("DELETE FROM blocked_words WHERE word = 'kaboom'"); }
});

test('game day is America/New_York: midnight boundary, also on a DST day', async () => {
  const a = await profile('asha_a');
  const b = await profile('bina_b');
  const c = await profile('chetan_c');
  // 3 Dec 2026, EST (UTC-5): the NY day starts at 05:00Z
  await spinRow(a.id, 100, new Date('2026-12-03T04:59:59Z'));   // 2 Dec in New York
  await spinRow(b.id, 100, new Date('2026-12-03T05:00:00Z'));   // 3 Dec in New York
  await spinRow(c.id, 100, new Date('2026-12-04T05:00:00Z'));   // 4 Dec in New York
  assert.deepEqual((await spinWinners.compute(new Date('2026-12-03T15:00:00Z'))).winners, ['bina_b']);
  assert.deepEqual((await spinWinners.compute(new Date('2026-12-03T04:00:00Z'))).winners, ['asha_a'], 'still 2 Dec in New York');
  assert.deepEqual((await spinWinners.compute(new Date('2026-12-04T05:00:00Z'))).winners, ['chetan_c']);

  // 8 Mar 2026 (DST starts, a 23-hour day): 05:00Z → 04:00Z next day
  await spinRow(a.id, 100, new Date('2026-03-08T05:00:00Z'));
  await spinRow(b.id, 100, new Date('2026-03-09T03:59:59Z'));
  await spinRow(c.id, 100, new Date('2026-03-09T04:00:00Z'));   // already 9 Mar in New York
  assert.deepEqual((await spinWinners.compute(new Date('2026-03-08T12:00:00Z'))).winners, ['bina_b', 'asha_a']);
});

test('toggle off → winners []; Full Admin only, audited; the default comes from SPIN_WINNERS_ENABLED', async () => {
  const a = await profile('asha_a');
  await spinRow(a.id, 100, ago(1000));
  assert.deepEqual((await api().get('/api/v1/spin/winners/today')).body.winners, ['asha_a']);

  const auth = await admin();
  const g = await api().get('/api/v1/admin/home/spin-winners').set(auth);
  assert.equal(g.status, 200);
  assert.equal(g.body.enabled, true);
  assert.equal(g.body.isDefault, true);
  assert.equal((await api().get('/api/v1/admin/home/spin-segments').set(auth)).body.winnersEnabled, true);

  const editor = await admin('content_editor', 'ed@example.org');
  assert.equal((await api().put('/api/v1/admin/home/spin-winners').set(editor).send({ enabled: false })).status, 403);
  assert.equal((await api().put('/api/v1/admin/home/spin-winners').set(auth).send({ enabled: 'no' })).status, 400);

  const off = await api().put('/api/v1/admin/home/spin-winners').set(auth).send({ enabled: false });
  assert.equal(off.status, 200);
  assert.equal(off.body.enabled, false);
  assert.equal(off.body.isDefault, false);
  // the cached answer is dropped at once
  assert.deepEqual((await api().get('/api/v1/spin/winners/today')).body, { topReward: 100, winners: [] });
  assert.equal((await api().get('/api/v1/admin/home/spin-segments').set(auth)).body.winnersEnabled, false);

  await api().put('/api/v1/admin/home/spin-winners').set(auth).send({ enabled: false });   // no change → no audit row
  await api().put('/api/v1/admin/home/spin-winners').set(auth).send({ enabled: true });
  const rows = await h.query("SELECT details FROM audit_log WHERE action = 'spin.winners_toggled' ORDER BY id");
  assert.deepEqual(rows.map((r) => (typeof r.details === 'string' ? JSON.parse(r.details) : r.details)), [{ from: true, to: false }, { from: false, to: true }]);
  assert.deepEqual((await api().get('/api/v1/spin/winners/today')).body.winners, ['asha_a']);

  // env default off, no admin value saved
  const config = require('../src/config');
  await h.query("DELETE FROM app_settings WHERE setting_key = 'spin_winners_enabled'");
  config.spinWinnersEnabled = false;
  try {
    assert.deepEqual((await spinWinners.compute()).winners, []);
  } finally { config.spinWinnersEnabled = true; }
});

test('the answer is cached for 60 s per game day', async () => {
  const a = await profile('asha_a');
  const b = await profile('bina_b');
  const t = new Date();
  await spinRow(a.id, 100, ago(5000));
  assert.deepEqual((await spinWinners.today(t)).winners, ['asha_a']);
  await spinRow(b.id, 100, ago(4000));
  assert.deepEqual((await spinWinners.today(new Date(t.getTime() + 30000))).winners, ['asha_a'], 'cached');
  assert.deepEqual((await spinWinners.today(new Date(t.getTime() + 61000))).winners, ['bina_b', 'asha_a'], 'refreshed');
});
