const express = require('express');
const { z } = require('zod');
const validate = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const { puzzleStartLimiter, puzzleCompleteLimiter } = require('../middleware/rateLimit');
const { forbidden } = require('../utils/errors');
const { playingProfile } = require('../utils/profileAccess');
const P = require('../utils/puzzles');
const puzzles = require('../services/puzzles');

// Puzzles for the app (Milestone 3, contract 6.6; rules in services/puzzles.js). Always for the profile PLAYING on this
// device (the session's active profile: a child, or an independent account's own); the parent area → 403.
const router = express.Router();

const playing = (req) => {
  if (!req.profileId) throw forbidden('PROFILE_NOT_ACTIVE', 'Choose the profile that is playing first');
  return playingProfile(req, req.profileId);
};

router.get('/puzzles', requireAuth, async (req, res) => {
  res.json(await puzzles.list(await playing(req)));
});

router.post('/puzzles/:id/start', puzzleStartLimiter, requireAuth, validate(z.object({ id: z.coerce.number().int().positive() }), 'params'), async (req, res) => {
  const p = await playing(req);
  res.status(201).set('Cache-Control', 'no-store').json(await puzzles.start(p, req.validated.params.id));
});

// foundWords: Word Search. Later puzzle types add their own result field.
router.post('/puzzle-sessions/:id/complete', puzzleCompleteLimiter, requireAuth, validate(z.object({ id: z.string().uuid() }), 'params'), validate(z.object({
  foundWords: z.array(z.string().min(1).max(100)).max(P.WORDS.max).optional(),
  durationSeconds: z.number().int().min(0).max(24 * 60 * 60),
  hintsUsed: z.number().int().min(0).max(1000).default(0),
})), async (req, res) => {
  const p = await playing(req);
  res.json(await puzzles.complete(Number(p.id), req.validated.params.id.toLowerCase(), req.body));
});

module.exports = router;
