const rateLimit = require('express-rate-limit');
const config = require('../config');

// Rate limits are off in tests, except for a limiter a test switches on (testing.enabled = true) to check it.
const testing = { enabled: false };
const make = (windowMs, limit, code = 'RATE_LIMITED', { testable = false, keyGenerator } = {}) => rateLimit({
  windowMs, limit, ...(keyGenerator ? { keyGenerator } : {}), standardHeaders: 'draft-7', legacyHeaders: false,
  skip: () => config.env === 'test' && !(testable && testing.enabled),
  handler: (_req, res) => res.status(429).json({ error: { code, message: 'Too many attempts. Please wait and try again.' } }),
});

module.exports = {
  testing,
  // Question Bank, quizzes and puzzles: per IP, each endpoint separately
  questionsSampleLimiter: make(60 * 1000, 60, 'RATE_LIMITED', { testable: true }),   // GET /questions/sample
  quizStartLimiter: make(60 * 1000, 60, 'RATE_LIMITED', { testable: true }),         // POST /quizzes/:groupId/start, /me/missed-questions/practice/start
  quizSubmitLimiter: make(60 * 1000, 60, 'RATE_LIMITED', { testable: true }),        // POST /quiz-sessions/:id/submit
  puzzleStartLimiter: make(60 * 1000, 60, 'RATE_LIMITED', { testable: true }),       // POST /puzzles/:id/start
  puzzleCompleteLimiter: make(60 * 1000, 60, 'RATE_LIMITED', { testable: true }),    // POST /puzzle-sessions/:id/complete
  puzzleHintLimiter: make(60 * 1000, 60, 'RATE_LIMITED', { testable: true }),        // POST /puzzle-sessions/:id/hint
  // POST /puzzle-sessions/:id/tap: per puzzle session, not per IP (Guess the Difference; wrong taps are limited too)
  puzzleTapLimiter: make(60 * 1000, 120, 'RATE_LIMITED', { testable: true, keyGenerator: (req) => `puzzle-tap:${String(req.params.id).toLowerCase()}` }),
  authLimiter: make(15 * 60 * 1000, 30),          // register / login / refresh
  codeLimiter: make(60 * 60 * 1000, 10),          // anything that sends an email code
  usernameLimiter: make(60 * 1000, 30),           // username availability checks
  adminLimiter: make(15 * 60 * 1000, 20),         // admin login (email + password)
  adminOtpLimiter: make(15 * 60 * 1000, 20),      // admin verify-otp (per IP; each code also allows only 5 tries)
  adminResendLimiter: make(15 * 60 * 1000, 10),   // admin resend-otp (per IP; each login also allows only 5 resends)
  adminRefreshLimiter: make(15 * 60 * 1000, 60),  // admin refresh (per IP)
  adminInviteLimiter: make(15 * 60 * 1000, 20),   // public invite check / accept-invite (per IP)
  feedbackLimiter: make(60 * 60 * 1000, 20, 'FEEDBACK_RATE_LIMITED'),   // POST /feedback (per IP; the account limit is in the route)
  sheetExportLimiter: make(60 * 60 * 1000, 30),   // GET /export/sheet (Google Sheet sync, per IP)
  spinWinnersLimiter: make(60 * 1000, 30),        // GET /spin/winners/today (public, per IP; the answer is cached 60 s)
  generalLimiter: make(60 * 1000, 300),
};
