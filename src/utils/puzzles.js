const { z } = require('zod');
const { query } = require('../db');
const { badRequest, notFound } = require('./errors');
const { AGE_GROUP_KEYS } = require('./ageGroup');

// Puzzles (Milestone 3, contract 6.6): the rules per puzzle type, the reads and the views. Playing: services/puzzles.js.
// Routes: src/routes/puzzles.js (app), src/routes/admin/puzzles.js (Admin Panel).

const TYPES = ['word_search', 'guess_difference', 'jigsaw'];
const COMING_SOON = ['connect_dots', 'coloring', 'crossword'];
const STATUSES = ['draft', 'published'];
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

/** The types that can be created and played so far (guess_difference and jigsaw follow in later parts). */
const HANDLERS = { word_search: wordSearch };
const PLAYABLE = Object.keys(HANDLERS);

// ---------------------------------------------------------------- rules

const fields = {
  titleEn: text(MAX.title).optional(), titleGu: text(MAX.title).optional(),
  ageGroups: z.array(z.enum(AGE_GROUP_KEYS)).max(AGE_GROUP_KEYS.length).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(), content: z.unknown().optional(),
};
const createSchema = z.object({ type: z.enum(PLAYABLE), ...fields })
  .refine((b) => b.titleEn || b.titleGu, { path: ['titleEn'], message: 'Write the title (English or Gujarati)' });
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
const sortAges = (list) => AGE_GROUP_KEYS.filter((k) => (list || []).includes(k));

/** What still stops publishing: both titles, an age group and the type's own rules (words saved before a rule existed too). */
function publishProblems(p) {
  const out = [];
  if (!p.titleEn) out.push({ field: 'titleEn', code: 'TITLE_MISSING', message: 'Add the English title' });
  if (!p.titleGu) out.push({ field: 'titleGu', code: 'TITLE_MISSING', message: 'Add the Gujarati title' });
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
    type: row.type, titleEn: row.title_en, titleGu: row.title_gu, sortOrder: Number(row.sort_order),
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
/** p: { type, titleEn, titleGu, ageGroups, sortOrder?, content (parsed) }; without sortOrder it goes last in its type. */
async function insertPuzzle(c, p, { adminId = null, status = 'draft', sample = false } = {}) {
  const order = p.sortOrder ?? Number((await c.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM puzzles WHERE type = ?', [p.type]))[0].n);
  const r = await c.query('INSERT INTO puzzles (type, title_en, title_gu, status, sort_order, content, is_sample, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP())',
    [p.type, p.titleEn ?? null, p.titleGu ?? null, status, order, JSON.stringify(p.content), sample ? 1 : 0, adminId]);
  await writeAges(c, r.insertId, sortAges(p.ageGroups));
  return Number(r.insertId);
}
async function updatePuzzle(c, id, p, adminId) {
  await c.query('UPDATE puzzles SET title_en = ?, title_gu = ?, sort_order = ?, content = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?',
    [p.titleEn ?? null, p.titleGu ?? null, p.sortOrder, JSON.stringify(p.content), adminId, id]);
  await writeAges(c, id, p.ageGroups);
}

const title = (r) => ({ en: r.title_en ?? null, gu: r.title_gu ?? null });
const num = (v) => (v == null ? null : Number(v));
const adminView = ({ row: r, p }) => ({
  id: Number(r.id), type: r.type, title: title(r), status: r.status, ageGroups: p.ageGroups, sortOrder: p.sortOrder, content: p.content,
  sample: !!r.is_sample, publishProblems: publishProblems(p),
  createdBy: num(r.created_by), createdAt: r.created_at, updatedBy: num(r.updated_by), updatedAt: r.updated_at,
});

module.exports = {
  TYPES, COMING_SOON, STATUSES, HANDLERS, PLAYABLE, WORDS, LETTERS, lettersOf, wordKey, createSchema, patchSchema, parseContent, sortAges,
  assertPublishable, fromJson, hydrate, loadPuzzle, insertPuzzle, updatePuzzle, title, adminView,
};
