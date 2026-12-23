const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { notFound, conflict, badRequest, forbidden } = require('../../utils/errors');
const D = require('../../utils/dressup');
const { seedPlaceholders } = require('../../utils/dressupPlaceholders');

// Dress Up admin (Milestone 2, chunk 2.5A, contract 6.1). Content work (images, names, order, active, offsets) is for
// Full Admin and Content Editor; prices and the idol canvas size are Full Admin only (403 ROLE_FORBIDDEN otherwise).
// Every change is audited. Uploads are multipart/form-data with the PNG in the field "file" (≤ 5 MB, exactly the idol
// canvas size; item PNGs must have an alpha channel). A thumbnail is generated for every image.
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const isFull = (req) => req.admin.role === 'full_admin';
const fullOnly = (req, what) => {
  if (!isFull(req)) throw forbidden('ROLE_FORBIDDEN', `Only a Full Admin can change ${what}`);
};

const loadIdol = async (key, q = query) => {
  const r = (await q('SELECT * FROM dressup_idols WHERE idol_key = ?', [key]))[0];
  if (!r) throw notFound('IDOL_NOT_FOUND', 'Idol not found');
  return r;
};
const loadCategory = async (idol, key, q = query) => {
  const r = (await q('SELECT * FROM dressup_categories WHERE idol_id = ? AND category_key = ?', [idol.id, key]))[0];
  if (!r) throw notFound('CATEGORY_NOT_FOUND', 'Category not found');
  return r;
};
const loadItem = async (id, q = query) => {
  const r = (await q(`SELECT i.*, d.idol_key, d.canvas_width, d.canvas_height, c.category_key FROM dressup_items i
                        JOIN dressup_idols d ON d.id = i.idol_id JOIN dressup_categories c ON c.id = i.category_id
                       WHERE i.id = ? AND i.source = 'upload'`, [id]))[0];   // Thakorji Shangar items: /admin/dressup/thakorji-shangar
  if (!r) throw notFound('ITEM_NOT_FOUND', 'Dress Up item not found');
  return r;
};
const ownedCount = async (id) => Number((await query('SELECT COUNT(*) AS n FROM profile_dressup_items WHERE item_id = ?', [id]))[0].n);
const itemOut = async (r) => D.adminItemView(r, r.idol_key, r.category_key, await ownedCount(r.id));
const canvasOf = (r) => ({ width: Number(r.canvas_width), height: Number(r.canvas_height) });
const fileName = (req) => String(req.file?.originalname || '').slice(0, 120);

const nameEn = (max) => z.string().trim().min(1).max(max).transform((s) => s.normalize('NFC'));
const nameGu = (max) => z.string().trim().max(max).transform((s) => s.normalize('NFC') || null);
const offset = z.coerce.number().int().min(-D.MAX_OFFSET).max(D.MAX_OFFSET);
const price = z.coerce.number().int().min(0).max(D.MAX_PRICE);
const sortOrder = z.coerce.number().int().min(-32768).max(32767);
const formBool = z.union([z.boolean(), z.enum(['true', 'false', '1', '0']).transform((s) => s === 'true' || s === '1')]);
const keyParam = z.object({ idol: z.string().min(1).max(20) });
const catParam = keyParam.extend({ category: z.string().min(1).max(30) });
const idParam = z.object({ id: z.coerce.number().int().positive() });
const atLeastOne = (s) => s.refine((b) => Object.keys(b).length > 0, 'Send at least one field');

/** from → to of the keys that changed. */
const diff = (before, after, keys) => Object.fromEntries(keys.filter((k) => before[k] !== after[k]).map((k) => [k, { from: before[k], to: after[k] }]));

router.get('/', async (_req, res) => {
  res.json({ idols: await D.adminCatalog(), limits: D.limits() });
});

// ---------- idols ----------

// Names and active (Full Admin + Content Editor); canvas size (Full Admin, only while the idol has no real artwork:
// placeholders are redrawn at the new size, real uploads would no longer fit → 409 CANVAS_LOCKED).
router.patch('/idols/:idol', validate(keyParam, 'params'), validate(atLeastOne(z.object({
  nameEn: nameEn(60).optional(), nameGu: nameGu(60).nullable().optional(), active: z.boolean().optional(),
  canvasWidth: z.number().int().min(64).max(4096).optional(), canvasHeight: z.number().int().min(64).max(4096).optional(),
}))), async (req, res) => {
  const before = await loadIdol(req.validated.params.idol);
  const b = req.body;
  const canvasChange = (b.canvasWidth !== undefined && b.canvasWidth !== Number(before.canvas_width))
    || (b.canvasHeight !== undefined && b.canvasHeight !== Number(before.canvas_height));
  if (b.canvasWidth !== undefined || b.canvasHeight !== undefined) fullOnly(req, 'the canvas size');
  if (canvasChange) {
    const real = Number((await query('SELECT COUNT(*) AS n FROM dressup_items WHERE idol_id = ? AND is_placeholder = 0', [before.id]))[0].n);
    if (real || (before.base_path && !before.base_is_placeholder)) {
      throw conflict('CANVAS_LOCKED', 'The canvas size can only change while this idol has placeholder art only (real images would no longer fit)');
    }
  }
  const cols = { nameEn: 'name_en', nameGu: 'name_gu', active: 'is_active', canvasWidth: 'canvas_width', canvasHeight: 'canvas_height' };
  const keys = Object.keys(b);
  const val = (k) => (k === 'active' ? (b[k] ? 1 : 0) : b[k]);
  await query(`UPDATE dressup_idols SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map(val), req.admin.id, before.id]);
  if (canvasChange) await seedPlaceholders({ idolKeys: [before.idol_key], createMissing: false });
  const after = await loadIdol(before.idol_key);
  const pick = (r) => ({ nameEn: r.name_en, nameGu: r.name_gu ?? null, active: !!r.is_active, canvasWidth: Number(r.canvas_width), canvasHeight: Number(r.canvas_height) });
  const changed = diff(pick(before), pick(after), keys);
  if (Object.keys(changed).length) await audit(req, 'dressup.idol_updated', { entityType: 'dressup_idol', entityId: before.idol_key, details: changed });
  res.json({ idol: (await D.adminCatalog()).find((i) => i.key === before.idol_key) });
});

// Upload or replace the base image (PNG, exactly the canvas size; transparency optional). Clears the placeholder flag.
router.put('/idols/:idol/base', D.uploadPng, validate(keyParam, 'params'), async (req, res) => {
  const before = await loadIdol(req.validated.params.idol);
  const a = await D.inspectUpload(req.file, canvasOf(before), { requireAlpha: false });
  const s = await D.storeImage('base', a);
  await query(`UPDATE dressup_idols SET base_path = ?, base_sha256 = ?, base_thumb_path = ?, base_is_placeholder = 0, updated_by = ?, updated_at = UTC_TIMESTAMP()
                WHERE id = ?`, [s.path, a.sha256, s.thumbPath, req.admin.id, before.id]);
  await D.removeIfUnused(before.base_path, before.base_thumb_path);
  await audit(req, `dressup.base_${before.base_path ? 'replaced' : 'uploaded'}`, { entityType: 'dressup_idol', entityId: before.idol_key, details: {
    fileName: fileName(req), size: a.size, version: D.version(a.sha256), ...(before.base_sha256 ? { previousVersion: D.version(before.base_sha256) } : {}) } });
  const after = await loadIdol(before.idol_key);
  res.status(before.base_path ? 200 : 201).json({ idol: before.idol_key, base: D.baseView(after) });
});

// ---------- categories ----------

// New layer order: every category key of the idol exactly once, first = drawn first (lowest layer).
router.put('/idols/:idol/categories/order', validate(keyParam, 'params'), validate(z.object({
  categories: z.array(z.string().min(1).max(30)).min(1).max(20),
})), async (req, res) => {
  const idol = await loadIdol(req.validated.params.idol);
  const order = req.body.categories;
  const result = await tx(async (c) => {
    const cats = await c.query('SELECT * FROM dressup_categories WHERE idol_id = ? ORDER BY layer_order, id FOR UPDATE', [idol.id]);
    const keys = cats.map((x) => x.category_key);
    if (order.length !== keys.length || new Set(order).size !== order.length || order.some((k) => !keys.includes(k))) {
      throw badRequest('ORDER_INVALID', 'Send every category of this idol exactly once', { categories: keys });
    }
    for (const [i, k] of order.entries()) {
      await c.query('UPDATE dressup_categories SET layer_order = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE idol_id = ? AND category_key = ?',
        [i + 1, req.admin.id, idol.id, k]);
    }
    return keys;
  });
  if (result.join() !== order.join()) {
    await audit(req, 'dressup.categories_reordered', { entityType: 'dressup_idol', entityId: idol.idol_key, details: { from: result, to: order } });
  }
  res.json({ idol: idol.idol_key, categories: order });
});

router.patch('/idols/:idol/categories/:category', validate(catParam, 'params'), validate(atLeastOne(z.object({
  nameEn: nameEn(60).optional(), nameGu: nameGu(60).nullable().optional(),
}))), async (req, res) => {
  const idol = await loadIdol(req.validated.params.idol);
  const before = await loadCategory(idol, req.validated.params.category);
  const b = req.body;
  const cols = { nameEn: 'name_en', nameGu: 'name_gu' };
  const keys = Object.keys(b);
  await query(`UPDATE dressup_categories SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map((k) => b[k]), req.admin.id, before.id]);
  const after = await loadCategory(idol, before.category_key);
  const pick = (r) => ({ nameEn: r.name_en, nameGu: r.name_gu ?? null });
  const changed = diff(pick(before), pick(after), keys);
  if (Object.keys(changed).length) {
    await audit(req, 'dressup.category_updated', { entityType: 'dressup_category', entityId: `${idol.idol_key}:${before.category_key}`, details: changed });
  }
  res.json({ category: D.categoryView(after) });
});

// New item order inside one category: every item id of the category exactly once (sort_order 1, 2, …).
router.put('/idols/:idol/categories/:category/items/order', validate(catParam, 'params'), validate(z.object({
  itemIds: z.array(z.number().int().positive()).min(1).max(500),
})), async (req, res) => {
  const idol = await loadIdol(req.validated.params.idol);
  const cat = await loadCategory(idol, req.validated.params.category);
  const order = req.body.itemIds;
  const result = await tx(async (c) => {
    const ids = (await c.query("SELECT id FROM dressup_items WHERE category_id = ? AND source = 'upload' ORDER BY sort_order, id FOR UPDATE", [cat.id])).map((r) => Number(r.id));
    if (order.length !== ids.length || new Set(order).size !== order.length || order.some((x) => !ids.includes(x))) {
      throw badRequest('ORDER_INVALID', 'Send every item of this category exactly once', { itemIds: ids });
    }
    for (const [i, id] of order.entries()) {
      await c.query('UPDATE dressup_items SET sort_order = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [i + 1, req.admin.id, id]);
    }
    return ids;
  });
  if (result.join() !== order.join()) {
    await audit(req, 'dressup.items_reordered', { entityType: 'dressup_category', entityId: `${idol.idol_key}:${cat.category_key}`, details: { from: result, to: order } });
  }
  res.json({ idol: idol.idol_key, category: cat.category_key, itemIds: order });
});

// ---------- items ----------

// multipart/form-data: file (transparent PNG, the idol canvas size), idol, category, nameEn, nameGu?, price? (Full
// Admin; default 0), sortOrder?, offsetX?, offsetY?, active? (default false: a new item reaches the app once activated).
router.post('/items', D.uploadPng, validate(z.object({
  idol: z.string().trim().min(1).max(20), category: z.string().trim().min(1).max(30),
  nameEn: nameEn(80), nameGu: nameGu(80).optional(), price: price.optional(), sortOrder: sortOrder.optional(),
  offsetX: offset.optional(), offsetY: offset.optional(), active: formBool.optional(),
})), async (req, res) => {
  const b = req.body;
  if (b.price !== undefined) fullOnly(req, 'prices');
  const idol = await loadIdol(b.idol);
  const cat = await loadCategory(idol, b.category);
  const a = await D.inspectUpload(req.file, canvasOf(idol));
  const s = await D.storeImage('item', a);
  const sort = b.sortOrder ?? Number((await query('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM dressup_items WHERE category_id = ?', [cat.id]))[0].n);
  const r = await query(
    `INSERT INTO dressup_items (idol_id, category_id, name_en, name_gu, image_path, image_sha256, image_width, image_height, image_size, thumb_path, thumb_sha256,
                                price, sort_order, is_active, offset_x, offset_y, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP())`,
    [idol.id, cat.id, b.nameEn, b.nameGu ?? null, s.path, a.sha256, a.width, a.height, a.size, s.thumbPath, a.thumb.sha256,
      b.price ?? 0, sort, b.active ? 1 : 0, b.offsetX ?? 0, b.offsetY ?? 0, req.admin.id]);
  const row = await loadItem(r.insertId);
  await audit(req, 'dressup.item_created', { entityType: 'dressup_item', entityId: row.id, details: {
    idol: idol.idol_key, category: cat.category_key, nameEn: row.name_en, price: Number(row.price), active: !!row.is_active,
    fileName: fileName(req), size: a.size, version: D.version(a.sha256) } });
  res.status(201).json({ item: await itemOut(row) });
});

router.get('/items/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ item: await itemOut(await loadItem(req.validated.params.id)) });
});

router.patch('/items/:id', validate(idParam, 'params'), validate(atLeastOne(z.object({
  nameEn: nameEn(80).optional(), nameGu: nameGu(80).nullable().optional(), price: price.optional(), sortOrder: sortOrder.optional(),
  active: z.boolean().optional(), offsetX: offset.optional(), offsetY: offset.optional(),
}))), async (req, res) => {
  const b = req.body;
  if (b.price !== undefined) fullOnly(req, 'prices');
  const before = await loadItem(req.validated.params.id);
  // A free item is owned by every profile: giving it a price would take it away from players → create a new item instead
  if (b.price !== undefined && b.price > 0 && Number(before.price) === 0) {
    throw conflict('FREE_ITEM_PRICE_LOCKED', 'A free item cannot be given a price (every profile already owns it): add a new item with the price instead');
  }
  const cols = { nameEn: 'name_en', nameGu: 'name_gu', price: 'price', sortOrder: 'sort_order', active: 'is_active', offsetX: 'offset_x', offsetY: 'offset_y' };
  const keys = Object.keys(b);
  const val = (k) => (k === 'active' ? (b[k] ? 1 : 0) : b[k]);
  await query(`UPDATE dressup_items SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map(val), req.admin.id, before.id]);
  const after = await loadItem(before.id);
  const pick = (r) => ({ nameEn: r.name_en, nameGu: r.name_gu ?? null, price: Number(r.price), sortOrder: Number(r.sort_order),
    active: !!r.is_active, offsetX: Number(r.offset_x), offsetY: Number(r.offset_y) });
  const changed = diff(pick(before), pick(after), keys);
  if (Object.keys(changed).length) await audit(req, 'dressup.item_updated', { entityType: 'dressup_item', entityId: before.id, details: changed });
  res.json({ item: await itemOut(after) });
});

// Replace the item's PNG (same rules as creating). Owners keep the item; the app downloads the new version. An
// uploaded image is real artwork: the placeholder flag is cleared (the placeholder seed leaves the item alone).
router.put('/items/:id/image', D.uploadPng, validate(idParam, 'params'), async (req, res) => {
  const before = await loadItem(req.validated.params.id);
  const a = await D.inspectUpload(req.file, canvasOf(before));
  const s = await D.storeImage('item', a);
  await query(`UPDATE dressup_items SET image_path = ?, image_sha256 = ?, image_width = ?, image_height = ?, image_size = ?, thumb_path = ?, thumb_sha256 = ?,
                 is_placeholder = 0, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
  [s.path, a.sha256, a.width, a.height, a.size, s.thumbPath, a.thumb.sha256, req.admin.id, before.id]);
  await D.removeIfUnused(before.image_path, before.thumb_path);
  await audit(req, 'dressup.item_image_replaced', { entityType: 'dressup_item', entityId: before.id, details: {
    fileName: fileName(req), size: a.size, version: D.version(a.sha256), previousVersion: D.version(before.image_sha256), wasPlaceholder: !!before.is_placeholder } });
  res.json({ item: await itemOut(await loadItem(before.id)) });
});

// Deletes the item and its files, unless a profile owns it or a saved Shangar uses it: then it is DEACTIVATED instead
// (owned items are permanent; the app stops offering it). Response { deleted, deactivated }.
router.delete('/items/:id', validate(idParam, 'params'), async (req, res) => {
  const row = await loadItem(req.validated.params.id);
  const owners = await ownedCount(row.id);
  const inLooks = Number((await query('SELECT COUNT(*) AS n FROM profile_shangar_items WHERE item_id = ?', [row.id]))[0].n);
  if (owners || inLooks) {
    await query('UPDATE dressup_items SET is_active = 0, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [req.admin.id, row.id]);
    await audit(req, 'dressup.item_deactivated', { entityType: 'dressup_item', entityId: row.id, details: {
      nameEn: row.name_en, reason: 'in_use', ownedBy: owners, savedShangars: inLooks, wasActive: !!row.is_active } });
    return res.json({ deleted: false, deactivated: true, id: Number(row.id), ownedBy: owners, savedShangars: inLooks });
  }
  try {
    await query('DELETE FROM dressup_items WHERE id = ?', [row.id]);
  } catch (e) {
    // bought or saved in a look between the check and the delete (FK RESTRICT)
    if (e.code !== 'ER_ROW_IS_REFERENCED_2') throw e;
    await query('UPDATE dressup_items SET is_active = 0, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [req.admin.id, row.id]);
    await audit(req, 'dressup.item_deactivated', { entityType: 'dressup_item', entityId: row.id, details: { nameEn: row.name_en, reason: 'in_use' } });
    return res.json({ deleted: false, deactivated: true, id: Number(row.id) });
  }
  await D.removeIfUnused(row.image_path, row.thumb_path);
  await audit(req, 'dressup.item_deleted', { entityType: 'dressup_item', entityId: row.id, details: {
    idol: row.idol_key, category: row.category_key, nameEn: row.name_en, price: Number(row.price), version: D.version(row.image_sha256) } });
  res.json({ deleted: true, deactivated: false, id: Number(row.id) });
});

module.exports = router;
