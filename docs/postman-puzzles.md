# Puzzles, part 1: Word Search (Milestone 3, contract 6.6)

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

## Admin: puzzles

```bash
# filters: type, status, ageGroup, search, page, pageSize
curl -X GET '{{base}}/admin/puzzles?type=word_search&status=published&page=1&pageSize=25' -H 'Authorization: Bearer {{adminToken}}'

curl -X POST '{{base}}/admin/puzzles' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"type":"word_search","titleEn":"Avatars","titleGu":"અવતારો","ageGroups":["Bals/Balikas A","Bals/Balikas B"],"content":{"wordsEn":[{"word":"Rama","hint":"Prince of Ayodhya"},{"word":"Krishna"},{"word":"Narasimha"},{"word":"Vamana"},{"word":"Matsya"}],"wordsGu":[{"word":"રામ","hint":"અયોધ્યાના રાજકુમાર"},{"word":"કૃષ્ણ"},{"word":"નૃસિંહ"},{"word":"વામન"},{"word":"મત્સ્ય"}]}}'

curl -X GET '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}'

# any of titleEn, titleGu, ageGroups, sortOrder, content (content is replaced as a whole)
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
