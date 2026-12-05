-- Question Bank stats (chunk 3.1A follow-up): POST /questions/check is public, so an answer counts in a question's
-- stats at most once per question per IP per hour. ip_hash = HMAC-SHA256 of the IP (the raw IP is never stored);
-- rows older than a day are deleted by the endpoint itself.
CREATE TABLE IF NOT EXISTS question_stat_seen (
  question_id      INT UNSIGNED NOT NULL,
  ip_hash          CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  last_counted_at  DATETIME NOT NULL,
  PRIMARY KEY (question_id, ip_hash),
  KEY idx_question_stat_seen_time (last_counted_at),
  CONSTRAINT fk_question_stat_seen_q FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
