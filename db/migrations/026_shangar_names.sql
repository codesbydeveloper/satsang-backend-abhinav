-- Dress Up: an optional name for a saved Shangar (max 40 characters, set by the player; blocked-words checked by the
-- API). NULL = unnamed (the app shows its own default label).
ALTER TABLE profile_shangars ADD COLUMN name VARCHAR(40) NULL AFTER idol_id;
