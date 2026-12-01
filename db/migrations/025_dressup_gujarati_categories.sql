-- Dress Up (Milestone 2, chunk 2.5A): Gujarati category names supplied by Abhinav on 1 Dec 2026 — NEEDS CLIENT REVIEW
-- (Loyadham). Admins can change them any time (PATCH /admin/dressup/idols/{idol}/categories/{category}).
-- Only fills names that are still empty, so names an admin already set are kept.
UPDATE dressup_categories SET name_gu = CASE category_key
    WHEN 'upper_wear'  THEN 'વાઘા'
    WHEN 'lower_wear'  THEN 'નીચેના વાઘા'
    WHEN 'shoes'       THEN 'મોજડી'
    WHEN 'earrings'    THEN 'કુંડળ'
    WHEN 'bracelets'   THEN 'કડાં'
    WHEN 'headwear'    THEN 'મુગટ / પાઘ'
    WHEN 'accessories' THEN 'આભૂષણ'
    WHEN 'flute'       THEN 'વાંસળી'
  END
WHERE name_gu IS NULL
  AND category_key IN ('upper_wear', 'lower_wear', 'shoes', 'earrings', 'bracelets', 'headwear', 'accessories', 'flute');
