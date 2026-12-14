const express = require('express');
const { z } = require('zod');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { AGE_GROUP_KEYS } = require('../../utils/ageGroup');
const sparks = require('../../services/sparks');
const quizzes = require('../../services/quizzes');
const puzzles = require('../../services/puzzles');
const { QUIZ_SETTINGS, PUZZLE_SETTINGS, writeSettings } = require('../../utils/appSettings');

// Sparks reward config (Milestone 2, contract 8.1): Sparks per activity AND per age group, changed here without an
// app release. Full Admin only. Seeded values are defaults to be confirmed by Loyadham (isDefault: true).
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin'));

// + quizRules: when a quiz earns its Sparks (minimum score, rewards per quiz group per day).
// + puzzleRules: when a puzzle does (fastest believable time, rewards per puzzle per day) and the Featured bonus.
const configView = async () => ({ ...(await sparks.getRewardConfig()), quizRules: await quizzes.getRules(), puzzleRules: await puzzles.getRules() });

router.get('/config', async (_req, res) => {
  res.json(await configView());
});

// Partial update: only the rows sent change. Audited "sparks.config_changed" with each change (from → to).
const rule = (d) => z.number().int().min(d.min).max(d.max).optional();
const putSchema = z.object({
  rewards: z.array(z.object({
    activity: z.enum(sparks.REWARD_ACTIVITIES),
    ageGroup: z.enum(AGE_GROUP_KEYS),
    sparks: z.number().int().min(0).max(sparks.MAX_REWARD),
  })).min(1).max(sparks.REWARD_ACTIVITIES.length * AGE_GROUP_KEYS.length)
    .refine((list) => new Set(list.map((r) => `${r.activity}|${r.ageGroup}`)).size === list.length, 'Each activity + age group only once').optional(),
  quizRules: z.object({
    minScorePercent: rule(QUIZ_SETTINGS.quiz_min_score_percent),
    rewardsPerGroupPerDay: rule(QUIZ_SETTINGS.quiz_rewards_per_group_per_day),
  }).refine((r) => Object.keys(r).length > 0, 'Send at least one rule').optional(),
  puzzleRules: z.object({
    minSecondsPerWord: rule(PUZZLE_SETTINGS.puzzle_min_seconds_per_word),
    minSecondsPerDifference: rule(PUZZLE_SETTINGS.puzzle_min_seconds_per_difference),
    rewardsPerPuzzlePerDay: rule(PUZZLE_SETTINGS.puzzle_rewards_per_day),
    featuredBonus: rule(PUZZLE_SETTINGS.puzzle_featured_bonus),
  }).refine((r) => Object.keys(r).length > 0, 'Send at least one rule').optional(),
}).refine((b) => b.rewards || b.quizRules || b.puzzleRules, 'Send rewards, quizRules or puzzleRules');
router.put('/config', validate(putSchema), async (req, res) => {
  const { rewards = [], quizRules = {}, puzzleRules = {} } = req.body;
  const changed = await sparks.setRewardConfig(rewards, req.admin.id);
  const before = await quizzes.getRules();
  const values = {};
  if (quizRules.minScorePercent !== undefined) values.quiz_min_score_percent = quizRules.minScorePercent;
  if (quizRules.rewardsPerGroupPerDay !== undefined) values.quiz_rewards_per_group_per_day = quizRules.rewardsPerGroupPerDay;
  await writeSettings(values, req.admin.id, QUIZ_SETTINGS);
  const quizRulesChanged = Object.keys(quizRules).filter((k) => quizRules[k] !== before[k]).map((k) => ({ rule: k, from: before[k], to: quizRules[k] }));
  const puzzlesBefore = await puzzles.getRules();
  const puzzleValues = {};
  if (puzzleRules.minSecondsPerWord !== undefined) puzzleValues.puzzle_min_seconds_per_word = puzzleRules.minSecondsPerWord;
  if (puzzleRules.minSecondsPerDifference !== undefined) puzzleValues.puzzle_min_seconds_per_difference = puzzleRules.minSecondsPerDifference;
  if (puzzleRules.rewardsPerPuzzlePerDay !== undefined) puzzleValues.puzzle_rewards_per_day = puzzleRules.rewardsPerPuzzlePerDay;
  if (puzzleRules.featuredBonus !== undefined) puzzleValues.puzzle_featured_bonus = puzzleRules.featuredBonus;
  await writeSettings(puzzleValues, req.admin.id, PUZZLE_SETTINGS);
  const puzzleRulesChanged = Object.keys(puzzleRules).filter((k) => puzzleRules[k] !== puzzlesBefore[k]).map((k) => ({ rule: k, from: puzzlesBefore[k], to: puzzleRules[k] }));
  if (changed.length || quizRulesChanged.length || puzzleRulesChanged.length) {
    await audit(req, 'sparks.config_changed', { entityType: 'sparks_reward_config',
      details: { ...(changed.length ? { changes: changed } : {}), ...(quizRulesChanged.length ? { quizRules: quizRulesChanged } : {}),
        ...(puzzleRulesChanged.length ? { puzzleRules: puzzleRulesChanged } : {}) } });
  }
  res.json({ changed, quizRulesChanged, puzzleRulesChanged, ...(await configView()) });
});

module.exports = router;
