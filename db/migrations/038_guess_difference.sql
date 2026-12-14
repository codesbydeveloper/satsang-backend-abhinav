-- Puzzles (Milestone 3, contract 6.6), part 2: Guess the Difference. All DATETIMEs are UTC.
--
-- puzzles.content for type guess_difference (no schema change: content is JSON):
--   { imageA: { path, sha256, width, height, size } | null, imageB: { … } | null, differences: [{ x, y, r }] }
--   x, y in 0..1 of the image's width / height; r in 0.02..0.2 of its shorter side. Images live in MEDIA_DIR/puzzles.
--
-- puzzle_sessions.progress: what the server recorded during play (Guess the Difference only, NULL for Word Search):
--   { found: [index…], hinted: [index…], wrongTaps: n }. The positions stay in puzzle_sessions.content, never sent.
ALTER TABLE puzzle_sessions ADD COLUMN progress JSON NULL AFTER content;

-- Fastest believable Guess the Difference (Admin -> /admin/sparks/config, puzzleRules): TO BE CONFIRMED BY LOYADHAM.
INSERT IGNORE INTO app_settings (setting_key, value) VALUES ('puzzle_min_seconds_per_difference', '4');
