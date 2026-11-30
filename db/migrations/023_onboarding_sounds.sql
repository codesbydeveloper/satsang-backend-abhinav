-- Onboarding sounds (client request, Milestone 2 audio): like the opening jingle, Loyadham uploads them in the Admin Panel.
--   onboarding = background loop on Welcome / Sign up / profile setup; congrats = one-shot on the Congratulations page.
-- At most one row per sound; no row = no sound (the app plays nothing). Files: MEDIA_DIR/<sound_key>/<sha256>.<ext>.
CREATE TABLE IF NOT EXISTS audio_sounds (
  sound_key    VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  file_path    VARCHAR(255) NOT NULL,
  file_sha256  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mime_type    VARCHAR(40) NOT NULL,
  duration_ms  INT UNSIGNED NOT NULL,
  size_bytes   INT UNSIGNED NOT NULL,
  updated_by   BIGINT UNSIGNED NULL,
  updated_at   DATETIME NOT NULL,
  CONSTRAINT chk_audio_sounds_key CHECK (sound_key IN ('onboarding', 'congrats'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
