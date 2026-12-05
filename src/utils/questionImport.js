const { AGE_GROUPS } = require('./ageGroup');
const { badRequest } = require('./errors');
const { csvCell } = require('./usersTable');
const Q = require('./questions');

// The client's question sheet (docs/question-template/Satsang-Spark-Question-Template.xlsx, tab "Questions"; or the
// same columns as CSV). Import reads only rows whose Status is "Reviewed - ready to import" (EXAMPLE rows and other
// statuses are skipped and listed); every imported question arrives as a DRAFT. Export writes the same columns.

const OPTIONS = 6;   // option columns in the sheet (arrange-in-order questions can have up to 8 items in the Admin Panel)
const READY = 'reviewed - ready to import';

/** The template's age-group headers, in AGE_GROUPS order. */
const AGE_HEADERS = ['Shishu (4 & below)', 'Bals/Balikas A (5-7)', 'Bals/Balikas B (8-9)', 'Bals/Balikas C (10-12)', 'Kishors/Kishoris A (13-15)',
  'Kishors/Kishoris B (16-18)', 'Yuvaks/Yuvatis A (19-35)', 'Yuvaks/Yuvatis B (36-55)', 'Vadil (56+)'];

/** Every column of the template, in order: key + header. */
const COLUMNS = [
  { key: 'qno', header: 'Q No.' }, { key: 'status', header: 'Status' }, { key: 'writtenBy', header: 'Written by' },
  { key: 'mode', header: 'Mode' }, { key: 'group', header: 'Quiz group / Topic' },
  ...AGE_GROUPS.map((g, i) => ({ key: `age:${g.key}`, header: AGE_HEADERS[i] })),
  { key: 'difficulty', header: 'Difficulty' }, { key: 'type', header: 'Question type' }, { key: 'useIn', header: 'Use in' },
  { key: 'textEn', header: 'Question (English)' }, { key: 'textGu', header: 'Question (Gujarati)' },
  ...Array.from({ length: OPTIONS }, (_x, i) => [{ key: `o${i + 1}en`, header: `Option ${i + 1} (English)` }, { key: `o${i + 1}gu`, header: `Option ${i + 1} (Gujarati)` }]).flat(),
  { key: 'correct', header: 'Correct answer' }, { key: 'image', header: 'Image file name (optional)' },
  { key: 'explEn', header: 'Explanation (English, optional)' }, { key: 'explGu', header: 'Explanation (Gujarati, optional)' },
  { key: 'notes', header: 'Notes' }, { key: 'check', header: 'Check' },
];
/** Columns a sheet may leave out (information only). */
const OPTIONAL = new Set(['qno', 'writtenBy', 'notes', 'check', 'image', 'explEn', 'explGu']);

/** Header / value matching: lower case, one kind of dash, single spaces, "(optional)" / ", optional" ignored. */
const norm = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[‐-―−]/g, '-')
  .replace(/,\s*optional\b/g, '').replace(/\(\s*optional\s*\)/g, '').replace(/\s+/g, ' ').trim();
/** Age headers are matched by the group name (the range in brackets may be written differently). */
const headerKey = (s) => norm(s).replace(/\s*\([^)]*\)\s*$/, '').trim();
const HEADER_INDEX = new Map(COLUMNS.map((c) => [c.key.startsWith('age:') ? headerKey(c.header) : norm(c.header), c.key]));

const TYPE_WORDS = { multiplechoice: 'multiple_choice', mcq: 'multiple_choice', multiselect: 'multi_select', truefalse: 'true_false', arrangeinorder: 'arrange_order', arrangeorder: 'arrange_order' };
const TYPE_LABELS = { multiple_choice: 'Multiple Choice', multi_select: 'Multi-Select', true_false: 'True / False', arrange_order: 'Arrange in Order' };
const USE_WORDS = { quizzes: 'quizzes', quiz: 'quizzes', games: 'games', game: 'games', both: 'both' };
const YES = new Set(['y', 'yes', 'true', 'x', '✓', '✔', '1']);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** A cell value: trimmed; the apostrophe our CSV export puts before = + - @ is taken off again. */
const cell = (v) => {
  const s = String(v ?? '').normalize('NFC').trim();
  return /^'[=+\-@]/.test(s) ? s.slice(1) : s;
};

/** Finds the header row and maps column index → key. 400 SHEET_COLUMNS_MISSING when template columns are missing. */
function mapHeader(rows) {
  const at = rows.findIndex((r) => r.some((v) => String(v).trim() !== ''));
  if (at < 0) throw badRequest('SHEET_EMPTY', 'The sheet is empty');
  const index = {};
  rows[at].forEach((h, i) => {
    const key = HEADER_INDEX.get(norm(h)) || HEADER_INDEX.get(headerKey(h));
    if (key && index[key] === undefined) index[key] = i;
  });
  const missing = COLUMNS.filter((c) => !OPTIONAL.has(c.key) && index[c.key] === undefined).map((c) => c.header);
  if (missing.length) {
    throw badRequest('SHEET_COLUMNS_MISSING', `The sheet does not match the question template: missing ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}`, { missing });
  }
  return { headerRow: at, index };
}

/** Sheet rows → [{ row (1-based sheet row), values: { key: text } }] for every non-empty data row. */
function sheetRecords(rows) {
  const { headerRow, index } = mapHeader(rows);
  const out = [];
  for (let r = headerRow + 1; r < rows.length; r++) {
    const values = {};
    for (const [key, i] of Object.entries(index)) values[key] = cell(rows[r][i]);
    const filled = Object.entries(values).some(([k, v]) => v !== '' && !['qno', 'check'].includes(k));
    if (filled) out.push({ row: r + 1, values });
  }
  return out;
}

const groupKey = (s) => norm(s);
const textKey = (mode, s) => `${mode}|${norm(s)}`;

/**
 * Validates one record. Returns { row, status: 'ready' | 'error' | 'skipped', reason?, errors, warnings, question?, groupName? }.
 * groups = quiz_groups rows.
 */
function analyseRecord({ row, values: v }, groups) {
  const status = norm(v.status);
  if (status.startsWith('example')) return { row, status: 'skipped', reason: 'example', errors: [], warnings: [] };
  if (status !== READY) {
    return { row, status: 'skipped', reason: 'not_ready', sheetStatus: v.status || '', errors: [], warnings: [] };
  }
  const errors = [];
  const warnings = [];
  const err = (column, message) => errors.push({ column, message });

  const mode = norm(v.mode);
  if (!Q.MODES.includes(mode)) err('Mode', v.mode ? `Mode "${v.mode}" is not Satsang or Sanatan` : 'Choose the mode (Satsang or Sanatan)');
  const type = TYPE_WORDS[norm(v.type).replace(/[^a-z]/g, '')];
  if (!type) err('Question type', v.type ? `Unknown question type "${v.type}" (Multiple Choice, Multi-Select, True / False or Arrange in Order)` : 'Choose the question type');
  const difficulty = norm(v.difficulty);
  if (!Q.DIFFICULTIES.includes(difficulty)) err('Difficulty', v.difficulty ? `Difficulty "${v.difficulty}" is not Easy, Medium or Hard` : 'Choose the difficulty');
  const useIn = USE_WORDS[norm(v.useIn)];
  if (!useIn) err('Use in', v.useIn ? `"Use in" must be Quizzes, Games or Both (not "${v.useIn}")` : 'Choose where it is used (Quizzes, Games or Both)');

  const ageGroups = AGE_GROUPS.filter((g) => YES.has(norm(v[`age:${g.key}`]))).map((g) => g.key);

  const pairs = Array.from({ length: OPTIONS }, (_x, i) => ({ textEn: v[`o${i + 1}en`] || null, textGu: v[`o${i + 1}gu`] || null }));
  let last = -1;
  pairs.forEach((p, i) => { if (p.textEn || p.textGu) last = i; });
  const options = pairs.slice(0, last + 1);
  options.forEach((p, i) => { if (!p.textEn && !p.textGu) err(`Option ${i + 1}`, `Option ${i + 1} is empty but a later option is filled`); });

  // Correct answer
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

  const tooLong = [['textEn', 'Question (English)', Q.MAX.text], ['textGu', 'Question (Gujarati)', Q.MAX.text], ['explEn', 'Explanation (English)', Q.MAX.explanation],
    ['explGu', 'Explanation (Gujarati)', Q.MAX.explanation], ['writtenBy', 'Written by', Q.MAX.writtenBy], ['notes', 'Notes', Q.MAX.notes], ['image', 'Image file name', Q.MAX.imageFileName]];
  for (const [k, label, max] of tooLong) if ((v[k] || '').length > max) err(label, `${label}: use at most ${max} characters`);
  options.forEach((o, i) => {
    if ((o.textEn || '').length > Q.MAX.option || (o.textGu || '').length > Q.MAX.option) err(`Option ${i + 1}`, `Option ${i + 1}: use at most ${Q.MAX.option} characters`);
  });

  // Quiz group (a name in the sheet; a new name becomes a new group on confirm)
  let quizGroupId = null;
  let groupName = null;
  if (v.group && Q.MODES.includes(mode)) {
    const g = groups.find((x) => x.mode === mode && groupKey(x.name_en) === groupKey(v.group));
    if (g) quizGroupId = Number(g.id);
    else if (v.group.length > Q.MAX.groupName) err('Quiz group / Topic', `Quiz group: use at most ${Q.MAX.groupName} characters`);
    else {
      groupName = v.group;
      warnings.push({ column: 'Quiz group / Topic', message: `New ${mode === 'satsang' ? 'Satsang' : 'Sanatan'} quiz group "${v.group}" will be created` });
    }
  }

  if (errors.length || !type || !mode) return { row, status: 'error', errors, warnings };
  const question = Q.normalise({
    mode, quizGroupId, type, textEn: v.textEn, textGu: v.textGu, explanationEn: v.explEn, explanationGu: v.explGu,
    difficulty, useIn, ageGroups, options, writtenBy: v.writtenBy, notes: v.notes, imageFileName: v.image,
  });
  for (const p of Q.structureProblems(question)) err(p.field.startsWith('options') ? 'Options' : 'Question', p.message);
  if (errors.length) return { row, status: 'error', errors, warnings };
  for (const p of Q.publishProblems(question)) warnings.push({ column: null, message: `Before publishing: ${p.message}` });
  return { row, status: 'ready', errors, warnings, question, groupName };
}

/** Validates every record against the current bank (groups, questions already there, repeats inside the sheet). */
async function analyse(records, c) {
  const groups = await c.query('SELECT * FROM quiz_groups');
  const results = records.map((r) => analyseRecord(r, groups));
  const ready = results.filter((r) => r.status === 'ready');
  // The same question twice in the sheet, or already in the bank (matched by mode + English or Gujarati text)
  const keys = (q) => [q.textEn && textKey(q.mode, `en:${q.textEn}`), q.textGu && textKey(q.mode, `gu:${q.textGu}`)].filter(Boolean);
  const existing = new Map();
  if (ready.length) {
    const en = [...new Set(ready.map((r) => r.question.textEn).filter(Boolean))];
    const gu = [...new Set(ready.map((r) => r.question.textGu).filter(Boolean))];
    const rows = await c.query(`SELECT id, mode, text_en, text_gu FROM questions WHERE ${[en.length && 'text_en IN (?)', gu.length && 'text_gu IN (?)'].filter(Boolean).join(' OR ') || '0'}`,
      [en.length && en, gu.length && gu].filter(Boolean));
    for (const q of rows) for (const k of keys({ mode: q.mode, textEn: q.text_en, textGu: q.text_gu })) existing.set(k, Number(q.id));
  }
  const seen = new Map();
  for (const r of ready) {
    const ks = keys(r.question);
    const inBank = ks.map((k) => existing.get(k)).find(Boolean);
    const twice = ks.map((k) => seen.get(k)).find(Boolean);
    if (inBank) Object.assign(r, { status: 'skipped', reason: 'already_in_bank', questionId: inBank });
    else if (twice) Object.assign(r, { status: 'error', errors: [{ column: 'Question', message: `The same question as row ${twice}` }] });
    else ks.forEach((k) => seen.set(k, r.row));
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
      ...(r.question ? { question: { mode: r.question.mode, type: r.question.type, text: { en: r.question.textEn, gu: r.question.textGu },
        quizGroup: r.groupName || null, quizGroupId: r.question.quizGroupId, ageGroups: r.question.ageGroups, options: r.question.options.length } } : {}),
    })),
  };
}

// ---------------------------------------------------------------- export

/** One question (hydrated) → the template's cells. */
function exportCells(h) {
  const { row: r, q, group } = h;
  const opts = q.type === 'arrange_order' ? [...q.options].sort((a, b) => a.correctPosition - b.correctPosition) : q.options;
  let correct;
  if (q.type === 'arrange_order') correct = 'IN ORDER';
  else correct = opts.map((o, i) => (o.isCorrect ? i + 1 : null)).filter(Boolean).join(',');
  const problems = Q.publishProblems(q);
  const check = opts.length > OPTIONS ? `Has ${opts.length} items: only ${OPTIONS} fit in the sheet` : problems.length ? problems[0].message : 'OK';
  const values = {
    qno: r.id, status: r.status === 'archived' ? 'Archived' : 'Reviewed - ready to import', writtenBy: r.written_by, mode: cap(r.mode),
    group: group ? group.name_en : '', difficulty: cap(r.difficulty), type: TYPE_LABELS[r.question_type], useIn: cap(r.use_in),
    textEn: r.text_en, textGu: r.text_gu, correct, image: r.image_file_name, explEn: r.explanation_en, explGu: r.explanation_gu, notes: r.notes, check,
  };
  for (const g of AGE_GROUPS) values[`age:${g.key}`] = q.ageGroups.includes(g.key) ? 'Y' : '';
  opts.slice(0, OPTIONS).forEach((o, i) => { values[`o${i + 1}en`] = o.textEn; values[`o${i + 1}gu`] = o.textGu; });
  return COLUMNS.map((c) => values[c.key] ?? '');
}

/** The CSV file: the template's header + one row per question; UTF-8 BOM (Excel shows Gujarati), CRLF. */
function toCsv(hydrated) {
  const lines = [COLUMNS.map((c) => c.header), ...hydrated.map(exportCells)];
  return '﻿' + lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

module.exports = { COLUMNS, OPTIONS, AGE_HEADERS, READY, mapHeader, sheetRecords, analyse, analyseRecord, report, exportCells, toCsv };
