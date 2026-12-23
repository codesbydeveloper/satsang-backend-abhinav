// OpenAPI 3 description of the Milestone 1 API. Served at /api-docs (Swagger UI) and /api-docs.json
// (importable into Postman). Keep this file in step with the routes when endpoints change.
const { AGE_GROUP_KEYS } = require('./utils/ageGroup');
const { JIGSAW_PIECES, DIFFICULTIES } = require('./utils/puzzles');
const { questionLimits: { QUESTION_MAX, OPTION_MAX } } = require('./config');
const json = (schema) => ({ 'application/json': { schema } });
const body = (schema, required = true) => ({ required, content: json(schema) });
const ok = (description, schema) => ({ description, ...(schema ? { content: json(schema) } : {}) });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const obj = (properties, required) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const str = (extra = {}) => ({ type: 'string', ...extra });
const int = (extra = {}) => ({ type: 'integer', ...extra });
const bool = () => ({ type: 'boolean' });
const idParam = { name: 'id', in: 'path', required: true, schema: int() };
const errors = (...codes) => Object.fromEntries(codes.map((c) => [String(c), { description: { 400: 'Validation or business-rule error', 401: 'Not logged in / wrong credentials', 403: 'Not allowed', 404: 'Not found', 409: 'Conflict', 429: 'Too many attempts' }[c], content: json(ref('Error')) }]));
const user = [{ userBearer: [] }];
const admin = [{ adminBearer: [] }];

const op = (tag, summary, o = {}) => ({ tags: [tag], summary, ...o });
const { TYPES: SPARKS_TYPES, REWARD_ACTIVITIES } = require('./services/sparks');
const pageParams = [{ name: 'page', in: 'query', schema: int({ minimum: 1, default: 1 }) }, { name: 'pageSize', in: 'query', schema: int({ minimum: 1, maximum: 100, default: 25 }) }];
const sparksStatusParam = { name: 'status', in: 'query', schema: str({ enum: ['verified', 'pending', 'reversed'] }) };

module.exports = {
  openapi: '3.0.3',
  info: {
    title: 'Satsang Spark API',
    version: '1.0.0 (Milestone 1)',
    description: [
      'Backend for the Satsang Spark mobile app and Admin Panel.',
      '',
      '**Milestone 1 covers:** registration/login with email verification, password reset, adult and parent accounts, playable (child) profiles, 16 fixed avatars, DOB-based age groups, Parent PIN, account/profile deletion, and the Admin Panel foundation (Full Admin / Content Editor roles, email login code (2FA), audit log).',
      '',
      '**Conventions:** all paths are under `/api/v1`. Errors look like `{ "error": { "code", "message", "details?" } }`. Dates of birth are `YYYY-MM-DD` and are never returned for other users. Timestamps are stored in UTC and returned as ISO 8601 UTC strings ending in `Z` (e.g. `2026-11-19T12:02:37.000Z`); clients show them in the viewer’s local time. Server time is authoritative; game days use America/New_York.',
      '',
      '**Users:** log in, then send `Authorization: Bearer <accessToken>`. Renew with `/auth/refresh`. **Admins:** two steps — `/admin/auth/login` (email + password; a 6-digit code is emailed and a `challengeToken` returned) → `/admin/auth/verify-otp` (`challengeToken` + code) → send the returned token as `Authorization: Bearer`. `/admin/auth/resend-otp` sends a new code. **Trusted devices:** `verify-otp` with `trustDevice: true` returns a `deviceToken` (once); send it as `deviceToken` on later `/admin/auth/login` calls from that browser and the login completes with the password only (`step: "done"`). **Remember me:** `rememberMe: true` on login returns a 30-day rolling `refreshToken`; renew the admin token with `/admin/auth/refresh`.',
    ].join('\n'),
  },
  servers: [{ url: '/api/v1' }],
  tags: [
    { name: 'Meta' }, { name: 'Auth' }, { name: 'Account' }, { name: 'Profiles' }, { name: 'Sparks' }, { name: 'Admin Sparks' }, { name: 'Home' }, { name: 'Admin Home' }, { name: 'Admin Music' }, { name: 'Dress Up' }, { name: 'Thakorji Shangar' }, { name: 'Admin Dress Up' }, { name: 'Admin Thakorji Shangar' }, { name: 'Questions' }, { name: 'Quizzes' }, { name: 'Puzzles' }, { name: 'Learn' }, { name: 'Admin Questions' }, { name: 'Admin Puzzles' }, { name: 'Admin Learn' }, { name: 'Parent PIN' },
    { name: 'Admin Auth' }, { name: 'Admin Management' }, { name: 'Admin Users' }, { name: 'Admin Moderation' }, { name: 'Admin Audit' }, { name: 'Admin Dashboard' }, { name: 'Admin Deletion Requests' }, { name: 'Referrals' }, { name: 'Admin Referrals' }, { name: 'Export' },
  ],
  components: {
    securitySchemes: {
      userBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'App access token from login / verify-email / refresh.' },
      adminBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Admin token from /admin/auth/verify-otp. The challengeToken from /admin/auth/login is not an admin token: it only goes in the body of verify-otp / resend-otp.' },
    },
    schemas: {
      Error: obj({ error: obj({ code: str(), message: str(), details: { description: 'VALIDATION_ERROR: [{ field, message }]. PIN_INCORRECT: { attemptsLeft }. PIN_LOCKED: { retryAfterSeconds }.', oneOf: [{ type: 'array', items: obj({ field: str(), message: str() }) }, obj({ attemptsLeft: int(), retryAfterSeconds: int() })] } }) }),
      Profile: obj({
        id: int(), username: str(), avatarId: int({ minimum: 1, maximum: 16 }), ageGroup: str({ example: 'Bals/Balikas B' }),
        isChild: bool(), language: str({ enum: ['en', 'gu'], description: 'App language (menus, buttons, settings)' }),
        contentLanguage: str({ enum: ['en', 'gu'], description: 'Content language (questions, games, PDFs, learning content); defaults to the app language' }), mode: str({ enum: ['sanatan', 'satsang'], nullable: true }),
        dob: str({ format: 'date', description: 'Only returned to the profile’s own account.' }),
        country: { ...ref('CountryCode'), nullable: true, description: 'Private: only returned to the profile’s own account (never on leaderboards or public views). Null for profiles created before Profile setup asked for it.' },
        studentStatus: { ...ref('StudentStatus'), description: 'Only returned to the profile’s own account. Set with PUT /profiles/{id}/student-status.' },
        studentSparksReserved: int({ minimum: 0, description: 'Only returned to the profile’s own account. Sparks this profile received for its student status (verified / interest confirmed); since Milestone 2 they are credited to its Sparks ledger (name kept). Also per child in GET /parent/report.' }),
        sparksBalance: int({ minimum: 0, description: 'Only returned to the profile’s own account. Current spendable Sparks of THIS profile (never pooled across a parent account). Details: GET /profiles/{id}/sparks.' }),
        createdAt: str(),
      }),
      SparksBalance: obj({
        balance: int({ minimum: 0, description: 'Spendable now (verified Sparks). Never below zero.' }),
        lifetimeEarned: int({ minimum: 0, description: 'All verified Sparks earned (leaderboards). Spending never lowers it; a reversed credit or a negative admin correction does.' }),
        lifetimeSpent: int({ minimum: 0, description: 'All verified spending (purchases), minus refunds.' }),
        pending: int({ minimum: 0, description: 'Offline / waiting Sparks not yet verified (e.g. a referral reward until the friend completes a first quiz). Not spendable.' }),
      }),
      SparksTransaction: obj({
        id: int(), transactionId: str({ description: 'Unique (client UUID or server id such as signup_bonus-account-12), lower case' }),
        amount: int({ description: '+ earned / − spent or deducted' }), type: str({ enum: SPARKS_TYPES }),
        status: str({ enum: ['verified', 'pending', 'reversed'] }), reference: str({ nullable: true, description: 'e.g. item:crown, attempt id, account:12, referral:5' }),
        createdAt: str(), verifiedAt: str({ nullable: true }), reversedAt: str({ nullable: true }),
      }),
      AdminSparksTransaction: { allOf: [ref('SparksTransaction'), obj({
        profileId: int(), note: str({ nullable: true, description: 'Admin reason / system note (not sent to the app)' }),
        createdBy: int({ nullable: true, description: 'admins.id' }), reversedBy: int({ nullable: true }), reversedReason: str({ nullable: true }),
      })] },
      SparksReward: obj({
        activity: str({ enum: REWARD_ACTIVITIES }), ageGroup: str({ enum: AGE_GROUP_KEYS }), sparks: int({ minimum: 0, maximum: 10000 }),
        defaultSparks: int(), isDefault: bool(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }),
      }),
      SparksRewardConfig: obj({
        activities: { type: 'array', items: str() }, ageGroups: { type: 'array', items: obj({ key: str(), label: str() }) },
        rewards: { type: 'array', items: ref('SparksReward') }, note: str({ example: 'Seeded values are defaults to be confirmed by Loyadham.' }), quizRules: ref('QuizRules'), puzzleRules: ref('PuzzleRules'),
      }),
      JigsawPieces: obj(Object.fromEntries(AGE_GROUP_KEYS.map((g) => [g, int({ enum: JIGSAW_PIECES })]))),
      JigsawRotation: obj(Object.fromEntries(AGE_GROUP_KEYS.map((g) => [g, bool()]))),
      PuzzleRuleChange: obj({ rule: str({ example: 'jigsawPieces' }), ageGroup: str({ enum: AGE_GROUP_KEYS, description: 'Only for jigsawPieces and jigsawRotation: one entry per age group that changed' }), from: { oneOf: [int(), bool()] }, to: { oneOf: [int(), bool()] } }, ['rule', 'from', 'to']),
      PuzzleRules: obj({ minSecondsPerWord: int({ minimum: 0, maximum: 60, default: 3, description: 'Word Search: a faster completion is refused' }), minSecondsPerDifference: int({ minimum: 0, maximum: 60, default: 4, description: 'Guess the Difference: seconds per difference; a faster completion is refused' }), minSecondsPerPiece: int({ minimum: 0, maximum: 60, default: 2, description: 'Jigsaw: seconds per piece; a faster completion is refused' }), rewardsPerPuzzlePerDay: int({ minimum: 1, maximum: 100, default: 1, description: 'Sparks rewards per profile, puzzle and game day (America/New_York)' }), featuredBonus: int({ minimum: 0, maximum: 10000, default: 10, description: "Extra Sparks for today's Featured puzzle, once per profile and game day" }), jigsawSessionMinutes: int({ minimum: 10, maximum: 1440, default: 60, description: 'Jigsaw: minutes a started puzzle stays valid, pauses included (the other types: 30). Applies to puzzles started after the change' }), jigsawPieces: { allOf: [ref('JigsawPieces')], description: 'Jigsaw pieces per age group for a medium puzzle; easy = the next smaller allowed count, hard = the next bigger one (4 to 100). Defaults: Shishu 9, Bals A 12 (3 rows × 4 columns), Bals B 16, Bals C 25, Kishor 36, Yuvak A and B 49, Vadil 25. A PUT may send only some age groups.' }, jigsawRotation: { allOf: [ref('JigsawRotation')], description: 'Jigsaw: may pieces be turned? Default: off up to Bals B, on from Bals C. A PUT may send only some age groups.' } }),
      PuzzleDifficulty: str({ enum: DIFFICULTIES, default: 'medium', description: 'Set by the admin. Jigsaw: the piece count follows it; Word Search and Guess the Difference: a label only' }),
      PuzzleItem: obj({ id: int(), type: str({ enum: ['word_search', 'guess_difference', 'jigsaw'] }), difficulty: ref('PuzzleDifficulty'), title: ref('Bilingual'), doneToday: { type: 'boolean', description: "Today's Sparks of this puzzle were already earned; it can still be played" }, featured: bool() }),
      WordSearchContent: obj({ wordsEn: { type: 'array', maxItems: 20, items: ref('WordSearchWord') }, wordsGu: { type: 'array', maxItems: 20, items: ref('WordSearchWord') } }),
      GuessDifferenceCircle: obj({ x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 }, r: { type: 'number', minimum: 0.02, maximum: 0.2, description: 'Radius as a fraction of the picture’s SHORTER side' } }, ['x', 'y', 'r']),
      GuessDifferenceContent: obj({ differences: { type: 'array', maxItems: 10, items: ref('GuessDifferenceCircle'), description: 'The whole list (the differences editor). x, y: centre in 0..1 of the picture’s width / height; r in 0.02..0.2 of its shorter side; circles must not overlap (400 DIFFERENCES_OVERLAP), at most 10 (TOO_MANY_DIFFERENCES), 3 to publish. Rounded to 4 decimals. imageA / imageB in a request are ignored: upload them with PUT /admin/puzzles/{id}/images/{side}.' } }),
      GuessDifferenceImage: obj({ path: str(), sha256: str(), width: int(), height: int(), size: int(), fileName: str({ nullable: true }), url: str(), version: str() }),
      GuessDifferenceAdminContent: obj({ imageA: { nullable: true, allOf: [ref('GuessDifferenceImage')], description: 'The original' }, imageB: { nullable: true, allOf: [ref('GuessDifferenceImage')], description: 'With the differences' }, differences: { type: 'array', items: ref('GuessDifferenceCircle') } }),
      JigsawAdminContent: obj({ image: { nullable: true, allOf: [ref('GuessDifferenceImage')], description: 'Upload it with PUT /admin/puzzles/{id}/image; image in a request body is ignored' } }),
      JigsawStart: obj({ image: ref('PuzzleAppImage'), width: int(), height: int(), rows: int({ example: 3 }), cols: int({ example: 4 }), pieces: int({ example: 12, description: 'rows × cols' }), rotation: bool() }, ['image', 'width', 'height', 'rows', 'cols', 'pieces', 'rotation']),
      PuzzleAppImage: obj({ url: str(), version: str({ description: 'Changes when the picture changes (cache by it)' }), width: int(), height: int() }),
      WordSearchWord: obj({ word: str({ maxLength: 60, example: 'Diwali', description: 'One word without spaces, once per language (any case); 2–12 letters (a Gujarati conjunct or vowel sign counts as one letter with its consonant)' }), hint: str({ maxLength: 200, nullable: true }) }, ['word']),
      AdminPuzzle: obj({ id: int(), type: str({ enum: ['word_search', 'guess_difference', 'jigsaw'] }), difficulty: ref('PuzzleDifficulty'), title: ref('Bilingual'), status: str({ enum: ['draft', 'published'] }), ageGroups: { type: 'array', items: str({ enum: AGE_GROUP_KEYS }) }, sortOrder: int(), content: { oneOf: [ref('WordSearchContent'), ref('GuessDifferenceAdminContent'), ref('JigsawAdminContent')] }, sample: bool(), publishProblems: { type: 'array', items: obj({ field: str(), code: str(), message: str() }) }, createdBy: int({ nullable: true }), createdAt: str({ format: 'date-time' }), updatedBy: int({ nullable: true }), updatedAt: str({ format: 'date-time', nullable: true }) }),
      FeaturedPuzzle: obj({ date: str({ format: 'date' }), puzzle: obj({ id: int(), type: str(), title: ref('Bilingual'), status: str({ enum: ['draft', 'published'] }) }) }),
      QuizRules: obj({ minScorePercent: int({ minimum: 0, maximum: 100, default: 50 }), rewardsPerGroupPerDay: int({ minimum: 1, maximum: 100, default: 1, description: 'Sparks rewards per profile, quiz group and game day (America/New_York)' }), quizRepeatRewardPercent: int({ minimum: 0, maximum: 100, default: 50, description: '% of the full quiz reward once the profile has earned in that quiz group before (rounded up)' }), questionsPerQuiz: int({ minimum: 5, maximum: 50, default: 20, description: 'Questions in a quiz or practice session; fewer when there are fewer usable questions' }) }),
      MissedQuestion: obj({ questionId: int(), type: str({ enum: ['multiple_choice', 'multi_select', 'true_false', 'arrange_order'] }), difficulty: str({ enum: ['easy', 'medium', 'hard'] }), text: ref('Bilingual'), image: { ...ref('QuestionImage'), nullable: true }, options: { type: 'array', items: obj({ id: int(), text: ref('Bilingual') }) }, correctOptionIds: { type: 'array', items: int(), description: 'arrange_order: every id in the correct order' }, correctAnswer: { type: 'array', items: ref('Bilingual') }, explanation: ref('Bilingual'), quizGroup: ref('QuizGroup'), missedAt: str({ format: 'date-time', description: 'The last time it was missed' }) }),
      SpinSegment: obj({ index: int({ description: '0-based position on the wheel' }), label: str({ nullable: true }), sparks: int({ minimum: 1 }) }),
      SpinStatus: obj({
        profileId: int(), available: bool(), nextAvailableAt: str({ format: 'date-time', description: 'When available: now. Otherwise 24 h after the last successful spin.' }),
        lastSpinAt: str({ format: 'date-time', nullable: true }), segments: { type: 'array', items: ref('SpinSegment') },
      }),
      SpinResult: obj({
        profileId: int(), duplicate: { type: 'boolean', description: 'true = this transactionId was already spun; the first result is returned' },
        transactionId: str(), segmentIndex: int(), label: str({ nullable: true }), reward: int({ description: 'Sparks credited' }),
        spunAt: str({ format: 'date-time' }), nextAvailableAt: str({ format: 'date-time' }), balance: ref('SparksBalance'),
      }),
      StreakView: obj({
        profileId: int(), currentStreak: int({ description: '0 when the streak is broken (a game day was missed)' }), bestStreak: int(),
        unclaimed: int({ description: 'Bonus waiting to be claimed; lost if the streak breaks first' }),
        lastActiveDay: str({ format: 'date', nullable: true, description: 'Last counted game day (America/New_York)' }),
        checkedInToday: bool(), nextDayBonus: int({ description: 'What the next counted day adds' }),
        lostUnclaimed: int({ description: 'Bonus the last break took away (or is taking away)' }),
        gameDay: str({ format: 'date' }), gameTimeZone: str({ example: 'America/New_York' }),
        amounts: { type: 'array', items: int(), description: 'Sparks for streak day 1, 2, …; days after the last use the last amount' },
        milestones: { type: 'array', description: 'Every ACTIVE milestone, sorted by day', items: obj({
          day: int({ example: 30 }), sparks: int({ example: 25, description: 'Reached: what this profile was paid. Otherwise: what it pays now.' }),
          reached: { type: 'boolean', description: 'Paid to this profile (kept when the streak breaks)' }, awardedAt: str({ format: 'date-time', nullable: true, description: 'null until reached' }),
        }) },
        nextMilestone: { ...obj({ day: int({ example: 30 }), sparks: int({ example: 25 }), daysLeft: int({ example: 27, description: 'day − currentStreak' }) }), nullable: true, description: 'The next active milestone day this profile was never paid; null when none is left' },
        milestonesReached: { type: 'array', items: ref('StreakMilestoneReached'), description: 'Every milestone this profile was ever paid (kept when the streak breaks)' },
        milestoneCelebrationPending: { ...obj({ day: int(), sparks: int(), awardedAt: str({ format: 'date-time' }) }), nullable: true, description: 'A paid milestone (by a check-in, claim or heartbeat) the app has not confirmed as celebrated yet (lowest day first): show it once, then POST /profiles/{id}/streak/milestones/{day}/seen. null otherwise.' },
      }),
      StreakMilestoneReached: obj({ day: int({ example: 30 }), sparks: int({ example: 25 }), awardedAt: str({ format: 'date-time' }) }),
      StreakMilestoneAwarded: { ...obj({ day: int({ example: 30 }), sparks: int({ example: 25 }) }), nullable: true, description: 'The milestone THIS call reached and paid (already in the balance, ledger type streak_milestone). The same milestone is in milestoneCelebrationPending until the app confirms it: celebrate once, then call …/seen. null otherwise.' },
      StreakMilestones: obj({ milestones: { type: 'array', items: obj({ day: int(), sparks: int(), active: bool(), updatedBy: int({ nullable: true }), updatedAt: str({ format: 'date-time', nullable: true }) }) }, note: str() }),
      News: obj({
        id: int(), title: obj({ en: str(), gu: str({ nullable: true }) }), body: obj({ en: str(), gu: str({ nullable: true }) }),
        imageUrl: str({ nullable: true }), publishAt: str({ format: 'date-time' }), pinned: bool(),
      }),
      AdminNews: { allOf: [ref('News'), obj({ active: bool(), createdBy: int({ nullable: true }), updatedBy: int({ nullable: true }), createdAt: str(), updatedAt: str({ nullable: true }) })] },
      MusicTrack: obj({
        id: int(), slot: int({ nullable: true, minimum: 1, maximum: 3, description: 'Featured slot 1–3; null = not offered in the app' }),
        title: obj({ en: str(), gu: str({ nullable: true }) }),
        url: str({ example: 'https://api.example.org/media/music/3f1c…e9.mp3', description: 'Absolute; the file name is the SHA-256 of the content, served with Cache-Control max-age=1 year, immutable' }),
        version: str({ example: '3f1c0a9b2d4e6f81', description: 'First 16 hex chars of the SHA-256: changes whenever the file changes. Cache offline by id + version.' }),
        mimeType: str({ enum: ['audio/mpeg', 'audio/ogg', 'audio/mp4'] }), duration: { type: 'number', description: 'Seconds (read by the server from the file)' }, size: int({ description: 'Bytes' }),
      }),
      AdminMusicTrack: { allOf: [ref('MusicTrack'), obj({ active: bool(), sha256: str(), createdBy: int({ nullable: true }), createdAt: str(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })] },
      // One admin-uploaded sound (opening jingle, onboarding loop, congrats)
      Jingle: obj({ url: str(), version: str(), mimeType: str(), duration: { type: 'number' }, size: int(), updatedBy: int({ nullable: true }), updatedAt: str() }),
      MusicLimits: obj({ maxBytes: int({ example: 10485760 }), maxMb: int({ example: 10 }), extensions: { type: 'array', items: str(), example: ['mp3', 'ogg', 'm4a'] }, featuredSlots: int({ example: 3 }) }),
      DressUpItem: obj({
        id: int(), name: obj({ en: str(), gu: str({ nullable: true }) }), price: int({ minimum: 0, description: 'Sparks; 0 = free (owned by every profile)' }),
        sortOrder: int(), offset: obj({ x: int(), y: int() }), placeholder: bool({ description: 'Generated placeholder art (replaced when Loyadham uploads the real image)' }),
        image: obj({ url: str({ description: 'Transparent PNG, exactly the idol canvas size, pre-aligned: draw at (0,0) + offset. File name = SHA-256; 1-year immutable cache.' }), version: str({ description: 'Changes whenever the image changes; cache offline by id + version' }), width: int(), height: int(), size: int() }),
        thumbnail: obj({ url: str({ description: 'Small PNG (fits inside 256×256) for the wardrobe grid' }), version: str() }),
      }),
      AdminDressUpItem: { allOf: [ref('DressUpItem'), obj({ idol: str(), category: str(), active: bool(), sha256: str(), ownedCount: int({ description: 'Profiles that bought it' }), createdBy: int({ nullable: true }), createdAt: str(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })] },
      DressUpBase: { ...obj({ url: str(), version: str(), thumbnail: obj({ url: str(), version: str() }), placeholder: bool() }), nullable: true, description: 'null until a base image is uploaded (or the placeholders are seeded)' },
      DressUpIdol: obj({
        key: str({ enum: ['thakorji', 'krishna'] }), name: obj({ en: str(), gu: str({ nullable: true }) }), canvas: obj({ width: int({ example: 2048 }), height: int({ example: 2048 }) }),
        base: ref('DressUpBase'),
        categories: { type: 'array', description: 'In layer order: draw the base, then one item per category from the first (lowest layer) to the last', items: obj({
          key: str({ enum: ['backgrounds', 'lower_wear', 'upper_wear', 'shoes', 'bracelets', 'earrings', 'accessories', 'headwear', 'flute'] }), name: obj({ en: str(), gu: str({ nullable: true }) }), layerOrder: int(),
          locked: bool({ description: 'Locked: shown locked; its items cannot be bought or saved (409 CATEGORY_LOCKED). Thakorji Backgrounds starts locked.' }),
          items: { type: 'array', items: ref('DressUpItem') } }) },
      }),
      ShangarCategory: obj({ key: str({ example: 'backgrounds' }), name: obj({ en: str(), gu: str({ nullable: true }) }), layerOrder: int(), locked: bool() }),
      ShangarItem: obj({
        catalogKey: str({ pattern: '^[a-z]{1,20}:[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 30, example: 'top:lotus', description: 'Stable key <group>:<slug of the English name>; list in docs/thakorji-shangar-keys.md' }),
        group: str({ enum: ['head', 'kalgi', 'top', 'skirt', 'lengha', 'khes', 'haar', 'flowers', 'hand', 'jewelry', 'shoes', 'earrings', 'scene', 'gadi'] }),
        category: str({ example: 'headwear', description: 'Satsang Spark category the group belongs to' }), name: obj({ en: str(), gu: str({ nullable: true }) }),
        price: int({ description: 'Sparks; 0 = Free (owned by every profile)' }), free: bool(), active: bool({ description: 'false: do not offer it (saved looks may still contain it)' }),
        locked: bool({ description: 'Its category is locked' }), sortOrder: int({ description: 'Display order inside the group' }),
      }),
      AdminShangarItem: { allOf: [ref('ShangarItem'), obj({ id: int(), ownedCount: int({ description: 'Profiles that bought it' }), savedShangars: int({ description: 'Saved looks that contain it' }), createdAt: str(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })] },
      ShangarLook: obj({ id: int(), idol: str({ example: 'thakorji' }), name: str({ nullable: true, maxLength: 40, example: 'Utsav look' }), catalogKeys: { type: 'array', items: str(), example: ['head:lotus', 'kalgi:peacock', 'top:suvarna', 'skirt:ruby', 'lengha:ruby'], description: 'One per group, in the app group order' }, createdAt: str() }),
      Shangar: obj({ id: int(), idol: str({ example: 'krishna' }), name: str({ nullable: true, maxLength: 40, example: 'Janmashtami look', description: 'Player-chosen name; null = unnamed' }), items: { type: 'object', additionalProperties: int(), example: { upper_wear: 12, flute: 40 }, description: 'category key → item id' }, createdAt: str() }),
// ---- Question Bank (Milestone 3, chunk 3.1A, contract 6.5) ----
      Bilingual: obj({ en: str({ nullable: true }), gu: str({ nullable: true }) }),
      SanatanPdf: obj({
        id: int(), title: ref('Bilingual'), description: obj({ en: str({ nullable: true }), gu: str({ nullable: true }) }),
        cover: { ...obj({ url: str(), version: str(), width: int(), height: int() }), nullable: true },
        url: str({ example: 'https://api.example.org/media/learn/pdfs/3f1c…e9.pdf', description: 'Absolute; the file name is the SHA-256 of the content, served with Cache-Control max-age=1 year, immutable' }),
        version: str({ description: 'Changes with the file: cache offline by id + version' }), mimeType: str({ example: 'application/pdf' }),
        size: int({ description: 'Bytes', example: 1843200 }), pageCount: int({ example: 48 }),
        files: obj({
          en: ref('SanatanPdfFile'),
          gu: { allOf: [ref('SanatanPdfFile')], description: 'The optional Gujarati PDF: every field null when there is none (open the English one then)' },
        }, ['en', 'gu']),
      }),
      SanatanPdfFile: obj({
        url: str({ nullable: true, description: 'Absolute; content-hash file name, 1-year immutable cache' }), version: str({ nullable: true }),
        mimeType: str({ nullable: true, example: 'application/pdf' }), size: int({ nullable: true, description: 'Bytes' }), pageCount: int({ nullable: true }),
      }),
      AdminSanatanPdf: { allOf: [ref('SanatanPdf'), obj({ published: bool(), sortOrder: int(), sha256: str(), sha256Gu: str({ nullable: true, description: 'SHA-256 of the Gujarati PDF; null when there is none' }), createdBy: int({ nullable: true }), createdAt: str(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })] },
      SanatanPdfLimits: obj({ maxBytes: int({ example: 26214400 }), maxMb: int({ example: 25 }), extensions: { type: 'array', items: str(), example: ['pdf'] }, coverMaxMb: int({ example: 5 }), coverExtensions: { type: 'array', items: str(), example: ['png', 'jpg'] }, titleMax: int({ example: 150 }), descriptionMax: int({ example: 500 }) }),
      QuizGroup: obj({ id: int(), mode: str({ enum: ['sanatan', 'satsang'] }), name: ref('Bilingual'), type: str({ enum: ['sabha_range', 'topic'] }) }),
      AdminQuizGroup: { allOf: [ref('QuizGroup'), obj({ active: bool(), sortOrder: int(), questions: int({ description: 'Questions using it (any status)' }), published: int(), createdAt: str(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })] },
      QuestionImage: obj({ url: str(), version: str(), width: int(), height: int() }),
      QuestionInput: obj({
        modes: { type: 'array', minItems: 1, items: str({ enum: ['sanatan', 'satsang'] }), description: 'One or both modes: one question can be in Satsang AND Sanatan (no copy needed). Send modes or mode.' },
        quizGroupIds: { type: 'array', maxItems: 20, items: int(), description: 'Zero or more quiz groups; each must belong to one of the modes (400 QUIZ_GROUP_MODE_MISMATCH / QUIZ_GROUP_NOT_FOUND). A question is in the quizzes of each of its groups, so a question in a Satsang and a Sanatan group appears in both modes.' },
        mode: str({ enum: ['sanatan', 'satsang'], deprecated: true, description: 'Older single-mode field = modes [mode]; modes wins. On PATCH, sending only mode replaces the whole list.' }),
        quizGroupId: int({ nullable: true, deprecated: true, description: 'Older single-group field = quizGroupIds [quizGroupId] (null = none); quizGroupIds wins. On PATCH, sending only quizGroupId replaces the whole list.' }),
        type: str({ enum: ['multiple_choice', 'multi_select', 'true_false', 'arrange_order'] }),
        textEn: str({ maxLength: QUESTION_MAX, nullable: true, description: 'Characters = Unicode code points after NFC (trimmed)' }), textGu: str({ maxLength: QUESTION_MAX, nullable: true }),
        explanationEn: str({ maxLength: 2000, nullable: true }), explanationGu: str({ maxLength: 2000, nullable: true, description: 'Shown after the quiz (POST /quiz-sessions/{id}/submit)' }),
        difficulty: str({ enum: ['easy', 'medium', 'hard'] }), useIn: str({ enum: ['quizzes', 'games', 'both'], default: 'both' }),
        ageGroups: { type: 'array', items: str({ enum: AGE_GROUP_KEYS }), description: 'One or more age groups (publishing needs at least 1)' },
        options: { type: 'array', maxItems: 8, items: obj({ textEn: str({ maxLength: OPTION_MAX, nullable: true }), textGu: str({ maxLength: OPTION_MAX, nullable: true }), isCorrect: bool(), correctPosition: int({ minimum: 1, maximum: 8, nullable: true, description: 'arrange_order only; leave out on every item = the items are written in the correct order' }) }) },
        writtenBy: str({ maxLength: 100, nullable: true }), notes: str({ maxLength: 1000, nullable: true }),
        imageFileName: str({ maxLength: 255, nullable: true, description: 'The picture named in the sheet; publishing waits until it is uploaded (PUT /admin/questions/{id}/image)' }),
      }, ['type', 'difficulty', 'options']),
      AdminQuestion: obj({
        id: int(), modes: { type: 'array', items: str({ enum: ['sanatan', 'satsang'] }), description: 'Every mode of the question' }, quizGroups: { type: 'array', items: ref('QuizGroup'), description: 'Every quiz group of the question' },
        mode: str({ deprecated: true, description: 'The first of modes' }), quizGroup: { ...ref('QuizGroup'), nullable: true, deprecated: true, description: 'The first of quizGroups' },
        type: str(), status: str({ enum: ['draft', 'published', 'archived'] }),
        text: ref('Bilingual'), explanation: ref('Bilingual'), difficulty: str(), useIn: str(), ageGroups: { type: 'array', items: str() },
        options: { type: 'array', items: obj({ id: int(), text: ref('Bilingual'), isCorrect: bool(), correctPosition: int({ nullable: true }), sortOrder: int() }) },
        languages: obj({ en: bool(), gu: bool() }, ['en', 'gu']), image: { ...ref('QuestionImage'), nullable: true }, imageFileName: str({ nullable: true }),
        writtenBy: str({ nullable: true }), notes: str({ nullable: true }), sample: bool({ description: 'Placeholder from npm run seed:questions-sample' }),
        publishProblems: { type: 'array', items: obj({ field: str(), message: str() }), description: 'What still stops publishing ([] = publishable)' },
        stats: obj({ timesAnswered: int({ description: 'In submitted quizzes (unanswered = answered wrong)' }), timesCorrect: int(), correctRate: { type: 'number', nullable: true } }),
        createdBy: int({ nullable: true }), createdAt: str(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }), publishedAt: str({ nullable: true }),
      }),
      AppQuestion: obj({
        id: int(), modes: { type: 'array', items: str({ enum: ['sanatan', 'satsang'] }), description: 'Every mode of the question' }, quizGroups: { type: 'array', items: ref('QuizGroup'), description: 'Every quiz group of the question' },
        mode: str({ deprecated: true, description: 'The first of modes' }), quizGroup: { ...ref('QuizGroup'), nullable: true, deprecated: true, description: 'The first of quizGroups' },
        type: str({ enum: ['multiple_choice', 'multi_select', 'true_false', 'arrange_order'] }), difficulty: str(),
        text: ref('Bilingual'), image: { ...ref('QuestionImage'), nullable: true },
        options: { type: 'array', items: obj({ id: int(), text: ref('Bilingual') }), description: 'Never says which is correct. arrange_order items come shuffled (never in the correct order).' },
      }),
      QuestionImportReport: obj({
        summary: obj({ rows: int({ description: 'Non-empty data rows' }), ready: int(), errors: int(), skipped: int(), newQuizGroups: { type: 'array', items: obj({ mode: str(), name: str() }) } }),
        rows: { type: 'array', items: obj({
          row: int({ description: 'Sheet row number (header = 1)' }), status: str({ enum: ['ready', 'error', 'skipped'] }),
          reason: str({ enum: ['example', 'not_ready', 'already_in_bank'], description: 'skipped rows: EXAMPLE row / STATUS is not "Reviewed - Ready to Import" (sheetStatus) / the same English or Gujarati question text is already in the bank in a mode they share (questionId)' }),
          sheetStatus: str(), questionId: int(),
          errors: { type: 'array', items: obj({ column: str(), message: str() }) }, warnings: { type: 'array', items: obj({ column: str({ nullable: true }), message: str() }) },
          question: obj({ modes: { type: 'array', items: str() }, mode: str({ description: 'The first of modes' }), type: str(), text: ref('Bilingual'),
            quizGroup: str({ nullable: true, description: 'Old layout only: name of a group that will be created' }), quizGroupId: int({ nullable: true, description: 'The first of quizGroupIds' }),
            quizGroupIds: { type: 'array', items: int() }, quizGroups: { type: 'array', items: str(), description: 'Group names' }, ageGroups: { type: 'array', items: str() }, options: int() }),
        }) },
      }),
      QuestionCountCell: obj({ published: int(), warning: bool({ description: 'Fewer than 20 published' }) }),
      DressUpLimits: obj({ maxBytes: int({ example: 5242880 }), maxMb: int({ example: 5 }), thumbnailSize: int({ example: 256 }), maxOffset: int({ example: 512 }), maxPrice: int(), maxShangars: int({ example: 50 }) }),
      Feedback: obj({
        id: int(), accountId: int(), profileId: int(), username: str(), isChild: bool(), category: str({ enum: ['bug', 'idea', 'other'] }),
        message: str(), appVersion: str({ nullable: true }), device: str({ nullable: true }), status: str({ enum: ['open', 'resolved'] }),
        adminNote: str({ nullable: true }), resolvedBy: int({ nullable: true }), resolvedAt: str({ nullable: true }), createdAt: str(),
      }),
      StudentStatus: str({
        enum: ['not_asked', 'pending_verification', 'verified', 'interested', 'interest_confirmed', 'not_enrolled'],
        description: '"Currently enrolled in Loyadham Online Classes (Bals-Balikas or Kishor-Kishori Classes)?", one answer per profile. not_asked = existing profiles / after an admin reset; pending_verification = said enrolled, waits for a Full Admin; verified = confirmed by a Full Admin (+studentSparks.verified); interested = not enrolled but interested, waits for a Full Admin; interest_confirmed = confirmed by a Full Admin (+studentSparks.interestConfirmed); not_enrolled = not enrolled and not interested, or an enrolment the admin rejected. verified and interest_confirmed are locked for the app.',
      }),
      ReferralView: obj({
        code: str({ example: 'K7P2QX' }), newUserSparks: int(), referrerSparks: int(), windowHours: int(),
        counts: obj({ total: int(), waitingForFirstQuiz: int(), qualified: int(), sparksPending: int({ description: 'Qualified but not yet credited (the referrer has no profile yet)' }), sparksCredited: int({ description: 'Referrer Sparks credited to the ledger' }) }),
        applied: { ...obj({ code: str(), sparks: int(), status: str({ enum: ['reserved', 'credited'] }) }), nullable: true },
        canApply: bool(), applyUntil: str({ format: 'date-time' }),
      }),
      ReferralSettings: obj({
        newUserSparks: int({ minimum: 0, example: 25 }), referrerSparks: int({ minimum: 0, example: 50 }),
        windowHours: int({ minimum: 1, example: 48 }), maxPerReferrer: int({ minimum: 1, nullable: true, description: 'null = unlimited' }),
      }),
      CountryCode: str({ pattern: '^[A-Z]{2}$', example: 'IN', description: 'Country / region: an assigned ISO 3166-1 alpha-2 code (lower case is accepted and stored upper case). Anything else: 400 `VALIDATION_ERROR` on `country`.' }),
      Account: obj({ id: int(), email: str(), accountType: str({ enum: ['adult', 'parent'] }), phone: str({ nullable: true }), language: str({ enum: ['en', 'gu'] }), emailVerified: bool(), parentPinSet: bool() }),
      AccountOwnerView: {
        description: 'GET /me only: the Account plus the owner’s private Sign Up details and the reserved sign-up bonus. Never in login/refresh responses, other users’ views or admin lists.',
        allOf: [ref('Account'), obj({
          firstName: str({ nullable: true, description: 'Private. Null for accounts created before Sign Up asked for it.' }),
          lastName: str({ nullable: true, description: 'Private.' }),
          gender: str({ enum: ['male', 'female', 'prefer_not_to_say'], nullable: true, description: 'Private.' }),
          signupBonus: { ...obj({ sparks: int({ example: 100 }), status: str({ enum: ['pending', 'credited'], description: 'credited = in the Sparks ledger of the account’s first profile (own profile / first child); pending = the account has no profile yet (credited when the first one is created)' }) }), nullable: true },
        })],
      },
      AuthResponse: obj({ accessToken: str(), refreshToken: str(), account: ref('Account'), profiles: { type: 'array', items: ref('Profile') }, activeProfileId: int({ nullable: true }) }),
      Admin: obj({ id: int(), email: str(), name: str(), role: str({ enum: ['full_admin', 'content_editor'] }) }),
      TrustedDevice: obj({
        id: int(), label: str({ example: 'Chrome on Windows', description: 'Browser and OS from the user agent when the device was trusted' }),
        createdAt: str({ format: 'date-time' }), lastUsedAt: str({ format: 'date-time', nullable: true }),
      }),
      AdminLoginDone: obj({
        step: str({ enum: ['done'] }), token: str({ description: 'Admin token (ADMIN_TOKEN_TTL, default 8 h)' }), admin: ref('Admin'),
        rememberMe: bool(),
        refreshToken: str({ nullable: true, description: 'Only when rememberMe was true: 30-day rolling refresh token for POST /admin/auth/refresh. Store it in the panel (it cannot be an httpOnly cookie cross-site); null otherwise.' }),
        refreshExpiresAt: str({ format: 'date-time', nullable: true }),
        deviceToken: str({ description: 'Only from verify-otp with trustDevice: true. Long, URL-safe; returned once, only its hash is stored. Send it as deviceToken on later logins from this browser.' }),
        device: { ...ref('TrustedDevice'), description: 'The trusted device used (login) or just created (verify-otp with trustDevice).' },
      }, ['step', 'token', 'admin', 'rememberMe']),
      ManagedAdmin: obj({
        id: int(), email: str(), name: str(), role: str({ enum: ['full_admin', 'content_editor'] }),
        status: str({ enum: ['active', 'invited', 'inactive'], description: 'invited = has not accepted the email invite yet (cannot log in); inactive = deactivated (cannot log in, tokens revoked)' }),
        isActive: bool(),
        inviteExpiresAt: str({ format: 'date-time', nullable: true, description: 'UTC; only for status invited (may be in the past: then resend the invite)' }),
        invitedAt: str({ format: 'date-time', nullable: true }), activatedAt: str({ format: 'date-time', nullable: true, description: 'When the invite was accepted' }),
        lastLoginAt: str({ format: 'date-time', nullable: true }), createdAt: str({ format: 'date-time' }),
      }),
      DeletionRequestFiled: obj({ requested: bool(), requestId: int(), status: str({ enum: ['pending'] }), requestedAt: str({ format: 'date-time', description: 'ISO 8601 UTC' }) }),
      DeletionRequest: obj({
        id: int(), accountId: int({ description: 'The deleted account; for target child_profile, the parent account (which still exists)' }), accountType: str({ enum: ['adult', 'parent'] }),
        source: str({ enum: ['app', 'web', 'admin'], description: 'app = deleted in the app (always completed, no admin decision), web = public delete-account page (pending until a Full Admin decides), admin = deleted by a Full Admin from the Users page (always completed)' }),
        target: str({ enum: ['account', 'child_profile'], description: 'account = the whole account with all its profiles; child_profile = ONE child deleted on its own (the parent and other children kept)' }),
        profileId: int({ nullable: true, description: 'The deleted child profile (target child_profile); null otherwise' }),
        isParentEmail: ({ type: 'boolean', description: 'True when email is a parent’s: a parent account, or a deleted child (children have no email of their own)' }),
        deletedByOwner: { type: 'boolean', description: 'True when the owner deleted the account in the app (completed, no admin decision)' },
        status: str({ enum: ['pending', 'completed', 'rejected'] }),
        username: str({ nullable: true, description: 'The adult’s own profile (the child’s, for target child_profile); null for parent accounts. Once completed: Full Admin only, the copy kept on this request until emailRetainedUntil, then null (Details removed).' }),
        email: str({ nullable: true, description: 'Full Admin only (null for every other role). While the account exists: its live email. Once deleted: the email kept on this request until emailRetainedUntil (RETAINED_EMAIL_DAYS, default 30 days after the deletion), then null — the purge job erases it.' }),
        emailRetainedUntil: str({ format: 'date-time', nullable: true, description: 'ISO 8601 UTC. Completed rows: when the retained email AND username are (or were) erased; in the past once they are gone (the panel then shows “Details removed” and the request id). Null for pending/rejected rows and completed rows that kept neither.' }),
        emailVerified: { type: 'boolean', nullable: true },
        childProfiles: int(), profilesDeleted: int({ nullable: true }), requestedAt: str({ format: 'date-time', description: 'ISO 8601 UTC' }), decidedAt: str({ format: 'date-time', nullable: true, description: 'ISO 8601 UTC' }),
        decidedBy: { ...obj({ id: int(), name: str() }), nullable: true }, decisionNote: str({ nullable: true, description: 'Rejection reason or approval note' }),
      }),
      AgeGroup: str({ enum: AGE_GROUP_KEYS, description: 'Age group key (src/utils/ageGroup.js; labels and ages in GET /meta/config ageGroups). 12 Dec 2026: 8 groups; Kishors/Kishoris (13-25) replaced Kishors/Kishoris A and B; Yuvak/Yuvatis A is 26-39, Yuvaks/Yuvatis B 40-55.' }),
    },
  },
  paths: {
    '/meta/config': { get: op('Meta', 'App startup config: minimum supported app version, server time, age groups, student-status settings', {
      description: '`studentInterestFormUrl`: the interest form for the student-status question (STUDENT_INTEREST_FORM_URL); empty string = the app hides the form button. `studentSparks`: `{ verified, interestConfirmed }` Sparks a Full Admin’s verification / interest confirmation gives the profile (STUDENT_VERIFIED_SPARKS, STUDENT_INTEREST_SPARKS; defaults 10 and 5).',
      responses: { 200: ok('Config', obj({ minAppVersion: str(), privacyPolicyVersion: str(), parentalConsentAge: int(), languages: { type: 'array', items: str() }, modes: { type: 'array', items: str() },
        ageGroups: { type: 'array', items: obj({ key: str(), label: str(), minAge: int(), maxAge: int({ nullable: true }) }) }, serverTimeUtc: str({ format: 'date-time' }), gameDay: str({ format: 'date' }), gameTimeZone: str(),
        studentInterestFormUrl: str({ example: '' }), studentSparks: obj({ verified: int({ example: 10 }), interestConfirmed: int({ example: 5 }) }),
        donateUrl: str({ example: '', description: 'Home tab Donate button: Loyadham’s official donation page (Full Admin setting, default DONATE_URL); empty = hide the button' }),
        features: obj({ leaderboards: str({ enum: ['coming_soon'] }), customizeAvatar: str({ enum: ['coming_soon'] }) }),
        jingleUrl: str({ nullable: true, description: 'Opening sound (played when the app opens); null = no jingle uploaded: play nothing' }),
        jingleVersion: str({ nullable: true, description: 'Changes whenever the jingle file changes: re-download only then' }),
        onboardingUrl: str({ nullable: true, description: 'Background loop on Welcome / Sign up / profile setup; null = not uploaded: play nothing' }),
        onboardingVersion: str({ nullable: true, description: 'Changes whenever the onboarding file changes: re-download only then' }),
        congratsUrl: str({ nullable: true, description: 'One-shot sound on the Congratulations page; null = not uploaded: play nothing' }),
        congratsVersion: str({ nullable: true, description: 'Changes whenever the congrats file changes: re-download only then' }) })) } }) },
    '/music': { get: op('Meta', 'Background music: the up to 3 featured, active tracks in slot order (public, works in Explore mode)', {
      description: 'An empty list means no music is uploaded yet: offer "No Music" only. Download each file once and cache it offline by id + version; a new version means a new file.',
      responses: { 200: ok('Tracks', obj({ tracks: { type: 'array', items: ref('MusicTrack') } })) } }) },
    '/avatars': { get: op('Meta', 'The 16 fixed V1 avatars: ids 1–10 animal (shadow, frosty, waddles, turbo, blaze, zippy, bamboo, ace, mango, coco), 11–16 human (young_boy, young_man, gentleman, young_girl, young_woman, lady)', { responses: { 200: ok('Avatar list') } }) },
    '/usernames/check': { get: op('Meta', 'Is a username available and allowed?', {
      parameters: [{ name: 'username', in: 'query', required: true, schema: str() }],
      responses: { 200: ok('{ available, reason? } — reason is INVALID_FORMAT, BLOCKED_WORD, RESERVED or TAKEN') } }) },
    '/public/delete-account': { post: op('Account', 'Delete an account from the external web page (Google Play Data Safety requirement)', {
      requestBody: body(obj({ email: str(), password: str(), confirm: { type: 'boolean', enum: [true] } }, ['email', 'password', 'confirm'])),
      responses: { 202: ok('Deletion request filed (or the already-pending one returned); a Full Admin approves it', ref('DeletionRequestFiled')), ...errors(401, 429) } }) },

    '/auth/register': { post: op('Auth', 'Create an adult/independent or parent account and email a verification code (subject "Use <CODE> to verify your Satsang Spark email"; the 6-digit code expires after 15 minutes)', {
      description: 'Independent ("adult") accounts send only their date of birth (`dob`) here: a neutral age gate asked '
        + 'before anything else. Under the regional consent age (PARENTAL_CONSENT_AGE) the answer is 400 '
        + '`PARENT_ACCOUNT_REQUIRED` and nothing is stored (this check runs before the email check). The username and '
        + 'avatar are chosen after email verification with POST /me/profile. The older one-step `profile` object is still '
        + 'accepted instead of `dob`. Parent accounts send `confirmAdult: true` and no date of birth. Both account types send '
        + 'the owner’s `firstName`, `lastName` (letters of any script, spaces, - and apostrophes only; 1–50 characters after trimming; a '
        + 'typographic apostrophe is stored as a plain one) and `gender`. These are private: returned only by GET /me and the Admin Panel '
        + 'user detail, never logged. Under the consent age the 400 `PARENT_ACCOUNT_REQUIRED` comes before any other field is '
        + 'validated (no field errors are revealed). Verifying the email gives the 100 sign-up Sparks once per account (GET /me `signupBonus`): credited to the first profile’s Sparks ledger.',
      requestBody: body(obj({
        email: str(), password: str({ description: '8–72 chars, at least one letter and one number' }), accountType: str({ enum: ['adult', 'parent'] }),
        phone: str({ description: 'Optional contact only — never used to log in' }), language: str({ enum: ['en', 'gu'] }),
        firstName: str({ maxLength: 50, example: 'Meera', description: 'Private. Letters, spaces, - and apostrophes only' }),
        lastName: str({ maxLength: 50, example: 'Patel', description: 'Private. Letters, spaces, - and apostrophes only' }),
        gender: str({ enum: ['male', 'female', 'prefer_not_to_say'], description: 'Private' }),
        acceptPrivacyPolicy: { type: 'boolean', enum: [true] }, confirmAdult: { type: 'boolean', description: 'Required for parent accounts' },
        dob: str({ format: 'date', description: 'Independent accounts: date of birth (YYYY-MM-DD). Never returned by the API. Not accepted for parents.' }),
        profile: obj({ username: str(), avatarId: int(), dob: str({ format: 'date' }), mode: str({ enum: ['sanatan', 'satsang'] }) }, ['username', 'avatarId', 'dob']),
      }, ['email', 'password', 'accountType', 'acceptPrivacyPolicy', 'firstName', 'lastName', 'gender'])),
      responses: { 201: ok('Account created, verification email sent', obj({ needsEmailVerification: { type: 'boolean' }, email: str() })), ...errors(400, 409, 429) } }) },
    '/auth/verify-email': { post: op('Auth', 'Confirm the 6-digit email code and start a session', {
      description: 'The first verification also reserves the 100 sign-up Sparks for the account (once; credited in Milestone 2).',
      requestBody: body(obj({ email: str(), code: str() }, ['email', 'code'])), responses: { 200: ok('Logged in', ref('AuthResponse')), ...errors(400, 429) } }) },
    '/auth/resend-code': { post: op('Auth', 'Send a new verification code, valid 15 minutes; earlier codes stop working (always answers ok)', { requestBody: body(obj({ email: str() }, ['email'])), responses: { 200: ok('ok'), ...errors(429) } }) },
    '/auth/login': { post: op('Auth', 'Log in with email OR username + password', {
      description: '`identifier` is the email or the username in one field: containing "@" → email, otherwise username (case-insensitive, '
        + 'Gujarati usernames work). Only the username of an **independent** account logs in: a child profile\'s username never does '
        + '(children have no login of their own; parents log in with their email). `email` is the deprecated name of the same field, '
        + 'still accepted for older app builds; `identifier` wins when both are sent.\n\n'
        + 'Errors: 401 `INVALID_CREDENTIALS` "Username/email or password is incorrect" — the same answer, after the same password check, '
        + 'for an unknown email or username, a malformed one, a child\'s username and a wrong password. '
        + '403 `EMAIL_NOT_VERIFIED` (only after the correct password). 400 `VALIDATION_ERROR` only when the identifier or password is '
        + 'missing / empty / too long. 429 `RATE_LIMITED` with a `Retry-After` header (seconds): 10 failed logins for the same identifier '
        + 'within 15 minutes block that identifier for 15 minutes, whether or not it belongs to an account; a successful login clears '
        + 'the counter (for the account\'s email and username). The per-IP limit (30 per 15 minutes) also still applies.',
      requestBody: body(obj({
        identifier: str({ description: 'Email or username', example: 'ravi_k' }),
        email: str({ deprecated: true, description: 'Deprecated: old name of identifier (email or username)' }),
        password: str(),
      }, ['password'])), responses: { 200: ok('Logged in', ref('AuthResponse')), ...errors(400, 401, 403, 429) } }) },
    '/auth/refresh': { post: op('Auth', 'Exchange a refresh token for a new pair (the old refresh token stops working). The session keeps its active profile; an independent session without one is moved into the account\'s own profile once it exists.', {
      requestBody: body(obj({ refreshToken: str() }, ['refreshToken'])), responses: { 200: ok('New tokens', ref('AuthResponse')), ...errors(401) } }) },
    '/auth/logout': { post: op('Auth', 'End this device session', { security: user, responses: { 200: ok('ok'), ...errors(401) } }) },
    '/auth/forgot-password': { post: op('Auth', 'Email a password-reset code (subject "Use <CODE> to reset your Satsang Spark password"), valid 15 minutes (always answers ok)', { requestBody: body(obj({ email: str() }, ['email'])), responses: { 200: ok('ok'), ...errors(429) } }) },
    '/auth/reset-password': { post: op('Auth', 'Set a new password with the emailed code; logs out every device', {
      requestBody: body(obj({ email: str(), code: str(), newPassword: str() }, ['email', 'code', 'newPassword'])), responses: { 200: ok('ok'), ...errors(400, 429) } }) },

    '/me': {
      get: op('Account', 'Current account, its profiles, and the active profile', { description: 'The account includes the owner’s private firstName, lastName, gender and the reserved signupBonus (AccountOwnerView).', security: user, responses: { 200: ok('Account', obj({ account: ref('AccountOwnerView'), profiles: { type: 'array', items: ref('Profile') }, activeProfileId: int({ nullable: true }) })), ...errors(401) } }),
      patch: op('Account', 'Update phone or language', { description: 'Parent accounts: only from the parent area; from a child’s session 403 `PARENT_MODE_REQUIRED`.', security: user, requestBody: body(obj({ phone: str({ nullable: true }), language: str({ enum: ['en', 'gu'] }) }), false), responses: { 200: ok('Updated'), ...errors(400, 401, 403) } }),
      delete: op('Account', 'Delete the account now (password check). Irreversible.', {
        description: 'Deletes at once, in one transaction: the account, every profile (for a parent account every child profile too) and all their data '
          + '(progress, Sparks, Dress Up items, saved Shangars, referral link, leaderboard entries), and every session on every device. A completed '
          + 'row (source `app`, ids and counts only, plus the email for RETAINED_EMAIL_DAYS, shown to Full Admins only) is kept in the deletion history; a pending web-page request for the account is closed. '
          + 'The owner is emailed "🙏 Satsang Spark – Account Deletion Confirmation"; a mail failure is logged and never stops the deletion. '
          + 'The public delete-account web page still files a request that a Full Admin approves. Errors: 401 `INVALID_CREDENTIALS` (wrong password), '
          + '403 `PARENT_MODE_REQUIRED` (a parent account while a child plays), 401 `ACCOUNT_DELETED` (already deleted: any call with a token of a deleted account answers this).',
        security: user, requestBody: body(obj({ password: str(), confirm: { type: 'boolean', enum: [true] } }, ['password', 'confirm'])),
        responses: { 200: ok('Deleted', obj({ deleted: bool(), profilesDeleted: int() })), ...errors(400, 401, 403, 429) } }),
    },
    '/me/profile': { post: op('Account', 'Independent accounts: create your own playable profile (once, after email verification)', {
      description: 'Uses the date of birth given at registration (it then lives on the profile only), makes the new profile '
        + 'active on this device session and returns an access token for it. Errors: 403 `INDEPENDENT_ONLY` (parent accounts '
        + 'use POST /profiles), 409 `PROFILE_EXISTS`, 400 `USERNAME_*`, `DOB_MISSING`, `PARENT_ACCOUNT_REQUIRED`.',
      security: user,
      requestBody: body(obj({ username: str({ description: '3–20 letters (any script), digits, _ or .' }), avatarId: int({ description: '1–16' }), mode: str({ enum: ['sanatan', 'satsang'] }), country: ref('CountryCode'), contentLanguage: str({ enum: ['en', 'gu'], description: 'Default: the app language' }) }, ['username', 'avatarId'])),
      responses: { 201: ok('Profile created and active', obj({ accessToken: str(), activeProfileId: int(), profile: ref('Profile') })), ...errors(400, 401, 403, 409) } }) },
    '/me/active-profile': { post: op('Account', 'Who is playing on this device: a profile, or null for the parent area', {
      description: 'Parent accounts: leaving a child’s profile (to a sibling or to the parent area, profileId null) needs the Parent PIN '
        + '(401 `PIN_REQUIRED` / `PIN_INCORRECT` with details.attemptsLeft, 429 `PIN_LOCKED` with details.retryAfterSeconds). From the parent area '
        + '(where a password login starts) picking a child needs no PIN. Independent accounts can only pick their own profile. '
        + 'Returns a new access token; the device session keeps the choice across refreshes.',
      security: user, requestBody: body(obj({ profileId: int({ nullable: true }), pin: str({ description: '4 digits' }) }, ['profileId'])),
      responses: { 200: ok('New access token', obj({ accessToken: str(), activeProfileId: int({ nullable: true }), profile: { ...ref('Profile'), nullable: true } })), ...errors(400, 401, 403, 404, 409, 429) } }) },
    '/me/activity/heartbeat': { post: op('Account', 'Daily time: beats for the active profile (every ~60 s while the app is open; offline beats queued up to 1 day). Also counts today (server time) for the Streak Bonus.', {
      description: 'Each beat counts once per profile per UTC minute (retries are ignored) and is added to the America/New_York day it happened in. '
        + 'Beats in the future or more than 24 h old are ignored. 403 `NO_ACTIVE_PROFILE` in the parent area.',
      security: user, requestBody: body(obj({ beats: { type: 'array', minItems: 1, maxItems: 1500, items: obj({ at: str({ format: 'date-time' }), seconds: int({ minimum: 1, maximum: 60 }) }, ['at', 'seconds']) } }, ['beats'])),
      responses: { 200: ok('Counted', obj({ counted: int(), ignored: int() })), ...errors(400, 401, 403) } }) },
    '/me/children/{id}/activity': { get: op('Account', 'A child’s daily time for the parent area (parent accounts, parent area only)', {
      security: user, parameters: [idParam, { name: 'days', in: 'query', schema: int({ minimum: 1, maximum: 90, default: 7 }) }],
      responses: { 200: ok('Days, oldest first; missing days are 0', obj({ profileId: int(), timeZone: str(), today: str({ format: 'date' }), todaySeconds: int(), todayMinutes: int(), days: { type: 'array', items: obj({ day: str({ format: 'date' }), seconds: int(), minutes: int() }) } })), ...errors(400, 401, 403, 404) } }) },
    '/me/explore-import': { post: op('Account', 'Explore → account: add what was earned and done in Explore mode to the new profile (once per account, idempotent by transaction id)', {
      description: [
        'Independent account: goes into its own profile (`profileId` optional). Parent account: `profileId` of one of its children is required, from the parent area.',
        'The first call fixes the target profile and applies `avatarId` / `mode` to it; later calls (batches, retries) must name the same profile, otherwise 409 `EXPLORE_ALREADY_IMPORTED`.',
        'Each entry has a unique UUID `txId`: one already stored is counted in `duplicates`, never twice. At most 200 entries per call.',
        '`sparks` entries are not trusted: a reason containing "quiz" or an unknown reason is rejected (counted in `rejected`; the call still answers 200), any other is capped at the Sparks config for its activity and the profile’s age group (game, bhakti_blast, cricket_quest; puzzle, jigsaw, word_search, guess_the_difference; learn), at most 500 per account. They are credited at once to the profile’s Sparks ledger (type explore_import, the entry’s `txId` as transaction id) and returned in `credited`. Purchases, scores and progress are stored as `pending_import` (Dress Up / Milestone 3). The nickname is not sent (it is pre-filled as the username and live-checked in Profile setup / Add child).',
      ].join('\n\n'),
      security: user,
      requestBody: body(obj({
        profileId: int({ description: 'Parent accounts: the child receiving the import.' }),
        avatarId: int({ minimum: 1, maximum: 16 }),
        mode: str({ enum: ['sanatan', 'satsang'] }),
        sparks: { type: 'array', maxItems: 200, items: obj({ txId: str({ format: 'uuid' }), amount: int({ minimum: 1 }), reason: str({ example: 'puzzle' }), at: str({ format: 'date-time' }) }, ['txId', 'amount', 'reason', 'at']) },
        purchases: { type: 'array', maxItems: 200, items: obj({ txId: str({ format: 'uuid' }), itemId: str(), sparks: int({ minimum: 0 }), at: str({ format: 'date-time' }) }, ['txId', 'itemId', 'sparks', 'at']) },
        scores: { type: 'array', maxItems: 200, items: obj({ txId: str({ format: 'uuid' }), game: str({ example: 'quiz' }), itemId: str({ nullable: true }), score: int({ minimum: 0 }), at: str({ format: 'date-time' }) }, ['txId', 'game', 'score', 'at']) },
        progress: { type: 'array', maxItems: 200, items: obj({ txId: str({ format: 'uuid' }), area: str({ example: 'learn' }), itemId: str(), value: int({ minimum: 0 }), at: str({ format: 'date-time' }) }, ['txId', 'area', 'itemId', 'value', 'at']) },
      })),
      responses: {
        200: ok('Stored (or already stored)', obj({
          profileId: int(), firstImport: bool(), imported: int(), rejected: int({ description: 'Sparks entries refused by the rules above' }), duplicates: int(),
          credited: obj({ sparks: int({ description: 'Explore Sparks credited to the ledger by this call' }) }),
          pending: obj({ sparks: int({ description: 'Sum of Explore Sparks still pending (normally 0)' }), purchases: int(), scores: int(), progress: int() }),
        })),
        ...errors(400, 401, 403, 404, 409),
      },
    }) },
    '/me/referral': { get: op('Referrals', 'My referral code (account level), how many friends used it (no names), and the code this account used', {
      description: 'The code is 6 characters without 0 / O / 1 / I. counts.waitingForFirstQuiz: friends who still have to finish their first full quiz before the referrer\u2019s Sparks are earned. canApply: this account may still enter a friend\u2019s code (none used yet, within windowHours of creating the account). Sparks are reserved here and credited by the Sparks ledger in Milestone 2.',
      security: user,
      responses: { 200: ok('Referral', ref('ReferralView')), ...errors(401) },
    }) },
    '/me/referral/apply': { post: op('Referrals', 'Apply a friend\u2019s referral code: +25 Sparks reserved for the new user at once; the friend gets +50 after the new user\u2019s first full quiz', {
      description: 'Once per account, within the window (default 48 h after creating the account). A parent account applies it from the parent area. Errors: 400 `INVALID_CODE`, 400 `SELF_REFERRAL` (own code or the same mailbox), 409 `ALREADY_APPLIED` (this account, or a code already used on this device), 403 `WINDOW_EXPIRED`, 409 `REFERRER_LIMIT`, 403 `PARENT_MODE_REQUIRED`. Amounts and limits: Admin Panel (app_settings).',
      security: user,
      requestBody: body(obj({ code: str({ example: 'K7P2QX' }), deviceId: str({ description: 'Optional random install id of the app (not a hardware id); stored only as an HMAC, to refuse a second referral from the same phone.' }) }, ['code'])),
      responses: { 200: ok('Applied', obj({ applied: obj({ id: int(), sparks: int(), status: str({ enum: ['credited', 'reserved'], description: 'credited = in the ledger now; reserved = the account has no profile yet' }) }), referral: ref('ReferralView') })), ...errors(400, 401, 403, 409, 429) },
    }) },
    '/me/password': { post: op('Account', 'Change the password; every other device is logged out, this one stays logged in', {
      description: 'newPassword: 8–72 characters with a letter and a number. Every earlier access token stops working; use the returned one (the refresh token '
        + 'of this device stays valid). Errors: 401 `INVALID_CREDENTIALS` (current password wrong), 400 `VALIDATION_ERROR`, 403 `PARENT_MODE_REQUIRED` (a parent account while a child plays).',
      security: user, requestBody: body(obj({ currentPassword: str(), newPassword: str() }, ['currentPassword', 'newPassword'])),
      responses: { 200: ok('Changed', obj({ accessToken: str(), activeProfileId: int({ nullable: true }), otherSessionsEnded: int() })), ...errors(400, 401, 403, 429) } }) },
    '/me/settings': { patch: op('Account', 'Language, path (mode) and/or country for whoever is playing', {
      description: 'Independent: language (app language) → the account and its profile; contentLanguage, mode and country → its profile. Parent area: language → the account (contentLanguage, mode or country: 400 `NO_ACTIVE_PROFILE`). '
        + 'A parent’s child: 403 `PARENT_MODE_REQUIRED` (the parent sets a child’s path, language and country with PATCH /profiles/{id} from the parent area).',
      security: user, requestBody: body(obj({ language: str({ enum: ['en', 'gu'] }), contentLanguage: str({ enum: ['en', 'gu'] }), mode: str({ enum: ['sanatan', 'satsang'], nullable: true }), country: ref('CountryCode') }), false),
      responses: { 200: ok('Updated', obj({ account: ref('Account'), profile: { ...ref('Profile'), nullable: true } })), ...errors(400, 401, 403) } }) },

    '/profiles': {
      get: op('Profiles', 'List the account’s profiles', { security: user, responses: { 200: ok('Profiles'), ...errors(401) } }),
      post: op('Profiles', 'Add a child profile (parent accounts, parent area; recorded parental consent)', {
        description: 'From the parent area no PIN is needed (a PIN sent anyway is checked). The first child can be added before the Parent PIN exists; later children need it (409 `PIN_NOT_SET`). From a child’s session: 403 `PARENT_MODE_REQUIRED`. The response carries the server’s age group.',
        security: user, requestBody: body(obj({ pin: str(), username: str(), avatarId: int(), dob: str({ format: 'date' }), language: str({ enum: ['en', 'gu'] }), contentLanguage: str({ enum: ['en', 'gu'] }), mode: str({ enum: ['sanatan', 'satsang'] }), country: ref('CountryCode'), parentalConsent: { type: 'boolean', enum: [true] } }, ['username', 'avatarId', 'dob', 'parentalConsent'])),
        responses: { 201: ok('Created', obj({ profile: ref('Profile') })), ...errors(400, 401, 403, 409, 429) } }),
    },
    '/profiles/{id}': {
      patch: op('Profiles', 'Change username, avatar, app / content language, mode or country', {
        description: 'Parent area: any own child, no PIN. A parent session playing as one child editing a sibling: PIN required. The active profile itself: an adult changes avatar / language / mode / country; a parent’s child only its avatar (language, contentLanguage, mode or country without the PIN: 403 `PIN_REQUIRED`; username: 403 `USERNAME_PARENT_ONLY`). Username errors: 400 `USERNAME_*`.',
        security: user, parameters: [idParam], requestBody: body(obj({ username: str(), avatarId: int(), language: str({ enum: ['en', 'gu'] }), contentLanguage: str({ enum: ['en', 'gu'] }), mode: str({ enum: ['sanatan', 'satsang'], nullable: true }), country: ref('CountryCode'), pin: str() }), false),
        responses: { 200: ok('Updated', obj({ profile: ref('Profile') })), ...errors(400, 401, 403, 404, 429) } }),
      delete: op('Profiles', 'Delete one child profile and all its data with the Parent PIN; the parent account and other children are unaffected', {
        description: 'Parent area only (403 `PARENT_MODE_REQUIRED` while a child plays; 403 `NOT_A_CHILD_PROFILE`). Irreversible. Devices playing as that child are logged out. '
          + 'PIN errors: 401 `PIN_INCORRECT` (details.attemptsLeft), 429 `PIN_LOCKED` (details.retryAfterSeconds).',
        security: user, parameters: [idParam], requestBody: body(obj({ pin: str(), confirm: { type: 'boolean', enum: [true] } }, ['pin', 'confirm'])),
        responses: { 200: ok('Deleted', obj({ deleted: bool(), profileId: int(), sessionsEnded: int() })), ...errors(400, 401, 403, 404, 429) } }),
    },
    '/profiles/{id}/student-status': { put: op('Profiles', 'Answer "Currently enrolled in Loyadham Online Classes (Bals-Balikas or Kishor-Kishori Classes)?" for one profile', {
      description: 'enrolled true → `pending_verification`; enrolled false + interested true → `interested`; enrolled false + interested false → `not_enrolled` (interested missing: 400 `INTERESTED_REQUIRED`). '
        + 'An independent account answers for its own profile; a parent for each own child from the parent area (from a child’s session: `pin` required, else 403 `PARENT_MODE_REQUIRED`). Another account’s profile: 404 `PROFILE_NOT_FOUND`. '
        + 'Once a Full Admin has verified it (`verified`) or confirmed the interest (`interest_confirmed`): 409 `STUDENT_STATUS_LOCKED`. Audited as student.status_set (profile id only).',
      security: user, parameters: [idParam], requestBody: body(obj({ enrolled: bool(), interested: bool(), pin: str({ description: 'Parent PIN; only needed from a child’s session' }) }, ['enrolled'])),
      responses: { 200: ok('Updated', obj({ profile: ref('Profile') })), ...errors(400, 401, 403, 404, 409, 429) } }) },
    '/profiles/{id}/switch': { post: op('Profiles', 'Switch this device to a child profile (Parent PIN required)', {
      security: user, parameters: [idParam], requestBody: body(obj({ pin: str() }, ['pin'])), responses: { 200: ok('New access token for the child profile'), ...errors(401, 403, 404, 429) } }) },
    '/profiles/parent-mode': { post: op('Profiles', 'Leave child mode and return to parent settings (Parent PIN required)', {
      security: user, requestBody: body(obj({ pin: str() }, ['pin'])), responses: { 200: ok('New access token in parent mode'), ...errors(401, 403, 429) } }) },

    '/parent/pin': { post: op('Parent PIN', 'Create the 4-digit Parent PIN (first time, from the parent area; the password is optional and checked if sent)', {
      security: user, requestBody: body(obj({ pin: str(), password: str() }, ['pin'])), responses: { 201: ok('Created'), ...errors(401, 403, 409) } }) },
    '/parent/pin/verify': { post: op('Parent PIN', 'Check the PIN. Five wrong tries lock it for 5 minutes (details.attemptsLeft / details.retryAfterSeconds).', {
      security: user, requestBody: body(obj({ pin: str() }, ['pin'])), responses: { 200: ok('Correct'), ...errors(401, 409, 429) } }) },
    '/parent/pin/change': { post: op('Parent PIN', 'Change the PIN with the current one (the parent stays logged in)', {
      security: user, requestBody: body(obj({ currentPin: str(), newPin: str() }, ['currentPin', 'newPin'])), responses: { 200: ok('Changed'), ...errors(400, 401, 409, 429) } }) },
    '/parent/pin/reset': { post: op('Parent PIN', 'Forgot the PIN: set a new one with the account password (also clears a lock; the parent stays logged in)', {
      security: user, requestBody: body(obj({ password: str(), newPin: str() }, ['password', 'newPin'])), responses: { 200: ok('Reset'), ...errors(401) } }) },

    '/profiles/{id}/sparks': { get: op('Sparks', 'Sparks of one playable profile: balance, lifetimeEarned, lifetimeSpent, pending', {
      description: 'Own profile (independent account), or a child from the parent area. From a child’s session only that child (a sibling → 403 PARENT_MODE_REQUIRED). Another account’s profile → 404. Sparks are per profile, never pooled across a parent account; the server is authoritative.',
      security: user, parameters: [idParam],
      responses: { 200: ok('Balance', { allOf: [obj({ profileId: int() }), ref('SparksBalance')] }), ...errors(401, 403, 404) } }) },
    '/profiles/{id}/sparks/history': { get: op('Sparks', 'Sparks history of one playable profile, newest first (paged)', {
      description: 'Same access rules as GET /profiles/{id}/sparks. Admin notes and admin ids are not included.',
      security: user, parameters: [idParam, ...pageParams, sparksStatusParam],
      responses: { 200: ok('History', obj({ profileId: int(), page: int(), pageSize: int(), total: int(), items: { type: 'array', items: ref('SparksTransaction') } })), ...errors(400, 401, 403, 404) } }) },
    '/profiles/{id}/spin': {
      get: op('Home', 'Daily Spark Spin status of one profile: available, nextAvailableAt, the wheel segments', {
        description: 'Available 24 hours after this profile’s LAST successful spin (rolling, not calendar); an unclaimed spin never expires. Server time only. Same access rules as GET /profiles/{id}/sparks.',
        security: user, parameters: [idParam], responses: { 200: ok('Status', ref('SpinStatus')), ...errors(401, 403, 404) } }),
      post: op('Home', 'Spin: the server picks the segment (weighted) and credits the Sparks (ledger type daily_spin)', {
        description: 'Only the profile that is playing on this device (the session’s active profile), else 403 PROFILE_NOT_ACTIVE. Not available yet → 409 SPIN_NOT_AVAILABLE with details { nextAvailableAt }. The same transactionId again → 200 with the first result (duplicate: true); used for another Sparks transaction → 409 TRANSACTION_ID_CONFLICT.',
        security: user, parameters: [idParam], requestBody: body(obj({ transactionId: str({ maxLength: 64, description: 'Unique id from the app (UUID); a retry with the same id is processed once' }) }, ['transactionId'])),
        responses: { 201: ok('Spun', ref('SpinResult')), 200: ok('Already spun with this transactionId', ref('SpinResult')), ...errors(400, 401, 403, 404, 409) } }),
    },
    '/spin/winners/today': { get: op('Home', "Daily Spin: today's top winners (usernames only, public)", {
      description: 'Usernames of the profiles whose Daily Spin today (game day America/New_York, DST-aware, same as streaks) landed on the highest reward of the current wheel (topReward), newest first, each profile once, at most 5. Usernames only: never ids, names, ages, avatars or emails. Leaves out deleted profiles, accounts with a pending deletion request and usernames that fail the blocked-words check. No login needed (Explore mode too). Cached 60 s (Cache-Control: public, max-age=60); rate limited per IP. When switched off (SPIN_WINNERS_ENABLED / Admin Panel toggle) winners is [].',
      responses: { 200: ok('Winners', obj({ topReward: int(), winners: { type: 'array', maxItems: 5, items: str({ description: 'username' }) } })), ...errors(429) } }) },
    '/profiles/{id}/streak': { get: op('Home', 'Streak Bonus of one profile: currentStreak, unclaimed, lastActiveDay (America/New_York game days)', {
      description: 'Read only. A streak whose last counted day is before yesterday is broken: it reads 0 / 0 and the unclaimed bonus is lost. Same access rules as GET /profiles/{id}/sparks.',
      security: user, parameters: [idParam], responses: { 200: ok('Streak', ref('StreakView')), ...errors(401, 403, 404) } }) },
    '/profiles/{id}/streak/check-in': { post: op('Home', 'The app was opened: count today (once per game day) for the Streak Bonus', {
      description: 'Consecutive game days (America/New_York, DST-aware) add 1; a missed day restarts at 1 and loses the unclaimed bonus. Each counted day adds that day’s amount to the unclaimed bonus. Reaching a milestone day (30, 100, 365 by default) also credits its Sparks at once, once per profile ever. The activity heartbeat (POST /profiles/activity) counts the active profile too. Only the playing profile (403 PROFILE_NOT_ACTIVE).',
      security: user, parameters: [idParam],
      responses: { 200: ok('Counted (or already counted today)', { allOf: [obj({ counted: bool(), added: int(), lost: int(), milestoneAwarded: ref('StreakMilestoneAwarded') }), ref('StreakView')] }), ...errors(401, 403, 404) } }) },
    '/profiles/{id}/streak/claim': { post: op('Home', 'Claim the unclaimed Streak Bonus (ledger type streak); resets only the unclaimed amount, never the streak', {
      description: 'Counts today first. Nothing to claim → 409 NOTHING_TO_CLAIM. The same transactionId again → 200 with the first result (duplicate: true). Only the playing profile (403 PROFILE_NOT_ACTIVE).',
      security: user, parameters: [idParam], requestBody: body(obj({ transactionId: str({ maxLength: 64, description: 'Unique id from the app (UUID); a retry with the same id is processed once' }) }, ['transactionId'])),
      responses: { 201: ok('Claimed', { allOf: [obj({ duplicate: bool(), claimed: int(), transactionId: str(), balance: ref('SparksBalance'), milestoneAwarded: ref('StreakMilestoneAwarded') }), ref('StreakView')] }), 200: ok('Already claimed with this transactionId'), ...errors(400, 401, 403, 404, 409) } }) },
    '/profiles/{id}/streak/milestones/{day}/seen': { post: op('Home', 'The app showed the celebration of a streak milestone (clears milestoneCelebrationPending)', {
      description: 'For every paid milestone, however it was paid (check-in, claim, heartbeat): call it after showing the celebration. Safe to repeat. A day this profile never reached → 404 MILESTONE_NOT_REACHED. Only the playing profile (403 PROFILE_NOT_ACTIVE).',
      security: user, parameters: [idParam, { name: 'day', in: 'path', required: true, schema: int({ minimum: 2, maximum: 3650 }) }],
      responses: { 200: ok('Streak', ref('StreakView')), ...errors(400, 401, 403, 404) } }) },
    // ---- Dress Up (Milestone 2, chunk 2.5A, contract 6.1) ----
    '/dressup/idols': { get: op('Dress Up', 'The Dress Up catalogue: active idols → categories in layer order → active items (public)', {
      description: 'Each item image is a transparent PNG of exactly the idol canvas size, already aligned: stack the base and one item per category in layer order at (0,0) + offset. Download each file once and cache it offline by id + version. catalogVersion changes whenever anything here changes.',
      responses: { 200: ok('Catalogue', obj({ catalogVersion: str(), idols: { type: 'array', items: ref('DressUpIdol') } })) } }) },
    '/profiles/{id}/dressup': { get: op('Dress Up', "A profile's owned items and saved Shangars (own profile; a parent sees each child from the parent area)", {
      description: 'ownedItemIds = purchased + every active free item; purchasedItemIds = bought with Sparks (permanent, even if the item is later deactivated). Never pooled across a parent account.',
      security: user, parameters: [idParam],
      responses: { 200: ok('Dress Up state', obj({ profileId: int(), sparks: int(), ownedItemIds: { type: 'array', items: int() }, purchasedItemIds: { type: 'array', items: int() }, shangars: { type: 'array', items: ref('Shangar') }, maxShangars: int() })), ...errors(401, 403, 404) } }) },
    '/profiles/{id}/dressup/items/{itemId}/buy': { post: op('Dress Up', "Buy an item with this profile's Sparks (ledger type purchase, reference dressup_item:<id>)", {
      description: 'Only the playing profile (403 PROFILE_NOT_ACTIVE). Same transactionId again → 200 with the first result (duplicate: true). 409 ALREADY_OWNED (bought before, or a free item), INSUFFICIENT_SPARKS { balance, needed }, ITEM_UNAVAILABLE (inactive), CATEGORY_LOCKED, TRANSACTION_ID_CONFLICT; 404 ITEM_NOT_FOUND.',
      security: user, parameters: [idParam, { name: 'itemId', in: 'path', required: true, schema: int() }],
      requestBody: body(obj({ transactionId: str({ maxLength: 64, description: 'Unique id from the app (UUID); a retry with the same id is processed once' }) }, ['transactionId'])),
      responses: { 201: ok('Bought', obj({ duplicate: bool(), profileId: int(), itemId: int(), pricePaid: int(), acquiredAt: str(), transaction: obj({ id: int(), transactionId: str(), amount: int(), type: str(), status: str(), reference: str() }), balance: obj({ balance: int(), lifetimeEarned: int(), lifetimeSpent: int(), pending: int() }) })), 200: ok('Already bought with this transactionId'), ...errors(400, 401, 403, 404, 409) } }) },
    '/profiles/{id}/dressup/shangars': { post: op('Dress Up', 'Save a look (Shangar): one idol, at most one item per category', {
      description: 'Only the playing profile. Every item must be an active item of that idol and category (400 CATEGORY_NOT_FOUND / ITEM_CATEGORY_MISMATCH, 409 ITEM_UNAVAILABLE) and owned or free (403 ITEM_NOT_OWNED { itemIds }), not in a locked category (409 CATEGORY_LOCKED). Thakorji Shangar items (catalog keys) are saved with /profiles/{id}/dressup/thakorji-shangar/looks instead. At most 50 per profile, Thakorji Shangar looks included (409 SHANGAR_LIMIT). 404 IDOL_NOT_FOUND. Optional name: trimmed, ≤ 40 characters, "" or null = unnamed; 400 SHANGAR_NAME_BLOCKED when it contains a blocked word.',
      security: user, parameters: [idParam],
      requestBody: body(obj({ name: str({ nullable: true, maxLength: 40, example: 'Janmashtami look' }), idol: str({ example: 'krishna' }), items: { type: 'object', additionalProperties: int(), minProperties: 1, example: { upper_wear: 12, flute: 40 } } }, ['idol', 'items'])),
      responses: { 201: ok('Saved', obj({ shangar: ref('Shangar') })), ...errors(400, 401, 403, 404, 409) } }) },
    '/profiles/{id}/dressup/shangars/{shangarId}': {
      patch: op('Dress Up', 'Rename a saved Shangar (only the playing profile)', {
        description: 'name: trimmed, ≤ 40 characters; null or "" clears it. 400 SHANGAR_NAME_BLOCKED (blocked word) / VALIDATION_ERROR, 404 SHANGAR_NOT_FOUND.',
        security: user, parameters: [idParam, { name: 'shangarId', in: 'path', required: true, schema: int() }],
        requestBody: body(obj({ name: str({ nullable: true, maxLength: 40, example: 'Janmashtami look' }) }, ['name'])),
        responses: { 200: ok('Renamed', obj({ shangar: ref('Shangar') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Dress Up', 'Delete a saved Shangar (only the playing profile; 404 SHANGAR_NOT_FOUND)', {
      security: user, parameters: [idParam, { name: 'shangarId', in: 'path', required: true, schema: int() }],
      responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404) } }) },
    '/news': { get: op('Home', 'News & Updates: active items whose publish date has passed, pinned first, then newest first (public)', {
      description: 'English and Gujarati texts; gu is null when not written (show English).',
      parameters: [{ name: 'page', in: 'query', schema: int({ minimum: 1, default: 1 }) }, { name: 'pageSize', in: 'query', schema: int({ minimum: 1, maximum: 50, default: 20 }) }],
      responses: { 200: ok('News', obj({ page: int(), pageSize: int(), total: int(), items: { type: 'array', items: ref('News') } })), ...errors(400) } }) },
    '/feedback': { post: op('Home', 'Send feedback (bug | idea | other) for one of the account’s playable profiles', {
      description: 'Own profile, or a child from the parent area or that child’s own session (a sibling → 403 PARENT_MODE_REQUIRED). Rate limited: 5 per hour and 20 per day per account, plus per IP → 429 FEEDBACK_RATE_LIMITED.',
      security: user,
      requestBody: body(obj({ profileId: int(), category: str({ enum: ['bug', 'idea', 'other'] }), message: str({ minLength: 1, maxLength: 1000 }), appVersion: str({ maxLength: 32 }), device: str({ maxLength: 100 }) }, ['profileId', 'category', 'message'])),
      responses: { 201: ok('Received', obj({ id: int(), received: bool() })), ...errors(400, 401, 403, 404, 429) } }) },
    '/profiles/activity': { post: op('Profiles', 'Older heartbeat (1–300 s added to today; also counts today for the active profile’s Streak Bonus). The app uses POST /me/activity/heartbeat.', {
      security: user, requestBody: body(obj({ seconds: int({ minimum: 1, maximum: 300 }) }, ['seconds'])), responses: { 200: ok('ok'), ...errors(400, 401, 403) } }) },
    '/parent/report': { get: op('Parent PIN', 'Parent report: daily time and activity per child (parent mode only); each child also carries studentStatus, studentSparksReserved and its own sparks { balance, lifetimeEarned, lifetimeSpent, pending }', {
      security: user, parameters: [{ name: 'profileId', in: 'query', schema: int() }, { name: 'days', in: 'query', schema: int({ minimum: 1, maximum: 90, default: 7 }) }], responses: { 200: ok('Report'), ...errors(401, 403, 404) } }) },

    '/admin/auth/login': { post: op('Admin Auth', 'Step 1: email + password. With a deviceToken of one of this admin’s live trusted devices → logged in at once (step "done", no code; audited as admin.login_success { method: trusted_device }). Otherwise a 6-digit code is emailed (subject "Use <CODE> to sign in to Satsang Spark Admin", valid 10 minutes) and a single-use challenge token (10 minutes) is returned (step "email_otp"); deviceTokenInvalid: true when a deviceToken was sent but is not trusted (any more), so the panel can forget it. rememberMe (default false) is carried to verify-otp. Every completed sign-in emails all active Full Admins "Satsang Spark Admin – new sign-in" in the background (at most once per admin per 10 minutes). Wrong email or password: the same 401 INVALID_CREDENTIALS. 5 failures (password or code) lock the admin for 15 minutes: 429 ADMIN_LOCKED.', {
      requestBody: body(obj({ email: str(), password: str(), deviceToken: str({ description: 'From an earlier verify-otp with trustDevice: true' }), rememberMe: bool() }, ['email', 'password'])),
      responses: { 200: ok('Code emailed (step email_otp) or logged in on a trusted device (step done)', { oneOf: [obj({ step: str({ enum: ['email_otp'] }), challengeToken: str(), expiresInSeconds: int({ example: 600 }), resendAfterSeconds: int({ example: 60 }), deviceTokenInvalid: bool() }), ref('AdminLoginDone')] }), ...errors(400, 401, 429), 503: { description: 'EMAIL_FAILED: the code could not be sent', content: json(ref('Error')) } } }) },
    '/admin/auth/verify-otp': { post: op('Admin Auth', 'Step 2: the emailed code. Correct → the admin token (the challenge is used up), plus a refreshToken if rememberMe was true on login. trustDevice: true → this browser becomes a trusted device (max 10 per admin; the oldest is revoked) and a new deviceToken is returned once (audited as admin.device_trusted). Audited as admin.login_success { method: otp }. Errors: 401 OTP_INVALID (details.attemptsLeft), 401 OTP_EXPIRED (request a new code or log in again), 429 OTP_LOCKED after 5 wrong tries (log in again), 401 CHALLENGE_INVALID (used, replaced by a newer login, or expired), 429 ADMIN_LOCKED.', {
      requestBody: body(obj({ challengeToken: str(), code: str({ pattern: '^\\d{6}$', example: '123456' }), trustDevice: bool() }, ['challengeToken', 'code'])),
      responses: { 200: ok('Logged in', ref('AdminLoginDone')), ...errors(400, 401, 429) } }) },
    '/admin/auth/resend-otp': { post: op('Admin Auth', 'Email a new code for the same login; the previous code stops working and the 5 tries start again. At most once per 60 seconds (429 RESEND_TOO_SOON, details.retryAfterSeconds) and 5 times per login (429 RESEND_LIMIT). Not after OTP_LOCKED.', {
      requestBody: body(obj({ challengeToken: str() }, ['challengeToken'])),
      responses: { 200: ok('New code emailed', obj({ sent: bool(), expiresInSeconds: int({ example: 600 }), resendAfterSeconds: int({ example: 60 }), resendsLeft: int() })), ...errors(400, 401, 429), 503: { description: 'EMAIL_FAILED', content: json(ref('Error')) } } }) },
    '/admin/auth/invite/{token}': { get: op('Admin Auth', 'Public (rate limited): check an invite link before showing the choose-password page. 404 INVITE_INVALID (unknown, used, replaced or cancelled), 410 INVITE_EXPIRED (older than 48 hours: ask for a new one).', {
      parameters: [{ name: 'token', in: 'path', required: true, schema: str() }], responses: { 200: ok('Valid invite', obj({ email: str(), name: str(), role: str({ enum: ['full_admin', 'content_editor'] }) })), ...errors(404), 410: { description: 'INVITE_EXPIRED', content: json(ref('Error')) } } }) },
    '/admin/auth/accept-invite': { post: op('Admin Auth', 'Public (rate limited): accept an invite by choosing a password (12–72 chars). The admin becomes active and the link stops working; no token is returned: they then log in normally (password + email code). Audited as admin.invite_accepted.', {
      requestBody: body(obj({ token: str(), password: str({ description: '12–72 chars' }) }, ['token', 'password'])),
      responses: { 200: ok('Accepted', obj({ ok: bool(), email: str(), message: str() })), ...errors(400, 404), 410: { description: 'INVITE_EXPIRED', content: json(ref('Error')) } } }) },
    '/admin/auth/me': { get: op('Admin Auth', 'Who am I', { security: admin, responses: { 200: ok('Admin', obj({ admin: ref('Admin') })), ...errors(401) } }) },
    '/admin/auth/refresh': { post: op('Admin Auth', '"Remember me": a new admin token for a refresh token. The refresh token rotates (the old one stops working) and its 30 days start again. Not a new sign-in (no alert email, no audit entry). 401 REFRESH_INVALID when unknown, already used, expired, or after logout / password change / reset / role change / deactivation.', {
      requestBody: body(obj({ refreshToken: str() }, ['refreshToken'])),
      responses: { 200: ok('New tokens', obj({ token: str(), admin: ref('Admin'), refreshToken: str(), refreshExpiresAt: str({ format: 'date-time' }) })), ...errors(400, 401, 429) } }) },
    '/admin/auth/logout': { post: op('Admin Auth', 'End all of this admin’s sessions and revoke their refresh tokens. Trusted devices stay trusted.', { security: admin, responses: { 200: ok('ok'), ...errors(401) } }) },
    '/admin/auth/change-password': { post: op('Admin Auth', 'Change own password (12+ chars); sessions end, refresh tokens and every trusted device are revoked', {
      security: admin, requestBody: body(obj({ currentPassword: str(), newPassword: str() }, ['currentPassword', 'newPassword'])), responses: { 200: ok('ok'), ...errors(400, 401) } }) },

    '/admin/me/devices': { get: op('Admin Auth', 'Your own trusted devices (any role), newest first. Revoked ones are not listed.', { security: admin, responses: { 200: ok('Devices', obj({ devices: { type: 'array', items: ref('TrustedDevice') } })), ...errors(401) } }) },
    '/admin/me/devices/{id}': { delete: op('Admin Auth', 'Revoke one of your own trusted devices (its next login needs the emailed code). 404 DEVICE_NOT_FOUND if not yours or already revoked. Audited as admin.device_revoked { deviceId, reason: self }.', { security: admin, parameters: [idParam], responses: { 200: ok('Revoked', obj({ ok: bool(), revoked: bool() })), ...errors(401, 404) } }) },

    '/admin/admins': {
      get: op('Admin Management', 'List admins (Full Admin) with status active / invited / inactive. fullAdminLimit: max = MAX_FULL_ADMINS (default 3), used = active + invited Full Admins.', { security: admin, responses: { 200: ok('Admins', obj({ admins: { type: 'array', items: ref('ManagedAdmin') }, fullAdminLimit: obj({ max: int({ example: 3 }), used: int() }) })), ...errors(401, 403) } }),
      post: op('Admin Management', 'Invite an admin (Full Admin). Creates them as `invited` (no password, cannot log in) and emails "You\'ve been invited to the Satsang Spark Admin Panel" with a link `<ADMIN_PANEL_URL>/accept-invite?token=…` valid 48 hours. 409 ADMIN_EXISTS if any admin (active, invited or inactive) has this email; 409 FULL_ADMIN_LIMIT when inviting a Full Admin beyond MAX_FULL_ADMINS (active + invited count); 503 EMAIL_FAILED if the email cannot be sent (nothing is created). Audited as admin.invited.', {
        security: admin, requestBody: body(obj({ email: str({ format: 'email' }), name: str({ description: '1–100 chars; used in the email' }), role: str({ enum: ['full_admin', 'content_editor'] }) }, ['email', 'name', 'role'])), responses: { 201: ok('Invited', obj({ admin: ref('ManagedAdmin') })), ...errors(400, 401, 403, 409) } }),
    },
    // ---- Thakorji Shangar (client request, Dec 2026): the app's local Shangar items, by catalog key ----
    '/profiles/{id}/dressup/thakorji-shangar': { get: op('Thakorji Shangar', 'Thakorji Shangar catalogue for this profile: every item by catalog key with price and owned yes/no, categories with their lock', {
      description: 'The artwork is in the app (sprite atlases); the server knows each item by its stable catalog key "<group>:<slug>" (slug of the English name, e.g. top:lotus, scene:mandir; it never depends on the position in the app lists; "None" is never an item, a missing scene = transparent background). Inactive items are listed with active: false (do not offer them; a saved look may still contain one). owned = bought or Free (active). catalogVersion ignores ownership and the balance. Own profile; a parent sees each child from the parent area.',
      security: user, parameters: [idParam],
      responses: { 200: ok('Catalogue', obj({ idol: str({ example: 'thakorji' }), active: bool(), categories: { type: 'array', items: ref('ShangarCategory') }, lockedCategories: { type: 'array', items: str(), example: ['backgrounds'] }, groups: { type: 'array', items: obj({ key: str(), name: obj({ en: str(), gu: str() }), category: str() }) }, items: { type: 'array', items: { allOf: [ref('ShangarItem'), obj({ owned: bool() })] } }, catalogVersion: str(), profileId: int(), sparks: int(), maxShangars: int({ example: 50 }) })), ...errors(401, 403, 404) } }) },
    '/profiles/{id}/dressup/thakorji-shangar/buy': { post: op('Thakorji Shangar', "Buy a Shangar item by catalog key with this profile's Sparks (server-side check and spend; one purchase per item per profile)", {
      description: 'Only the playing profile (403 PROFILE_NOT_ACTIVE). Same transactionId again → 200 with the first result (duplicate: true); a second purchase of the same item (double tap with another id) → 409 ALREADY_OWNED and nothing is charged. 409 ALREADY_OWNED (bought, or Free), INSUFFICIENT_SPARKS, ITEM_UNAVAILABLE (inactive), CATEGORY_LOCKED, TRANSACTION_ID_CONFLICT; 404 ITEM_NOT_FOUND; 400 VALIDATION_ERROR (not a catalog key).',
      security: user, parameters: [idParam], requestBody: body(obj({ catalogKey: str({ pattern: '^[a-z]{1,20}:[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 30, example: 'top:lotus', description: 'Stable key <group>:<slug of the English name>; list in docs/thakorji-shangar-keys.md' }), transactionId: str({ maxLength: 64, description: 'Unique id from the app (UUID); a retry with the same id is processed once' }) }, ['catalogKey', 'transactionId'])),
      responses: { 201: ok('Bought', obj({ duplicate: bool(), catalogKey: str(), profileId: int(), itemId: int(), pricePaid: int(), acquiredAt: str(), transaction: obj({ id: int(), transactionId: str(), amount: int(), type: str(), status: str(), reference: str() }), balance: obj({ balance: int(), lifetimeEarned: int(), lifetimeSpent: int(), pending: int() }) })), 200: ok('Already bought with this transactionId'), ...errors(400, 401, 403, 404, 409) } }) },
    '/profiles/{id}/dressup/thakorji-shangar/looks': {
      get: op('Thakorji Shangar', "This profile's saved Thakorji Shangar looks, newest first", {
        security: user, parameters: [idParam], responses: { 200: ok('Looks', obj({ looks: { type: 'array', items: ref('ShangarLook') } })), ...errors(401, 403, 404) } }),
      post: op('Thakorji Shangar', 'Save a look as a list of catalog keys (only the playing profile)', {
        description: '1–14 keys, at most one per group (400 DUPLICATE_GROUP; Ghagharo + Churidar or Mukut + Kalgi together is fine), each known (400 UNKNOWN_CATALOG_KEY), active (409 ITEM_UNAVAILABLE), not in a locked category (409 CATEGORY_LOCKED { catalogKeys, categories }) and owned or Free (403 ITEM_NOT_OWNED { catalogKeys }). The same limit as the other saved Shangars: 50 per profile counted together (409 SHANGAR_LIMIT). Optional name as for saved Shangars (≤ 40 characters; 400 SHANGAR_NAME_BLOCKED).',
        security: user, parameters: [idParam],
        requestBody: body(obj({ name: str({ nullable: true, maxLength: 40, example: 'Utsav look' }), catalogKeys: { type: 'array', minItems: 1, maxItems: 14, items: str(), example: ['head:lotus', 'kalgi:peacock', 'top:suvarna', 'skirt:ruby', 'lengha:ruby', 'shoes:suvarna'] } }, ['catalogKeys'])),
        responses: { 201: ok('Saved', obj({ look: ref('ShangarLook') })), ...errors(400, 401, 403, 404, 409) } }),
    },
    '/profiles/{id}/dressup/thakorji-shangar/looks/{lookId}': { delete: op('Thakorji Shangar', 'Delete a saved Thakorji Shangar look (only the playing profile; 404 SHANGAR_NOT_FOUND)', {
      security: user, parameters: [idParam, { name: 'lookId', in: 'path', required: true, schema: int() }], responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404) } }) },
    '/admin/admins/{id}': {
      patch: op('Admin Management', 'Rename, change role, deactivate (`active: false`) or reactivate (`active: true`). Role change or deactivation ends their sessions. You cannot change your own role (400 CANNOT_DEMOTE_SELF) or deactivate yourself (400 CANNOT_DEACTIVATE_SELF); at least one active Full Admin must remain (409 LAST_FULL_ADMIN); promoting to Full Admin or reactivating a deactivated Full Admin beyond MAX_FULL_ADMINS: 409 FULL_ADMIN_LIMIT. Role change or deactivation also revokes their refresh tokens and every trusted device. `active` on an invited admin: 409 ADMIN_INVITED. Audited as admin.role_changed { from, to }, admin.deactivated, admin.reactivated. `isActive` is accepted as an older name for `active`.', {
        security: admin, parameters: [idParam], requestBody: body(obj({ name: str(), role: str({ enum: ['full_admin', 'content_editor'] }), active: bool() }), false), responses: { 200: ok('Updated', obj({ admin: ref('ManagedAdmin') })), ...errors(400, 401, 403, 404, 409) } }),
      delete: op('Admin Management', 'Cancel an invite: removes an admin who never accepted it (the link stops working). 409 ADMIN_NOT_INVITED for an admin who has accepted (deactivate them instead). Audited as admin.invite_cancelled.', {
        security: admin, parameters: [idParam], responses: { 200: ok('Cancelled', obj({ ok: bool(), cancelled: bool() })), ...errors(401, 403, 404, 409) } }),
    },
    '/admin/admins/{id}/resend-invite': { post: op('Admin Management', 'Email a new 48-hour invite link (the old link stops working). Only for invited admins (409 ADMIN_NOT_INVITED otherwise); 503 EMAIL_FAILED if the email cannot be sent. Audited as admin.invite_resent.', {
      security: admin, parameters: [idParam], responses: { 200: ok('Resent', obj({ admin: ref('ManagedAdmin') })), ...errors(401, 403, 404, 409) } }) },
    '/admin/admins/{id}/reset-password': { post: op('Admin Management', 'Emergency: set a new password for an admin who has accepted their invite (sessions end; refresh tokens and trusted devices revoked). 409 ADMIN_INVITED for an invited admin.', {
      security: admin, parameters: [idParam], requestBody: body(obj({ newPassword: str({ description: '12–72 chars' }) }, ['newPassword'])), responses: { 200: ok('ok'), ...errors(400, 401, 403, 404, 409) } }) },

    '/admin/admins/{id}/devices': {
      get: op('Admin Management', 'An admin’s trusted devices (Full Admin)', { security: admin, parameters: [idParam], responses: { 200: ok('Devices', obj({ devices: { type: 'array', items: ref('TrustedDevice') } })), ...errors(401, 403, 404) } }),
      delete: op('Admin Management', 'Revoke all of an admin’s trusted devices (Full Admin); revoked = how many. Audited as admin.device_revoked { all: true, count, reason: full_admin }.', { security: admin, parameters: [idParam], responses: { 200: ok('Revoked', obj({ ok: bool(), revoked: int() })), ...errors(401, 403, 404) } }),
    },
    '/admin/admins/{id}/devices/{deviceId}': { delete: op('Admin Management', 'Revoke one trusted device of an admin (Full Admin). 404 DEVICE_NOT_FOUND. Audited as admin.device_revoked { deviceId, reason: full_admin }.', {
      security: admin, parameters: [idParam, { name: 'deviceId', in: 'path', required: true, schema: int() }], responses: { 200: ok('Revoked', obj({ ok: bool(), revoked: bool() })), ...errors(401, 403, 404) } }) },

    '/admin/users': { get: op('Admin Users', 'The Users table (Full Admin): one row per playable profile, grouped by account, with filters and sorting', {
      description: 'View only: there is no POST here; app accounts are created only in the app. '
        + 'Rows come in families: first the account row (an adult with its own profile, or a parent account, which has no profile: profileId null), then each child profile as its own row (accountType child, parentAccountId set, email = the parent\'s email with isParentEmail true, name null). '
        + 'Filters (q on name/username/email, country, ageGroup, accountType, classStatus, studentStatus) match single rows; a family is listed when any of its rows matches, its account row always first (matched: false when only a child matched; the panel greys it) and only the matching children after it. '
        + '`sort` orders families by their account row (empty values last) and children inside a family by the same column. page, pageSize and totalAccounts count families. '
        + '`classStatus`: verified; pending_verification; interested (+ interest_confirmed); not_enrolled (+ not_asked). The older `studentStatus` (one StudentStatus or a comma list, e.g. `pending_verification,interested`) still works and combines with the rest. '
        + 'dob (YYYY-MM-DD) is returned here only: Full Admin; the app API never returns an account DOB. `countries` lists every country present on a profile (for the filter dropdown).',
      security: admin, parameters: [
        { name: 'q', in: 'query', schema: str(), description: 'Name, username or email (contains, case-insensitive)' },
        { name: 'country', in: 'query', schema: str({ example: 'IN' }) },
        { name: 'ageGroup', in: 'query', schema: str({ enum: AGE_GROUP_KEYS }), description: 'Age group key' },
        { name: 'accountType', in: 'query', schema: str({ enum: ['adult', 'parent', 'child'] }) },
        { name: 'classStatus', in: 'query', schema: str({ enum: ['all', 'verified', 'pending_verification', 'interested', 'not_enrolled'] }) },
        { name: 'studentStatus', in: 'query', schema: str({ example: 'pending_verification,interested' }), description: 'Older filter: one StudentStatus or a comma list of them' },
        { name: 'joinedSince', in: 'query', schema: str({ format: 'date-time' }), description: 'Accounts created at or after this instant (account rows only); the dashboard sends totals.todayStartsAt' },
        { name: 'sort', in: 'query', schema: str({ enum: ['name', 'username', 'accountType', 'country', 'dob', 'ageGroup', 'email', 'joined', 'sparks'] }), description: 'Default joined. sparks: by sparksBalance (parent account rows have none, so parent families come last; their children are ordered inside)' },
        { name: 'order', in: 'query', schema: str({ enum: ['asc', 'desc'] }), description: 'Default desc for joined and sparks, asc otherwise' },
        { name: 'page', in: 'query', schema: int() }, { name: 'pageSize', in: 'query', schema: int({ description: 'Families per page (max 100)' }) }],
      responses: { 200: ok('Page of families', obj({ page: int(), pageSize: int(), sort: str(), order: str(), totalAccounts: int(), totalRows: int({ description: 'Rows matching the filters themselves (greyed parent rows not counted); equals the dashboard card for the same filter' }), countries: { type: 'array', items: str() }, rows: { type: 'array', items: obj({
        accountId: int(), parentAccountId: int({ nullable: true }), profileId: int({ nullable: true }), accountType: str({ enum: ['adult', 'parent', 'child'] }), isChild: bool(),
        name: str({ nullable: true, description: 'Account owner first + last name; null on child rows' }), username: str({ nullable: true }), country: str({ nullable: true }),
        dob: str({ format: 'date', nullable: true }), ageGroup: str({ nullable: true, description: 'Label' }), ageGroupKey: str({ nullable: true }), ageGroupOverridden: bool(),
        email: str(), isParentEmail: bool(), studentStatus: { ...ref('StudentStatus'), nullable: true }, emailVerified: bool(),
        joined: str({ format: 'date-time' }), createdAt: str({ format: 'date-time' }),
        sparksBalance: int({ nullable: true, description: 'Sparks balance of the playable profile (0 before its first Sparks); null on a parent account row (no profile of its own)' }),
        matched: bool() }) } })), ...errors(400, 401, 403) } }) },
    '/admin/users/export.csv': { get: op('Admin Users', 'Export the Users table as CSV (Full Admin)', {
      description: 'The same rows as GET /admin/users for the same filters and sort (q, country, ageGroup, accountType, classStatus, studentStatus, joinedSince, sort, order), every family (no pages): account row first, then its matching children. '
        + 'Columns, in the panel’s order: Name, Username, Account type, Country (name), DOB (YYYY-MM-DD), Age group, Email (a child row has the parent’s email), Class status, Joined (DASHBOARD_TIMEZONE, "YYYY-MM-DD HH:MM"), then Account ID, Profile ID, Parent account ID so families stay linked. '
        + 'UTF-8 with a BOM (Gujarati opens correctly in Excel), RFC 4180 quoting, CRLF line ends; text starting with = + - @ gets a leading apostrophe so it never runs as a formula. '
        + 'File name satsang-spark-users-YYYY-MM-DD.csv. Audited as users.exported { count, filters }.',
      security: admin, parameters: ['q', 'country', 'ageGroup', 'accountType', 'classStatus', 'studentStatus', 'joinedSince', 'sort', 'order'].map((name) => ({ name, in: 'query', schema: str(), description: 'As GET /admin/users' })),
      responses: { 200: { description: 'CSV file', content: { 'text/csv': { schema: str() } } }, ...errors(400, 401, 403) } }) },
    '/export/sheet': { get: op('Export', 'The Users table for the Google Sheet (server-to-server, X-Export-Key)', {
      description: 'For the Admin Panel repo’s docs/google-sheet/Code.gs (setup: docs/google-sheet/SETUP.md there). Send header X-Export-Key = SHEET_EXPORT_KEY (compared in constant time). 404 when SHEET_EXPORT_KEY is empty (export off); 401 EXPORT_KEY_INVALID for a missing or wrong key; 429 after 30 calls per hour. No CORS (browser pages cannot read it); no admin token. '
        + 'Every family, newest first, the same columns as the CSV export: columns[] gives key, label and type (string | date | datetime | number); each row is an array in that order (null = empty). joined is ISO UTC, dob YYYY-MM-DD. Nothing else is returned (no hashes, tokens, phone or gender). Audited as sheet.export { count }.',
      parameters: [{ name: 'X-Export-Key', in: 'header', required: true, schema: str() }],
      responses: { 200: ok('Rows', obj({ generatedAt: str({ format: 'date-time' }), columns: { type: 'array', items: obj({ key: str(), label: str(), type: str({ enum: ['string', 'date', 'datetime', 'number'] }) }) },
        rows: { type: 'array', items: { type: 'array', items: { nullable: true } } } })), ...errors(401, 404, 429) } }) },
    '/admin/users/{accountId}': { get: op('Admin Users', 'The "View" page: one account with all its profiles (logged in the audit log as user.viewed)', {
      security: admin, parameters: [{ name: 'accountId', in: 'path', required: true, schema: int() }],
      responses: { 200: ok('Account detail', obj({
        account: obj({ id: int(), email: str(), accountType: str({ enum: ['adult', 'parent'] }), phone: str({ nullable: true }), language: str({ enum: ['en', 'gu'] }),
          firstName: str({ nullable: true, description: 'Private: this detail page only' }), lastName: str({ nullable: true }), gender: str({ enum: ['male', 'female', 'prefer_not_to_say'], nullable: true }),
          emailVerified: bool(), emailVerifiedAt: str({ nullable: true, description: 'UTC' }), parentPinSet: bool(),
          privacyPolicyVersion: str({ nullable: true }), consentAcceptedAt: str({ nullable: true, description: 'UTC' }), createdAt: str({ description: 'UTC' }) }),
        profiles: { type: 'array', items: obj({ id: int(), username: str(), avatarId: int(), avatarKey: str(), dob: str({ format: 'date' }), age: int(),
          ageGroup: ref('AgeGroup'), ageGroupOverridden: bool(), isChild: bool(), language: str({ enum: ['en', 'gu'] }),
          mode: str({ enum: ['sanatan', 'satsang'], nullable: true }), createdAt: str({ description: 'UTC' }),
          studentStatus: ref('StudentStatus'), studentStatusUpdatedAt: str({ format: 'date-time', nullable: true, description: 'UTC; last change by the user or an admin' }),
          studentVerifiedBy: int({ nullable: true, description: 'admins.id of the Full Admin who last verified / confirmed (cleared by reset)' }),
          studentVerifiedByName: str({ nullable: true, description: 'That admin’s name (or email when no name is set); null when studentVerifiedBy is null' }),
          studentVerifiedAt: str({ format: 'date-time', nullable: true, description: 'UTC' }),
          studentSparksAwarded: int({ description: 'Total Sparks given for the student status (kept after a reset)' }) }) },
      })), ...errors(401, 403, 404) } }),
      delete: op('Admin Users', 'Permanently delete an account and all its profiles (for a parent: the parent account and every child profile). Ends the user’s sessions and emails the owner (the parent) a deletion confirmation. A completed deletion entry (source admin) keeps the email and username for RETAINED_EMAIL_DAYS. Reason is required and audited as user.deleted.', {
        security: admin, parameters: [{ name: 'accountId', in: 'path', required: true, schema: int() }],
        requestBody: body(obj({ confirm: { type: 'boolean', enum: [true] }, reason: str({ description: '3–200 chars' }) }, ['confirm', 'reason'])),
        responses: { 200: ok('Deleted', obj({ deleted: bool(), accountId: int(), profilesDeleted: int() })), ...errors(400, 401, 403, 404) } }) },
    '/admin/users/profiles/{id}': { delete: op('Admin Users', 'Delete ONE child profile (Full Admin)', {
      description: 'Removes only that child profile and its own data: progress, daily activity, Explore imports, student status and its reserved Sparks rewards. The parent account and every other child keep their accounts, progress and Sparks. Devices playing as that child are logged out. '
        + 'A completed deletion entry (target child_profile, source admin) keeps the child’s username and the parent’s email for RETAINED_EMAIL_DAYS. Audited as child.deleted with { profileId, parentAccountId, requestId, reason }. '
        + 'An adult’s own profile: 409 NOT_A_CHILD_PROFILE (delete the account instead).',
      security: admin, parameters: [idParam],
      requestBody: body(obj({ confirm: { type: 'boolean', enum: [true] }, reason: str({ description: '3–200 chars' }) }, ['confirm', 'reason'])),
      responses: { 200: ok('Deleted', obj({ deleted: bool(), profileId: int(), parentAccountId: int(), sessionsEnded: int() })), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/users/profiles/{id}/age-group': { patch: op('Admin Users', 'Manually set an age group (or null to go back to the DOB-derived group). Reason is required and audited.', {
      security: admin, parameters: [idParam], requestBody: body(obj({ ageGroup: { ...ref('AgeGroup'), nullable: true }, reason: str() }, ['ageGroup', 'reason'])), responses: { 200: ok('Updated'), ...errors(400, 401, 403, 404) } }) },

    '/admin/profiles/{id}/student-status': { post: op('Admin Users', 'Verify / reject an enrolment, confirm an interest, or reset a profile’s student status (Full Admin)', {
      description: '`verify`: pending_verification → verified, +STUDENT_VERIFIED_SPARKS (default 10). `confirm_interest`: interested → interest_confirmed, +STUDENT_INTEREST_SPARKS (default 5). `reject`: pending_verification → not_enrolled, no Sparks. `reset`: any status except not_asked → not_asked; Sparks already given are not taken back. '
        + 'Any other combination: 409 `INVALID_STUDENT_TRANSITION`. Sparks go to this exact profile (a child’s go to the child), are reserved until the Milestone 2 Sparks ledger credits them, and each reward is given at most once per profile: after a reset, verifying again answers sparksAwarded 0. '
        + 'Content Editor: 403 `ROLE_FORBIDDEN`. Audited as student.verified / student.rejected / student.interest_confirmed / student.reset with the profile id only.',
      security: admin, parameters: [idParam], requestBody: body(obj({ action: str({ enum: ['verify', 'reject', 'confirm_interest', 'reset'] }) }, ['action'])),
      responses: { 200: ok('Updated', obj({ profileId: int(), studentStatus: ref('StudentStatus'), previousStatus: ref('StudentStatus'),
        sparksAwarded: int({ description: 'Sparks given by this action (0 for reject / reset, or when this reward was already given)' }),
        studentSparksAwarded: int({ description: 'The profile’s total student-status Sparks' }) })), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/blocked-words': {
      get: op('Admin Moderation', 'Username moderation list (Full Admin and Content Editor)', { security: admin, responses: { 200: ok('Words'), ...errors(401, 403) } }),
      post: op('Admin Moderation', 'Add a blocked or reserved word (English, Gujarati script, or transliteration)', {
        security: admin, requestBody: body(obj({ word: str(), kind: str({ enum: ['blocked', 'reserved'] }) }, ['word'])), responses: { 201: ok('Added'), ...errors(400, 401, 403, 409) } }),
    },
    '/admin/blocked-words/{id}': { delete: op('Admin Moderation', 'Remove a word', { security: admin, parameters: [idParam], responses: { 200: ok('Removed'), ...errors(401, 403, 404) } }) },

    '/admin/dashboard': { get: op('Admin Dashboard', 'Live numbers for the Admin Panel home page (Full Admin). "Today" and chart days are calendar days in DASHBOARD_TIMEZONE (default Asia/Kolkata; returned as timeZone). pendingDeletions = deletion requests with status pending. studentsToVerify = profiles with studentStatus pending_verification + interested (the Users page filter pending_verification,interested). Each card matches GET /admin/users totalRows: adultAccounts ↔ accountType=adult, parentAccounts ↔ accountType=parent, childProfiles ↔ accountType=child, studentsToVerify ↔ studentStatus=pending_verification,interested, newRegistrationsToday (accounts) ↔ joinedSince=todayStartsAt. ageGroup is the stored key; label is the display name (same as the app en.json). No emails or DOBs are returned.', {
      security: admin,
      parameters: [
        { name: 'days', in: 'query', schema: int({ enum: [7, 30], default: 7 }), description: 'New-registrations chart range' },
        { name: 'recent', in: 'query', schema: int({ minimum: 1, maximum: 50, default: 5 }), description: 'Rows in Recent registrations' },
        { name: 'activity', in: 'query', schema: int({ minimum: 1, maximum: 50, default: 10 }), description: 'Rows in Recent admin activity' },
      ],
      responses: { 200: ok('Dashboard', obj({
        generatedAt: str({ format: 'date-time' }), timeZone: str({ example: 'Asia/Kolkata', description: 'DASHBOARD_TIMEZONE' }),
        totals: obj({ accounts: int(), adultAccounts: int(), parentAccounts: int(), profiles: int(), childProfiles: int(), newRegistrationsToday: int(), todayStartsAt: str({ format: 'date-time', description: 'Start of today in timeZone, as UTC' }), pendingDeletions: int(),
          studentsToVerify: int(), studentsPendingVerification: int(), studentsInterested: int() }),
        ageGroups: { type: 'array', items: obj({ ageGroup: ref('AgeGroup'), label: str({ example: 'Yuvak/Yuvati A' }), count: int() }) },
        registrations: obj({ days: int(), total: int(), series: { type: 'array', items: obj({ date: str({ format: 'date' }), count: int() }) } }),
        modes: { type: 'array', items: obj({ key: str({ enum: ['sanatan', 'satsang', 'not_set'] }), count: int() }) },
        languages: { type: 'array', items: obj({ key: str({ enum: ['en', 'gu'] }), count: int() }) },
        recentRegistrations: { type: 'array', items: obj({ accountId: int(), profileId: int({ nullable: true }), type: str({ enum: ['adult', 'parent', 'child'] }), username: str({ nullable: true }), ageGroup: str({ nullable: true }), ageGroupLabel: str({ nullable: true }), createdAt: str({ description: 'UTC' }) }) },
        recentAdminActivity: { type: 'array', items: obj({ id: int(), adminId: int({ nullable: true }), adminName: str({ nullable: true }), adminEmail: str({ nullable: true }), action: str(), entityType: str({ nullable: true }), entityId: str({ nullable: true }), details: { type: 'object', nullable: true }, createdAt: str({ description: 'UTC' }) }) },
      })), ...errors(400, 401, 403) } }) },

    '/admin/deletion-requests': { get: op('Admin Deletion Requests', 'The Deletion requests page (Full Admin): one status tab, newest first. counts covers every status with the same q/source filters, for the tab badges (counts.pending is the sidebar badge).', {
      security: admin,
      parameters: [
        { name: 'status', in: 'query', schema: str({ enum: ['pending', 'completed', 'rejected', 'all'], default: 'pending' }) },
        { name: 'q', in: 'query', schema: str(), description: 'Username or email: the live ones on pending/rejected rows, and (Full Admin only) the retained username or email on completed rows until emailRetainedUntil. "123" or "#123" also matches request id 123.' },
        { name: 'source', in: 'query', schema: str({ enum: ['app', 'web', 'admin', 'all'], default: 'all' }) },
        { name: 'page', in: 'query', schema: int({ default: 1 }) }, { name: 'pageSize', in: 'query', schema: int({ default: 25, maximum: 100 }) },
      ],
      responses: { 200: ok('Page of requests', obj({ status: str(), page: int(), pageSize: int(), total: int(),
        counts: obj({ pending: int(), completed: int(), rejected: int(), all: int() }), rows: { type: 'array', items: ref('DeletionRequest') } })), ...errors(400, 401, 403) } }) },
    '/admin/deletion-requests/{id}': { get: op('Admin Deletion Requests', 'The "View" page: the request, the account and its profiles (no DOBs). Audited as deletion_request.viewed.', {
      security: admin, parameters: [idParam],
      responses: { 200: ok('Request detail', obj({ request: ref('DeletionRequest'),
        account: { ...obj({ id: int(), email: str(), accountType: str({ enum: ['adult', 'parent'] }), emailVerified: bool(), createdAt: str({ description: 'UTC' }) }), nullable: true, description: 'Null once completed' },
        profiles: { type: 'array', items: obj({ id: int(), username: str(), isChild: bool(), ageGroup: ref('AgeGroup'), avatarKey: str(), createdAt: str({ description: 'UTC' }) }) } })), ...errors(401, 403, 404) } }) },
    '/admin/deletion-requests/{id}/approve': { post: op('Admin Deletion Requests', 'Approve: permanently deletes the account and all its profiles (a parent’s child profiles too) and ends the user’s sessions. The owner is emailed a deletion confirmation (a mail failure never stops the deletion); the email is kept on the request for RETAINED_EMAIL_DAYS (Full Admins only). Audited as deletion_request.approved, without email or username.', {
      security: admin, parameters: [idParam], requestBody: body(obj({ confirm: { type: 'boolean', enum: [true] }, note: str({ description: 'Optional, up to 200 chars' }) }, ['confirm'])),
      responses: { 200: ok('Deleted', obj({ id: int(), status: str({ enum: ['completed'] }), accountId: int(), profilesDeleted: int() })), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/deletion-requests/{id}/reject': { post: op('Admin Deletion Requests', 'Reject: the account is kept. Reason is required and audited as deletion_request.rejected. The owner can ask again.', {
      security: admin, parameters: [idParam], requestBody: body(obj({ reason: str({ description: '3–200 chars' }) }, ['reason'])),
      responses: { 200: ok('Rejected', obj({ id: int(), status: str({ enum: ['rejected'] }), accountId: int() })), ...errors(400, 401, 403, 404, 409) } }) },

    '/admin/referrals': { get: op('Admin Referrals', 'Referrals list (Full Admin): code, referrer and new user (usernames only, never emails), status and dates, newest first', {
      security: admin,
      parameters: [
        { name: 'q', in: 'query', schema: str(), description: 'Code or username' },
        { name: 'status', in: 'query', schema: str({ enum: ['all', 'waiting_for_first_quiz', 'qualified', 'credited', 'rejected'] }) },
        { name: 'page', in: 'query', schema: int() }, { name: 'pageSize', in: 'query', schema: int({ maximum: 100 }) },
      ],
      responses: { 200: ok('Referrals', obj({ page: int(), pageSize: int(), total: int(), rows: { type: 'array', items: obj({
        id: int(), code: str(), status: str(),
        referrer: { ...obj({ accountId: int(), accountType: str(), username: str({ nullable: true }) }), nullable: true, description: 'Null once the referrer account was deleted.' },
        referee: obj({ accountId: int(), accountType: str(), username: str({ nullable: true }) }),
        newUserSparks: int(), newUserStatus: str({ enum: ['reserved', 'credited'] }), referrerSparks: int(),
        createdAt: str(), qualifiedAt: str({ nullable: true }), creditedAt: str({ nullable: true }),
        newUserWaitingForProfile: bool({ description: 'The new user reward is held: the account (a parent) has no playable profile yet; it is added to the first child profile when created' }),
        referrerWaitingForProfile: bool({ description: 'The referrer reward is held: the referrer account (a parent) has no playable profile yet; it goes to the first child profile when created' }),
      }) } })), ...errors(401, 403) },
    }) },
    '/admin/referrals/settings': {
      get: op('Admin Referrals', 'Referral settings (Full Admin)', { security: admin, responses: { 200: ok('Settings', obj({ settings: ref('ReferralSettings') })), ...errors(401, 403) } }),
      put: op('Admin Referrals', 'Change referral settings (Full Admin, audited as referral_settings.updated). Applies to codes entered from now on.', {
        security: admin, requestBody: body(ref('ReferralSettings')),
        responses: { 200: ok('Saved', obj({ settings: ref('ReferralSettings') })), ...errors(400, 401, 403) },
      }),
    },
    '/admin/profiles/{id}/sparks': { get: op('Admin Sparks', 'One playable profile’s Sparks balance (Full Admin)', {
      security: admin, parameters: [idParam],
      responses: { 200: ok('Balance', { allOf: [obj({ profileId: int(), accountId: int(), username: str(), isChild: bool() }), ref('SparksBalance')] }), ...errors(401, 403, 404) } }) },
    '/admin/profiles/{id}/sparks/history': { get: op('Admin Sparks', 'One profile’s Sparks ledger, newest first, with admin notes (Full Admin)', {
      security: admin, parameters: [idParam, ...pageParams, sparksStatusParam, { name: 'type', in: 'query', schema: str({ enum: SPARKS_TYPES }) }],
      responses: { 200: ok('History', obj({ profileId: int(), accountId: int(), username: str(), isChild: bool(), page: int(), pageSize: int(), total: int(), items: { type: 'array', items: ref('AdminSparksTransaction') } })), ...errors(400, 401, 403, 404) } }) },
    '/admin/profiles/{id}/sparks/adjust': { post: op('Admin Sparks', 'Add (amount > 0) or deduct (amount < 0) Sparks with a reason (Full Admin, audited as sparks.adjusted)', {
      description: 'Type admin_adjust. A deduction is a correction: it lowers the balance and lifetime earned, and can never take the balance below zero (409 INSUFFICIENT_SPARKS, details { balance, needed }). transactionId (optional) makes a retried click safe: the same id again returns 200 duplicate: true and is not audited again; the same id with another amount → 409 TRANSACTION_ID_CONFLICT.',
      security: admin, parameters: [idParam],
      requestBody: body(obj({ amount: int({ minimum: -1000000, maximum: 1000000, description: 'Not 0' }), reason: str({ minLength: 3, maxLength: 255 }), transactionId: str({ maxLength: 64 }) }, ['amount', 'reason'])),
      responses: {
        201: ok('Adjusted', { allOf: [obj({ duplicate: bool(), transaction: ref('AdminSparksTransaction'), profileId: int(), accountId: int(), username: str(), isChild: bool() }), ref('SparksBalance')] }),
        200: ok('Already done (same transactionId)'), ...errors(400, 401, 403, 404, 409),
      } }) },
    '/admin/sparks/config': {
      get: op('Admin Sparks', 'Sparks per activity and per age group (Full Admin). Seeded values are defaults to be confirmed by Loyadham.', {
        security: admin, responses: { 200: ok('Config', ref('SparksRewardConfig')), ...errors(401, 403) } }),
      put: op('Admin Sparks', 'Change Sparks per activity / age group, no app release needed (Full Admin, audited as sparks.config_changed with each from → to)', {
        description: 'Send rewards, quizRules and / or puzzleRules. Partial update: only the rows sent change; each activity + age group at most once; 0–10000 Sparks.',
        security: admin, requestBody: body(obj({ rewards: { type: 'array', minItems: 1, items: obj({ activity: str({ enum: REWARD_ACTIVITIES }), ageGroup: str({ enum: AGE_GROUP_KEYS }), sparks: int({ minimum: 0, maximum: 10000 }) }, ['activity', 'ageGroup', 'sparks']) }, quizRules: ref('QuizRules'), puzzleRules: ref('PuzzleRules') })),
        responses: { 200: ok('Saved', { allOf: [obj({ changed: { type: 'array', items: obj({ activity: str(), ageGroup: str(), from: int({ nullable: true }), to: int() }) }, quizRulesChanged: { type: 'array', items: obj({ rule: str(), from: int(), to: int() }) }, puzzleRulesChanged: { type: 'array', items: ref('PuzzleRuleChange') } }), ref('SparksRewardConfig')] }), ...errors(400, 401, 403) } }),
    },
    '/admin/home/spin-segments': {
      get: op('Admin Home', 'Daily Spin wheel with weights and chance % (Full Admin). Built-in defaults to be confirmed by Loyadham (isDefault).', {
        security: admin, responses: { 200: ok('Wheel', obj({ isDefault: bool(), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }), note: str(), winnersEnabled: { type: 'boolean', description: "Today's top winners shown in the app (see /admin/home/spin-winners)" }, segments: { type: 'array', items: obj({ index: int(), label: str({ nullable: true }), sparks: int(), weight: int(), chancePercent: { type: 'number' } }) } })), ...errors(401, 403) } }),
      put: op('Admin Home', 'Replace the wheel: 2–12 segments in order (Full Admin, audited spin.segments_changed with from → to)', {
        security: admin, requestBody: body(obj({ segments: { type: 'array', minItems: 2, maxItems: 12, items: obj({ label: str({ maxLength: 40 }), sparks: int({ minimum: 1, maximum: 10000 }), weight: int({ minimum: 1, maximum: 1000 }) }, ['sparks', 'weight']) } }, ['segments'])),
        responses: { 200: ok('Saved'), ...errors(400, 401, 403) } }),
    },
    '/admin/home/spin-winners': {
      get: op('Admin Home', "Daily Spin settings: is today's top winners list (usernames only) shown in the app? (Full Admin)", {
        security: admin, responses: { 200: ok('Setting', obj({ enabled: bool(), isDefault: bool(), defaultEnabled: { type: 'boolean', description: 'SPIN_WINNERS_ENABLED setting' }, updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })), ...errors(401, 403) } }),
      put: op('Admin Home', "Switch today's top winners on or off (Full Admin, audited spin.winners_toggled with from → to). Off → GET /spin/winners/today returns winners: [].", {
        security: admin, requestBody: body(obj({ enabled: bool() }, ['enabled'])), responses: { 200: ok('Saved'), ...errors(400, 401, 403) } }),
    },
    '/admin/home/streak-bonus': {
      get: op('Admin Home', 'Streak Bonus amounts per streak day (Full Admin). Built-in defaults to be confirmed by Loyadham.', {
        security: admin, responses: { 200: ok('Amounts', obj({ isDefault: bool(), amounts: { type: 'array', items: int() }, updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }), note: str() })), ...errors(401, 403) } }),
      put: op('Admin Home', 'Replace the amounts: day 1, 2, … (1–30 values, 0–10000; days after the last use the last) (Full Admin, audited streak.amounts_changed)', {
        security: admin, requestBody: body(obj({ amounts: { type: 'array', minItems: 1, maxItems: 30, items: int({ minimum: 0, maximum: 10000 }) } }, ['amounts'])),
        responses: { 200: ok('Saved'), ...errors(400, 401, 403) } }),
    },
    '/admin/home/streak-milestones': {
      get: op('Admin Home', 'Streak milestones: extra Sparks once per profile ever when the streak reaches a day (Full Admin)', {
        security: admin, responses: { 200: ok('Milestones', ref('StreakMilestones')), ...errors(401, 403) } }),
      put: op('Admin Home', 'Replace the milestones (Full Admin, audited streak.milestones_changed with from → to)', {
        description: 'The whole list; [] = none. Each day once. Never paid retroactively to streaks already past the day, and milestones already paid stay paid.',
        security: admin, requestBody: body(obj({ milestones: { type: 'array', maxItems: 100, items: obj({ day: int({ minimum: 2, maximum: 3650 }), sparks: int({ minimum: 0, maximum: 10000 }), active: { type: 'boolean', default: true } }, ['day', 'sparks']) } }, ['milestones'])),
        responses: { 200: ok('Saved', ref('StreakMilestones')), ...errors(400, 401, 403) } }),
    },
    '/admin/home/donate-url': {
      get: op('Admin Home', 'Donate button URL (Full Admin)', { security: admin, responses: { 200: ok('URL', obj({ donateUrl: str(), isDefault: bool(), defaultDonateUrl: str({ description: 'DONATE_URL setting' }), updatedBy: int({ nullable: true }), updatedAt: str({ nullable: true }) })), ...errors(401, 403) } }),
      put: op('Admin Home', 'Set the Donate URL: Loyadham’s official donation page (http(s)); empty hides the button (Full Admin, audited donate_url.changed)', {
        security: admin, requestBody: body(obj({ donateUrl: str({ maxLength: 255 }) }, ['donateUrl'])), responses: { 200: ok('Saved'), ...errors(400, 401, 403) } }),
    },
    '/admin/news': {
      get: op('Admin Home', 'All news items (Full Admin + Content Editor), pinned first then newest', {
        security: admin, parameters: [{ name: 'q', in: 'query', schema: str() }, { name: 'status', in: 'query', schema: str({ enum: ['all', 'published', 'scheduled', 'inactive'] }) }, ...pageParams],
        responses: { 200: ok('News', obj({ page: int(), pageSize: int(), total: int(), items: { type: 'array', items: ref('AdminNews') } })), ...errors(400, 401, 403) } }),
      post: op('Admin Home', 'Create a news item (Full Admin + Content Editor, audited news.created)', {
        description: 'English title + body required; Gujarati optional. publishAt in the future = scheduled. active default true, pinned default false.',
        security: admin, requestBody: body(obj({ titleEn: str({ maxLength: 150 }), titleGu: str({ maxLength: 150, nullable: true }), bodyEn: str({ maxLength: 10000 }), bodyGu: str({ maxLength: 10000, nullable: true }), imageUrl: str({ nullable: true, description: 'https only' }), publishAt: str({ format: 'date-time', description: 'Default now (create)' }), active: bool(), pinned: bool() }, ['titleEn', 'bodyEn'])),
        responses: { 201: ok('Created', obj({ news: ref('AdminNews') })), ...errors(400, 401, 403) } }),
    },
    '/admin/news/{id}': {
      get: op('Admin Home', 'One news item', { security: admin, parameters: [idParam], responses: { 200: ok('News', obj({ news: ref('AdminNews') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Home', 'Change any fields (audited news.updated with from → to; body texts only "changed")', {
        security: admin, parameters: [idParam], requestBody: body(obj({ titleEn: str({ maxLength: 150 }), titleGu: str({ maxLength: 150, nullable: true }), bodyEn: str({ maxLength: 10000 }), bodyGu: str({ maxLength: 10000, nullable: true }), imageUrl: str({ nullable: true, description: 'https only' }), publishAt: str({ format: 'date-time', description: 'Default now (create)' }), active: bool(), pinned: bool() })), responses: { 200: ok('Updated', obj({ news: ref('AdminNews') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Home', 'Delete a news item (audited news.deleted)', { security: admin, parameters: [idParam], responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404) } }),
    },
    '/admin/feedback': { get: op('Admin Home', 'App feedback, newest first (Full Admin); q = message or username, "#12" = id 12', {
      security: admin, parameters: [{ name: 'q', in: 'query', schema: str() }, { name: 'status', in: 'query', schema: str({ enum: ['all', 'open', 'resolved'] }) }, { name: 'category', in: 'query', schema: str({ enum: ['all', 'bug', 'idea', 'other'] }) }, ...pageParams],
      responses: { 200: ok('Feedback', obj({ page: int(), pageSize: int(), total: int(), openCount: int(), items: { type: 'array', items: ref('Feedback') } })), ...errors(400, 401, 403) } }) },
    '/admin/feedback/{id}': { patch: op('Admin Home', 'Mark resolved or open again, with an optional note (Full Admin, audited feedback.resolved / feedback.reopened)', {
      security: admin, parameters: [idParam], requestBody: body(obj({ status: str({ enum: ['open', 'resolved'] }), note: str({ maxLength: 500, nullable: true }) }, ['status'])),
      responses: { 200: ok('Updated', obj({ feedback: ref('Feedback') })), ...errors(400, 401, 403, 404) } }) },
    '/admin/music': {
      get: op('Admin Music', 'All music tracks incl. inactive (featured first), the opening jingle, the onboarding and congrats sounds and the upload limits (Full Admin + Content Editor)', {
        security: admin, responses: { 200: ok('Music', obj({ tracks: { type: 'array', items: ref('AdminMusicTrack') }, jingle: { ...ref('Jingle'), nullable: true },
          onboarding: { ...ref('Jingle'), nullable: true }, congrats: { ...ref('Jingle'), nullable: true }, limits: ref('MusicLimits') })), ...errors(401, 403) } }),
      post: op('Admin Music', 'Upload a track: MP3, OGG or M4A, at most MUSIC_MAX_MB (10) MB (audited music.uploaded). New tracks are active and not featured.', {
        description: 'The extension, the declared type and the bytes themselves are checked, and the server reads the duration. 400 FILE_REQUIRED / FILE_TYPE_NOT_ALLOWED / AUDIO_INVALID, 413 FILE_TOO_LARGE, 409 TRACK_DUPLICATE (same file already uploaded).',
        security: admin, requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }), titleEn: str({ maxLength: 100 }), titleGu: str({ maxLength: 100 }) }, ['file', 'titleEn']) } } },
        responses: { 201: ok('Uploaded', obj({ track: ref('AdminMusicTrack') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 409) } }),
    },
    '/admin/music/featured': {
      put: op('Admin Music', 'Set the 3 featured slots at once: slots[0] = slot 1 … slots[2] = slot 3, null = empty (audited music.featured_changed from → to)', {
        description: 'A track fills at most one slot (400 SLOT_DUPLICATE) and must be active (409 TRACK_INACTIVE). [null, null, null] = no music in the app.',
        security: admin, requestBody: body(obj({ slots: { type: 'array', minItems: 3, maxItems: 3, items: int({ nullable: true }), example: [4, null, 7] } }, ['slots'])),
        responses: { 200: ok('Saved', obj({ slots: { type: 'array', items: int({ nullable: true }) }, tracks: { type: 'array', items: ref('AdminMusicTrack') } })), ...errors(400, 401, 403, 404, 409) } }),
    },
    '/admin/music/jingle': {
      get: op('Admin Music', 'The opening jingle (null = none) and the upload limits', { security: admin, responses: { 200: ok('Jingle', obj({ jingle: { ...ref('Jingle'), nullable: true }, limits: ref('MusicLimits') })), ...errors(401, 403) } }),
      put: op('Admin Music', 'Upload or replace the opening jingle (same file rules as tracks; audited jingle.uploaded / jingle.replaced). The old file is removed.', {
        security: admin, requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 201: ok('Uploaded (first jingle)', obj({ jingle: ref('Jingle') })), 200: ok('Replaced', obj({ jingle: ref('Jingle') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403) } }),
      delete: op('Admin Music', 'Remove the opening jingle: the app then plays no opening sound (audited jingle.removed)', { security: admin, responses: { 200: ok('Removed', obj({ deleted: bool() })), ...errors(401, 403, 404) } }),
    },
    // Onboarding loop and congrats sound: same rules and shape as the jingle (response key = the sound's name)
    ...Object.fromEntries([
      ['onboarding', 'onboarding sound (background loop on Welcome / Sign up / profile setup)', 'ONBOARDING_NOT_FOUND'],
      ['congrats', 'congrats sound (one-shot on the Congratulations page)', 'CONGRATS_NOT_FOUND'],
    ].map(([k, what, nf]) => [`/admin/music/${k}`, {
      get: op('Admin Music', `The ${what} (null = none) and the upload limits`, { security: admin, responses: { 200: ok('Sound', obj({ [k]: { ...ref('Jingle'), nullable: true }, limits: ref('MusicLimits') })), ...errors(401, 403) } }),
      put: op('Admin Music', `Upload or replace the ${what} (same file rules as tracks; audited ${k}.uploaded / ${k}.replaced). The old file is removed.`, {
        security: admin, requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 201: ok('Uploaded (first time)', obj({ [k]: ref('Jingle') })), 200: ok('Replaced', obj({ [k]: ref('Jingle') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403) } }),
      delete: op('Admin Music', `Remove the ${what}: the app then plays nothing there (audited ${k}.removed; 404 ${nf} when none)`, { security: admin, responses: { 200: ok('Removed', obj({ deleted: bool() })), ...errors(401, 403, 404) } }),
    }])),
    '/admin/music/{id}': {
      get: op('Admin Music', 'One track', { security: admin, parameters: [idParam], responses: { 200: ok('Track', obj({ track: ref('AdminMusicTrack') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Music', 'Edit the titles or activate / deactivate (audited music.updated from → to). A featured track cannot be deactivated (409 TRACK_FEATURED).', {
        security: admin, parameters: [idParam], requestBody: body(obj({ titleEn: str({ maxLength: 100 }), titleGu: str({ maxLength: 100, nullable: true }), active: bool() })),
        responses: { 200: ok('Updated', obj({ track: ref('AdminMusicTrack') })), ...errors(400, 401, 403, 404, 409) } }),
      delete: op('Admin Music', 'Delete a track and its file (audited music.deleted). Not while it is in a featured slot (409 TRACK_FEATURED).', {
        security: admin, parameters: [idParam], responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404, 409) } }),
    },
    // ---- Admin Thakorji Shangar (client request, Dec 2026) ----
    '/admin/dressup/thakorji-shangar': { get: op('Admin Thakorji Shangar', 'Thakorji Shangar items by group (inactive too) with owner / saved-look counts, and the categories with their lock (Full Admin + Content Editor)', {
      description: 'Items come from the app catalogue (migration 043); there is no upload or delete here: deactivate an item instead.',
      security: admin, parameters: [{ name: 'group', in: 'query', schema: str({ enum: ['head', 'kalgi', 'top', 'skirt', 'lengha', 'khes', 'haar', 'flowers', 'hand', 'jewelry', 'shoes', 'earrings', 'scene', 'gadi'] }) }],
      responses: { 200: ok('Shangar items', obj({ idol: str(), idolActive: bool(), categories: { type: 'array', items: ref('ShangarCategory') }, groups: { type: 'array', items: obj({ key: str(), name: obj({ en: str(), gu: str() }), category: str(), items: { type: 'array', items: ref('AdminShangarItem') } }) }, limits: obj({ maxPrice: int(), maxShangars: int() }) })), ...errors(400, 401, 403) } }) },
    '/admin/dressup/thakorji-shangar/items/{catalogKey}': {
      get: op('Admin Thakorji Shangar', 'One Shangar item', { security: admin, parameters: [{ name: 'catalogKey', in: 'path', required: true, schema: str({ pattern: '^[a-z]{1,20}:[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 30, example: 'top:lotus', description: 'Stable key <group>:<slug of the English name>; list in docs/thakorji-shangar-keys.md' }) }], responses: { 200: ok('Item', obj({ item: ref('AdminShangarItem') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Thakorji Shangar', 'Edit names / active / display order (Full Admin + Content Editor) or price (Full Admin only); audited dressup.shangar_item_updated from → to', {
        description: 'price 0 = Free. Unlike uploaded items, a Free item can be given a price here (profiles that did not buy it then need to buy it). 403 ROLE_FORBIDDEN (price by a Content Editor), 404 ITEM_NOT_FOUND.',
        security: admin, parameters: [{ name: 'catalogKey', in: 'path', required: true, schema: str({ pattern: '^[a-z]{1,20}:[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 30, example: 'top:lotus', description: 'Stable key <group>:<slug of the English name>; list in docs/thakorji-shangar-keys.md' }) }], requestBody: body(obj({ nameEn: str({ maxLength: 80 }), nameGu: str({ maxLength: 80, nullable: true }), price: int({ minimum: 0, maximum: 1000000 }), active: bool(), sortOrder: int() })),
        responses: { 200: ok('Updated', obj({ item: ref('AdminShangarItem') })), ...errors(400, 401, 403, 404) } }),
    },
    '/admin/dressup/thakorji-shangar/categories/{category}': { patch: op('Admin Thakorji Shangar', 'Lock or unlock a Thakorji category (Full Admin only; a Content Editor gets 403 ROLE_FORBIDDEN but sees the lock state in the list); audited dressup.category_locked / dressup.category_unlocked', {
      description: 'Locked: the app shows the category locked and its items cannot be bought or saved in a look (409 CATEGORY_LOCKED); looks saved before stay. Backgrounds starts locked. 404 CATEGORY_NOT_FOUND.',
      security: admin, parameters: [{ name: 'category', in: 'path', required: true, schema: str({ example: 'backgrounds' }) }], requestBody: body(obj({ locked: bool() }, ['locked'])),
      responses: { 200: ok('Updated', obj({ category: ref('ShangarCategory') })), ...errors(400, 401, 403, 404) } }) },
    '/admin/dressup': { get: op('Admin Dress Up', 'Every idol, category and item (inactive too) with owner counts, and the upload limits (Full Admin + Content Editor)', {
      security: admin, responses: { 200: ok('Dress Up', obj({ idols: { type: 'array', items: { allOf: [ref('DressUpIdol'), obj({ active: bool(), categories: { type: 'array', items: obj({ key: str(), name: obj({ en: str(), gu: str({ nullable: true }) }), layerOrder: int(), items: { type: 'array', items: ref('AdminDressUpItem') } }) } })] } }, limits: ref('DressUpLimits') })), ...errors(401, 403) } }) },
    '/admin/dressup/idols/{idol}': { patch: op('Admin Dress Up', 'Edit names / active (Full Admin + Content Editor) or the canvas size (Full Admin only); audited dressup.idol_updated', {
      description: 'The canvas can change only while the idol has placeholder art only (409 CANVAS_LOCKED); the placeholders are redrawn at the new size.',
      security: admin, parameters: [{ name: 'idol', in: 'path', required: true, schema: str({ enum: ['thakorji', 'krishna'] }) }], requestBody: body(obj({ nameEn: str({ maxLength: 60 }), nameGu: str({ maxLength: 60, nullable: true }), active: bool(), canvasWidth: int({ minimum: 64, maximum: 4096 }), canvasHeight: int({ minimum: 64, maximum: 4096 }) })),
      responses: { 200: ok('Updated', obj({ idol: ref('DressUpIdol') })), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/dressup/idols/{idol}/base': { put: op('Admin Dress Up', 'Upload or replace the base image (PNG, exactly the canvas size; transparency optional; audited dressup.base_uploaded / dressup.base_replaced)', {
      description: '400 FILE_REQUIRED / FILE_TYPE_NOT_ALLOWED / IMAGE_INVALID / IMAGE_SIZE_MISMATCH { width, height, expected }, 413 FILE_TOO_LARGE. The old file is removed.',
      security: admin, parameters: [{ name: 'idol', in: 'path', required: true, schema: str({ enum: ['thakorji', 'krishna'] }) }], requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary', description: 'PNG, ≤ 5 MB, exactly the idol canvas size' }) }, ['file']) } } },
      responses: { 201: ok('Uploaded', obj({ idol: str(), base: ref('DressUpBase') })), 200: ok('Replaced'), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404) } }) },
    '/admin/dressup/idols/{idol}/categories/order': { put: op('Admin Dress Up', 'Set the layer order: every category key of the idol exactly once, first = lowest layer (audited dressup.categories_reordered)', {
      security: admin, parameters: [{ name: 'idol', in: 'path', required: true, schema: str({ enum: ['thakorji', 'krishna'] }) }], requestBody: body(obj({ categories: { type: 'array', items: str(), example: ['lower_wear', 'upper_wear', 'shoes', 'bracelets', 'earrings', 'accessories', 'headwear'] } }, ['categories'])),
      responses: { 200: ok('Saved', obj({ idol: str(), categories: { type: 'array', items: str() } })), ...errors(400, 401, 403, 404) } }) },
    '/admin/dressup/idols/{idol}/categories/{category}': { patch: op('Admin Dress Up', 'Edit category names (audited dressup.category_updated)', {
      security: admin, parameters: [{ name: 'idol', in: 'path', required: true, schema: str({ enum: ['thakorji', 'krishna'] }) }, { name: 'category', in: 'path', required: true, schema: str() }], requestBody: body(obj({ nameEn: str({ maxLength: 60 }), nameGu: str({ maxLength: 60, nullable: true }) })),
      responses: { 200: ok('Updated', obj({ category: obj({ key: str(), name: obj({ en: str(), gu: str({ nullable: true }) }), layerOrder: int() }) })), ...errors(400, 401, 403, 404) } }) },
    '/admin/dressup/idols/{idol}/categories/{category}/items/order': { put: op('Admin Dress Up', 'Set the item order in a category: every item id exactly once (audited dressup.items_reordered)', {
      security: admin, parameters: [{ name: 'idol', in: 'path', required: true, schema: str({ enum: ['thakorji', 'krishna'] }) }, { name: 'category', in: 'path', required: true, schema: str() }], requestBody: body(obj({ itemIds: { type: 'array', items: int() } }, ['itemIds'])),
      responses: { 200: ok('Saved', obj({ idol: str(), category: str(), itemIds: { type: 'array', items: int() } })), ...errors(400, 401, 403, 404) } }) },
    '/admin/dressup/items': { post: op('Admin Dress Up', 'Add an item: transparent PNG of exactly the idol canvas size, ≤ 5 MB; a thumbnail is generated (audited dressup.item_created)', {
      description: 'New items start inactive (active: true to publish at once). price is Full Admin only (403 ROLE_FORBIDDEN); default 0 = free. 400 IMAGE_NO_ALPHA / IMAGE_SIZE_MISMATCH / IMAGE_INVALID / FILE_TYPE_NOT_ALLOWED / FILE_REQUIRED, 413 FILE_TOO_LARGE, 404 IDOL_NOT_FOUND / CATEGORY_NOT_FOUND.',
      security: admin, requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary', description: 'PNG, ≤ 5 MB, exactly the idol canvas size' }), idol: str({ example: 'krishna' }), category: str({ example: 'flute' }), nameEn: str({ maxLength: 80 }), nameGu: str({ maxLength: 80 }), price: int({ minimum: 0 }), sortOrder: int(), offsetX: int({ minimum: -512, maximum: 512 }), offsetY: int({ minimum: -512, maximum: 512 }), active: bool() }, ['file', 'idol', 'category', 'nameEn']) } } },
      responses: { 201: ok('Created', obj({ item: ref('AdminDressUpItem') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404) } }) },
    '/admin/dressup/items/{id}': {
      get: op('Admin Dress Up', 'One item', { security: admin, parameters: [idParam], responses: { 200: ok('Item', obj({ item: ref('AdminDressUpItem') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Dress Up', 'Edit name / order / active / offset (Full Admin + Content Editor) or price (Full Admin only); audited dressup.item_updated from → to', {
        description: 'A free item (price 0) is owned by every profile, so it cannot be given a price: 409 FREE_ITEM_PRICE_LOCKED (add a new item with the price instead). A paid item can get any new price, including 0.',
        security: admin, parameters: [idParam], requestBody: body(obj({ nameEn: str({ maxLength: 80 }), nameGu: str({ maxLength: 80, nullable: true }), price: int({ minimum: 0 }), sortOrder: int(), active: bool(), offsetX: int({ minimum: -512, maximum: 512 }), offsetY: int({ minimum: -512, maximum: 512 }) })),
        responses: { 200: ok('Updated', obj({ item: ref('AdminDressUpItem') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Dress Up', 'Delete an item and its files; if a profile owns it or a saved Shangar uses it, it is DEACTIVATED instead', {
        description: 'Audited dressup.item_deleted or dressup.item_deactivated. Owners keep a deactivated item; the app stops offering it.',
        security: admin, parameters: [idParam], responses: { 200: ok('Deleted or deactivated', obj({ deleted: bool(), deactivated: bool(), id: int(), ownedBy: int(), savedShangars: int() })), ...errors(401, 403, 404) } }),
    },
    '/admin/dressup/items/{id}/image': { put: op('Admin Dress Up', 'Replace the item PNG (same rules as adding; clears the placeholder flag; audited dressup.item_image_replaced). The old file is removed.', {
      security: admin, parameters: [idParam], requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary', description: 'PNG, ≤ 5 MB, exactly the idol canvas size' }) }, ['file']) } } },
      responses: { 200: ok('Replaced', obj({ item: ref('AdminDressUpItem') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404) } }) },
    // ---- Question Bank (Milestone 3, chunk 3.1A, contract 6.5) ----
    '/learn/sanatan-pdfs': { get: op('Learn', 'Sanatan PDF library: the published PDFs in display order (public, works in Explore mode)', {
      description: 'Texts in both languages; gu is null when missing: show English then. files.en is the English PDF (required; the same as the top-level url / version / size / pageCount), files.gu the optional Gujarati PDF (all fields null when there is none). Download a PDF once and cache it offline by id + version.',
      responses: { 200: ok('PDFs', obj({ pdfs: { type: 'array', items: ref('SanatanPdf') } })) } }) },
    '/quiz-groups': { get: op('Questions', 'Active quiz groups (Satsang Sabha ranges, Sanatan topics) in the admin order (public)', {
      parameters: [{ name: 'mode', in: 'query', schema: str({ enum: ['sanatan', 'satsang'] }) }],
      responses: { 200: ok('Groups', obj({ quizGroups: { type: 'array', items: ref('QuizGroup') } })), ...errors(400) } }) },
    '/questions/sample': { get: op('Questions', 'Random published questions WITHOUT correct answers (public; Explore mode too)', {
      description: 'Never sends isCorrect, correctPosition, the explanation or the correct order: arrange_order items come shuffled. No grading here: quizzes are graded by POST /quiz-sessions/{id}/submit. Rate limited: 60 requests a minute per IP (429 RATE_LIMITED). useIn=quizzes (default) or games: questions marked for it or both. Questions of inactive quiz groups are left out; an inactive / unknown / other-mode quizGroup → 404 QUIZ_GROUP_NOT_FOUND. count ≤ 50; fewer come back when the bank has fewer.',
      parameters: [{ name: 'mode', in: 'query', required: true, schema: str({ enum: ['sanatan', 'satsang'] }) }, { name: 'ageGroup', in: 'query', schema: str({ enum: AGE_GROUP_KEYS }) },
        { name: 'quizGroup', in: 'query', schema: int() }, { name: 'difficulty', in: 'query', schema: str({ enum: ['easy', 'medium', 'hard'] }) },
        { name: 'useIn', in: 'query', schema: str({ enum: ['quizzes', 'games'], default: 'quizzes' }) }, { name: 'count', in: 'query', schema: int({ minimum: 1, maximum: 50, default: 20 }) }],
      responses: { 200: ok('Questions', obj({ requested: int(), count: int(), questions: { type: 'array', items: ref('AppQuestion') } })), ...errors(400, 404, 429) } }) },
    // ---- Puzzles (Milestone 3, contract 6.6) ----
    '/puzzles': { get: op('Puzzles', 'Published puzzles for the playing profile’s age group, by type, and today’s Featured puzzle', {
      description: 'types: word_search, guess_difference, jigsaw, then the Coming Soon types (connect_dots, coloring, crossword: comingSoon true, no puzzles). featured is null when none is set for today (America/New_York) or it is not for this age group. The puzzles of each type come shuffled (difficulties mixed), today’s Featured puzzle first in its type: the order is the same for a profile all day (America/New_York) and changes every day. Parent area → 403 PROFILE_NOT_ACTIVE.',
      security: user, responses: { 200: ok('Puzzles', obj({ profileId: int(), ageGroup: str(), date: str({ format: 'date' }), featured: { nullable: true, allOf: [ref('PuzzleItem'), obj({ bonusSparks: int() })] }, types: { type: 'array', items: obj({ type: str({ enum: ['word_search', 'guess_difference', 'jigsaw', 'connect_dots', 'coloring', 'crossword'] }), comingSoon: bool(), puzzles: { type: 'array', items: ref('PuzzleItem') } }) } })), ...errors(401, 403) } }) },
    '/puzzles/{id}/start': { post: op('Puzzles', 'Start a puzzle: what the app needs to play it; valid for 30 minutes (Jigsaw: puzzleRules.jigsawSessionMinutes, default 60), see expiresAt', {
      description: 'Word Search: the words in the profile’s content language (the other language when there are none; content.language says which). letters = one grid cell each: Gujarati letters are whole (conjuncts and vowel signs never split), English in capitals, no spaces. The app builds the grid. Guess the Difference: pictures A (original) and B, their size and the NUMBER of differences (differenceCount) only, never where they are: send every tap to POST /puzzle-sessions/{id}/tap. Jigsaw: the picture, its size, and rows, cols and rotation for the profile’s age group (puzzleRules) and the puzzle’s difficulty (easy: one step fewer pieces, hard: one step more); the app cuts the pieces and checks the board. title.en and title.gu can both be null for a Jigsaw. 404 PUZZLE_NOT_FOUND: unknown, not published or not for this age group. Rate limited: 60 a minute per IP.',
      security: user, parameters: [idParam],
      responses: { 201: ok('Started', obj({ sessionId: str({ format: 'uuid' }), expiresAt: str({ format: 'date-time' }), puzzle: obj({ id: int(), type: str(), difficulty: ref('PuzzleDifficulty'), title: ref('Bilingual'), featured: bool() }), content: { oneOf: [obj({ language: str({ enum: ['en', 'gu'] }), words: { type: 'array', items: obj({ word: str({ example: 'સ્વામી' }), letters: { type: 'array', items: str(), example: ['સ્વા', 'મી'] }, hint: str({ nullable: true }) }) } }, ['language', 'words']), obj({ imageA: ref('PuzzleAppImage'), imageB: ref('PuzzleAppImage'), width: int({ description: 'Of picture A' }), height: int(), differenceCount: int({ minimum: 3, maximum: 10 }) }, ['imageA', 'imageB', 'differenceCount']), ref('JigsawStart')] } })), ...errors(400, 401, 403, 404, 429) } }) },
    '/puzzle-sessions/{id}/tap': { post: op('Puzzles', 'Guess the Difference: check one tap (the server knows where the differences are)', {
      description: 'x, y: 0..1 of the picture (either picture: the differences are at the same place). Hit: { hit: true, index, x, y, r, found, total, alreadyFound }: x, y, r = the area of THAT difference only (centre in 0..1 of the picture, r of its shorter side), so the app draws the ring exactly on it (a difference counts once; alreadyFound true for a second tap on it, with the same area). Miss: { hit: false, found, total, wrongTapsLeft }, never an area. After 50 wrong taps every tap → 409 TOO_MANY_WRONG_TAPS (details: maxWrongTaps): start the puzzle again. 400 PUZZLE_TYPE_MISMATCH (not Guess the Difference), 404 PUZZLE_SESSION_NOT_FOUND, 409 PUZZLE_ALREADY_COMPLETED / PUZZLE_SESSION_EXPIRED. Rate limited: 120 a minute per session.',
      security: user, parameters: [{ name: 'id', in: 'path', required: true, schema: str({ format: 'uuid' }) }],
      requestBody: body(obj({ x: { type: 'number', minimum: 0, maximum: 1 }, y: { type: 'number', minimum: 0, maximum: 1 } }, ['x', 'y'])),
      responses: { 200: ok('Checked', obj({ hit: bool(), index: int({ description: 'Hit only' }), x: { type: 'number', description: 'Hit only: the centre of the difference hit, 0..1 of the picture width' }, y: { type: 'number', description: 'Hit only: its centre, 0..1 of the picture height' }, r: { type: 'number', description: 'Hit only: its radius, 0..1 of the picture’s shorter side' }, found: int(), total: int(), alreadyFound: { type: 'boolean', description: 'Hit only' }, wrongTapsLeft: int({ description: 'Miss only' }) })), ...errors(400, 401, 403, 404, 409, 429) } }) },
    '/puzzle-sessions/{id}/hint': { post: op('Puzzles', 'Guess the Difference: the area of ONE difference not found yet (to highlight)', {
      description: 'Asking again before that difference is found returns the same one and is not counted again; hintsUsed = differences shown this way (the server’s count is stored at completion). A hint does not find the difference: the player still taps it. 409 ALL_DIFFERENCES_FOUND, PUZZLE_ALREADY_COMPLETED, PUZZLE_SESSION_EXPIRED; 400 PUZZLE_TYPE_MISMATCH; 404 PUZZLE_SESSION_NOT_FOUND. Rate limited: 60 a minute per IP.',
      security: user, parameters: [{ name: 'id', in: 'path', required: true, schema: str({ format: 'uuid' }) }],
      responses: { 200: ok('Hint', obj({ index: int(), x: { type: 'number' }, y: { type: 'number' }, r: { type: 'number' }, hintsUsed: int(), found: int(), total: int() })), ...errors(400, 401, 403, 404, 409, 429) } }) },
    '/puzzle-sessions/{id}/complete': { post: op('Puzzles', 'Complete a puzzle once: checked by the server; Sparks', {
      description: 'foundWords (Word Search): every word from the start. Guess the Difference: no result field; allowed only when the server recorded every difference as found by taps (else 400 PUZZLE_NOT_COMPLETE); the server’s hint count is stored, and the fastest time is differences × minSecondsPerDifference. Jigsaw: send moves (missing → 400 VALIDATION_ERROR), at least pieces − 1 (else 400 TOO_FEW_MOVES, details: minMoves); the fastest time is pieces × minSecondsPerPiece; the app checks the board and counts the hints. sparksEarned includes featuredBonus; 0 with a reason: ALREADY_EARNED_TODAY (this puzzle, America/New_York game day) or NO_REWARD_SET. Errors: 400 PUZZLE_NOT_COMPLETE (details: found, total), WORD_NOT_IN_PUZZLE, PUZZLE_TOO_FAST (details: minSeconds; durationSeconds and the server’s clock since the start must both reach it); these leave the session open. 404 PUZZLE_SESSION_NOT_FOUND (also another profile’s), 409 PUZZLE_ALREADY_COMPLETED / PUZZLE_SESSION_EXPIRED. Rate limited: 60 a minute per IP.',
      security: user, parameters: [{ name: 'id', in: 'path', required: true, schema: str({ format: 'uuid' }) }],
      requestBody: body(obj({ foundWords: { type: 'array', maxItems: 20, items: str() }, durationSeconds: int({ minimum: 0, maximum: 86400 }), hintsUsed: int({ minimum: 0, maximum: 1000, default: 0 }), moves: int({ minimum: 0, maximum: 100000, description: 'Jigsaw only (required there)' }) }, ['durationSeconds'])),
      responses: { 200: ok('Completed', obj({ sessionId: str(), puzzleId: int({ nullable: true }), sparksEarned: int(), featuredBonus: int(), reason: str({ nullable: true, enum: ['ALREADY_EARNED_TODAY', 'NO_REWARD_SET', null] }), balance: ref('SparksBalance') })), ...errors(400, 401, 403, 404, 409, 429) } }) },
    '/admin/puzzles': {
      get: op('Admin Puzzles', 'Puzzles (drafts too)', {
        security: admin, parameters: [{ name: 'type', in: 'query', schema: str({ enum: ['word_search', 'guess_difference', 'jigsaw'] }) }, { name: 'status', in: 'query', schema: str({ enum: ['draft', 'published'] }) }, { name: 'difficulty', in: 'query', schema: str({ enum: DIFFICULTIES }) }, { name: 'ageGroup', in: 'query', schema: str({ enum: AGE_GROUP_KEYS }) }, { name: 'search', in: 'query', schema: str({ description: 'Title' }) }, ...pageParams],
        responses: { 200: ok('Puzzles', obj({ puzzles: { type: 'array', items: ref('AdminPuzzle') }, page: int(), pageSize: int(), total: int() })), ...errors(400, 401, 403) } }),
      post: op('Admin Puzzles', 'Add a puzzle as a draft (audited puzzle.created)', {
        description: 'Full Admin and Content Editor. At least one title; without difficulty it is medium; without sortOrder it goes last in its type (sortOrder orders this admin list only: the app shuffles). A draft may be incomplete, but a bad word is refused: 400 WORD_HAS_SPACE, DUPLICATE_WORD (same language, any case), WORD_WRONG_SCRIPT or WORD_LENGTH_INVALID (the first problem; details = every problem: field, code, message). Guess the Difference: content { differences } (DIFFERENCE_OUT_OF_RANGE, DIFFERENCE_RADIUS_INVALID, DIFFERENCES_OVERLAP, TOO_MANY_DIFFERENCES); then upload pictures A and B. Jigsaw: no content and the titles are optional; then upload the picture (PUT /admin/puzzles/{id}/image).',
        security: admin, requestBody: body(obj({ type: str({ enum: ['word_search', 'guess_difference', 'jigsaw'] }), difficulty: ref('PuzzleDifficulty'), titleEn: str({ maxLength: 100, nullable: true }), titleGu: str({ maxLength: 100, nullable: true }), ageGroups: { type: 'array', items: str({ enum: AGE_GROUP_KEYS }) }, sortOrder: int(), content: { oneOf: [ref('WordSearchContent'), ref('GuessDifferenceContent')] } }, ['type'])),
        responses: { 201: ok('Created', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403) } }),
    },
    '/admin/puzzles/{id}': {
      get: op('Admin Puzzles', 'One puzzle', { security: admin, parameters: [idParam], responses: { 200: ok('Puzzle', obj({ puzzle: ref('AdminPuzzle') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Puzzles', 'Edit any fields but the type (audited puzzle.updated)', {
        description: 'content is replaced as a whole when sent. Words: the same 400 errors as POST, checked on every save (stored words too). A published puzzle must stay publishable (400 PUZZLE_NOT_PUBLISHABLE).',
        security: admin, parameters: [idParam], requestBody: body(obj({ difficulty: ref('PuzzleDifficulty'), titleEn: str({ maxLength: 100, nullable: true }), titleGu: str({ maxLength: 100, nullable: true }), ageGroups: { type: 'array', items: str({ enum: AGE_GROUP_KEYS }) }, sortOrder: int(), content: { oneOf: [ref('WordSearchContent'), ref('GuessDifferenceContent')] } })),
        responses: { 200: ok('Updated', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Puzzles', 'Delete a draft (Full Admin only; published → 409 PUZZLE_PUBLISHED; audited puzzle.deleted)', {
        security: admin, parameters: [idParam], responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404, 409) } }),
    },
    '/admin/puzzles/{id}/publish': { post: op('Admin Puzzles', 'Publish (audited puzzle.published)', {
      description: 'Needs both titles (not a Jigsaw: its titles are optional), at least 1 age group and, Jigsaw: its picture; Word Search: at least 5 words in both English and Gujarati; Guess the Difference: pictures A and B of the same shape (width / height within 1 %) and 3–10 valid differences. 400 PUZZLE_NOT_PUBLISHABLE (details: field, code TITLE_MISSING / AGE_GROUP_MISSING / NOT_ENOUGH_WORDS / IMAGE_MISSING / IMAGE_ASPECT_MISMATCH / NOT_ENOUGH_DIFFERENCES or a content error, message). 409 STATUS_CONFLICT.',
      security: admin, parameters: [idParam], responses: { 200: ok('Published', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/puzzles/{id}/images/{side}': {
      put: op('Admin Puzzles', 'Guess the Difference: upload or replace picture A (original) or B (with the differences) (audited puzzle.image_uploaded / image_replaced)', {
        description: 'multipart/form-data, PNG or JPEG in the field "file" (≤ 5 MB, ≤ 4096 px a side; 400 FILE_TYPE_NOT_ALLOWED / IMAGE_INVALID / IMAGE_TOO_LARGE, 413 FILE_TOO_LARGE). Not Guess the Difference → 400 PUZZLE_TYPE_MISMATCH. A published puzzle must stay publishable (400 PUZZLE_NOT_PUBLISHABLE, e.g. IMAGE_ASPECT_MISMATCH). A replaced picture is deleted unless still in use.',
        security: admin, parameters: [idParam, { name: 'side', in: 'path', required: true, schema: str({ enum: ['a', 'b'] }) }],
        requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 200: ok('Saved', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Puzzles', 'Guess the Difference: remove picture A or B (audited puzzle.image_removed)', {
        description: 'A published puzzle cannot lose a picture (400 PUZZLE_NOT_PUBLISHABLE). 404 IMAGE_NOT_FOUND.',
        security: admin, parameters: [idParam, { name: 'side', in: 'path', required: true, schema: str({ enum: ['a', 'b'] }) }],
        responses: { 200: ok('Removed', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403, 404) } }),
    },
    '/admin/puzzles/{id}/image': {
      put: op('Admin Puzzles', 'Jigsaw: upload or replace the picture (audited puzzle.image_uploaded / image_replaced)', {
        description: 'multipart/form-data, PNG or JPEG in the field "file" (≤ 5 MB, ≤ 4096 px a side; the same errors as Guess the Difference pictures). Not a Jigsaw → 400 PUZZLE_TYPE_MISMATCH. A square picture gives square pieces. A replaced picture is deleted unless still in use.',
        security: admin, parameters: [idParam],
        requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 200: ok('Saved', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Puzzles', 'Jigsaw: remove the picture (audited puzzle.image_removed)', {
        description: 'A published puzzle cannot lose its picture (400 PUZZLE_NOT_PUBLISHABLE). 404 IMAGE_NOT_FOUND.',
        security: admin, parameters: [idParam],
        responses: { 200: ok('Removed', obj({ puzzle: ref('AdminPuzzle') })), ...errors(400, 401, 403, 404) } }),
    },
    '/admin/puzzles/{id}/unpublish': { post: op('Admin Puzzles', 'Back to draft (audited puzzle.unpublished)', {
      security: admin, parameters: [idParam], responses: { 200: ok('Unpublished', obj({ puzzle: ref('AdminPuzzle') })), ...errors(401, 403, 404, 409) } }) },
    '/admin/puzzles/config': { get: op('Admin Puzzles', 'The Jigsaw piece settings, read only (Full Admin + Content Editor)', {
      description: 'For the piece preview in the editor: the current pieces (medium; easy / hard = the next smaller / bigger allowed count) and rotation per age group, and the seconds per piece. Changing them is Full Admin only: PUT /admin/sparks/config (puzzleRules).',
      security: admin, responses: { 200: ok('Config', obj({ puzzleRules: obj({ minSecondsPerPiece: int({ minimum: 0, maximum: 60, example: 2 }), jigsawPieces: ref('JigsawPieces'), jigsawRotation: ref('JigsawRotation') }, ['minSecondsPerPiece', 'jigsawPieces', 'jigsawRotation']) }, ['puzzleRules'])), ...errors(401, 403) } }) },
    '/admin/puzzles/featured': { get: op('Admin Puzzles', 'Featured puzzles by day (default: today, America/New_York, and later)', {
      security: admin, parameters: [{ name: 'from', in: 'query', schema: str({ format: 'date' }) }, { name: 'to', in: 'query', schema: str({ format: 'date' }) }],
      responses: { 200: ok('Featured', obj({ today: str({ format: 'date' }), featured: { type: 'array', items: ref('FeaturedPuzzle') } })), ...errors(400, 401, 403) } }) },
    '/admin/puzzles/featured/{date}': {
      put: op('Admin Puzzles', 'Set the Featured puzzle of a day (audited puzzle.featured_set)', {
        description: 'Today or later (400 DATE_IN_PAST); the puzzle must be published (409 PUZZLE_NOT_PUBLISHED).',
        security: admin, parameters: [{ name: 'date', in: 'path', required: true, schema: str({ format: 'date' }) }], requestBody: body(obj({ puzzleId: int() }, ['puzzleId'])),
        responses: { 200: ok('Saved', ref('FeaturedPuzzle')), ...errors(400, 401, 403, 404, 409) } }),
      delete: op('Admin Puzzles', 'Clear the Featured puzzle of a day (audited puzzle.featured_cleared)', {
        security: admin, parameters: [{ name: 'date', in: 'path', required: true, schema: str({ format: 'date' }) }],
        responses: { 200: ok('Cleared', obj({ cleared: bool(), date: str({ format: 'date' }) })), ...errors(400, 401, 403, 404) } }),
    },
    // ---- Quizzes (Milestone 3, chunk 3.2) ----
    '/quizzes': { get: op('Quizzes', 'Quiz groups with at least 5 usable questions for the playing profile’s age group', {
      description: 'doneToday: the Sparks of this group were already earned today (game day, America/New_York); it can still be played. Parent area (no active profile) → 403 PROFILE_NOT_ACTIVE.',
      security: user, parameters: [{ name: 'mode', in: 'query', schema: str({ enum: ['sanatan', 'satsang'] }) }],
      responses: { 200: ok('Quizzes', obj({ profileId: int(), ageGroup: str(), quizzes: { type: 'array', items: { allOf: [ref('QuizGroup'), obj({ questionCount: int(), doneToday: bool() })] } } })), ...errors(400, 401, 403) } }) },
    '/quizzes/{groupId}/start': { post: op('Quizzes', 'Start a quiz: up to 20 random questions WITHOUT answers; valid for 30 minutes', {
      description: '404 QUIZ_NOT_FOUND: unknown or inactive group, or fewer than 5 questions for this age group. The number of questions is quizRules.questionsPerQuiz (default 20); a group with fewer usable questions gives all of them, each once, and reuses them in every quiz. Rate limited: 60 a minute per IP.',
      security: user, parameters: [{ name: 'groupId', in: 'path', required: true, schema: int() }],
      responses: { 201: ok('Started', obj({ sessionId: str({ format: 'uuid' }), quizGroup: ref('QuizGroup'), expiresAt: str({ format: 'date-time' }), total: int(), questions: { type: 'array', items: ref('AppQuestion') } })), ...errors(400, 401, 403, 404, 429) } }) },
    '/me/missed-questions': { get: op('Quizzes', 'My Missed Questions of the playing profile, with the right answers and explanations', {
      description: 'Questions answered wrong (or left out) in a submitted quiz, last missed first, until answered right in a later quiz. Only questions a quiz can still ask: published, for the profile’s age group, in the active quiz group they were missed in. Parent area → 403 PROFILE_NOT_ACTIVE.',
      security: user, parameters: pageParams,
      responses: { 200: ok('Missed questions', obj({ profileId: int(), page: int(), pageSize: int(), total: int(), items: { type: 'array', items: ref('MissedQuestion') } })), ...errors(400, 401, 403) } }) },
    '/me/missed-questions/practice/start': { post: op('Quizzes', 'Practice: up to 20 random missed questions WITHOUT answers; valid for 30 minutes', {
      description: 'Submit it with POST /quiz-sessions/{id}/submit. No Sparks and no effect on quiz rewards; on submit, right answers leave the missed list and wrong ones stay. 404 NO_MISSED_QUESTIONS: the list is empty. Shares the rate limit of the quiz start: 60 a minute per IP.',
      security: user,
      responses: { 201: ok('Started', obj({ sessionId: str({ format: 'uuid' }), practice: bool(), quizGroup: { ...ref('QuizGroup'), nullable: true, description: 'Always null' }, expiresAt: str({ format: 'date-time' }), total: int(), questions: { type: 'array', items: ref('AppQuestion') } })), ...errors(401, 403, 404, 429) } }) },
    '/quiz-sessions/{id}/submit': { post: op('Quizzes', 'Submit a quiz once: graded by the server; Sparks, right answers and explanations', {
      description: 'optionIds: the chosen option (multiple_choice, true_false), every chosen option in any order (multi_select: right only when exactly the correct set), or every item in the player’s order (arrange_order). A question left out is wrong. Each question counts once in its stats. reason: FULL (the first time the profile earns in this quiz group), REPEAT_REDUCED (later days: quizRules.quizRepeatRewardPercent of it), or sparksEarned 0 with LOW_SCORE, ALREADY_EARNED_TODAY (this quiz group, America/New_York game day) or NO_REWARD_SET. Wrong and left-out questions go on GET /me/missed-questions; right ones leave it. A practice session (practice: true): no Sparks, reason null, and no effect on rewards, the stats or a referral; it only cleans up the profile’s missed list (right = removed, wrong or left out = stays with a new missedAt; nothing is added) and also returns removedFromMissed and missedRemaining (the total of GET /me/missed-questions after it). Errors: 404 QUIZ_SESSION_NOT_FOUND (also another profile’s), 409 QUIZ_ALREADY_SUBMITTED / QUIZ_SESSION_EXPIRED, 400 DUPLICATE_QUESTION / QUESTION_NOT_IN_QUIZ. The first quiz with every question answered (any score) qualifies a pending referral. Rate limited: 60 a minute per IP.',
      security: user, parameters: [{ name: 'id', in: 'path', required: true, schema: str({ format: 'uuid' }) }],
      requestBody: body(obj({ answers: { type: 'array', maxItems: 50, items: obj({ questionId: int(), optionIds: { type: 'array', maxItems: 8, items: int() } }, ['questionId', 'optionIds']) } }, ['answers'])),
      responses: { 200: ok('Graded', obj({ sessionId: str(), practice: bool(), quizGroupId: int({ nullable: true }), score: obj({ correct: int(), total: int(), percent: int() }), sparksEarned: int(), reason: str({ nullable: true, enum: ['FULL', 'REPEAT_REDUCED', 'ALREADY_EARNED_TODAY', 'LOW_SCORE', 'NO_REWARD_SET', null] }), balance: ref('SparksBalance'),
        removedFromMissed: int({ description: 'Practice only: questions answered right and so removed from the missed list' }), missedRemaining: int({ description: 'Practice only: missed questions left for this profile' }),
        results: { type: 'array', items: obj({ questionId: int(), type: str(), correct: bool(), yourOptionIds: { type: 'array', items: int() }, correctOptionIds: { type: 'array', items: int() }, correctAnswer: { type: 'array', items: ref('Bilingual') }, explanation: ref('Bilingual') }) } })), ...errors(400, 401, 403, 404, 409, 429) } }) },
    '/admin/questions': {
      get: op('Admin Questions', 'List questions with filters + paging (Full Admin + Content Editor); correct answers included', {
        description: 'difficulty, type, status and useIn take one value or several separated by commas. quizGroupId=none = questions without a group. search looks in the question, options, explanation, Written by (both languages) and the id.',
        security: admin, parameters: [
          { name: 'mode', in: 'query', schema: str({ enum: ['sanatan', 'satsang'] }) }, { name: 'ageGroup', in: 'query', schema: str({ enum: AGE_GROUP_KEYS }) },
          { name: 'quizGroupId', in: 'query', schema: str({ example: '3 or none' }) }, { name: 'difficulty', in: 'query', schema: str({ example: 'easy,medium' }) },
          { name: 'type', in: 'query', schema: str({ example: 'multiple_choice,true_false' }) }, { name: 'status', in: 'query', schema: str({ example: 'draft' }) },
          { name: 'useIn', in: 'query', schema: str({ example: 'both' }) }, { name: 'sample', in: 'query', schema: str({ enum: ['true', 'false'] }) },
          { name: 'search', in: 'query', schema: str({ maxLength: 200 }) }, { name: 'sort', in: 'query', schema: str({ enum: ['newest', 'oldest', 'updated'], default: 'newest' }) }, ...pageParams],
        responses: { 200: ok('Page', obj({ questions: { type: 'array', items: ref('AdminQuestion') }, page: int(), pageSize: int(), total: int() })), ...errors(400, 401, 403) } }),
      post: op('Admin Questions', 'Create a question (always a draft; audited question.created)', {
        description: `Type rules on every save: multiple_choice 2–6 options with exactly 1 correct; multi_select 2–6 options with ≥ 1 correct; true_false exactly 2 options with 1 correct; arrange_order 2–8 items with unique positions 1..n. Every option needs text, the question needs English or Gujarati. At most ${QUESTION_MAX} characters per question text and ${OPTION_MAX} per option text, English and Gujarati each (GET /admin/questions/config): one entry per text in details, e.g. { field: "options.2.textGu", message: "Gujarati option 3 is 82 characters (max ${OPTION_MAX})" }. 400 QUESTION_INVALID { details: [{ field, message }] } / VALIDATION_ERROR.`,
        security: admin, requestBody: body(ref('QuestionInput')),
        responses: { 201: ok('Created', obj({ question: ref('AdminQuestion') })), ...errors(400, 401, 403) } }),
    },
    '/admin/questions/counts': { get: op('Admin Questions', 'Published questions per mode / age group / quiz group (and quiz group × age group), warning when fewer than 20', {
      security: admin, parameters: [{ name: 'useIn', in: 'query', schema: str({ enum: ['quizzes', 'games'] }), description: 'Count only questions usable there (both included); default: all' }],
      responses: { 200: ok('Counts', obj({ threshold: int({ example: 20 }), useIn: str(), modes: { type: 'array', items: { allOf: [ref('QuestionCountCell'), obj({ mode: str(), withoutGroup: int(),
        ageGroups: { type: 'array', items: { allOf: [ref('QuestionCountCell'), obj({ key: str(), label: str() })] } },
        quizGroups: { type: 'array', items: { allOf: [ref('QuestionCountCell'), obj({ id: int(), name: ref('Bilingual'), active: bool(), ageGroups: { type: 'array', items: { allOf: [ref('QuestionCountCell'), obj({ key: str() })] } } })] } } })] } } })), ...errors(401, 403) } }) },
    '/admin/questions/config': { get: op('Admin Questions', 'The text limits, for live character counters, and the quiz rules, read only (Full Admin + Content Editor)', {
      description: "Count characters as the server does: Unicode code points of the trimmed NFC text, in JavaScript [...text.normalize('NFC').trim()].length (not text.length, not bytes). explanationMax is unchanged. quizRules: the current quiz length and repeat reward %, the same saved values as GET /admin/sparks/config (defaults 20 and 50); read only here, changed with PUT /admin/sparks/config (Full Admin only).",
      security: admin, responses: { 200: ok('Config', obj({ limits: obj({ questionMax: int({ example: QUESTION_MAX }), optionMax: int({ example: OPTION_MAX }), explanationMax: int({ example: 2000 }) }, ['questionMax', 'optionMax', 'explanationMax']), quizRules: obj({ questionsPerQuiz: int({ example: 20 }), quizRepeatRewardPercent: int({ example: 50 }) }, ['questionsPerQuiz', 'quizRepeatRewardPercent']) })), ...errors(401, 403) } }) },
    '/admin/questions/template': { get: op('Admin Questions', "Download the client's question template, NEW layout (.xlsx with How to fill / Questions / Lists tabs; format=csv: the same header as CSV)", {
      security: admin, parameters: [{ name: 'format', in: 'query', schema: str({ enum: ['xlsx', 'csv'], default: 'xlsx' }) }],
      responses: { 200: { description: 'The file', content: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: str({ format: 'binary' }) }, 'text/csv': { schema: str() } } }, ...errors(401, 403, 404) } }) },
    '/admin/questions/export.csv': { get: op('Admin Questions', 'Export the filtered questions in the NEW template layout + ENG. EXPLANATION / GUJ. EXPLANATION (CSV, UTF-8 BOM; audited question.exported)', {
      description: 'Same filters as the list, every page. Columns A … AA of the new template, then ENG. EXPLANATION and GUJ. EXPLANATION (not in the client template; read back when present). STATUS: "Reviewed - Ready to Import" (draft / published) or "Archived", so the file can be imported again. MODE: "Satsang", "Sanatan" or "Sanatan, Satsang". QUIZ GROUP / TOPIC: names with commas. AGE GROUPS: labels with commas, or "All Age Groups". CORRECT ANSWER: 2 / 1,3 / 1 or 2 / IN ORDER (arrange items written in the correct order). CHECK: OK or what stops publishing. Text starting with = + - @ gets a leading apostrophe (taken off again on import). Incomplete drafts (one language missing) come back as row errors, because the new layout needs both languages.',
      security: admin, parameters: ['mode', 'ageGroup', 'quizGroupId', 'difficulty', 'type', 'status', 'useIn', 'sample', 'search', 'sort'].map((n) => ({ name: n, in: 'query', schema: str() })),
      responses: { 200: { description: 'CSV file', content: { 'text/csv': { schema: str() } } }, ...errors(400, 401, 403) } }) },
    '/admin/questions/import/preview': { post: op('Admin Questions', 'Upload the question sheet (.xlsx: tab "Questions", else the first tab whose header matches; or .csv) and check every row; nothing is saved yet', {
      description: 'Two layouts, told apart by the header NAMES (case, spaces and dots do not matter; never by column letters); neither → 400 SHEET_COLUMNS_MISSING { layout, missing }. '
        + '**New layout (client template, Dec 2026):** ENG. QUESTION, GUJ. QUESTION, ENG. OPT. 1-6, GUJ. OPT. 1-6, CORRECT ANSWER, MODE, QUIZ GROUP / TOPIC, AGE GROUPS, DIFFICULTY, QUESTION TYPE, USE IN, STATUS (required); IMAGE FILE NAME, WRITTEN BY, NOTES, Q NO., CHECK, ENG. EXPLANATION, GUJ. EXPLANATION (optional; Q NO. and CHECK are ignored). '
        + 'MODE, QUIZ GROUP / TOPIC and AGE GROUPS take several values with commas: one question can be in both modes. Each quiz group must already exist and belong to one of the chosen modes (needed unless USE IN is Games). AGE GROUPS: labels such as "Bals / Balikas A (5-7)" (spaces, dashes and the bracket do not matter) or "All Age Groups". '
        + `Row errors (both layouts): a question over ${QUESTION_MAX} or an option over ${OPTION_MAX} characters, reported under its own column ("Gujarati option 3 is 82 characters (max ${OPTION_MAX})"). `
        + 'Row errors (new layout): a missing English or Gujarati question, an option filled in one language only, a gap in the options, an answer pointing to a blank option, a wrong answer format, unknown MODE / QUESTION TYPE / DIFFICULTY / USE IN / AGE GROUPS / quiz group values, a group of another mode. True / False: the options may be blank (True / સાચું, False / ખોટું are added); answer 1 or 2. Arrange in Order: items in the correct order, answer IN ORDER (the app gets them shuffled). '
        + '**Old layout:** Q No. … Check with one Y column per age group, one mode, one group (an unknown group name becomes a new group of that mode), read as before. '
        + 'Both layouts: only rows whose STATUS is "Reviewed - Ready to Import" (any case, - or –) are imported; EXAMPLE rows and other statuses are skipped and listed. A question already in the bank (same English or Gujarati text in a shared mode) is skipped, so a sheet can be uploaded again. The preview is kept for 1 hour; confirm imports the ready rows as drafts.',
      security: admin, requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary', description: '.xlsx or .csv, ≤ 5 MB' }) }, ['file']) } } },
      responses: { 200: ok('Preview', { allOf: [obj({ importId: str(), fileName: str(), expiresAt: str() }), ref('QuestionImportReport')] }), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403) } }) },
    '/admin/questions/import/{importId}/confirm': { post: op('Admin Questions', 'Import the ready rows of a preview as DRAFTS (checked again; audited question.imported)', {
      description: 'Rows with errors are left out. 404 IMPORT_NOT_FOUND (unknown, or another admin\'s), 409 IMPORT_ALREADY_CONFIRMED / IMPORT_EXPIRED, 400 NOTHING_TO_IMPORT.',
      security: admin, parameters: [{ name: 'importId', in: 'path', required: true, schema: str() }],
      responses: { 201: ok('Imported', { allOf: [obj({ imported: int(), questionIds: { type: 'array', items: int() }, createdQuizGroups: { type: 'array', items: obj({ id: int(), mode: str(), name: str() }) } }), ref('QuestionImportReport')] }), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/questions/{id}': {
      get: op('Admin Questions', 'One question', { security: admin, parameters: [idParam], responses: { 200: ok('Question', obj({ question: ref('AdminQuestion') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Questions', 'Edit any fields (options are replaced as a whole when sent; audited question.updated from → to)', {
        description: 'The type rules and text limits apply to the whole question, also to texts not sent: a question saved before the limits must be shortened with the first edit (until then it stays as it is and playable). A published question must stay publishable (400 QUESTION_NOT_PUBLISHABLE). Changing the type needs the options too (400 OPTIONS_REQUIRED).',
        security: admin, parameters: [idParam], requestBody: body(ref('QuestionInput')),
        responses: { 200: ok('Updated', obj({ question: ref('AdminQuestion') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Questions', 'Delete a draft (Full Admin only); a published / archived question is archived instead', {
        description: 'Audited question.deleted or question.archived. Content Editor → 403 ROLE_FORBIDDEN.',
        security: admin, parameters: [idParam], responses: { 200: ok('Deleted or archived', obj({ deleted: bool(), archived: bool(), id: int() })), ...errors(401, 403, 404) } }),
    },
    '/admin/questions/{id}/duplicate': { post: op('Admin Questions', 'Copy a question as a new draft (same picture; no stats; a text over the limits → 400 QUESTION_INVALID; audited question.duplicated)', {
      security: admin, parameters: [idParam], responses: { 201: ok('Copy', obj({ question: ref('AdminQuestion') })), ...errors(401, 403, 404) } }) },
    '/admin/questions/{id}/publish': { post: op('Admin Questions', 'Publish (from draft or archived; audited question.published)', {
      description: 'Needs English + Gujarati for the question and every option, ≥ 1 age group, the type rules, and the named picture uploaded: 400 QUESTION_NOT_PUBLISHABLE { details: [{ field, message }] }. 409 STATUS_CONFLICT when already published.',
      security: admin, parameters: [idParam], responses: { 200: ok('Published', obj({ question: ref('AdminQuestion') })), ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/questions/{id}/unpublish': { post: op('Admin Questions', 'Back to draft (from published or archived; audited question.unpublished)', {
      security: admin, parameters: [idParam], responses: { 200: ok('Draft', obj({ question: ref('AdminQuestion') })), ...errors(401, 403, 404, 409) } }) },
    '/admin/questions/{id}/archive': { post: op('Admin Questions', 'Archive (from draft or published; audited question.archived). The app never gets archived questions.', {
      security: admin, parameters: [idParam], responses: { 200: ok('Archived', obj({ question: ref('AdminQuestion') })), ...errors(401, 403, 404, 409) } }) },
    '/admin/questions/{id}/image': {
      put: op('Admin Questions', 'Upload or replace the picture (PNG or JPEG, ≤ 5 MB, ≤ 4096 px a side; audited question.image_uploaded / image_replaced)', {
        description: 'Same media storage as music and Dress Up (/media/questions/<sha256>.png|jpg, cached for good). The file name becomes imageFileName. 400 FILE_REQUIRED / FILE_TYPE_NOT_ALLOWED / IMAGE_INVALID / IMAGE_TOO_LARGE, 413 FILE_TOO_LARGE.',
        security: admin, parameters: [idParam], requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 200: ok('Saved', obj({ question: ref('AdminQuestion') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Questions', 'Remove the picture and its file name (audited question.image_removed)', {
        security: admin, parameters: [idParam], responses: { 200: ok('Removed', obj({ question: ref('AdminQuestion') })), ...errors(401, 403, 404) } }),
    },
    '/admin/quiz-groups': {
      get: op('Admin Questions', 'Quiz groups (inactive too) with question counts', {
        security: admin, parameters: [{ name: 'mode', in: 'query', schema: str({ enum: ['sanatan', 'satsang'] }) }],
        responses: { 200: ok('Groups', obj({ quizGroups: { type: 'array', items: ref('AdminQuizGroup') } })), ...errors(401, 403) } }),
      post: op('Admin Questions', 'Add a quiz group at the end of its mode (audited quiz_group.created)', {
        description: 'type defaults to sabha_range for Satsang and topic for Sanatan. 409 QUIZ_GROUP_EXISTS (same English name in the mode, any case).',
        security: admin, requestBody: body(obj({ mode: str({ enum: ['sanatan', 'satsang'] }), nameEn: str({ maxLength: 100, example: 'Sabha 51-60' }), nameGu: str({ maxLength: 100, nullable: true }), type: str({ enum: ['sabha_range', 'topic'] }), active: bool() }, ['mode', 'nameEn'])),
        responses: { 201: ok('Created', obj({ quizGroup: ref('AdminQuizGroup') })), ...errors(400, 401, 403, 409) } }),
    },
    '/admin/quiz-groups/order': { put: op('Admin Questions', "Set the order of one mode's groups: every id of that mode exactly once (audited quiz_group.reordered)", {
      security: admin, requestBody: body(obj({ mode: str({ enum: ['sanatan', 'satsang'] }), ids: { type: 'array', items: int() } }, ['mode', 'ids'])),
      responses: { 200: ok('Saved', obj({ mode: str(), ids: { type: 'array', items: int() } })), ...errors(400, 401, 403) } }) },
    '/admin/quiz-groups/{id}': {
      patch: op('Admin Questions', 'Edit names / type / active (audited quiz_group.updated). An inactive group hides its questions from the app.', {
        security: admin, parameters: [idParam], requestBody: body(obj({ nameEn: str({ maxLength: 100 }), nameGu: str({ maxLength: 100, nullable: true }), type: str({ enum: ['sabha_range', 'topic'] }), active: bool() })),
        responses: { 200: ok('Updated', obj({ quizGroup: ref('AdminQuizGroup') })), ...errors(400, 401, 403, 404, 409) } }),
      delete: op('Admin Questions', 'Delete an unused group (Full Admin only; 409 QUIZ_GROUP_IN_USE: move the questions or deactivate it; audited quiz_group.deleted)', {
        security: admin, parameters: [idParam], responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404, 409) } }),
    },
    '/admin/learn/sanatan-pdfs': {
      get: op('Admin Learn', 'All Sanatan PDFs in display order (unpublished too) and the upload limits (Full Admin + Content Editor)', {
        security: admin, responses: { 200: ok('PDFs', obj({ pdfs: { type: 'array', items: ref('AdminSanatanPdf') }, limits: ref('SanatanPdfLimits') })), ...errors(401, 403) } }),
      post: op('Admin Learn', 'Upload a PDF (≤ 25 MB) with its texts and an optional cover (audited learn_pdf.uploaded). It goes to the end of the list.', {
        description: 'The extension, the declared type and the content are checked: the server opens the PDF and counts its pages. 400 FILE_REQUIRED / FILE_TYPE_NOT_ALLOWED / PDF_INVALID / PDF_PASSWORD_PROTECTED; cover (PNG / JPEG, ≤ 5 MB, ≤ 4096 px a side): 400 IMAGE_INVALID / IMAGE_TOO_LARGE; 413 FILE_TOO_LARGE; 409 PDF_DUPLICATE (same file already uploaded).',
        security: admin, requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }), cover: str({ format: 'binary' }), titleEn: str({ maxLength: 150 }), titleGu: str({ maxLength: 150 }), descriptionEn: str({ maxLength: 500 }), descriptionGu: str({ maxLength: 500 }), published: str({ enum: ['true', 'false'], default: 'false' }) }, ['file', 'titleEn']) } } },
        responses: { 201: ok('Uploaded', obj({ pdf: ref('AdminSanatanPdf') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 409) } }),
    },
    '/admin/learn/sanatan-pdfs/order': { put: op('Admin Learn', 'Set the display order: every PDF id exactly once, else 400 ORDER_INVALID (audited learn_pdf.reordered)', {
      security: admin, requestBody: body(obj({ ids: { type: 'array', items: int(), example: [2, 1, 3] } }, ['ids'])),
      responses: { 200: ok('Saved', obj({ ids: { type: 'array', items: int() } })), ...errors(400, 401, 403) } }) },
    '/admin/learn/sanatan-pdfs/{id}': {
      get: op('Admin Learn', 'One PDF', { security: admin, parameters: [idParam], responses: { 200: ok('PDF', obj({ pdf: ref('AdminSanatanPdf') })), ...errors(401, 403, 404) } }),
      patch: op('Admin Learn', 'Edit the titles and descriptions; null clears an optional text (audited learn_pdf.updated from → to)', {
        security: admin, parameters: [idParam], requestBody: body(obj({ titleEn: str({ maxLength: 150 }), titleGu: str({ maxLength: 150, nullable: true }), descriptionEn: str({ maxLength: 500, nullable: true }), descriptionGu: str({ maxLength: 500, nullable: true }) })),
        responses: { 200: ok('Updated', obj({ pdf: ref('AdminSanatanPdf') })), ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Learn', 'Delete a PDF entry, its English and Gujarati files and its cover (audited learn_pdf.deleted)', {
        security: admin, parameters: [idParam], responses: { 200: ok('Deleted', obj({ deleted: bool(), id: int() })), ...errors(401, 403, 404) } }),
    },
    '/admin/learn/sanatan-pdfs/{id}/file': { put: op('Admin Learn', 'Replace the PDF file; everything else stays and the old file is removed (audited learn_pdf.replaced)', {
      description: 'Same file rules and errors as the upload; 409 PDF_DUPLICATE also when the file is any entry\'s Gujarati file. A failed upload keeps the current file.',
      security: admin, parameters: [idParam], requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
      responses: { 200: ok('Replaced', obj({ pdf: ref('AdminSanatanPdf') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404, 409) } }) },
    '/admin/learn/sanatan-pdfs/{id}/gujarati-file': {
      put: op('Admin Learn', 'Upload or replace the optional Gujarati PDF (audited learn_pdf.gujarati_uploaded / learn_pdf.gujarati_replaced)', {
        description: 'Same checks as the English file: a real PDF (opened to count pages), ≤ 25 MB, no password (400 FILE_REQUIRED / FILE_TYPE_NOT_ALLOWED / PDF_INVALID / PDF_PASSWORD_PROTECTED, 413 FILE_TOO_LARGE). 409 PDF_DUPLICATE when the file is already any entry\'s English or Gujarati file (the same Gujarati file again is fine). The old Gujarati file is removed; a failed upload keeps it. The English file is not touched.',
        security: admin, parameters: [idParam], requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 200: ok('Saved', obj({ pdf: ref('AdminSanatanPdf') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404, 409) } }),
      delete: op('Admin Learn', 'Remove the Gujarati PDF; the English file stays (audited learn_pdf.gujarati_removed; 404 GUJARATI_FILE_NOT_FOUND when there is none)', {
        security: admin, parameters: [idParam], responses: { 200: ok('Removed', obj({ pdf: ref('AdminSanatanPdf') })), ...errors(401, 403, 404) } }),
    },
    '/admin/learn/sanatan-pdfs/{id}/cover': {
      put: op('Admin Learn', 'Upload or replace the cover: PNG or JPEG, ≤ 5 MB, ≤ 4096 px a side (audited learn_pdf.cover_uploaded / cover_replaced)', {
        security: admin, parameters: [idParam], requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: str({ format: 'binary' }) }, ['file']) } } },
        responses: { 200: ok('Saved', obj({ pdf: ref('AdminSanatanPdf') })), 413: { description: 'File too large', content: json(ref('Error')) }, ...errors(400, 401, 403, 404) } }),
      delete: op('Admin Learn', 'Remove the cover (audited learn_pdf.cover_removed; 404 COVER_NOT_FOUND when none)', {
        security: admin, parameters: [idParam], responses: { 200: ok('Removed', obj({ pdf: ref('AdminSanatanPdf') })), ...errors(401, 403, 404) } }),
    },
    '/admin/learn/sanatan-pdfs/{id}/publish': { post: op('Admin Learn', 'Publish: the app lists it (audited learn_pdf.published)', {
      security: admin, parameters: [idParam], responses: { 200: ok('Published', obj({ pdf: ref('AdminSanatanPdf') })), ...errors(401, 403, 404) } }) },
    '/admin/learn/sanatan-pdfs/{id}/unpublish': { post: op('Admin Learn', 'Hide it from the app (audited learn_pdf.unpublished)', {
      security: admin, parameters: [idParam], responses: { 200: ok('Unpublished', obj({ pdf: ref('AdminSanatanPdf') })), ...errors(401, 403, 404) } }) },
    '/admin/audit-log': { get: op('Admin Audit', 'Who changed what and when (Full Admin, read-only)', {
      security: admin, parameters: ['adminId', 'action', 'entityType', 'from', 'to', 'page', 'pageSize'].map((n) => ({ name: n, in: 'query', schema: str() })), responses: { 200: ok('Audit entries'), ...errors(401, 403) } }) },
  },
};
