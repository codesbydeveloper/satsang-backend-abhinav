const { z } = require('zod');
const { query } = require('../db');
const { badRequest, notFound } = require('./errors');
const { AGE_GROUP_KEYS } = require('./ageGroup');
const { fileUrl, removeFile } = require('./music');

// Puzzles (Milestone 3, contract 6.6): the rules per puzzle type, the reads and the views. Playing: services/puzzles.js.
// Routes: src/routes/puzzles.js (app), src/routes/admin/puzzles.js (Admin Panel).

const TYPES = ['word_search', 'guess_difference', 'jigsaw'];
const COMING_SOON = ['connect_dots', 'coloring', 'crossword'];
const STATUSES = ['draft', 'published'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];   // set by the admin; only Jigsaw plays differently (piecesFor)
const DEFAULT_DIFFICULTY = 'medium';
const MAX = { title: 100, word: 60, hint: 200 };
const WORDS = { min: 5, max: 20 };          // per language (min: to publish; the same rules as the Admin Panel's src/puzzles.js)
const LETTERS = { min: 2, max: 12 };        // per word

const clean = (v) => (v == null ? null : String(v).normalize('NFC').trim() || null);
const text = (max) => z.string().max(max * 2).transform(clean).refine((s) => s == null || s.length <= max, `Use at most ${max} characters`).nullable();

// ---------------------------------------------------------------- letters

const segmenter = new Intl.Segmenter('gu', { granularity: 'grapheme' });
const ENDS_WITH_VIRAMA = /્‍?$/;          // Gujarati halant: joins the next consonant into one letter (સ્ + વા = સ્વા)
const GUJARATI_CONSONANT = /^[ક-હૹ]/;

/**
 * A word as the letters of a Word Search grid, one per cell: spaces, hyphens and apostrophes left out, Latin in capitals.
 * Gujarati letters stay whole: vowel signs and conjuncts are one letter (સ્વામી → સ્વા, મી). Some ICU versions split
 * conjuncts after the halant, so they are joined here whatever the Node version.
 */
function lettersOf(word) {
  const out = [];
  for (const { segment } of segmenter.segment(String(word).normalize('NFC').replace(/[\s'’-]/g, ''))) {
    const last = out.length - 1;
    if (last >= 0 && ENDS_WITH_VIRAMA.test(out[last]) && GUJARATI_CONSONANT.test(segment)) out[last] += segment;
    else out.push(segment);
  }
  return out.map((l) => l.toUpperCase());
}
/** Two spellings of the same grid word have the same key. */
const wordKey = (word) => lettersOf(word).join('');

// ---------------------------------------------------------------- Word Search

const SCRIPT = {
  en: { ok: /^\p{Script=Latin}[\p{Script=Latin}\p{M}'’-]*$/u, name: 'English' },
  gu: { ok: /^(?=\p{L})[\p{Script=Gujarati}‌‍-]+$/u, name: 'Gujarati' },
};
const LISTS = [['wordsEn', 'en'], ['wordsGu', 'gu']];
const wordList = z.array(z.object({
  word: z.string().max(MAX.word * 2).transform((s) => clean(s) || '').refine((s) => s && s.length <= MAX.word, `Write a word of at most ${MAX.word} characters`),
  hint: text(MAX.hint).optional().transform((h) => h ?? null),
})).max(WORDS.max);

const wordSearch = {
  contentSchema: z.object({ wordsEn: wordList.default([]), wordsGu: wordList.default([]) }).superRefine((c, ctx) => {
    for (const [key, lang] of LISTS) {
      const seen = new Set();
      c[key].forEach(({ word }, i) => {
        const { name } = SCRIPT[lang];
        const add = (code, message) => ctx.addIssue({ code: 'custom', path: [key, i, 'word'], message: `${name}: "${word}" ${message}`, params: { code } });
        if (/\s/.test(word)) { add('WORD_HAS_SPACE', 'has a space: use one word'); return; }
        if (!SCRIPT[lang].ok.test(word)) { add('WORD_WRONG_SCRIPT', `must be written in ${name} letters`); return; }
        const n = lettersOf(word).length;
        if (n < LETTERS.min || n > LETTERS.max) add('WORD_LENGTH_INVALID', `must have ${LETTERS.min} to ${LETTERS.max} letters (now ${n})`);
        if (seen.has(wordKey(word))) add('DUPLICATE_WORD', 'is in the list twice');
        seen.add(wordKey(word));
      });
    }
  }),
  publishProblems(c) {
    const out = [];
    for (const [key, lang] of LISTS) {
      if (c[key].length < WORDS.min) out.push({ field: `content.${key}`, code: 'NOT_ENOUGH_WORDS', message: `Add at least ${WORDS.min} ${SCRIPT[lang].name} words (now ${c[key].length})` });
    }
    return out;
  },
  /** What the app plays with: the words in `language`, or in the other language when there are none. */
  play(c, language) {
    const lists = { en: c.wordsEn, gu: c.wordsGu };
    const other = language === 'gu' ? 'en' : 'gu';
    const lang = lists[language].length ? language : other;
    return { language: lang, words: lists[lang].map(({ word, hint }) => ({ word, letters: lettersOf(word), hint: hint ?? null })) };
  },
  /** Throws unless every word of the session was found. */
  check(played, result) {
    const want = new Set(played.words.map((w) => w.letters.join('')));
    const found = new Set();
    for (const w of result.foundWords || []) {
      const key = wordKey(w);
      if (!want.has(key)) throw badRequest('WORD_NOT_IN_PUZZLE', 'A found word is not part of this puzzle', { word: w });
      found.add(key);
    }
    if (found.size < want.size) throw badRequest('PUZZLE_NOT_COMPLETE', 'Not every word was found', { found: found.size, total: want.size });
  },
  /** The fastest believable time. */
  minSeconds: (played, rules) => played.words.length * rules.minSecondsPerWord,
};

// ---------------------------------------------------------------- Guess the Difference

// Two pictures: A (the original) and B (with the differences). A difference is a circle { x, y, r }: x, y = its centre
// in 0..1 of the picture's width / height, r = its radius in 0..1 of the picture's SHORTER side (so it stays a circle on
// a wide picture). The app never gets the circles: every tap is checked by the server (services/puzzles.js).
const DIFFERENCES = { min: 3, max: 10 };
const RADIUS = { min: 0.02, max: 0.2 };
const ASPECT_TOLERANCE = 0.01;              // A and B: the same width / height ratio within 1 %
const MAX_WRONG_TAPS = 50;                  // per session; then every tap is refused (TOO_MANY_WRONG_TAPS)
const IMAGE_FOLDER = 'puzzles';
const round4 = (n) => Math.round(n * 10000) / 10000;

const image = z.object({
  path: z.string().regex(/^puzzles\/[0-9a-f]{64}\.(png|jpg)$/), sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().int().positive(), height: z.number().int().positive(), size: z.number().int().positive(),
  fileName: z.string().max(200).nullable().optional().transform((v) => v ?? null),
});
const difference = z.object({ x: z.number(), y: z.number(), r: z.number() }).transform((d) => ({ x: round4(d.x), y: round4(d.y), r: round4(d.r) }));
/** Distances in units of the shorter side: x and y scaled by the picture's shape (picture A's, else B's, else square). */
function scaleOf(c) {
  const img = c.imageA || c.imageB;
  const a = img ? img.width / img.height : 1;
  return { sx: Math.max(a, 1), sy: Math.max(1 / a, 1) };
}
const distance = (s, p, q) => Math.hypot((p.x - q.x) * s.sx, (p.y - q.y) * s.sy);
const sameShape = (a, b) => Math.abs(a.width / a.height - b.width / b.height) <= ASPECT_TOLERANCE * (a.width / a.height);
const appImage = (img) => ({ url: fileUrl(img.path), version: img.sha256.slice(0, 16), width: img.width, height: img.height });

const guessDifference = {
  contentSchema: z.object({
    imageA: image.nullable().default(null), imageB: image.nullable().default(null),
    differences: z.array(difference).max(100).default([]),
  }).superRefine((c, ctx) => {
    const add = (path, code, message) => ctx.addIssue({ code: 'custom', path, message, params: { code } });
    if (c.differences.length > DIFFERENCES.max) add(['differences'], 'TOO_MANY_DIFFERENCES', `Use at most ${DIFFERENCES.max} differences (now ${c.differences.length})`);
    const s = scaleOf(c);
    c.differences.forEach((d, i) => {
      const n = `Difference ${i + 1}`;
      if (!(d.x >= 0 && d.x <= 1)) add(['differences', i, 'x'], 'DIFFERENCE_OUT_OF_RANGE', `${n}: x must be between 0 and 1`);
      if (!(d.y >= 0 && d.y <= 1)) add(['differences', i, 'y'], 'DIFFERENCE_OUT_OF_RANGE', `${n}: y must be between 0 and 1`);
      if (!(d.r >= RADIUS.min && d.r <= RADIUS.max)) add(['differences', i, 'r'], 'DIFFERENCE_RADIUS_INVALID', `${n}: the radius must be between ${RADIUS.min} and ${RADIUS.max}`);
      for (let j = 0; j < i; j++) {
        if (distance(s, d, c.differences[j]) < d.r + c.differences[j].r - 1e-9) add(['differences', i], 'DIFFERENCES_OVERLAP', `${n} overlaps difference ${j + 1}`);
      }
    });
  }),
  publishProblems(c) {
    const out = [];
    if (!c.imageA) out.push({ field: 'content.imageA', code: 'IMAGE_MISSING', message: 'Upload picture A (the original)' });
    if (!c.imageB) out.push({ field: 'content.imageB', code: 'IMAGE_MISSING', message: 'Upload picture B (with the differences)' });
    if (c.imageA && c.imageB && !sameShape(c.imageA, c.imageB)) {
      out.push({ field: 'content.imageB', code: 'IMAGE_ASPECT_MISMATCH', message: `Pictures A and B must have the same shape: A is ${c.imageA.width}×${c.imageA.height}, B is ${c.imageB.width}×${c.imageB.height}` });
    }
    if (c.differences.length < DIFFERENCES.min) out.push({ field: 'content.differences', code: 'NOT_ENOUGH_DIFFERENCES', message: `Mark at least ${DIFFERENCES.min} differences (now ${c.differences.length})` });
    return out;
  },
  /** The images arrive by upload (PUT /admin/puzzles/:id/images/a|b): the body's imageA / imageB are ignored. */
  fromAdmin(input, current) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
    return { ...input, imageA: current?.imageA ?? null, imageB: current?.imageB ?? null };
  },
  adminContent: (c) => ({ ...c, imageA: c.imageA && { ...c.imageA, ...appImage(c.imageA) }, imageB: c.imageB && { ...c.imageB, ...appImage(c.imageB) } }),
  /** What the session keeps (the circles included). */
  play: (c) => ({ imageA: c.imageA, imageB: c.imageB, differences: c.differences }),
  /** What the app gets: the pictures and HOW MANY differences, never where. */
  view: (played) => ({
    imageA: appImage(played.imageA), imageB: appImage(played.imageB),
    width: played.imageA.width, height: played.imageA.height, differenceCount: played.differences.length,
  }),
  initialProgress: () => ({ found: [], hinted: [], wrongTaps: 0 }),
  /** The difference a tap { x, y } (0..1) is in, or -1. Circles never overlap: at most one. */
  hitIndex(played, point) {
    const s = scaleOf(played);
    return played.differences.findIndex((d) => distance(s, point, d) <= d.r + 1e-9);
  },
  check(played, result, progress) {
    const found = progress?.found?.length || 0;
    if (found < played.differences.length) throw badRequest('PUZZLE_NOT_COMPLETE', 'Not every difference was found', { found, total: played.differences.length });
  },
  /** The server counted the hints. */
  hintsUsed: (progress) => progress?.hinted?.length || 0,
  minSeconds: (played, rules) => played.differences.length * rules.minSecondsPerDifference,
};

// ---------------------------------------------------------------- Jigsaw

// One picture. The app cuts it into rows × cols pieces (by age group, puzzleRules, and difficulty) and checks the board itself; the
// server checks the time and the number of moves.
/** The piece counts that make a grid of nearly square shape (n × n or n × (n + 1)): 4 (2 × 2) … 100 (10 × 10). */
const JIGSAW_PIECES = [2, 3, 4, 5, 6, 7, 8, 9, 10].flatMap((n) => (n < 10 ? [n * n, n * (n + 1)] : [n * n]));
/** 12 → { rows: 3, cols: 4 }. */
function gridOf(pieces) {
  const rows = Math.floor(Math.sqrt(pieces));
  return { rows, cols: pieces / rows };
}
/** The pieces of an age group (medium) for a difficulty: easy / hard = the next smaller / bigger count of JIGSAW_PIECES, never outside it. */
function piecesFor(agePieces, difficulty) {
  const step = { easy: -1, hard: 1 }[difficulty] || 0;
  const i = JIGSAW_PIECES.indexOf(agePieces) + step;
  return JIGSAW_PIECES[Math.min(Math.max(i, 0), JIGSAW_PIECES.length - 1)];
}

const jigsaw = {
  titleOptional: true,
  contentSchema: z.object({ image: image.nullable().default(null) }),
  publishProblems: (c) => (c.image ? [] : [{ field: 'content.image', code: 'IMAGE_MISSING', message: 'Upload the picture' }]),
  /** The picture arrives by upload (PUT /admin/puzzles/:id/image): the body's image is ignored. */
  fromAdmin(input, current) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
    return { image: current?.image ?? null };
  },
  adminContent: (c) => ({ image: c.image && { ...c.image, ...appImage(c.image) } }),
  /** What the session keeps: the grid of the age group and difficulty as they are now (a later change does not touch it). */
  play: (c, language, { ageGroup, rules, difficulty }) => ({ image: c.image, ...gridOf(piecesFor(rules.jigsawPieces[ageGroup], difficulty)), rotation: rules.jigsawRotation[ageGroup] }),
  view: ({ image: img, rows, cols, rotation }) => ({ image: appImage(img), width: img.width, height: img.height, rows, cols, pieces: rows * cols, rotation }),
  check(played, result) {
    if (result.moves === undefined) throw badRequest('VALIDATION_ERROR', 'Some fields are invalid', [{ field: 'moves', message: 'Send the number of moves' }]);
    const minMoves = played.rows * played.cols - 1;
    if (result.moves < minMoves) throw badRequest('TOO_FEW_MOVES', 'This puzzle cannot be completed with so few moves', { minMoves });
  },
  sessionMinutes: (rules) => rules.jigsawSessionMinutes,
  minSeconds: (played, rules) => played.rows * played.cols * rules.minSecondsPerPiece,
};

// ---------------------------------------------------------------- pictures

/** The content keys that hold a picture (every type). */
const IMAGE_KEYS = ['imageA', 'imageB', 'image'];
/** The stored pictures of a puzzle's content. */
const imagePaths = (content) => IMAGE_KEYS.map((k) => content?.[k]?.path).filter(Boolean);

/** Removes a stored puzzle picture no puzzle, and no puzzle still being played, uses any more. */
async function removeImageIfUnused(rel) {
  if (!rel) return;
  // every type with pictures: the same file (same sha256) can be in a Guess the Difference and in a Jigsaw
  const uses = `type IN ('guess_difference', 'jigsaw') AND (${IMAGE_KEYS.map((k) => `JSON_UNQUOTE(JSON_EXTRACT(content, '$.${k}.path')) = ?`).join(' OR ')})`;
  const params = IMAGE_KEYS.map(() => rel);
  const n = Number((await query(`SELECT (SELECT COUNT(*) FROM puzzles WHERE ${uses})
    + (SELECT COUNT(*) FROM puzzle_sessions WHERE completed_at IS NULL AND expires_at > UTC_TIMESTAMP() AND ${uses}) AS n`,
  [...params, ...params]))[0].n);
  if (!n) await removeFile(rel);
}

const HANDLERS = { word_search: wordSearch, guess_difference: guessDifference, jigsaw };
const PLAYABLE = Object.keys(HANDLERS);

// ---------------------------------------------------------------- rules

const fields = {
  titleEn: text(MAX.title).optional(), titleGu: text(MAX.title).optional(),
  ageGroups: z.array(z.enum(AGE_GROUP_KEYS)).max(AGE_GROUP_KEYS.length).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(), content: z.unknown().optional(),
};
/** A Jigsaw may have no title; the other types need one to save and both to publish. */
const hasTitle = (p) => !!(HANDLERS[p.type].titleOptional || p.titleEn || p.titleGu);
const createSchema = z.object({ type: z.enum(PLAYABLE), ...fields })
  .refine(hasTitle, { path: ['titleEn'], message: 'Write the title (English or Gujarati)' });
const patchSchema = z.object(fields).strict().refine((b) => Object.keys(b).length > 0, 'Send at least one field');

const contentProblems = (error) => error.issues.map((i) => ({ field: ['content', ...i.path].join('.'), code: i.params?.code || 'VALIDATION_ERROR', message: i.message }));
/** Checks and cleans the content of a puzzle type. 400: the code and message of the first problem (WORD_HAS_SPACE …), details = all. */
function parseContent(type, content) {
  const r = HANDLERS[type].contentSchema.safeParse(content ?? {});
  if (!r.success) {
    const problems = contentProblems(r.error);
    throw badRequest(problems[0].code, problems[0].message, problems);
  }
  return r.data;
}
/** Content an admin sent, with what the admin cannot send kept from the stored puzzle (Guess the Difference: the pictures). */
const fromAdmin = (type, input, current = null) => (HANDLERS[type].fromAdmin ? HANDLERS[type].fromAdmin(input ?? {}, current) : input);
const sortAges = (list) => AGE_GROUP_KEYS.filter((k) => (list || []).includes(k));

/** What still stops publishing: both titles (not a Jigsaw), an age group and the type's own rules (words saved before a rule existed too). */
function publishProblems(p) {
  const out = [];
  const needsTitle = !HANDLERS[p.type].titleOptional;
  if (needsTitle && !p.titleEn) out.push({ field: 'titleEn', code: 'TITLE_MISSING', message: 'Add the English title' });
  if (needsTitle && !p.titleGu) out.push({ field: 'titleGu', code: 'TITLE_MISSING', message: 'Add the Gujarati title' });
  if (!p.ageGroups.length) out.push({ field: 'ageGroups', code: 'AGE_GROUP_MISSING', message: 'Choose at least 1 age group' });
  const r = HANDLERS[p.type].contentSchema.safeParse(p.content);
  return [...out, ...(r.success ? [] : contentProblems(r.error)), ...HANDLERS[p.type].publishProblems(p.content)];
}
function assertPublishable(p) {
  const problems = publishProblems(p);
  if (problems.length) throw badRequest('PUZZLE_NOT_PUBLISHABLE', problems[0].message, problems);
}

// ---------------------------------------------------------------- reads, writes, views

const fromJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

/** Rows of puzzles → [{ row, p }] (p = the puzzle as the rules see it). */
async function hydrate(rows, q = query) {
  if (!rows.length) return [];
  const ages = await q('SELECT * FROM puzzle_age_groups WHERE puzzle_id IN (?)', [rows.map((r) => r.id)]);
  return rows.map((row) => ({ row, p: {
    type: row.type, difficulty: row.difficulty, titleEn: row.title_en, titleGu: row.title_gu, sortOrder: Number(row.sort_order),
    ageGroups: sortAges(ages.filter((a) => a.puzzle_id === row.id).map((a) => a.age_group)), content: fromJson(row.content),
  } }));
}
async function loadPuzzle(id, q = query, { lock = false } = {}) {
  const row = (await q(`SELECT * FROM puzzles WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [id]))[0];
  if (!row) throw notFound('PUZZLE_NOT_FOUND', 'Puzzle not found');
  return (await hydrate([row], q))[0];
}

async function writeAges(c, id, ageGroups) {
  await c.query('DELETE FROM puzzle_age_groups WHERE puzzle_id = ?', [id]);
  for (const g of ageGroups) await c.query('INSERT INTO puzzle_age_groups (puzzle_id, age_group) VALUES (?,?)', [id, g]);
}
/** p: { type, difficulty?, titleEn, titleGu, ageGroups, sortOrder?, content (parsed) }; without difficulty: medium; without sortOrder it goes last in its type. */
async function insertPuzzle(c, p, { adminId = null, status = 'draft', sample = false } = {}) {
  const order = p.sortOrder ?? Number((await c.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM puzzles WHERE type = ?', [p.type]))[0].n);
  const r = await c.query('INSERT INTO puzzles (type, difficulty, title_en, title_gu, status, sort_order, content, is_sample, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())',
    [p.type, p.difficulty ?? DEFAULT_DIFFICULTY, p.titleEn ?? null, p.titleGu ?? null, status, order, JSON.stringify(p.content), sample ? 1 : 0, adminId]);
  await writeAges(c, r.insertId, sortAges(p.ageGroups));
  return Number(r.insertId);
}
async function updatePuzzle(c, id, p, adminId) {
  await c.query('UPDATE puzzles SET difficulty = ?, title_en = ?, title_gu = ?, sort_order = ?, content = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
    [p.difficulty, p.titleEn ?? null, p.titleGu ?? null, p.sortOrder, JSON.stringify(p.content), adminId, id]);
  await writeAges(c, id, p.ageGroups);
}

const title = (r) => ({ en: r.title_en ?? null, gu: r.title_gu ?? null });
const num = (v) => (v == null ? null : Number(v));
const adminView = ({ row: r, p }) => ({
  id: Number(r.id), type: r.type, difficulty: r.difficulty, title: title(r), status: r.status, ageGroups: p.ageGroups, sortOrder: p.sortOrder,
  content: HANDLERS[r.type]?.adminContent ? HANDLERS[r.type].adminContent(p.content) : p.content, sample: !!r.is_sample, publishProblems: publishProblems(p),
  createdBy: num(r.created_by), createdAt: r.created_at, updatedBy: num(r.updated_by), updatedAt: r.updated_at,
});

module.exports = {
  TYPES, COMING_SOON, STATUSES, DIFFICULTIES, HANDLERS, PLAYABLE, WORDS, LETTERS, DIFFERENCES, RADIUS, MAX_WRONG_TAPS, IMAGE_FOLDER, JIGSAW_PIECES, gridOf, piecesFor, imagePaths, hasTitle, fromAdmin, removeImageIfUnused, lettersOf, wordKey, createSchema, patchSchema, parseContent, sortAges,
  assertPublishable, fromJson, hydrate, loadPuzzle, insertPuzzle, updatePuzzle, title, adminView,
};
