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

curl -X POST '{{base}}/admin/puzzles' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"type":"word_search","titleEn":"Avatars","titleGu":"અવતારો","ageGroups":["Bals/Balikas A","Bals/Balikas B"],"content":{"wordsEn":[{"word":"Rama","hint":"Prince of Ayodhya"},{"word":"Krishna"},{"word":"Narasimha"}],"wordsGu":[{"word":"રામ","hint":"અયોધ્યાના રાજકુમાર"},{"word":"કૃષ્ણ"},{"word":"નૃસિંહ"}]}}'

curl -X GET '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}'

# any of titleEn, titleGu, ageGroups, sortOrder, content (content is replaced as a whole)
curl -X PATCH '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}' -H 'Content-Type: application/json' -d '{"titleEn":"Avatars of Vishnu","sortOrder":2}'

curl -X POST '{{base}}/admin/puzzles/{{puzzleId}}/publish' -H 'Authorization: Bearer {{adminToken}}'

curl -X POST '{{base}}/admin/puzzles/{{puzzleId}}/unpublish' -H 'Authorization: Bearer {{adminToken}}'

# Full Admin only; unpublish first
curl -X DELETE '{{base}}/admin/puzzles/{{puzzleId}}' -H 'Authorization: Bearer {{adminToken}}'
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
