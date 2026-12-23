const express = require('express');
const { z } = require('zod');
const { query } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { notFound, forbidden } = require('../../utils/errors');
const D = require('../../utils/dressup');
const svc = require('../../services/thakorjiShangar');

// Thakorji Shangar admin (client request, Dec 2026). Same roles as the rest of the Dress Up admin: names, order and
// active for Full Admin and Content Editor; prices and locking / unlocking a category Full Admin only (403
// ROLE_FORBIDDEN; a Content Editor still sees the lock state in the list). Every
// change is audited. Items are created by migration 043 from the app's catalogue (the artwork lives in the app), so
// there is no upload or delete here: an admin deactivates an item instead.
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const nameEn = z.string().trim().min(1).max(80).transform((s) => s.normalize('NFC'));
const nameGu = z.string().trim().max(80).transform((s) => s.normalize('NFC') || null);
const keyParam = z.object({ catalogKey: z.string().trim().regex(svc.CATALOG_KEY) });
const diff = (before, after, keys) => Object.fromEntries(keys.filter((k) => before[k] !== after[k]).map((k) => [k, { from: before[k], to: after[k] }]));

router.get('/', validate(z.object({ group: z.enum(svc.GROUP_KEYS).optional() }), 'query'), async (req, res) => {
  res.json({ ...(await svc.adminList(req.validated.query.group ?? null)), limits: { maxPrice: D.MAX_PRICE, maxShangars: D.MAX_SHANGARS } });
});

router.get('/items/:catalogKey', validate(keyParam, 'params'), async (req, res) => {
  res.json({ item: await svc.adminItem(req.validated.params.catalogKey) });
});

// Price (Full Admin; 0 = Free, owned by every profile), names, active, display order inside the group. Unlike uploaded
// items, a Free item CAN be given a price here (the client sets Free / paid per item after the seed).
router.patch('/items/:catalogKey', validate(keyParam, 'params'), validate(z.object({
  nameEn: nameEn.optional(), nameGu: nameGu.nullable().optional(), price: z.number().int().min(0).max(D.MAX_PRICE).optional(),
  active: z.boolean().optional(), sortOrder: z.number().int().min(-32768).max(32767).optional(),
}).refine((b) => Object.keys(b).length > 0, 'Send at least one field')), async (req, res) => {
  const b = req.body;
  if (b.price !== undefined && req.admin.role !== 'full_admin') throw forbidden('ROLE_FORBIDDEN', 'Only a Full Admin can change prices');
  const before = await svc.itemByKey(req.validated.params.catalogKey);
  const cols = { nameEn: 'name_en', nameGu: 'name_gu', price: 'price', active: 'is_active', sortOrder: 'sort_order' };
  const keys = Object.keys(b);
  const val = (k) => (k === 'active' ? (b[k] ? 1 : 0) : b[k]);
  await query(`UPDATE dressup_items SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map(val), req.admin.id, before.id]);
  const after = await svc.itemByKey(before.catalog_key);
  const pick = (r) => ({ nameEn: r.name_en, nameGu: r.name_gu ?? null, price: Number(r.price), active: !!r.is_active, sortOrder: Number(r.sort_order) });
  const changed = diff(pick(before), pick(after), keys);
  if (Object.keys(changed).length) {
    await audit(req, 'dressup.shangar_item_updated', { entityType: 'dressup_item', entityId: before.catalog_key, details: { itemId: Number(before.id), ...changed } });
  }
  res.json({ item: await svc.adminItem(before.catalog_key) });
});

// Lock or unlock one of Thakorji's categories (Full Admin only, like prices): { locked }. Locked = the app shows it locked; its items cannot be bought
// or saved in a look (409 CATEGORY_LOCKED). Looks saved before stay as they are.
router.patch('/categories/:category', validate(z.object({ category: z.string().min(1).max(30) }), 'params'),
  validate(z.object({ locked: z.boolean() })), async (req, res) => {
    if (req.admin.role !== 'full_admin') throw forbidden('ROLE_FORBIDDEN', 'Only a Full Admin can lock or unlock a category');
    const idol = await svc.loadIdol();
    const find = async () => (await query('SELECT * FROM dressup_categories WHERE idol_id = ? AND category_key = ?', [idol.id, req.validated.params.category]))[0];
    const before = await find();
    if (!before) throw notFound('CATEGORY_NOT_FOUND', 'Category not found');
    if (!!before.is_locked !== req.body.locked) {
      await query('UPDATE dressup_categories SET is_locked = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [req.body.locked ? 1 : 0, req.admin.id, before.id]);
      await audit(req, req.body.locked ? 'dressup.category_locked' : 'dressup.category_unlocked',
        { entityType: 'dressup_category', entityId: `${svc.IDOL}:${before.category_key}`, details: { locked: { from: !!before.is_locked, to: req.body.locked } } });
    }
    res.json({ category: svc.categoryView(await find()) });
  });

module.exports = router;
