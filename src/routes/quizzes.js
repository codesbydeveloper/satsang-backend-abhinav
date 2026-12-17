const express = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { quizStartLimiter, quizSubmitLimiter } = require('../middleware/rateLimit');
const { forbidden } = require('../utils/errors');
const { playingProfile } = require('../utils/profileAccess');
const Q = require('../utils/questions');
const quizzes = require('../services/quizzes');

// Quizzes for the app (Milestone 3, chunk 3.2; rules in services/quizzes.js). Always for the profile PLAYING on this
// device (the session's active profile: a child, or an independent account's own); the parent area → 403.
const router = express.Router();

const playing = (req) => {
  if (!req.profileId) throw forbidden('PROFILE_NOT_ACTIVE', 'Choose the profile that is playing first');
  return playingProfile(req, req.profileId);
};

router.get('/quizzes', requireAuth, validate(z.object({ mode: z.enum(Q.MODES).optional() }), 'query'), async (req, res) => {
  res.json(await quizzes.list(await playing(req), req.validated.query));
});

router.post('/quizzes/:groupId/start', quizStartLimiter, requireAuth, validate(z.object({ groupId: z.coerce.number().int().positive() }), 'params'), async (req, res) => {
  const p = await playing(req);
  res.status(201).set('Cache-Control', 'no-store').json(await quizzes.start(p, req.validated.params.groupId));
});

// My Missed Questions (contract 6.5) and practice from them
router.get('/me/missed-questions', requireAuth, validate(z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
}), 'query'), async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await quizzes.missed(await playing(req), req.validated.query));
});

router.post('/me/missed-questions/practice/start', quizStartLimiter, requireAuth, async (req, res) => {
  const p = await playing(req);
  res.status(201).set('Cache-Control', 'no-store').json(await quizzes.startPractice(p));
});

router.post('/quiz-sessions/:id/submit', quizSubmitLimiter, requireAuth, validate(z.object({ id: z.string().uuid() }), 'params'), validate(z.object({
  answers: z.array(z.object({
    questionId: z.number().int().positive(),
    optionIds: z.array(z.number().int().positive()).max(8),
  })).max(quizzes.MAX_QUESTIONS),
})), async (req, res) => {
  const p = await playing(req);
  res.json(await quizzes.submit(Number(p.id), req.validated.params.id.toLowerCase(), req.body.answers));
});

module.exports = router;
