# Thakorji Shangar on the server (Dress Up, client request Dec 2026): curl / Postman steps

Base URL `http://localhost:3000/api/v1` (start the server with `npm run dev`). In Postman: *Import → Raw text* and paste
any command below. Every command is on one line, uses single quotes and plain JSON, so it imports as it is.
Run `npm run migrate` first: **043** adds the columns and seeds the 108 Thakorji Shangar items from the app catalogue.

Placeholders: `<token>` = app access token (from login), `<pid>` = the playing profile's id, `<adminToken>` = admin
token (log in as an admin first, see `postman-admin-19nov.md`), `<lookId>` = a saved look's id.

Rules:
- **Catalog key (stable).** The artwork stays in the app (sprite atlases). The server knows each item only by its catalog
  key `<group>:<slug>`, the slug made from the English name (lower case, words joined with hyphens). It never depends on
  the position in `ThakorjiShangarCatalog.cs`, so adding, removing or reordering items in the app never moves a purchase or
  a saved look. Full list (all 108): `docs/thakorji-shangar-keys.md`. Examples: `head:suvarna` (Suvarna mukut),
  `kalgi:peacock` (Peacock), `top:suvarna`, `skirt:ruby`, `lengha:ruby`, `jewelry:hathphool` (Hathphool), `scene:mandir` (Mandir) … "None" is never an
  item; no scene in a look = transparent background.
- **14 groups → Satsang Spark categories:** head + kalgi → headwear; top → upper_wear; skirt + lengha → lower_wear;
  khes + jewelry → bracelets; haar + flowers + hand + gadi → accessories; shoes → shoes; earrings → earrings;
  scene → **backgrounds** (new category, **locked** at first).
- **Price.** Every item starts **Free** (price 0 = owned by every profile). The admin sets a price per item (Full Admin).
- **Locked category.** Its items cannot be bought or saved in a look (409 `CATEGORY_LOCKED`) until an admin unlocks it.
- **Ownership and looks** belong to the playable profile. Only the profile **playing** on the device can buy, save or
  delete. Saved looks share the limit of the other saved Shangars: **50 per profile** in total.

## 1. Catalogue for a profile
```bash
curl -s 'http://localhost:3000/api/v1/profiles/<pid>/dressup/thakorji-shangar' -H 'Authorization: Bearer <token>'
```
Expected 200: `{ idol: "thakorji", active: true, categories: [ { key: "backgrounds", name: { en, gu }, layerOrder: 0,
locked: true }, … ], lockedCategories: ["backgrounds"], groups: [ { key: "head", name: { en: "Mukut & pagh", gu },
category: "headwear" }, … ], items: [ { catalogKey: "head:suvarna", group: "head", category: "headwear",
name: { en: "Suvarna", gu: "સુવર્ણ" }, price: 0, free: true, active: true, locked: false, sortOrder: 1, owned: true }, … ],
catalogVersion, profileId, sparks, maxShangars: 50 }` (108 items). Another account's profile: **404**.

## 2. Admin: list items by group
```bash
curl -s 'http://localhost:3000/api/v1/admin/dressup/thakorji-shangar' -H 'Authorization: Bearer <adminToken>'
```
```bash
curl -s 'http://localhost:3000/api/v1/admin/dressup/thakorji-shangar?group=head' -H 'Authorization: Bearer <adminToken>'
```
Expected 200: `{ idol, idolActive, categories: [ … locked … ], groups: [ { key: "head", name, category, items: [ { id,
catalogKey, name, price, free, active, locked, sortOrder, ownedCount, savedShangars, createdAt, updatedBy, updatedAt } ] } ],
limits: { maxPrice, maxShangars } }`. Unknown group: **400**. Full Admin and Content Editor (both see the lock state).

## 3. Admin: set a price (Full Admin only)
```bash
curl -s -X PATCH 'http://localhost:3000/api/v1/admin/dressup/thakorji-shangar/items/top:sky' -H 'Authorization: Bearer <adminToken>' -H 'Content-Type: application/json' -d '{"price": 50}'
```
Expected 200: `{ item: { catalogKey: "top:sky", price: 50, free: false, … } }`. A Content Editor: **403 `ROLE_FORBIDDEN`**.
Audit log: `dressup.shangar_item_updated` `{ itemId, price: { from: 0, to: 50 } }`. `{"price": 0}` makes it Free again.

## 4. Admin: edit names, active, order
```bash
curl -s -X PATCH 'http://localhost:3000/api/v1/admin/dressup/thakorji-shangar/items/head:ruby' -H 'Authorization: Bearer <adminToken>' -H 'Content-Type: application/json' -d '{"nameEn": "Ruby Mukut", "nameGu": "માણેક મુગટ", "sortOrder": 20, "active": true}'
```
Expected 200 with the item. Unknown key: **404 `ITEM_NOT_FOUND`**; empty body: **400**. Every change is audited
(from → to). One item: `GET /admin/dressup/thakorji-shangar/items/head:ruby`.

## 5. Admin: unlock and lock a category (Full Admin only)
```bash
curl -s -X PATCH 'http://localhost:3000/api/v1/admin/dressup/thakorji-shangar/categories/backgrounds' -H 'Authorization: Bearer <adminToken>' -H 'Content-Type: application/json' -d '{"locked": false}'
```
```bash
curl -s -X PATCH 'http://localhost:3000/api/v1/admin/dressup/thakorji-shangar/categories/backgrounds' -H 'Authorization: Bearer <adminToken>' -H 'Content-Type: application/json' -d '{"locked": true}'
```
Expected 200: `{ category: { key: "backgrounds", name: { en: "Backgrounds", gu: "પૃષ્ઠભૂમિ" }, layerOrder: 0, locked: false } }`.
Audit log: `dressup.category_unlocked` / `dressup.category_locked` (sending the current state again changes and logs
nothing). Unknown category: **404 `CATEGORY_NOT_FOUND`**. **Full Admin only** (like prices): a Content Editor gets
**403 `ROLE_FORBIDDEN`** and can only see the lock state in the list (section 2).

## 6. Buy an item
```bash
curl -s -X POST 'http://localhost:3000/api/v1/profiles/<pid>/dressup/thakorji-shangar/buy' -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' -d '{"catalogKey": "top:sky", "transactionId": "6f1d2c4e-shangar-0001"}'
```
Expected 201: `{ duplicate: false, catalogKey: "top:sky", profileId, itemId, pricePaid: 50, acquiredAt, transaction:
{ type: "purchase", amount: -50, reference: "dressup_item:<itemId>", … }, balance: { balance, lifetimeEarned,
lifetimeSpent, pending } }`.
- Same command again (same `transactionId`): **200** with `duplicate: true`, nothing spent twice.
- A new `transactionId` for the same item (double tap): **409 `ALREADY_OWNED`**, nothing charged.
- A Free item: **409 `ALREADY_OWNED`** (already owned by everyone).
- Not enough Sparks: **409 `INSUFFICIENT_SPARKS`**, nothing changes.
- An item in a locked category (`scene:vrindavan` while Backgrounds is locked): **409 `CATEGORY_LOCKED`**.
- Inactive item: **409 `ITEM_UNAVAILABLE`**; unknown key: **404 `ITEM_NOT_FOUND`**; not a key (`"top 5"`, `"Top:Lotus"`): **400**.
- From the parent area or for a sibling: **403 `PROFILE_NOT_ACTIVE`** (switch to that child first).

## 7. Save a look
```bash
curl -s -X POST 'http://localhost:3000/api/v1/profiles/<pid>/dressup/thakorji-shangar/looks' -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' -d '{"name": "Utsav look", "catalogKeys": ["head:lotus", "kalgi:peacock", "top:sky", "skirt:ruby", "lengha:ruby", "shoes:suvarna"]}'
```
Expected 201: `{ look: { id, idol: "thakorji", name: "Utsav look", catalogKeys: ["head:lotus", "kalgi:peacock", "top:sky", "skirt:ruby",
"lengha:ruby", "shoes:suvarna"], createdAt } }` (keys in the app group order).
- An unowned paid item: **403 `ITEM_NOT_OWNED`** `{ catalogKeys: [ … ] }`.
- A locked category (e.g. `scene:mandir` while Backgrounds is locked): **409 `CATEGORY_LOCKED`** `{ catalogKeys, categories }`.
- Two items of one group (`top:suvarna` + `top:ruby`): **400 `DUPLICATE_GROUP`**. Ghagharo + Churidar or Mukut + Kalgi is fine.
- Unknown key: **400 `UNKNOWN_CATALOG_KEY`**; inactive item: **409 `ITEM_UNAVAILABLE`**; empty list: **400**.
- 50 saved looks already (all saved Shangars count): **409 `SHANGAR_LIMIT`**. Blocked word in the name: **400 `SHANGAR_NAME_BLOCKED`**.

## 8. List saved looks
```bash
curl -s 'http://localhost:3000/api/v1/profiles/<pid>/dressup/thakorji-shangar/looks' -H 'Authorization: Bearer <token>'
```
Expected 200: `{ looks: [ { id, idol, name, catalogKeys, createdAt }, … ] }`, newest first. Another account's profile: **404**.

## 9. Delete a saved look
```bash
curl -s -X DELETE 'http://localhost:3000/api/v1/profiles/<pid>/dressup/thakorji-shangar/looks/<lookId>' -H 'Authorization: Bearer <token>'
```
Expected 200: `{ deleted: true, id }`. Again, or another profile's look: **404 `SHANGAR_NOT_FOUND`**.

## 10. Audit log (Full Admin)
```bash
curl -s 'http://localhost:3000/api/v1/admin/audit-log' -H 'Authorization: Bearer <adminToken>'
```
Shows `dressup.shangar_item_updated`, `dressup.category_locked`, `dressup.category_unlocked`.
