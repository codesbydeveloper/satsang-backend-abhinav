-- Thakorji Shangar on the server (client request, Dec 2026; Dress Up, contract 6.1). The app's local Shangar engine
-- (ThakorjiShangarCatalog.cs in the app repo: 14 groups, artwork in the app's sprite atlases) becomes server-managed so
-- the Admin Panel sets prices, names, order and active, and saved looks / purchases are server-authoritative. The
-- server knows each item only by its catalog key "<group>:<index>" (the index into the app's group list: "head:1",
-- "jewelry:2", "scene:0"; "None" and the retired jewelry slot are not items). No images are stored for these items.
--
-- REUSES the Dress Up tables: dressup_items gets source = 'local_atlas' + catalog_key + group_key (image columns become
-- optional), ownership stays in profile_dressup_items, saved looks in profile_shangars (source = 'local_atlas') and
-- profile_shangar_items (+ group_key, so one look holds one item per GROUP: Ghagharo + Churidar, Mukut + Kalgi).
-- dressup_categories gets is_locked; Thakorji gets a new 'backgrounds' category (the scene group), locked at first.
--
-- Safe to run more than once (the column changes check information_schema first; seeded rows use the unique keys and
-- never overwrite what an admin changed). The tests run this file again before every test.

-- dressup_items: source, catalog key, group; image columns optional (local atlas items have no uploaded image)
SET @ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dressup_items' AND COLUMN_NAME = 'catalog_key') = 0,
  'ALTER TABLE dressup_items
     ADD COLUMN source ENUM(''upload'', ''local_atlas'') NOT NULL DEFAULT ''upload'' AFTER category_id,
     ADD COLUMN catalog_key VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER source,
     ADD COLUMN group_key VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER catalog_key,
     ADD UNIQUE KEY uq_dressup_items_catalog (idol_id, catalog_key)',
  'DO 0');
PREPARE st FROM @ddl; EXECUTE st; DEALLOCATE PREPARE st;

ALTER TABLE dressup_items
  MODIFY image_path   VARCHAR(255) NULL,
  MODIFY image_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  MODIFY image_width  SMALLINT UNSIGNED NULL,
  MODIFY image_height SMALLINT UNSIGNED NULL,
  MODIFY image_size   INT UNSIGNED NULL,
  MODIFY thumb_path   VARCHAR(255) NULL,
  MODIFY thumb_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL;

-- dressup_categories: locked = shown in the app as locked; its items cannot be bought or saved in a look
SET @ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dressup_categories' AND COLUMN_NAME = 'is_locked') = 0,
  'ALTER TABLE dressup_categories ADD COLUMN is_locked TINYINT(1) NOT NULL DEFAULT 0 AFTER layer_order',
  'DO 0');
PREPARE st FROM @ddl; EXECUTE st; DEALLOCATE PREPARE st;

-- profile_shangars: which kind of look (uploaded-image items by category, or local atlas items by catalog key)
SET @ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profile_shangars' AND COLUMN_NAME = 'source') = 0,
  'ALTER TABLE profile_shangars ADD COLUMN source ENUM(''upload'', ''local_atlas'') NOT NULL DEFAULT ''upload'' AFTER idol_id',
  'DO 0');
PREPARE st FROM @ddl; EXECUTE st; DEALLOCATE PREPARE st;

-- profile_shangar_items: one item per category ('' group, as before) or, for local atlas looks, one per group
SET @ddl = IF((SELECT COUNT(*) FROM information_schema.COLUMNS
                WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'profile_shangar_items' AND COLUMN_NAME = 'group_key') = 0,
  'ALTER TABLE profile_shangar_items
     ADD COLUMN group_key VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '''' AFTER category_id,
     DROP PRIMARY KEY, ADD PRIMARY KEY (shangar_id, category_id, group_key)',
  'DO 0');
PREPARE st FROM @ddl; EXECUTE st; DEALLOCATE PREPARE st;

-- Thakorji's Backgrounds category (the scene group): drawn first (layer 0), LOCKED until an admin unlocks it.
-- INSERT IGNORE: running again never re-locks a category an admin unlocked, nor renames it.
INSERT IGNORE INTO dressup_categories (idol_id, category_key, name_en, name_gu, layer_order, is_locked)
SELECT id, 'backgrounds', 'Backgrounds', 'પૃષ્ઠભૂમિ', 0, 1 FROM dressup_idols WHERE idol_key = 'thakorji';

-- The 108 Thakorji catalog items (ThakorjiShangarCatalog.cs, Dec 2026): Free (price 0), active, display order = the
-- index in the app's group. Group → Satsang Spark category follows the app's AppCategoryGroups. An existing key is
-- left exactly as it is (admin changes to price, names, order and active are kept).
INSERT INTO dressup_items (idol_id, category_id, source, catalog_key, group_key, name_en, name_gu, price, sort_order, is_active, created_at)
SELECT d.id, c.id, 'local_atlas', s.k, s.g, s.en, s.gu, 0, s.o, 1, UTC_TIMESTAMP()
  FROM (
  SELECT 'head:1' AS k, 'head' AS g, 'headwear' AS c, 'Suvarna' AS en, 'સુવર્ણ' AS gu, 1 AS o
  UNION ALL SELECT 'head:2', 'head', 'headwear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'head:3', 'head', 'headwear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'head:4', 'head', 'headwear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'head:5', 'head', 'headwear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'head:6', 'head', 'headwear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'head:7', 'head', 'headwear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'head:8', 'head', 'headwear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'head:9', 'head', 'headwear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'head:10', 'head', 'headwear', 'Red dots', 'લાલ બંધેજ', 10
  UNION ALL SELECT 'head:11', 'head', 'headwear', 'Emerald', 'લીલો બંધેજ', 11
  UNION ALL SELECT 'head:12', 'head', 'headwear', 'Saffron', 'કેસરી બંધેજ', 12
  UNION ALL SELECT 'head:13', 'head', 'headwear', 'Kutch', 'કચ્છી', 13
  UNION ALL SELECT 'head:14', 'head', 'headwear', 'Patola', 'પટોળું', 14
  UNION ALL SELECT 'head:15', 'head', 'headwear', 'Pearl', 'મોતી', 15
  UNION ALL SELECT 'kalgi:1', 'kalgi', 'headwear', 'Peacock', 'મોરપીંછ', 1
  UNION ALL SELECT 'kalgi:2', 'kalgi', 'headwear', 'Fan', 'છોગું', 2
  UNION ALL SELECT 'top:1', 'top', 'upper_wear', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'top:2', 'top', 'upper_wear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'top:3', 'top', 'upper_wear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'top:4', 'top', 'upper_wear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'top:5', 'top', 'upper_wear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'top:6', 'top', 'upper_wear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'top:7', 'top', 'upper_wear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'top:8', 'top', 'upper_wear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'top:9', 'top', 'upper_wear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'top:10', 'top', 'upper_wear', 'Red dots', 'લાલ બંધેજ', 10
  UNION ALL SELECT 'top:11', 'top', 'upper_wear', 'Emerald', 'લીલો બંધેજ', 11
  UNION ALL SELECT 'top:12', 'top', 'upper_wear', 'Saffron', 'કેસરી બંધેજ', 12
  UNION ALL SELECT 'top:13', 'top', 'upper_wear', 'Kutch', 'કચ્છી', 13
  UNION ALL SELECT 'top:14', 'top', 'upper_wear', 'Patola', 'પટોળું', 14
  UNION ALL SELECT 'top:15', 'top', 'upper_wear', 'Pearl', 'મોતી', 15
  UNION ALL SELECT 'skirt:1', 'skirt', 'lower_wear', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'skirt:2', 'skirt', 'lower_wear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'skirt:3', 'skirt', 'lower_wear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'skirt:4', 'skirt', 'lower_wear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'skirt:5', 'skirt', 'lower_wear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'skirt:6', 'skirt', 'lower_wear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'skirt:7', 'skirt', 'lower_wear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'skirt:8', 'skirt', 'lower_wear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'skirt:9', 'skirt', 'lower_wear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'skirt:10', 'skirt', 'lower_wear', 'Red dots', 'લાલ બંધેજ', 10
  UNION ALL SELECT 'skirt:11', 'skirt', 'lower_wear', 'Emerald', 'લીલો બંધેજ', 11
  UNION ALL SELECT 'skirt:12', 'skirt', 'lower_wear', 'Saffron', 'કેસરી બંધેજ', 12
  UNION ALL SELECT 'skirt:13', 'skirt', 'lower_wear', 'Kutch', 'કચ્છી', 13
  UNION ALL SELECT 'skirt:14', 'skirt', 'lower_wear', 'Patola', 'પટોળું', 14
  UNION ALL SELECT 'skirt:15', 'skirt', 'lower_wear', 'Pearl', 'મોતી', 15
  UNION ALL SELECT 'lengha:1', 'lengha', 'lower_wear', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'lengha:2', 'lengha', 'lower_wear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'lengha:3', 'lengha', 'lower_wear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'lengha:4', 'lengha', 'lower_wear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'lengha:5', 'lengha', 'lower_wear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'lengha:6', 'lengha', 'lower_wear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'lengha:7', 'lengha', 'lower_wear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'lengha:8', 'lengha', 'lower_wear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'lengha:9', 'lengha', 'lower_wear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'khes:1', 'khes', 'bracelets', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'khes:2', 'khes', 'bracelets', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'khes:3', 'khes', 'bracelets', 'Rose', 'ગુલાબી', 3
  UNION ALL SELECT 'haar:1', 'haar', 'accessories', 'Sun', 'સૂર્ય', 1
  UNION ALL SELECT 'haar:2', 'haar', 'accessories', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'haar:3', 'haar', 'accessories', 'Turquoise', 'ફીરોઝી', 3
  UNION ALL SELECT 'haar:4', 'haar', 'accessories', 'Pearls', 'મોતી', 4
  UNION ALL SELECT 'haar:5', 'haar', 'accessories', 'Emerald', 'પન્ના', 5
  UNION ALL SELECT 'haar:6', 'haar', 'accessories', 'Ruby pearls', 'માણેક મોતી', 6
  UNION ALL SELECT 'flowers:1', 'flowers', 'accessories', 'Rose & jasmine', 'ગુલાબ મોગરો', 1
  UNION ALL SELECT 'flowers:2', 'flowers', 'accessories', 'Marigold', 'ગલગોટા', 2
  UNION ALL SELECT 'flowers:3', 'flowers', 'accessories', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'flowers:4', 'flowers', 'accessories', 'Jasmine', 'મોગરો', 4
  UNION ALL SELECT 'flowers:5', 'flowers', 'accessories', 'Rose', 'ગુલાબ', 5
  UNION ALL SELECT 'flowers:6', 'flowers', 'accessories', 'Mixed', 'મિશ્ર', 6
  UNION ALL SELECT 'hand:1', 'hand', 'accessories', 'Rose', 'ગુલાબ', 1
  UNION ALL SELECT 'hand:2', 'hand', 'accessories', 'Lotus', 'કમળ', 2
  UNION ALL SELECT 'hand:3', 'hand', 'accessories', 'Gold staff', 'સોનાની છડી', 3
  UNION ALL SELECT 'hand:4', 'hand', 'accessories', 'Daisy', 'ડેઝી', 4
  UNION ALL SELECT 'hand:5', 'hand', 'accessories', 'Sunflower', 'સૂરજમુખી', 5
  UNION ALL SELECT 'hand:6', 'hand', 'accessories', 'Bouquet', 'ગુચ્છો', 6
  UNION ALL SELECT 'hand:7', 'hand', 'accessories', 'Peacock staff', 'મોર છડી', 7
  UNION ALL SELECT 'hand:8', 'hand', 'accessories', 'Silver staff', 'ચાંદીની છડી', 8
  UNION ALL SELECT 'hand:9', 'hand', 'accessories', 'Ruby staff', 'માણેક છડી', 9
  UNION ALL SELECT 'jewelry:2', 'jewelry', 'bracelets', 'Hathphool', 'હાથફૂલ', 2
  UNION ALL SELECT 'jewelry:3', 'jewelry', 'bracelets', 'Gold belt', 'સોનેરી કંદોરો', 3
  UNION ALL SELECT 'jewelry:4', 'jewelry', 'bracelets', 'Turquoise belt', 'ફીરોઝી કંદોરો', 4
  UNION ALL SELECT 'jewelry:5', 'jewelry', 'bracelets', 'Pink belt', 'ગુલાબી કંદોરો', 5
  UNION ALL SELECT 'shoes:1', 'shoes', 'shoes', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'shoes:2', 'shoes', 'shoes', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'shoes:3', 'shoes', 'shoes', 'Turquoise', 'ફીરોઝી', 3
  UNION ALL SELECT 'shoes:4', 'shoes', 'shoes', 'White', 'સફેદ', 4
  UNION ALL SELECT 'shoes:5', 'shoes', 'shoes', 'Lotus', 'કમળ', 5
  UNION ALL SELECT 'shoes:6', 'shoes', 'shoes', 'Rose', 'ગુલાબી', 6
  UNION ALL SELECT 'earrings:1', 'earrings', 'earrings', 'Jhumka', 'ઝુમખાં', 1
  UNION ALL SELECT 'earrings:2', 'earrings', 'earrings', 'Mayur', 'મોર', 2
  UNION ALL SELECT 'earrings:3', 'earrings', 'earrings', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'earrings:4', 'earrings', 'earrings', 'Ruby', 'માણેક', 4
  UNION ALL SELECT 'earrings:5', 'earrings', 'earrings', 'Jasmine', 'મોગરો', 5
  UNION ALL SELECT 'earrings:6', 'earrings', 'earrings', 'Rose', 'ગુલાબ', 6
  UNION ALL SELECT 'scene:0', 'scene', 'backgrounds', 'Mandir', 'મંદિર', 0
  UNION ALL SELECT 'scene:1', 'scene', 'backgrounds', 'Vrindavan', 'વૃંદાવન', 1
  UNION ALL SELECT 'scene:2', 'scene', 'backgrounds', 'Himalayas', 'હિમાલય', 2
  UNION ALL SELECT 'scene:3', 'scene', 'backgrounds', 'Sharad Purnima', 'શરદ પૂનમ', 3
  UNION ALL SELECT 'scene:4', 'scene', 'backgrounds', 'Waterfall', 'ધોધ', 4
  UNION ALL SELECT 'scene:5', 'scene', 'backgrounds', 'Diwali', 'દિવાળી', 5
  UNION ALL SELECT 'scene:6', 'scene', 'backgrounds', 'Emerald', 'લીલો મખમલ', 6
  UNION ALL SELECT 'scene:7', 'scene', 'backgrounds', 'Magenta', 'રાણી મખમલ', 7
  UNION ALL SELECT 'scene:8', 'scene', 'backgrounds', 'Pink', 'ગુલાબી મખમલ', 8
  UNION ALL SELECT 'gadi:1', 'gadi', 'accessories', 'Ruby', 'માણેક', 1
  UNION ALL SELECT 'gadi:2', 'gadi', 'accessories', 'Emerald', 'લીલો બંધેજ', 2
  UNION ALL SELECT 'gadi:3', 'gadi', 'accessories', 'Blue', 'વાદળી', 3
  ) s
  JOIN dressup_idols d ON d.idol_key = 'thakorji'
  JOIN dressup_categories c ON c.idol_id = d.id AND c.category_key = CONVERT(s.c USING ascii) COLLATE ascii_bin
ON DUPLICATE KEY UPDATE dressup_items.id = dressup_items.id;
