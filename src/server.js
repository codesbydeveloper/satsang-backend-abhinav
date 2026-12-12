const config = require('./config');
const { createApp } = require('./app');
const { pool } = require('./db');
const { refreshAllAgeGroups } = require('./utils/profiles');
const { schedulePurge } = require('./utils/retainedEmails');

const app = createApp();
const server = app.listen(config.port, async () => {
  const base = `http://localhost:${config.port}`;
  console.log('----------------------------------------------');
  console.log(`✅ Satsang Spark API server is running (${config.env})`);
  console.log(`   API:      ${base}`);
  console.log(`   Docs:     ${base}/api-docs`);
  try {
    await pool.query('SELECT 1');
    console.log(`   Database: connected (${config.db.database})`);
  } catch (e) {
    console.error(`   Database: NOT connected — ${e.message}`);
  }
  console.log('----------------------------------------------');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`❌ Port ${config.port} is already in use. Stop the other process or change PORT in .env.`);
  else console.error('❌ Server failed to start:', err);
  process.exit(1);
});

// Keep stored age groups current as birthdays pass (also refreshed lazily on login/profile loads): now, so a deploy that
// changes the age groups (12 Dec 2026) is applied at once, and every 6 hours.
refreshAllAgeGroups().then((n) => n && console.log(`   Age groups: ${n} profile(s) moved`)).catch((e) => console.error('age-group refresh failed', e));
setInterval(() => refreshAllAgeGroups().catch((e) => console.error('age-group refresh failed', e)), 6 * 60 * 60 * 1000).unref();

// Erase deleted accounts' retained emails once their RETAINED_EMAIL_DAYS are over: now and every 24 hours.
schedulePurge();

// Drop app-login failure counters whose window and block are over (hourly; housekeeping only).
const { purgeOld: purgeLoginFailures } = require('./utils/loginThrottle');
setInterval(() => purgeLoginFailures().catch((e) => console.error('login-failure purge failed', e)), 60 * 60 * 1000).unref();
