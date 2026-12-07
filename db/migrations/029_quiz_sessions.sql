-- Quizzes (Milestone 3, chunk 3.2). All DATETIMEs are UTC.
--
-- quiz_sessions: one started quiz of ONE playable profile (deleted with it). questions = the JSON answer key as it was
-- at the start (question ids, options, correct answers, explanations), so an admin edit during the quiz cannot change
-- the grading; it never leaves the server before the submit. Submitted once (submitted_at). quiz_day = the calendar
-- day of the submit in DASHBOARD_TIMEZONE; rewarded = 1 when it earned that day's Sparks for the group.
CREATE TABLE IF NOT EXISTS quiz_sessions (
  id              CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  profile_id      BIGINT UNSIGNED NOT NULL,
  quiz_group_id   INT UNSIGNED NULL,
  questions       LONGTEXT NOT NULL,
  total           TINYINT UNSIGNED NOT NULL,
  created_at      DATETIME NOT NULL,
  expires_at      DATETIME NOT NULL,
  submitted_at    DATETIME NULL,
  quiz_day        DATE NULL,
  correct_count   TINYINT UNSIGNED NULL,
  rewarded        TINYINT(1) NOT NULL DEFAULT 0,
  sparks_earned   INT UNSIGNED NOT NULL DEFAULT 0,
  KEY idx_quiz_sessions_day (profile_id, quiz_day, quiz_group_id),
  CONSTRAINT fk_quiz_sessions_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
  CONSTRAINT fk_quiz_sessions_group FOREIGN KEY (quiz_group_id) REFERENCES quiz_groups(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Quiz Sparks rules (Admin -> /admin/sparks/config, quizRules): TO BE CONFIRMED BY LOYADHAM.
INSERT IGNORE INTO app_settings (setting_key, value) VALUES ('quiz_min_score_percent', '50'), ('quiz_rewards_per_group_per_day', '1');

-- Why an Explore entry was rejected (explore-import no longer trusts the device's Sparks).
ALTER TABLE explore_import_items ADD COLUMN reject_reason VARCHAR(40) NULL AFTER status;
