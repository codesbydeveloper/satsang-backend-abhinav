-- Thakorji Shangar on the server (client request, Dec 2026; Dress Up, contract 6.1). The app's local Shangar engine
-- (ThakorjiShangarCatalog.cs in the app repo: 14 groups, artwork in the app's sprite atlases) becomes server-managed so
-- the Admin Panel sets prices, names, order and active, and saved looks / purchases are server-authoritative. The
-- server knows each item only by its STABLE catalog key "<group>:<slug>", the slug made from the item's English name
-- (lower case, words joined with hyphens: "top:lotus", "jewelry:hathphool", "scene:mandir"). Keys never depend on the
-- position in the app's lists, so adding, removing or reordering items in the app never moves a purchase or a saved
-- look to another item. "None" and the retired jewelry slot are not items. Full list: docs/thakorji-shangar-keys.md.
-- No images are stored for these items.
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

-- Before 24 Dec 2026 a draft of this file used "<group>:<index>" keys (never on live). Remove such rows from local
-- databases unless a profile bought one or a saved look uses it (those are kept; nothing like that exists on live).
DELETE i FROM dressup_items i
 WHERE i.source = 'local_atlas' AND i.catalog_key REGEXP '^[a-z]+:[0-9]+$'
   AND NOT EXISTS (SELECT 1 FROM profile_dressup_items o WHERE o.item_id = i.id)
   AND NOT EXISTS (SELECT 1 FROM profile_shangar_items si WHERE si.item_id = i.id);

-- The 108 Thakorji catalog items (ThakorjiShangarCatalog.cs, Dec 2026): Free (price 0), active, display order = the
-- position in the app's group today (admin-editable; the key does not depend on it). Group → Satsang Spark category follows the app's AppCategoryGroups. An existing key is
-- left exactly as it is (admin changes to price, names, order and active are kept).
INSERT INTO dressup_items (idol_id, category_id, source, catalog_key, group_key, name_en, name_gu, price, sort_order, is_active, created_at)
SELECT d.id, c.id, 'local_atlas', s.k, s.g, s.en, s.gu, 0, s.o, 1, UTC_TIMESTAMP()
  FROM (
  SELECT 'head:suvarna' AS k, 'head' AS g, 'headwear' AS c, 'Suvarna' AS en, 'સુવર્ણ' AS gu, 1 AS o
  UNION ALL SELECT 'head:ruby', 'head', 'headwear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'head:lotus', 'head', 'headwear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'head:rose', 'head', 'headwear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'head:sky', 'head', 'headwear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'head:kesar', 'head', 'headwear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'head:white', 'head', 'headwear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'head:mayur', 'head', 'headwear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'head:violet', 'head', 'headwear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'head:red-dots', 'head', 'headwear', 'Red dots', 'લાલ બંધેજ', 10
  UNION ALL SELECT 'head:emerald', 'head', 'headwear', 'Emerald', 'લીલો બંધેજ', 11
  UNION ALL SELECT 'head:saffron', 'head', 'headwear', 'Saffron', 'કેસરી બંધેજ', 12
  UNION ALL SELECT 'head:kutch', 'head', 'headwear', 'Kutch', 'કચ્છી', 13
  UNION ALL SELECT 'head:patola', 'head', 'headwear', 'Patola', 'પટોળું', 14
  UNION ALL SELECT 'head:pearl', 'head', 'headwear', 'Pearl', 'મોતી', 15
  UNION ALL SELECT 'kalgi:peacock', 'kalgi', 'headwear', 'Peacock', 'મોરપીંછ', 1
  UNION ALL SELECT 'kalgi:fan', 'kalgi', 'headwear', 'Fan', 'છોગું', 2
  UNION ALL SELECT 'top:suvarna', 'top', 'upper_wear', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'top:ruby', 'top', 'upper_wear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'top:lotus', 'top', 'upper_wear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'top:rose', 'top', 'upper_wear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'top:sky', 'top', 'upper_wear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'top:kesar', 'top', 'upper_wear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'top:white', 'top', 'upper_wear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'top:mayur', 'top', 'upper_wear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'top:violet', 'top', 'upper_wear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'top:red-dots', 'top', 'upper_wear', 'Red dots', 'લાલ બંધેજ', 10
  UNION ALL SELECT 'top:emerald', 'top', 'upper_wear', 'Emerald', 'લીલો બંધેજ', 11
  UNION ALL SELECT 'top:saffron', 'top', 'upper_wear', 'Saffron', 'કેસરી બંધેજ', 12
  UNION ALL SELECT 'top:kutch', 'top', 'upper_wear', 'Kutch', 'કચ્છી', 13
  UNION ALL SELECT 'top:patola', 'top', 'upper_wear', 'Patola', 'પટોળું', 14
  UNION ALL SELECT 'top:pearl', 'top', 'upper_wear', 'Pearl', 'મોતી', 15
  UNION ALL SELECT 'skirt:suvarna', 'skirt', 'lower_wear', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'skirt:ruby', 'skirt', 'lower_wear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'skirt:lotus', 'skirt', 'lower_wear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'skirt:rose', 'skirt', 'lower_wear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'skirt:sky', 'skirt', 'lower_wear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'skirt:kesar', 'skirt', 'lower_wear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'skirt:white', 'skirt', 'lower_wear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'skirt:mayur', 'skirt', 'lower_wear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'skirt:violet', 'skirt', 'lower_wear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'skirt:red-dots', 'skirt', 'lower_wear', 'Red dots', 'લાલ બંધેજ', 10
  UNION ALL SELECT 'skirt:emerald', 'skirt', 'lower_wear', 'Emerald', 'લીલો બંધેજ', 11
  UNION ALL SELECT 'skirt:saffron', 'skirt', 'lower_wear', 'Saffron', 'કેસરી બંધેજ', 12
  UNION ALL SELECT 'skirt:kutch', 'skirt', 'lower_wear', 'Kutch', 'કચ્છી', 13
  UNION ALL SELECT 'skirt:patola', 'skirt', 'lower_wear', 'Patola', 'પટોળું', 14
  UNION ALL SELECT 'skirt:pearl', 'skirt', 'lower_wear', 'Pearl', 'મોતી', 15
  UNION ALL SELECT 'lengha:suvarna', 'lengha', 'lower_wear', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'lengha:ruby', 'lengha', 'lower_wear', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'lengha:lotus', 'lengha', 'lower_wear', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'lengha:rose', 'lengha', 'lower_wear', 'Rose', 'ગુલાબી', 4
  UNION ALL SELECT 'lengha:sky', 'lengha', 'lower_wear', 'Sky', 'આસમાની', 5
  UNION ALL SELECT 'lengha:kesar', 'lengha', 'lower_wear', 'Kesar', 'કેસરી', 6
  UNION ALL SELECT 'lengha:white', 'lengha', 'lower_wear', 'White', 'સફેદ', 7
  UNION ALL SELECT 'lengha:mayur', 'lengha', 'lower_wear', 'Mayur', 'મયૂર', 8
  UNION ALL SELECT 'lengha:violet', 'lengha', 'lower_wear', 'Violet', 'જાંબલી', 9
  UNION ALL SELECT 'khes:suvarna', 'khes', 'bracelets', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'khes:ruby', 'khes', 'bracelets', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'khes:rose', 'khes', 'bracelets', 'Rose', 'ગુલાબી', 3
  UNION ALL SELECT 'haar:sun', 'haar', 'accessories', 'Sun', 'સૂર્ય', 1
  UNION ALL SELECT 'haar:ruby', 'haar', 'accessories', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'haar:turquoise', 'haar', 'accessories', 'Turquoise', 'ફીરોઝી', 3
  UNION ALL SELECT 'haar:pearls', 'haar', 'accessories', 'Pearls', 'મોતી', 4
  UNION ALL SELECT 'haar:emerald', 'haar', 'accessories', 'Emerald', 'પન્ના', 5
  UNION ALL SELECT 'haar:ruby-pearls', 'haar', 'accessories', 'Ruby pearls', 'માણેક મોતી', 6
  UNION ALL SELECT 'flowers:rose-jasmine', 'flowers', 'accessories', 'Rose & jasmine', 'ગુલાબ મોગરો', 1
  UNION ALL SELECT 'flowers:marigold', 'flowers', 'accessories', 'Marigold', 'ગલગોટા', 2
  UNION ALL SELECT 'flowers:lotus', 'flowers', 'accessories', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'flowers:jasmine', 'flowers', 'accessories', 'Jasmine', 'મોગરો', 4
  UNION ALL SELECT 'flowers:rose', 'flowers', 'accessories', 'Rose', 'ગુલાબ', 5
  UNION ALL SELECT 'flowers:mixed', 'flowers', 'accessories', 'Mixed', 'મિશ્ર', 6
  UNION ALL SELECT 'hand:rose', 'hand', 'accessories', 'Rose', 'ગુલાબ', 1
  UNION ALL SELECT 'hand:lotus', 'hand', 'accessories', 'Lotus', 'કમળ', 2
  UNION ALL SELECT 'hand:gold-staff', 'hand', 'accessories', 'Gold staff', 'સોનાની છડી', 3
  UNION ALL SELECT 'hand:daisy', 'hand', 'accessories', 'Daisy', 'ડેઝી', 4
  UNION ALL SELECT 'hand:sunflower', 'hand', 'accessories', 'Sunflower', 'સૂરજમુખી', 5
  UNION ALL SELECT 'hand:bouquet', 'hand', 'accessories', 'Bouquet', 'ગુચ્છો', 6
  UNION ALL SELECT 'hand:peacock-staff', 'hand', 'accessories', 'Peacock staff', 'મોર છડી', 7
  UNION ALL SELECT 'hand:silver-staff', 'hand', 'accessories', 'Silver staff', 'ચાંદીની છડી', 8
  UNION ALL SELECT 'hand:ruby-staff', 'hand', 'accessories', 'Ruby staff', 'માણેક છડી', 9
  UNION ALL SELECT 'jewelry:hathphool', 'jewelry', 'bracelets', 'Hathphool', 'હાથફૂલ', 2
  UNION ALL SELECT 'jewelry:gold-belt', 'jewelry', 'bracelets', 'Gold belt', 'સોનેરી કંદોરો', 3
  UNION ALL SELECT 'jewelry:turquoise-belt', 'jewelry', 'bracelets', 'Turquoise belt', 'ફીરોઝી કંદોરો', 4
  UNION ALL SELECT 'jewelry:pink-belt', 'jewelry', 'bracelets', 'Pink belt', 'ગુલાબી કંદોરો', 5
  UNION ALL SELECT 'shoes:suvarna', 'shoes', 'shoes', 'Suvarna', 'સુવર્ણ', 1
  UNION ALL SELECT 'shoes:ruby', 'shoes', 'shoes', 'Ruby', 'માણેક', 2
  UNION ALL SELECT 'shoes:turquoise', 'shoes', 'shoes', 'Turquoise', 'ફીરોઝી', 3
  UNION ALL SELECT 'shoes:white', 'shoes', 'shoes', 'White', 'સફેદ', 4
  UNION ALL SELECT 'shoes:lotus', 'shoes', 'shoes', 'Lotus', 'કમળ', 5
  UNION ALL SELECT 'shoes:rose', 'shoes', 'shoes', 'Rose', 'ગુલાબી', 6
  UNION ALL SELECT 'earrings:jhumka', 'earrings', 'earrings', 'Jhumka', 'ઝુમખાં', 1
  UNION ALL SELECT 'earrings:mayur', 'earrings', 'earrings', 'Mayur', 'મોર', 2
  UNION ALL SELECT 'earrings:lotus', 'earrings', 'earrings', 'Lotus', 'કમળ', 3
  UNION ALL SELECT 'earrings:ruby', 'earrings', 'earrings', 'Ruby', 'માણેક', 4
  UNION ALL SELECT 'earrings:jasmine', 'earrings', 'earrings', 'Jasmine', 'મોગરો', 5
  UNION ALL SELECT 'earrings:rose', 'earrings', 'earrings', 'Rose', 'ગુલાબ', 6
  UNION ALL SELECT 'scene:mandir', 'scene', 'backgrounds', 'Mandir', 'મંદિર', 0
  UNION ALL SELECT 'scene:vrindavan', 'scene', 'backgrounds', 'Vrindavan', 'વૃંદાવન', 1
  UNION ALL SELECT 'scene:himalayas', 'scene', 'backgrounds', 'Himalayas', 'હિમાલય', 2
  UNION ALL SELECT 'scene:sharad-purnima', 'scene', 'backgrounds', 'Sharad Purnima', 'શરદ પૂનમ', 3
  UNION ALL SELECT 'scene:waterfall', 'scene', 'backgrounds', 'Waterfall', 'ધોધ', 4
  UNION ALL SELECT 'scene:diwali', 'scene', 'backgrounds', 'Diwali', 'દિવાળી', 5
  UNION ALL SELECT 'scene:emerald', 'scene', 'backgrounds', 'Emerald', 'લીલો મખમલ', 6
  UNION ALL SELECT 'scene:magenta', 'scene', 'backgrounds', 'Magenta', 'રાણી મખમલ', 7
  UNION ALL SELECT 'scene:pink', 'scene', 'backgrounds', 'Pink', 'ગુલાબી મખમલ', 8
  UNION ALL SELECT 'gadi:ruby', 'gadi', 'accessories', 'Ruby', 'માણેક', 1
  UNION ALL SELECT 'gadi:emerald', 'gadi', 'accessories', 'Emerald', 'લીલો બંધેજ', 2
  UNION ALL SELECT 'gadi:blue', 'gadi', 'accessories', 'Blue', 'વાદળી', 3
  ) s
  JOIN dressup_idols d ON d.idol_key = 'thakorji'
  JOIN dressup_categories c ON c.idol_id = d.id AND c.category_key = CONVERT(s.c USING ascii) COLLATE ascii_bin
ON DUPLICATE KEY UPDATE dressup_items.id = dressup_items.id;
