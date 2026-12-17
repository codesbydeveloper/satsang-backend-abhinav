-- Quiz gaps against the contract (6.5). All DATETIMEs are UTC.
--
-- quiz_sessions.practice = 1: a practice session made from the profile's missed questions, not a quiz of a group. It
-- never earns Sparks, is never `completed` (referral) and does not change the missed questions or the quiz rewards.
ALTER TABLE quiz_sessions ADD COLUMN practice TINYINT(1) NOT NULL DEFAULT 0 AFTER quiz_group_id;

-- My Missed Questions of ONE playable profile (deleted with it): a question answered wrong in a submitted quiz, until it
-- is answered right in a quiz. quiz_group_id / missed_at = the quiz group and time of the LAST miss. Quizzes submitted
-- before this migration did not keep the answers, so the list starts empty.
CREATE TABLE IF NOT EXISTS profile_missed_questions (
  profile_id     BIGINT UNSIGNED NOT NULL,
  question_id    INT UNSIGNED NOT NULL,
  quiz_group_id  INT UNSIGNED NOT NULL,
  missed_at      DATETIME NOT NULL,
  PRIMARY KEY (profile_id, question_id),
  KEY idx_profile_missed_q (question_id),
  KEY idx_profile_missed_g (quiz_group_id),
  CONSTRAINT fk_profile_missed_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
  CONSTRAINT fk_profile_missed_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
  CONSTRAINT fk_profile_missed_group FOREIGN KEY (quiz_group_id) REFERENCES quiz_groups(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Quiz rules (Admin -> /admin/sparks/config, quizRules). The repeat reward is TO BE CONFIRMED BY LOYADHAM.
INSERT IGNORE INTO app_settings (setting_key, value) VALUES ('quiz_questions_per_quiz', '20'), ('quiz_repeat_reward_percent', '50');
