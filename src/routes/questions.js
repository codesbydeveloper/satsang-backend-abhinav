const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { z } = require('zod');
const { query, tx } = require('../db');
const validate = require('../middleware/validate');
const { questionsSampleLimiter, questionsCheckLimiter } = require('../middleware/rateLimit');
const { badRequest, notFound } = require('../utils/errors');
const { AGE_GROUP_KEYS } = require('../utils/ageGroup');
const Q = require('../utils/questions');

// Question Bank for the app (Milestone 3, chunk 3.1A, contract 6.5), used by Quizzes, Bhakti Blast, Cricket Quest,
// Daily Challenges and Puzzles in later chunks. No login needed (Explore mode plays too); nothing personal here.
// The server is the authority on answers: GET /questions/sample never sends which option is correct (nor the
// explanation, nor the correct order of an arrange question); POST /questions/check grades on the server and only
// then returns the right answer. The encrypted offline pack is a later chunk.
// Both public endpoints are rate limited (60 / minute per IP each), and an answer counts in a question's stats at most
// once per question per IP per hour. /questions/check never awards Sparks: quiz Sparks (chunk 3.2) come only from an
// authenticated, server-verified endpoint.
const router = express.Router();

const MAX_SAMPLE = 50;
const MAX_CHECK = 50;
const STATS_WINDOW_MINUTES = 60;

/** The caller's IP as a keyed hash (the raw IP is never stored). */
const ipHash = (req) => crypto.createHmac('sha256', config.jwtSecret).update('question-stats:' + (req.ip || '')).digest('hex');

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
  const w = ["q.status = 'published'", 'q.mode = ?', "q.use_in IN (?, 'both')", '(q.quiz_group_id IS NULL OR g.is_active = 1)'];
  const p = [f.mode, f.useIn];
  if (f.quizGroup) {
    const g = (await query('SELECT * FROM quiz_groups WHERE id = ? AND mode = ? AND is_active = 1', [f.quizGroup, f.mode]))[0];
    if (!g) throw notFound('QUIZ_GROUP_NOT_FOUND', 'Quiz group not found');
    w.push('q.quiz_group_id = ?'); p.push(f.quizGroup);
  }
  if (f.ageGroup) { w.push('EXISTS (SELECT 1 FROM question_age_groups a WHERE a.question_id = q.id AND a.age_group = ?)'); p.push(f.ageGroup); }
  if (f.difficulty) { w.push('q.difficulty = ?'); p.push(f.difficulty); }
  const rows = await query(`SELECT q.* FROM questions q LEFT JOIN quiz_groups g ON g.id = q.quiz_group_id WHERE ${w.join(' AND ')} ORDER BY RAND() LIMIT ?`, [...p, f.count]);
  res.set('Cache-Control', 'no-store');
  res.json({ requested: f.count, count: rows.length, questions: (await Q.hydrate(rows)).map(Q.appView) });
});

// Grades answers: optionIds = the chosen option (multiple choice, true / false), every chosen option (multi-select)
// or every item in the player's order (arrange). Unknown / unpublished questions come back with correct: null.
router.post('/questions/check', questionsCheckLimiter, validate(z.object({
  answers: z.array(z.object({
    questionId: z.number().int().positive(),
    optionIds: z.array(z.number().int().positive()).max(8),
  })).min(1).max(MAX_CHECK),
})), async (req, res) => {
  const { answers } = req.body;
  if (new Set(answers.map((a) => a.questionId)).size !== answers.length) throw badRequest('DUPLICATE_QUESTION', 'Send each question once');
  const rows = await query("SELECT * FROM questions WHERE id IN (?) AND status = 'published'", [answers.map((a) => a.questionId)]);
  const byId = new Map((await Q.hydrate(rows)).map((h) => [Number(h.row.id), h]));
  const results = answers.map((a) => {
    const h = byId.get(a.questionId);
    if (!h) return { questionId: a.questionId, correct: null, reason: 'QUESTION_UNAVAILABLE' };
    return {
      questionId: a.questionId, type: h.q.type, correct: Q.isRight(h.q, a.optionIds),
      correctOptionIds: Q.correctIds(h.q), explanation: { en: h.row.explanation_en ?? null, gu: h.row.explanation_gu ?? null },
    };
  });
  const graded = results.filter((r) => r.correct !== null);
  if (graded.length) {
    const ip = ipHash(req);
    await tx(async (c) => {
      for (const r of [...graded].sort((x, y) => x.questionId - y.questionId)) {
        // at most once per question per IP per STATS_WINDOW_MINUTES: a new pair, or one last counted before the window
        const fresh = (await c.query('INSERT IGNORE INTO question_stat_seen (question_id, ip_hash, last_counted_at) VALUES (?, ?, UTC_TIMESTAMP())', [r.questionId, ip])).affectedRows === 1
          || (await c.query(`UPDATE question_stat_seen SET last_counted_at = UTC_TIMESTAMP() WHERE question_id = ? AND ip_hash = ?
              AND last_counted_at <= UTC_TIMESTAMP() - INTERVAL ? MINUTE`, [r.questionId, ip, STATS_WINDOW_MINUTES])).affectedRows === 1;
        if (!fresh) continue;
        await c.query(`INSERT INTO question_stats (question_id, times_answered, times_correct, last_answered_at) VALUES (?, 1, ?, UTC_TIMESTAMP())
          ON DUPLICATE KEY UPDATE times_answered = times_answered + 1, times_correct = times_correct + VALUES(times_correct), last_answered_at = UTC_TIMESTAMP()`,
        [r.questionId, r.correct ? 1 : 0]);
      }
    });
    await query('DELETE FROM question_stat_seen WHERE last_counted_at < UTC_TIMESTAMP() - INTERVAL 1 DAY LIMIT 1000');
  }
  res.json({ total: answers.length, graded: graded.length, correctCount: graded.filter((r) => r.correct).length, results });
});

module.exports = router;
