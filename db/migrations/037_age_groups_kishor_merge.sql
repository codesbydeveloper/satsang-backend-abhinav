-- New age groups (Loyadham, approved in writing 12 Dec 2026): 9 groups become 8 (src/utils/ageGroup.js).
--   Kishors/Kishoris A (13-15) + Kishors/Kishoris B (16-18) -> ONE group, new key 'Kishors/Kishoris' (label "Kishor/Kishori", 13-25).
--   Yuvak/Yuvatis A is now 26-39 and Yuvaks/Yuvatis B 40-55: same keys, so nothing is renamed for them here.
-- Profiles that change group by DOB (19-25 -> Kishor, 36-39 -> Yuvak A) are moved by refreshAllAgeGroups(), which
-- `npm run migrate` runs after the migrations (and the server at start and every 6 hours): only it knows the
-- America/New_York date. Admin overrides to Yuvak A / B are kept (decision 12 Dec 2026; the migrate check lists them).
-- Content tagged Yuvak A is NOT re-tagged (decision 12 Dec 2026).

-- 1. Stop BEFORE changing anything if the Kishor A and B rewards differ: Loyadham must choose the merged value.
--    Fails with "Check constraint 'm037_kishor_a_b_rewards_differ_ask_loyadham' is violated".
CREATE TEMPORARY TABLE m037_reward_check (
  same_value TINYINT NOT NULL,
  CONSTRAINT m037_kishor_a_b_rewards_differ_ask_loyadham CHECK (same_value = 1)
);
INSERT INTO m037_reward_check (same_value)
  SELECT COUNT(DISTINCT sparks) = 1 AND COUNT(DISTINCT default_sparks) = 1 FROM sparks_reward_config
  WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B') GROUP BY activity;
DROP TEMPORARY TABLE m037_reward_check;

-- 2. Backups of everything this change touches (the A/B split cannot be rebuilt otherwise). Keep until the client has
--    signed off, then drop. Profiles: every profile's group before the move, as the DOB refresh moves more of them.
CREATE TABLE IF NOT EXISTS bak_037_profiles AS
  SELECT id AS profile_id, age_group, age_group_override, UTC_TIMESTAMP() AS backed_up_at FROM profiles;
CREATE TABLE IF NOT EXISTS bak_037_question_age_groups AS
  SELECT question_id, age_group FROM question_age_groups WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');
CREATE TABLE IF NOT EXISTS bak_037_puzzle_age_groups AS
  SELECT puzzle_id, age_group FROM puzzle_age_groups WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');
CREATE TABLE IF NOT EXISTS bak_037_sparks_reward_config AS
  SELECT * FROM sparks_reward_config WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');

START TRANSACTION;

-- 3. Rewards: the Kishor rows take the (identical, checked above) A/B values.
INSERT IGNORE INTO sparks_reward_config (activity, age_group, sparks, default_sparks, is_default, updated_by, updated_at)
  SELECT activity, 'Kishors/Kishoris', MAX(sparks), MAX(default_sparks), MIN(is_default), MAX(updated_by), MAX(updated_at)
  FROM sparks_reward_config WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B') GROUP BY activity;
DELETE FROM sparks_reward_config WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');

-- 4. Questions and puzzles tagged A or B -> Kishor (a question tagged both gets one row: the primary key dedupes).
INSERT IGNORE INTO question_age_groups (question_id, age_group)
  SELECT DISTINCT question_id, 'Kishors/Kishoris' FROM question_age_groups WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');
DELETE FROM question_age_groups WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');
INSERT IGNORE INTO puzzle_age_groups (puzzle_id, age_group)
  SELECT DISTINCT puzzle_id, 'Kishors/Kishoris' FROM puzzle_age_groups WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');
DELETE FROM puzzle_age_groups WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');

-- 5. Profiles: admin overrides and stored groups A or B -> Kishor.
UPDATE profiles SET age_group_override = 'Kishors/Kishoris' WHERE age_group_override IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');
UPDATE profiles SET age_group = 'Kishors/Kishoris' WHERE age_group IN ('Kishors/Kishoris A', 'Kishors/Kishoris B');

COMMIT;
