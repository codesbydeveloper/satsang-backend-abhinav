const crypto = require('crypto');
const sharp = require('sharp');
const { storeFile } = require('./music');
const P = require('./puzzles');

// 5 sample Guess the Difference scenes, drawn in code (SVG → PNG with sharp), each with 5 clear differences between
// picture A (the original) and B. CLEARLY PLACEHOLDER (titles "[Sample]", is_sample = 1) until Loyadham's pictures arrive.
//
// A scene is a background + items { kind, x, y, s, color } (x, y = centre in 0..1 of the picture; s = size in 0..1 of
// the shorter side). A difference changes one item in B: { i, color } (recoloured), { i, remove: true } (missing) or
// { add: item } (only in B). Its circle is around the item: r = s × 1.15 (0.05..0.12).

const W = 1200;
const H = 800;
const M = Math.min(W, H);

const Y = (f) => (f * H).toFixed(1);
const OUT = 'stroke="#333" stroke-width="3"';

/** One item, centred at (x, y), about s × shorter side in radius. */
function draw({ kind, x, y, s, color }) {
  const cx = x * W;
  const cy = y * H;
  const r = s * M;
  const at = (dx, dy) => [(cx + dx * r).toFixed(1), (cy + dy * r).toFixed(1)];
  const p = (dx, dy) => at(dx, dy).join(' ');
  switch (kind) {
    case 'sun': {
      const rays = Array.from({ length: 8 }, (_, k) => {
        const a = (k * Math.PI) / 4;
        const [x1, y1] = at(Math.cos(a) * 0.75, Math.sin(a) * 0.75);
        const [x2, y2] = at(Math.cos(a), Math.sin(a));
        return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${(r * 0.12).toFixed(1)}" stroke-linecap="round"/>`;
      }).join('');
      return `${rays}<circle cx="${cx}" cy="${cy}" r="${(r * 0.6).toFixed(1)}" fill="${color}"/>`;
    }
    case 'moon':
      return `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="${color}"/><circle cx="${(cx + r * 0.45).toFixed(1)}" cy="${(cy - r * 0.25).toFixed(1)}" r="${(r * 0.85).toFixed(1)}" fill="#1a237e"/>`;
    case 'cloud':
      return `<g fill="${color}">${[[-0.5, 0.1, 0.45], [0, -0.15, 0.6], [0.5, 0.1, 0.45]].map(([dx, dy, f]) => {
        const [x1, y1] = at(dx, dy);
        return `<circle cx="${x1}" cy="${y1}" r="${(r * f).toFixed(1)}"/>`;
      }).join('')}</g>`;
    case 'house':
      return `<rect x="${(cx - r * 0.7).toFixed(1)}" y="${(cy - r * 0.2).toFixed(1)}" width="${(r * 1.4).toFixed(1)}" height="${(r * 0.95).toFixed(1)}" fill="${color}" ${OUT}/>`
        + `<path d="M${p(-0.85, -0.2)} L${p(0, -0.9)} L${p(0.85, -0.2)} Z" fill="#b71c1c" ${OUT}/>`
        + `<rect x="${(cx - r * 0.18).toFixed(1)}" y="${(cy + r * 0.3).toFixed(1)}" width="${(r * 0.36).toFixed(1)}" height="${(r * 0.45).toFixed(1)}" fill="#5d4037"/>`;
    case 'tree':
      return `<rect x="${(cx - r * 0.12).toFixed(1)}" y="${(cy + r * 0.2).toFixed(1)}" width="${(r * 0.24).toFixed(1)}" height="${(r * 0.75).toFixed(1)}" fill="#6d4c41"/>`
        + `<circle cx="${cx}" cy="${(cy - r * 0.15).toFixed(1)}" r="${(r * 0.6).toFixed(1)}" fill="${color}" ${OUT}/>`;
    case 'flower': {
      const petals = Array.from({ length: 6 }, (_, k) => {
        const a = (k * Math.PI) / 3;
        return `<circle cx="${(cx + Math.cos(a) * r * 0.45).toFixed(1)}" cy="${(cy + Math.sin(a) * r * 0.45).toFixed(1)}" r="${(r * 0.35).toFixed(1)}" fill="${color}"/>`;
      }).join('');
      return `${petals}<circle cx="${cx}" cy="${cy}" r="${(r * 0.3).toFixed(1)}" fill="#fdd835" ${OUT}/>`;
    }
    case 'star': {
      const pts = Array.from({ length: 10 }, (_, k) => {
        const a = -Math.PI / 2 + (k * Math.PI) / 5;
        const d = k % 2 ? 0.4 : 1;
        return p(Math.cos(a) * d, Math.sin(a) * d);
      });
      return `<path d="M${pts.join(' L')} Z" fill="${color}"/>`;
    }
    case 'kite':
      return `<path d="M${p(0, -1)} L${p(0.7, 0)} L${p(0, 1)} L${p(-0.7, 0)} Z" fill="${color}" ${OUT}/><path d="M${p(0, 1)} Q${p(0.3, 1.4)} ${p(0, 1.8)}" fill="none" stroke="#333" stroke-width="3"/>`;
    case 'balloon':
      return `<ellipse cx="${cx}" cy="${(cy - r * 0.2).toFixed(1)}" rx="${(r * 0.6).toFixed(1)}" ry="${(r * 0.75).toFixed(1)}" fill="${color}" ${OUT}/><line x1="${cx}" y1="${(cy + r * 0.55).toFixed(1)}" x2="${cx}" y2="${(cy + r).toFixed(1)}" stroke="#333" stroke-width="3"/>`;
    case 'diya':
      return `<path d="M${p(-0.8, 0)} Q${p(0, 0.9)} ${p(0.8, 0)} Z" fill="${color}" ${OUT}/><path d="M${p(0, -0.05)} Q${p(-0.25, -0.5)} ${p(0, -0.9)} Q${p(0.25, -0.5)} ${p(0, -0.05)} Z" fill="#ff9800"/>`;
    case 'boat':
      return `<path d="M${p(-0.9, 0.2)} L${p(0.9, 0.2)} L${p(0.6, 0.6)} L${p(-0.6, 0.6)} Z" fill="${color}" ${OUT}/><path d="M${p(0, 0.15)} L${p(0, -0.9)} L${p(0.6, 0.1)} Z" fill="#fafafa" ${OUT}/>`;
    case 'fish':
      return `<ellipse cx="${cx}" cy="${cy}" rx="${(r * 0.7).toFixed(1)}" ry="${(r * 0.4).toFixed(1)}" fill="${color}" ${OUT}/><path d="M${p(0.6, 0)} L${p(1, -0.4)} L${p(1, 0.4)} Z" fill="${color}" ${OUT}/><circle cx="${(cx - r * 0.35).toFixed(1)}" cy="${(cy - r * 0.08).toFixed(1)}" r="${(r * 0.08).toFixed(1)}" fill="#222"/>`;
    case 'bird':
      return `<path d="M${p(-0.9, -0.2)} Q${p(-0.45, -0.7)} ${p(0, 0)} Q${p(0.45, -0.7)} ${p(0.9, -0.2)}" fill="none" stroke="${color}" stroke-width="${(r * 0.18).toFixed(1)}" stroke-linecap="round"/>`;
    case 'butterfly':
      return `<ellipse cx="${(cx - r * 0.45).toFixed(1)}" cy="${cy}" rx="${(r * 0.45).toFixed(1)}" ry="${(r * 0.65).toFixed(1)}" fill="${color}" ${OUT}/><ellipse cx="${(cx + r * 0.45).toFixed(1)}" cy="${cy}" rx="${(r * 0.45).toFixed(1)}" ry="${(r * 0.65).toFixed(1)}" fill="${color}" ${OUT}/><rect x="${(cx - r * 0.08).toFixed(1)}" y="${(cy - r * 0.6).toFixed(1)}" width="${(r * 0.16).toFixed(1)}" height="${(r * 1.2).toFixed(1)}" fill="#333"/>`;
    case 'cow':
      return `<ellipse cx="${cx}" cy="${cy}" rx="${(r * 0.8).toFixed(1)}" ry="${(r * 0.45).toFixed(1)}" fill="${color}" ${OUT}/><circle cx="${(cx + r * 0.85).toFixed(1)}" cy="${(cy - r * 0.3).toFixed(1)}" r="${(r * 0.28).toFixed(1)}" fill="${color}" ${OUT}/>`
        + [-0.5, -0.2, 0.2, 0.5].map((dx) => `<rect x="${(cx + dx * r - r * 0.06).toFixed(1)}" y="${(cy + r * 0.35).toFixed(1)}" width="${(r * 0.12).toFixed(1)}" height="${(r * 0.45).toFixed(1)}" fill="#5d4037"/>`).join('');
    default:
      return `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" fill="${color}" ${OUT}/>`;
  }
}

const BACKGROUNDS = {
  day: `<rect width="${W}" height="${H}" fill="#81d4fa"/><rect y="${Y(0.68)}" width="${W}" height="${Y(0.32)}" fill="#7cb342"/>`,
  night: `<rect width="${W}" height="${H}" fill="#1a237e"/><rect y="${Y(0.75)}" width="${W}" height="${Y(0.25)}" fill="#4e342e"/>`,
  garden: `<rect width="${W}" height="${H}" fill="#b3e5fc"/><rect y="${Y(0.45)}" width="${W}" height="${Y(0.55)}" fill="#9ccc65"/>`,
  sea: `<rect width="${W}" height="${H}" fill="#b3e5fc"/><rect y="${Y(0.5)}" width="${W}" height="${Y(0.5)}" fill="#0277bd"/><rect y="${Y(0.88)}" width="${W}" height="${Y(0.12)}" fill="#ffe082"/>`,
  festival: `<rect width="${W}" height="${H}" fill="#ffcc80"/><rect y="${Y(0.8)}" width="${W}" height="${Y(0.2)}" fill="#a1887f"/>`,
};

const it = (kind, x, y, s, color) => ({ kind, x, y, s, color });
// [title en, title gu, background, items, differences]
const SCENES = [
  ['Village Morning', 'ગામની સવાર', 'day', [
    it('sun', 0.12, 0.16, 0.09, '#fdd835'), it('cloud', 0.42, 0.14, 0.08, '#ffffff'), it('cloud', 0.75, 0.2, 0.07, '#ffffff'),
    it('house', 0.25, 0.62, 0.1, '#ffe0b2'), it('house', 0.62, 0.6, 0.1, '#c5e1a5'), it('tree', 0.85, 0.6, 0.1, '#2e7d32'),
    it('tree', 0.44, 0.66, 0.08, '#388e3c'), it('flower', 0.12, 0.88, 0.04, '#e91e63'), it('flower', 0.78, 0.88, 0.04, '#9c27b0'),
    it('bird', 0.6, 0.3, 0.04, '#333333')],
  [{ i: 0, color: '#ff7043' }, { i: 2, remove: true }, { i: 4, color: '#90caf9' }, { i: 8, color: '#ffeb3b' }, { add: it('bird', 0.3, 0.35, 0.04, '#333333') }]],
  ['Diwali Night', 'દિવાળીની રાત', 'night', [
    it('moon', 0.85, 0.16, 0.08, '#fff9c4'), it('star', 0.15, 0.12, 0.04, '#ffeb3b'), it('star', 0.35, 0.25, 0.035, '#ffeb3b'),
    it('star', 0.6, 0.1, 0.04, '#ffeb3b'), it('star', 0.7, 0.35, 0.03, '#ffeb3b'), it('diya', 0.15, 0.82, 0.06, '#d84315'),
    it('diya', 0.38, 0.82, 0.06, '#d84315'), it('diya', 0.62, 0.82, 0.06, '#d84315'), it('diya', 0.85, 0.82, 0.06, '#d84315'),
    it('house', 0.5, 0.56, 0.11, '#ffcc80')],
  [{ i: 2, remove: true }, { i: 6, color: '#43a047' }, { i: 9, color: '#80deea' }, { add: it('star', 0.25, 0.5, 0.04, '#ffeb3b') }, { i: 0, color: '#ffab91' }]],
  ['Flower Garden', 'ફૂલોનો બગીચો', 'garden', [
    it('sun', 0.88, 0.14, 0.08, '#fdd835'), it('butterfly', 0.25, 0.22, 0.06, '#ab47bc'), it('butterfly', 0.6, 0.3, 0.05, '#29b6f6'),
    it('flower', 0.12, 0.62, 0.06, '#e53935'), it('flower', 0.32, 0.75, 0.06, '#fb8c00'), it('flower', 0.52, 0.6, 0.06, '#d81b60'),
    it('flower', 0.72, 0.78, 0.06, '#8e24aa'), it('flower', 0.9, 0.6, 0.06, '#1e88e5'), it('tree', 0.45, 0.32, 0.09, '#43a047')],
  [{ i: 1, color: '#ffee58' }, { i: 4, remove: true }, { i: 7, color: '#fdd835' }, { i: 0, remove: true }, { add: it('butterfly', 0.15, 0.88, 0.05, '#ef5350') }]],
  ['Seaside', 'દરિયા કિનારો', 'sea', [
    it('sun', 0.15, 0.17, 0.09, '#ffca28'), it('cloud', 0.5, 0.15, 0.08, '#ffffff'), it('bird', 0.78, 0.22, 0.045, '#37474f'),
    it('boat', 0.3, 0.52, 0.09, '#8d6e63'), it('boat', 0.75, 0.55, 0.08, '#e53935'), it('fish', 0.2, 0.75, 0.06, '#ff7043'),
    it('fish', 0.5, 0.7, 0.06, '#ffee58'), it('fish', 0.82, 0.77, 0.06, '#66bb6a')],
  [{ i: 1, remove: true }, { i: 4, color: '#1e88e5' }, { i: 6, color: '#ec407a' }, { i: 7, remove: true }, { add: it('bird', 0.3, 0.3, 0.045, '#37474f') }]],
  ['Kite Festival', 'પતંગોત્સવ', 'festival', [
    it('sun', 0.9, 0.13, 0.08, '#fbc02d'), it('kite', 0.15, 0.2, 0.07, '#e53935'), it('kite', 0.38, 0.32, 0.07, '#1e88e5'),
    it('kite', 0.6, 0.15, 0.07, '#43a047'), it('kite', 0.78, 0.4, 0.07, '#8e24aa'), it('balloon', 0.2, 0.6, 0.06, '#ff7043'),
    it('house', 0.5, 0.7, 0.11, '#fff3e0'), it('cow', 0.82, 0.8, 0.07, '#fafafa')],
  [{ i: 1, color: '#fdd835' }, { i: 3, remove: true }, { i: 5, color: '#26c6da' }, { i: 7, color: '#795548' }, { add: it('balloon', 0.38, 0.55, 0.05, '#ec407a') }]],
];

const svg = (bg, items) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${BACKGROUNDS[bg]}${items.map(draw).join('')}</svg>`);
const circle = (item) => ({ x: item.x, y: item.y, r: Math.min(0.12, Math.max(0.05, Math.round(item.s * 1.15 * 1000) / 1000)) });

/** Pictures A and B of a scene and its differences (circles). */
function sceneParts([, , bg, items, diffs]) {
  const b = items.map((item) => ({ ...item }));
  const removed = new Set();
  const added = [];
  const differences = diffs.map((d) => {
    if (d.add) { added.push(d.add); return circle(d.add); }
    if (d.remove) removed.add(d.i); else b[d.i].color = d.color;
    return circle(items[d.i]);
  });
  return { svgA: svg(bg, items), svgB: svg(bg, [...b.filter((_, i) => !removed.has(i)), ...added]), differences };
}

async function storePng(svgBuffer, fileName, { width = W, height = H } = {}) {
  const buffer = await sharp(svgBuffer).png({ compressionLevel: 9 }).toBuffer();
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const path = await storeFile(P.IMAGE_FOLDER, { ext: 'png', sha256, buffer });
  return { path, sha256, width, height, size: buffer.length, fileName };
}

/** The content of each sample (pictures stored in MEDIA_DIR/puzzles): [{ titleEn, titleGu, content }]. */
async function buildSamples() {
  const out = [];
  for (const scene of SCENES) {
    const { svgA, svgB, differences } = sceneParts(scene);
    const slug = scene[0].toLowerCase().replace(/\s+/g, '-');
    out.push({
      titleEn: scene[0], titleGu: scene[1],
      content: { imageA: await storePng(svgA, `sample-${slug}-a.png`), imageB: await storePng(svgB, `sample-${slug}-b.png`), differences },
    });
  }
  return out;
}

module.exports = { SCENES, W, H, sceneParts, storePng, buildSamples };
