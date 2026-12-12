const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ageOn, ageGroupForAge, ageGroupForDob, isValidDob } = require('../src/utils/ageGroup');

test('every age maps to its group (8 groups since 12 Dec 2026), on both sides of every boundary', () => {
  const expect = { 0: 'Shishu', 4: 'Shishu', 5: 'Bals/Balikas A', 7: 'Bals/Balikas A', 8: 'Bals/Balikas B', 9: 'Bals/Balikas B',
    10: 'Bals/Balikas C', 12: 'Bals/Balikas C', 13: 'Kishors/Kishoris', 15: 'Kishors/Kishoris', 16: 'Kishors/Kishoris', 18: 'Kishors/Kishoris',
    19: 'Kishors/Kishoris', 25: 'Kishors/Kishoris', 26: 'Yuvak/Yuvatis A', 35: 'Yuvak/Yuvatis A', 36: 'Yuvak/Yuvatis A', 39: 'Yuvak/Yuvatis A',
    40: 'Yuvaks/Yuvatis B', 55: 'Yuvaks/Yuvatis B', 56: 'Vadil', 90: 'Vadil' };
  for (const [age, g] of Object.entries(expect)) assert.equal(ageGroupForAge(Number(age)), g, `age ${age}`);
});

test('the list: 8 groups, contiguous ages from 0, no gaps or overlaps; retired keys are not in it', () => {
  const { AGE_GROUPS, AGE_GROUP_KEYS, RETIRED_AGE_GROUPS } = require('../src/utils/ageGroup');
  assert.equal(AGE_GROUPS.length, 8);
  assert.equal(AGE_GROUPS[0].min, 0);
  AGE_GROUPS.slice(1).forEach((g, i) => assert.equal(g.min, AGE_GROUPS[i].max + 1, g.key));
  assert.deepEqual(AGE_GROUPS.map((g) => [g.key, g.min, g.max]), [
    ['Shishu', 0, 4], ['Bals/Balikas A', 5, 7], ['Bals/Balikas B', 8, 9], ['Bals/Balikas C', 10, 12], ['Kishors/Kishoris', 13, 25],
    ['Yuvak/Yuvatis A', 26, 39], ['Yuvaks/Yuvatis B', 40, 55], ['Vadil', 56, 200]]);
  for (const [old, now] of Object.entries(RETIRED_AGE_GROUPS)) {
    assert.ok(!AGE_GROUP_KEYS.includes(old), old);
    assert.ok(AGE_GROUP_KEYS.includes(now), now);
  }
});

test('age rolls over exactly on the birthday', () => {
  assert.equal(ageOn('2010-06-15', '2023-06-14'), 12);
  assert.equal(ageOn('2010-06-15', '2023-06-15'), 13);
  assert.equal(ageGroupForDob('2010-06-15', '2023-06-14'), 'Bals/Balikas C');
  assert.equal(ageGroupForDob('2010-06-15', '2023-06-15'), 'Kishors/Kishoris');
  assert.equal(ageGroupForDob('2000-06-15', '2026-06-14'), 'Kishors/Kishoris', '25 the day before the 26th birthday');
  assert.equal(ageGroupForDob('2000-06-15', '2026-06-15'), 'Yuvak/Yuvatis A');
  assert.equal(ageGroupForDob('1986-06-15', '2026-06-14'), 'Yuvak/Yuvatis A', '39');
  assert.equal(ageGroupForDob('1986-06-15', '2026-06-15'), 'Yuvaks/Yuvatis B', '40');
  assert.equal(ageOn('2000-02-29', '2023-02-28'), 22);
  assert.equal(ageOn('2000-02-29', '2023-03-01'), 23);
});

test('DOB validation', () => {
  assert.equal(isValidDob('2000-02-30'), false);
  assert.equal(isValidDob('2999-01-01'), false);
  assert.equal(isValidDob('1800-01-01'), false);
  assert.equal(isValidDob('not-a-date'), false);
  assert.equal(isValidDob('2000-02-29'), true);
});

test('labels (12 Dec 2026): "Kishor/Kishori", "Yuvak/Yuvati A", "Yuvak/Yuvati B"; same names as the app en.json once the app has the 8 groups', (t) => {
  const { AGE_GROUPS, ageGroupLabel } = require('../src/utils/ageGroup');
  assert.equal(ageGroupLabel('Kishors/Kishoris'), 'Kishor/Kishori');
  assert.equal(ageGroupLabel('Yuvak/Yuvatis A'), 'Yuvak/Yuvati A');
  assert.equal(ageGroupLabel('Yuvaks/Yuvatis B'), 'Yuvak/Yuvati B');
  assert.equal(ageGroupLabel('Kishors/Kishoris A'), 'Kishors/Kishoris A', 'a retired key (old audit entries) is shown as is');
  assert.equal(ageGroupLabel(null), null);
  assert.equal(ageGroupLabel('Unknown'), 'Unknown');
  const fs = require('node:fs'); const path = require('node:path');
  const en = path.join(__dirname, '../../satsang-app-abhinav/Assets/_Project/Localization/en.json');
  if (!fs.existsSync(en)) return t.skip('the app repo is not checked out next to this one (CI)');
  const strings = JSON.parse(fs.readFileSync(en, 'utf8'));
  if (strings['age_group.kishors_a'] !== undefined) return t.skip('the app still has the 9 old age groups: update its en.json / gu.json and ProfileRules.AgeGroups (12 Dec 2026)');
  const appLabels = Object.entries(strings).filter(([k]) => k.startsWith('age_group.')).map(([, v]) => v);
  assert.deepEqual(AGE_GROUPS.map((g) => g.label), appLabels);
});
