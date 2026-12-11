# Streak milestone bonuses: curl / Postman steps

Run `npm run migrate` first (**035** milestones, **036** milestones paid per profile), then `npm run dev`. In Postman:
*Import → Raw text* and paste a command. Replace `PROFILE_ID`, `TOKEN` (the player's `accessToken`) and `ADMIN_TOKEN`
(a Full Admin).

Rules:
- Extra Sparks on top of the daily Streak Bonus: day 30 → 25, day 100 → 50, day 365 → 150 (changeable).
- Paid at once when a counted day makes the streak **exactly** that day. Nothing to claim.
- Each milestone day is paid **once per profile ever**, also after a break and a rebuild.
- A milestone moved below a streak that already passed it is not paid retroactively.

## 1. Put a test profile on day 29 (terminal, refused in production)
```bash
npm run dev:set-streak -- PROFILE_ID 29
```
This sets streak 29, last active yesterday (New York). A third value sets another day: `today` or `YYYY-MM-DD`.
A profile that already got day 30 is not paid again: use a new profile, or 99 for day 100.

## 2. Streak
```bash
curl -X GET 'http://localhost:3000/api/v1/profiles/PROFILE_ID/streak' -H 'Authorization: Bearer TOKEN'
```
Expected, among the other fields: `"currentStreak": 29`, `"nextMilestone": { "day": 30, "sparks": 25, "daysLeft": 1 }`,
`"milestonesReached": []`, `"milestoneCelebrationPending": null`, and every active milestone sorted by day:
```json
{ "milestones": [
  { "day": 30, "sparks": 25, "reached": false, "awardedAt": null },
  { "day": 100, "sparks": 50, "reached": false, "awardedAt": null },
  { "day": 365, "sparks": 150, "reached": false, "awardedAt": null } ] }
```
- Check-in, claim and "seen" return `milestones` too.
- `reached` = paid to this profile; it stays true after the streak breaks. A day the streak passed before the milestone
  existed stays false.
- `sparks` of a reached milestone is what the profile was paid, even if an admin changed the amount later.
- Milestones an admin switched off or removed are not listed; paid ones stay in `milestonesReached`.

## 3. Check in: day 30
```bash
curl -X POST 'http://localhost:3000/api/v1/profiles/PROFILE_ID/streak/check-in' -H 'Authorization: Bearer TOKEN'
```
Expected: `"currentStreak": 30`, `"milestoneAwarded": { "day": 30, "sparks": 25 }`, `"nextMilestone": { "day": 100, "sparks": 50, "daysLeft": 70 }`.
`"milestoneCelebrationPending": { "day": 30, "sparks": 25, "awardedAt": "..." }` is there too, until the app confirms it (step 5).
Send it again: `"milestoneAwarded": null`, nothing is paid, but the celebration is still pending.

Ledger (a `streak_milestone` row of 25, reference `streak:milestone:30`):
```bash
curl -X GET 'http://localhost:3000/api/v1/profiles/PROFILE_ID/sparks/history' -H 'Authorization: Bearer TOKEN'
```

## 4. Claim the daily bonus
```bash
curl -X POST 'http://localhost:3000/api/v1/profiles/PROFILE_ID/streak/claim' -H 'Authorization: Bearer TOKEN' -H 'Content-Type: application/json' -d '{ "transactionId": "c2d9a3b4-0e8f-4a1b-8c7d-6e5f4a3b2c30" }'
```
Returns the same milestone fields. The streak stays 30. Use a new `transactionId` for every new claim.

## 5. Pending celebration and "seen"
Every paid milestone (check-in, claim or heartbeat) stays in `milestoneCelebrationPending` until the app confirms it, so
a lost response never loses the celebration. The app shows the pending milestone once, then calls:
```bash
curl -X POST 'http://localhost:3000/api/v1/profiles/PROFILE_ID/streak/milestones/30/seen' -H 'Authorization: Bearer TOKEN'
```
Expected: `"milestoneCelebrationPending": null` (or the next pending milestone). Safe to repeat. A day the profile never
reached → 404 `MILESTONE_NOT_REACHED`. `milestoneAwarded` and `milestoneCelebrationPending` can name the same day in one
response: celebrate it once.

To test a heartbeat: with another new profile on day 29 (step 1), send a heartbeat instead of the check-in:
```bash
curl -X POST 'http://localhost:3000/api/v1/profiles/activity' -H 'Authorization: Bearer TOKEN' -H 'Content-Type: application/json' -d '{ "seconds": 60 }'
```
The Sparks are paid. The heartbeat's response says nothing about it; the streak (step 2) and the check-in (step 3) show it
as pending until "seen".

## 6. Admin (Full Admin; a Content Editor gets 403)
```bash
curl -X GET 'http://localhost:3000/api/v1/admin/home/streak-milestones' -H 'Authorization: Bearer ADMIN_TOKEN'
```
```bash
curl -X PUT 'http://localhost:3000/api/v1/admin/home/streak-milestones' -H 'Authorization: Bearer ADMIN_TOKEN' -H 'Content-Type: application/json' -d '{ "milestones": [ { "day": 30, "sparks": 25, "active": true }, { "day": 100, "sparks": 50, "active": true }, { "day": 365, "sparks": 150, "active": true } ] }'
```
- Replaces the whole list. Days 2–3650, each once; 0–10000 Sparks; `active` defaults to true; `[]` = no milestones.
- Audit: `streak.milestones_changed { from, to }`.
