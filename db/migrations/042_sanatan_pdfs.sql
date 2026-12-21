-- Learn tab, part 1 (Milestone 3): the Sanatan PDF library. Nothing is seeded: Loyadham uploads the PDFs in the Admin
-- Panel. All DATETIMEs are UTC.
-- Files live under MEDIA_DIR (learn/pdfs/<sha256>.pdf, learn/covers/<sha256>.png|jpg); the content hash in the file name
-- is the version, so a URL never changes meaning and is served with a 1-year immutable cache (as music, migration 022).
-- The same PDF cannot be uploaded twice (pdf_sha256 UNIQUE); two PDFs may share one cover file.
CREATE TABLE IF NOT EXISTS sanatan_pdfs (
  id              BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title_en        VARCHAR(150) NOT NULL,
  title_gu        VARCHAR(150) NULL,
  description_en  VARCHAR(500) NULL,
  description_gu  VARCHAR(500) NULL,
  pdf_path        VARCHAR(255) NOT NULL,
  pdf_sha256      CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  pdf_size        INT UNSIGNED NOT NULL,
  page_count      INT UNSIGNED NOT NULL,
  cover_path      VARCHAR(255) NULL,
  cover_sha256    CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  cover_width     INT UNSIGNED NULL,
  cover_height    INT UNSIGNED NULL,
  sort_order      INT UNSIGNED NOT NULL,
  is_published    TINYINT(1) NOT NULL DEFAULT 0,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME NOT NULL,
  updated_by      BIGINT UNSIGNED NULL,
  updated_at      DATETIME NULL,
  UNIQUE KEY uq_sanatan_pdfs_sha (pdf_sha256),
  KEY idx_sanatan_pdfs_list (is_published, sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
