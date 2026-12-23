-- Learn tab (Milestone 3): an optional Gujarati PDF file per Sanatan PDF entry (client request, Dec 2026). The English
-- file (pdf_path …) stays required; the Gujarati file has its own size and page count and is stored the same way
-- (MEDIA_DIR/learn/pdfs/<sha256>.pdf, content-hash URL, 1-year immutable cache). All four columns are NULL when there is
-- no Gujarati file. The same PDF cannot be uploaded twice: UNIQUE here, and the API also refuses a file that is already
-- any entry's English or Gujarati file.
ALTER TABLE sanatan_pdfs
  ADD COLUMN pdf_gu_path    VARCHAR(255) NULL AFTER page_count,
  ADD COLUMN pdf_gu_sha256  CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER pdf_gu_path,
  ADD COLUMN pdf_gu_size    INT UNSIGNED NULL AFTER pdf_gu_sha256,
  ADD COLUMN page_count_gu  INT UNSIGNED NULL AFTER pdf_gu_size,
  ADD UNIQUE KEY uq_sanatan_pdfs_gu_sha (pdf_gu_sha256);
