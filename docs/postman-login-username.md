# Login with email OR username: curl / Postman steps

Base URL `http://localhost:3000/api/v1` (start the server with `npm run dev`; with `MAIL_TRANSPORT=console` the
6-digit code is printed in the server console). In Postman: *Import → Raw text* and paste any command below.
Run `npm run migrate` first (migration 033).

Throttle note: 10 failed logins for one identifier within 15 minutes block that identifier for 15 minutes. If you get
`429` while testing, either log in successfully with the account's other identifier (email ↔ username) or run
`DELETE FROM login_failures;` in the development database.

## 0. Set up: an independent account (username `Meera_P`) and a parent with a child (`little_ram`)
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register -H "Content-Type: application/json" -d '{"accountType": "adult", "firstName": "Meera", "lastName": "Patel", "gender": "female", "email": "meera@example.org", "password": "Secret123", "acceptPrivacyPolicy": true, "profile": {"username": "Meera_P", "avatarId": 3, "dob": "1998-05-05", "mode": "satsang"}}'
```
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/verify-email -H "Content-Type: application/json" -d '{"email": "meera@example.org", "code": "123456"}'
```
(Use the code from the server console.) Then the parent:
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/register -H "Content-Type: application/json" -d '{"accountType": "parent", "confirmAdult": true, "firstName": "Kiran", "lastName": "Shah", "gender": "male", "email": "kiran@example.org", "password": "Secret123", "acceptPrivacyPolicy": true}'
```
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/verify-email -H "Content-Type: application/json" -d '{"email": "kiran@example.org", "code": "123456"}'
```
With the parent's `accessToken`, add a child (the first child needs no PIN):
```bash
curl -s -X POST http://localhost:3000/api/v1/profiles -H "Content-Type: application/json" -H "Authorization: Bearer PARENT_ACCESS_TOKEN" -d '{"username": "little_ram", "avatarId": 2, "dob": "2018-03-10", "parentalConsent": true}'
```

## 1. Log in by email
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "meera@example.org", "password": "Secret123"}'
```
Expected: `200` with `accessToken`, `refreshToken`, `profiles` (one) and `activeProfileId` = that profile.

## 2. Log in by username (any case)
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "meera_p", "password": "Secret123"}'
```
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "MEERA_P", "password": "Secret123"}'
```
Expected: `200` both times, the same account.

## 3. Older app builds: the "email" field still works
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"email": "meera@example.org", "password": "Secret123"}'
```
Expected: `200`. (`email` is now an alias of `identifier`, so a username in it works too.)

## 4. A child's username does not log in
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "little_ram", "password": "Secret123"}'
```
Expected: `401 { "error": { "code": "INVALID_CREDENTIALS", "message": "Username/email or password is incorrect" } }`,
even with the parent's password. The parent logs in with the email (starts in parent mode, `activeProfileId: null`):
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "kiran@example.org", "password": "Secret123"}'
```

## 5. Every failure looks the same
Each of these returns exactly the same `401 INVALID_CREDENTIALS` body as step 4:
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "meera_p", "password": "Wrong1234"}'
```
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "nobody@example.org", "password": "Secret123"}'
```
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "nobody_here", "password": "Secret123"}'
```
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "not a name!", "password": "Secret123"}'
```
Only a missing or empty field is `400 VALIDATION_ERROR`:
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"password": "Secret123"}'
```

## 6. Throttle
Send this 10 times (wrong password):
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "meera_p", "password": "Wrong1234"}'
```
The 11th try, even with the right password:
```bash
curl -s -i -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "meera_p", "password": "Secret123"}'
```
Expected: `429 { "error": { "code": "RATE_LIMITED", "message": "Too many attempts. Please wait and try again." } }` with a
`Retry-After` header (about 900 seconds). An unknown username behaves the same. The email has its own counter, so this
still works, and its success also clears the username's block:
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login -H "Content-Type: application/json" -d '{"identifier": "meera@example.org", "password": "Secret123"}'
```

## 7. Forgot password stays email-only
```bash
curl -s -X POST http://localhost:3000/api/v1/auth/forgot-password -H "Content-Type: application/json" -d '{"email": "meera@example.org"}'
```
Expected: `200 { "ok": true }`. A username here (`{"email": "meera_p"}`) is `400 VALIDATION_ERROR`.
