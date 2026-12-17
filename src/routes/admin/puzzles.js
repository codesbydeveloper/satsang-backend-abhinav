const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { badRequest, conflict, forbidden, notFound } = require('../../utils/errors');
const { AGE_GROUP_KEYS } = require('../../utils/ageGroup');
const { etDate } = require('../../utils/time');
const P = require('../../utils/puzzles');
const Q = require('../../utils/questions');
const { getRules } = require('../../services/puzzles');

// Puzzles admin (Milestone 3, contract 6.6). Full Admin + Content Editor, as the Question Bank; deleting is Full Admin
// only and only for a draft (unpublish first). Every change is audited.
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const idParam = z.object({ id: z.coerce.number().int().positive() });
const pid = (req) => req.validated.params.id;
const out = async (id) => P.adminView(await P.loadPuzzle(id));

router.get('/', validate(z.object({
  type: z.enum(P.PLAYABLE).optional(), status: z.enum(P.STATUSES).optional(), ageGroup: z.enum(AGE_GROUP_KEYS).optional(),
  difficulty: z.enum(P.DIFFICULTIES).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25),
}), 'query'), async (req, res) => {
  const f = req.validated.query;
  const w = ['1 = 1'];
  const params = [];
  if (f.type) { w.push('p.type = ?'); params.push(f.type); }
  if (f.difficulty) { w.push('p.difficulty = ?'); params.push(f.difficulty); }
  if (f.status) { w.push('p.status = ?'); params.push(f.status); }
  if (f.ageGroup) { w.push('EXISTS (SELECT 1 FROM puzzle_age_groups a WHERE a.puzzle_id = p.id AND a.age_group = ?)'); params.push(f.ageGroup); }
  if (f.search) {
    const like = `%${f.search.normalize('NFC').replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    w.push('(p.title_en LIKE ? OR p.title_gu LIKE ?)');
    params.push(like, like);
  }
  const where = w.join(' AND ');
  const total = Number((await query(`SELECT COUNT(*) AS n FROM puzzles p WHERE ${where}`, params))[0].n);
  const rows = await query(`SELECT p.* FROM puzzles p WHERE ${where} ORDER BY p.type, p.sort_order, p.id LIMIT ? OFFSET ?`, [...params, f.pageSize, (f.page - 1) * f.pageSize]);
  res.json({ puzzles: (await P.hydrate(rows)).map(P.adminView), page: f.page, pageSize: f.pageSize, total });
});

// Read only, for the editor's piece preview: how a Jigsaw is cut per age group now. Changing it (and reading the Sparks
// amounts) stays Full Admin only: PUT /admin/sparks/config. Must stay above /:id.
router.get('/config', async (_req, res) => {
  const { minSecondsPerPiece, jigsawPieces, jigsawRotation } = await getRules();
  res.json({ puzzleRules: { minSecondsPerPiece, jigsawPieces, jigsawRotation } });
});

// ---------------------------------------------------------------- Featured puzzle of a day (America/New_York)

const day = z.string().refine((s) => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  return t && !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === s;
}, 'Use a real date, YYYY-MM-DD');
const dayParam = z.object({ date: day });
const notPast = (d) => { if (d < etDate()) throw badRequest('DATE_IN_PAST', 'The Featured puzzle of a past day cannot change'); };
const featuredView = (r) => ({ date: String(r.featured_date).slice(0, 10), puzzle: { id: Number(r.id), type: r.type, title: P.title(r), status: r.status } });
const FEATURED = 'SELECT f.featured_date, p.id, p.type, p.title_en, p.title_gu, p.status FROM featured_puzzles f JOIN puzzles p ON p.id = f.puzzle_id';

// Default: today and later. A puzzle unpublished meanwhile shows status "draft": the app then has no Featured puzzle that day.
router.get('/featured', validate(z.object({ from: day.optional(), to: day.optional() }), 'query'), async (req, res) => {
  const { from = etDate(), to = '9999-12-31' } = req.validated.query;
  const rows = await query(`${FEATURED} WHERE f.featured_date BETWEEN ? AND ? ORDER BY f.featured_date LIMIT 400`, [from, to]);
  res.json({ today: etDate(), featured: rows.map(featuredView) });
});

router.put('/featured/:date', validate(dayParam, 'params'), validate(z.object({ puzzleId: z.number().int().positive() })), async (req, res) => {
  const { date } = req.validated.params;
  const { puzzleId } = req.body;
  notPast(date);
  const before = await tx(async (c) => {
    const { row } = await P.loadPuzzle(puzzleId, c.query, { lock: true });
    if (row.status !== 'published') throw conflict('PUZZLE_NOT_PUBLISHED', 'Publish this puzzle before featuring it');
    const cur = (await c.query('SELECT puzzle_id FROM featured_puzzles WHERE featured_date = ?', [date]))[0];
    await c.query(`INSERT INTO featured_puzzles (featured_date, puzzle_id, updated_by, updated_at) VALUES (?,?,?,UTC_TIMESTAMP())
      ON DUPLICATE KEY UPDATE puzzle_id = VALUES(puzzle_id), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`, [date, puzzleId, req.admin.id]);
    return cur ? Number(cur.puzzle_id) : null;
  });
  if (before !== puzzleId) await audit(req, 'puzzle.featured_set', { entityType: 'puzzle', entityId: puzzleId, details: { date, from: before, to: puzzleId } });
  res.json(featuredView((await query(`${FEATURED} WHERE f.featured_date = ?`, [date]))[0]));
});

router.delete('/featured/:date', validate(dayParam, 'params'), async (req, res) => {
  const { date } = req.validated.params;
  notPast(date);
  const cur = (await query('SELECT puzzle_id FROM featured_puzzles WHERE featured_date = ?', [date]))[0];
  if (!cur) throw notFound('FEATURED_NOT_FOUND', 'No Featured puzzle is set for this day');
  await query('DELETE FROM featured_puzzles WHERE featured_date = ?', [date]);
  await audit(req, 'puzzle.featured_cleared', { entityType: 'puzzle', entityId: cur.puzzle_id, details: { date } });
  res.json({ cleared: true, date });
});

// ---------------------------------------------------------------- one puzzle

router.post('/', validate(P.createSchema), async (req, res) => {
  const p = { ...req.body, content: P.parseContent(req.body.type, P.fromAdmin(req.body.type, req.body.content)) };
  const id = await tx((c) => P.insertPuzzle(c, p, { adminId: req.admin.id }));
  const puzzle = await out(id);
  await audit(req, 'puzzle.created', { entityType: 'puzzle', entityId: id, details: { type: p.type, difficulty: puzzle.difficulty, titleEn: p.titleEn ?? null, titleGu: p.titleGu ?? null } });
  res.status(201).json({ puzzle });
});

router.get('/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ puzzle: await out(pid(req)) });
});

// Any fields but the type; content is replaced as a whole when sent. A published puzzle must still be publishable.
router.patch('/:id', validate(idParam, 'params'), validate(P.patchSchema), async (req, res) => {
  const id = pid(req);
  const b = req.body;
  const { before, after } = await tx(async (c) => {
    const cur = await P.loadPuzzle(id, c.query, { lock: true });
    const next = { ...cur.p, ...b };
    next.content = P.parseContent(cur.p.type, b.content === undefined ? cur.p.content : P.fromAdmin(cur.p.type, b.content, cur.p.content));   // every save: stored content too
    if (b.ageGroups) next.ageGroups = P.sortAges(b.ageGroups);
    if (!P.hasTitle(next)) throw badRequest('VALIDATION_ERROR', 'Some fields are invalid', [{ field: 'titleEn', message: 'Write the title (English or Gujarati)' }]);
    if (cur.row.status === 'published') P.assertPublishable(next);
    await P.updatePuzzle(c, id, next, req.admin.id);
    return { before: cur.p, after: (await P.loadPuzzle(id, c.query)).p };
  });
  const changed = Object.keys(b).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
  if (changed.length) {
    await audit(req, 'puzzle.updated', { entityType: 'puzzle', entityId: id, details: {
      fields: changed, ...Object.fromEntries(changed.map((k) => [k, { from: before[k] ?? null, to: after[k] ?? null }])) } });
  }
  res.json({ puzzle: await out(id) });
});

const setStatus = (action, to) => async (req, res) => {
  const id = pid(req);
  await tx(async (c) => {
    const cur = await P.loadPuzzle(id, c.query, { lock: true });
    if (cur.row.status === to) throw conflict('STATUS_CONFLICT', `A ${to} puzzle cannot be ${action}`);
    if (to === 'published') P.assertPublishable(cur.p);
    await c.query('UPDATE puzzles SET status = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [to, req.admin.id, id]);
  });
  await audit(req, `puzzle.${action}`, { entityType: 'puzzle', entityId: id, details: { to } });
  res.json({ puzzle: await out(id) });
};
router.post('/:id/publish', validate(idParam, 'params'), setStatus('published', 'published'));
router.post('/:id/unpublish', validate(idParam, 'params'), setStatus('unpublished', 'draft'));

router.delete('/:id', validate(idParam, 'params'), async (req, res) => {
  if (req.admin.role !== 'full_admin') throw forbidden('ROLE_FORBIDDEN', 'Only a Full Admin can delete puzzles');
  const id = pid(req);
  const row = await tx(async (c) => {
    const cur = await P.loadPuzzle(id, c.query, { lock: true });
    if (cur.row.status === 'published') throw conflict('PUZZLE_PUBLISHED', 'Unpublish this puzzle before deleting it');
    await c.query('DELETE FROM puzzles WHERE id = ?', [id]);
    return cur.row;
  });
  for (const rel of P.imagePaths(P.fromJson(row.content))) await P.removeImageIfUnused(rel);
  await audit(req, 'puzzle.deleted', { entityType: 'puzzle', entityId: id, details: { type: row.type, titleEn: row.title_en, titleGu: row.title_gu } });
  res.json({ deleted: true, id });
});

// ---------------------------------------------------------------- pictures

// PUT: multipart/form-data, the PNG or JPEG in the field "file" (≤ 5 MB, ≤ 4096 px a side). Guess the Difference:
// /images/a = the original, /images/b = with the differences. Jigsaw: /image, its one picture.
// A published puzzle must stay publishable (A and B the same shape; a Jigsaw keeps a picture). Audited.
const sideParams = z.object({ id: z.coerce.number().int().positive(), side: z.enum(['a', 'b']) });
async function setImage(req, img) {
  const { id, side = null } = req.validated.params;   // no side: the Jigsaw picture
  const type = side ? 'guess_difference' : 'jigsaw';
  const key = { a: 'imageA', b: 'imageB' }[side] || 'image';
  const before = await tx(async (c) => {
    const cur = await P.loadPuzzle(id, c.query, { lock: true });
    if (cur.p.type !== type) throw badRequest('PUZZLE_TYPE_MISMATCH', side ? 'Only a Guess the Difference puzzle has pictures A and B' : 'Only a Jigsaw has one picture');
    if (!img && !cur.p.content[key]) throw notFound('IMAGE_NOT_FOUND', `This puzzle has no picture${side ? ` ${side.toUpperCase()}` : ''}`);
    const next = { ...cur.p, content: P.parseContent(cur.p.type, { ...cur.p.content, [key]: img }) };
    if (cur.row.status === 'published') P.assertPublishable(next);
    await P.updatePuzzle(c, id, next, req.admin.id);
    return cur.p.content[key];
  });
  if (before && before.path !== img?.path) await P.removeImageIfUnused(before.path);
  return { id, side, before };
}

const putImage = async (req, res) => {
  const a = await Q.inspectImage(req.file, P.IMAGE_FOLDER);
  const img = { path: a.path, sha256: a.sha256, width: a.width, height: a.height, size: a.size, fileName: a.fileName || null };
  let r;
  try { r = await setImage(req, img); } catch (e) { await P.removeImageIfUnused(a.path); throw e; }
  await audit(req, r.before ? 'puzzle.image_replaced' : 'puzzle.image_uploaded', { entityType: 'puzzle', entityId: r.id, details: {
    ...(r.side ? { side: r.side } : {}), fileName: img.fileName, size: img.size, width: img.width, height: img.height, version: img.sha256.slice(0, 16) } });
  res.json({ puzzle: await out(r.id) });
};
const deleteImage = async (req, res) => {
  const r = await setImage(req, null);
  await audit(req, 'puzzle.image_removed', { entityType: 'puzzle', entityId: r.id, details: { ...(r.side ? { side: r.side } : {}), fileName: r.before.fileName ?? null } });
  res.json({ puzzle: await out(r.id) });
};
router.put('/:id/images/:side', Q.uploadImage, validate(sideParams, 'params'), putImage);
router.delete('/:id/images/:side', validate(sideParams, 'params'), deleteImage);
router.put('/:id/image', Q.uploadImage, validate(idParam, 'params'), putImage);
router.delete('/:id/image', validate(idParam, 'params'), deleteImage);

module.exports = router;
