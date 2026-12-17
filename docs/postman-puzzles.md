# Puzzles: Word Search, Guess the Difference and Jigsaw (Milestone 3, contract 6.6)

Setup: `npm run migrate` (migration 032), then `npm run seed:puzzles-sample` (5 sample puzzles; `-- --remove` deletes them).

Postman variables: `base` = `http://localhost:3000/api/v1`, `childToken` = access token of a session playing as the
child, `adminToken` = Full Admin or Content Editor token. Also `puzzleId`, `sessionId` and `date` (`YYYY-MM-DD`, New York
day, today or later). Paste a command in Postman with Import → Raw text.

## App

```bash
curl -X GET '{{base}}/puzzles' -H 'Authorization: Bearer {{childToken}}'

curl -X POST '{{base}}/puzzles/{{puzzleId}}/start' -H 'Authorization: Bearer {{childToken}}'

# foundWords: every "word" from the start response. Wait at least 3 seconds per word after starting (5 words: 15 s).
# This body fits the sample "[Sample] Festivals" for a child whose content language is English.
curl -X POST '{{base}}/puzzle-sessions/{{sessionId}}/complete' -H 'Authorization: Bearer {{childToken}}' -H 'Content-Type: application/json' -d '{"foundWords":["Diwali","Holi","Navratri","Janmashtami","Uttarayan"],"durationSeconds":45,"hintsUsed":1}'

# the same puzzle in Gujarati
curl -X POST '{{base}}/puzzle-sessions/{{sessionId}}/complete' -H 'Authorization: Bearer {{childToken}}' -H 'Content-Type: application/json' -d '{"foundWords":["દિવાળી","હોળી","નવરાત્રી","જન્માષ્ટમી","ઉત્તરાયણ"],"durationSeconds":45,"hintsUsed":0}'
```

## Difficulty (migration 040)

Every puzzle has a `difficulty`: `easy`, `medium` (default) or `hard`. It is in every puzzle of `GET /puzzles`, in
`featured` and in `puzzle` of the start:

```json
{ "id": 12, "type": "jigsaw", "difficulty": "hard", "title": { "en": "[Sample] Peacock", "gu": "[નમૂનો] મોર" }, "doneToday": false, "featured": false }
```

- **Order:** the puzzles of each type come shuffled, difficulties mixed. A profile sees the same order all day (New York
  day) and another one the next day; another profile has its own order. Today's Featured puzzle is always first in its type.
  The admin `sortOrder` orders the Admin Panel list only.
- **Jigsaw:** medium = the pieces of the age group (`puzzleRules.jigsawPieces`), easy = the next smaller allowed count, hard =
  the next bigger one, always 4 to 100. With the default rules:

| Age group | easy | medium | hard |
|---|---|---|---|
| Shishu | 6 | 9 | 12 |
| Bals/Balikas A | 9 | 12 | 16 |
| Bals/Balikas B | 12 | 16 | 20 |
| Bals/Balikas C, Vadil | 20 | 25 | 30 |
| Kishors/Kishoris | 30 | 36 | 42 |
| Yuvak/Yuvatis A, Yuvaks/Yuvatis B | 42 | 49 | 56 |

- **Word Search, Guess the Difference:** a label set by the admin; the words, pictures and rules do not change.

```bash
# create with a difficulty (without it: medium)
curl -X POST '{{base}}/admin/puzzles' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"type":"jigsaw","difficulty":"hard","titleEn":"Peacock","titleGu":"મોર","ageGroups":["Bals/Balikas B"]}'

# change it (a started puzzle keeps its pieces)
curl -X PATCH '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"difficulty":"easy"}'

# filter
curl -X GET '{{base}}/admin/puzzles?type=jigsaw&difficulty=hard' -H 'Authorization: Bearer {{adminToken}}'
```

Any other value: 400 `VALIDATION_ERROR` (field `difficulty`).

## App: Guess the Difference (puzzles part 2)

Setup: `npm run migrate` (migration 038), then `npm run seed:puzzles-sample` (adds 5 [Sample] Guess the Difference puzzles).
The start returns pictures A + B, their size and `differenceCount`, never where the differences are. Every tap is checked
here; `x`, `y` are 0..1 of the picture (either picture).

```bash
curl -X POST '{{base}}/puzzles/{{puzzleId}}/start' -H 'Authorization: Bearer {{childToken}}'

curl -X POST '{{base}}/puzzle-sessions/{{sessionId}}/tap' -H 'Authorization: Bearer {{childToken}}' -H 'Content-Type: application/json' -d '{"x":0.24,"y":0.2}'

curl -X POST '{{base}}/puzzle-sessions/{{sessionId}}/hint' -H 'Authorization: Bearer {{childToken}}'

# only when every difference was found by taps; at least differences x 4 seconds after the start. No foundWords.
curl -X POST '{{base}}/puzzle-sessions/{{sessionId}}/complete' -H 'Authorization: Bearer {{childToken}}' -H 'Content-Type: application/json' -d '{"durationSeconds":45,"hintsUsed":0}'
```

A **hit** returns the area of that one difference (`x`, `y` = its centre in 0..1 of the picture, `r` = its radius as a
share of the picture's shorter side), so the app draws the ring exactly on it. A second tap on it: the same area with
`alreadyFound: true` (counted once). A **miss** never returns an area.

```json
{ "hit": true, "index": 0, "x": 0.2, "y": 0.2, "r": 0.05, "found": 1, "total": 5, "alreadyFound": false }
{ "hit": false, "found": 1, "total": 5, "wrongTapsLeft": 49 }
```

Hint: `{ "index": 3, "x": 0.3, "y": 0.7, "r": 0.08, "hintsUsed": 1, "found": 1, "total": 5 }` (the same difference until it
is found; it does not find it). Errors: 409 `TOO_MANY_WRONG_TAPS` after 50 misses (start again), 409
`ALL_DIFFERENCES_FOUND` (hint), 409 `PUZZLE_SESSION_EXPIRED` / `PUZZLE_ALREADY_COMPLETED`, 404 `PUZZLE_SESSION_NOT_FOUND`,
400 `PUZZLE_TYPE_MISMATCH` (a Word Search session), complete: 400 `PUZZLE_NOT_COMPLETE` / `PUZZLE_TOO_FAST`. Taps: 120 a
minute per session.

## App: Jigsaw (puzzles part 3)

Setup: `npm run migrate` (migration 039), then `npm run seed:puzzles-sample` (adds 5 [Sample] Jigsaws). Replace `CHILD_TOKEN`,
`ADMIN_TOKEN`, `PUZZLE_ID` and `SESSION_ID`.

```bash
curl -X GET 'http://localhost:3000/api/v1/puzzles' -H 'Authorization: Bearer CHILD_TOKEN'

curl -X POST 'http://localhost:3000/api/v1/puzzles/PUZZLE_ID/start' -H 'Authorization: Bearer CHILD_TOKEN'

# moves: at least pieces - 1. Wait at least 2 seconds per piece after the start (49 pieces: 98 s)
curl -X POST 'http://localhost:3000/api/v1/puzzle-sessions/SESSION_ID/complete' -H 'Authorization: Bearer CHILD_TOKEN' -H 'Content-Type: application/json' -d '{"durationSeconds":120,"hintsUsed":1,"moves":60}'
```

`content` of the start (the app cuts the pieces and checks the board; hints and pause are in the app):

```json
{ "image": { "url": "http://localhost:3000/media/puzzles/….png", "version": "…", "width": 1200, "height": 1200 },
  "width": 1200, "height": 1200, "rows": 3, "cols": 4, "pieces": 12, "rotation": false }
```

Errors of complete (the session stays open): 400 `PUZZLE_TOO_FAST` (`details.minSeconds`), 400 `TOO_FEW_MOVES`
(`details.minMoves`), 400 `VALIDATION_ERROR` (no `moves`). A started Jigsaw is valid for 60 minutes, pauses included
(`expiresAt`; `puzzleRules.jigsawSessionMinutes`, 10 to 1440; the other puzzles 30), then 409 `PUZZLE_SESSION_EXPIRED`. A Jigsaw may have no title (`en` and `gu` both null).

### Admin: Jigsaw

```bash
# titles are optional; the picture is uploaded afterwards
curl -X POST 'http://localhost:3000/api/v1/admin/puzzles' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"type":"jigsaw","titleEn":"Krishna and the Cows","titleGu":"કૃષ્ણ અને ગાયો","ageGroups":["Shishu","Bals/Balikas A","Bals/Balikas B"]}'

# PNG or JPEG, at most 5 MB and 4096 px a side (in Postman choose the file in Body > form-data > file)
curl -X PUT 'http://localhost:3000/api/v1/admin/puzzles/PUZZLE_ID/image' -H 'Authorization: Bearer ADMIN_TOKEN' -F 'file=@picture.png'

# drafts only
curl -X DELETE 'http://localhost:3000/api/v1/admin/puzzles/PUZZLE_ID/image' -H 'Authorization: Bearer ADMIN_TOKEN'

# Full Admin + Content Editor, read only: { "puzzleRules": { minSecondsPerPiece, jigsawPieces, jigsawRotation } }, as they are now
curl -X GET 'http://localhost:3000/api/v1/admin/puzzles/config' -H 'Authorization: Bearer ADMIN_TOKEN'

# Full Admin: only the fields and age groups sent change. Pieces: 4, 6, 9, 12, 16, 20, 25, 30, 36, 42, 49, 56, 64, 72, 81, 90 or 100
curl -X PUT 'http://localhost:3000/api/v1/admin/sparks/config' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"puzzleRules":{"minSecondsPerPiece":2,"jigsawSessionMinutes":60,"jigsawPieces":{"Shishu":9,"Vadil":25},"jigsawRotation":{"Bals/Balikas C":true}}}'
```

## Admin: puzzles

```bash
# filters: type, status, difficulty, ageGroup, search, page, pageSize
curl -X GET '{{base}}/admin/puzzles?type=word_search&status=published&page=1&pageSize=25' -H 'Authorization: Bearer {{adminToken}}'

curl -X POST '{{base}}/admin/puzzles' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"type":"word_search","titleEn":"Avatars","titleGu":"અવતારો","ageGroups":["Bals/Balikas A","Bals/Balikas B"],"content":{"wordsEn":[{"word":"Rama","hint":"Prince of Ayodhya"},{"word":"Krishna"},{"word":"Narasimha"},{"word":"Vamana"},{"word":"Matsya"}],"wordsGu":[{"word":"રામ","hint":"અયોધ્યાના રાજકુમાર"},{"word":"કૃષ્ણ"},{"word":"નૃસિંહ"},{"word":"વામન"},{"word":"મત્સ્ય"}]}}'

curl -X GET '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}'

# any of difficulty, titleEn, titleGu, ageGroups, sortOrder, content (content is replaced as a whole)
curl -X PATCH '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"titleEn":"Avatars of Vishnu","sortOrder":2}'

curl -X POST '{{base}}/admin/puzzles/{{puzzleId}}/publish' -H 'Authorization: Bearer {{adminToken}}'

curl -X POST '{{base}}/admin/puzzles/{{puzzleId}}/unpublish' -H 'Authorization: Bearer {{adminToken}}'

# Full Admin only; unpublish first
curl -X DELETE '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}'
```

### Word Search rules and errors

The same rules as the Admin Panel. Every error is `{ "error": { code, message, details } }`; `details` lists every problem as
`{ field, code, message }`, and each message can be shown as it is.

| When | Rule | Error (400) |
|---|---|---|
| Every save (POST, PATCH) | No space inside a word | `WORD_HAS_SPACE` |
| | No word twice in one language (upper / lower case, hyphens and apostrophes ignored) | `DUPLICATE_WORD` |
| | English words in Latin letters, Gujarati words in Gujarati letters | `WORD_WRONG_SCRIPT` |
| | 2 to 12 letters | `WORD_LENGTH_INVALID` |
| | Other fields (too long, more than 20 words, no title …) | `VALIDATION_ERROR` |
| Publish, and PATCH of a published puzzle | Both titles, at least 1 age group, at least 5 words in English **and** 5 in Gujarati | `PUZZLE_NOT_PUBLISHABLE` (details: `TITLE_MISSING`, `AGE_GROUP_MISSING`, `NOT_ENOUGH_WORDS`) |

A draft may be incomplete. With several word problems, `code` and `message` are those of the first. Publishing a puzzle
whose stored words break a word rule also gives `PUZZLE_NOT_PUBLISHABLE`, with the word's code in the details.

```bash
# 400 WORD_HAS_SPACE
curl -X POST '{{base}}/admin/puzzles' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"type":"word_search","titleEn":"Test","content":{"wordsEn":[{"word":"Ram Navami"}]}}'

# 400 DUPLICATE_WORD
curl -X POST '{{base}}/admin/puzzles' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"type":"word_search","titleEn":"Test","content":{"wordsEn":[{"word":"Holi"},{"word":"HOLI"}]}}'

# on a published puzzle: 400 PUZZLE_NOT_PUBLISHABLE
curl -X PATCH '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"content":{"wordsEn":[{"word":"Rama"}],"wordsGu":[{"word":"રામ"}]}}'
```

```json
{ "error": { "code": "DUPLICATE_WORD", "message": "English: \"HOLI\" is in the list twice",
  "details": [{ "field": "content.wordsEn.1.word", "code": "DUPLICATE_WORD", "message": "English: \"HOLI\" is in the list twice" }] } }
```

## Admin: Featured puzzle

```bash
# optional: ?from=YYYY-MM-DD&to=YYYY-MM-DD (default: today and later)
curl -X GET '{{base}}/admin/puzzles/featured' -H 'Authorization: Bearer {{adminToken}}'

curl -X PUT '{{base}}/admin/puzzles/featured/{{date}}' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"puzzleId":{{puzzleId}}}'

curl -X DELETE '{{base}}/admin/puzzles/featured/{{date}}' -H 'Authorization: Bearer {{adminToken}}'
```

## Admin: puzzle Sparks rules (Full Admin)

```bash
curl -X GET '{{base}}/admin/sparks/config' -H 'Authorization: Bearer {{adminToken}}'

curl -X PUT '{{base}}/admin/sparks/config' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"puzzleRules":{"minSecondsPerWord":3,"rewardsPerPuzzlePerDay":1,"featuredBonus":10}}'
```
