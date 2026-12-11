-- Streak milestone bonuses (client request, Dec 2026), in addition to the daily Streak Bonus amounts.
-- When counting a game day makes a profile's streak reach `day`, `sparks` are credited at once (ledger type
-- streak_milestone). Edited by a Full Admin (/admin/home/streak-milestones); an inactive row pays nothing.
CREATE TABLE IF NOT EXISTS streak_milestones (
  day         SMALLINT UNSIGNED NOT NULL PRIMARY KEY,
  sparks      INT UNSIGNED NOT NULL,
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME NULL,
  CONSTRAINT chk_streak_milestones_day CHECK (day BETWEEN 2 AND 3650),
  CONSTRAINT chk_streak_milestones_sparks CHECK (sparks <= 10000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO streak_milestones (day, sparks) VALUES (30, 25), (100, 50), (365, 150);
