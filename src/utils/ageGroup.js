// Age categories (contract Section 3.3 as changed by Loyadham in writing, 12 Dec 2026: 9 groups became 8). The single
// list for the backend.
// key   = the value stored in profiles.age_group and sent in the API (never changes: the app and old data use it).
// label = what people read; the same as the app's en.json (age_group.*).
// 12 Dec 2026: Kishors/Kishoris A (13-15) and B (16-18) merged into ONE group, the new key "Kishors/Kishoris" (13-25);
// the Yuvak groups kept their keys with new ranges (A 26-39, B 40-55) and labels ("Yuvak/Yuvati A", "Yuvak/Yuvati B").
// Migration 037 moved the stored data; RETIRED_AGE_GROUPS lists the old keys and where they went.
const AGE_GROUPS = [
  { key: 'Shishu',              label: 'Shishu',             min: 0,  max: 4 },
  { key: 'Bals/Balikas A',      label: 'Bals/Balikas A',     min: 5,  max: 7 },
  { key: 'Bals/Balikas B',      label: 'Bals/Balikas B',     min: 8,  max: 9 },
  { key: 'Bals/Balikas C',      label: 'Bals/Balikas C',     min: 10, max: 12 },
  { key: 'Kishors/Kishoris',    label: 'Kishor/Kishori',     min: 13, max: 25 },
  { key: 'Yuvak/Yuvatis A',     label: 'Yuvak/Yuvati A',     min: 26, max: 39 },
  { key: 'Yuvaks/Yuvatis B',    label: 'Yuvak/Yuvati B',     min: 40, max: 55 },
  { key: 'Vadil',               label: 'Vadil',              min: 56, max: 200 },
];
const AGE_GROUP_KEYS = AGE_GROUPS.map((g) => g.key);
/** Keys no longer used (12 Dec 2026) → the key that replaced them. Old audit entries still show them. */
const RETIRED_AGE_GROUPS = { 'Kishors/Kishoris A': 'Kishors/Kishoris', 'Kishors/Kishoris B': 'Kishors/Kishoris' };
/** Display label for a stored key (null stays null; an unknown key is shown as is). */
const ageGroupLabel = (key) => (key == null ? null : (AGE_GROUPS.find((g) => g.key === key)?.label ?? key));

const { etDate } = require('./time');

/** Full years between a DOB (YYYY-MM-DD) and a calendar date (default: today in Eastern Time). */
function ageOn(dob, onDate = etDate()) {
  const [by, bm, bd] = dob.split('-').map(Number);
  const [ty, tm, td] = onDate.split('-').map(Number);
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

function ageGroupForAge(age) {
  const g = AGE_GROUPS.find((x) => age >= x.min && age <= x.max);
  return g ? g.key : null;
}

function ageGroupForDob(dob, onDate) {
  return ageGroupForAge(ageOn(dob, onDate));
}

/** Valid, real calendar date in the past (YYYY-MM-DD)? */
function isValidDob(dob, onDate = etDate()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return false;
  const [y, m, d] = dob.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return false;
  return dob <= onDate && y >= 1900;
}

module.exports = { AGE_GROUPS, AGE_GROUP_KEYS, RETIRED_AGE_GROUPS, ageGroupLabel, ageOn, ageGroupForAge, ageGroupForDob, isValidDob };
