// Milestone 2, chunk 2.5A: Dress Up (contract 6.1) — catalogue, purchases through the Sparks ledger, per-profile
// ownership, saved Shangars, admin uploads (PNG validation + thumbnails), delete rules, placeholder seed.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const h = require('./helpers');
const { api, bearer } = h;
const config = require('../src/config');
const sparks = require('../src/services/sparks');
const { seedPlaceholders } = require('../src/utils/dressupPlaceholders');

beforeEach(h.resetDb);
after(() => h.pool.end());

const SMALL = 256;   // tests draw on a small canvas (the default 2048 works the same, only slower)
const auditRows = (action) => h.query('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action]);
const details = (row) => (typeof row.details === 'string' ? JSON.parse(row.details) : row.details);
const localPath = (url) => path.join(config.mediaDir, new URL(url).pathname.replace(/^\/media\//, ''));
const balance = async (id) => (await sparks.getBalance(id)).balance;
async function admin(role = 'full_admin', email = 'boss@example.org') {
  return bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
}
async function adult(email = 'ravi@example.org', username = 'ravi_k') {
  const b = await h.adultLogin(email, username);
  return { auth: bearer(b.accessToken), profileId: b.profiles[0].id };
}
const give = (profileId, amount, id = `gift-${profileId}-${amount}`) => sparks.credit({ profileId, amount, type: 'game', transactionId: id });

/** Transparent (or opaque) PNG of the given size. */
const png = (w, h2, { alpha = true } = {}) => sharp({ create: { width: w, height: h2, channels: alpha ? 4 : 3, background: alpha ? { r: 200, g: 50, b: 50, alpha: 0.5 } : { r: 200, g: 50, b: 50 } } }).png().toBuffer();
async function smallCanvas() {
  await h.query('UPDATE dressup_idols SET canvas_width = ?, canvas_height = ?', [SMALL, SMALL]);
}
/** Seeded placeholder catalogue on the small canvas; returns the app catalogue. */
async function seeded() {
  await smallCanvas();
  await seedPlaceholders();
  return (await api().get('/api/v1/dressup/idols')).body;
}
const itemsOf = (cat, idol, category) => cat.idols.find((i) => i.key === idol).categories.find((c) => c.key === category).items;
const itemByPrice = (cat, idol, category, price) => itemsOf(cat, idol, category).find((i) => i.price === price);
const buy = (auth, profileId, itemId, transactionId) =>
  api().post(`/api/v1/profiles/${profileId}/dressup/items/${itemId}/buy`).set(auth).send({ transactionId });
const save = (auth, profileId, idol, items) => api().post(`/api/v1/profiles/${profileId}/dressup/shangars`).set(auth).send({ idol, items });
const createItem = (auth, file, fields, name = 'item.png', type = 'image/png') => {
  const r = api().post('/api/v1/admin/dressup/items').set(auth);
  for (const [k, v] of Object.entries(fields)) r.field(k, String(v));
  return file ? r.attach('file', file, { filename: name, contentType: type }) : r;
};

// ---------------------------------------------------------------- catalogue + placeholders

test('migration: two idols, fixed layer order (+ flute for Krishna), no items until seeded or uploaded', async () => {
  const r = await api().get('/api/v1/dressup/idols');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.idols.map((i) => i.key), ['thakorji', 'krishna']);
  const [t, k] = r.body.idols;
  assert.deepEqual(t.canvas, { width: 2048, height: 2048 });
  assert.equal(t.base, null);
  assert.deepEqual(t.categories.map((c) => c.key), ['backgrounds', 'lower_wear', 'upper_wear', 'shoes', 'bracelets', 'earrings', 'accessories', 'headwear']);
  assert.deepEqual(t.categories.map((c) => c.locked), [true, false, false, false, false, false, false, false], 'Backgrounds starts locked (migration 043)');
  assert.deepEqual(k.categories.map((c) => c.key), ['lower_wear', 'upper_wear', 'shoes', 'bracelets', 'earrings', 'accessories', 'headwear', 'flute']);
  assert.deepEqual(k.categories.map((c) => c.layerOrder), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(k.name, { en: 'Krishna', gu: 'કૃષ્ણ' });
  // Gujarati category names (migration 025, pending client review)
  assert.deepEqual(Object.fromEntries(k.categories.map((c) => [c.key, c.name.gu])), {
    lower_wear: 'નીચેના વાઘા', upper_wear: 'વાઘા', shoes: 'મોજડી', bracelets: 'કડાં', earrings: 'કુંડળ',
    accessories: 'આભૂષણ', headwear: 'મુગટ / પાઘ', flute: 'વાંસળી',
  });
  assert.deepEqual(t.categories.find((c) => c.key === 'upper_wear').name, { en: 'Upper Wear', gu: 'વાઘા' });
  assert.ok(r.body.idols.every((i) => i.categories.every((c) => c.items.length === 0)));
  assert.match(r.body.catalogVersion, /^[0-9a-f]{16}$/);
});

test('placeholder seed: 5 items per category (+5 flutes), prices 0–80, files under MEDIA_DIR, served with a 1-year cache; re-running duplicates nothing', async () => {
  const cat = await seeded();
  const [t, k] = cat.idols;
  assert.equal(t.categories.reduce((n, c) => n + c.items.length, 0), 35);
  assert.equal(k.categories.reduce((n, c) => n + c.items.length, 0), 40);
  const uw = itemsOf(cat, 'thakorji', 'upper_wear');
  assert.deepEqual(uw.map((i) => i.price), [0, 20, 40, 60, 80]);
  assert.deepEqual(uw.map((i) => i.name.en), ['Upper Wear 1', 'Upper Wear 2', 'Upper Wear 3', 'Upper Wear 4', 'Upper Wear 5']);
  assert.ok(uw.every((i) => i.placeholder && i.offset.x === 0 && i.offset.y === 0));
  assert.deepEqual(itemsOf(cat, 'krishna', 'flute').map((i) => i.name.en)[0], 'Flute 1');
  assert.ok(t.base && t.base.placeholder);

  // item image: the canvas size, transparent; thumbnail generated; content-hash URLs with long cache
  const it = uw[1];
  assert.deepEqual([it.image.width, it.image.height], [SMALL, SMALL]);
  assert.match(it.image.url, new RegExp(`^http://localhost:3000/media/dressup/items/${it.image.version}[0-9a-f]{48}\\.png$`));
  assert.match(it.thumbnail.url, /\/media\/dressup\/thumbs\/[0-9a-f]{64}\.png$/);
  const meta = await sharp(localPath(it.image.url)).metadata();
  assert.deepEqual([meta.width, meta.height, meta.hasAlpha], [SMALL, SMALL, true]);
  const file = await api().get(new URL(it.image.url).pathname).buffer(true);
  assert.equal(file.status, 200);
  assert.match(file.headers['content-type'], /^image\/png/);
  assert.match(file.headers['cache-control'], /max-age=31536000/);
  assert.match(file.headers['cache-control'], /immutable/);

  const count = async () => Number((await h.query('SELECT COUNT(*) AS n FROM dressup_items WHERE source = \'upload\''))[0].n);
  assert.equal(await count(), 75);
  const again = await seedPlaceholders();
  assert.deepEqual(again, { created: 0, redrawn: 0, skipped: 75, bases: 0 });
  assert.equal(await count(), 75);
  const cat2 = (await api().get('/api/v1/dressup/idols')).body;
  assert.equal(cat2.catalogVersion, cat.catalogVersion, 'nothing changed');

  // an item whose image the admin replaced is real art: the seed leaves it alone
  const full = await admin();
  const rep = await api().put(`/api/v1/admin/dressup/items/${it.id}/image`).set(full).attach('file', await png(SMALL, SMALL), { filename: 'real.png', contentType: 'image/png' });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.equal(rep.body.item.placeholder, false);
  assert.ok(!fs.existsSync(localPath(it.image.url)), 'old placeholder file removed');
  await seedPlaceholders();
  assert.equal((await h.query('SELECT image_sha256 FROM dressup_items WHERE id = ?', [it.id]))[0].image_sha256.slice(0, 16), rep.body.item.image.version);
});

test('canvas size: Full Admin only, redraws placeholders at the new size, locked once real art exists', async () => {
  const cat = await seeded();
  const ed = await admin('content_editor', 'ed@example.org');
  const full = await admin();
  const no = await api().patch('/api/v1/admin/dressup/idols/krishna').set(ed).send({ canvasWidth: 128, canvasHeight: 128 });
  assert.equal(no.status, 403);
  assert.equal(no.body.error.code, 'ROLE_FORBIDDEN');
  const ok = await api().patch('/api/v1/admin/dressup/idols/krishna').set(full).send({ canvasWidth: 128, canvasHeight: 128 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.idol.canvas, { width: 128, height: 128 });
  const fl = ok.body.idol.categories.find((c) => c.key === 'flute').items[0];
  assert.deepEqual([fl.image.width, fl.image.height], [128, 128]);
  assert.equal((await sharp(localPath(ok.body.idol.base.url)).metadata()).width, 128);
  assert.equal(details((await auditRows('dressup.idol_updated'))[0]).canvasWidth.to, 128);

  // real art uploaded → the canvas is locked
  const t = itemsOf(cat, 'thakorji', 'shoes')[0];
  await api().put(`/api/v1/admin/dressup/items/${t.id}/image`).set(full).attach('file', await png(SMALL, SMALL), { filename: 'a.png', contentType: 'image/png' });
  const locked = await api().patch('/api/v1/admin/dressup/idols/thakorji').set(full).send({ canvasWidth: 512, canvasHeight: 512 });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'CANVAS_LOCKED');
});

// ---------------------------------------------------------------- purchases

test('buy: spends Sparks through the ledger, idempotent on transactionId, 409 already owned / insufficient / free / unavailable', async () => {
  const cat = await seeded();
  const a = await adult();
  const start = await balance(a.profileId);
  await give(a.profileId, 50);
  const item = itemByPrice(cat, 'krishna', 'headwear', 40);

  const r = await buy(a.auth, a.profileId, item.id, 'Buy-0001');
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.duplicate, false);
  assert.equal(r.body.pricePaid, 40);
  assert.equal(r.body.balance.balance, start + 10);
  assert.equal(r.body.balance.lifetimeSpent, 40);
  assert.equal(r.body.transaction.type, 'purchase');
  assert.equal(r.body.transaction.amount, -40);
  const led = await h.query("SELECT * FROM sparks_transactions WHERE transaction_id = 'buy-0001'");
  assert.equal(led.length, 1);
  assert.equal(led[0].reference, `dressup_item:${item.id}`);
  assert.equal(led[0].status, 'verified');

  // same transactionId again (retry after a lost response): same result, nothing spent twice
  const again = await buy(a.auth, a.profileId, item.id, 'buy-0001');
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  assert.equal(again.body.balance.balance, start + 10);
  assert.equal(Number((await h.query("SELECT COUNT(*) AS n FROM sparks_transactions WHERE type = 'purchase'"))[0].n), 1);

  // a new transactionId for an owned item
  const owned = await buy(a.auth, a.profileId, item.id, 'buy-0002');
  assert.equal(owned.status, 409);
  assert.equal(owned.body.error.code, 'ALREADY_OWNED');

  // not enough Sparks: nothing spent or owned
  const dear = itemByPrice(cat, 'krishna', 'headwear', 80);
  await h.query('UPDATE dressup_items SET price = ? WHERE id = ?', [start + 11, dear.id]);   // one more than the balance
  const poor = await buy(a.auth, a.profileId, dear.id, 'buy-0003');
  assert.equal(poor.status, 409);
  assert.equal(poor.body.error.code, 'INSUFFICIENT_SPARKS');
  assert.equal(await balance(a.profileId), start + 10);
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM profile_dressup_items WHERE item_id = ?', [dear.id]))[0].n), 0);

  // free items are owned by everyone
  const free = await buy(a.auth, a.profileId, itemByPrice(cat, 'krishna', 'headwear', 0).id, 'buy-0004');
  assert.equal(free.status, 409);
  assert.equal(free.body.error.code, 'ALREADY_OWNED');

  // a transactionId already used for something else
  const reused = await buy(a.auth, a.profileId, itemByPrice(cat, 'krishna', 'headwear', 20).id, `gift-${a.profileId}-50`);
  assert.equal(reused.status, 409);
  assert.equal(reused.body.error.code, 'TRANSACTION_ID_CONFLICT');

  // inactive item / unknown item
  const twenty = itemByPrice(cat, 'krishna', 'shoes', 20);
  await h.query('UPDATE dressup_items SET is_active = 0 WHERE id = ?', [twenty.id]);
  assert.equal((await buy(a.auth, a.profileId, twenty.id, 'buy-0005')).body.error.code, 'ITEM_UNAVAILABLE');
  assert.equal((await buy(a.auth, a.profileId, 999999, 'buy-0006')).status, 404);

  // the profile's view
  const me = await api().get(`/api/v1/profiles/${a.profileId}/dressup`).set(a.auth);
  assert.equal(me.status, 200);
  assert.deepEqual(me.body.purchasedItemIds, [item.id]);
  assert.ok(me.body.ownedItemIds.includes(item.id));
  assert.ok(me.body.ownedItemIds.includes(itemByPrice(cat, 'thakorji', 'shoes', 0).id), 'free items are owned');
  assert.ok(!me.body.ownedItemIds.includes(dear.id));
  assert.equal(me.body.sparks, start + 10);
  assert.equal(me.body.maxShangars, 50);
});

test('ownership is per playable profile: siblings never share; only the playing profile buys; another account → 404', async () => {
  const cat = await seeded();
  const parent = await h.parentLogin();
  const mk = async (username) => (await api().post('/api/v1/profiles').set(parent.auth)
    .send({ username, avatarId: 2, dob: h.dobYearsAgo(9), parentalConsent: true, pin: '1234' })).body.profile.id;
  const kidA = await mk('kid_one');
  const kidB = await mk('kid_two');
  await give(kidA, 100);
  await give(kidB, 100);
  const item = itemByPrice(cat, 'thakorji', 'earrings', 60);

  const parentTry = await buy(parent.auth, kidA, item.id, 'p-buy');
  assert.equal(parentTry.status, 403);
  assert.equal(parentTry.body.error.code, 'PROFILE_NOT_ACTIVE');

  const swA = await api().post(`/api/v1/profiles/${kidA}/switch`).set(parent.auth).send({ pin: '1234' });
  const childA = bearer(swA.body.accessToken);
  assert.equal((await buy(childA, kidA, item.id, 'a-buy')).status, 201);
  const sib = await buy(childA, kidB, item.id, 'a-buy-for-b');
  assert.equal(sib.status, 403, 'a child cannot buy for a sibling');

  // parent area sees both: A owns it, B does not (and B's Sparks are untouched)
  const pm = await api().post('/api/v1/profiles/parent-mode').set(childA).send({ pin: '1234' });
  const parentArea = bearer(pm.body.accessToken);
  const a = (await api().get(`/api/v1/profiles/${kidA}/dressup`).set(parentArea)).body;
  const b = (await api().get(`/api/v1/profiles/${kidB}/dressup`).set(parentArea)).body;
  assert.deepEqual(a.purchasedItemIds, [item.id]);
  assert.deepEqual(b.purchasedItemIds, []);
  assert.ok(!b.ownedItemIds.includes(item.id));
  assert.equal(await balance(kidB), 100);

  const other = await adult('other@example.org', 'other_one');
  assert.equal((await api().get(`/api/v1/profiles/${kidA}/dressup`).set(other.auth)).status, 404);

  // the profile's purchases go with it when it is deleted (ON DELETE CASCADE)
  await h.query('DELETE FROM profiles WHERE id = ?', [kidA]);
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM profile_dressup_items'))[0].n), 0);
});

// ---------------------------------------------------------------- saved Shangars

test('shangars: owned or free items only (403), one per category of that idol, max 50, delete own only', async () => {
  const cat = await seeded();
  const a = await adult();
  await give(a.profileId, 100);
  const bought = itemByPrice(cat, 'krishna', 'flute', 60);
  assert.equal((await buy(a.auth, a.profileId, bought.id, 'f-1')).status, 201);
  const freeUpper = itemByPrice(cat, 'krishna', 'upper_wear', 0);
  const paidUpper = itemByPrice(cat, 'krishna', 'upper_wear', 20);

  const ok = await save(a.auth, a.profileId, 'krishna', { flute: bought.id, upper_wear: freeUpper.id });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.shangar.idol, 'krishna');
  assert.deepEqual(ok.body.shangar.items, { upper_wear: freeUpper.id, flute: bought.id });

  const notOwned = await save(a.auth, a.profileId, 'krishna', { upper_wear: paidUpper.id });
  assert.equal(notOwned.status, 403);
  assert.equal(notOwned.body.error.code, 'ITEM_NOT_OWNED');
  assert.deepEqual(notOwned.body.error.details.itemIds, [paidUpper.id]);

  const wrongCat = await save(a.auth, a.profileId, 'krishna', { headwear: freeUpper.id });
  assert.equal(wrongCat.status, 400);
  assert.equal(wrongCat.body.error.code, 'ITEM_CATEGORY_MISMATCH');
  const otherIdol = await save(a.auth, a.profileId, 'thakorji', { upper_wear: freeUpper.id });
  assert.equal(otherIdol.body.error.code, 'ITEM_CATEGORY_MISMATCH', 'an item of another idol');
  const noFlute = await save(a.auth, a.profileId, 'thakorji', { flute: bought.id });
  assert.equal(noFlute.status, 400);
  assert.equal(noFlute.body.error.code, 'CATEGORY_NOT_FOUND');
  assert.equal((await save(a.auth, a.profileId, 'radha', { flute: bought.id })).status, 404);
  assert.equal((await save(a.auth, a.profileId, 'krishna', {})).status, 400);

  const list = (await api().get(`/api/v1/profiles/${a.profileId}/dressup`).set(a.auth)).body.shangars;
  assert.equal(list.length, 1);

  // limit: 50 per profile
  for (let i = 0; i < 49; i++) await h.query('INSERT INTO profile_shangars (profile_id, idol_id, created_at) SELECT ?, id, UTC_TIMESTAMP() FROM dressup_idols WHERE idol_key = ?', [a.profileId, 'krishna']);
  const full = await save(a.auth, a.profileId, 'krishna', { upper_wear: freeUpper.id });
  assert.equal(full.status, 409);
  assert.equal(full.body.error.code, 'SHANGAR_LIMIT');

  // delete: own only
  const other = await adult('other@example.org', 'other_one');
  assert.equal((await api().delete(`/api/v1/profiles/${other.profileId}/dressup/shangars/${ok.body.shangar.id}`).set(other.auth)).status, 404);
  const del = await api().delete(`/api/v1/profiles/${a.profileId}/dressup/shangars/${ok.body.shangar.id}`).set(a.auth);
  assert.equal(del.status, 200);
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM profile_shangar_items'))[0].n), 0);
  assert.equal((await api().delete(`/api/v1/profiles/${a.profileId}/dressup/shangars/${ok.body.shangar.id}`).set(a.auth)).status, 404);
});

// ---------------------------------------------------------------- admin

test('admin upload: PNG with alpha at exactly the canvas size, ≤ 5 MB; thumbnail generated; prices Full Admin only; audited', async () => {
  await smallCanvas();
  const ed = await admin('content_editor', 'ed@example.org');
  const fields = { idol: 'thakorji', category: 'headwear', nameEn: 'Mukut', nameGu: 'મુકુટ' };

  const mismatch = await createItem(ed, await png(SMALL + 1, SMALL), fields);
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, 'IMAGE_SIZE_MISMATCH');
  assert.deepEqual(mismatch.body.error.details.expected, { width: SMALL, height: SMALL });
  const opaque = await createItem(ed, await png(SMALL, SMALL, { alpha: false }), fields);
  assert.equal(opaque.status, 400);
  assert.equal(opaque.body.error.code, 'IMAGE_NO_ALPHA');
  const jpeg = await sharp({ create: { width: SMALL, height: SMALL, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  assert.equal((await createItem(ed, jpeg, fields, 'fake.png')).body.error.code, 'IMAGE_INVALID');
  assert.equal((await createItem(ed, jpeg, fields, 'photo.jpg', 'image/jpeg')).body.error.code, 'FILE_TYPE_NOT_ALLOWED');
  assert.equal((await createItem(ed, null, fields)).body.error.code, 'FILE_REQUIRED');
  const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(5 * 1024 * 1024)]);
  const tooBig = await createItem(ed, big, fields);
  assert.equal(tooBig.status, 413);
  assert.equal(tooBig.body.error.code, 'FILE_TOO_LARGE');
  assert.equal((await createItem(ed, await png(SMALL, SMALL), { ...fields, category: 'flute' })).status, 404, 'Thakorji has no flute');

  const priced = await createItem(ed, await png(SMALL, SMALL), { ...fields, price: 30 });
  assert.equal(priced.status, 403);
  assert.equal(priced.body.error.code, 'ROLE_FORBIDDEN');
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM dressup_items WHERE source = \'upload\''))[0].n), 0, 'nothing stored on any failure');

  const r = await createItem(ed, await png(SMALL, SMALL), { ...fields, offsetX: -4, offsetY: 6 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const it = r.body.item;
  assert.deepEqual(it.name, { en: 'Mukut', gu: 'મુકુટ' });
  assert.equal(it.price, 0);
  assert.equal(it.active, false, 'new items start inactive');
  assert.equal(it.placeholder, false);
  assert.deepEqual(it.offset, { x: -4, y: 6 });
  const tm = await sharp(localPath(it.thumbnail.url)).metadata();
  assert.ok(tm.width <= 256 && tm.height <= 256 && tm.hasAlpha);
  assert.equal(details((await auditRows('dressup.item_created'))[0]).nameEn, 'Mukut');
  // inactive: not in the app yet
  assert.equal(itemsOf((await api().get('/api/v1/dressup/idols')).body, 'thakorji', 'headwear').length, 0);

  // price is Full Admin only; this item was created free, so it stays free (409 FREE_ITEM_PRICE_LOCKED)
  assert.equal((await api().patch(`/api/v1/admin/dressup/items/${it.id}`).set(ed).send({ price: 25 })).status, 403);
  const full = await admin();
  const locked = await api().patch(`/api/v1/admin/dressup/items/${it.id}`).set(full).send({ price: 25 });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.error.code, 'FREE_ITEM_PRICE_LOCKED');
  // a paid item: the Full Admin sets the price at creation and may change it later
  const paid = await createItem(full, await png(SMALL, SMALL), { ...fields, nameEn: 'Pagh', price: 15 });
  assert.equal(paid.status, 201);
  const p = await api().patch(`/api/v1/admin/dressup/items/${paid.body.item.id}`).set(full).send({ price: 25 });
  assert.equal(p.status, 200);
  assert.equal(p.body.item.price, 25);
  // activate (either role)
  assert.equal((await api().patch(`/api/v1/admin/dressup/items/${it.id}`).set(ed).send({ active: true, nameEn: 'Gold Mukut' })).status, 200);
  const updates = await auditRows('dressup.item_updated');
  assert.deepEqual(details(updates[0]), { price: { from: 15, to: 25 } });
  assert.deepEqual(details(updates[1]), { nameEn: { from: 'Mukut', to: 'Gold Mukut' }, active: { from: false, to: true } });
  const live = itemsOf((await api().get('/api/v1/dressup/idols')).body, 'thakorji', 'headwear');
  assert.deepEqual(live.map((x) => [x.id, x.price, x.name.en]), [[it.id, 0, 'Gold Mukut']]);

  // base image: canvas size required, transparency optional; replaced → old file removed
  const b1 = await api().put('/api/v1/admin/dressup/idols/thakorji/base').set(ed).attach('file', await png(SMALL, SMALL, { alpha: false }), { filename: 'base.png', contentType: 'image/png' });
  assert.equal(b1.status, 201, JSON.stringify(b1.body));
  assert.equal(b1.body.base.placeholder, false);
  const b2 = await api().put('/api/v1/admin/dressup/idols/thakorji/base').set(ed).attach('file', await png(SMALL, SMALL), { filename: 'base2.png', contentType: 'image/png' });
  assert.equal(b2.status, 200);
  assert.ok(!fs.existsSync(localPath(b1.body.base.url)));
  assert.ok(fs.existsSync(localPath(b2.body.base.url)));
  assert.equal((await auditRows('dressup.base_replaced')).length, 1);
  const wrongBase = await api().put('/api/v1/admin/dressup/idols/thakorji/base').set(ed).attach('file', await png(64, 64), { filename: 'b.png', contentType: 'image/png' });
  assert.equal(wrongBase.body.error.code, 'IMAGE_SIZE_MISMATCH');
});

test('admin delete: unused → deleted with its files; owned or in a saved Shangar → deactivated instead (audited)', async () => {
  const cat = await seeded();
  const full = await admin();
  const a = await adult();
  await give(a.profileId, 100);
  const owned = itemByPrice(cat, 'krishna', 'bracelets', 20);
  const inLook = itemByPrice(cat, 'krishna', 'bracelets', 0);
  const unused = itemByPrice(cat, 'krishna', 'bracelets', 40);
  await buy(a.auth, a.profileId, owned.id, 'd-1');
  assert.equal((await save(a.auth, a.profileId, 'krishna', { bracelets: inLook.id })).status, 201);

  const d1 = await api().delete(`/api/v1/admin/dressup/items/${unused.id}`).set(full);
  assert.deepEqual(d1.body, { deleted: true, deactivated: false, id: unused.id });
  assert.ok(!fs.existsSync(localPath(unused.image.url)));
  assert.ok(!fs.existsSync(localPath(unused.thumbnail.url)));
  assert.equal((await api().get(`/api/v1/admin/dressup/items/${unused.id}`).set(full)).status, 404);

  const d2 = await api().delete(`/api/v1/admin/dressup/items/${owned.id}`).set(full);
  assert.equal(d2.body.deleted, false);
  assert.equal(d2.body.deactivated, true);
  assert.equal(d2.body.ownedBy, 1);
  const d3 = await api().delete(`/api/v1/admin/dressup/items/${inLook.id}`).set(full);
  assert.equal(d3.body.deactivated, true);
  assert.equal(d3.body.savedShangars, 1);
  assert.ok(fs.existsSync(localPath(owned.image.url)), 'files kept for a deactivated item');

  // owners keep it; the app no longer offers it
  const me = (await api().get(`/api/v1/profiles/${a.profileId}/dressup`).set(a.auth)).body;
  assert.deepEqual(me.purchasedItemIds, [owned.id]);
  assert.deepEqual(itemsOf((await api().get('/api/v1/dressup/idols')).body, 'krishna', 'bracelets').map((i) => i.price), [60, 80]);
  assert.equal((await auditRows('dressup.item_deleted')).length, 1);
  assert.equal((await auditRows('dressup.item_deactivated')).length, 2);
  // the Admin Panel still lists them, inactive, with the owner count
  const adm = (await api().get('/api/v1/admin/dressup').set(full)).body;
  const bracelets = adm.idols.find((i) => i.key === 'krishna').categories.find((c) => c.key === 'bracelets').items;
  assert.deepEqual(bracelets.find((i) => i.id === owned.id).ownedCount, 1);
  assert.equal(bracelets.find((i) => i.id === owned.id).active, false);
});

test('admin order: categories (layer order) and items inside a category; invalid lists rejected; audited', async () => {
  const cat = await seeded();
  const ed = await admin('content_editor', 'ed@example.org');
  const keys = ['backgrounds', 'lower_wear', 'upper_wear', 'shoes', 'bracelets', 'earrings', 'accessories', 'headwear'];
  const bad = await api().put('/api/v1/admin/dressup/idols/thakorji/categories/order').set(ed).send({ categories: keys.slice(1) });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'ORDER_INVALID');
  const flute = await api().put('/api/v1/admin/dressup/idols/thakorji/categories/order').set(ed).send({ categories: [...keys.slice(1), 'flute'] });
  assert.equal(flute.body.error.code, 'ORDER_INVALID');
  const newOrder = ['upper_wear', 'lower_wear', ...keys.filter((k) => !['upper_wear', 'lower_wear'].includes(k))];
  const ok = await api().put('/api/v1/admin/dressup/idols/thakorji/categories/order').set(ed).send({ categories: newOrder });
  assert.equal(ok.status, 200);
  const app = (await api().get('/api/v1/dressup/idols')).body;
  assert.deepEqual(app.idols[0].categories.map((c) => c.key), newOrder);
  assert.notEqual(app.catalogVersion, cat.catalogVersion);
  assert.deepEqual(details((await auditRows('dressup.categories_reordered'))[0]).to, newOrder);

  const ids = itemsOf(cat, 'thakorji', 'shoes').map((i) => i.id);
  const rev = [...ids].reverse();
  assert.equal((await api().put('/api/v1/admin/dressup/idols/thakorji/categories/shoes/items/order').set(ed).send({ itemIds: rev.slice(1) })).status, 400);
  assert.equal((await api().put('/api/v1/admin/dressup/idols/thakorji/categories/shoes/items/order').set(ed).send({ itemIds: rev })).status, 200);
  assert.deepEqual(itemsOf((await api().get('/api/v1/dressup/idols')).body, 'thakorji', 'shoes').map((i) => i.id), rev);
  assert.equal((await auditRows('dressup.items_reordered')).length, 1);

  // category names (Gujarati supplied later by Loyadham)
  const n = await api().patch('/api/v1/admin/dressup/idols/thakorji/categories/shoes').set(ed).send({ nameGu: 'પગરખાં' });
  assert.equal(n.status, 200);
  assert.deepEqual(n.body.category.name, { en: 'Shoes', gu: 'પગરખાં' });
  assert.deepEqual(details((await auditRows('dressup.category_updated'))[0]), { nameGu: { from: 'મોજડી', to: 'પગરખાં' } });

  // a deactivated idol disappears from the app
  await api().patch('/api/v1/admin/dressup/idols/thakorji').set(ed).send({ active: false });
  assert.deepEqual((await api().get('/api/v1/dressup/idols')).body.idols.map((i) => i.key), ['krishna']);
  // the admin area needs an admin token
  assert.equal((await api().get('/api/v1/admin/dressup')).status, 401);
});

test('price lock: a free item cannot be given a price (409 FREE_ITEM_PRICE_LOCKED); paid prices change freely', async () => {
  const cat = await seeded();
  const full = await admin();
  const free = itemByPrice(cat, 'krishna', 'earrings', 0);
  const paid = itemByPrice(cat, 'krishna', 'earrings', 40);

  const lock = await api().patch(`/api/v1/admin/dressup/items/${free.id}`).set(full).send({ price: 10 });
  assert.equal(lock.status, 409);
  assert.equal(lock.body.error.code, 'FREE_ITEM_PRICE_LOCKED');
  assert.equal(Number((await h.query('SELECT price FROM dressup_items WHERE id = ?', [free.id]))[0].price), 0);
  assert.equal((await auditRows('dressup.item_updated')).length, 0);
  // other edits of a free item, and "price: 0" again, are fine
  assert.equal((await api().patch(`/api/v1/admin/dressup/items/${free.id}`).set(full).send({ price: 0, nameEn: 'Kundal' })).status, 200);

  // a paid item: any new price, including free
  const up = await api().patch(`/api/v1/admin/dressup/items/${paid.id}`).set(full).send({ price: 55 });
  assert.equal(up.status, 200);
  assert.equal(up.body.item.price, 55);
  const down = await api().patch(`/api/v1/admin/dressup/items/${paid.id}`).set(full).send({ price: 0 });
  assert.equal(down.body.item.price, 0);
  // …and once free it is locked too
  assert.equal((await api().patch(`/api/v1/admin/dressup/items/${paid.id}`).set(full).send({ price: 40 })).body.error.code, 'FREE_ITEM_PRICE_LOCKED');

  // a new item created free (Content Editor) is locked as well: a Full Admin sets the price at creation instead
  await smallCanvas();
  const created = await createItem(full, await png(SMALL, SMALL), { idol: 'krishna', category: 'flute', nameEn: 'Silver Flute', price: 70 });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.item.price, 70);
});

test('shangar names: optional on save (trimmed, ≤ 40, blocked words → 400), returned in GET, PATCH renames own only', async () => {
  const cat = await seeded();
  const a = await adult();
  const freeUpper = itemByPrice(cat, 'krishna', 'upper_wear', 0);
  const post = (body) => api().post(`/api/v1/profiles/${a.profileId}/dressup/shangars`).set(a.auth).send(body);
  const patch = (id, body, who = a) => api().patch(`/api/v1/profiles/${who.profileId}/dressup/shangars/${id}`).set(who.auth).send(body);
  const list = async () => (await api().get(`/api/v1/profiles/${a.profileId}/dressup`).set(a.auth)).body.shangars;

  const unnamed = await save(a.auth, a.profileId, 'krishna', { upper_wear: freeUpper.id });
  assert.equal(unnamed.status, 201);
  assert.equal(unnamed.body.shangar.name, null, 'name is optional');
  const named = await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: '  Janmashtami look  ' });
  assert.equal(named.status, 201, JSON.stringify(named.body));
  assert.equal(named.body.shangar.name, 'Janmashtami look', 'trimmed');
  const gu = await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 'જન્માષ્ટમી શણગાર' });
  assert.equal(gu.body.shangar.name, 'જન્માષ્ટમી શણગાર');
  const blank = await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: '   ' });
  assert.equal(blank.body.shangar.name, null, 'blank → unnamed');

  assert.equal((await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 'x'.repeat(40) })).status, 201);
  const long = await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 'x'.repeat(41) });
  assert.equal(long.status, 400);
  assert.equal(long.body.error.code, 'VALIDATION_ERROR');
  assert.equal((await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 42 })).status, 400);
  assert.equal((await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 'a\u0000b' })).status, 400);

  await h.query("INSERT INTO blocked_words (word, kind) VALUES ('kaboom', 'blocked'), ('shangarreserved', 'reserved')");
  try {
    const bad = await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 'My K4-BOOM look' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'SHANGAR_NAME_BLOCKED');
    const before = (await list()).length;
    assert.equal((await patch(named.body.shangar.id, { name: 'kaboom' })).body.error.code, 'SHANGAR_NAME_BLOCKED');
    assert.equal((await list()).length, before, 'nothing saved on a blocked name');
    assert.equal((await post({ idol: 'krishna', items: { upper_wear: freeUpper.id }, name: 'shangarreserved' })).status, 201,
      'reserved usernames do not apply to look names');
  } finally { await h.query("DELETE FROM blocked_words WHERE word IN ('kaboom', 'shangarreserved')"); }

  const byId = async (id) => (await list()).find((s) => s.id === id);
  assert.equal((await byId(named.body.shangar.id)).name, 'Janmashtami look', 'GET returns the name');
  assert.equal((await byId(unnamed.body.shangar.id)).name, null);

  // rename
  const r = await patch(unnamed.body.shangar.id, { name: ' Diwali ' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.shangar.name, 'Diwali');
  assert.deepEqual(r.body.shangar.items, { upper_wear: freeUpper.id }, 'items unchanged');
  assert.equal((await byId(unnamed.body.shangar.id)).name, 'Diwali');
  assert.equal((await patch(unnamed.body.shangar.id, { name: null })).body.shangar.name, null, 'null clears');
  assert.equal((await patch(named.body.shangar.id, { name: '' })).body.shangar.name, null, "'' clears");
  assert.equal((await patch(named.body.shangar.id, {})).status, 400, 'name is required on PATCH');
  assert.equal((await patch(named.body.shangar.id, { name: 'y'.repeat(41) })).status, 400);
  assert.equal((await patch(999999, { name: 'x' })).status, 404);
  const other = await adult('other@example.org', 'other_one');
  const foreign = await patch(gu.body.shangar.id, { name: 'mine' }, other);
  assert.equal(foreign.status, 404);
  assert.equal(foreign.body.error.code, 'SHANGAR_NOT_FOUND');
  assert.equal((await byId(gu.body.shangar.id)).name, 'જન્માષ્ટમી શણગાર', 'untouched by another profile');
});
