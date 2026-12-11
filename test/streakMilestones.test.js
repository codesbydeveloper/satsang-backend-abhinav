// Streak milestone bonuses (client request, Dec 2026): paid once per profile ever, when counting reaches the day.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const h = require('./helpers');
const { api, bearer } = h;
const config = require('../src/config');
const streak = require('../src/services/streak');
const milestones = require('../src/services/streakMilestones');
const sparks = require('../src/services/sparks');
const { setTestStreak } = require('../src/utils/devStreak');

beforeEach(h.resetDb);
after(() => h.pool.end());

async function adult(email = 'ravi@example.org', username = 'ravi_k') {
  const b = await h.adultLogin(email, username);
  const profileId = b.profiles[0].id;
  return { auth: bearer(b.accessToken), profileId, url: `/api/v1/profiles/${profileId}/streak` };
}
const admin = async (role = 'full_admin', email = 'boss@example.org') => bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
const balance = async (id) => (await sparks.getBalance(id)).balance;
const paid = (id) => h.query("SELECT amount, status, reference FROM sparks_transactions WHERE profile_id = ? AND type = 'streak_milestone' ORDER BY id", [id]);
const P30 = { amount: 25, status: 'verified', reference: 'streak:milestone:30' };

test('day 30 by check-in: 25 Sparks at once, milestoneAwarded only in that response, next milestone and daysLeft', async () => {
  const a = await adult();
  await setTestStreak(a.profileId, 28);
  const before = await balance(a.profileId);
  const d29 = (await api().post(`${a.url}/check-in`).set(a.auth)).body;
  assert.deepEqual([d29.currentStreak, d29.milestoneAwarded, d29.nextMilestone, d29.milestonesReached],
    [29, null, { day: 30, sparks: 25, daysLeft: 1 }, []]);

  await setTestStreak(a.profileId, 29);
  const r = await api().post(`${a.url}/check-in`).set(a.auth);
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.currentStreak, r.body.milestoneAwarded, r.body.nextMilestone], [30, { day: 30, sparks: 25 }, { day: 100, sparks: 50, daysLeft: 70 }]);
  assert.equal(r.body.milestonesReached.length, 1);
  assert.deepEqual([r.body.milestonesReached[0].day, r.body.milestonesReached[0].sparks], [30, 25]);
  assert.match(r.body.milestonesReached[0].awardedAt, /^\d{4}-\d\d-\d\dT.*Z$/);
  assert.deepEqual(r.body.milestoneCelebrationPending, r.body.milestonesReached[0], 'pending until seen: this response may get lost');
  assert.equal(await balance(a.profileId), before + 25);
  assert.deepEqual((await paid(a.profileId)).map((x) => ({ ...x })), [P30]);

  const again = (await api().post(`${a.url}/check-in`).set(a.auth)).body;
  assert.deepEqual([again.counted, again.milestoneAwarded], [false, null]);
  const g = (await api().get(a.url).set(a.auth)).body;
  assert.deepEqual([g.nextMilestone.day, g.milestonesReached.length, again.milestoneCelebrationPending.day, g.milestoneCelebrationPending.day], [100, 1, 30, 30]);
  const seen = await api().post(`${a.url}/milestones/30/seen`).set(a.auth);
  assert.deepEqual([seen.status, seen.body.milestoneCelebrationPending], [200, null]);
  assert.equal((await api().get(a.url).set(a.auth)).body.milestoneCelebrationPending, null);
  assert.equal(await balance(a.profileId), before + 25);
});

test('next milestone: from a new profile, and null when none is left', async () => {
  const a = await adult();
  assert.deepEqual((await streak.getStreak(a.profileId)).nextMilestone, { day: 30, sparks: 25, daysLeft: 30 });
  await setTestStreak(a.profileId, 3);
  assert.deepEqual((await streak.getStreak(a.profileId)).nextMilestone, { day: 30, sparks: 25, daysLeft: 27 });
  await setTestStreak(a.profileId, 364);
  const r = await streak.checkIn(a.profileId);
  assert.deepEqual([r.milestoneAwarded, r.nextMilestone], [{ day: 365, sparks: 150 }, null]);
});

test('a break and a rebuild never pay the same day again; another profile is paid its own', async () => {
  const a = await adult();
  await setTestStreak(a.profileId, 29);
  assert.equal((await streak.checkIn(a.profileId)).milestoneAwarded.day, 30);
  await milestones.markSeen(a.profileId, 30);
  await setTestStreak(a.profileId, 30, '2026-01-05');   // long broken
  const b = await streak.checkIn(a.profileId);
  assert.deepEqual([b.currentStreak, b.milestonesReached.length, b.nextMilestone.day, b.nextMilestone.daysLeft], [1, 1, 100, 99], '30 was already paid');
  await setTestStreak(a.profileId, 29);
  const r = await streak.checkIn(a.profileId);
  assert.deepEqual([r.currentStreak, r.milestoneAwarded, r.milestoneCelebrationPending], [30, null, null]);
  assert.equal((await paid(a.profileId)).length, 1);

  const other = await adult('b@example.org', 'bina_b');
  await setTestStreak(other.profileId, 29);
  assert.equal((await streak.checkIn(other.profileId)).milestoneAwarded.day, 30);
});

test('concurrent check-ins and claims pay once', async () => {
  const a = await adult();
  await setTestStreak(a.profileId, 29);
  const rs = await Promise.all([
    ...Array.from({ length: 9 }, () => streak.checkIn(a.profileId)),   // what the heartbeats call too
    streak.claim(a.profileId, 'race-claim'),
  ]);
  assert.equal(rs.filter((r) => r.milestoneAwarded).length, 1);
  assert.equal((await paid(a.profileId)).length, 1);
  assert.equal((await streak.getStreak(a.profileId)).currentStreak, 30);
});

test('a claim that counts day 30 pays the milestone too and does not reset the streak', async () => {
  const a = await adult();
  await setTestStreak(a.profileId, 29);
  const before = await balance(a.profileId);
  const r = await api().post(`${a.url}/claim`).set(a.auth).send({ transactionId: 'claim-30' });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.claimed, r.body.currentStreak, r.body.unclaimed, r.body.milestoneAwarded, r.body.nextMilestone.day, r.body.milestonesReached.length, r.body.milestoneCelebrationPending.day],
    [50, 30, 0, { day: 30, sparks: 25 }, 100, 1, 30]);
  assert.equal(r.body.balance.balance, before + 75);
  const dup = await api().post(`${a.url}/claim`).set(a.auth).send({ transactionId: 'claim-30' });
  assert.deepEqual([dup.status, dup.body.duplicate, dup.body.milestoneAwarded, dup.body.currentStreak, dup.body.milestoneCelebrationPending.day], [200, true, null, 30, 30],
    'a retry after a lost response still has the celebration');
  assert.equal((await api().post(`${a.url}/milestones/30/seen`).set(a.auth)).body.milestoneCelebrationPending, null);
  assert.equal(await balance(a.profileId), before + 75);
});

test('paid by either heartbeat: the celebration is pending until the app says seen', async () => {
  const beats = {
    'ravi@example.org': (a) => api().post('/api/v1/me/activity/heartbeat').set(a.auth).send({ beats: [{ at: new Date().toISOString(), seconds: 60 }] }),
    'b@example.org': (a) => api().post('/api/v1/profiles/activity').set(a.auth).send({ seconds: 60 }),
  };
  let name = 0;
  for (const [email, beat] of Object.entries(beats)) {
    const a = await adult(email, `player_${++name}`);
    assert.equal((await api().post(`${a.url}/milestones/30/seen`).set(a.auth)).body.error.code, 'MILESTONE_NOT_REACHED');
    await setTestStreak(a.profileId, 29);
    assert.equal((await beat(a)).status, 200);
    assert.equal((await paid(a.profileId)).length, 1);
    for (const r of [await api().get(a.url).set(a.auth), await api().post(`${a.url}/check-in`).set(a.auth)]) {
      const p = r.body.milestoneCelebrationPending;
      assert.deepEqual([p.day, p.sparks, r.body.milestoneAwarded ?? null], [30, 25, null]);
    }
    for (let i = 0; i < 2; i++) {   // repeating it is harmless
      const seen = await api().post(`${a.url}/milestones/30/seen`).set(a.auth);
      assert.deepEqual([seen.status, seen.body.milestoneCelebrationPending, seen.body.milestonesReached.length], [200, null, 1]);
    }
    assert.equal((await api().get(a.url).set(a.auth)).body.milestoneCelebrationPending, null);
    assert.equal((await api().post(`${a.url}/milestones/abc/seen`).set(a.auth)).status, 400);
  }
  const c = await adult('c@example.org', 'chetan_c');
  const first = (await h.query("SELECT id FROM profiles WHERE username = 'player_1'"))[0].id;
  assert.equal((await api().post(`/api/v1/profiles/${first}/streak/milestones/30/seen`).set(c.auth)).status, 404, "another account's profile");
});

test('milestones: every active one sorted by day, reached with awardedAt, in streak, check-in and claim', async () => {
  const a = await adult();
  const open = (day, s) => ({ day, sparks: s, reached: false, awardedAt: null });
  assert.deepEqual((await api().get(a.url).set(a.auth)).body.milestones, [open(30, 25), open(100, 50), open(365, 150)]);

  await setTestStreak(a.profileId, 29);
  const ci = (await api().post(`${a.url}/check-in`).set(a.auth)).body;
  assert.match(ci.milestones[0].awardedAt, /^\d{4}-\d\d-\d\dT.*Z$/);
  const done = { day: 30, sparks: 25, reached: true, awardedAt: ci.milestonesReached[0].awardedAt };
  assert.deepEqual(ci.milestones, [done, open(100, 50), open(365, 150)]);
  const cl = await api().post(`${a.url}/claim`).set(a.auth).send({ transactionId: 'claim-list' });
  assert.deepEqual([cl.status, cl.body.milestones], [201, ci.milestones]);

  // admin changes: the paid amount stays, inactive ones disappear, a day already passed is listed but not reached
  await milestones.setMilestones([{ day: 365, sparks: 150, active: true }, { day: 30, sparks: 99, active: true }, { day: 100, sparks: 50, active: false }, { day: 10, sparks: 5, active: true }], null);
  const g = (await api().get(a.url).set(a.auth)).body;
  assert.deepEqual(g.milestones, [open(10, 5), done, open(365, 150)]);
  assert.equal(g.nextMilestone.day, 365, 'not the passed day 10');
  await milestones.setMilestones([{ day: 30, sparks: 25, active: false }], null);
  const off = (await api().get(a.url).set(a.auth)).body;
  assert.deepEqual([off.milestones, off.milestonesReached.length], [[], 1]);

  await milestones.setMilestones([{ day: 30, sparks: 25, active: true }], null);
  await setTestStreak(a.profileId, 30, '2026-01-05');   // broken: still reached
  const b = await streak.getStreak(a.profileId);
  assert.deepEqual([b.currentStreak, b.milestones[0].reached], [0, true]);
});

test('several pending celebrations: lowest day first, each until its own seen; a 0-Spark milestone too', async () => {
  await milestones.setMilestones([{ day: 5, sparks: 0, active: true }, { day: 30, sparks: 25, active: true }], null);
  const a = await adult();
  await setTestStreak(a.profileId, 4);
  assert.deepEqual((await streak.checkIn(a.profileId)).milestoneAwarded, { day: 5, sparks: 0 });
  await setTestStreak(a.profileId, 29);
  const r = await streak.checkIn(a.profileId);
  assert.deepEqual([r.milestoneAwarded.day, r.milestoneCelebrationPending.day], [30, 5]);
  await milestones.markSeen(a.profileId, 5);
  assert.equal((await streak.getStreak(a.profileId)).milestoneCelebrationPending.day, 30);
  await milestones.markSeen(a.profileId, 30);
  assert.equal((await streak.getStreak(a.profileId)).milestoneCelebrationPending, null);
});

test('admin: list, replace, validation, Full Admin only, audited', async () => {
  const url = '/api/v1/admin/home/streak-milestones';
  const full = await admin();
  const plain = (b) => b.milestones.map(({ day, sparks: s, active }) => ({ day, sparks: s, active }));
  const seeded = [{ day: 30, sparks: 25, active: true }, { day: 100, sparks: 50, active: true }, { day: 365, sparks: 150, active: true }];
  assert.deepEqual(plain((await api().get(url).set(full)).body), seeded);

  const put = (milestones, auth = full) => api().put(url).set(auth).send({ milestones });
  const ok = { day: 30, sparks: 25 };
  for (const bad of [[ok, ok], [{ day: 1, sparks: 5 }], [{ day: 3651, sparks: 5 }], [{ day: 2.5, sparks: 5 }], [{ day: 30, sparks: -1 }],
    [{ day: 30, sparks: 10001 }], [{ day: 30 }], [{ ...ok, active: 'yes' }], 'x', undefined]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(plain((await api().get(url).set(full)).body), seeded, 'a refused save changes nothing');
  const editor = await admin('content_editor', 'ed@example.org');
  assert.equal((await api().get(url).set(editor)).status, 403);
  assert.equal((await put([ok], editor)).status, 403);

  const to = [{ day: 7, sparks: 10, active: true }, { day: 30, sparks: 25, active: true }, { day: 100, sparks: 60, active: false }];
  const r = await put([to[2], { day: 7, sparks: 10 }, to[1]]);
  assert.equal(r.status, 200);
  assert.deepEqual(plain(r.body), to);
  assert.equal(r.body.milestones[1].updatedBy, null, 'an unchanged row is not touched');
  assert.ok(r.body.milestones[0].updatedBy && r.body.milestones[0].updatedAt);
  await put(to);   // no change → no audit row
  const log = await h.query("SELECT details FROM audit_log WHERE action = 'streak.milestones_changed'");
  assert.equal(log.length, 1);
  assert.deepEqual(typeof log[0].details === 'string' ? JSON.parse(log[0].details) : log[0].details, { from: seeded, to });
  assert.deepEqual((await put([])).body.milestones, [], 'no milestones at all');
});

test('no retroactive pay when a milestone moves below the streak; inactive pays nothing; 0 Sparks has no ledger row', async () => {
  const url = '/api/v1/admin/home/streak-milestones';
  const full = await admin();
  const put = (milestones) => api().put(url).set(full).send({ milestones });
  const a = await adult();
  await setTestStreak(a.profileId, 25);
  await put([{ day: 20, sparks: 25 }, { day: 27, sparks: 5, active: false }, { day: 28, sparks: 0 }]);
  const d26 = await streak.checkIn(a.profileId);
  assert.deepEqual([d26.currentStreak, d26.milestoneAwarded, d26.milestonesReached, d26.nextMilestone], [26, null, [], { day: 28, sparks: 0, daysLeft: 2 }]);
  await setTestStreak(a.profileId, 26);
  assert.equal((await streak.checkIn(a.profileId)).milestoneAwarded, null, 'inactive');
  await setTestStreak(a.profileId, 27);
  assert.deepEqual((await streak.checkIn(a.profileId)).milestoneAwarded, { day: 28, sparks: 0 });
  assert.equal((await paid(a.profileId)).length, 0);
  // reached by counting after a rebuild: never paid before, so it pays now
  await setTestStreak(a.profileId, 19);
  assert.deepEqual((await streak.checkIn(a.profileId)).milestoneAwarded, { day: 20, sparks: 25 });
});

test('deleting a child profile removes its milestone records (ON DELETE CASCADE)', async () => {
  const parent = await h.parentLogin();
  const c = await api().post('/api/v1/profiles').set(parent.auth).send({ username: 'kid_one', avatarId: 2, dob: h.dobYearsAgo(9), parentalConsent: true, pin: '1234' });
  const id = c.body.profile.id;
  await setTestStreak(id, 29);
  await streak.checkIn(id);
  assert.equal((await api().delete(`/api/v1/profiles/${id}`).set(parent.auth).send({ pin: '1234', confirm: true })).status, 200);
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM profile_streak_milestones'))[0].n, 0);
});

test('the dev streak helper is refused in production, validates its input, and is not an API endpoint', async () => {
  const a = await adult();
  const env = config.env;
  try {
    config.env = 'production';
    await assert.rejects(setTestStreak(a.profileId, 29), /disabled in production/);
  } finally { config.env = env; }
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM profile_streaks'))[0].n, 0);

  const script = path.join(__dirname, '..', 'scripts', 'dev-set-streak.js');
  const run = (nodeEnv, ...args) => spawnSync(process.execPath, [script, ...args.map(String)], { env: { ...process.env, NODE_ENV: nodeEnv }, encoding: 'utf8' });
  const refused = run('production', a.profileId, 29);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /disabled in production/);
  const ok = run('test', a.profileId, 29);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal((await streak.checkIn(a.profileId)).milestoneAwarded.day, 30);

  for (const args of [[0, 5], [a.profileId, 0], [a.profileId, 2.5], [a.profileId, 5, '2026-02-31'], [a.profileId, 5, '2999-01-01'], [999999, 5]]) {
    await assert.rejects(setTestStreak(...args), Error, JSON.stringify(args));
  }
  const paths = Object.keys((await api().get('/api-docs.json')).body.paths);
  assert.ok(paths.includes('/profiles/{id}/streak/milestones/{day}/seen') && paths.includes('/admin/home/streak-milestones'));
  assert.ok(!paths.some((p) => /set-streak|\/dev\//.test(p)));
});
