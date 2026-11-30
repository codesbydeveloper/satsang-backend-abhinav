# Audio & Background Music backend (Milestone 2, chunk 2.4A): curl / Postman steps

Base URL `http://localhost:3000/api/v1` (start the server with `npm run dev`). In Postman: *Import → Raw text* and paste
any command below (for uploads Postman shows a *form-data* body with a **File** field named `file`). Run
`npm run migrate` first: **022** adds `music_tracks` and `audio_jingle`, **023** adds `audio_sounds` (onboarding / congrats).

Optional settings:
- `MEDIA_DIR`: where uploaded files are stored (default `./media`, git-ignored). On the live server use a folder that
  survives redeploys and is backed up.
- `MUSIC_MAX_MB`: largest upload in MB (default `10`, allowed 1–50).
- `PUBLIC_BASE_URL`: the start of every file URL (`<PUBLIC_BASE_URL>/media/…`).

Rules:
- **Nothing is seeded.** Until Loyadham's files are uploaded the app gets no tracks (offer "No Music" only) and no
  jingle (`jingleUrl: null`: play no opening sound).
- Files: MP3, OGG or M4A, at most 10 MB. The extension, the type the browser declares and the bytes themselves are
  checked, and the server reads the duration from the file. The same file cannot be uploaded twice.
- The file name is the SHA-256 of its content and `version` is its first 16 characters. A URL never changes content,
  so it is served with `Cache-Control: public, max-age=31536000, immutable`; the app downloads each file once and
  caches it offline by `id` + `version` (a new version = download again).
- The app gets only tracks that are **active and in a featured slot (1–3)**, in slot order.
- Admin: **Full Admin and Content Editor** (content work, like News). Every change is in the audit log.

Log in as an admin first (see `postman-admin-19nov.md`); `<adminToken>` below is the admin token.

## 1. The app before anything is uploaded
```bash
curl -s http://localhost:3000/api/v1/music
curl -s http://localhost:3000/api/v1/meta/config
```
Expected: `{ "tracks": [] }`, and in the config `"jingleUrl": null, "jingleVersion": null`. No login needed (Explore mode).

## 2. Upload a track
```bash
curl -s -X POST http://localhost:3000/api/v1/admin/music -H "Authorization: Bearer <adminToken>" \
  -F "file=@morning-bhajan.mp3;type=audio/mpeg" -F "titleEn=Morning Bhajan" -F "titleGu=સવારનું ભજન"
```
Expected 201: `{ track: { id, slot: null, title: { en, gu }, url: "http://localhost:3000/media/music/<sha256>.mp3",
version, mimeType: "audio/mpeg", duration: 183.4, size, active: true, sha256, createdBy, createdAt, … } }`.
Audit: `music.uploaded`. Open `url` in a browser: the file plays, response header `Cache-Control: public, max-age=31536000, immutable`.

Errors to try:
| Send | Result |
|---|---|
| no file | 400 `FILE_REQUIRED` |
| `song.wav`, or `type=video/mp4` | 400 `FILE_TYPE_NOT_ALLOWED` |
| a text file renamed `x.mp3`, or an OGG renamed `.mp3` | 400 `AUDIO_INVALID` |
| a file over 10 MB | 413 `FILE_TOO_LARGE` |
| no `titleEn`, or longer than 100 characters | 400 `VALIDATION_ERROR` |
| the same file again | 409 `TRACK_DUPLICATE` |

## 3. List, edit, activate / deactivate
```bash
curl -s http://localhost:3000/api/v1/admin/music -H "Authorization: Bearer <adminToken>"
```
Expected: `{ tracks: [...all, inactive too, featured first], jingle: null | {...}, limits: { maxBytes: 10485760, maxMb: 10, extensions: ["mp3","ogg","m4a"], featuredSlots: 3 } }`.

```bash
curl -s -X PATCH http://localhost:3000/api/v1/admin/music/<id> -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" \
  -d '{ "titleEn": "Morning Aarti", "titleGu": null, "active": false }'
```
Expected 200 with the track. Audit `music.updated` `{ titleEn: { from, to }, … }`. A featured track cannot be
deactivated: 409 `TRACK_FEATURED`.

## 4. Featured slots (what the app offers)
```bash
curl -s -X PUT http://localhost:3000/api/v1/admin/music/featured -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" \
  -d '{ "slots": [4, null, 7] }'
```
`slots[0]` is slot 1, `slots[1]` slot 2, `slots[2]` slot 3; `null` = empty. All three are saved at once (so swapping
two tracks is one call). Expected 200 `{ slots, tracks }`. Audit `music.featured_changed { from, to }` (only when
something changed). Errors: the same id twice → 400 `SLOT_DUPLICATE`; not exactly 3 entries → 400
`VALIDATION_ERROR`; unknown id → 404 `TRACK_NOT_FOUND`; inactive track → 409 `TRACK_INACTIVE`.

Then the app:
```bash
curl -s http://localhost:3000/api/v1/music
```
Expected: `{ tracks: [ { id: 4, slot: 1, title, url, version, mimeType, duration, size }, { id: 7, slot: 3, … } ] }`.
`[null, null, null]` takes all music away again ("No Music" only).

## 5. Delete a track
```bash
curl -s -X DELETE http://localhost:3000/api/v1/admin/music/<id> -H "Authorization: Bearer <adminToken>"
```
Expected 200 `{ deleted: true, id }`; the file is removed (its URL then gives 404). In a featured slot: 409
`TRACK_FEATURED` (take it out of the slot first). Audit `music.deleted`.

## 6. Opening jingle
```bash
curl -s -X PUT http://localhost:3000/api/v1/admin/music/jingle -H "Authorization: Bearer <adminToken>" -F "file=@jingle.mp3;type=audio/mpeg"
curl -s http://localhost:3000/api/v1/meta/config
```
Expected: 201 the first time (200 when replacing) `{ jingle: { url, version, mimeType, duration, size, updatedBy, updatedAt } }`;
the config then has `jingleUrl` and `jingleVersion`. Uploading another file replaces it: a new `version`, the old file
is removed. Same file rules as tracks; a failed upload keeps the current jingle. Audit `jingle.uploaded` /
`jingle.replaced` (with `previousVersion`).

```bash
curl -s http://localhost:3000/api/v1/admin/music/jingle -H "Authorization: Bearer <adminToken>"
curl -s -X DELETE http://localhost:3000/api/v1/admin/music/jingle -H "Authorization: Bearer <adminToken>"
```
The delete removes the jingle (config back to `null`; audit `jingle.removed`); a second delete is 404 `JINGLE_NOT_FOUND`.

## 7. Onboarding loop and congrats sound
Run `npm run migrate` first (**023** adds `audio_sounds`). Two more single sounds work exactly like the jingle:
`onboarding` (background loop on Welcome / Sign up / profile setup) and `congrats` (one-shot on the Congratulations page).
```bash
curl -s -X PUT http://localhost:3000/api/v1/admin/music/onboarding -H "Authorization: Bearer <adminToken>" -F "file=@onboarding.mp3;type=audio/mpeg"
curl -s -X PUT http://localhost:3000/api/v1/admin/music/congrats -H "Authorization: Bearer <adminToken>" -F "file=@congrats.mp3;type=audio/mpeg"
curl -s http://localhost:3000/api/v1/meta/config
```
Expected: 201 the first time (200 when replacing) `{ onboarding: { url, version, mimeType, duration, size, updatedBy, updatedAt } }`
(`{ congrats: … }` for the other); the config then has `onboardingUrl` + `onboardingVersion` / `congratsUrl` +
`congratsVersion` (all `null` until uploaded: the app plays nothing there). Same file rules as tracks; replacing
removes the old file; a failed upload keeps the current sound. The jingle is not affected.

```bash
curl -s http://localhost:3000/api/v1/admin/music/onboarding -H "Authorization: Bearer <adminToken>"
curl -s -X DELETE http://localhost:3000/api/v1/admin/music/onboarding -H "Authorization: Bearer <adminToken>"
curl -s -X DELETE http://localhost:3000/api/v1/admin/music/congrats -H "Authorization: Bearer <adminToken>"
```
The delete sets the config back to `null`; a second delete is 404 `ONBOARDING_NOT_FOUND` / `CONGRATS_NOT_FOUND`.
`GET /admin/music` also returns `onboarding` and `congrats`. Audit: `onboarding.uploaded` / `.replaced` (with
`previousVersion`) / `.removed`, and the same for `congrats`.

## 8. Roles
Content Editors and Full Admins can do everything above. Without an admin token every `/admin/music` call is 401.
