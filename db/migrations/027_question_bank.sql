-- Question Bank (Milestone 3, chunk 3.1A, contract 6.5): ONE shared bank used by Quizzes, Bhakti Blast, Cricket Quest,
-- Daily Challenges and Puzzles. All DATETIMEs are UTC (UTC_TIMESTAMP()). Correct answers never leave the server
-- before the player answers (GET /questions/sample strips them; POST /questions/check grades on the server).

-- Quiz groups: Satsang = a Sabha range ("Sabha 1-10"), Sanatan = a topic ("Bhagavad Gita"). Ordered per mode.
CREATE TABLE IF NOT EXISTS quiz_groups (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  mode        ENUM('sanatan','satsang') NOT NULL,
  name_en     VARCHAR(100) NOT NULL,
  name_gu     VARCHAR(100) NULL,
  group_type  ENUM('sabha_range','topic') NOT NULL,
  sort_order  SMALLINT NOT NULL DEFAULT 0,
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME NULL,
  UNIQUE KEY uq_quiz_groups_name (mode, name_en),
  KEY idx_quiz_groups_order (mode, sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Questions. has_en / has_gu = the question AND every option have text in that language (kept by the server on every
-- write); publishing needs both and at least one age group. image_file_name = the name from the client's sheet (or
-- the uploaded file's name); image_path is set once the picture is uploaded (same media storage as music / Dress Up).
-- is_sample = placeholder rows from `npm run seed:questions-sample` (to be replaced by Loyadham's bank).
CREATE TABLE IF NOT EXISTS questions (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  mode             ENUM('sanatan','satsang') NOT NULL,
  quiz_group_id    INT UNSIGNED NULL,
  question_type    ENUM('multiple_choice','multi_select','true_false','arrange_order') NOT NULL,
  text_en          VARCHAR(1000) NULL,
  text_gu          VARCHAR(1000) NULL,
  explanation_en   VARCHAR(2000) NULL,
  explanation_gu   VARCHAR(2000) NULL,
  difficulty       ENUM('easy','medium','hard') NOT NULL,
  use_in           ENUM('quizzes','games','both') NOT NULL DEFAULT 'both',
  status           ENUM('draft','published','archived') NOT NULL DEFAULT 'draft',
  has_en           TINYINT(1) NOT NULL DEFAULT 0,
  has_gu           TINYINT(1) NOT NULL DEFAULT 0,
  image_file_name  VARCHAR(255) NULL,
  image_path       VARCHAR(255) NULL,
  image_sha256     CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  image_width      SMALLINT UNSIGNED NULL,
  image_height     SMALLINT UNSIGNED NULL,
  written_by       VARCHAR(100) NULL,
  notes            VARCHAR(1000) NULL,
  is_sample        TINYINT(1) NOT NULL DEFAULT 0,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_by       BIGINT UNSIGNED NULL,
  updated_at       DATETIME NULL,
  published_at     DATETIME NULL,
  KEY idx_questions_pick (status, mode, quiz_group_id, use_in),
  KEY idx_questions_created (created_at),
  CONSTRAINT fk_questions_group FOREIGN KEY (quiz_group_id) REFERENCES quiz_groups(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Options. multiple_choice / multi_select / true_false: is_correct. arrange_order: correct_position 1..n (unique per
-- question), is_correct = 0. sort_order = the order the admin wrote them in (the app shuffles where it should).
CREATE TABLE IF NOT EXISTS question_options (
  id                INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  question_id       INT UNSIGNED NOT NULL,
  text_en           VARCHAR(500) NULL,
  text_gu           VARCHAR(500) NULL,
  is_correct        TINYINT(1) NOT NULL DEFAULT 0,
  correct_position  TINYINT UNSIGNED NULL,
  sort_order        TINYINT UNSIGNED NOT NULL,
  KEY idx_question_options_q (question_id, sort_order),
  CONSTRAINT fk_question_options_q FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A question can suit several age groups (keys of src/utils/ageGroup.js).
CREATE TABLE IF NOT EXISTS question_age_groups (
  question_id  INT UNSIGNED NOT NULL,
  age_group    VARCHAR(30) NOT NULL,
  PRIMARY KEY (question_id, age_group),
  KEY idx_question_age_groups_g (age_group),
  CONSTRAINT fk_question_age_groups_q FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Basic stats: answers graded by POST /questions/check.
CREATE TABLE IF NOT EXISTS question_stats (
  question_id      INT UNSIGNED PRIMARY KEY,
  times_answered   INT UNSIGNED NOT NULL DEFAULT 0,
  times_correct    INT UNSIGNED NOT NULL DEFAULT 0,
  last_answered_at DATETIME NULL,
  CONSTRAINT fk_question_stats_q FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Sheet imports waiting for confirmation (preview → confirm). Single use, the same admin, expires after 1 hour.
-- rows = the parsed sheet rows (JSON); they are validated again on confirm.
CREATE TABLE IF NOT EXISTS question_imports (
  id            CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  admin_id      BIGINT UNSIGNED NOT NULL,
  file_name     VARCHAR(255) NULL,
  `rows`        LONGTEXT NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at    DATETIME NOT NULL,
  confirmed_at  DATETIME NULL,
  KEY idx_question_imports_exp (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The client's starting groups (template "Lists" tab, column H). Admin-editable.
INSERT IGNORE INTO quiz_groups (mode, name_en, group_type, sort_order) VALUES
  ('satsang', 'Sabha 1-10', 'sabha_range', 1), ('satsang', 'Sabha 11-20', 'sabha_range', 2), ('satsang', 'Sabha 21-30', 'sabha_range', 3),
  ('satsang', 'Sabha 31-40', 'sabha_range', 4), ('satsang', 'Sabha 41-50', 'sabha_range', 5),
  ('sanatan', 'Bhagavad Gita', 'topic', 1), ('sanatan', 'Ramayana', 'topic', 2), ('sanatan', 'Mahabharata', 'topic', 3),
  ('sanatan', 'Festivals', 'topic', 4), ('sanatan', 'Avatars', 'topic', 5), ('sanatan', 'Vedas & Upanishads', 'topic', 6),
  ('sanatan', 'General Sanatan', 'topic', 7);
