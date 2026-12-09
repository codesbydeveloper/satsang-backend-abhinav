const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const validate = require('../middleware/validate');
const { questionsSampleLimiter } = require('../middleware/rateLimit');
const { notFound } = require('../utils/errors');
const { AGE_GROUP_KEYS } = require('../utils/ageGroup');
const Q = require('../utils/questions');

// Question Bank for the app (Milestone 3, chunk 3.1A, contract 6.5), used by Quizzes, Bhakti Blast, Cricket Quest,
// Daily Challenges and Puzzles in later chunks. No login needed (Explore mode plays too); nothing personal here.
// GET /questions/sample never sends which option is correct (nor the explanation, nor the correct order of an arrange
// question); rate limited (60 / minute per IP). Nothing here grades answers: quizzes are graded by the logged-in
// POST /quiz-sessions/:id/submit (services/quizzes.js); Bhakti Blast, Cricket Quest and Puzzles will need their own
// logged-in grading. The encrypted offline pack is a later chunk.
const router = express.Router();

const MAX_SAMPLE = 50;

router.get('/quiz-groups', validate(z.object({ mode: z.enum(Q.MODES).optional() }), 'query'), async (req, res) => {
  const { mode } = req.validated.query;
  const rows = await query(`SELECT * FROM quiz_groups WHERE is_active = 1 ${mode ? 'AND mode = ?' : ''} ORDER BY mode, sort_order, id`, mode ? [mode] : []);
  res.json({ quizGroups: rows.map(Q.groupView) });
});

router.get('/questions/sample', questionsSampleLimiter, validate(z.object({
  mode: z.enum(Q.MODES),
  ageGroup: z.enum(AGE_GROUP_KEYS).optional(),
  quizGroup: z.coerce.number().int().positive().optional(),
  difficulty: z.enum(Q.DIFFICULTIES).optional(),
  useIn: z.enum(['quizzes', 'games']).default('quizzes'),
  count: z.coerce.number().int().min(1).max(MAX_SAMPLE).default(20),
}), 'query'), async (req, res) => {
  const f = req.validated.query;
  // In this mode (a question can be in both); hidden when every group it has in this mode is inactive.
  const w = ["q.status = 'published'", 'FIND_IN_SET(?, q.modes)', "q.use_in IN (?, 'both')",
    `(NOT EXISTS (SELECT 1 FROM question_quiz_groups qg JOIN quiz_groups g ON g.id = qg.quiz_group_id WHERE qg.question_id = q.id AND g.mode = ?)
      OR EXISTS (SELECT 1 FROM question_quiz_groups qg JOIN quiz_groups g ON g.id = qg.quiz_group_id WHERE qg.question_id = q.id AND g.mode = ? AND g.is_active = 1))`];
  const p = [f.mode, f.useIn, f.mode, f.mode];
  if (f.quizGroup) {
    const g = (await query('SELECT * FROM quiz_groups WHERE id = ? AND mode = ? AND is_active = 1', [f.quizGroup, f.mode]))[0];
    if (!g) throw notFound('QUIZ_GROUP_NOT_FOUND', 'Quiz group not found');
    w.push('EXISTS (SELECT 1 FROM question_quiz_groups qg WHERE qg.question_id = q.id AND qg.quiz_group_id = ?)'); p.push(f.quizGroup);
  }
  if (f.ageGroup) { w.push('EXISTS (SELECT 1 FROM question_age_groups a WHERE a.question_id = q.id AND a.age_group = ?)'); p.push(f.ageGroup); }
  if (f.difficulty) { w.push('q.difficulty = ?'); p.push(f.difficulty); }
  const rows = await query(`SELECT q.* FROM questions q WHERE ${w.join(' AND ')} ORDER BY RAND() LIMIT ?`, [...p, f.count]);
  res.set('Cache-Control', 'no-store');
  res.json({ requested: f.count, count: rows.length, questions: (await Q.hydrate(rows)).map(Q.appView) });
});

module.exports = router;
