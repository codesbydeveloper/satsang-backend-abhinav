const { AGE_GROUPS } = require('./ageGroup');
const { badRequest } = require('./errors');
const { csvCell } = require('./usersTable');
const Q = require('./questions');

// The client's question sheet (.xlsx tab "Questions" or the first tab whose header matches, or the same columns as CSV).
// Two layouts are read; which one is decided by the header NAMES (never by column letters):
//
// - NEW (client template, Dec 2026; docs/question-template/Satsang-Spark-Question-Template.xlsx): one row per question,
//   ENG. QUESTION … CHECK. MODE, QUIZ GROUP / TOPIC and AGE GROUPS take several values separated by commas (Google
//   Sheets multi-select chips export them that way), so one question can be in both modes and several groups. Quiz
//   groups must already exist. No explanation columns (explanations stay optional in the Admin Panel); our export adds
//   ENG. EXPLANATION / GUJ. EXPLANATION at the end so nothing is lost, and the importer reads them when present.
// - OLD (Satsang-Spark-Question-Template-old-layout.xlsx): Q No. … Check, one Y column per age group, one mode, one quiz
//   group (an unknown group name creates a new group). Read exactly as before.
//
// Only rows whose STATUS is "Reviewed - Ready to Import" are imported (any case, "-" or "–"); EXAMPLE rows and other
// statuses are skipped and listed. Every imported question arrives as a DRAFT. A question already in the bank (same
// English or Gujarati text in an overlapping mode) is skipped. Export writes the NEW layout.

const OPTIONS = 6;   // option columns in the sheet (arrange-in-order questions can have up to 8 items in the Admin Panel)
const READY = 'reviewed - ready to import';

/** Header / value matching: lower case, one kind of dash, single spaces, "(optional)" / ", optional" ignored. */
const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[‐-―−]/g, '-')
  .replace(/,\s*optional\b/g, '').replace(/\(\s*optional\s*\)/g, '').replace(/\s+/g, ' ').trim();
/** Status: also "Reviewed-Ready to Import" / "Reviewed – Ready to Import". */
const statusKey = (s) => norm(s).replace(/\s*-\s*/g, ' - ');
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** A cell value: trimmed; the apostrophe our CSV export puts before = + - @ is taken off again. */
const cell = (v) => {
  const s = String(v ?? '').normalize('NFC').trim();
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
};
/** A multi-select cell → its values ("Satsang, Sanatan"; commas, semicolons or line breaks). */
const splitList = (s) => String(s ?? '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);

const TYPE_WORDS = { multiplechoice: 'multiple_choice', mcq: 'multiple_choice', multiselect: 'multi_select', truefalse: 'true_false', arrangeinorder: 'arrange_order', arrangeorder: 'arrange_order' };
const TYPE_LABELS = { multiple_choice: 'Multiple Choice', multi_select: 'Multi-Select', true_false: 'True / False', arrange_order: 'Arrange in Order' };
const typeOf = (s) => TYPE_WORDS[norm(s).replace(/[^a-z]/g, '')];
const USE_WORDS = { quizzes: 'quizzes', quiz: 'quizzes', games: 'games', game: 'games', both: 'both' };
const YES = new Set(['y', 'yes', 'true', 'x', '✓', '✔', '1']);

// ---------------------------------------------------------------- the two layouts

// Age groups: 8 since 12 Dec 2026 (src/utils/ageGroup.js). AGE_HEADERS and AGE_LABELS are read BY POSITION against
// AGE_GROUPS, so the three lists change together (a test checks the lengths and the order).
/** OLD template: the age-group headers, in AGE_GROUPS order (the range in brackets is ignored when matching). */
const AGE_HEADERS = ['Shishu (4 & below)', 'Bals/Balikas A (5-7)', 'Bals/Balikas B (8-9)', 'Bals/Balikas C (10-12)', 'Kishor/Kishori (13-25)',
  'Yuvak/Yuvati A (26-39)', 'Yuvak/Yuvati B (40-55)', 'Vadil (56+)'];
/** NEW template: the AGE GROUPS values, in AGE_GROUPS order (matched without spaces and without the bracket). */
const AGE_LABELS = ['Shishu (0-4)', 'Bals / Balikas A (5-7)', 'Bals / Balikas B (8-9)', 'Bals / Balikas C (10-12)', 'Kishor / Kishori (13-25)',
  'Yuvak / Yuvati A (26-39)', 'Yuvak / Yuvati B (40-55)', 'Vadil (56+)'];
const ALL_AGES = 'All Age Groups';
/**
 * Names from the 9-group template (before 12 Dec 2026) that still import: Kishors/Kishoris A (13-15) and B (16-18) both
 * mean Kishor. (The old "Yuvaks / Yuvatis A (19-35)" needs no entry: singular / plural and the bracket are ignored, so it
 * is the same Yuvak group, with its new range.) Used for the NEW layout's AGE GROUPS values and as OLD layout columns.
 */
const OLD_AGE_NAMES = [['Kishors/Kishoris A (13-15)', 'Kishors/Kishoris'], ['Kishors/Kishoris B (16-18)', 'Kishors/Kishoris']];
/** Group names: "Kishors" = "Kishor", "Yuvatis" = "Yuvati", "Bals/Balikas" = "Bal/Balika" (the sheets use both). */
const singularNames = (s) => s.replace(/\b(kishor|kishori|yuvak|yuvati|bal|balika)s\b/g, '$1');
/** OLD layout's age columns: one per group, plus the 9-group sheet's columns (Kishor A or B = Kishor). key age:<n>. */
const OLD_AGE_COLUMNS = [
  ...AGE_GROUPS.map((g, i) => ({ header: AGE_HEADERS[i], group: g.key, alias: false })),
  ...OLD_AGE_NAMES.map(([header, group]) => ({ header, group, alias: true })),
].map((c, i) => ({ ...c, key: `age:${i}` }));

const OLD_COLUMNS = [
  { key: 'qno', header: 'Q No.' }, { key: 'status', header: 'Status' }, { key: 'writtenBy', header: 'Written by' },
  { key: 'mode', header: 'Mode' }, { key: 'group', header: 'Quiz group / Topic' },
  ...OLD_AGE_COLUMNS.map(({ key, header }) => ({ key, header })),
  { key: 'difficulty', header: 'Difficulty' }, { key: 'type', header: 'Question type' }, { key: 'useIn', header: 'Use in' },
  { key: 'textEn', header: 'Question (English)' }, { key: 'textGu', header: 'Question (Gujarati)' },
  ...Array.from({ length: OPTIONS }, (_x, i) => [{ key: `o${i + 1}en`, header: `Option ${i + 1} (English)` }, { key: `o${i + 1}gu`, header: `Option ${i + 1} (Gujarati)` }]).flat(),
  { key: 'correct', header: 'Correct answer' }, { key: 'image', header: 'Image file name (optional)' },
  { key: 'explEn', header: 'Explanation (English, optional)' }, { key: 'explGu', header: 'Explanation (Gujarati, optional)' },
  { key: 'notes', header: 'Notes' }, { key: 'check', header: 'Check' },
];
/** Optional: the Kishor columns (a 9-group sheet has Kishors A + B, an 8-group one Kishor/Kishori) and the old names. */
const OLD_OPTIONAL = new Set(['qno', 'writtenBy', 'notes', 'check', 'image', 'explEn', 'explGu',
  ...OLD_AGE_COLUMNS.filter((c) => c.alias || c.group === 'Kishors/Kishoris').map((c) => c.key)]);

/** The NEW template's columns, in order (A … AA). */
const NEW_COLUMNS = [
  { key: 'textEn', header: 'ENG. QUESTION' }, { key: 'textGu', header: 'GUJ. QUESTION' },
  ...Array.from({ length: OPTIONS }, (_x, i) => ({ key: `o${i + 1}en`, header: `ENG. OPT. ${i + 1}` })),
  ...Array.from({ length: OPTIONS }, (_x, i) => ({ key: `o${i + 1}gu`, header: `GUJ. OPT. ${i + 1}` })),
  { key: 'correct', header: 'CORRECT ANSWER' }, { key: 'mode', header: 'MODE' }, { key: 'group', header: 'QUIZ GROUP / TOPIC' },
  { key: 'ages', header: 'AGE GROUPS' }, { key: 'difficulty', header: 'DIFFICULTY' }, { key: 'type', header: 'QUESTION TYPE' },
  { key: 'useIn', header: 'USE IN' }, { key: 'image', header: 'IMAGE FILE NAME' }, { key: 'writtenBy', header: 'WRITTEN BY' },
  { key: 'status', header: 'STATUS' }, { key: 'notes', header: 'NOTES' }, { key: 'qno', header: 'Q NO.' }, { key: 'check', header: 'CHECK' },
];
/** Not in the client's template: our export adds them at the end; read when present. */
const NEW_EXTRA = [{ key: 'explEn', header: 'ENG. EXPLANATION' }, { key: 'explGu', header: 'GUJ. EXPLANATION' }];
const NEW_OPTIONAL = new Set(['image', 'writtenBy', 'notes', 'qno', 'check', 'explEn', 'explGu']);

/** OLD headers: norm(); age headers by the group name (the range in brackets may be written differently; singular = plural). */
const oldHeaderKey = (s) => singularNames(norm(s).replace(/\s*\([^)]*\)\s*$/, '').trim());
const OLD_INDEX = new Map(OLD_COLUMNS.map((c) => [c.key.startsWith('age:') ? oldHeaderKey(c.header) : norm(c.header), c.key]));
const oldKeyOf = (h) => OLD_INDEX.get(norm(h)) || OLD_INDEX.get(oldHeaderKey(h));
/** NEW headers: case, spaces and dots do not matter ("Eng Opt 1" = "ENG. OPT. 1"); "OPTION" = "OPT". */
const newHeaderKey = (s) => norm(s).replace(/\./g, ' ').replace(/\boption\b/g, 'opt').replace(/\s+/g, '');
const NEW_INDEX = new Map([...NEW_COLUMNS, ...NEW_EXTRA].map((c) => [newHeaderKey(c.header), c.key]));
const newKeyOf = (h) => NEW_INDEX.get(newHeaderKey(h));

const LAYOUTS = {
  new: { columns: NEW_COLUMNS, optional: NEW_OPTIONAL, keyOf: newKeyOf },
  old: { columns: OLD_COLUMNS, optional: OLD_OPTIONAL, keyOf: oldKeyOf },
};

/** column index → key for a header row in one layout, and the required headers it lacks. */
function matchLayout(header, name) {
  const L = LAYOUTS[name];
  const index = {};
  header.forEach((h, i) => {
    const key = L.keyOf(h);
    if (key && index[key] === undefined) index[key] = i;
  });
  const required = L.columns.filter((c) => !L.optional.has(c.key));
  return { layout: name, index, missing: required.filter((c) => index[c.key] === undefined).map((c) => c.header), found: required.length - required.filter((c) => index[c.key] === undefined).length };
}

/** Does this row look like the header of either layout? (Used to pick the right tab of a workbook.) */
const isHeaderRow = (row) => Object.keys(LAYOUTS).some((n) => !matchLayout(row, n).missing.length);

/**
 * Finds the header row, decides the layout by its names and maps column index → key.
 * 400 SHEET_COLUMNS_MISSING (with the closer layout's missing headers) when neither layout matches.
 */
function mapHeader(rows) {
  const at = rows.findIndex((r) => r.some((v) => String(v).trim() !== ''));
  if (at < 0) throw badRequest('SHEET_EMPTY', 'The sheet is empty');
  const tries = ['new', 'old'].map((n) => matchLayout(rows[at], n));
  const hit = tries.find((t) => !t.missing.length);
  if (!hit) {
    const near = tries.sort((a, b) => b.found - a.found)[0];
    throw badRequest('SHEET_COLUMNS_MISSING', `The sheet does not match the question template: missing ${near.missing.slice(0, 5).join(', ')}${near.missing.length > 5 ? '…' : ''}`,
      { layout: near.layout, missing: near.missing });
  }
  return { headerRow: at, index: hit.index, layout: hit.layout };
}

/** Sheet rows → [{ row (1-based sheet row), layout, values: { key: text } }] for every non-empty data row. */
function sheetRecords(rows) {
  const { headerRow, index, layout } = mapHeader(rows);
  const out = [];
  for (let r = headerRow + 1; r < rows.length; r++) {
    const values = {};
    for (const [key, i] of Object.entries(index)) values[key] = cell(rows[r][i]);
    const filled = Object.entries(values).some(([k, v]) => v !== '' && !['qno', 'check'].includes(k));
    if (filled) out.push({ row: r + 1, layout, values });
  }
  return out;
}

const groupKey = (s) => norm(s);

// ---------------------------------------------------------------- shared row checks

/** Status first: EXAMPLE rows and rows not marked ready are skipped (null = go on). */
function skipByStatus(row, v) {
  const status = statusKey(v.status);
  if (status.startsWith('example')) return { row, status: 'skipped', reason: 'example', errors: [], warnings: [] };
  if (status !== READY) return { row, status: 'skipped', reason: 'not_ready', sheetStatus: v.status || '', errors: [], warnings: [] };
  return null;
}

const TOO_LONG = (h) => [['explEn', h.explEn, Q.MAX.explanation], ['explGu', h.explGu, Q.MAX.explanation], ['writtenBy', h.writtenBy, Q.MAX.writtenBy], ['notes', h.notes, Q.MAX.notes], ['image', h.image, Q.MAX.imageFileName]];

/** Question and option texts over the limits, each under its own column (header = the layout's column name of a key). */
function checkLengths(v, options, header, err) {
  const check = (key, value, max, what) => { const m = Q.lengthProblem(value, max, what); if (m) err(header(key), m); };
  check('textEn', v.textEn, Q.MAX.text, 'English question');
  check('textGu', v.textGu, Q.MAX.text, 'Gujarati question');
  options.forEach((o, i) => {
    check(`o${i + 1}en`, o.textEn, Q.MAX.option, `English option ${i + 1}`);
    check(`o${i + 1}gu`, o.textGu, Q.MAX.option, `Gujarati option ${i + 1}`);
  });
}
const headerOf = (columns) => (key) => columns.find((c) => c.key === key).header;

/** Builds and checks the question; the result row. */
function finish(row, errors, warnings, body, extra = {}) {
  const err = (column, message) => errors.push({ column, message });
  if (errors.length) return { row, status: 'error', errors, warnings };
  const question = Q.normalise(body);
  for (const p of Q.structureProblems(question)) err(p.field.startsWith('options') ? 'Options' : 'Question', p.message);
  if (errors.length) return { row, status: 'error', errors, warnings };
  for (const p of Q.publishProblems(question)) warnings.push({ column: null, message: `Before publishing: ${p.message}` });
  return { row, status: 'ready', errors, warnings, question, ...extra };
}

// ---------------------------------------------------------------- OLD layout

function analyseOld({ row, values: v }, groups) {
  const skipped = skipByStatus(row, v);
  if (skipped) return skipped;
  const errors = [];
  const warnings = [];
  const err = (column, message) => errors.push({ column, message });

  const mode = norm(v.mode);
  if (!Q.MODES.includes(mode)) err('Mode', v.mode ? `Mode "${v.mode}" is not Satsang or Sanatan` : 'Choose the mode (Satsang or Sanatan)');
  const type = typeOf(v.type);
  if (!type) err('Question type', v.type ? `Unknown question type "${v.type}" (Multiple Choice, Multi-Select, True / False or Arrange in Order)` : 'Choose the question type');
  const difficulty = norm(v.difficulty);
  if (!Q.DIFFICULTIES.includes(difficulty)) err('Difficulty', v.difficulty ? `Difficulty "${v.difficulty}" is not Easy, Medium or Hard` : 'Choose the difficulty');
  const useIn = USE_WORDS[norm(v.useIn)];
  if (!useIn) err('Use in', v.useIn ? `"Use in" must be Quizzes, Games or Both (not "${v.useIn}")` : 'Choose where it is used (Quizzes, Games or Both)');

  const yes = new Set(OLD_AGE_COLUMNS.filter((c) => YES.has(norm(v[c.key]))).map((c) => c.group));
  const ageGroups = AGE_GROUPS.filter((g) => yes.has(g.key)).map((g) => g.key);

  const pairs = Array.from({ length: OPTIONS }, (_x, i) => ({ textEn: v[`o${i + 1}en`] || null, textGu: v[`o${i + 1}gu`] || null }));
  let last = -1;
  pairs.forEach((p, i) => { if (p.textEn || p.textGu) last = i; });
  const options = pairs.slice(0, last + 1);
  options.forEach((p, i) => { if (!p.textEn && !p.textGu) err(`Option ${i + 1}`, `Option ${i + 1} is empty but a later option is filled`); });

  const answer = String(v.correct || '').trim();
  const n = options.length;
  const inRange = (x) => Number.isInteger(x) && x >= 1 && x <= n;
  if (type && !answer) err('Correct answer', 'Write the correct answer');
  else if (type === 'multiple_choice') {
    const x = /^\d+(\.0+)?$/.test(answer) ? Math.round(Number(answer)) : NaN;
    if (!inRange(x)) err('Correct answer', `Multiple Choice: write one option number from 1 to ${n} (not "${answer}")`);
    else options.forEach((o, i) => { o.isCorrect = i + 1 === x; });
  } else if (type === 'multi_select') {
    const parts = answer.split(/[\s,;/&]+/).filter(Boolean);
    const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
    if (!nums.length || !nums.every(inRange) || new Set(nums).size !== nums.length) {
      err('Correct answer', `Multi-Select: write the correct option numbers from 1 to ${n} with commas, e.g. 1,3 (not "${answer}")`);
    } else options.forEach((o, i) => { o.isCorrect = nums.includes(i + 1); });
  } else if (type === 'true_false') {
    const a = norm(answer);
    const x = a === '1' || a === 'true' ? 1 : a === '2' || a === 'false' ? 2 : NaN;
    if (!inRange(x)) err('Correct answer', `True / False: write 1 (True) or 2 (False) (not "${answer}")`);
    else options.forEach((o, i) => { o.isCorrect = i + 1 === x; });
  } else if (type === 'arrange_order') {
    if (norm(answer).replace(/\s+/g, ' ') !== 'in order') err('Correct answer', `Arrange in Order: write the items in the correct order and type IN ORDER (not "${answer}")`);
    options.forEach((o, i) => { o.correctPosition = i + 1; });
  }

  const labels = { explEn: 'Explanation (English)', explGu: 'Explanation (Gujarati)', writtenBy: 'Written by', notes: 'Notes', image: 'Image file name' };
  for (const [k, value, max] of TOO_LONG(v)) if ((value || '').length > max) err(labels[k], `${labels[k]}: use at most ${max} characters`);
  checkLengths(v, options, headerOf(OLD_COLUMNS), err);

  // Quiz group (a name in the sheet; a new name becomes a new group on confirm)
  let quizGroupId = null;
  let groupName = null;
  if (v.group && Q.MODES.includes(mode)) {
    const g = groups.find((x) => x.mode === mode && groupKey(x.name_en) === groupKey(v.group));
    if (g) quizGroupId = Number(g.id);
    else if (v.group.length > Q.MAX.groupName) err('Quiz group / Topic', `Quiz group: use at most ${Q.MAX.groupName} characters`);
    else {
      groupName = v.group;
      warnings.push({ column: 'Quiz group / Topic', message: `New ${Q.modeLabel(mode)} quiz group "${v.group}" will be created` });
    }
  }

  if (!type || !Q.MODES.includes(mode)) return { row, status: 'error', errors, warnings };
  return finish(row, errors, warnings, {
    modes: [mode], quizGroupIds: quizGroupId ? [quizGroupId] : [], type, textEn: v.textEn, textGu: v.textGu, explanationEn: v.explEn, explanationGu: v.explGu,
    difficulty, useIn, ageGroups, options, writtenBy: v.writtenBy, notes: v.notes, imageFileName: v.image,
  }, { groupName });
}

// ---------------------------------------------------------------- NEW layout

const MODE_WORDS = { satsang: 'satsang', sanatan: 'sanatan' };
const ageKey = (s) => singularNames(norm(s).replace(/\([^)]*\)/g, '')).replace(/\s+/g, '');
const AGE_INDEX = new Map([
  ...AGE_GROUPS.flatMap((g, i) => [g.key, g.label, AGE_LABELS[i], AGE_HEADERS[i]].map((s) => [ageKey(s), g.key])),
  ...OLD_AGE_NAMES.map(([name, key]) => [ageKey(name), key]),
]);
const TRUE_FALSE = [{ textEn: 'True', textGu: 'સાચું' }, { textEn: 'False', textGu: 'ખોટું' }];

/**
 * CORRECT ANSWER → option numbers (1-based), or { inOrder: true }. Checks each number points to a filled option.
 * err(message) on any problem; returns null then.
 */
function parseAnswer(type, answer, filled, err) {
  const a = norm(answer);
  if (!a) { err('Write the correct answer'); return null; }
  if (type === 'arrange_order') {
    if (a.replace(/\s+/g, ' ') !== 'in order') { err(`Arrange in Order: enter the items in the correct order and write IN ORDER (not "${answer}")`); return null; }
    return { inOrder: true };
  }
  const word = type === 'true_false' && ({ true: 1, false: 2 })[a];
  const parts = word ? [String(word)] : a.split(/[\s,;/&]+/).filter(Boolean);
  const nums = parts.map((p) => (/^\d+(\.0+)?$/.test(p) ? Math.round(Number(p)) : NaN));
  if (!nums.length || nums.some((x) => !Number.isInteger(x))) {
    err(type === 'multi_select' ? `Multi-Select: write the correct option numbers with commas, e.g. 1,3,4 (not "${answer}")`
      : type === 'true_false' ? `True / False: write 1 (True) or 2 (False) (not "${answer}")`
        : `Multiple Choice: write one option number, e.g. 2 (not "${answer}")`);
    return null;
  }
  if (new Set(nums).size !== nums.length) { err(`The answer "${answer}" names an option twice`); return null; }
  if (type !== 'multi_select' && nums.length > 1) {
    err(type === 'true_false' ? `True / False has one answer: 1 (True) or 2 (False) (not "${answer}")` : `Multiple Choice has one correct answer: write one option number (not "${answer}")`);
    return null;
  }
  const max = type === 'true_false' ? 2 : OPTIONS;
  const bad = nums.find((x) => x < 1 || x > max);
  if (bad !== undefined) { err(`Answer ${bad} is not an option number (1 to ${max})`); return null; }
  const blank = nums.find((x) => !filled[x - 1]);
  if (blank !== undefined) { err(`Answer ${blank} points to option ${blank}, which is blank`); return null; }
  return { nums };
}

function analyseNew({ row, values: v }, groups) {
  const skipped = skipByStatus(row, v);
  if (skipped) return skipped;
  const errors = [];
  const warnings = [];
  const err = (column, message) => errors.push({ column, message });

  // dropdowns
  const modes = [];
  for (const p of splitList(v.mode)) {
    const m = MODE_WORDS[norm(p)];
    if (!m) err('MODE', `Unknown mode "${p}" (Satsang, Sanatan or both)`);
    else if (!modes.includes(m)) modes.push(m);
  }
  if (!v.mode) err('MODE', 'Choose the mode: Satsang, Sanatan or both');
  const type = typeOf(v.type);
  if (!type) err('QUESTION TYPE', v.type ? `Unknown question type "${v.type}" (Multiple Choice, Multi-Select, True / False or Arrange in Order)` : 'Choose the question type');
  const difficulty = norm(v.difficulty);
  if (!Q.DIFFICULTIES.includes(difficulty)) err('DIFFICULTY', v.difficulty ? `Difficulty "${v.difficulty}" is not Easy, Medium or Hard` : 'Choose the difficulty');
  const useIn = USE_WORDS[norm(v.useIn)];
  if (!useIn) err('USE IN', v.useIn ? `USE IN must be Quizzes, Games or Both (not "${v.useIn}")` : 'Choose where it is used (Quizzes, Games or Both)');

  const ageGroups = [];
  for (const p of splitList(v.ages)) {
    if (['allagegroups', 'all'].includes(ageKey(p))) { ageGroups.push(...AGE_GROUPS.map((g) => g.key)); continue; }
    const k = AGE_INDEX.get(ageKey(p));
    if (k) ageGroups.push(k);
    else err('AGE GROUPS', `Unknown age group "${p}" (e.g. "Bals / Balikas A (5-7)", or "${ALL_AGES}")`);
  }
  if (!v.ages) err('AGE GROUPS', `Choose at least one age group (or "${ALL_AGES}")`);

  // question + options: English and Gujarati in pairs
  if (!v.textEn) err('ENG. QUESTION', 'Write the English question');
  if (!v.textGu) err('GUJ. QUESTION', 'Write the Gujarati question');
  const pairs = Array.from({ length: OPTIONS }, (_x, i) => ({ textEn: v[`o${i + 1}en`] || null, textGu: v[`o${i + 1}gu`] || null }));
  pairs.forEach((p, i) => {
    if (p.textEn && !p.textGu) err(`GUJ. OPT. ${i + 1}`, `Option ${i + 1} has English but no Gujarati text (English and Gujarati options must match)`);
    if (p.textGu && !p.textEn) err(`ENG. OPT. ${i + 1}`, `Option ${i + 1} has Gujarati but no English text (English and Gujarati options must match)`);
  });
  const filled = pairs.map((p) => !!(p.textEn || p.textGu));
  const last = filled.lastIndexOf(true);
  filled.slice(0, last + 1).forEach((f, i) => { if (!f) err(`ENG. OPT. ${i + 1}`, `Option ${i + 1} is blank but a later option is filled`); });
  let options = pairs.slice(0, last + 1).map((p) => ({ ...p }));
  const autoTrueFalse = type === 'true_false' && last < 0;
  if (autoTrueFalse) options = TRUE_FALSE.map((o) => ({ ...o }));   // True / સાચું, False / ખોટું

  if (type) {
    const parsed = parseAnswer(type, v.correct, autoTrueFalse ? [true, true] : filled, (m) => err('CORRECT ANSWER', m));
    if (parsed?.inOrder) options.forEach((o, i) => { o.correctPosition = i + 1; });
    else if (parsed) options.forEach((o, i) => { o.isCorrect = parsed.nums.includes(i + 1); });
  }

  const labels = { explEn: 'ENG. EXPLANATION', explGu: 'GUJ. EXPLANATION', writtenBy: 'WRITTEN BY', notes: 'NOTES', image: 'IMAGE FILE NAME' };
  for (const [k, value, max] of TOO_LONG(v)) if ((value || '').length > max) err(labels[k], `${labels[k]}: use at most ${max} characters`);
  checkLengths(v, options, headerOf(NEW_COLUMNS), err);

  // quiz groups: each must exist and be a group of one of the question's modes (no new groups from the sheet)
  const quizGroupIds = [];
  const names = splitList(v.group);
  if (!names.length && useIn && useIn !== 'games') err('QUIZ GROUP / TOPIC', 'Choose at least one quiz group / topic (needed for Quizzes)');
  for (const name of names) {
    const same = groups.filter((g) => groupKey(g.name_en) === groupKey(name) || (g.name_gu && groupKey(g.name_gu) === groupKey(name)));
    const mine = same.filter((g) => modes.includes(g.mode));
    if (!same.length) err('QUIZ GROUP / TOPIC', `Quiz group "${name}" does not exist: create it in the Admin Panel first (Quiz groups) or fix the name`);
    else if (!mine.length && modes.length) {
      const m = Q.modeLabel(same[0].mode);
      err('QUIZ GROUP / TOPIC', `Quiz group "${name}" is a ${m} group, but MODE is ${modes.map(Q.modeLabel).join(', ')}: add ${m} to MODE or choose another group`);
    }
    for (const g of mine) if (!quizGroupIds.includes(Number(g.id))) quizGroupIds.push(Number(g.id));
  }
  if (quizGroupIds.length && useIn !== 'games') {
    for (const m of modes) {
      if (!groups.some((g) => g.mode === m && quizGroupIds.includes(Number(g.id)))) {
        warnings.push({ column: 'QUIZ GROUP / TOPIC', message: `${Q.modeLabel(m)} is chosen in MODE but no ${Q.modeLabel(m)} quiz group is: the question will not be in ${Q.modeLabel(m)} quizzes` });
      }
    }
  }

  if (!type) return { row, status: 'error', errors, warnings };
  return finish(row, errors, warnings, {
    modes, quizGroupIds, type, textEn: v.textEn, textGu: v.textGu, explanationEn: v.explEn, explanationGu: v.explGu,
    difficulty, useIn, ageGroups, options, writtenBy: v.writtenBy, notes: v.notes, imageFileName: v.image,
  });
}

/**
 * Validates one record. Returns { row, status: 'ready' | 'error' | 'skipped', reason?, errors, warnings, question?, groupName? }.
 * groups = quiz_groups rows. Records saved before the new layout have no `layout`: they are the old layout.
 */
const analyseRecord = (record, groups) => (record.layout === 'new' ? analyseNew : analyseOld)(record, groups);

/** Validates every record against the current bank (groups, questions already there, repeats inside the sheet). */
async function analyse(records, c) {
  const groups = await c.query('SELECT * FROM quiz_groups');
  const results = records.map((r) => analyseRecord(r, groups));
  const ready = results.filter((r) => r.status === 'ready');
  // The same question twice in the sheet, or already in the bank: the same English or Gujarati text in a mode they share
  const keys = (q) => [q.textEn && `en:${norm(q.textEn)}`, q.textGu && `gu:${norm(q.textGu)}`].filter(Boolean);
  const overlap = (a, b) => a.some((m) => b.includes(m));
  const existing = new Map();   // text key → [{ id, modes }]
  const add = (map, k, entry) => map.set(k, [...(map.get(k) || []), entry]);
  if (ready.length) {
    const en = [...new Set(ready.map((r) => r.question.textEn).filter(Boolean))];
    const gu = [...new Set(ready.map((r) => r.question.textGu).filter(Boolean))];
    const rows = await c.query(`SELECT id, mode, modes, text_en, text_gu FROM questions WHERE ${[en.length && 'text_en IN (?)', gu.length && 'text_gu IN (?)'].filter(Boolean).join(' OR ') || '0'}`,
      [en.length && en, gu.length && gu].filter(Boolean));
    for (const q of rows) {
      const modes = String(q.modes || q.mode).split(',');
      for (const k of keys({ textEn: q.text_en, textGu: q.text_gu })) add(existing, k, { id: Number(q.id), modes });
    }
  }
  const seen = new Map();   // text key → [{ row, modes }]
  for (const r of ready) {
    const ks = keys(r.question);
    const m = r.question.modes;
    const inBank = ks.flatMap((k) => existing.get(k) || []).find((e) => overlap(e.modes, m));
    const twice = ks.flatMap((k) => seen.get(k) || []).find((e) => overlap(e.modes, m));
    if (inBank) Object.assign(r, { status: 'skipped', reason: 'already_in_bank', questionId: inBank.id });
    else if (twice) Object.assign(r, { status: 'error', errors: [{ column: 'Question', message: `The same question as row ${twice.row}` }] });
    else ks.forEach((k) => add(seen, k, { row: r.row, modes: m }));
  }
  for (const r of results) {
    if (r.question) r.quizGroupNames = r.question.quizGroupIds.map((id) => groups.find((g) => Number(g.id) === id)?.name_en).filter(Boolean);
  }
  return results;
}

/** The preview / confirm summary (no question bodies beyond a short summary). */
function report(results) {
  const n = (s) => results.filter((r) => r.status === s).length;
  const newGroups = [...new Map(results.filter((r) => r.status === 'ready' && r.groupName)
    .map((r) => [`${r.question.mode}|${groupKey(r.groupName)}`, { mode: r.question.mode, name: r.groupName }])).values()];
  return {
    summary: { rows: results.length, ready: n('ready'), errors: n('error'), skipped: n('skipped'), newQuizGroups: newGroups },
    rows: results.map((r) => ({
      row: r.row, status: r.status, ...(r.reason ? { reason: r.reason } : {}), ...(r.sheetStatus !== undefined ? { sheetStatus: r.sheetStatus } : {}),
      ...(r.questionId ? { questionId: r.questionId } : {}), errors: r.errors, warnings: r.warnings,
      ...(r.question ? { question: {
        modes: r.question.modes, mode: r.question.mode, type: r.question.type, text: { en: r.question.textEn, gu: r.question.textGu },
        quizGroup: r.groupName || null, quizGroupId: r.question.quizGroupId, quizGroupIds: r.question.quizGroupIds,
        quizGroups: r.quizGroupNames || [], ageGroups: r.question.ageGroups, options: r.question.options.length,
      } } : {}),
    })),
  };
}

// ---------------------------------------------------------------- export (NEW layout)

const EXPORT_COLUMNS = [...NEW_COLUMNS, ...NEW_EXTRA];

/** One question (hydrated) → the NEW template's cells (+ the two explanation columns). */
function exportCells(h) {
  const { row: r, q, groups = [] } = h;
  const opts = q.type === 'arrange_order' ? [...q.options].sort((a, b) => a.correctPosition - b.correctPosition) : q.options;
  const correct = q.type === 'arrange_order' ? 'IN ORDER' : opts.map((o, i) => (o.isCorrect ? i + 1 : null)).filter(Boolean).join(',');
  const problems = Q.publishProblems(q);
  const check = opts.length > OPTIONS ? `Has ${opts.length} items: only ${OPTIONS} fit in the sheet` : problems.length ? problems[0].message : 'OK';
  const all = AGE_GROUPS.every((g) => q.ageGroups.includes(g.key));
  const values = {
    textEn: r.text_en, textGu: r.text_gu, correct, mode: q.modes.map(Q.modeLabel).join(', '), group: groups.map((g) => g.name_en).join(', '),
    ages: all ? ALL_AGES : AGE_GROUPS.map((g, i) => (q.ageGroups.includes(g.key) ? AGE_LABELS[i] : null)).filter(Boolean).join(', '),
    difficulty: cap(r.difficulty), type: TYPE_LABELS[r.question_type], useIn: cap(r.use_in), image: r.image_file_name, writtenBy: r.written_by,
    status: r.status === 'archived' ? 'Archived' : 'Reviewed - Ready to Import', notes: r.notes, qno: r.id, check,
    explEn: r.explanation_en, explGu: r.explanation_gu,
  };
  opts.slice(0, OPTIONS).forEach((o, i) => { values[`o${i + 1}en`] = o.textEn; values[`o${i + 1}gu`] = o.textGu; });
  return EXPORT_COLUMNS.map((c) => values[c.key] ?? '');
}

/**
 * The CSV file: the NEW layout's header + one row per question; UTF-8 BOM (Excel shows Gujarati), CRLF.
 * template: true → only the client template's columns (no explanation columns), no rows.
 */
function toCsv(hydrated, { template = false } = {}) {
  const header = (template ? NEW_COLUMNS : EXPORT_COLUMNS).map((c) => c.header);
  const lines = [header, ...(template ? [] : hydrated.map(exportCells))];
  return '﻿' + lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

module.exports = {
  NEW_COLUMNS, NEW_EXTRA, OLD_COLUMNS, COLUMNS: OLD_COLUMNS, OPTIONS, AGE_HEADERS, AGE_LABELS, OLD_AGE_NAMES, ALL_AGES, TYPE_LABELS, READY,
  mapHeader, isHeaderRow, sheetRecords, analyse, analyseRecord, report, exportCells, toCsv,
};
