# Dress Up backend (Milestone 2, chunk 2.5A, contract 6.1): curl / Postman steps

Base URL `http://localhost:3000/api/v1` (start the server with `npm run dev`). In Postman: *Import → Raw text* and paste
any command below (for uploads Postman shows a *form-data* body with a **File** field named `file`). Run
`npm run migrate` first: **024** adds the Dress Up tables and seeds the two idols (Thakorji, Krishna) with their
categories in the fixed layer order.

Rules:
- **Idols and layers.** Thakorji and Krishna. Layer order (first = drawn first, lowest): Lower Wear, Upper Wear, Shoes,
  Bracelets, Earrings, Accessories, Headwear (+ Flute for Krishna). The order is admin-editable.
- **Canvas.** Each idol has a canvas (default 2048×2048). The base image and **every item PNG are exactly that size**,
  already aligned, so the app stacks base + one item per category at (0,0); `offset { x, y }` is an optional small
  nudge in canvas pixels (default 0, at most ±512).
- **Files.** PNG only, at most 5 MB, exactly the canvas size; item PNGs must have transparency (alpha). A thumbnail
  (fits inside 256×256) is generated for every image. Files are stored under `MEDIA_DIR/dressup/{base,items,thumbs}/`
  named by their SHA-256 and served at `/media/…` with `Cache-Control: public, max-age=31536000, immutable` (same as
  music). `version` = first 16 characters of the hash: cache offline by `id` + `version`.
- **Final artwork = upload only.** Replacing an item's image (`PUT /admin/dressup/items/{id}/image`) keeps the item,
  its price and its owners and clears the placeholder flag; no code change is needed.
- **Ownership.** Belongs to the playable profile (each child separately, never pooled across a parent account) and is
  permanent. Free items (price 0) are owned by every profile. Only the profile **playing** on the device can buy or
  save / delete a look; a parent can look at each child's Dress Up from the parent area.
- **Purchases** spend Sparks through the ledger (`type: purchase`, `reference: dressup_item:<id>`), are idempotent on
  `transactionId`, and never lower Lifetime Sparks.
- **Saved Shangars:** one idol + at most one item per category, owned or free items only, at most 50 per profile.
- **Admin:** Full Admin and Content Editor manage images, names, order, active and offsets; **prices and the canvas
  size are Full Admin only**. Every change is in the audit log.

Log in as an admin first (see `postman-admin-19nov.md`); `<adminToken>` below is the admin token. `<token>` is an app
access token (login), `<pid>` the playing profile's id.

## 1. Placeholder art (until Loyadham's artwork arrives)
```bash
npm run seed:dressup-placeholders
```
Expected: `Done: 75 items created, 0 redrawn, 0 already there, 2 base images.` — per idol a soft silhouette base and
5 labelled items per category ("Upper Wear 1" … "Upper Wear 5"; Krishna also "Flute 1–5"), prices 0, 20, 40, 60, 80,
all active, `placeholder: true`. Run it again: `0 items created … 75 already there` (nothing duplicated). Items whose
image was replaced by real art are never touched. Note: a placeholder item an admin **deleted** is created again by a
re-run, so do not re-run it once the real catalogue is in place.

## 2. The app's catalogue (public, Explore mode too)
```bash
curl -s http://localhost:3000/api/v1/dressup/idols
```
Expected 200: `{ catalogVersion, idols: [ { key: "thakorji", name: { en, gu }, canvas: { width: 2048, height: 2048 },
base: { url, version, thumbnail: { url, version }, placeholder }, categories: [ { key: "lower_wear", name, layerOrder: 1,
items: [ { id, name, price, sortOrder, offset: { x, y }, placeholder, image: { url, version, width, height, size },
thumbnail: { url, version } } ] }, … ] }, { key: "krishna", … } ] }`. Only active idols and active items.
`catalogVersion` changes whenever anything in it changes.

## 3. A profile's Dress Up
```bash
curl -s http://localhost:3000/api/v1/profiles/<pid>/dressup -H "Authorization: Bearer <token>"
```
Expected 200: `{ profileId, sparks, ownedItemIds: [ …every free item… ], purchasedItemIds: [], shangars: [], maxShangars: 50 }`.

## 4. Buy an item
```bash
curl -s -X POST http://localhost:3000/api/v1/profiles/<pid>/dressup/items/<itemId>/buy \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d '{"transactionId":"6f1d2c4e-0001"}'
```
Expected 201: `{ duplicate: false, profileId, itemId, pricePaid: 40, acquiredAt, transaction: { type: "purchase",
amount: -40, reference: "dressup_item:<itemId>", … }, balance: { balance, lifetimeEarned, lifetimeSpent, pending } }`.
- Same command again (same `transactionId`): **200** with `duplicate: true`, nothing spent twice.
- A new `transactionId` for the same item: **409 `ALREADY_OWNED`**. A free item: **409 `ALREADY_OWNED`**.
- Not enough Sparks: **409 `INSUFFICIENT_SPARKS`** `{ balance, needed }`, nothing changes.
- Inactive item: **409 `ITEM_UNAVAILABLE`**; unknown item: **404 `ITEM_NOT_FOUND`**.
- From the parent area or for a sibling: **403 `PROFILE_NOT_ACTIVE`** (switch to that child first).

## 5. Save and delete a look (Shangar)
```bash
curl -s -X POST http://localhost:3000/api/v1/profiles/<pid>/dressup/shangars \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"idol":"krishna","name":"Janmashtami look","items":{"upper_wear":<freeItemId>,"flute":<boughtItemId>}}'
curl -s -X PATCH http://localhost:3000/api/v1/profiles/<pid>/dressup/shangars/<shangarId> \n  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d '{"name":"Diwali"}'
curl -s -X DELETE http://localhost:3000/api/v1/profiles/<pid>/dressup/shangars/<shangarId> -H "Authorization: Bearer <token>"
```
Expected 201: `{ shangar: { id, idol: "krishna", name: "Janmashtami look", items: { upper_wear, flute }, createdAt } }`; rename → 200 `{ shangar }` (`null` or `""` clears the name); delete → `{ deleted: true, id }`.
- `name` is optional: trimmed, at most 40 characters (longer → **400 `VALIDATION_ERROR`**); a name containing a blocked word → **400 `SHANGAR_NAME_BLOCKED`**.
- An item not owned (and not free): **403 `ITEM_NOT_OWNED`** `{ itemIds }`.
- An item of another category or idol: **400 `ITEM_CATEGORY_MISMATCH`**; a category the idol does not have
  (`flute` on Thakorji): **400 `CATEGORY_NOT_FOUND`**; unknown idol: **404 `IDOL_NOT_FOUND`**.
- The 51st look: **409 `SHANGAR_LIMIT`**.

## 6. Admin: the whole catalogue
```bash
curl -s http://localhost:3000/api/v1/admin/dressup -H "Authorization: Bearer <adminToken>"
```
Expected 200: `{ idols: [ … like the app's, plus active, and per item idol, category, active, sha256, ownedCount,
createdBy/At, updatedBy/At … ], limits: { maxBytes: 5242880, maxMb: 5, thumbnailSize: 256, maxOffset: 512, maxPrice, maxShangars: 50 } }`.

## 7. Admin: upload the base image of an idol
```bash
curl -s -X PUT http://localhost:3000/api/v1/admin/dressup/idols/krishna/base -H "Authorization: Bearer <adminToken>" \
  -F "file=@krishna-base.png;type=image/png"
```
Expected 201 (first) / 200 (replaced): `{ idol: "krishna", base: { url, version, thumbnail, placeholder: false } }`.
Audit `dressup.base_uploaded` / `dressup.base_replaced`. The old file is removed.

## 8. Admin: add an item, replace its image
```bash
curl -s -X POST http://localhost:3000/api/v1/admin/dressup/items -H "Authorization: Bearer <adminToken>" \
  -F "file=@peacock-mukut.png;type=image/png" -F "idol=krishna" -F "category=headwear" \
  -F "nameEn=Peacock Mukut" -F "nameGu=મોર મુકુટ" -F "price=60" -F "active=true"
curl -s -X PUT http://localhost:3000/api/v1/admin/dressup/items/<itemId>/image -H "Authorization: Bearer <adminToken>" \
  -F "file=@peacock-mukut-v2.png;type=image/png"
```
Expected 201 `{ item: { … } }` (audit `dressup.item_created`) and 200 (audit `dressup.item_image_replaced`, placeholder
flag cleared, old file removed). Without `active=true` a new item starts **inactive**. `price` from a Content Editor:
**403 `ROLE_FORBIDDEN`**. Errors (nothing is stored):
- wrong size: **400 `IMAGE_SIZE_MISMATCH`** `{ width, height, expected: { width, height } }`
- no transparency: **400 `IMAGE_NO_ALPHA`**
- not really a PNG: **400 `IMAGE_INVALID`**; another type (`.jpg`): **400 `FILE_TYPE_NOT_ALLOWED`**; no file: **400 `FILE_REQUIRED`**
- over 5 MB: **413 `FILE_TOO_LARGE`**

## 9. Admin: edit an item
```bash
curl -s -X PATCH http://localhost:3000/api/v1/admin/dressup/items/<itemId> -H "Authorization: Bearer <adminToken>" \
  -H "Content-Type: application/json" -d '{"nameEn":"Gold Mukut","price":80,"sortOrder":2,"active":true,"offsetX":-6,"offsetY":4}'
```
Expected 200 `{ item }`; audit `dressup.item_updated` with `from → to` of what changed. `price` is Full Admin only.
- A **free** item (price 0) cannot be given a price: **409 `FREE_ITEM_PRICE_LOCKED`** (every profile already owns it).
  Add a new item with the price instead. A paid item can get any new price, including 0 (it then stays free).

## 10. Admin: delete an item
```bash
curl -s -X DELETE http://localhost:3000/api/v1/admin/dressup/items/<itemId> -H "Authorization: Bearer <adminToken>"
```
- Nobody owns it and no saved look uses it: `{ deleted: true, deactivated: false, id }`, files removed (audit `dressup.item_deleted`).
- Owned by a profile or used in a saved look: **deactivated instead** — `{ deleted: false, deactivated: true, id,
  ownedBy, savedShangars }` (audit `dressup.item_deactivated`). Owners keep it; the app stops offering it.

## 11. Admin: order
```bash
# layer order: every category of the idol exactly once, first = lowest layer
curl -s -X PUT http://localhost:3000/api/v1/admin/dressup/idols/thakorji/categories/order -H "Authorization: Bearer <adminToken>" \
  -H "Content-Type: application/json" -d '{"categories":["lower_wear","upper_wear","shoes","bracelets","earrings","accessories","headwear"]}'
# items inside one category: every item id exactly once
curl -s -X PUT http://localhost:3000/api/v1/admin/dressup/idols/thakorji/categories/shoes/items/order -H "Authorization: Bearer <adminToken>" \
  -H "Content-Type: application/json" -d '{"itemIds":[5,3,4,1,2]}'
```
Expected 200; a list that misses or repeats an entry: **400 `ORDER_INVALID`** (details = the valid list). Audit
`dressup.categories_reordered` / `dressup.items_reordered`.

## 12. Admin: names, active, canvas
```bash
curl -s -X PATCH http://localhost:3000/api/v1/admin/dressup/idols/thakorji/categories/shoes -H "Authorization: Bearer <adminToken>" \
  -H "Content-Type: application/json" -d '{"nameGu":"મોજડી"}'
curl -s -X PATCH http://localhost:3000/api/v1/admin/dressup/idols/krishna -H "Authorization: Bearer <adminToken>" \
  -H "Content-Type: application/json" -d '{"canvasWidth":1536,"canvasHeight":2048}'
```
Category / idol names and `active`: Full Admin + Content Editor. `canvasWidth` / `canvasHeight`: Full Admin only and
only while the idol has placeholder art only (**409 `CANVAS_LOCKED`** once a real base or item is uploaded); the
placeholders are redrawn at the new size. Audit `dressup.category_updated` / `dressup.idol_updated`.
