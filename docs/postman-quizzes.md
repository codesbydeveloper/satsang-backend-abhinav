# Quizzes, My Missed Questions and quiz rewards (Milestone 3, contract 6.5)

Setup: `npm run migrate` (migration 041).

Replace `CHILD_TOKEN` (access token of a session playing as the child), `ADMIN_TOKEN` (Full Admin), `SESSION_ID` and the ids.
Paste a command in Postman with Import → Raw text. The parent area (no playing profile) gets 403 `PROFILE_NOT_ACTIVE`.

## Play a quiz

```bash
curl -X GET 'http://localhost:3000/api/v1/quizzes?mode=satsang' -H 'Authorization: Bearer CHILD_TOKEN'

curl -X POST 'http://localhost:3000/api/v1/quizzes/1/start' -H 'Authorization: Bearer CHILD_TOKEN'

# SESSION_ID, questionId and optionIds come from the start response
curl -X POST 'http://localhost:3000/api/v1/quiz-sessions/SESSION_ID/submit' -H 'Authorization: Bearer CHILD_TOKEN' -H 'Content-Type: application/json' -d '{"answers":[{"questionId":1,"optionIds":[1]},{"questionId":4,"optionIds":[14,12,13,11]}]}'
```

- **Length:** 20 random questions (`quizRules.questionsPerQuiz`, 5 to 50), valid for 30 minutes.
- **Fewer than 20 usable questions** for the age group: the quiz has all of them, each once, and every next quiz uses them
  again. Fewer than 5: the group is not listed and the start answers 404 `QUIZ_NOT_FOUND`.
- A question left out counts as wrong.

## Sparks: `reason` in the submit response

| `reason` | `sparksEarned` | When |
|---|---|---|
| `FULL` | the full reward | The first time this profile earns in this quiz group (score at least `minScorePercent`) |
| `REPEAT_REDUCED` | `quizRepeatRewardPercent` of it, rounded up | It earned in this group before, on an earlier day (or today, when `rewardsPerGroupPerDay` is more than 1) |
| `ALREADY_EARNED_TODAY` | 0 | `rewardsPerGroupPerDay` reached for this group today (New York day) |
| `LOW_SCORE` | 0 | Below `minScorePercent`. It does not use up the full reward |
| `NO_REWARD_SET` | 0 | The quiz reward of the age group, or the repeat %, is 0 |
| `null` | 0 | A practice session |

Before migration 041 a rewarded quiz had `reason: null`; now it is `FULL` or `REPEAT_REDUCED`. Rewards earned before the
migration count: those groups give the repeat reward.

## My Missed Questions

```bash
curl -X GET 'http://localhost:3000/api/v1/me/missed-questions?page=1&pageSize=25' -H 'Authorization: Bearer CHILD_TOKEN'
```

```json
{ "profileId": 7, "page": 1, "pageSize": 25, "total": 1, "items": [ {
  "questionId": 4, "type": "multiple_choice", "difficulty": "easy", "text": { "en": "…", "gu": "…" }, "image": null,
  "options": [ { "id": 11, "text": { "en": "…", "gu": "…" } }, { "id": 12, "text": { "en": "…", "gu": "…" } } ],
  "correctOptionIds": [12], "correctAnswer": [ { "en": "…", "gu": "…" } ], "explanation": { "en": "…", "gu": "…" },
  "quizGroup": { "id": 1, "mode": "satsang", "name": { "en": "Sabha 1-10", "gu": null }, "type": "sabha_range" },
  "missedAt": "2026-12-17T10:15:00Z" } ] }
```

- Last missed first. A question missed again keeps one entry with the new date.
- A question leaves the list when it is answered right in a later **quiz** (not in practice).
- Only questions a quiz can still ask are shown: published, for the profile's age group, in the active group they were missed in.
- The list starts empty: quizzes submitted before migration 041 did not keep the answers.

## Practice from the missed questions

```bash
curl -X POST 'http://localhost:3000/api/v1/me/missed-questions/practice/start' -H 'Authorization: Bearer CHILD_TOKEN'

curl -X POST 'http://localhost:3000/api/v1/quiz-sessions/SESSION_ID/submit' -H 'Authorization: Bearer CHILD_TOKEN' -H 'Content-Type: application/json' -d '{"answers":[{"questionId":4,"optionIds":[12]}]}'
```

The start looks like a quiz start with `practice: true` and `quizGroup: null`: up to `questionsPerQuiz` random missed questions;
404 `NO_MISSED_QUESTIONS` when the list is empty. It is submitted like a quiz (score, right answers, explanations) and changes
nothing else: no Sparks, quiz reward, referral, question stats or missed list.

## Admin: quiz rules (Full Admin only; audited `sparks.config_changed`)

```bash
curl -X GET 'http://localhost:3000/api/v1/admin/sparks/config' -H 'Authorization: Bearer ADMIN_TOKEN'

curl -X PUT 'http://localhost:3000/api/v1/admin/sparks/config' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"quizRules":{"quizRepeatRewardPercent":40}}'

curl -X PUT 'http://localhost:3000/api/v1/admin/sparks/config' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{"quizRules":{"questionsPerQuiz":20,"minScorePercent":50,"rewardsPerGroupPerDay":1,"quizRepeatRewardPercent":50}}'
```

| Rule | Default | Range |
|---|---|---|
| `questionsPerQuiz` | 20 | 5–50 |
| `minScorePercent` | 50 | 0–100 |
| `rewardsPerGroupPerDay` | 1 | 1–100 |
| `quizRepeatRewardPercent` | 50 | 0–100 |
