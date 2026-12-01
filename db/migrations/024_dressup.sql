-- Dress Up (Milestone 2, chunk 2.5A, contract 6.1): Thakorji and Krishna. All DATETIMEs are UTC (UTC_TIMESTAMP()).
-- The final artwork comes later from Loyadham and is only UPLOADED in the Admin Panel (no code change). Until then
-- `npm run seed:dressup-placeholders` fills both idols with simple placeholder art (is_placeholder = 1).
--
-- Images: every item is a transparent PNG with the SAME canvas size as its idol's base image, already aligned, so the
-- app stacks base + one item per category (in layer_order) at (0,0) + the item's small offset. Files live under
-- MEDIA_DIR/dressup/... named by their SHA-256 (served at /media with a 1-year immutable cache, like music).

-- The two idols. key is fixed (the app knows it); names, base image, canvas and active are admin-managed.
-- base_is_placeholder = 1 while the base image is the generated placeholder silhouette.
CREATE TABLE IF NOT EXISTS dressup_idols (
  id                   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  idol_key             VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name_en              VARCHAR(60) NOT NULL,
  name_gu              VARCHAR(60) NULL,
  canvas_width         SMALLINT UNSIGNED NOT NULL DEFAULT 2048,
  canvas_height        SMALLINT UNSIGNED NOT NULL DEFAULT 2048,
  base_path            VARCHAR(255) NULL,
  base_sha256          CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  base_thumb_path      VARCHAR(255) NULL,
  base_is_placeholder  TINYINT(1) NOT NULL DEFAULT 0,
  sort_order           SMALLINT NOT NULL DEFAULT 0,
  is_active            TINYINT(1) NOT NULL DEFAULT 1,
  updated_by           BIGINT UNSIGNED NULL,
  updated_at           DATETIME NULL,
  UNIQUE KEY uq_dressup_idols_key (idol_key),
  CONSTRAINT chk_dressup_idols_canvas CHECK (canvas_width BETWEEN 64 AND 4096 AND canvas_height BETWEEN 64 AND 4096)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Categories per idol. layer_order = drawing order (1 = drawn first, lowest layer); admin-editable (reorder).
CREATE TABLE IF NOT EXISTS dressup_categories (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  idol_id       INT UNSIGNED NOT NULL,
  category_key  VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name_en       VARCHAR(60) NOT NULL,
  name_gu       VARCHAR(60) NULL,
  layer_order   SMALLINT UNSIGNED NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME NULL,
  UNIQUE KEY uq_dressup_categories_key (idol_id, category_key),
  CONSTRAINT fk_dressup_categories_idol FOREIGN KEY (idol_id) REFERENCES dressup_idols(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Items. price in Sparks (0 = free: owned by every profile). offset_x / offset_y = small nudge in canvas pixels.
-- placeholder_key identifies a generated placeholder ("krishna:flute:3") so the seed never duplicates; an admin
-- upload of real art clears is_placeholder (the seed then leaves the item alone).
CREATE TABLE IF NOT EXISTS dressup_items (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  idol_id          INT UNSIGNED NOT NULL,
  category_id      INT UNSIGNED NOT NULL,
  name_en          VARCHAR(80) NOT NULL,
  name_gu          VARCHAR(80) NULL,
  image_path       VARCHAR(255) NOT NULL,
  image_sha256     CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  image_width      SMALLINT UNSIGNED NOT NULL,
  image_height     SMALLINT UNSIGNED NOT NULL,
  image_size       INT UNSIGNED NOT NULL,
  thumb_path       VARCHAR(255) NOT NULL,
  thumb_sha256     CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  price            INT UNSIGNED NOT NULL DEFAULT 0,
  sort_order       SMALLINT NOT NULL DEFAULT 0,
  is_active        TINYINT(1) NOT NULL DEFAULT 1,
  is_placeholder   TINYINT(1) NOT NULL DEFAULT 0,
  placeholder_key  VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NULL,
  offset_x         SMALLINT NOT NULL DEFAULT 0,
  offset_y         SMALLINT NOT NULL DEFAULT 0,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME NOT NULL,
  updated_by       BIGINT UNSIGNED NULL,
  updated_at       DATETIME NULL,
  UNIQUE KEY uq_dressup_items_placeholder (placeholder_key),
  KEY idx_dressup_items_cat (category_id, sort_order, id),
  KEY idx_dressup_items_idol (idol_id),
  CONSTRAINT fk_dressup_items_idol FOREIGN KEY (idol_id) REFERENCES dressup_idols(id),
  CONSTRAINT fk_dressup_items_cat FOREIGN KEY (category_id) REFERENCES dressup_categories(id),
  CONSTRAINT chk_dressup_items_price CHECK (price <= 1000000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Items a playable profile bought (permanent; never pooled across a parent account). Free items need no row.
-- transaction_id = the Sparks ledger transaction of the purchase (idempotent retries). Deleted with the profile.
-- An owned item can never be deleted (RESTRICT): the Admin Panel deactivates it instead.
CREATE TABLE IF NOT EXISTS profile_dressup_items (
  profile_id      BIGINT UNSIGNED NOT NULL,
  item_id         INT UNSIGNED NOT NULL,
  price_paid      INT UNSIGNED NOT NULL,
  transaction_id  VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  acquired_at     DATETIME NOT NULL,
  PRIMARY KEY (profile_id, item_id),
  UNIQUE KEY uq_profile_dressup_tx (transaction_id),
  KEY idx_profile_dressup_item (item_id),
  CONSTRAINT fk_profile_dressup_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
  CONSTRAINT fk_profile_dressup_item FOREIGN KEY (item_id) REFERENCES dressup_items(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Saved Shangars (looks) of a playable profile: one idol, at most one item per category. Deleted with the profile.
CREATE TABLE IF NOT EXISTS profile_shangars (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  profile_id  BIGINT UNSIGNED NOT NULL,
  idol_id     INT UNSIGNED NOT NULL,
  created_at  DATETIME NOT NULL,
  KEY idx_profile_shangars_profile (profile_id, id),
  CONSTRAINT fk_profile_shangars_profile FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE,
  CONSTRAINT fk_profile_shangars_idol FOREIGN KEY (idol_id) REFERENCES dressup_idols(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS profile_shangar_items (
  shangar_id   BIGINT UNSIGNED NOT NULL,
  category_id  INT UNSIGNED NOT NULL,
  item_id      INT UNSIGNED NOT NULL,
  PRIMARY KEY (shangar_id, category_id),
  KEY idx_profile_shangar_items_item (item_id),
  CONSTRAINT fk_shangar_items_shangar FOREIGN KEY (shangar_id) REFERENCES profile_shangars(id) ON DELETE CASCADE,
  CONSTRAINT fk_shangar_items_cat FOREIGN KEY (category_id) REFERENCES dressup_categories(id),
  CONSTRAINT fk_shangar_items_item FOREIGN KEY (item_id) REFERENCES dressup_items(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO dressup_idols (idol_key, name_en, name_gu, sort_order) VALUES
  ('thakorji', 'Thakorji', 'ઠાકોરજી', 1),
  ('krishna',  'Krishna',  'કૃષ્ણ',   2);

-- Fixed layer order (contract 6.1); Gujarati category names to be supplied by Loyadham (the app falls back to English).
INSERT IGNORE INTO dressup_categories (idol_id, category_key, name_en, layer_order)
SELECT i.id, c.k, c.n, c.o FROM dressup_idols i
  JOIN (SELECT 'lower_wear' AS k, 'Lower Wear' AS n, 1 AS o UNION ALL SELECT 'upper_wear', 'Upper Wear', 2
        UNION ALL SELECT 'shoes', 'Shoes', 3 UNION ALL SELECT 'bracelets', 'Bracelets', 4
        UNION ALL SELECT 'earrings', 'Earrings', 5 UNION ALL SELECT 'accessories', 'Accessories', 6
        UNION ALL SELECT 'headwear', 'Headwear', 7) c
 WHERE i.idol_key IN ('thakorji', 'krishna');
INSERT IGNORE INTO dressup_categories (idol_id, category_key, name_en, layer_order)
SELECT id, 'flute', 'Flute', 8 FROM dressup_idols WHERE idol_key = 'krishna';
