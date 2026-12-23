const crypto = require('crypto');
const { query, tx } = require('../db');
const { ApiError, badRequest, notFound } = require('../utils/errors');
const sparks = require('./sparks');
const dressup = require('./dressup');
const { MAX_SHANGARS } = require('../utils/dressup');

/**
 * Thakorji Shangar (client request, Dec 2026; Dress Up, contract 6.1). The app's local Shangar engine
 * (ThakorjiShangarCatalog.cs) draws the artwork from its own sprite atlases; the server knows each item only by its
 * STABLE catalog key "<group>:<slug>" (slug of the English name, e.g. "top:lotus"; migration 043,
 * docs/thakorji-shangar-keys.md): adding, removing or reordering items in the app never moves a purchase or a saved
 * look to another item. The server is the authority on prices, ownership, locks and saved looks.
 *
 * Reuses Dress Up: items are dressup_items rows with source 'local_atlas'; buying goes through services/dressup.buy
 * (Sparks ledger, one purchase per item per profile, idempotent on transactionId); saved looks are profile_shangars
 * rows with source 'local_atlas' (the same 50-look limit, counted together with the other saved Shangars) whose
 * profile_shangar_items hold one item per GROUP.
 */

const IDOL = 'thakorji';
const SOURCE = 'local_atlas';

/** The 14 groups of ThakorjiShangarCatalog.cs, in the app's order, with the Satsang Spark category each belongs to. */
const GROUPS = [
  { key: 'head', en: 'Mukut & pagh', gu: 'મુગટ અને પાઘ', category: 'headwear' },
  { key: 'kalgi', en: 'Kalgi', gu: 'કલગી', category: 'headwear' },
  { key: 'top', en: 'Tops', gu: 'ઉપરનાં વાઘા', category: 'upper_wear' },
  { key: 'skirt', en: 'Ghagharo', gu: 'ઘાઘરો', category: 'lower_wear' },
  { key: 'lengha', en: 'Churidar', gu: 'ચૂડીદાર', category: 'lower_wear' },
  { key: 'khes', en: 'Khes', gu: 'ખેસ', category: 'bracelets' },
  { key: 'haar', en: 'Haar', gu: 'હાર', category: 'accessories' },
  { key: 'flowers', en: 'Flowers', gu: 'ફૂલમાળા', category: 'accessories' },
  { key: 'hand', en: 'In hand', gu: 'હાથમાં', category: 'accessories' },
  { key: 'jewelry', en: 'Ornaments', gu: 'આભૂષણ', category: 'bracelets' },
  { key: 'shoes', en: 'Mojaris', gu: 'મોજડી', category: 'shoes' },
  { key: 'earrings', en: 'Earrings', gu: 'કુંડળ', category: 'earrings' },
  { key: 'scene', en: 'Background', gu: 'પૃષ્ઠભૂમિ', category: 'backgrounds' },
  { key: 'gadi', en: 'Gadi', gu: 'ગાદી', category: 'accessories' },
];
const GROUP_KEYS = GROUPS.map((g) => g.key);
const groupIndex = (k) => GROUP_KEYS.indexOf(k);
/** "<group>:<slug>": slug = lower-case letters / digits, words joined with single hyphens; at most 30 characters. */
const CATALOG_KEY = /^(?=.{3,30}$)[a-z]{1,20}:[a-z0-9]+(?:-[a-z0-9]+)*$/;

const names = (r) => ({ en: r.name_en, gu: r.name_gu ?? null });
const groupView = (g) => ({ key: g.key, name: { en: g.en, gu: g.gu }, category: g.category });
const categoryView = (c) => ({ key: c.category_key, name: names(c), layerOrder: Number(c.layer_order), locked: !!c.is_locked });
const byGroupThenOrder = (a, b) => groupIndex(a.group_key) - groupIndex(b.group_key) || a.sort_order - b.sort_order || a.id - b.id;

async function loadIdol(q = query) {
  const idol = (await q('SELECT * FROM dressup_idols WHERE idol_key = ?', [IDOL]))[0];
  if (!idol) throw notFound('IDOL_NOT_FOUND', 'Idol not found');
  return idol;
}

/** Thakorji's categories (layer order) and its local atlas items (with their category key and lock). */
async function loadCatalog(q = query) {
  const idol = await loadIdol(q);
  const categories = await q('SELECT * FROM dressup_categories WHERE idol_id = ? ORDER BY layer_order, id', [idol.id]);
  const items = (await q(`SELECT i.*, c.category_key, c.is_locked AS category_locked FROM dressup_items i
                            JOIN dressup_categories c ON c.id = i.category_id
                           WHERE i.idol_id = ? AND i.source = ?`, [idol.id, SOURCE])).sort(byGroupThenOrder);
  return { idol, categories, items };
}

const itemView = (r) => ({
  catalogKey: r.catalog_key, group: r.group_key, category: r.category_key, name: names(r), price: Number(r.price),
  free: Number(r.price) === 0, active: !!r.is_active, locked: !!r.category_locked, sortOrder: Number(r.sort_order),
});

/**
 * GET /profiles/:id/dressup/thakorji-shangar: every Thakorji catalog item (inactive too, flagged, so a saved look can
 * still be drawn; the app offers active ones only) with owned yes/no for this profile, plus categories with their lock.
 * catalogVersion changes whenever anything but ownership / balance changes.
 */
async function appCatalog(profileId) {
  const { idol, categories, items } = await loadCatalog();
  const { owned } = await dressup.ownedItemIds(profileId, null, SOURCE);
  const own = new Set(owned);
  const base = {
    idol: IDOL, active: !!idol.is_active,
    categories: categories.map(categoryView),
    lockedCategories: categories.filter((c) => c.is_locked).map((c) => c.category_key),
    groups: GROUPS.map(groupView),
    items: items.map(itemView),
  };
  const catalogVersion = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex').slice(0, 16);
  return {
    ...base, catalogVersion,
    items: base.items.map((v, i) => ({ ...v, owned: own.has(Number(items[i].id)) })),
    profileId, sparks: (await sparks.getBalance(profileId)).balance, maxShangars: MAX_SHANGARS,
  };
}

/** The local atlas item with this catalog key (404 ITEM_NOT_FOUND). */
async function itemByKey(catalogKey, q = query) {
  const r = (await q(`SELECT i.*, c.category_key, c.is_locked AS category_locked FROM dressup_items i
                        JOIN dressup_idols d ON d.id = i.idol_id JOIN dressup_categories c ON c.id = i.category_id
                       WHERE d.idol_key = ? AND i.source = ? AND i.catalog_key = ?`, [IDOL, SOURCE, String(catalogKey)]))[0];
  if (!r) throw notFound('ITEM_NOT_FOUND', 'Shangar item not found', { catalogKey });
  return r;
}

/**
 * Buys one item by catalog key: services/dressup.buy (Sparks checked and spent on the server, one purchase per item
 * per profile under the profile row lock, idempotent on transactionId). 409 ALREADY_OWNED (bought, or free),
 * INSUFFICIENT_SPARKS, ITEM_UNAVAILABLE, CATEGORY_LOCKED, TRANSACTION_ID_CONFLICT; 404 ITEM_NOT_FOUND.
 */
async function buy(profileId, catalogKey, transactionId) {
  const item = await itemByKey(catalogKey);
  const r = await dressup.buy(profileId, Number(item.id), transactionId);
  return { ...r, catalogKey: item.catalog_key };
}

const lookView = (s, rows) => ({
  id: Number(s.id), idol: IDOL, name: s.name ?? null,
  catalogKeys: rows.filter((x) => x.shangar_id === s.id).sort(byGroupThenOrder).map((x) => x.catalog_key),
  createdAt: s.created_at,
});

/** This profile's saved Thakorji Shangar looks, newest first. */
async function listLooks(profileId) {
  const looks = await query(`SELECT s.* FROM profile_shangars s WHERE s.profile_id = ? AND s.source = ? ORDER BY s.id DESC`, [profileId, SOURCE]);
  if (!looks.length) return [];
  const rows = await query(`SELECT si.shangar_id, i.id, i.catalog_key, i.group_key, i.sort_order FROM profile_shangar_items si
                              JOIN dressup_items i ON i.id = si.item_id
                             WHERE si.shangar_id IN (${looks.map(() => '?').join(',')})`, looks.map((s) => s.id));
  return looks.map((s) => lookView(s, rows));
}

/**
 * Saves a look: 1–14 catalog keys, at most one per group (the same rules as the other saved Shangars: owned or free,
 * active, at most MAX_SHANGARS looks per profile counted together, optional blocked-words-checked name).
 * 400 UNKNOWN_CATALOG_KEY / DUPLICATE_GROUP, 409 ITEM_UNAVAILABLE / CATEGORY_LOCKED / SHANGAR_LIMIT,
 * 403 ITEM_NOT_OWNED, 404 IDOL_NOT_FOUND (Thakorji switched off).
 */
async function saveLook(profileId, catalogKeys, name = null) {
  name = await dressup.checkShangarName(name);
  const keys = [...new Set(catalogKeys)];
  const id = await tx(async (c) => {
    await c.query('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [profileId]);
    const { idol, items } = await loadCatalog(c.query);
    if (!idol.is_active) throw notFound('IDOL_NOT_FOUND', 'Idol not found');
    const byKey = new Map(items.map((r) => [r.catalog_key, r]));
    const unknown = keys.filter((k) => !byKey.has(k));
    if (unknown.length) throw badRequest('UNKNOWN_CATALOG_KEY', `Unknown Shangar item: ${unknown.join(', ')}`, { catalogKeys: unknown });
    const chosen = keys.map((k) => byKey.get(k));
    const groups = chosen.map((r) => r.group_key);
    const twice = [...new Set(groups.filter((g, i) => groups.indexOf(g) !== i))];
    if (twice.length) throw badRequest('DUPLICATE_GROUP', 'Choose at most one item per group', { groups: twice });
    const inactive = chosen.filter((r) => !r.is_active).map((r) => r.catalog_key);
    if (inactive.length) throw new ApiError(409, 'ITEM_UNAVAILABLE', 'Some items are not available any more', { catalogKeys: inactive });
    const locked = chosen.filter((r) => r.category_locked);
    if (locked.length) {
      throw new ApiError(409, 'CATEGORY_LOCKED', 'Some categories are locked for now', {
        catalogKeys: locked.map((r) => r.catalog_key), categories: [...new Set(locked.map((r) => r.category_key))] });
    }
    const { owned } = await dressup.ownedItemIds(profileId, c, SOURCE);
    const notOwned = chosen.filter((r) => !owned.includes(Number(r.id))).map((r) => r.catalog_key);
    if (notOwned.length) throw new ApiError(403, 'ITEM_NOT_OWNED', 'This profile does not own all of these items', { catalogKeys: notOwned });
    const n = Number((await c.query('SELECT COUNT(*) AS n FROM profile_shangars WHERE profile_id = ?', [profileId]))[0].n);
    if (n >= MAX_SHANGARS) throw new ApiError(409, 'SHANGAR_LIMIT', `At most ${MAX_SHANGARS} Shangars can be saved: delete one first`, { max: MAX_SHANGARS });
    const r = await c.query('INSERT INTO profile_shangars (profile_id, idol_id, source, name, created_at) VALUES (?,?,?,?,UTC_TIMESTAMP())',
      [profileId, idol.id, SOURCE, name]);
    for (const it of chosen) {
      await c.query('INSERT INTO profile_shangar_items (shangar_id, category_id, group_key, item_id) VALUES (?,?,?,?)',
        [r.insertId, it.category_id, it.group_key, it.id]);
    }
    return r.insertId;
  });
  return (await listLooks(profileId)).find((s) => s.id === Number(id));
}

/** Deletes one of this profile's saved Thakorji Shangar looks (another profile's → 404 SHANGAR_NOT_FOUND). */
async function deleteLook(profileId, lookId) {
  const r = await query('DELETE FROM profile_shangars WHERE id = ? AND profile_id = ? AND source = ?', [lookId, profileId, SOURCE]);
  if (!r.affectedRows) throw notFound('SHANGAR_NOT_FOUND', 'Saved Shangar not found');
}

// ---------- Admin Panel ----------

const adminItemView = (r, owned = 0, inLooks = 0) => ({
  ...itemView(r), id: Number(r.id), ownedCount: Number(owned), savedShangars: Number(inLooks),
  createdAt: r.created_at, updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at,
});

async function usage() {
  const owned = new Map((await query(`SELECT o.item_id, COUNT(*) AS n FROM profile_dressup_items o JOIN dressup_items i ON i.id = o.item_id
                                       WHERE i.source = ? GROUP BY o.item_id`, [SOURCE])).map((r) => [Number(r.item_id), r.n]));
  const looks = new Map((await query(`SELECT si.item_id, COUNT(*) AS n FROM profile_shangar_items si JOIN dressup_items i ON i.id = si.item_id
                                       WHERE i.source = ? GROUP BY si.item_id`, [SOURCE])).map((r) => [Number(r.item_id), r.n]));
  return { owned, looks };
}

/** GET /admin/dressup/thakorji-shangar[?group=]: categories (with locks) and the groups with all their items. */
async function adminList(group = null) {
  const { idol, categories, items } = await loadCatalog();
  const { owned, looks } = await usage();
  const groups = GROUPS.filter((g) => !group || g.key === group).map((g) => ({
    ...groupView(g),
    items: items.filter((r) => r.group_key === g.key).map((r) => adminItemView(r, owned.get(Number(r.id)), looks.get(Number(r.id)))),
  }));
  return { idol: IDOL, idolActive: !!idol.is_active, categories: categories.map(categoryView), groups };
}

async function adminItem(catalogKey) {
  const r = await itemByKey(catalogKey);
  const { owned, looks } = await usage();
  return adminItemView(r, owned.get(Number(r.id)), looks.get(Number(r.id)));
}

module.exports = {
  IDOL, SOURCE, GROUPS, GROUP_KEYS, CATALOG_KEY, loadIdol, itemByKey, appCatalog, buy, listLooks, saveLook, deleteLook,
  adminList, adminItem, categoryView,
};
