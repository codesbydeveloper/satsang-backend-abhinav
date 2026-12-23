// Thakorji Shangar on the server (client request, Dec 2026; Dress Up, contract 6.1): migration 043 seeds the app's
// local catalogue (ThakorjiShangarCatalog.cs) as Dress Up items known by catalog key; catalogue with ownership, buying
// through the Sparks ledger, saved looks by catalog key, category locks, admin edits + audit.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { api, bearer } = h;
const sparks = require('../src/services/sparks');

beforeEach(h.resetDb);
after(() => h.pool.end());

const BASE = (id) => `/api/v1/profiles/${id}/dressup/thakorji-shangar`;
const ADMIN = '/api/v1/admin/dressup/thakorji-shangar';
const balance = async (id) => (await sparks.getBalance(id)).balance;
const give = (profileId, amount, id = `gift-${profileId}-${amount}`) => sparks.credit({ profileId, amount, type: 'game', transactionId: id });
const auditRows = (action) => h.query('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action]);
const details = (row) => (typeof row.details === 'string' ? JSON.parse(row.details) : row.details);
const countLocal = async () => Number((await h.query("SELECT COUNT(*) AS n FROM dressup_items WHERE source = 'local_atlas'"))[0].n);
async function adult(email = 'ravi@example.org', username = 'ravi_k') {
  const b = await h.adultLogin(email, username);
  return { auth: bearer(b.accessToken), profileId: b.profiles[0].id };
}
async function admin(role = 'full_admin', email = 'boss@example.org') {
  return bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
}
/** Sets a price directly (the admin API is tested separately). */
const setPrice = (key, price) => h.query("UPDATE dressup_items SET price = ? WHERE source = 'local_atlas' AND catalog_key = ?", [price, key]);
const buy = (a, catalogKey, transactionId) => api().post(`${BASE(a.profileId)}/buy`).set(a.auth).send({ catalogKey, transactionId });
const saveLook = (a, catalogKeys, name) => api().post(`${BASE(a.profileId)}/looks`).set(a.auth).send({ catalogKeys, ...(name !== undefined ? { name } : {}) });
const catalog = async (a) => (await api().get(BASE(a.profileId)).set(a.auth)).body;
const item = (cat, key) => cat.items.find((i) => i.catalogKey === key);

// ---------------------------------------------------------------- migration

test('migration 043: all 108 Thakorji catalog items, Free, active, with both names, group, mapped category and order; Backgrounds locked', async () => {
  const rows = await h.query(`SELECT i.*, c.category_key FROM dressup_items i JOIN dressup_categories c ON c.id = i.category_id
                               JOIN dressup_idols d ON d.id = i.idol_id WHERE i.source = 'local_atlas' AND d.idol_key = 'thakorji'`);
  assert.equal(rows.length, 108);
  const perGroup = {};
  for (const r of rows) perGroup[r.group_key] = (perGroup[r.group_key] || 0) + 1;
  assert.deepEqual(perGroup, { head: 15, kalgi: 2, top: 15, skirt: 15, lengha: 9, khes: 3, haar: 6, flowers: 6, hand: 9, jewelry: 4, shoes: 6, earrings: 6, scene: 9, gadi: 3 });
  assert.ok(rows.every((r) => Number(r.price) === 0 && r.is_active === 1 && r.name_en && r.name_gu && r.image_path === null));
  const by = Object.fromEntries(rows.map((r) => [r.catalog_key, r]));
  // stable keys from the English names ("None" and the retired jewelry slot are not items); order = position in the app today
  assert.equal(by['head:none'], undefined);
  assert.ok(rows.every((r) => /^[a-z]+:[a-z0-9]+(-[a-z0-9]+)*$/.test(r.catalog_key) && !/:\d+$/.test(r.catalog_key)), 'stable slug keys, never indexes');
  assert.deepEqual([by['head:suvarna'].name_en, by['head:suvarna'].name_gu, by['head:suvarna'].category_key, by['head:suvarna'].sort_order], ['Suvarna', 'સુવર્ણ', 'headwear', 1]);
  assert.deepEqual([by['jewelry:hathphool'].name_en, by['jewelry:hathphool'].category_key], ['Hathphool', 'bracelets']);
  assert.deepEqual([by['lengha:violet'].name_en, by['lengha:violet'].category_key], ['Violet', 'lower_wear']);
  assert.deepEqual([by['hand:ruby-staff'].name_en, by['hand:ruby-staff'].name_gu, by['hand:ruby-staff'].category_key], ['Ruby staff', 'માણેક છડી', 'accessories']);
  assert.deepEqual([by['scene:mandir'].name_en, by['scene:mandir'].category_key], ['Mandir', 'backgrounds']);
  assert.deepEqual([by['gadi:blue'].name_en, by['gadi:blue'].category_key], ['Blue', 'accessories']);
  const bg = (await h.query("SELECT c.* FROM dressup_categories c JOIN dressup_idols d ON d.id = c.idol_id WHERE d.idol_key = 'thakorji' AND c.category_key = 'backgrounds'"))[0];
  assert.deepEqual([bg.is_locked, bg.name_en, bg.name_gu, bg.layer_order], [1, 'Backgrounds', 'પૃષ્ઠભૂમિ', 0]);
  // Krishna is untouched; the uploaded-image catalogue (GET /dressup/idols) does not list these items
  assert.equal(Number((await h.query("SELECT COUNT(*) AS n FROM dressup_categories c JOIN dressup_idols d ON d.id = c.idol_id WHERE d.idol_key = 'krishna' AND c.category_key = 'backgrounds'"))[0].n), 0);
  const legacy = (await api().get('/api/v1/dressup/idols')).body;
  assert.ok(legacy.idols.every((i) => i.categories.every((c) => c.items.length === 0)));
});

test('migration 043 runs twice safely: no duplicates, admin changes (price, names, order, active, unlock) are kept', async () => {
  await h.query("UPDATE dressup_items SET price = 75, name_en = 'Golden Mukut', sort_order = 40, is_active = 0 WHERE catalog_key = 'head:suvarna'");
  await h.query("UPDATE dressup_categories SET is_locked = 0, name_en = 'Scenes' WHERE category_key = 'backgrounds'");
  await h.runMigration('043_thakorji_shangar.sql');
  await h.runMigration('043_thakorji_shangar.sql');
  assert.equal(await countLocal(), 108);
  assert.equal(Number((await h.query('SELECT COUNT(DISTINCT idol_id, catalog_key) AS n FROM dressup_items WHERE catalog_key IS NOT NULL'))[0].n), 108);
  assert.equal(Number((await h.query("SELECT COUNT(*) AS n FROM dressup_categories WHERE category_key = 'backgrounds'"))[0].n), 1);
  const head = (await h.query("SELECT * FROM dressup_items WHERE catalog_key = 'head:suvarna'"))[0];
  assert.deepEqual([Number(head.price), head.name_en, head.sort_order, head.is_active], [75, 'Golden Mukut', 40, 0]);
  const bg = (await h.query("SELECT * FROM dressup_categories WHERE category_key = 'backgrounds'"))[0];
  assert.deepEqual([bg.is_locked, bg.name_en], [0, 'Scenes']);
});

// ---------------------------------------------------------------- catalogue

test('catalogue: items with catalog key, both names, price, owned per profile, active, order; locked categories; access rules', async () => {
  const a = await adult();
  await setPrice('top:ruby', 30);
  await h.query("UPDATE dressup_items SET is_active = 0 WHERE catalog_key = 'flowers:mixed'");
  const r = await api().get(BASE(a.profileId)).set(a.auth);
  assert.equal(r.status, 200);
  const c = r.body;
  assert.equal(c.idol, 'thakorji');
  assert.equal(c.items.length, 108);
  assert.deepEqual(c.lockedCategories, ['backgrounds']);
  assert.equal(c.categories[0].key, 'backgrounds');
  assert.equal(c.categories[0].locked, true);
  assert.equal(c.groups.length, 14);
  assert.deepEqual(c.groups.find((g) => g.key === 'lengha'), { key: 'lengha', name: { en: 'Churidar', gu: 'ચૂડીદાર' }, category: 'lower_wear' });
  assert.deepEqual(item(c, 'top:suvarna'), { catalogKey: 'top:suvarna', group: 'top', category: 'upper_wear', name: { en: 'Suvarna', gu: 'સુવર્ણ' },
    price: 0, free: true, active: true, locked: false, sortOrder: 1, owned: true });
  assert.deepEqual([item(c, 'top:ruby').price, item(c, 'top:ruby').free, item(c, 'top:ruby').owned], [30, false, false]);
  assert.deepEqual([item(c, 'flowers:mixed').active, item(c, 'flowers:mixed').owned], [false, false], 'inactive: listed, flagged, not owned');
  assert.equal(item(c, 'scene:mandir').locked, true);
  assert.equal(c.items[0].catalogKey, 'head:suvarna', 'groups in the app order, then display order');
  assert.equal(c.sparks, await balance(a.profileId));
  assert.equal(c.maxShangars, 50);
  assert.match(c.catalogVersion, /^[0-9a-f]{16}$/);
  // the version ignores ownership, but follows admin changes
  await give(a.profileId, 100);
  await buy(a, 'top:ruby', 'buy-top-2');
  assert.equal((await catalog(a)).catalogVersion, c.catalogVersion);
  await setPrice('top:lotus', 10);
  assert.notEqual((await catalog(a)).catalogVersion, c.catalogVersion);

  assert.equal((await api().get(BASE(a.profileId))).status, 401);
  const other = await adult('other@example.org', 'other_one');
  assert.equal((await api().get(BASE(a.profileId)).set(other.auth)).status, 404, "another account's profile");
});

// ---------------------------------------------------------------- buying

test('buying: free items are already owned; a paid item spends Sparks once; not enough Sparks; same transactionId → same result; double buy refused', async () => {
  const a = await adult();
  const start = await balance(a.profileId);
  const free = await buy(a, 'shoes:suvarna', 'buy-free');
  assert.equal(free.status, 409);
  assert.equal(free.body.error.code, 'ALREADY_OWNED');

  await setPrice('shoes:ruby', start + 50);
  const poor = await buy(a, 'shoes:ruby', 'buy-poor');
  assert.equal(poor.status, 409);
  assert.equal(poor.body.error.code, 'INSUFFICIENT_SPARKS');
  assert.equal(await balance(a.profileId), start, 'nothing spent');

  await setPrice('shoes:ruby', 40);
  const ok = await buy(a, 'shoes:ruby', 'buy-shoes-2');
  assert.equal(ok.status, 201);
  assert.equal(ok.body.catalogKey, 'shoes:ruby');
  assert.equal(ok.body.pricePaid, 40);
  assert.equal(ok.body.balance.balance, start - 40);
  assert.equal(ok.body.transaction.amount, -40);
  assert.equal(item(await catalog(a), 'shoes:ruby').owned, true);

  const retry = await buy(a, 'shoes:ruby', 'buy-shoes-2');
  assert.equal(retry.status, 200);
  assert.equal(retry.body.duplicate, true);
  const twice = await buy(a, 'shoes:ruby', 'buy-shoes-2-again');
  assert.equal(twice.status, 409);
  assert.equal(twice.body.error.code, 'ALREADY_OWNED');
  assert.equal(await balance(a.profileId), start - 40, 'charged once');
  assert.equal(Number((await h.query("SELECT COUNT(*) AS n FROM sparks_transactions WHERE type = 'purchase'"))[0].n), 1);

  // the price later going up or down never changes what was paid; the item stays owned
  await setPrice('shoes:ruby', 90);
  assert.equal(item(await catalog(a), 'shoes:ruby').owned, true);

  assert.equal((await buy(a, 'shoes:no-such-item', 'x1')).body.error.code, 'ITEM_NOT_FOUND');
  assert.equal((await buy(a, 'not a key', 'x2')).status, 400);
  await h.query("UPDATE dressup_items SET is_active = 0, price = 5 WHERE catalog_key = 'shoes:turquoise'");
  assert.equal((await buy(a, 'shoes:turquoise', 'x3')).body.error.code, 'ITEM_UNAVAILABLE');
});

test('buying: a double tap (two requests at once, different transactionIds) buys and charges once', async () => {
  const a = await adult();
  await give(a.profileId, 100);
  const start = await balance(a.profileId);
  await setPrice('haar:sun', 60);
  const [r1, r2] = await Promise.all([buy(a, 'haar:sun', 'tap-1'), buy(a, 'haar:sun', 'tap-2')]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
  assert.equal([r1, r2].find((r) => r.status === 409).body.error.code, 'ALREADY_OWNED');
  assert.equal(await balance(a.profileId), start - 60);
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM profile_dressup_items'))[0].n), 1);
});

test('buying: locked category refused (Backgrounds), allowed after unlock; only the playing profile can buy', async () => {
  const a = await adult();
  await setPrice('scene:vrindavan', 10);
  const locked = await buy(a, 'scene:vrindavan', 'scene-1');
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'CATEGORY_LOCKED');
  await h.query("UPDATE dressup_categories SET is_locked = 0 WHERE category_key = 'backgrounds'");
  assert.equal((await buy(a, 'scene:vrindavan', 'scene-1')).status, 201);

  const parent = await h.parentLogin();
  const kid = (await api().post('/api/v1/profiles').set(parent.auth)
    .send({ username: 'kid_one', avatarId: 2, dob: h.dobYearsAgo(9), parentalConsent: true, pin: '1234' })).body.profile.id;
  await give(kid, 100);
  await setPrice('kalgi:peacock', 20);
  const fromParent = await api().post(`${BASE(kid)}/buy`).set(parent.auth).send({ catalogKey: 'kalgi:peacock', transactionId: 'p-1' });
  assert.equal(fromParent.status, 403);
  assert.equal(fromParent.body.error.code, 'PROFILE_NOT_ACTIVE');
  // the parent area can read the child's catalogue
  assert.equal((await api().get(BASE(kid)).set(parent.auth)).status, 200);
});

// ---------------------------------------------------------------- saved looks

test('save Shangar: catalog keys of owned or free items, one per group (Ghagharo + Churidar together); unowned paid, locked, unknown, inactive refused', async () => {
  const a = await adult();
  await give(a.profileId, 100);
  await setPrice('top:sky', 50);

  const ok = await saveLook(a, ['skirt:ruby', 'lengha:ruby', 'head:lotus', 'kalgi:peacock', 'top:suvarna'], 'Utsav look');
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body.look.catalogKeys, ['head:lotus', 'kalgi:peacock', 'top:suvarna', 'skirt:ruby', 'lengha:ruby'], 'in the app group order');
  assert.equal(ok.body.look.name, 'Utsav look');
  assert.equal(ok.body.look.idol, 'thakorji');

  const unowned = await saveLook(a, ['top:sky', 'shoes:suvarna']);
  assert.equal(unowned.status, 403);
  assert.equal(unowned.body.error.code, 'ITEM_NOT_OWNED');
  assert.deepEqual(unowned.body.error.details.catalogKeys, ['top:sky']);
  assert.equal((await buy(a, 'top:sky', 'buy-top-5')).status, 201);
  assert.equal((await saveLook(a, ['top:sky', 'shoes:suvarna'])).status, 201, 'saved once bought');

  const locked = await saveLook(a, ['scene:mandir', 'top:suvarna']);
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'CATEGORY_LOCKED');
  assert.deepEqual(locked.body.error.details.categories, ['backgrounds']);

  const dup = await saveLook(a, ['top:suvarna', 'top:ruby']);
  assert.equal(dup.status, 400);
  assert.equal(dup.body.error.code, 'DUPLICATE_GROUP');
  assert.equal((await saveLook(a, ['top:no-such-item'])).body.error.code, 'UNKNOWN_CATALOG_KEY');
  assert.equal((await saveLook(a, [])).status, 400);
  assert.equal((await saveLook(a, ['head 1'])).status, 400);
  await h.query("UPDATE dressup_items SET is_active = 0 WHERE catalog_key = 'earrings:jhumka'");
  assert.equal((await saveLook(a, ['earrings:jhumka'])).body.error.code, 'ITEM_UNAVAILABLE');

  const list = await api().get(`${BASE(a.profileId)}/looks`).set(a.auth);
  assert.equal(list.status, 200);
  assert.equal(list.body.looks.length, 2);
  assert.deepEqual(list.body.looks[0].catalogKeys, ['top:sky', 'shoes:suvarna'], 'newest first');
  // the uploaded-image Dress Up state does not list these looks
  assert.deepEqual((await api().get(`/api/v1/profiles/${a.profileId}/dressup`).set(a.auth)).body.shangars, []);

  // ...and its rename / delete endpoints do not touch them
  assert.equal((await api().delete(`/api/v1/profiles/${a.profileId}/dressup/shangars/${ok.body.look.id}`).set(a.auth)).status, 404);
  assert.equal((await api().patch(`/api/v1/profiles/${a.profileId}/dressup/shangars/${ok.body.look.id}`).set(a.auth).send({ name: 'x' })).status, 404);

  const del = await api().delete(`${BASE(a.profileId)}/looks/${ok.body.look.id}`).set(a.auth);
  assert.equal(del.status, 200);
  assert.equal((await api().get(`${BASE(a.profileId)}/looks`).set(a.auth)).body.looks.length, 1);
  assert.equal((await api().delete(`${BASE(a.profileId)}/looks/${ok.body.look.id}`).set(a.auth)).status, 404);
});

test('save Shangar: Backgrounds can be saved once unlocked; same 50-look limit as the other saved Shangars; blocked name refused', async () => {
  const a = await adult();
  await h.query("UPDATE dressup_categories SET is_locked = 0 WHERE category_key = 'backgrounds'");
  assert.equal((await saveLook(a, ['scene:waterfall', 'top:suvarna'])).status, 201);

  const idol = (await h.query("SELECT id FROM dressup_idols WHERE idol_key = 'krishna'"))[0].id;
  const rows = Array.from({ length: 49 }, () => [a.profileId, idol]);
  await h.query('INSERT INTO profile_shangars (profile_id, idol_id, created_at) VALUES ' + rows.map(() => '(?, ?, UTC_TIMESTAMP())').join(','), rows.flat());
  const full = await saveLook(a, ['top:suvarna']);
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'SHANGAR_LIMIT');

  await h.query('DELETE FROM profile_shangars WHERE profile_id = ? AND source = ? LIMIT 5', [a.profileId, 'upload']);
  await h.query("INSERT INTO blocked_words (word, kind) VALUES ('badword', 'blocked') ON DUPLICATE KEY UPDATE kind = 'blocked'");
  try {
    const bad = await saveLook(a, ['top:suvarna'], 'my badword look');
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'SHANGAR_NAME_BLOCKED');
  } finally {
    await h.query("DELETE FROM blocked_words WHERE word = 'badword'");   // resetDb keeps the blocked-words list
  }
});

test("profiles: A cannot see or delete B's looks; looks and purchases are per playable profile", async () => {
  const a = await adult();
  const b = await adult('other@example.org', 'other_one');
  await give(a.profileId, 100);
  await setPrice('top:rose', 30);
  await buy(a, 'top:rose', 'a-top-4');
  const look = (await saveLook(a, ['top:rose'])).body.look;

  assert.equal((await api().get(`${BASE(a.profileId)}/looks`).set(b.auth)).status, 404, "B cannot read A's profile");
  assert.deepEqual((await api().get(`${BASE(b.profileId)}/looks`).set(b.auth)).body.looks, []);
  assert.equal((await api().delete(`${BASE(b.profileId)}/looks/${look.id}`).set(b.auth)).status, 404, "A's look through B's profile");
  assert.equal((await api().delete(`${BASE(a.profileId)}/looks/${look.id}`).set(b.auth)).status, 404);
  assert.equal(item(await catalog(b), 'top:rose').owned, false, "A's purchase is not B's");
  const bSave = await saveLook(b, ['top:rose']);
  assert.equal(bSave.body.error.code, 'ITEM_NOT_OWNED');
  assert.equal((await api().get(`${BASE(a.profileId)}/looks`).set(a.auth)).body.looks.length, 1);

  // deleted with the profile (ON DELETE CASCADE)
  await h.query('DELETE FROM profiles WHERE id = ?', [a.profileId]);
  assert.equal(Number((await h.query("SELECT COUNT(*) AS n FROM profile_shangars WHERE source = 'local_atlas'"))[0].n), 0);
});

// ---------------------------------------------------------------- admin

test('admin: list by group; Content Editor edits names / active / order but not prices; Full Admin sets prices (Free → paid); all audited', async () => {
  const ed = await admin('content_editor', 'ed@example.org');
  const all = await api().get(ADMIN).set(ed);
  assert.equal(all.status, 200);
  assert.equal(all.body.groups.length, 14);
  assert.equal(all.body.groups.reduce((n, g) => n + g.items.length, 0), 108);
  assert.equal(all.body.categories.find((c) => c.key === 'backgrounds').locked, true);
  const heads = await api().get(`${ADMIN}?group=head`).set(ed);
  assert.deepEqual(heads.body.groups.map((g) => g.key), ['head']);
  assert.equal(heads.body.groups[0].items.length, 15);
  assert.equal(heads.body.groups[0].items[0].catalogKey, 'head:suvarna');
  assert.equal((await api().get(`${ADMIN}?group=wings`).set(ed)).status, 400);

  const edit = await api().patch(`${ADMIN}/items/head:ruby`).set(ed).send({ nameEn: 'Ruby Mukut', nameGu: 'માણેક મુગટ', active: false, sortOrder: 20 });
  assert.equal(edit.status, 200);
  assert.deepEqual([edit.body.item.name, edit.body.item.active, edit.body.item.sortOrder], [{ en: 'Ruby Mukut', gu: 'માણેક મુગટ' }, false, 20]);
  const priceByEd = await api().patch(`${ADMIN}/items/head:ruby`).set(ed).send({ price: 10 });
  assert.equal(priceByEd.status, 403);
  assert.equal(priceByEd.body.error.code, 'ROLE_FORBIDDEN');

  const full = await admin();
  const price = await api().patch(`${ADMIN}/items/${encodeURIComponent('head:ruby')}`).set(full).send({ price: 25 });
  assert.equal(price.status, 200);
  assert.equal(price.body.item.price, 25);
  assert.equal((await api().patch(`${ADMIN}/items/head:no-such-item`).set(full).send({ price: 5 })).status, 404);
  assert.equal((await api().patch(`${ADMIN}/items/head:ruby`).set(full).send({})).status, 400);

  const rows = await auditRows('dressup.shangar_item_updated');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].entity_id, 'head:ruby');
  assert.deepEqual(details(rows[0]).nameEn, { from: 'Ruby', to: 'Ruby Mukut' });
  assert.deepEqual(details(rows[0]).active, { from: true, to: false });
  assert.deepEqual(details(rows[1]).price, { from: 0, to: 25 });

  // the app sees the change
  const a = await adult();
  const it = item(await catalog(a), 'head:ruby');
  assert.deepEqual([it.price, it.free, it.owned, it.active, it.name.en], [25, false, false, false, 'Ruby Mukut']);
  // the uploaded-image admin endpoints do not touch these items
  assert.equal((await api().get(`/api/v1/admin/dressup/items/${edit.body.item.id}`).set(full)).status, 404);
  const legacy = (await api().get('/api/v1/admin/dressup').set(full)).body;
  assert.ok(legacy.idols.every((i) => i.categories.every((c) => c.items.length === 0)));
});

test('admin: lock and unlock a category is Full Admin only (Content Editor sees the state, 403 on change); audited, no-op not audited; unknown 404; app users cannot use the admin API', async () => {
  const ed = await admin('content_editor', 'ed@example.org');
  const edTry = await api().patch(`${ADMIN}/categories/backgrounds`).set(ed).send({ locked: false });
  assert.equal(edTry.status, 403);
  assert.equal(edTry.body.error.code, 'ROLE_FORBIDDEN');
  assert.equal((await api().patch(`${ADMIN}/categories/shoes`).set(ed).send({ locked: true })).status, 403);
  const edView = await api().get(ADMIN).set(ed);
  assert.equal(edView.status, 200);
  assert.deepEqual(edView.body.categories.filter((c) => c.locked).map((c) => c.key), ['backgrounds'], 'the Content Editor sees the lock state, unchanged');
  assert.equal((await auditRows('dressup.category_unlocked')).length + (await auditRows('dressup.category_locked')).length, 0);

  const full = await admin();
  const un = await api().patch(`${ADMIN}/categories/backgrounds`).set(full).send({ locked: false });
  assert.equal(un.status, 200);
  assert.deepEqual(un.body.category, { key: 'backgrounds', name: { en: 'Backgrounds', gu: 'પૃષ્ઠભૂમિ' }, layerOrder: 0, locked: false });
  assert.equal((await api().patch(`${ADMIN}/categories/backgrounds`).set(full).send({ locked: false })).status, 200);
  const lock = await api().patch(`${ADMIN}/categories/shoes`).set(full).send({ locked: true });
  assert.equal(lock.body.category.locked, true);
  assert.equal((await api().patch(`${ADMIN}/categories/wings`).set(full).send({ locked: true })).status, 404);
  assert.equal((await api().patch(`${ADMIN}/categories/shoes`).set(full).send({ locked: 'yes' })).status, 400);

  const unlocked = await auditRows('dressup.category_unlocked');
  assert.equal(unlocked.length, 1);
  assert.equal(unlocked[0].entity_id, 'thakorji:backgrounds');
  assert.equal((await auditRows('dressup.category_locked')).length, 1);

  const a = await adult();
  const c = await catalog(a);
  assert.deepEqual(c.lockedCategories, ['shoes']);
  assert.equal(item(c, 'shoes:suvarna').locked, true);
  assert.equal((await saveLook(a, ['shoes:suvarna'])).body.error.code, 'CATEGORY_LOCKED');
  assert.equal((await saveLook(a, ['scene:himalayas'])).status, 201);

  assert.equal((await api().get(ADMIN).set(a.auth)).status, 401);
  assert.equal((await api().get(ADMIN)).status, 401);
});
