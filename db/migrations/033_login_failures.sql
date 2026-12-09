-- App login by email OR username (POST /auth/login { identifier, password }): a failure throttle per typed identifier.
-- key_hash = HMAC-SHA256 of the normalised identifier (email lower-cased, or username NFC + lower-cased), so no email or
-- username is stored here. A row exists for any identifier, registered or not, so the block never tells whether an
-- account exists. 10 failures within 15 minutes → blocked for 15 minutes; a successful login deletes the row.
-- All DATETIMEs are UTC.
CREATE TABLE IF NOT EXISTS login_failures (
  key_hash          CHAR(64) NOT NULL PRIMARY KEY,
  failures          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  window_started_at DATETIME NOT NULL,
  locked_until      DATETIME NULL,
  KEY ix_login_failures_window (window_started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
