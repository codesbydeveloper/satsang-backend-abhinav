-- Puzzles (Milestone 3, contract 6.6), part 3: Jigsaw. All DATETIMEs are UTC.
--
-- puzzles.content for type jigsaw (no schema change: content is JSON):
--   { image: { path, sha256, width, height, size, fileName } | null }. Pictures live in MEDIA_DIR/puzzles.
-- puzzle_sessions.content for type jigsaw: { image, rows, cols, rotation }, as it was for the profile's age group at the start.

-- The moves the app reports when a Jigsaw is completed (NULL for the other types).
ALTER TABLE puzzle_sessions ADD COLUMN moves INT UNSIGNED NULL AFTER hints_used;

-- Jigsaw rules (Admin -> /admin/sparks/config, puzzleRules): TO BE CONFIRMED BY LOYADHAM.
-- Pieces and rotation (1 = on) per age group: src/utils/appSettings.js has the same defaults.
INSERT IGNORE INTO app_settings (setting_key, value) VALUES
  ('puzzle_min_seconds_per_piece', '2'),
  ('puzzle_jigsaw_pieces_shishu', '9'),   ('puzzle_jigsaw_rotation_shishu', '0'),
  ('puzzle_jigsaw_pieces_bals_a', '12'),  ('puzzle_jigsaw_rotation_bals_a', '0'),
  ('puzzle_jigsaw_pieces_bals_b', '16'),  ('puzzle_jigsaw_rotation_bals_b', '0'),
  ('puzzle_jigsaw_pieces_bals_c', '25'),  ('puzzle_jigsaw_rotation_bals_c', '1'),
  ('puzzle_jigsaw_pieces_kishor', '36'),  ('puzzle_jigsaw_rotation_kishor', '1'),
  ('puzzle_jigsaw_pieces_yuvak_a', '49'), ('puzzle_jigsaw_rotation_yuvak_a', '1'),
  ('puzzle_jigsaw_pieces_yuvak_b', '49'), ('puzzle_jigsaw_rotation_yuvak_b', '1'),
  ('puzzle_jigsaw_pieces_vadil', '25'),   ('puzzle_jigsaw_rotation_vadil', '1');
