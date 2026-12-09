-- Question import, new client template (Dec 2026): one question can belong to BOTH modes (Satsang and Sanatan) and to
-- several quiz groups, without being duplicated.
--
-- questions.modes        = every mode of the question (SET: 'sanatan', 'satsang' or both). Read by the app and the
--                          Admin Panel instead of questions.mode.
-- question_quiz_groups   = every quiz group of the question (each group still belongs to one mode, and that mode must
--                          be one of the question's modes). Quizzes pick questions through this table, so a question
--                          with a Satsang group and a Sanatan group appears in both modes' quizzes.
--
-- questions.mode and questions.quiz_group_id stay, always written as the FIRST mode / FIRST group, so older code and a
-- rollback keep working. Nothing new reads them.

ALTER TABLE questions ADD COLUMN modes SET('sanatan','satsang') NOT NULL DEFAULT '' AFTER mode;
UPDATE questions SET modes = mode;

CREATE TABLE IF NOT EXISTS question_quiz_groups (
  question_id    INT UNSIGNED NOT NULL,
  quiz_group_id  INT UNSIGNED NOT NULL,
  sort_order     TINYINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (question_id, quiz_group_id),
  KEY idx_question_quiz_groups_g (quiz_group_id),
  CONSTRAINT fk_question_quiz_groups_q FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
  CONSTRAINT fk_question_quiz_groups_g FOREIGN KEY (quiz_group_id) REFERENCES quiz_groups(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO question_quiz_groups (question_id, quiz_group_id, sort_order)
  SELECT id, quiz_group_id, 1 FROM questions WHERE quiz_group_id IS NOT NULL;
