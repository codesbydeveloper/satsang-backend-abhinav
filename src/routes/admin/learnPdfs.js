const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { notFound, conflict, badRequest } = require('../../utils/errors');
const { uploadImage } = require('../../utils/questions');
const L = require('../../utils/learnPdfs');

// Learn tab, part 1 (Milestone 3): the Sanatan PDF library. Full Admin and Content Editor (content work, like Music and
// News). Every change is audited. Uploads are multipart/form-data: the PDF in "file", on create also a picture in "cover".
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const idParam = z.object({ id: z.coerce.number().int().positive() });
const load = async (id, q = query, lock = '') => {
  const r = (await q(`SELECT * FROM sanatan_pdfs WHERE id = ? ${lock}`, [id]))[0];
  if (!r) throw notFound('PDF_NOT_FOUND', 'PDF not found');
  return r;
};
const text = (max) => z.string().trim().max(max).transform((s) => s.normalize('NFC') || null);
const titleEn = z.string().trim().min(1).max(L.MAX.title).transform((s) => s.normalize('NFC'));
const titleGu = text(L.MAX.title);
const description = text(L.MAX.description);
const fileName = (f) => String(f.originalname).slice(0, 120);
const short = (sha) => (sha ? sha.slice(0, 16) : null);

/**
 * 409 PDF_DUPLICATE when the file is already ANY entry's English or Gujarati file, except `keep`: the same entry's
 * file in the same language (uploading the file it already has again is allowed).
 */
const duplicateOf = async (sha256, keep = null) => {
  const rows = await query('SELECT id, title_en, pdf_sha256, pdf_gu_sha256 FROM sanatan_pdfs WHERE pdf_sha256 = ? OR pdf_gu_sha256 = ?', [sha256, sha256]);
  for (const r of rows) {
    for (const [lang, col, label] of [['en', 'pdf_sha256', 'English'], ['gu', 'pdf_gu_sha256', 'Gujarati']]) {
      if (r[col] !== sha256 || (keep && Number(r.id) === Number(keep.id) && keep.lang === lang)) continue;
      return conflict('PDF_DUPLICATE', `This file is already uploaded as the ${label} file of "${r.title_en}" (PDF ${r.id})`);
    }
  }
  return null;
};

/** Runs the database write; when it fails, removes the files just stored for it (unless a row uses them). */
async function keepingFiles(rels, write) {
  try {
    return await write();
  } catch (e) {
    await L.removeIfUnused(...rels);
    if (e.code === 'ER_DUP_ENTRY') throw conflict('PDF_DUPLICATE', 'This file is already uploaded');
    throw e;
  }
}

/** Locks the row, sets the columns and returns the row as it was. */
const change = (id, cols, adminId) => tx(async (c) => {
  const before = await load(id, c.query, 'FOR UPDATE');
  const keys = Object.keys(cols);
  await c.query(`UPDATE sanatan_pdfs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map((k) => cols[k]), adminId, id]);
  return before;
});

router.get('/', async (_req, res) => {
  const rows = await query('SELECT * FROM sanatan_pdfs ORDER BY sort_order, id');
  res.json({ pdfs: rows.map(L.adminPdfView), limits: L.limits() });
});

// multipart/form-data: file (PDF, ≤ 25 MB), cover (PNG / JPEG, ≤ 5 MB, optional), titleEn (required), titleGu,
// descriptionEn, descriptionGu, published ("true" / "false", default false). A new PDF goes to the end of the list.
router.post('/', L.uploadPdfAndCover, validate(z.object({
  titleEn, titleGu: titleGu.optional(), descriptionEn: description.optional(), descriptionGu: description.optional(),
  published: z.enum(['true', 'false']).default('false'),
})), async (req, res) => {
  const b = req.body;
  const pdfFile = L.fileOf(req, 'file');
  const coverFile = L.fileOf(req, 'cover');
  const a = await L.inspectPdf(pdfFile);
  const dup = await duplicateOf(a.sha256);
  if (dup) throw dup;
  const cover = coverFile ? await L.storeCover(coverFile) : null;
  const rel = await L.storePdf(a);
  const id = await keepingFiles([rel, cover?.path], async () => (await query(
    `INSERT INTO sanatan_pdfs (title_en, title_gu, description_en, description_gu, pdf_path, pdf_sha256, pdf_size, page_count,
       cover_path, cover_sha256, cover_width, cover_height, sort_order, is_published, created_by, created_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?, COALESCE(MAX(sort_order), 0) + 1, ?, ?, UTC_TIMESTAMP() FROM sanatan_pdfs`,
    [b.titleEn, b.titleGu ?? null, b.descriptionEn ?? null, b.descriptionGu ?? null, rel, a.sha256, a.size, a.pageCount,
      cover?.path ?? null, cover?.sha256 ?? null, cover?.width ?? null, cover?.height ?? null, b.published === 'true' ? 1 : 0, req.admin.id])).insertId);
  const row = await load(id);
  await audit(req, 'learn_pdf.uploaded', { entityType: 'learn_pdf', entityId: row.id, details: {
    titleEn: row.title_en, fileName: fileName(pdfFile), size: a.size, pageCount: a.pageCount, version: short(a.sha256), cover: !!cover, published: !!row.is_published } });
  res.status(201).json({ pdf: L.adminPdfView(row) });
});

// The display order: every PDF id (published or not) exactly once. Before /:id.
router.put('/order', validate(z.object({ ids: z.array(z.number().int().positive()).min(1).max(1000) })), async (req, res) => {
  const { ids } = req.body;
  const before = await tx(async (c) => {
    const cur = (await c.query('SELECT id FROM sanatan_pdfs ORDER BY sort_order, id FOR UPDATE')).map((r) => Number(r.id));
    if (ids.length !== cur.length || new Set(ids).size !== ids.length || ids.some((x) => !cur.includes(x))) {
      throw badRequest('ORDER_INVALID', 'Send every PDF exactly once', { ids: cur });
    }
    for (const [i, id] of ids.entries()) await c.query('UPDATE sanatan_pdfs SET sort_order = ? WHERE id = ?', [i + 1, id]);
    return cur;
  });
  if (before.join() !== ids.join()) await audit(req, 'learn_pdf.reordered', { entityType: 'learn_pdf', entityId: null, details: { from: before, to: ids } });
  res.json({ ids });
});

router.get('/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ pdf: L.adminPdfView(await load(req.validated.params.id)) });
});

// Titles and descriptions. null or "" clears an optional text.
router.patch('/:id', validate(idParam, 'params'), validate(z.object({
  titleEn: titleEn.optional(), titleGu: titleGu.nullable().optional(),
  descriptionEn: description.nullable().optional(), descriptionGu: description.nullable().optional(),
}).refine((b) => Object.keys(b).length > 0, 'Send at least one field')), async (req, res) => {
  const { id } = req.validated.params;
  const cols = { titleEn: 'title_en', titleGu: 'title_gu', descriptionEn: 'description_en', descriptionGu: 'description_gu' };
  const keys = Object.keys(req.body);
  const before = await change(id, Object.fromEntries(keys.map((k) => [cols[k], req.body[k]])), req.admin.id);
  const changed = Object.fromEntries(keys.filter((k) => (before[cols[k]] ?? null) !== req.body[k])
    .map((k) => [k, { from: before[cols[k]] ?? null, to: req.body[k] }]));
  if (Object.keys(changed).length) await audit(req, 'learn_pdf.updated', { entityType: 'learn_pdf', entityId: id, details: changed });
  res.json({ pdf: L.adminPdfView(await load(id)) });
});

// Replaces the PDF file (multipart, field "file"); texts, cover, order and published stay. The old file is removed; a
// failed upload keeps it.
router.put('/:id/file', validate(idParam, 'params'), L.uploadPdf, async (req, res) => {
  const { id } = req.validated.params;
  const cur = await load(id);
  const f = L.fileOf(req, 'file');
  const a = await L.inspectPdf(f);
  const dup = await duplicateOf(a.sha256, { id, lang: 'en' });
  if (dup) throw dup;
  const rel = await L.storePdf(a);
  const before = await keepingFiles([rel], () => change(id, { pdf_path: rel, pdf_sha256: a.sha256, pdf_size: a.size, page_count: a.pageCount }, req.admin.id));
  await L.removeIfUnused(before.pdf_path);
  await audit(req, 'learn_pdf.replaced', { entityType: 'learn_pdf', entityId: id, details: {
    fileName: fileName(f), size: a.size, pageCount: a.pageCount, version: short(a.sha256), previousVersion: short(before.pdf_sha256) } });
  res.json({ pdf: L.adminPdfView(await load(id)) });
});

// The optional Gujarati PDF (multipart, field "file"): upload or replace, with the same checks as the English file
// (real PDF, ≤ 25 MB, no password, not already any entry's English or Gujarati file). The old Gujarati file is removed;
// a failed upload keeps it. Audited learn_pdf.gujarati_uploaded / learn_pdf.gujarati_replaced.
router.put('/:id/gujarati-file', validate(idParam, 'params'), L.uploadPdf, async (req, res) => {
  const { id } = req.validated.params;
  await load(id);
  const f = L.fileOf(req, 'file');
  const a = await L.inspectPdf(f);
  const dup = await duplicateOf(a.sha256, { id, lang: 'gu' });
  if (dup) throw dup;
  const rel = await L.storePdf(a);
  const before = await keepingFiles([rel], () => change(id, { pdf_gu_path: rel, pdf_gu_sha256: a.sha256, pdf_gu_size: a.size, page_count_gu: a.pageCount }, req.admin.id));
  if (before.pdf_gu_path !== rel) await L.removeIfUnused(before.pdf_gu_path);
  await audit(req, before.pdf_gu_path ? 'learn_pdf.gujarati_replaced' : 'learn_pdf.gujarati_uploaded', { entityType: 'learn_pdf', entityId: id, details: {
    fileName: fileName(f), size: a.size, pageCount: a.pageCount, version: short(a.sha256), ...(before.pdf_gu_path ? { previousVersion: short(before.pdf_gu_sha256) } : {}) } });
  res.json({ pdf: L.adminPdfView(await load(id)) });
});

// Removes the Gujarati PDF (the English one stays required). 404 GUJARATI_FILE_NOT_FOUND when there is none.
router.delete('/:id/gujarati-file', validate(idParam, 'params'), async (req, res) => {
  const { id } = req.validated.params;
  if (!(await load(id)).pdf_gu_path) throw notFound('GUJARATI_FILE_NOT_FOUND', 'This PDF has no Gujarati file');
  const before = await change(id, { pdf_gu_path: null, pdf_gu_sha256: null, pdf_gu_size: null, page_count_gu: null }, req.admin.id);
  await L.removeIfUnused(before.pdf_gu_path);
  await audit(req, 'learn_pdf.gujarati_removed', { entityType: 'learn_pdf', entityId: id, details: { version: short(before.pdf_gu_sha256), size: Number(before.pdf_gu_size) } });
  res.json({ pdf: L.adminPdfView(await load(id)) });
});

// The cover (multipart, PNG / JPEG in the field "file"): upload, replace or remove. The old picture is removed.
router.put('/:id/cover', validate(idParam, 'params'), uploadImage, async (req, res) => {
  const { id } = req.validated.params;
  await load(id);
  const c = await L.storeCover(req.file);
  const before = await keepingFiles([c.path], () => change(id, { cover_path: c.path, cover_sha256: c.sha256, cover_width: c.width, cover_height: c.height }, req.admin.id));
  await L.removeIfUnused(before.cover_path);
  await audit(req, before.cover_path ? 'learn_pdf.cover_replaced' : 'learn_pdf.cover_uploaded', { entityType: 'learn_pdf', entityId: id, details: {
    fileName: fileName(req.file), size: c.size, version: short(c.sha256), ...(before.cover_path ? { previousVersion: short(before.cover_sha256) } : {}) } });
  res.json({ pdf: L.adminPdfView(await load(id)) });
});

router.delete('/:id/cover', validate(idParam, 'params'), async (req, res) => {
  const { id } = req.validated.params;
  if (!(await load(id)).cover_path) throw notFound('COVER_NOT_FOUND', 'This PDF has no cover');
  const before = await change(id, { cover_path: null, cover_sha256: null, cover_width: null, cover_height: null }, req.admin.id);
  await L.removeIfUnused(before.cover_path);
  await audit(req, 'learn_pdf.cover_removed', { entityType: 'learn_pdf', entityId: id, details: { version: short(before.cover_sha256) } });
  res.json({ pdf: L.adminPdfView(await load(id)) });
});

// Publish (the app lists it) / unpublish (hidden from the app). Repeating the call changes nothing.
const setPublished = (to, action) => async (req, res) => {
  const { id } = req.validated.params;
  const before = await load(id);
  if (!!before.is_published !== to) {
    await change(id, { is_published: to ? 1 : 0 }, req.admin.id);
    await audit(req, `learn_pdf.${action}`, { entityType: 'learn_pdf', entityId: id, details: { titleEn: before.title_en } });
  }
  res.json({ pdf: L.adminPdfView(await load(id)) });
};
router.post('/:id/publish', validate(idParam, 'params'), setPublished(true, 'published'));
router.post('/:id/unpublish', validate(idParam, 'params'), setPublished(false, 'unpublished'));

// Deletes the entry, its English and Gujarati files and its cover.
router.delete('/:id', validate(idParam, 'params'), async (req, res) => {
  const row = await tx(async (c) => {
    const r = await load(req.validated.params.id, c.query, 'FOR UPDATE');
    await c.query('DELETE FROM sanatan_pdfs WHERE id = ?', [r.id]);
    return r;
  });
  await L.removeIfUnused(row.pdf_path, row.pdf_gu_path, row.cover_path);
  await audit(req, 'learn_pdf.deleted', { entityType: 'learn_pdf', entityId: row.id, details: {
    titleEn: row.title_en, version: short(row.pdf_sha256), ...(row.pdf_gu_path ? { gujaratiVersion: short(row.pdf_gu_sha256) } : {}) } });
  res.json({ deleted: true, id: Number(row.id) });
});

module.exports = router;
