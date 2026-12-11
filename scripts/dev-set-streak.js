// TEST HELPER (refused in production): sets a profile's streak, so a milestone can be tested without waiting.
//   npm run dev:set-streak -- <profileId> <streak> [yesterday | today | YYYY-MM-DD]
//   npm run dev:set-streak -- 12 29              streak 29, last active yesterday: the next check-in is day 30
// Days are America/New_York game days.
if (process.env.NODE_ENV === 'production') {
  console.error('Refused: the streak test helper is disabled in production');
  process.exit(1);
}
const { pool } = require('../src/db');
const { setTestStreak } = require('../src/utils/devStreak');

const [profileId, streak, day] = process.argv.slice(2);
setTestStreak(Number(profileId), Number(streak), day)
  .then((r) => console.log(`Profile ${r.profileId}: streak ${r.currentStreak}, last active ${r.lastActiveDay}.`))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => pool.end());
