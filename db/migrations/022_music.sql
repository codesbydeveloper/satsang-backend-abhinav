-- Audio & Background Music (Milestone 2, chunk 2.4A, contract section 7). Nothing is seeded: Loyadham uploads the
-- real tracks and the opening jingle in the Admin Panel; until then the app offers "No Music" only and plays no jingle.
-- Files live under MEDIA_DIR (music/<sha256>.<ext>, jingle/<sha256>.<ext>); the content hash in the file name is the
-- version, so a URL never changes meaning and is served with a 1-year immutable cache.

-- Background music tracks. featured_slot 1–3 = one of the (up to) 3 tracks the app offers; NULL = not offered.
-- One track per slot (UNIQUE; NULLs do not collide). The same file cannot be uploaded twice (file_sha256 UNIQUE).
CREATE TABLE IF NOT EXISTS music_tracks (
  id             BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title_en       VARCHAR(100) NOT NULL,
  title_gu       VARCHAR(100) NULL,
  file_path      VARCHAR(255) NOT NULL,
  file_sha256    CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mime_type      VARCHAR(40) NOT NULL,
  duration_ms    INT UNSIGNED NOT NULL,
  size_bytes     INT UNSIGNED NOT NULL,
  is_active      TINYINT(1) NOT NULL DEFAULT 1,
  featured_slot  TINYINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME NOT NULL,
  updated_by     BIGINT UNSIGNED NULL,
  updated_at     DATETIME NULL,
  UNIQUE KEY uq_music_tracks_sha (file_sha256),
  UNIQUE KEY uq_music_tracks_slot (featured_slot),
  CONSTRAINT chk_music_tracks_slot CHECK (featured_slot IS NULL OR featured_slot BETWEEN 1 AND 3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The opening jingle (the sound played when the app opens): at most one row (id = 1). No row = no jingle.
CREATE TABLE IF NOT EXISTS audio_jingle (
  id           TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  file_path    VARCHAR(255) NOT NULL,
  file_sha256  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  mime_type    VARCHAR(40) NOT NULL,
  duration_ms  INT UNSIGNED NOT NULL,
  size_bytes   INT UNSIGNED NOT NULL,
  updated_by   BIGINT UNSIGNED NULL,
  updated_at   DATETIME NOT NULL,
  CONSTRAINT chk_audio_jingle_one CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
