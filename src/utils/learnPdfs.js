const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { query } = require('../db');
const { ApiError, badRequest } = require('./errors');
const { storeFile, removeFile, fileUrl } = require('./music');
const { inspectImage, IMAGE_MAX_MB } = require('./questions');

// Learn tab, part 1 (Milestone 3): the Sanatan PDF library. Upload checks, file storage and the views the app and the
// Admin Panel get. Same storage as music: MEDIA_DIR/learn/…/<sha256>.<ext>, served at /media with a 1-year immutable
// cache. The uploaded file name is never used as a path; it is only checked for its extension and kept in the audit log.

const MAX_MB = 25;
const MAX_BYTES = MAX_MB * 1024 * 1024;
const MAX = { title: 150, description: 500 };
const FOLDERS = { pdf: 'learn/pdfs', cover: 'learn/covers' };
const PDF_MIME = 'application/pdf';

/** multer for the given file fields, in memory, at most 25 MB a file. Errors become the API's error shape. */
const upload = (names, hint) => (req, res, next) => {
  multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: names.length, fields: 10, fieldSize: 10000 } })
    .fields(names.map((name) => ({ name, maxCount: 1 })))(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(err.field === 'cover' ? coverTooLarge() : pdfTooLarge());
      if (err instanceof multer.MulterError) return next(badRequest('UPLOAD_INVALID', hint));
      return next(err);
    });
};
const pdfTooLarge = () => new ApiError(413, 'FILE_TOO_LARGE', `The PDF is larger than ${MAX_MB} MB`);
const coverTooLarge = () => new ApiError(413, 'FILE_TOO_LARGE', `The cover image is larger than ${IMAGE_MAX_MB} MB`);
const uploadPdfAndCover = upload(['file', 'cover'], 'Send one PDF in the form field "file" and at most one picture in "cover"');
const uploadPdf = upload(['file'], 'Send one PDF in the form field "file"');
const fileOf = (req, name) => req.files?.[name]?.[0];

/**
 * Checks the uploaded PDF: extension, declared type, the first bytes, and that the document can really be opened (which
 * also gives the page count). Returns { ext, buffer, sha256, size, pageCount }.
 * 400 FILE_REQUIRED / FILE_TYPE_NOT_ALLOWED / PDF_INVALID / PDF_PASSWORD_PROTECTED, 413 FILE_TOO_LARGE.
 */
async function inspectPdf(file) {
  if (!file || !file.buffer || !file.buffer.length) throw badRequest('FILE_REQUIRED', 'Choose a PDF file (form field "file")');
  const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
  const declared = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (ext !== 'pdf' || declared !== PDF_MIME) {
    throw badRequest('FILE_TYPE_NOT_ALLOWED', 'Only PDF files can be uploaded', { extension: ext || null, type: declared || null, allowed: ['pdf'] });
  }
  if (file.buffer.length > MAX_BYTES) throw pdfTooLarge();
  const invalid = () => badRequest('PDF_INVALID', 'This file is not a valid PDF');
  if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw invalid();
  let pageCount = 0;
  let doc = null;
  try {
    const { getDocumentProxy } = await import('unpdf');
    doc = await getDocumentProxy(new Uint8Array(file.buffer), { verbosity: 0 });   // a copy: the reader takes the bytes over
    await doc.getPage(1);
    pageCount = doc.numPages;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw badRequest('PDF_PASSWORD_PROTECTED', 'This PDF needs a password to open: upload it without a password');
    throw invalid();
  } finally {
    if (doc) await doc.loadingTask.destroy().catch(() => {});
  }
  if (!Number.isInteger(pageCount) || pageCount < 1) throw invalid();
  return { ext: 'pdf', buffer: file.buffer, size: file.buffer.length, pageCount, sha256: crypto.createHash('sha256').update(file.buffer).digest('hex') };
}

const storePdf = (a) => storeFile(FOLDERS.pdf, a);

/** Checks and stores a cover: PNG or JPEG, ≤ 5 MB, ≤ 4096 px a side (the rules of every other picture). */
async function storeCover(file) {
  if (file && file.buffer && file.buffer.length > IMAGE_MAX_MB * 1024 * 1024) throw coverTooLarge();
  return inspectImage(file, FOLDERS.cover);
}

/** Removes stored files that no Sanatan PDF refers to any more. */
async function removeIfUnused(...rels) {
  for (const rel of new Set(rels.filter(Boolean))) {
    const n = (await query('SELECT COUNT(*) AS n FROM sanatan_pdfs WHERE pdf_path = ? OR pdf_gu_path = ? OR cover_path = ?', [rel, rel, rel]))[0].n;
    if (!Number(n)) await removeFile(rel);
  }
}

// ---------- views ----------

const version = (sha) => sha.slice(0, 16);

/** One PDF file of an entry; every field null when the entry has no file in that language (only possible for gu). */
const fileView = (path_, sha, size, pages) => (path_
  ? { url: fileUrl(path_), version: version(sha), mimeType: PDF_MIME, size: Number(size), pageCount: Number(pages) }
  : { url: null, version: null, mimeType: null, size: null, pageCount: null });

/**
 * What the app gets. Texts in both languages, gu null when missing (the app falls back to English, as everywhere).
 * files.en is the required English PDF (also at the top level: url, version, size, pageCount, as before); files.gu the
 * optional Gujarati PDF (all fields null when there is none: open the English one then).
 */
const pdfView = (r) => ({
  id: Number(r.id),
  title: { en: r.title_en, gu: r.title_gu ?? null },
  description: { en: r.description_en ?? null, gu: r.description_gu ?? null },
  cover: r.cover_path ? { url: fileUrl(r.cover_path), version: version(r.cover_sha256), width: Number(r.cover_width), height: Number(r.cover_height) } : null,
  url: fileUrl(r.pdf_path), version: version(r.pdf_sha256), mimeType: PDF_MIME, size: Number(r.pdf_size), pageCount: Number(r.page_count),
  files: {
    en: fileView(r.pdf_path, r.pdf_sha256, r.pdf_size, r.page_count),
    gu: fileView(r.pdf_gu_path, r.pdf_gu_sha256, r.pdf_gu_size, r.page_count_gu),
  },
});
const adminPdfView = (r) => ({
  ...pdfView(r), published: !!r.is_published, sortOrder: Number(r.sort_order), sha256: r.pdf_sha256, sha256Gu: r.pdf_gu_sha256 ?? null,
  createdBy: r.created_by == null ? null : Number(r.created_by), createdAt: r.created_at,
  updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at,
});

const publishedPdfs = async () =>
  (await query('SELECT * FROM sanatan_pdfs WHERE is_published = 1 ORDER BY sort_order, id')).map(pdfView);

const limits = () => ({
  maxBytes: MAX_BYTES, maxMb: MAX_MB, extensions: ['pdf'], coverMaxMb: IMAGE_MAX_MB, coverExtensions: ['png', 'jpg'],
  titleMax: MAX.title, descriptionMax: MAX.description,
});

module.exports = { MAX, MAX_BYTES, uploadPdfAndCover, uploadPdf, fileOf, inspectPdf, storePdf, storeCover, removeIfUnused, pdfView, adminPdfView, publishedPdfs, limits };
