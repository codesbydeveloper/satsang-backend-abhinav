const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const sharp = require('sharp');
const { z } = require('zod');
const { query } = require('../db');
const { questionLimits } = require('../config');
const { ApiError, badRequest, notFound } = require('./errors');
const { AGE_GROUPS, AGE_GROUP_KEYS } = require('./ageGroup');
const { storeFile, removeFile, fileUrl } = require('./music');

// Question Bank (Milestone 3, chunk 3.1A, contract 6.5): one shared bank for Quizzes, Bhakti Blast, Cricket Quest,
// Daily Challenges and Puzzles. This file holds the rules (per type, publishing), the writes and the views. Routes:
// src/routes/admin/questions.js (Admin Panel), src/routes/questions.js (app). Sheet import: src/utils/questionImport.js.

const MODES = ['sanatan', 'satsang'];
const TYPES = ['multiple_choice', 'multi_select', 'true_false', 'arrange_order'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const USE_IN = ['quizzes', 'games', 'both'];
const STATUSES = ['draft', 'published', 'archived'];
const GROUP_TYPES = ['sabha_range', 'topic'];
const MIN_PUBLISHED = 20;   // counts below this get warning: true
const OPTION_LIMITS = { multiple_choice: [2, 6], multi_select: [2, 6], true_false: [2, 2], arrange_order: [2, 8] };
const MAX = { text: questionLimits.QUESTION_MAX, option: questionLimits.OPTION_MAX, explanation: 2000, writtenBy: 100, notes: 1000, imageFileName: 255, groupName: 100 };
const IMAGE_MAX_MB = 5;
const IMAGE_MAX_SIDE = 4096;

/** The client's starting groups (migration 027; tests put them back). */
const DEFAULT_GROUPS = [
  ['satsang', 'Sabha 1-10'], ['satsang', 'Sabha 11-20'], ['satsang', 'Sabha 21-30'], ['satsang', 'Sabha 31-40'], ['satsang', 'Sabha 41-50'],
  ['sanatan', 'Bhagavad Gita'], ['sanatan', 'Ramayana'], ['sanatan', 'Mahabharata'], ['sanatan', 'Festivals'], ['sanatan', 'Avatars'],
  ['sanatan', 'Vedas & Upanishads'], ['sanatan', 'General Sanatan'],
];
const defaultGroupType = (mode) => (mode === 'satsang' ? 'sabha_range' : 'topic');

// ---------------------------------------------------------------- input

/** Trimmed NFC text; '' → null. */
const clean = (v) => {
  if (v == null) return null;
  const s = String(v).normalize('NFC').trim();
  return s === '' ? null : s;
};
/** Characters as the limits count them: Unicode code points of the trimmed NFC text (not bytes, not UTF-16 units). */
const textLength = (s) => [...(clean(s) || '')].length;
const text = (max, message = `Use at most ${max} characters`) => z.string().max(max * 2, message).transform(clean).refine((s) => s == null || s.length <= max, message)
  .refine((s) => s == null || !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s), 'No control characters').nullable();

// Question and option texts: the real limit is in lengthProblems (a clear message per field); this only stops huge bodies.
const limitedText = (max) => text(5000, `Use at most ${max} characters`);

const optionSchema = z.object({
  textEn: limitedText(MAX.option).optional(),
  textGu: limitedText(MAX.option).optional(),
  isCorrect: z.boolean().optional(),
  correctPosition: z.number().int().min(1).max(8).nullable().optional(),
});

const MAX_GROUPS = 20;   // quiz groups per question

/**
 * Every field of a question (create). PATCH uses .partial().
 * modes / quizGroupIds: one question can be in both modes and several groups (migration 034). mode / quizGroupId are
 * the older single-value fields, still accepted (= modes [mode] / quizGroupIds [quizGroupId]); the plural wins.
 */
const questionFields = {
  mode: z.enum(MODES).optional(),
  modes: z.array(z.enum(MODES)).min(1, 'Choose at least one mode').max(MODES.length).optional(),
  quizGroupId: z.number().int().positive().nullable().optional(),
  quizGroupIds: z.array(z.number().int().positive()).max(MAX_GROUPS).optional(),
  type: z.enum(TYPES),
  textEn: limitedText(MAX.text).optional(),
  textGu: limitedText(MAX.text).optional(),
  explanationEn: text(MAX.explanation).optional(),
  explanationGu: text(MAX.explanation).optional(),
  difficulty: z.enum(DIFFICULTIES),
  useIn: z.enum(USE_IN).optional(),
  ageGroups: z.array(z.enum(AGE_GROUP_KEYS)).max(AGE_GROUP_KEYS.length).optional(),
  options: z.array(optionSchema).max(8),
  writtenBy: text(MAX.writtenBy).optional(),
  notes: text(MAX.notes).optional(),
  imageFileName: text(MAX.imageFileName).optional(),
};
const createSchema = z.object(questionFields).refine((b) => b.mode || b.modes, { path: ['modes'], message: 'Choose at least one mode' });
const patchSchema = z.object(questionFields).partial().refine((b) => Object.keys(b).length > 0, 'Send at least one field');

/** Modes in a fixed order (MODES), without repeats. */
const sortModes = (modes) => MODES.filter((m) => (modes || []).includes(m));
/** The modes / group ids of a question body: the plural fields, else the older single ones. */
const modesOf = (q) => sortModes(q.modes?.length ? q.modes : q.mode ? [q.mode] : []);
const groupIdsOf = (q) => [...new Set((q.quizGroupIds ?? (q.quizGroupId != null ? [q.quizGroupId] : [])).map(Number))];

/**
 * PATCH body over the current question: an older single field sent alone (mode / quizGroupId) replaces the whole list,
 * as it did before questions could have several.
 */
function mergePatch(current, body) {
  const merged = { ...current, ...body };
  if (body.mode !== undefined && body.modes === undefined) merged.modes = [body.mode];
  if (body.quizGroupId !== undefined && body.quizGroupIds === undefined) merged.quizGroupIds = body.quizGroupId == null ? [] : [body.quizGroupId];
  return merged;
}

/**
 * A question as the rules see it (camelCase; options in author order). modes / quizGroupIds are the lists; mode and
 * quizGroupId are their first values (also written to questions.mode / quiz_group_id for older code).
 */
const normalise = (q) => {
  const modes = modesOf(q);
  const quizGroupIds = groupIdsOf(q);
  return normaliseRest(q, { modes, mode: modes[0] ?? null, quizGroupIds, quizGroupId: quizGroupIds[0] ?? null });
};
const normaliseRest = (q, ids) => ({
  ...ids, type: q.type,
  textEn: clean(q.textEn), textGu: clean(q.textGu), explanationEn: clean(q.explanationEn), explanationGu: clean(q.explanationGu),
  difficulty: q.difficulty, useIn: q.useIn || 'both',
  ageGroups: [...new Set(q.ageGroups || [])].sort((a, b) => AGE_GROUP_KEYS.indexOf(a) - AGE_GROUP_KEYS.indexOf(b)),
  options: (q.options || []).map((o) => ({
    textEn: clean(o.textEn), textGu: clean(o.textGu),
    isCorrect: q.type === 'arrange_order' ? false : !!o.isCorrect,
    correctPosition: q.type === 'arrange_order' ? (o.correctPosition ?? null) : null,
  })),
  writtenBy: clean(q.writtenBy), notes: clean(q.notes), imageFileName: clean(q.imageFileName),
  imagePath: q.imagePath ?? null,
});

/**
 * Arrange-in-order questions may leave out every correctPosition: the options are then in the correct order.
 * Returns the question with positions filled in that case.
 */
function fillPositions(q) {
  if (q.type !== 'arrange_order' || q.options.some((o) => o.correctPosition != null)) return q;
  return { ...q, options: q.options.map((o, i) => ({ ...o, correctPosition: i + 1 })) };
}

// ---------------------------------------------------------------- rules

const TYPE_LABEL = { multiple_choice: 'A multiple choice question', multi_select: 'A multi-select question', true_false: 'A true / false question', arrange_order: 'An arrange-in-order question' };

/** "Gujarati option 3 is 82 characters (max 75)", or null when the text fits. */
function lengthProblem(value, max, what) {
  const n = textLength(value);
  return n > max ? `${what} is ${n} characters (max ${max})` : null;
}
/**
 * Question and option texts over the limits: [{ field, message }]. Part of the rules of every save and publish. Questions
 * saved before the limits (16 Dec 2026) stay as they are and playable; editing, publishing or copying one needs shorter
 * texts (npm run check:question-lengths lists them).
 */
function lengthProblems(q) {
  return [
    ['textEn', q.textEn, MAX.text, 'English question'], ['textGu', q.textGu, MAX.text, 'Gujarati question'],
    ...q.options.flatMap((o, i) => [[`options.${i}.textEn`, o.textEn, MAX.option, `English option ${i + 1}`], [`options.${i}.textGu`, o.textGu, MAX.option, `Gujarati option ${i + 1}`]]),
  ].map(([field, value, max, what]) => ({ field, message: lengthProblem(value, max, what) })).filter((p) => p.message);
}

/** The per-type rules and the text lengths (checked on every save, draft too): [{ field, message }]. */
function structureProblems(q) {
  const out = [];
  const add = (field, message) => out.push({ field, message });
  if (!q.modes || !q.modes.length) add('modes', 'Choose at least one mode (Satsang, Sanatan or both)');
  if (!q.textEn && !q.textGu) add('text', 'Write the question (English or Gujarati)');
  const n = q.options.length;
  const [min, max] = OPTION_LIMITS[q.type];
  if (n < min || n > max) {
    add('options', q.type === 'true_false' ? 'A true / false question has exactly 2 options'
      : `${TYPE_LABEL[q.type]} needs ${min} to ${max} options; this one has ${n}`);
  }
  q.options.forEach((o, i) => { if (!o.textEn && !o.textGu) add(`options.${i}`, `Option ${i + 1} has no text`); });
  const correct = q.options.filter((o) => o.isCorrect).length;
  if (q.type === 'multiple_choice' && correct !== 1) add('options', `Mark exactly 1 correct option (now ${correct})`);
  if (q.type === 'true_false' && correct !== 1) add('options', 'Mark exactly 1 option (True or False) as correct');
  if (q.type === 'multi_select' && correct < 1) add('options', 'Mark at least 1 correct option');
  if (q.type === 'arrange_order') {
    const pos = q.options.map((o) => o.correctPosition);
    const want = q.options.map((_o, i) => i + 1);
    if (pos.some((p) => p == null) || [...pos].sort((a, b) => a - b).join() !== want.join()) {
      add('options', `Give every item a unique correct position from 1 to ${n}`);
    }
  }
  return [...out, ...lengthProblems(q)];
}

/** What still stops publishing (on top of the type rules): English + Gujarati everywhere, ≥ 1 age group, the picture. */
function publishProblems(q) {
  const out = structureProblems(q);
  const add = (field, message) => out.push({ field, message });
  if (!q.textEn) add('textEn', 'Add the English question');
  if (!q.textGu) add('textGu', 'Add the Gujarati question');
  q.options.forEach((o, i) => {
    if (!o.textEn && o.textGu) add(`options.${i}.textEn`, `Add the English text of option ${i + 1}`);
    if (!o.textGu && o.textEn) add(`options.${i}.textGu`, `Add the Gujarati text of option ${i + 1}`);
  });
  if (!q.ageGroups.length) add('ageGroups', 'Choose at least 1 age group');
  if (q.imageFileName && !q.imagePath) add('image', `Upload the picture "${q.imageFileName}" first`);
  return out;
}

const languages = (q) => ({
  en: !!q.textEn && q.options.every((o) => !!o.textEn),
  gu: !!q.textGu && q.options.every((o) => !!o.textGu),
});

// ---------------------------------------------------------------- reads

/** A question with its options, age groups, group and stats, as the rules see it + the raw row. */
async function loadQuestion(id, q = query, { lock = false } = {}) {
  const row = (await q(`SELECT * FROM questions WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]))[0];
  if (!row) throw notFound('QUESTION_NOT_FOUND', 'Question not found');
  return (await hydrate([row], q))[0];
}

/** Rows of questions → full objects (one query per related table). */
async function hydrate(rows, q = query) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const opts = await q('SELECT * FROM question_options WHERE question_id IN (?) ORDER BY question_id, sort_order, id', [ids]);
  const ages = await q('SELECT * FROM question_age_groups WHERE question_id IN (?)', [ids]);
  const stats = await q('SELECT * FROM question_stats WHERE question_id IN (?)', [ids]);
  const links = await q('SELECT * FROM question_quiz_groups WHERE question_id IN (?) ORDER BY question_id, sort_order, quiz_group_id', [ids]);
  const groupIds = [...new Set(links.map((l) => l.quiz_group_id))];
  const groups = groupIds.length ? await q('SELECT * FROM quiz_groups WHERE id IN (?)', [groupIds]) : [];
  return rows.map((r) => {
    const options = opts.filter((o) => o.question_id === r.id);
    const ageGroups = ages.filter((a) => a.question_id === r.id).map((a) => a.age_group)
      .sort((a, b) => AGE_GROUP_KEYS.indexOf(a) - AGE_GROUP_KEYS.indexOf(b));
    const mine = links.filter((l) => l.question_id === r.id).map((l) => groups.find((g) => g.id === l.quiz_group_id)).filter(Boolean);
    const modes = sortModes(String(r.modes || r.mode || '').split(','));
    return {
      row: r, options, groups: mine, group: mine[0] || null,
      stats: stats.find((s) => s.question_id === r.id) || null,
      q: {
        modes, mode: modes[0] ?? null, quizGroupIds: mine.map((g) => Number(g.id)), quizGroupId: mine[0] ? Number(mine[0].id) : null,
        type: r.question_type, textEn: r.text_en, textGu: r.text_gu,
        explanationEn: r.explanation_en, explanationGu: r.explanation_gu, difficulty: r.difficulty, useIn: r.use_in, ageGroups,
        options: options.map((o) => ({ id: Number(o.id), textEn: o.text_en, textGu: o.text_gu, isCorrect: !!o.is_correct,
          correctPosition: o.correct_position == null ? null : Number(o.correct_position) })),
        writtenBy: r.written_by, notes: r.notes, imageFileName: r.image_file_name, imagePath: r.image_path,
      },
    };
  });
}

/** Every question over the limits: [{ id, status, modes, sample, problems: [{ field, message }], text }] (check:question-lengths). */
async function longQuestions() {
  const all = await hydrate(await query('SELECT * FROM questions ORDER BY id'));
  return all.map(({ row, q }) => ({ id: Number(row.id), status: row.status, modes: q.modes, sample: !!row.is_sample, problems: lengthProblems(q), text: q.textEn || q.textGu }))
    .filter((x) => x.problems.length);
}

// ---------------------------------------------------------------- views

const bi = (en, gu) => ({ en: en ?? null, gu: gu ?? null });
const imageView = (r) => (r.image_path ? { url: fileUrl(r.image_path), version: r.image_sha256.slice(0, 16), width: Number(r.image_width), height: Number(r.image_height) } : null);
const groupView = (g) => (g ? { id: Number(g.id), mode: g.mode, name: bi(g.name_en, g.name_gu), type: g.group_type } : null);

/** The Admin Panel's view: everything, correct answers included, plus what still stops publishing. */
function adminView(h) {
  const { row: r, q, group, groups, stats } = h;
  const answered = stats ? Number(stats.times_answered) : 0;
  const right = stats ? Number(stats.times_correct) : 0;
  return {
    id: Number(r.id), modes: q.modes, quizGroups: groups.map(groupView),
    mode: q.mode, quizGroup: groupView(group),   // older single-value fields: the first mode / group
    type: r.question_type, status: r.status,
    text: bi(r.text_en, r.text_gu), explanation: bi(r.explanation_en, r.explanation_gu),
    difficulty: r.difficulty, useIn: r.use_in, ageGroups: q.ageGroups,
    options: q.options.map((o, i) => ({ id: o.id, text: bi(o.textEn, o.textGu), isCorrect: o.isCorrect, correctPosition: o.correctPosition, sortOrder: i + 1 })),
    languages: { en: !!r.has_en, gu: !!r.has_gu },
    image: imageView(r), imageFileName: r.image_file_name ?? null,
    writtenBy: r.written_by ?? null, notes: r.notes ?? null, sample: !!r.is_sample,
    publishProblems: publishProblems(q),
    stats: { timesAnswered: answered, timesCorrect: right, correctRate: answered ? Math.round((right / answered) * 1000) / 1000 : null },
    createdBy: r.created_by == null ? null : Number(r.created_by), createdAt: r.created_at,
    updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at, publishedAt: r.published_at,
  };
}

const shuffle = (a) => {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
};

/**
 * What the app gets BEFORE answering: never isCorrect, correctPosition, the author's order of an arrange question or
 * the explanation (it gives the answer away). Arrange items come shuffled (never in the correct order).
 */
function appView(h) {
  const { row: r, q, group, groups } = h;
  let options = q.options;
  if (q.type === 'arrange_order' && options.length > 1) {
    const right = [...options].sort((a, b) => a.correctPosition - b.correctPosition).map((o) => o.id).join();
    do options = shuffle(q.options); while (options.map((o) => o.id).join() === right);
  }
  return {
    id: Number(r.id), modes: q.modes, quizGroups: groups.map(groupView),
    mode: q.mode, quizGroup: groupView(group),   // older single-value fields: the first mode / group
    type: r.question_type, difficulty: r.difficulty,
    text: bi(r.text_en, r.text_gu), image: imageView(r),
    options: options.map((o) => ({ id: o.id, text: bi(o.textEn, o.textGu) })),
  };
}

/** The right answer as option ids: one / several (author order) / every id in the correct order. */
const correctIds = (q) => (q.type === 'arrange_order'
  ? [...q.options].sort((a, b) => a.correctPosition - b.correctPosition).map((o) => o.id)
  : q.options.filter((o) => o.isCorrect).map((o) => o.id));

/** Is `given` (option ids) right? MC / true-false: the one correct id; multi-select: the same set; arrange: the same order. */
function isRight(q, given) {
  const want = correctIds(q);
  if (q.type === 'arrange_order') return given.length === want.length && given.every((id, i) => id === want[i]);
  if (q.type === 'multi_select') return given.length === want.length && new Set(given).size === given.length && given.every((id) => want.includes(id));
  return given.length === 1 && given[0] === want[0];
}

// ---------------------------------------------------------------- writes

/** Inserts / replaces the options and age groups of question `id` (inside a transaction). */
async function writeChildren(c, id, q) {
  await c.query('DELETE FROM question_options WHERE question_id = ?', [id]);
  await c.query('DELETE FROM question_age_groups WHERE question_id = ?', [id]);
  // Arrange items are inserted in random order, so their ids never give the correct order away.
  const order = q.type === 'arrange_order' ? shuffle(q.options.map((_o, i) => i)) : q.options.map((_o, i) => i);
  for (const i of order) {
    const o = q.options[i];
    await c.query('INSERT INTO question_options (question_id, text_en, text_gu, is_correct, correct_position, sort_order) VALUES (?,?,?,?,?,?)',
      [id, o.textEn, o.textGu, o.isCorrect ? 1 : 0, o.correctPosition, i + 1]);
  }
  for (const g of q.ageGroups) await c.query('INSERT INTO question_age_groups (question_id, age_group) VALUES (?,?)', [id, g]);
  await c.query('DELETE FROM question_quiz_groups WHERE question_id = ?', [id]);
  for (const [i, g] of (q.quizGroupIds || []).entries()) {
    await c.query('INSERT INTO question_quiz_groups (question_id, quiz_group_id, sort_order) VALUES (?,?,?)', [id, g, i + 1]);
  }
}

const columns = (q) => {
  const l = languages(q);
  return {
    // mode / quiz_group_id: the first mode / group, for older code (migration 034); modes + question_quiz_groups are read
    mode: q.mode, modes: q.modes.join(','), quiz_group_id: q.quizGroupId, question_type: q.type, text_en: q.textEn, text_gu: q.textGu,
    explanation_en: q.explanationEn, explanation_gu: q.explanationGu, difficulty: q.difficulty, use_in: q.useIn,
    has_en: l.en ? 1 : 0, has_gu: l.gu ? 1 : 0, written_by: q.writtenBy, notes: q.notes, image_file_name: q.imageFileName,
  };
};

const modeLabel = (m) => (m === 'satsang' ? 'Satsang' : 'Sanatan');

/** Checks that every quiz group exists and belongs to one of the question's modes. Returns the groups. */
async function checkGroups(c, q) {
  const ids = q.quizGroupIds || [];
  if (!ids.length) return [];
  const rows = await c.query('SELECT * FROM quiz_groups WHERE id IN (?)', [ids]);
  const missing = ids.find((id) => !rows.some((g) => Number(g.id) === id));
  if (missing !== undefined) throw badRequest('QUIZ_GROUP_NOT_FOUND', `Quiz group ${missing} does not exist`);
  const wrong = rows.find((g) => !q.modes.includes(g.mode));
  if (wrong) {
    throw badRequest('QUIZ_GROUP_MODE_MISMATCH', `Quiz group "${wrong.name_en}" belongs to ${modeLabel(wrong.mode)} mode: add ${modeLabel(wrong.mode)} to the question's modes or choose another group`);
  }
  return ids.map((id) => rows.find((g) => Number(g.id) === id));
}
const checkGroup = checkGroups;   // older name

/** Inserts a validated question (normalised) inside transaction `c`; returns its id. */
async function insertQuestion(c, q, { adminId = null, status = 'draft', sample = false } = {}) {
  const cols = { ...columns(q), status, is_sample: sample ? 1 : 0, created_by: adminId, image_path: q.imagePath ?? null };
  if (q.image) Object.assign(cols, { image_path: q.image.path, image_sha256: q.image.sha256, image_width: q.image.width, image_height: q.image.height });
  const keys = Object.keys(cols);
  const r = await c.query(`INSERT INTO questions (${keys.join(', ')}, created_at${status === 'published' ? ', published_at' : ''})
    VALUES (${keys.map(() => '?').join(', ')}, UTC_TIMESTAMP()${status === 'published' ? ', UTC_TIMESTAMP()' : ''})`, keys.map((k) => cols[k]));
  await writeChildren(c, r.insertId, q);
  return Number(r.insertId);
}

async function updateQuestion(c, id, q, adminId) {
  const cols = columns(q);
  const keys = Object.keys(cols);
  await c.query(`UPDATE questions SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map((k) => cols[k]), adminId, id]);
  await writeChildren(c, id, q);
}

/** Throws 400 QUESTION_INVALID with the type-rule and length problems, or QUESTION_NOT_PUBLISHABLE when `published`. */
function assertValid(q, { published = false } = {}) {
  const s = structureProblems(q);
  if (s.length) throw badRequest('QUESTION_INVALID', s[0].message, s);
  if (published) {
    const p = publishProblems(q);
    if (p.length) throw badRequest('QUESTION_NOT_PUBLISHABLE', p[0].message, p);
  }
}

// ---------------------------------------------------------------- images

const IMAGE_TYPES = { png: ['image/png'], jpg: ['image/jpeg', 'image/jpg', 'image/pjpeg'], jpeg: ['image/jpeg', 'image/jpg', 'image/pjpeg'] };

/** multer: one field "file", ≤ 5 MB. */
const uploadImage = (req, res, next) => {
  multer({ storage: multer.memoryStorage(), limits: { fileSize: IMAGE_MAX_MB * 1024 * 1024, files: 1, fields: 10, fieldSize: 2000 } })
    .single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'FILE_TOO_LARGE', `The file is larger than ${IMAGE_MAX_MB} MB`));
      if (err instanceof multer.MulterError) return next(badRequest('UPLOAD_INVALID', 'Send one file in the form field "file"'));
      return next(err);
    });
};

/** A PNG or JPEG picture for a question, or a puzzle (folder 'puzzles'): ≤ 5 MB, ≤ 4096 px a side. Stored under MEDIA_DIR/<folder>. */
async function inspectImage(file, folder = 'questions') {
  if (!file || !file.buffer || !file.buffer.length) throw badRequest('FILE_REQUIRED', 'Choose a PNG or JPEG picture (form field "file")');
  const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
  const declared = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (!IMAGE_TYPES[ext] || !IMAGE_TYPES[ext].includes(declared)) {
    throw badRequest('FILE_TYPE_NOT_ALLOWED', 'Only PNG or JPEG pictures can be uploaded', { extension: ext || null, type: declared || null, allowed: ['png', 'jpg'] });
  }
  let meta;
  try { meta = await sharp(file.buffer).metadata(); } catch { /* unreadable */ }
  if (!meta || !['png', 'jpeg'].includes(meta.format) || !meta.width || !meta.height) throw badRequest('IMAGE_INVALID', 'This file is not a valid PNG or JPEG picture');
  if (meta.width > IMAGE_MAX_SIDE || meta.height > IMAGE_MAX_SIDE) {
    throw badRequest('IMAGE_TOO_LARGE', `The picture can be at most ${IMAGE_MAX_SIDE}×${IMAGE_MAX_SIDE} pixels; this one is ${meta.width}×${meta.height}`);
  }
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const extOut = meta.format === 'png' ? 'png' : 'jpg';
  const rel = await storeFile(folder, { ext: extOut, sha256, buffer: file.buffer });
  return { path: rel, sha256, width: meta.width, height: meta.height, size: file.buffer.length, fileName: String(file.originalname || '').slice(0, MAX.imageFileName) };
}

/** Removes a picture file no question uses any more (duplicated questions share it). */
async function removeImageIfUnused(rel) {
  if (!rel) return;
  const n = Number((await query('SELECT COUNT(*) AS n FROM questions WHERE image_path = ?', [rel]))[0].n);
  if (!n) await removeFile(rel);
}

// ---------------------------------------------------------------- counts

/**
 * Published questions per mode, per mode × age group, per mode × quiz group (and quiz group × age group).
 * warning = fewer than MIN_PUBLISHED. useIn 'quizzes' / 'games' counts questions usable there ('both' included).
 */
async function counts({ useIn = null } = {}) {
  const where = ["q.status = 'published'"];
  const params = [];
  if (useIn) { where.push("q.use_in IN (?, 'both')"); params.push(useIn); }
  const W = where.join(' AND ');
  // A question in both modes counts in each mode; a question in several groups counts in each group.
  const M = `JOIN (${MODES.map(() => 'SELECT ? AS m').join(' UNION ALL ')}) mm ON FIND_IN_SET(mm.m, q.modes)`;
  const byMode = await query(`SELECT mm.m AS mode, COUNT(*) AS n FROM questions q ${M} WHERE ${W} GROUP BY mm.m`, [...MODES, ...params]);
  const byAge = await query(`SELECT mm.m AS mode, a.age_group, COUNT(*) AS n FROM questions q ${M} JOIN question_age_groups a ON a.question_id = q.id
    WHERE ${W} GROUP BY mm.m, a.age_group`, [...MODES, ...params]);
  const byGroup = await query(`SELECT qg.quiz_group_id, COUNT(*) AS n FROM questions q JOIN question_quiz_groups qg ON qg.question_id = q.id
    WHERE ${W} GROUP BY qg.quiz_group_id`, params);
  const byGroupAge = await query(`SELECT qg.quiz_group_id, a.age_group, COUNT(*) AS n FROM questions q JOIN question_quiz_groups qg ON qg.question_id = q.id
    JOIN question_age_groups a ON a.question_id = q.id WHERE ${W} GROUP BY qg.quiz_group_id, a.age_group`, params);
  // "without a group" in a mode = in that mode but in no group of that mode
  const noGroup = await query(`SELECT mm.m AS mode, COUNT(*) AS n FROM questions q ${M} WHERE ${W} AND NOT EXISTS (
    SELECT 1 FROM question_quiz_groups qg JOIN quiz_groups g ON g.id = qg.quiz_group_id WHERE qg.question_id = q.id AND g.mode = mm.m) GROUP BY mm.m`, [...MODES, ...params]);
  const groups = await query('SELECT * FROM quiz_groups ORDER BY mode, sort_order, id');
  const cell = (n) => ({ published: Number(n || 0), warning: Number(n || 0) < MIN_PUBLISHED });
  const find = (rows, pred) => rows.find(pred)?.n;
  return {
    threshold: MIN_PUBLISHED, useIn: useIn || 'all',
    modes: MODES.map((mode) => ({
      mode, ...cell(find(byMode, (r) => r.mode === mode)),
      ageGroups: AGE_GROUPS.map((g) => ({ key: g.key, label: g.label, ...cell(find(byAge, (r) => r.mode === mode && r.age_group === g.key)) })),
      quizGroups: groups.filter((g) => g.mode === mode).map((g) => ({
        id: Number(g.id), name: bi(g.name_en, g.name_gu), active: !!g.is_active, ...cell(find(byGroup, (r) => r.quiz_group_id === g.id)),
        ageGroups: AGE_GROUPS.map((a) => ({ key: a.key, ...cell(find(byGroupAge, (r) => r.quiz_group_id === g.id && r.age_group === a.key)) })),
      })),
      withoutGroup: Number(find(noGroup, (r) => r.mode === mode) || 0),
    })),
  };
}

module.exports = {
  MODES, TYPES, DIFFICULTIES, USE_IN, STATUSES, GROUP_TYPES, MIN_PUBLISHED, OPTION_LIMITS, MAX, DEFAULT_GROUPS, IMAGE_MAX_MB,
  MAX_GROUPS, defaultGroupType, clean, createSchema, patchSchema, normalise, mergePatch, sortModes, modeLabel, checkGroups, fillPositions, textLength, lengthProblem, lengthProblems, longQuestions, structureProblems, publishProblems, languages,
  loadQuestion, hydrate, adminView, appView, groupView, correctIds, isRight, insertQuestion, updateQuestion, checkGroup, assertValid,
  uploadImage, inspectImage, removeImageIfUnused, counts, shuffle,
};
