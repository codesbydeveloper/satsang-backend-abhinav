const { query, tx } = require('../db');
const { ApiError, badRequest, conflict, notFound } = require('../utils/errors');
const sparks = require('./sparks');
const { MAX_SHANGARS } = require('../utils/dressup');
const { loadWords, wordReason } = require('../utils/usernameFilter');

/**
 * Dress Up purchases and saved Shangars (Milestone 2, chunk 2.5A, contract 6.1). Everything belongs to the playable
 * profile (never pooled across a parent account). Owned items are permanent. Free items (price 0) are owned by every
 * profile without a row. Purchases spend Sparks through the ledger (type purchase, reference "dressup_item:<id>").
 */

const itemRef = (id) => `dressup_item:${id}`;

/**
 * Ids the profile owns: everything it bought + every active free item (of an active idol). source: 'upload' (the
 * uploaded-image items of GET /dressup/idols) or 'local_atlas' (Thakorji Shangar items known by catalog key).
 */
async function ownedItemIds(profileId, c, source = 'upload') {
  const q = c ? c.query : query;
  const bought = (await q(`SELECT o.item_id FROM profile_dressup_items o JOIN dressup_items i ON i.id = o.item_id
                            WHERE o.profile_id = ? AND i.source = ? ORDER BY o.item_id`, [profileId, source])).map((r) => Number(r.item_id));
  const free = (await q(`SELECT i.id FROM dressup_items i JOIN dressup_idols d ON d.id = i.idol_id
                          WHERE i.price = 0 AND i.is_active = 1 AND d.is_active = 1 AND i.source = ?`, [source])).map((r) => Number(r.id));
  return { bought, owned: [...new Set([...bought, ...free])].sort((a, b) => a - b) };
}

const shangarView = (s, items) => ({
  id: Number(s.id), idol: s.idol_key, name: s.name ?? null,
  items: Object.fromEntries(items.filter((x) => x.shangar_id === s.id).map((x) => [x.category_key, Number(x.item_id)])),
  createdAt: s.created_at,
});

async function listShangars(profileId) {
  const rows = await query(`SELECT s.*, d.idol_key FROM profile_shangars s JOIN dressup_idols d ON d.id = s.idol_id
                             WHERE s.profile_id = ? AND s.source = 'upload' ORDER BY s.id DESC`, [profileId]);
  if (!rows.length) return [];
  const items = await query(`SELECT si.shangar_id, si.item_id, c.category_key FROM profile_shangar_items si
                               JOIN dressup_categories c ON c.id = si.category_id
                              WHERE si.shangar_id IN (${rows.map(() => '?').join(',')}) ORDER BY c.layer_order`, rows.map((r) => r.id));
  return rows.map((s) => shangarView(s, items));
}

/** What GET /profiles/:id/dressup returns. */
async function profileState(profileId) {
  const { bought, owned } = await ownedItemIds(profileId);
  return {
    profileId, sparks: (await sparks.getBalance(profileId)).balance,
    ownedItemIds: owned, purchasedItemIds: bought, shangars: await listShangars(profileId), maxShangars: MAX_SHANGARS,
  };
}

const result = async (c, profileId, item, own, duplicate) => {
  const t = (await c.query('SELECT * FROM sparks_transactions WHERE transaction_id = ?', [own.transaction_id]))[0];
  return {
    duplicate, profileId, itemId: Number(item.id), pricePaid: Number(own.price_paid), acquiredAt: own.acquired_at,
    transaction: t ? sparks.appTxView(t) : null, balance: await sparks.getBalance(profileId, c),
  };
};

/**
 * Buys one item for the profile with its Sparks. Idempotent on transactionId: the same id for the same item again →
 * the first result (duplicate: true). 409 ALREADY_OWNED (bought before, or free), INSUFFICIENT_SPARKS,
 * ITEM_UNAVAILABLE (inactive item or idol), CATEGORY_LOCKED (its category is locked), TRANSACTION_ID_CONFLICT (id used for something else); 404 ITEM_NOT_FOUND.
 */
async function buy(profileId, itemId, transactionId) {
  const txId = sparks.normalizeTxId(transactionId);
  return tx(async (c) => {
    // the profile lock (same order as the ledger: profile first) serialises this profile's purchases
    if (!(await c.query('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [profileId]))[0]) throw notFound('PROFILE_NOT_FOUND', 'Profile not found');
    const item = (await c.query(`SELECT i.*, d.is_active AS idol_active, cat.is_locked AS category_locked FROM dressup_items i
                                   JOIN dressup_idols d ON d.id = i.idol_id JOIN dressup_categories cat ON cat.id = i.category_id
                                  WHERE i.id = ?`, [itemId]))[0];
    if (!item) throw notFound('ITEM_NOT_FOUND', 'Dress Up item not found');
    const own = (await c.query('SELECT * FROM profile_dressup_items WHERE profile_id = ? AND item_id = ?', [profileId, item.id]))[0];
    if (own) {
      if (own.transaction_id === txId) return result(c, profileId, item, own, true);
      throw conflict('ALREADY_OWNED', 'This profile already owns this item');
    }
    if (!item.is_active || !item.idol_active) throw conflict('ITEM_UNAVAILABLE', 'This item is not available');
    if (item.category_locked) throw conflict('CATEGORY_LOCKED', 'This category is locked for now');
    if (Number(item.price) === 0) throw conflict('ALREADY_OWNED', 'Free items are already owned by every profile');
    if ((await c.query('SELECT id FROM sparks_transactions WHERE transaction_id = ?', [txId]))[0]) {
      throw conflict('TRANSACTION_ID_CONFLICT', 'This transactionId was already used for a different Sparks transaction');
    }
    await sparks.spend({ profileId, amount: Number(item.price), transactionId: txId, reference: itemRef(item.id) }, c);
    await c.query('INSERT INTO profile_dressup_items (profile_id, item_id, price_paid, transaction_id, acquired_at) VALUES (?,?,?,?,UTC_TIMESTAMP())',
      [profileId, item.id, item.price, txId]);
    const row = (await c.query('SELECT * FROM profile_dressup_items WHERE profile_id = ? AND item_id = ?', [profileId, item.id]))[0];
    return result(c, profileId, item, row, false);
  });
}

/**
 * Saves a look: idol key + { categoryKey: itemId }, at least one category. Each item must be an active item of that
 * idol and category (400 CATEGORY_NOT_FOUND / ITEM_CATEGORY_MISMATCH, 409 ITEM_UNAVAILABLE) and owned or free
 * (403 ITEM_NOT_OWNED). At most MAX_SHANGARS per profile (409 SHANGAR_LIMIT).
 */
async function saveShangar(profileId, idolKey, items, name = null) {
  name = await checkShangarName(name);
  const id = await tx(async (c) => {
    await c.query('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [profileId]);
    const idol = (await c.query('SELECT * FROM dressup_idols WHERE idol_key = ? AND is_active = 1', [idolKey]))[0];
    if (!idol) throw notFound('IDOL_NOT_FOUND', 'Idol not found');
    const cats = new Map((await c.query('SELECT * FROM dressup_categories WHERE idol_id = ?', [idol.id])).map((r) => [r.category_key, r]));
    const entries = Object.entries(items);
    const unknown = entries.filter(([k]) => !cats.has(k)).map(([k]) => k);
    if (unknown.length) throw badRequest('CATEGORY_NOT_FOUND', `Unknown category for ${idol.name_en}: ${unknown.join(', ')}`, { categories: unknown });
    const ids = entries.map(([, v]) => v);
    // only uploaded-image items: Thakorji Shangar (local atlas) items are saved by catalog key (services/thakorjiShangar.js)
    const rows = new Map((await c.query(`SELECT * FROM dressup_items WHERE source = 'upload' AND id IN (${ids.map(() => '?').join(',')})`, ids)).map((r) => [Number(r.id), r]));
    const mismatch = entries.filter(([k, v]) => !rows.has(v) || rows.get(v).category_id !== cats.get(k).id).map(([k, v]) => ({ category: k, itemId: v }));
    if (mismatch.length) throw badRequest('ITEM_CATEGORY_MISMATCH', 'Each item must belong to its category of this idol', mismatch);
    const inactive = ids.filter((v) => !rows.get(v).is_active);
    if (inactive.length) throw new ApiError(409, 'ITEM_UNAVAILABLE', 'Some items are not available any more', { itemIds: inactive });
    const locked = entries.filter(([k]) => cats.get(k).is_locked).map(([k]) => k);
    if (locked.length) throw new ApiError(409, 'CATEGORY_LOCKED', 'Some categories are locked for now', { categories: locked });
    const { owned } = await ownedItemIds(profileId, c);
    const notOwned = ids.filter((v) => !owned.includes(v));
    if (notOwned.length) throw new ApiError(403, 'ITEM_NOT_OWNED', 'This profile does not own all of these items', { itemIds: notOwned });
    const n = Number((await c.query('SELECT COUNT(*) AS n FROM profile_shangars WHERE profile_id = ?', [profileId]))[0].n);
    if (n >= MAX_SHANGARS) throw new ApiError(409, 'SHANGAR_LIMIT', `At most ${MAX_SHANGARS} Shangars can be saved: delete one first`, { max: MAX_SHANGARS });
    const r = await c.query('INSERT INTO profile_shangars (profile_id, idol_id, name, created_at) VALUES (?,?,?,UTC_TIMESTAMP())', [profileId, idol.id, name]);
    for (const [k, v] of entries) {
      await c.query('INSERT INTO profile_shangar_items (shangar_id, category_id, item_id) VALUES (?,?,?)', [r.insertId, cats.get(k).id, v]);
    }
    return r.insertId;
  });
  return (await listShangars(profileId)).find((s) => s.id === Number(id));
}

/**
 * A Shangar name as typed (the route already trimmed it and capped it at 40 characters): '' or null → null (unnamed).
 * 400 SHANGAR_NAME_BLOCKED when it contains a word of the blocked-words list (kind 'blocked'; reserved names are for
 * usernames only and do not apply here).
 */
async function checkShangarName(name) {
  if (name == null) return null;
  const n = String(name).normalize('NFC').trim();
  if (!n) return null;
  const words = (await loadWords()).filter((w) => w.kind !== 'reserved');
  if (wordReason(n, words)) throw badRequest('SHANGAR_NAME_BLOCKED', 'That name cannot be used');
  return n;
}

/** Renames a saved Shangar of this profile (null or '' clears the name). 404 SHANGAR_NOT_FOUND. */
async function renameShangar(profileId, shangarId, name) {
  name = await checkShangarName(name);
  const r = await query("UPDATE profile_shangars SET name = ? WHERE id = ? AND profile_id = ? AND source = 'upload'", [name, shangarId, profileId]);
  if (!r.affectedRows) throw notFound('SHANGAR_NOT_FOUND', 'Saved Shangar not found');
  return (await listShangars(profileId)).find((s) => s.id === Number(shangarId));
}

async function deleteShangar(profileId, shangarId) {
  const r = await query("DELETE FROM profile_shangars WHERE id = ? AND profile_id = ? AND source = 'upload'", [shangarId, profileId]);
  if (!r.affectedRows) throw notFound('SHANGAR_NOT_FOUND', 'Saved Shangar not found');
}

module.exports = { itemRef, ownedItemIds, listShangars, profileState, buy, saveShangar, renameShangar, checkShangarName, deleteShangar };
