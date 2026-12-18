const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { query, tx } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { ApiError, badRequest, conflict, forbidden, notFound } = require('../../utils/errors');
const { AGE_GROUP_KEYS } = require('../../utils/ageGroup');
const { readSheet } = require('../../utils/sheetReader');
const Q = require('../../utils/questions');
const I = require('../../utils/questionImport');
const quizzes = require('../../services/quizzes');

// Question Bank admin (Milestone 3, chunk 3.1A, contract 6.5). Full Admin + Content Editor; deleting a question is
// Full Admin only (and only a draft is really deleted: a published / archived question is archived instead, so stats
// and later game history keep their question). Every change is audited.
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const TEMPLATE = path.join(__dirname, '..', '..', '..', 'docs', 'question-template', 'Satsang-Spark-Question-Template.xlsx');
const IMPORT_MAX_MB = 5;
const IMPORT_TTL_MINUTES = 60;

const idParam = z.object({ id: z.coerce.number().int().positive() });
const qid = (req) => req.validated.params.id;
const out = async (id) => Q.adminView(await Q.loadQuestion(id));
const fullOnly = (req, what) => {
  if (req.admin.role !== 'full_admin') throw forbidden('ROLE_FORBIDDEN', `Only a Full Admin can ${what}`);
};

// ---------------------------------------------------------------- list, counts, export

const csvList = (values) => z.string().optional().transform((s, ctx) => {
  if (!s) return undefined;
  const parts = s.split(',').map((x) => x.trim()).filter(Boolean);
  for (const p of parts) if (!values.includes(p)) ctx.addIssue({ code: 'custom', message: `Unknown value "${p}"` });
  return parts;
});
const filterSchema = z.object({
  mode: z.enum(Q.MODES).optional(),
  ageGroup: z.enum(AGE_GROUP_KEYS).optional(),
  quizGroupId: z.union([z.literal('none'), z.coerce.number().int().positive()]).optional(),
  difficulty: csvList(Q.DIFFICULTIES),
  type: csvList(Q.TYPES),
  status: csvList(Q.STATUSES),
  useIn: csvList(Q.USE_IN),
  sample: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(200).optional(),
  sort: z.enum(['newest', 'oldest', 'updated']).default('newest'),
});
const listSchema = filterSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** WHERE clause for the filters (shared by the list and the export). */
function where(f) {
  const w = [];
  const p = [];
  if (f.mode) { w.push('FIND_IN_SET(?, q.modes)'); p.push(f.mode); }   // a question in both modes matches either
  if (f.ageGroup) { w.push('EXISTS (SELECT 1 FROM question_age_groups a WHERE a.question_id = q.id AND a.age_group = ?)'); p.push(f.ageGroup); }
  if (f.quizGroupId === 'none') w.push('NOT EXISTS (SELECT 1 FROM question_quiz_groups qg WHERE qg.question_id = q.id)');
  else if (f.quizGroupId) { w.push('EXISTS (SELECT 1 FROM question_quiz_groups qg WHERE qg.question_id = q.id AND qg.quiz_group_id = ?)'); p.push(f.quizGroupId); }
  for (const [k, col] of [['difficulty', 'q.difficulty'], ['type', 'q.question_type'], ['status', 'q.status'], ['useIn', 'q.use_in']]) {
    if (f[k]?.length) { w.push(`${col} IN (?)`); p.push(f[k]); }
  }
  if (f.sample) { w.push('q.is_sample = ?'); p.push(f.sample === 'true' ? 1 : 0); }
  if (f.search) {
    const like = `%${f.search.normalize('NFC').replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    w.push(`(q.text_en LIKE ? OR q.text_gu LIKE ? OR q.explanation_en LIKE ? OR q.explanation_gu LIKE ? OR q.written_by LIKE ?
      OR EXISTS (SELECT 1 FROM question_options o WHERE o.question_id = q.id AND (o.text_en LIKE ? OR o.text_gu LIKE ?))${/^\d+$/.test(f.search) ? ' OR q.id = ?' : ''})`);
    p.push(like, like, like, like, like, like, like);
    if (/^\d+$/.test(f.search)) p.push(Number(f.search));
  }
  return { sql: w.length ? `WHERE ${w.join(' AND ')}` : '', params: p };
}
const ORDER = { newest: 'q.created_at DESC, q.id DESC', oldest: 'q.created_at, q.id', updated: 'COALESCE(q.updated_at, q.created_at) DESC, q.id DESC' };

router.get('/', validate(listSchema, 'query'), async (req, res) => {
  const f = req.validated.query;
  const { sql, params } = where(f);
  const total = Number((await query(`SELECT COUNT(*) AS n FROM questions q ${sql}`, params))[0].n);
  const rows = await query(`SELECT q.* FROM questions q ${sql} ORDER BY ${ORDER[f.sort]} LIMIT ? OFFSET ?`, [...params, f.pageSize, (f.page - 1) * f.pageSize]);
  res.json({ questions: (await Q.hydrate(rows)).map(Q.adminView), page: f.page, pageSize: f.pageSize, total });
});

router.get('/counts', validate(z.object({ useIn: z.enum(['quizzes', 'games']).optional() }), 'query'), async (req, res) => {
  res.json(await Q.counts({ useIn: req.validated.query.useIn }));
});

// The text limits for the editor's live counters (characters = Unicode code points after NFC: [...s.normalize('NFC')].length),
// and, read only, the quiz length and repeat % (the same saved settings as GET /admin/sparks/config, read the same way).
// Changing them (and reading the Sparks amounts) stays Full Admin only: PUT /admin/sparks/config.
router.get('/config', async (_req, res) => {
  const { questionsPerQuiz, quizRepeatRewardPercent } = await quizzes.getRules();
  res.json({
    limits: { questionMax: Q.MAX.text, optionMax: Q.MAX.option, explanationMax: Q.MAX.explanation },
    quizRules: { questionsPerQuiz, quizRepeatRewardPercent },
  });
});

router.get('/template', validate(z.object({ format: z.enum(['xlsx', 'csv']).default('xlsx') }), 'query'), async (req, res) => {
  if (req.validated.query.format === 'csv') {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="Satsang-Spark-Question-Template.csv"' });
    return res.send(I.toCsv([], { template: true }));
  }
  if (!fs.existsSync(TEMPLATE)) throw notFound('TEMPLATE_NOT_FOUND', 'The question template file is missing on the server');
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': 'attachment; filename="Satsang-Spark-Question-Template.xlsx"' });
  res.send(fs.readFileSync(TEMPLATE));
});

// The filtered questions (every page) in the template's columns, UTF-8 BOM CSV. Correct answers included (admin file).
router.get('/export.csv', validate(filterSchema, 'query'), async (req, res) => {
  const f = req.validated.query;
  const { sql, params } = where(f);
  const rows = await query(`SELECT q.* FROM questions q ${sql} ORDER BY ${ORDER[f.sort]}`, params);
  const hydrated = await Q.hydrate(rows);
  await audit(req, 'question.exported', { entityType: 'question', details: { count: rows.length, filters: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) } });
  const day = new Date().toISOString().slice(0, 10);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="satsang-spark-questions-${day}.csv"`, 'Cache-Control': 'no-store' });
  res.send(I.toCsv(hydrated));
});

// ---------------------------------------------------------------- import (preview → confirm)

const uploadSheet = (req, res, next) => {
  multer({ storage: multer.memoryStorage(), limits: { fileSize: IMPORT_MAX_MB * 1024 * 1024, files: 1, fields: 5, fieldSize: 200 } })
    .single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'FILE_TOO_LARGE', `The sheet is larger than ${IMPORT_MAX_MB} MB`));
      if (err instanceof multer.MulterError) return next(badRequest('UPLOAD_INVALID', 'Send one .xlsx or .csv file in the form field "file"'));
      return next(err);
    });
};

// Reads the sheet (.xlsx tab "Questions", or .csv), checks every row and keeps it for 1 hour. Nothing is saved yet.
router.post('/import/preview', uploadSheet, async (req, res) => {
  const file = req.file;
  if (!file) throw badRequest('FILE_REQUIRED', 'Choose the question sheet (.xlsx or .csv) in the form field "file"');
  const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
  if (!['xlsx', 'csv'].includes(ext)) throw badRequest('FILE_TYPE_NOT_ALLOWED', 'Upload the question sheet as .xlsx or .csv', { extension: ext || null, allowed: ['xlsx', 'csv'] });
  // tab "Questions", else the first tab whose header matches a layout (Google Sheets may name it otherwise)
  const records = I.sheetRecords(readSheet(file.buffer, 'Questions', I.isHeaderRow));
  const results = await I.analyse(records, { query });
  const id = crypto.randomBytes(16).toString('hex');
  const fileName = String(file.originalname || '').slice(0, 255);
  await query('INSERT INTO question_imports (id, admin_id, file_name, `rows`, expires_at) VALUES (?,?,?,?, UTC_TIMESTAMP() + INTERVAL ? MINUTE)',
    [id, req.admin.id, fileName, JSON.stringify(records), IMPORT_TTL_MINUTES]);
  await query('DELETE FROM question_imports WHERE expires_at < UTC_TIMESTAMP() - INTERVAL 1 DAY');
  const r = (await query('SELECT expires_at FROM question_imports WHERE id = ?', [id]))[0];
  res.json({ importId: id, fileName, expiresAt: r.expires_at, ...I.report(results) });
});

// Imports the READY rows as drafts (checked again against the bank as it is now). Rows with errors are left out.
router.post('/import/:importId/confirm', validate(z.object({ importId: z.string().regex(/^[0-9a-f]{32}$/) }), 'params'), async (req, res) => {
  const result = await tx(async (c) => {
    const imp = (await c.query('SELECT * FROM question_imports WHERE id = ? FOR UPDATE', [req.validated.params.importId]))[0];
    if (!imp || Number(imp.admin_id) !== Number(req.admin.id)) throw notFound('IMPORT_NOT_FOUND', 'Import not found: upload the sheet again');
    if (imp.confirmed_at) throw conflict('IMPORT_ALREADY_CONFIRMED', 'This import was already confirmed');
    const expired = (await c.query('SELECT ? < UTC_TIMESTAMP() AS x', [imp.expires_at]))[0].x;
    if (Number(expired)) throw conflict('IMPORT_EXPIRED', 'This preview has expired: upload the sheet again');
    const results = await I.analyse(JSON.parse(imp.rows), c);
    const ready = results.filter((r) => r.status === 'ready');
    if (!ready.length) throw badRequest('NOTHING_TO_IMPORT', 'No row is ready to import', I.report(results).summary);
    // new quiz groups first (one per mode + name)
    const created = [];
    const made = new Map();
    for (const r of ready.filter((x) => x.groupName)) {
      const key = `${r.question.mode}|${r.groupName.toLowerCase()}`;
      if (!made.has(key)) {
        const order = Number((await c.query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM quiz_groups WHERE mode = ?', [r.question.mode]))[0].n);
        const g = await c.query('INSERT INTO quiz_groups (mode, name_en, group_type, sort_order, created_by) VALUES (?,?,?,?,?)',
          [r.question.mode, r.groupName, Q.defaultGroupType(r.question.mode), order, req.admin.id]);
        made.set(key, Number(g.insertId));
        created.push({ id: Number(g.insertId), mode: r.question.mode, name: r.groupName });
      }
      r.question = Q.normalise({ ...r.question, quizGroupIds: [made.get(key)] });
      r.quizGroupNames = [r.groupName];
    }
    const ids = [];
    for (const r of ready) ids.push(await Q.insertQuestion(c, r.question, { adminId: req.admin.id }));
    await c.query('UPDATE question_imports SET confirmed_at = UTC_TIMESTAMP() WHERE id = ?', [imp.id]);
    return { imp, ids, created, results };
  });
  const { summary } = I.report(result.results);
  for (const g of result.created) await audit(req, 'quiz_group.created', { entityType: 'quiz_group', entityId: g.id, details: { mode: g.mode, nameEn: g.name, via: 'import' } });
  await audit(req, 'question.imported', { entityType: 'question_import', entityId: result.imp.id, details: {
    fileName: result.imp.file_name, imported: result.ids.length, questionIds: result.ids, skipped: summary.skipped, errors: summary.errors, newQuizGroups: result.created.length } });
  res.status(201).json({ imported: result.ids.length, questionIds: result.ids, createdQuizGroups: result.created, ...I.report(result.results) });
});

// ---------------------------------------------------------------- one question

router.post('/', validate(Q.createSchema), async (req, res) => {
  const q = Q.fillPositions(Q.normalise(req.body));
  Q.assertValid(q);
  const id = await tx(async (c) => {
    await Q.checkGroup(c, q);
    return Q.insertQuestion(c, q, { adminId: req.admin.id });
  });
  const view = await out(id);
  await audit(req, 'question.created', { entityType: 'question', entityId: id, details: { modes: q.modes, type: q.type, textEn: q.textEn, textGu: q.textGu } });
  res.status(201).json({ question: view });
});

router.get('/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ question: await out(qid(req)) });
});

// Any fields; options are replaced as a whole when sent. A published question must still be publishable.
router.patch('/:id', validate(idParam, 'params'), validate(Q.patchSchema), async (req, res) => {
  const id = qid(req);
  const { before, after } = await tx(async (c) => {
    const cur = await Q.loadQuestion(id, c.query, { lock: true });
    const merged = Q.mergePatch(cur.q, req.body);
    if (req.body.type && !req.body.options && req.body.type !== cur.q.type) throw badRequest('OPTIONS_REQUIRED', 'Send the options again when the question type changes');
    const q = Q.fillPositions(Q.normalise(merged));
    Q.assertValid(q, { published: cur.row.status === 'published' });
    await Q.checkGroup(c, q);
    await Q.updateQuestion(c, id, q, req.admin.id);
    return { before: cur, after: q };
  });
  const was = Q.normalise(before.q);   // the same shape as `after` (option ids left out)
  const same = (k) => JSON.stringify(was[k] ?? null) === JSON.stringify(after[k] ?? null);
  const changed = Object.keys(req.body).filter((k) => !same(k));
  if (changed.length) {
    await audit(req, 'question.updated', { entityType: 'question', entityId: id, details: {
      fields: changed, ...Object.fromEntries(changed.map((k) => [k, { from: was[k] ?? null, to: after[k] ?? null }])) } });
  }
  res.json({ question: await out(id) });
});

// A copy as a new DRAFT (same picture file; no stats). A question over the length limits cannot be copied: shorten it first.
router.post('/:id/duplicate', validate(idParam, 'params'), async (req, res) => {
  const src = await Q.loadQuestion(qid(req));
  const long = Q.lengthProblems(src.q);
  if (long.length) throw badRequest('QUESTION_INVALID', long[0].message, long);
  const r = src.row;
  const q = { ...src.q, image: r.image_path ? { path: r.image_path, sha256: r.image_sha256, width: r.image_width, height: r.image_height } : null };
  const id = await tx((c) => Q.insertQuestion(c, q, { adminId: req.admin.id }));
  await audit(req, 'question.duplicated', { entityType: 'question', entityId: id, details: { from: Number(r.id) } });
  res.status(201).json({ question: await out(id) });
});

const setStatus = (action, to, from) => async (req, res) => {
  const id = qid(req);
  const before = await tx(async (c) => {
    const cur = await Q.loadQuestion(id, c.query, { lock: true });
    if (!from.includes(cur.row.status)) {
      throw conflict('STATUS_CONFLICT', `A ${cur.row.status} question cannot be ${action}`);
    }
    if (to === 'published') Q.assertValid(cur.q, { published: true });
    await c.query(`UPDATE questions SET status = ?, ${to === 'published' ? 'published_at = UTC_TIMESTAMP(), ' : ''}updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
      [to, req.admin.id, id]);
    return cur.row.status;
  });
  await audit(req, `question.${action}`, { entityType: 'question', entityId: id, details: { from: before, to } });
  res.json({ question: await out(id) });
};
router.post('/:id/publish', validate(idParam, 'params'), setStatus('published', 'published', ['draft', 'archived']));
router.post('/:id/unpublish', validate(idParam, 'params'), setStatus('unpublished', 'draft', ['published', 'archived']));
router.post('/:id/archive', validate(idParam, 'params'), setStatus('archived', 'archived', ['draft', 'published']));

// Full Admin only. A draft is deleted (with its picture when no other question uses it); a published or archived
// question is archived instead ({ deleted: false, archived: true }).
router.delete('/:id', validate(idParam, 'params'), async (req, res) => {
  fullOnly(req, 'delete questions');
  const id = qid(req);
  const cur = await Q.loadQuestion(id);
  if (cur.row.status !== 'draft') {
    if (cur.row.status !== 'archived') {
      await query("UPDATE questions SET status = 'archived', updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?", [req.admin.id, id]);
      await audit(req, 'question.archived', { entityType: 'question', entityId: id, details: { from: cur.row.status, to: 'archived', reason: 'delete_requested' } });
    }
    return res.json({ deleted: false, archived: true, id });
  }
  await query('DELETE FROM questions WHERE id = ?', [id]);
  await Q.removeImageIfUnused(cur.row.image_path);
  await audit(req, 'question.deleted', { entityType: 'question', entityId: id, details: { modes: cur.q.modes, type: cur.row.question_type, textEn: cur.row.text_en, textGu: cur.row.text_gu } });
  res.json({ deleted: true, archived: false, id });
});

// ---------------------------------------------------------------- picture

router.put('/:id/image', Q.uploadImage, validate(idParam, 'params'), async (req, res) => {
  const id = qid(req);
  const cur = await Q.loadQuestion(id);
  const img = await Q.inspectImage(req.file);
  await query(`UPDATE questions SET image_path = ?, image_sha256 = ?, image_width = ?, image_height = ?, image_file_name = ?, updated_by = ?, updated_at = UTC_TIMESTAMP()
    WHERE id = ?`, [img.path, img.sha256, img.width, img.height, img.fileName || cur.row.image_file_name, req.admin.id, id]);
  if (cur.row.image_path !== img.path) await Q.removeImageIfUnused(cur.row.image_path);
  await audit(req, cur.row.image_path ? 'question.image_replaced' : 'question.image_uploaded', { entityType: 'question', entityId: id, details: {
    fileName: img.fileName, size: img.size, width: img.width, height: img.height, version: img.sha256.slice(0, 16) } });
  res.json({ question: await out(id) });
});

router.delete('/:id/image', validate(idParam, 'params'), async (req, res) => {
  const id = qid(req);
  const cur = await Q.loadQuestion(id);
  if (!cur.row.image_path && !cur.row.image_file_name) throw notFound('IMAGE_NOT_FOUND', 'This question has no picture');
  await query(`UPDATE questions SET image_path = NULL, image_sha256 = NULL, image_width = NULL, image_height = NULL, image_file_name = NULL,
    updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`, [req.admin.id, id]);
  await Q.removeImageIfUnused(cur.row.image_path);
  await audit(req, 'question.image_removed', { entityType: 'question', entityId: id, details: { fileName: cur.row.image_file_name } });
  res.json({ question: await out(id) });
});

module.exports = router;
