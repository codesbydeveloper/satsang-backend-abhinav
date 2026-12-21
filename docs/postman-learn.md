# Learn tab, part 1: Sanatan PDFs (Milestone 3)

Setup: `npm install` (new package `unpdf`), then `npm run migrate` (migration 042).

Paste a command in Postman with Import → Raw text. Replace `ADMIN_TOKEN` (Full Admin or Content Editor, see
`postman-admin-19nov.md`) and the id `1`. For uploads choose the file in Postman's Body → form-data, or run the command in a
folder that holds the file.

## The app (no login: Explore mode too)

```bash
curl -X GET 'http://localhost:3000/api/v1/learn/sanatan-pdfs'
```

```json
{ "pdfs": [ {
  "id": 1, "title": { "en": "Bhagavad Gita", "gu": "ભગવદ્ ગીતા" }, "description": { "en": "The song of God", "gu": null },
  "cover": { "url": "http://localhost:3000/media/learn/covers/<sha256>.png", "version": "9c1f…", "width": 600, "height": 800 },
  "url": "http://localhost:3000/media/learn/pdfs/<sha256>.pdf", "version": "3f1c…", "mimeType": "application/pdf",
  "size": 1843200, "pageCount": 48 } ] }
```

- Only published PDFs, in display order. `size` is in bytes. `cover` is `null` when there is none.
- **Language:** both languages are sent, as for Music and News: show `gu` when the content language is Gujarati and it is
  not `null`, else `en`.
- The URLs open without a login and never change content: download once and cache by `id` + `version`.

## List (unpublished too)

```bash
curl -X GET 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs' -H 'Authorization: Bearer ADMIN_TOKEN'

curl -X GET 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1' -H 'Authorization: Bearer ADMIN_TOKEN'
```

The app's fields plus `published`, `sortOrder`, `sha256`, `createdBy`, `createdAt`, `updatedBy`, `updatedAt`; the list also has `limits`.

## Create

Only `file` and `titleEn` are required. `published` is `true` or `false` (default `false`). A new PDF goes to the end of the list.

```bash
curl -X POST 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs' -H 'Authorization: Bearer ADMIN_TOKEN' -F 'file=@gita.pdf;type=application/pdf' -F 'cover=@cover.png;type=image/png' -F 'titleEn=Bhagavad Gita' -F 'titleGu=ભગવદ્ ગીતા' -F 'descriptionEn=The song of God' -F 'descriptionGu=ભગવાનનું ગીત' -F 'published=false'

curl -X POST 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs' -H 'Authorization: Bearer ADMIN_TOKEN' -F 'file=@ramayana.pdf;type=application/pdf' -F 'titleEn=Ramayana'
```

Expected 201 `{ "pdf": { … } }`.

| Send | Result |
|---|---|
| no `titleEn`, a title over 150 or a description over 500 characters | 400 `VALIDATION_ERROR` |
| no file | 400 `FILE_REQUIRED` |
| another extension or type | 400 `FILE_TYPE_NOT_ALLOWED` |
| another file renamed `.pdf`, or a damaged PDF | 400 `PDF_INVALID` |
| a PDF that needs a password to open | 400 `PDF_PASSWORD_PROTECTED` |
| a PDF over 25 MB, or a cover over 5 MB | 413 `FILE_TOO_LARGE` |
| a cover that is not a real PNG / JPEG, or over 4096 px a side | 400 `IMAGE_INVALID` / `IMAGE_TOO_LARGE` |
| a PDF that is already in the library | 409 `PDF_DUPLICATE` |

## Edit the texts

Send only what changes; `null` clears an optional text.

```bash
curl -X PATCH 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"titleEn":"Shrimad Bhagavad Gita","descriptionGu":null}'
```

## Replace the PDF

Texts, cover, order and published stay. The old file is deleted and the URL changes. A failed upload keeps the old file.

```bash
curl -X PUT 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1/file' -H 'Authorization: Bearer ADMIN_TOKEN' -F 'file=@gita-new.pdf;type=application/pdf'
```

## Cover: upload or replace, remove

```bash
curl -X PUT 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1/cover' -H 'Authorization: Bearer ADMIN_TOKEN' -F 'file=@cover.png;type=image/png'

curl -X DELETE 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1/cover' -H 'Authorization: Bearer ADMIN_TOKEN'
```

Removing a cover that is not there: 404 `COVER_NOT_FOUND`.

## Publish / unpublish

```bash
curl -X POST 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1/publish' -H 'Authorization: Bearer ADMIN_TOKEN'

curl -X POST 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1/unpublish' -H 'Authorization: Bearer ADMIN_TOKEN'
```

Unpublishing takes the PDF off the app's list; someone who already has the file's URL can still open it until the PDF is deleted.

## Order

Every PDF id exactly once, published or not (else 400 `ORDER_INVALID`, with the current ids).

```bash
curl -X PUT 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/order' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"ids":[2,1]}'
```

## Delete

Removes the PDF, its file and its cover; the URLs then give 404.

```bash
curl -X DELETE 'http://localhost:3000/api/v1/admin/learn/sanatan-pdfs/1' -H 'Authorization: Bearer ADMIN_TOKEN'
```

Expected 200 `{ "deleted": true, "id": 1 }`. Unknown id: 404 `PDF_NOT_FOUND`.

Audit log: `learn_pdf.uploaded`, `.updated`, `.replaced`, `.cover_uploaded`, `.cover_replaced`, `.cover_removed`,
`.published`, `.unpublished`, `.reordered`, `.deleted`.
