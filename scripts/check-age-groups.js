// Prints the age-group check (new age groups, 12 Dec 2026; migration 037): no old keys left, 32 reward rows, profiles
// per group, the Yuvak overrides that were kept, and what a Kishor profile can play. Reads only. Exit code 1 on FAIL.
//   npm run check:age-groups
const { pool } = require('../src/db');
const { ageGroupCheck, formatCheck } = require('../src/utils/ageGroupCheck');

ageGroupCheck()
  .then((c) => { const { ok, lines } = formatCheck(c); lines.forEach((l) => console.log(l)); if (!ok) process.exitCode = 1; })
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => pool.end());
