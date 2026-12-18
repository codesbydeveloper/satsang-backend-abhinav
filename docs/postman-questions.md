# Question Bank backend (Milestone 3, chunk 3.1A, contract 6.5): curl / Postman steps

This bank of questions is shared by Quizzes, Bhakti Blast, Cricket Quest, Daily Challenges and Puzzles.

To try these requests:
- Use the base URL `http://localhost:3000/api/v1` (start the server with `npm run dev`).
- In Postman, choose *Import → Raw text* and paste any command below. For uploads, Postman shows a *form-data* body with a **File** field named `file`.
- Run `npm run migrate` first. Migration **027** adds the tables and the client's starting quiz groups:
  - Satsang: Sabha 1-10 … 41-50.
  - Sanatan: Bhagavad Gita, Ramayana, Mahabharata, Festivals, Avatars, Vedas & Upanishads, General Sanatan.
- Optionally, run `npm run seed:questions-sample`. It adds 10 sample questions per mode, published and marked `[Sample]` / `[નમૂનો]`. Remove them with `npm run seed:questions-sample -- --remove`.

## Rules

**Types.** Every save checks the type rules, drafts included (400 `QUESTION_INVALID` with `details: [{ field, message }]`):

| Type | Options | Correct answer |
|---|---|---|
| `multiple_choice` | 2–6 | exactly 1 option has `isCorrect` |
| `multi_select` | 2–6 | at least 1 option has `isCorrect` |
| `true_false` | exactly 2 | 1 option has `isCorrect` |
| `arrange_order` | 2–8 items | every item has a unique `correctPosition` 1..n |

For `arrange_order`, you can leave out every `correctPosition`; the items are then taken as written in the correct order. Every option needs text, and the question needs English or Gujarati text.

**Publishing.** A question can be published only when it has (400 `QUESTION_NOT_PUBLISHABLE` otherwise):
- English and Gujarati for the question and every option;
- at least one age group;
- its picture uploaded, if a picture file name is set.

`publishProblems` on every admin question lists what is still missing. A published question must stay publishable when you edit it.

**Status.** A question is `draft`, `published` or `archived`. Only published questions reach the app, and only when their quiz group is active.

**Age groups.** A question can be tagged with several age groups (the age group keys, for example `"Bals/Balikas A"`, `"Vadil"`).

**Use in.** `quizzes`, `games` or `both`. The app asks for `useIn=quizzes` or `useIn=games`, and questions marked `both` count for either.

**Roles.**
- Full Admin and Content Editor can do everything except delete.
- Deleting is **Full Admin only**:
  - Only a draft is really deleted. A published or archived question is archived instead.
  - A quiz group can be deleted only when no question uses it (409 `QUIZ_GROUP_IN_USE`); otherwise deactivate it.
- Every change is in the audit log: `question.*` and `quiz_group.*`.

**Server is the authority.**
- `GET /questions/sample` never sends `isCorrect`, `correctPosition`, the explanation or the correct order. Arrange items come shuffled.
- It allows **60 requests a minute per IP** (then 429 `RATE_LIMITED`).
- Quizzes are graded only by `POST /quiz-sessions/:id/submit` (logged in), which awards the Sparks and counts each question's stats once per submit (unanswered = wrong).

`<adminToken>` below is the admin token; log in first, as in `postman-admin-19nov.md`.

## Admin: quiz groups

```bash
curl http://localhost:3000/api/v1/admin/quiz-groups?mode=satsang -H "Authorization: Bearer <adminToken>"

curl -X POST http://localhost:3000/api/v1/admin/quiz-groups -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" \
  -d '{"mode":"satsang","nameEn":"Sabha 51-60","nameGu":"સભા ૫૧-૬૦"}'

curl -X PATCH http://localhost:3000/api/v1/admin/quiz-groups/6 -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" -d '{"active":false}'

# every group id of the mode, in the new order
curl -X PUT http://localhost:3000/api/v1/admin/quiz-groups/order -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" \
  -d '{"mode":"satsang","ids":[5,4,3,2,1,13]}'

curl -X DELETE http://localhost:3000/api/v1/admin/quiz-groups/13 -H "Authorization: Bearer <adminToken>"
```

## Admin: questions

```bash
# create (always a draft)
curl -X POST http://localhost:3000/api/v1/admin/questions -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" -d '{
  "mode":"satsang","quizGroupId":1,"type":"multiple_choice","difficulty":"easy","useIn":"both",
  "textEn":"Who founded the Swaminarayan Sampraday?","textGu":"સ્વામિનારાયણ સંપ્રદાયની સ્થાપના કોણે કરી?",
  "explanationEn":"Bhagwan Swaminarayan founded the Sampraday.","explanationGu":"ભગવાન સ્વામિનારાયણે સંપ્રદાયની સ્થાપના કરી.",
  "ageGroups":["Bals/Balikas A","Bals/Balikas B","Bals/Balikas C"],
  "options":[{"textEn":"Bhagwan Swaminarayan","textGu":"ભગવાન સ્વામિનારાયણ","isCorrect":true},
             {"textEn":"Gunatitanand Swami","textGu":"ગુણાતીતાનંદ સ્વામી"},
             {"textEn":"Gopalanand Swami","textGu":"ગોપાળાનંદ સ્વામી"}]}'

# one question in BOTH modes (no copy): modes + quiz groups of each mode (here Sabha 1-10 = 1, Festivals = 9; see GET /admin/quiz-groups).
# Each group must belong to one of the modes (else 400 QUIZ_GROUP_MODE_MISMATCH). It appears in Satsang AND Sanatan quizzes.
# The older "mode" / "quizGroupId" fields still work (one value each).
curl -X POST http://localhost:3000/api/v1/admin/questions -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" -d '{
  "modes":["satsang","sanatan"],"quizGroupIds":[1,9],"type":"true_false","difficulty":"easy","useIn":"both",
  "textEn":"Diwali is the festival of lights.","textGu":"દિવાળી પ્રકાશનો તહેવાર છે.","ageGroups":["Vadil"],
  "options":[{"textEn":"True","textGu":"સાચું","isCorrect":true},{"textEn":"False","textGu":"ખોટું"}]}'

# arrange in order: items written in the correct order (or give each a correctPosition)
curl -X POST http://localhost:3000/api/v1/admin/questions -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" -d '{
  "mode":"sanatan","type":"arrange_order","difficulty":"medium","textEn":"Arrange the four Yugas.","textGu":"ચાર યુગને ગોઠવો.","ageGroups":["Vadil"],
  "options":[{"textEn":"Satya Yuga","textGu":"સત્યયુગ"},{"textEn":"Treta Yuga","textGu":"ત્રેતાયુગ"},{"textEn":"Dvapara Yuga","textGu":"દ્વાપરયુગ"},{"textEn":"Kali Yuga","textGu":"કળિયુગ"}]}'

# list: filters mode, ageGroup, quizGroupId (or none), difficulty / type / status / useIn (comma lists), sample, search; page, pageSize; sort newest | oldest | updated
curl "http://localhost:3000/api/v1/admin/questions?mode=satsang&ageGroup=Vadil&status=draft,published&search=Gita&page=1&pageSize=25" -H "Authorization: Bearer <adminToken>"

curl http://localhost:3000/api/v1/admin/questions/1 -H "Authorization: Bearer <adminToken>"
curl -X PATCH http://localhost:3000/api/v1/admin/questions/1 -H "Authorization: Bearer <adminToken>" -H "Content-Type: application/json" -d '{"difficulty":"hard","ageGroups":["Vadil","Shishu"]}'
curl -X POST http://localhost:3000/api/v1/admin/questions/1/duplicate -H "Authorization: Bearer <adminToken>"
curl -X POST http://localhost:3000/api/v1/admin/questions/1/publish   -H "Authorization: Bearer <adminToken>"
curl -X POST http://localhost:3000/api/v1/admin/questions/1/unpublish -H "Authorization: Bearer <adminToken>"
curl -X POST http://localhost:3000/api/v1/admin/questions/1/archive   -H "Authorization: Bearer <adminToken>"
curl -X DELETE http://localhost:3000/api/v1/admin/questions/1         -H "Authorization: Bearer <adminToken>"   # Full Admin

# picture (PNG / JPEG, ≤ 5 MB, ≤ 4096 px a side); the file name becomes imageFileName
curl -X PUT http://localhost:3000/api/v1/admin/questions/1/image -H "Authorization: Bearer <adminToken>" -F "file=@gita_01.png;type=image/png"
curl -X DELETE http://localhost:3000/api/v1/admin/questions/1/image -H "Authorization: Bearer <adminToken>"

# published counts per mode / age group / quiz group (warning: true below 20); useIn=quizzes|games optional
curl http://localhost:3000/api/v1/admin/questions/counts?useIn=quizzes -H "Authorization: Bearer <adminToken>"
```

## Admin: text limits (16 Dec 2026)

A question text has at most **120** characters and an option at most **75**, in English and in Gujarati. Characters are Unicode
code points after NFC. Explanations keep their limit (2000). The limits are in `src/config.js` (`questionLimits`).

```bash
# for live counters (Full Admin + Content Editor); count with [...text.normalize('NFC').trim()].length
curl http://localhost:3000/api/v1/admin/questions/config -H "Authorization: Bearer <adminToken>"
# { "limits": { "questionMax": 120, "optionMax": 75, "explanationMax": 2000 },
#   "quizRules": { "questionsPerQuiz": 20, "quizRepeatRewardPercent": 50 } }
```

`quizRules` (18 Dec 2026) lets a Content Editor see the quiz length and the repeat reward % (for example, to know how many
questions a group needs). They are the same saved values as `GET /admin/sparks/config` (defaults 20 and 50) and are read only
here: only a Full Admin changes them, with `PUT /admin/sparks/config`. A Content Editor gets 403 there.

```bash
# Full Admin: change them; GET /admin/questions/config shows the new values at once
curl -X PUT 'http://localhost:3000/api/v1/admin/sparks/config' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"quizRules":{"questionsPerQuiz":25,"quizRepeatRewardPercent":40}}'
```

Create, edit, publish and duplicate answer 400 `QUESTION_INVALID` with one entry per text that is too long:

```json
{ "error": { "code": "QUESTION_INVALID", "message": "Gujarati option 3 is 82 characters (max 75)",
  "details": [{ "field": "options.2.textGu", "message": "Gujarati option 3 is 82 characters (max 75)" }] } }
```

Questions saved before the limits are not changed and stay playable. The next edit or publish needs shorter texts, even when
the edit changes another field. They can still be unpublished, archived or given a picture. `npm run check:question-lengths` lists them.

## Admin: template, import, export

The import reads **two layouts**. It tells them apart by the header **names**: case, spaces and dots do not matter, and column letters are never used.

- **New layout (client template, Dec 2026):** `docs/question-template/Satsang-Spark-Question-Template.xlsx`, also downloaded by the Admin Panel. The exact headers and the accepted values are in **`docs/question-template/README.md`**.
- **Old layout:** `Satsang-Spark-Question-Template-old-layout.xlsx`, with one `Y` column per age group, one mode and one group. It still imports exactly as before, and an unknown group name there still creates a new group.

Either layout can be an .xlsx file or a CSV file (Google Sheets *File → Download → .csv*). In an .xlsx, the importer uses the tab named *Questions*, or else the first tab whose header matches.

How rows are handled:
- Only rows whose STATUS is **"Reviewed - Ready to Import"** are imported. Any case works, and "-" or "–" both work. EXAMPLE rows and other statuses are skipped and listed.
- **New layout:** MODE, QUIZ GROUP / TOPIC and AGE GROUPS take several values separated by commas, so one question can be in **both modes**. Each quiz group must already exist and belong to one of the chosen modes.
- **New layout:** each row is checked for:
  - a missing English or Gujarati question;
  - an option filled in only one language (the English and Gujarati options must match in pairs);
  - a gap in the options;
  - an answer that points to a blank option, or is written in the wrong format;
  - an unknown dropdown value or group name.
- **True / False** (new layout): the options may stay blank, and True / સાચું and False / ખોટું are added. The answer is 1 or 2.
- **Arrange in Order:** write the items in the correct order and put IN ORDER as the answer. The app always gets them shuffled (never in the correct order), and the option ids do not reveal the order either.
- A question already in the bank is skipped. That means the same English or Gujarati text in a mode the two share, so the same sheet can be uploaded again. The same question twice in one sheet is an error.
- Rows with errors are never imported. Everything imported arrives as a **draft**.
- The preview is kept for 1 hour, and only the admin who uploaded it can confirm it.

```bash
curl -o template.xlsx http://localhost:3000/api/v1/admin/questions/template -H "Authorization: Bearer <adminToken>"
curl -o template.csv "http://localhost:3000/api/v1/admin/questions/template?format=csv" -H "Authorization: Bearer <adminToken>"

# 1) preview: row-by-row errors / warnings, nothing saved yet → importId
curl -X POST http://localhost:3000/api/v1/admin/questions/import/preview -H "Authorization: Bearer <adminToken>" -F "file=@Satsang-Spark-Question-Template.xlsx"
# 2) confirm: the ready rows become drafts
curl -X POST http://localhost:3000/api/v1/admin/questions/import/<importId>/confirm -H "Authorization: Bearer <adminToken>"

# export: the same filters as the list, the NEW layout, UTF-8 BOM (opens in Excel with Gujarati intact)
curl -o questions.csv "http://localhost:3000/api/v1/admin/questions/export.csv?mode=satsang" -H "Authorization: Bearer <adminToken>"
```

What the export contains:
- Columns A … AA of the new template, then **ENG. EXPLANATION** and **GUJ. EXPLANATION**. These two are not in the client template, so explanations are not lost, and the import reads them back.
- STATUS is "Reviewed - Ready to Import" (or "Archived"), so the file can be imported again. A draft missing a language comes back as a row error.
- The items of an arrange question are written in the correct order.
- CHECK says `OK` or names what still stops publishing.

## App (no login needed; Explore mode too)

```bash
curl "http://localhost:3000/api/v1/quiz-groups?mode=sanatan"

# random published questions WITHOUT answers: mode (required), ageGroup, quizGroup, difficulty, useIn=quizzes|games, count ≤ 50 (default 20)
curl "http://localhost:3000/api/v1/questions/sample?mode=satsang&ageGroup=Bals/Balikas%20B&quizGroup=1&count=20"
```

## App: quizzes (logged in, as the playing profile)

Rewards, My Missed Questions and practice: `docs/postman-quizzes.md`.

```bash
curl http://localhost:3000/api/v1/quizzes -H "Authorization: Bearer <childToken>"
curl -X POST http://localhost:3000/api/v1/quizzes/1/start -H "Authorization: Bearer <childToken>"

# optionIds = the chosen option (MC, true/false), every chosen option (multi-select), or all items in the player's order (arrange)
curl -X POST http://localhost:3000/api/v1/quiz-sessions/<sessionId>/submit -H "Authorization: Bearer <childToken>" -H "Content-Type: application/json" \
  -d '{"answers":[{"questionId":1,"optionIds":[1]},{"questionId":4,"optionIds":[14,12,13,11]}]}'
```
