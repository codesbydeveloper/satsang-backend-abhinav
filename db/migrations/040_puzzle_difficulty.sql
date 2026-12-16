-- Puzzle difficulty (client request, 16 Dec 2026): easy / medium / hard for every puzzle type. Existing puzzles: medium.
-- Jigsaw: the piece count follows it (src/utils/puzzles.js, piecesFor); the other types: a label set by the admin.
ALTER TABLE puzzles ADD COLUMN difficulty ENUM('easy','medium','hard') NOT NULL DEFAULT 'medium' AFTER type;

-- The 5 samples of each type already in the database get the same mix as `npm run seed:puzzles-sample` (the rest stay medium).
UPDATE puzzles SET difficulty = 'easy' WHERE is_sample = 1 AND (type, title_en) IN (
  ('word_search', '[Sample] Festivals'), ('word_search', '[Sample] Satsang'),
  ('guess_difference', '[Sample] Village Morning'), ('guess_difference', '[Sample] Kite Festival'),
  ('jigsaw', '[Sample] Temple'), ('jigsaw', '[Sample] Kites'));
UPDATE puzzles SET difficulty = 'hard' WHERE is_sample = 1 AND (type, title_en) IN (
  ('word_search', '[Sample] Mandir'), ('guess_difference', '[Sample] Flower Garden'), ('jigsaw', '[Sample] Peacock'));
