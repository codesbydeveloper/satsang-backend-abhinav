const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const sharp = require('sharp');
const { query } = require('../db');
const { ApiError, badRequest } = require('./errors');
const { storeFile, removeFile, fileUrl } = require('./music');

// Dress Up (Milestone 2, chunk 2.5A, contract 6.1): PNG upload validation, thumbnails, file storage and the views the
// app and the Admin Panel get. Same storage as music: MEDIA_DIR/dressup/<kind>/<sha256>.png, served at /media with a
// 1-year immutable cache; the content hash is in the URL, so a new upload is a new URL (the app caches by version).

const MAX_MB = 5;
const MAX_BYTES = MAX_MB * 1024 * 1024;
const THUMB_SIZE = 256;          // thumbnails fit inside 256×256 (aspect kept, transparent PNG)
const MAX_SHANGARS = 50;         // saved Shangars per profile
const MAX_OFFSET = 512;          // |offset x/y| in canvas pixels (a small nudge, not a re-layout)
const MAX_PRICE = 1000000;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FOLDERS = { base: 'dressup/base', item: 'dressup/items', thumb: 'dressup/thumbs' };

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const version = (sha) => sha.slice(0, 16);
const tooLarge = () => new ApiError(413, 'FILE_TOO_LARGE', `The image is larger than ${MAX_MB} MB`);

/** multer for one field "file", in memory, at most 5 MB. Errors become the API's error shape. */
const uploadPng = (req, res, next) => {
  multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1, fields: 20, fieldSize: 2000 } })
    .single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(tooLarge());
      if (err instanceof multer.MulterError) return next(badRequest('UPLOAD_INVALID', 'Send one PNG image in the form field "file"'));
      return next(err);
    });
};

/** A small transparent PNG thumbnail (fits inside THUMB_SIZE², never enlarged). */
async function makeThumb(buffer) {
  const b = await sharp(buffer).resize(THUMB_SIZE, THUMB_SIZE, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
  return { ext: 'png', buffer: b, sha256: sha256(b), size: b.length };
}

/**
 * Checks raw PNG bytes against the idol canvas and returns { ext, buffer, sha256, size, width, height, thumb }.
 * 400 IMAGE_INVALID (not a PNG) / IMAGE_NO_ALPHA (requireAlpha and no transparency) / IMAGE_SIZE_MISMATCH.
 */
async function inspectPngBuffer(buffer, canvas, { requireAlpha = true } = {}) {
  if (buffer.length > MAX_BYTES) throw tooLarge();
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) throw badRequest('IMAGE_INVALID', 'This file is not a valid PNG image');
  let meta;
  try { meta = await sharp(buffer).metadata(); } catch { /* unreadable */ }
  if (!meta || meta.format !== 'png' || !meta.width || !meta.height) throw badRequest('IMAGE_INVALID', 'This file is not a valid PNG image');
  if (requireAlpha && !meta.hasAlpha) {
    throw badRequest('IMAGE_NO_ALPHA', 'The PNG has no transparency (alpha channel): export it as a transparent PNG');
  }
  if (meta.width !== canvas.width || meta.height !== canvas.height) {
    throw badRequest('IMAGE_SIZE_MISMATCH', `The image must be exactly ${canvas.width}×${canvas.height} pixels (the idol canvas); this one is ${meta.width}×${meta.height}`,
      { width: meta.width, height: meta.height, expected: { width: canvas.width, height: canvas.height } });
  }
  let thumb;
  try { thumb = await makeThumb(buffer); } catch { throw badRequest('IMAGE_INVALID', 'This file is not a valid PNG image'); }
  return { ext: 'png', buffer, sha256: sha256(buffer), size: buffer.length, width: meta.width, height: meta.height, thumb };
}

/** The uploaded multer file: extension .png + declared image/png, then inspectPngBuffer. */
async function inspectUpload(file, canvas, opts) {
  if (!file || !file.buffer || !file.buffer.length) throw badRequest('FILE_REQUIRED', 'Choose a PNG image (form field "file")');
  const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
  const declared = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (ext !== 'png' || declared !== 'image/png') {
    throw badRequest('FILE_TYPE_NOT_ALLOWED', 'Only PNG images can be uploaded', { extension: ext || null, type: declared || null, allowed: ['png'] });
  }
  return inspectPngBuffer(file.buffer, canvas, opts);
}

/** Stores an inspected image and its thumbnail; returns { path, thumbPath }. */
async function storeImage(kind, a) {
  return { path: await storeFile(FOLDERS[kind], a), thumbPath: await storeFile(FOLDERS.thumb, a.thumb) };
}

/** Removes stored files that no idol or item refers to any more (two rows may share one file: same content). */
async function removeIfUnused(...rels) {
  for (const rel of new Set(rels.filter(Boolean))) {
    const n = (await query(
      `SELECT (SELECT COUNT(*) FROM dressup_items WHERE image_path = ? OR thumb_path = ?)
            + (SELECT COUNT(*) FROM dressup_idols WHERE base_path = ? OR base_thumb_path = ?) AS n`, [rel, rel, rel, rel]))[0].n;
    if (!Number(n)) await removeFile(rel);
  }
}

// ---------- views ----------

const thumbVersion = (p) => version(path.basename(p, '.png'));
const asset = (p, sha, extra = {}) => ({ url: fileUrl(p), version: version(sha), ...extra });
const names = (r) => ({ en: r.name_en, gu: r.name_gu ?? null });

/** What the app gets for one item. */
const itemView = (r) => ({
  id: Number(r.id), name: names(r), price: Number(r.price), sortOrder: Number(r.sort_order),
  offset: { x: Number(r.offset_x), y: Number(r.offset_y) }, placeholder: !!r.is_placeholder,
  image: asset(r.image_path, r.image_sha256, { width: Number(r.image_width), height: Number(r.image_height), size: Number(r.image_size) }),
  thumbnail: { url: fileUrl(r.thumb_path), version: version(r.thumb_sha256) },
});
const adminItemView = (r, idolKey, catKey, ownedCount = 0) => ({
  ...itemView(r), idol: idolKey, category: catKey, active: !!r.is_active, sha256: r.image_sha256, ownedCount: Number(ownedCount),
  createdBy: r.created_by == null ? null : Number(r.created_by), createdAt: r.created_at,
  updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at,
});
const baseView = (i) => (i.base_path ? {
  ...asset(i.base_path, i.base_sha256),
  thumbnail: i.base_thumb_path ? { url: fileUrl(i.base_thumb_path), version: thumbVersion(i.base_thumb_path) } : null,
  placeholder: !!i.base_is_placeholder,
} : null);
const categoryView = (c) => ({ key: c.category_key, name: names(c), layerOrder: Number(c.layer_order), locked: !!c.is_locked });
const idolHead = (i) => ({ key: i.idol_key, name: names(i), canvas: { width: Number(i.canvas_width), height: Number(i.canvas_height) }, base: baseView(i) });

const ITEM_ORDER = 'ORDER BY sort_order, id';
// Thakorji Shangar items (source 'local_atlas', artwork inside the app) have no image: they are listed by
// GET /profiles/{id}/dressup/thakorji-shangar and /admin/dressup/thakorji-shangar, never in these two catalogues.
const UPLOADED = "source = 'upload'";

/**
 * The app's catalogue: active idols, each with its categories in layer order and their ACTIVE items (sort order).
 * catalogVersion changes whenever anything the app shows changes (cache the catalogue by it).
 */
async function appCatalog() {
  const idols = await query('SELECT * FROM dressup_idols WHERE is_active = 1 ORDER BY sort_order, id');
  const cats = await query('SELECT * FROM dressup_categories ORDER BY layer_order, id');
  const items = await query(`SELECT * FROM dressup_items WHERE is_active = 1 AND ${UPLOADED} ${ITEM_ORDER}`);
  const out = idols.map((i) => ({
    ...idolHead(i),
    categories: cats.filter((c) => c.idol_id === i.id).map((c) => ({
      ...categoryView(c), items: items.filter((it) => it.category_id === c.id).map(itemView),
    })),
  }));
  return { catalogVersion: version(sha256(JSON.stringify(out))), idols: out };
}

/** The Admin Panel's view: every idol and item (inactive too) with how many profiles own each item. */
async function adminCatalog() {
  const idols = await query('SELECT * FROM dressup_idols ORDER BY sort_order, id');
  const cats = await query('SELECT * FROM dressup_categories ORDER BY layer_order, id');
  const items = await query(`SELECT * FROM dressup_items WHERE ${UPLOADED} ${ITEM_ORDER}`);
  const owned = new Map((await query('SELECT item_id, COUNT(*) AS n FROM profile_dressup_items GROUP BY item_id')).map((r) => [r.item_id, r.n]));
  return idols.map((i) => ({
    ...idolHead(i), active: !!i.is_active, updatedBy: i.updated_by == null ? null : Number(i.updated_by), updatedAt: i.updated_at,
    categories: cats.filter((c) => c.idol_id === i.id).map((c) => ({
      ...categoryView(c),
      items: items.filter((it) => it.category_id === c.id).map((it) => adminItemView(it, i.idol_key, c.category_key, owned.get(it.id))),
    })),
  }));
}

const limits = () => ({ maxBytes: MAX_BYTES, maxMb: MAX_MB, thumbnailSize: THUMB_SIZE, maxOffset: MAX_OFFSET, maxPrice: MAX_PRICE, maxShangars: MAX_SHANGARS });

module.exports = {
  MAX_MB, MAX_BYTES, THUMB_SIZE, MAX_SHANGARS, MAX_OFFSET, MAX_PRICE, FOLDERS,
  uploadPng, makeThumb, inspectPngBuffer, inspectUpload, storeImage, removeIfUnused,
  itemView, adminItemView, baseView, categoryView, appCatalog, adminCatalog, limits, version, sha256,
};
