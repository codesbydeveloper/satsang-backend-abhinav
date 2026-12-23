const path = require('path');
const sharp = require('sharp');
const config = require('../config');
const { query } = require('../db');
const D = require('./dressup');

// Placeholder art for Dress Up (Milestone 2, chunk 2.5A) until Loyadham's final artwork is uploaded. Generated with
// sharp from SVG: the base is a soft silhouette, each item a coloured shape in the right area of the canvas with a
// label ("Upper Wear 1"). Everything is drawn on the idol's canvas (default 2048×2048) so the real images replace it
// one for one. Run with `npm run seed:dressup-placeholders`; running it again creates nothing twice.
//
// Per idol: 5 items per category (Krishna also 5 flutes), prices 0, 20, 40, 60, 80, active, is_placeholder = 1,
// placeholder_key "<idol>:<category>:<n>". An item whose image an admin replaced (is_placeholder = 0) is never touched.
// A placeholder whose image no longer matches the canvas (canvas changed) or whose file is missing is redrawn.

const PER_CATEGORY = 5;
const PRICES = [0, 20, 40, 60, 80];
const COLORS = ['#e57373', '#64b5f6', '#81c784', '#ffb74d', '#ba68c8'];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Shapes per category in canvas fractions (figure standing in the middle, head at the top). */
function shapes(cat, W, H, color) {
  const X = (f) => (f * W).toFixed(1);
  const Y = (f) => (f * H).toFixed(1);
  const R = (f) => (f * Math.min(W, H)).toFixed(1);
  const st = `fill="${color}" fill-opacity="0.9" stroke="#333" stroke-opacity="0.5" stroke-width="${R(0.004)}"`;
  switch (cat) {
    case 'headwear':
      return { svg: `<path ${st} d="M${X(0.38)} ${Y(0.17)} L${X(0.37)} ${Y(0.07)} L${X(0.43)} ${Y(0.12)} L${X(0.5)} ${Y(0.04)} L${X(0.57)} ${Y(0.12)} L${X(0.63)} ${Y(0.07)} L${X(0.62)} ${Y(0.17)} Z"/>`, label: [0.5, 0.025] };
    case 'earrings':
      return { svg: `<circle ${st} cx="${X(0.425)}" cy="${Y(0.255)}" r="${R(0.018)}"/><circle ${st} cx="${X(0.575)}" cy="${Y(0.255)}" r="${R(0.018)}"/>`, label: [0.5, 0.215] };
    case 'accessories':
      return { svg: `<path fill="none" stroke="${color}" stroke-width="${R(0.018)}" stroke-linecap="round" d="M${X(0.43)} ${Y(0.3)} Q${X(0.5)} ${Y(0.4)} ${X(0.57)} ${Y(0.3)}"/><circle ${st} cx="${X(0.5)}" cy="${Y(0.355)}" r="${R(0.02)}"/>`, label: [0.73, 0.29] };
    case 'upper_wear':
      return { svg: `<rect ${st} x="${X(0.35)}" y="${Y(0.31)}" width="${X(0.3)}" height="${Y(0.23)}" rx="${R(0.04)}"/>`, label: [0.5, 0.47] };
    case 'bracelets':
      return { svg: `<rect ${st} x="${X(0.22)}" y="${Y(0.5)}" width="${X(0.07)}" height="${Y(0.035)}" rx="${R(0.012)}"/><rect ${st} x="${X(0.71)}" y="${Y(0.5)}" width="${X(0.07)}" height="${Y(0.035)}" rx="${R(0.012)}"/>`, label: [0.255, 0.565] };
    case 'lower_wear':
      return { svg: `<path ${st} d="M${X(0.36)} ${Y(0.54)} L${X(0.64)} ${Y(0.54)} L${X(0.69)} ${Y(0.86)} L${X(0.31)} ${Y(0.86)} Z"/>`, label: [0.5, 0.72] };
    case 'shoes':
      return { svg: `<ellipse ${st} cx="${X(0.43)}" cy="${Y(0.925)}" rx="${R(0.05)}" ry="${R(0.022)}"/><ellipse ${st} cx="${X(0.57)}" cy="${Y(0.925)}" rx="${R(0.05)}" ry="${R(0.022)}"/>`, label: [0.5, 0.985] };
    case 'flute':
      return { svg: `<line x1="${X(0.24)}" y1="${Y(0.47)}" x2="${X(0.78)}" y2="${Y(0.39)}" stroke="${color}" stroke-width="${R(0.022)}" stroke-linecap="round"/>`, label: [0.82, 0.37] };
    default:
      return { svg: `<rect ${st} x="${X(0.4)}" y="${Y(0.4)}" width="${X(0.2)}" height="${Y(0.2)}"/>`, label: [0.5, 0.38] };
  }
}

const textAt = ([fx, fy], W, H, text, size) =>
  `<text x="${(fx * W).toFixed(1)}" y="${(fy * H).toFixed(1)}" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="bold" text-anchor="middle" dominant-baseline="middle" fill="#222" stroke="#fff" stroke-width="${(size / 6).toFixed(1)}" paint-order="stroke">${esc(text)}</text>`;

const svgDoc = (W, H, inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${inner}</svg>`);
const render = (svg) => sharp(svg).png({ compressionLevel: 9 }).toBuffer();

/** One item: a coloured shape in its category's area + label, on a fully transparent canvas. shift = palette offset (per idol, so the two idols never share a file). */
function itemPng(cat, n, label, W, H, shift = 0) {
  const s = shapes(cat, W, H, COLORS[(n - 1 + shift) % COLORS.length]);
  return render(svgDoc(W, H, s.svg + textAt(s.label, W, H, label, Math.round(Math.min(W, H) * 0.032))));
}

/** The base: a soft silhouette (head, body, arms, legs) with the idol's name, on a transparent canvas. */
function basePng(name, W, H) {
  const X = (f) => (f * W).toFixed(1);
  const Y = (f) => (f * H).toFixed(1);
  const R = (f) => (f * Math.min(W, H)).toFixed(1);
  const fill = 'fill="#d8c8b8" fill-opacity="0.85"';
  const inner = `<defs><radialGradient id="g" cx="50%" cy="45%" r="55%"><stop offset="0" stop-color="#fff3e0" stop-opacity="0.9"/><stop offset="1" stop-color="#fff3e0" stop-opacity="0"/></radialGradient></defs>`
    + `<rect width="${W}" height="${H}" fill="url(#g)"/>`
    + `<circle ${fill} cx="${X(0.5)}" cy="${Y(0.22)}" r="${R(0.075)}"/>`
    + `<rect ${fill} x="${X(0.47)}" y="${Y(0.28)}" width="${X(0.06)}" height="${Y(0.04)}"/>`
    + `<rect ${fill} x="${X(0.36)}" y="${Y(0.31)}" width="${X(0.28)}" height="${Y(0.25)}" rx="${R(0.05)}"/>`
    + `<rect ${fill} x="${X(0.24)}" y="${Y(0.32)}" width="${X(0.06)}" height="${Y(0.24)}" rx="${R(0.03)}" transform="rotate(8 ${X(0.27)} ${Y(0.32)})"/>`
    + `<rect ${fill} x="${X(0.70)}" y="${Y(0.32)}" width="${X(0.06)}" height="${Y(0.24)}" rx="${R(0.03)}" transform="rotate(-8 ${X(0.73)} ${Y(0.32)})"/>`
    + `<rect ${fill} x="${X(0.39)}" y="${Y(0.55)}" width="${X(0.09)}" height="${Y(0.36)}" rx="${R(0.03)}"/>`
    + `<rect ${fill} x="${X(0.52)}" y="${Y(0.55)}" width="${X(0.09)}" height="${Y(0.36)}" rx="${R(0.03)}"/>`
    + textAt([0.2, 0.03], W, H, `${name} (placeholder)`, Math.round(Math.min(W, H) * 0.03));
  return render(svgDoc(W, H, inner));
}

/** True when the stored file is missing or not the canvas size. */
async function needsRedraw(rel, W, H) {
  try {
    const m = await sharp(path.join(config.mediaDir, rel)).metadata();
    return m.width !== W || m.height !== H;
  } catch { return true; }
}

/**
 * Seeds placeholders for every idol (or only `idolKeys`). createMissing = false only redraws existing placeholders
 * (used after a canvas change). Returns { created, redrawn, skipped, bases }.
 */
async function seedPlaceholders({ idolKeys = null, createMissing = true, log = () => {} } = {}) {
  const stats = { created: 0, redrawn: 0, skipped: 0, bases: 0 };
  let idols = await query('SELECT * FROM dressup_idols ORDER BY sort_order, id');
  if (idolKeys) idols = idols.filter((i) => idolKeys.includes(i.idol_key));
  for (const idol of idols) {
    const W = Number(idol.canvas_width);
    const H = Number(idol.canvas_height);
    const canvas = { width: W, height: H };

    // base: only when there is none, or the current one is a placeholder that no longer fits
    if ((!idol.base_path && createMissing) || (idol.base_path && idol.base_is_placeholder && await needsRedraw(idol.base_path, W, H))) {
      const a = await D.inspectPngBuffer(await basePng(idol.name_en, W, H), canvas, { requireAlpha: false });
      const s = await D.storeImage('base', a);
      await query(`UPDATE dressup_idols SET base_path = ?, base_sha256 = ?, base_thumb_path = ?, base_is_placeholder = 1, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
        [s.path, a.sha256, s.thumbPath, idol.id]);
      await D.removeIfUnused(idol.base_path, idol.base_thumb_path);
      stats.bases += 1;
      log(`base     ${idol.idol_key}`);
    }

    // not Thakorji's Backgrounds: its scenes are the app's local Shangar artwork (migration 043), never uploaded images
    const cats = await query("SELECT * FROM dressup_categories WHERE idol_id = ? AND category_key <> 'backgrounds' ORDER BY layer_order, id", [idol.id]);
    for (const cat of cats) {
      for (let n = 1; n <= PER_CATEGORY; n += 1) {
        const key = `${idol.idol_key}:${cat.category_key}:${n}`;
        const label = `${cat.name_en} ${n}`;
        const row = (await query('SELECT * FROM dressup_items WHERE placeholder_key = ?', [key]))[0];
        if (row && (!row.is_placeholder || (Number(row.image_width) === W && Number(row.image_height) === H && !(await needsRedraw(row.image_path, W, H))))) {
          stats.skipped += 1;
          continue;
        }
        if (!row && !createMissing) continue;
        const a = await D.inspectPngBuffer(await itemPng(cat.category_key, n, label, W, H, Number(idol.id)), canvas);
        const s = await D.storeImage('item', a);
        if (row) {
          await query(`UPDATE dressup_items SET image_path = ?, image_sha256 = ?, image_width = ?, image_height = ?, image_size = ?, thumb_path = ?, thumb_sha256 = ?,
                         updated_at = UTC_TIMESTAMP() WHERE id = ?`, [s.path, a.sha256, a.width, a.height, a.size, s.thumbPath, a.thumb.sha256, row.id]);
          await D.removeIfUnused(row.image_path, row.thumb_path);
          stats.redrawn += 1;
          log(`redrawn  ${key}`);
        } else {
          const r = await query(
            `INSERT IGNORE INTO dressup_items (idol_id, category_id, name_en, image_path, image_sha256, image_width, image_height, image_size, thumb_path, thumb_sha256,
                                       price, sort_order, is_active, is_placeholder, placeholder_key, created_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,UTC_TIMESTAMP())`,
            [idol.id, cat.id, label, s.path, a.sha256, a.width, a.height, a.size, s.thumbPath, a.thumb.sha256, PRICES[n - 1], n, key]);
          if (r.affectedRows) { stats.created += 1; log(`created  ${key}`); } else stats.skipped += 1;
        }
      }
    }
  }
  return stats;
}

module.exports = { PER_CATEGORY, PRICES, seedPlaceholders, itemPng, basePng };
