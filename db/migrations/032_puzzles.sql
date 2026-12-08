-- Puzzles (Milestone 3, contract 6.6), part 1: the framework for every puzzle type + Word Search. All DATETIMEs are UTC.

-- content = JSON per type. word_search: { wordsEn: [{ word, hint }], wordsGu: [{ word, hint }] }.
-- is_sample = placeholder rows from `npm run seed:puzzles-sample`.
CREATE TABLE IF NOT EXISTS puzzles (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  type        ENUM('word_search','guess_difference','jigsaw') NOT NULL,
  title_en    VARCHAR(100) NULL,
  title_gu    VARCHAR(100) NULL,
  status      ENUM('draft','published') NOT NULL DEFAULT 'draft',
  sort_order  SMALLINT NOT NULL DEFAULT 0,
  content     JSON NOT NULL,
  is_sample   TINYINT(1) NOT NULL DEFAULT 0,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME NULL,
  KEY idx_puzzles_pick (status, type, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A puzzle can suit several age groups (keys of src/utils/ageGroup.js), as questions.
CREATE TABLE IF NOT EXISTS puzzle_age_groups (
  puzzle_id  INT UNSIGNED NOT NULL,
  age_group  VARCHAR(30) NOT NULL,
  PRIMARY KEY (puzzle_id, age_group),
  KEY idx_puzzle_age_groups_g (age_group),
  CONSTRAINT fk_puzzle_age_groups_p FOREIGN KEY (puzzle_id) REFERENCES puzzles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The Featured puzzle of a game day (America/New_York).
CREATE TABLE IF NOT EXISTS featured_puzzles (
  featured_date  DATE PRIMARY KEY,
  puzzle_id      INT UNSIGNED NOT NULL,
  updated_by     BIGINT UNSIGNED NULL,
  updated_at     DATETIME NULL,
  CONSTRAINT fk_featured_puzzles_p FOREIGN KEY (puzzle_id) REFERENCES puzzles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One started puzzle of ONE playable profile (deleted with it). content = what was sent to the app at the start, so an
-- admin edit during play changes nothing. Completed once. puzzle_day = the America/New_York game day of the completion;
-- rewarded = 1 when it earned Sparks; sparks_earned includes featured_bonus.
CREATE TABLE IF NOT EXISTS puzzle_sessions (
  id                CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  profile_id        BIGINT UNSIGNED NOT NULL,
  puzzle_id         INT UNSIGNED NULL,
  type              ENUM('word_search','guess_difference','jigsaw') NOT NULL,
  content           JSON NOT NULL,
  created_at        DATETIME NOT NULL,
  expires_at        DATETIME NOT NULL,
  completed_at      DATETIME NULL,
  puzzle_day        DATE NULL,
  duration_seconds  INT UNSIGNED NULL,
  hints_used        SMALLINT UNSIGNED NULL,
  rewarded          TINYINT(1) NOT NULL DEFAULT 0,
  sparks_earned     INT UNSIGNED NOT NULL DEFAULT 0,
  featured_bonus    INT UNSIGNED NOT NULL DEFAULT 0,
  KEY idx_puzzle_sessions_day (profile_id, puzzle_day, puzzle_id),
  CONSTRAINT fk_puzzle_sessions_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
  CONSTRAINT fk_puzzle_sessions_puzzle FOREIGN KEY (puzzle_id) REFERENCES puzzles(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Puzzle Sparks rules (Admin -> /admin/sparks/config, puzzleRules): TO BE CONFIRMED BY LOYADHAM.
INSERT IGNORE INTO app_settings (setting_key, value) VALUES
  ('puzzle_min_seconds_per_word', '3'), ('puzzle_rewards_per_day', '1'), ('puzzle_featured_bonus', '10');
