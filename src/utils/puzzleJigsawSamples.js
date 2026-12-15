const { storePng } = require('./puzzleDifferenceSamples');

// 5 sample Jigsaw pictures, drawn in code (SVG → PNG with sharp). CLEARLY PLACEHOLDER (titles "[Sample]", is_sample = 1)
// until Loyadham's pictures arrive. Square, so an n × n puzzle has square pieces. No flat areas: every background is a
// slanted gradient with scattered details, so no two pieces look the same.

const S = 1200;
const n1 = (v) => Number(v).toFixed(1);

/** The same "random" numbers every time (0..1), so a sample is always the same file. */
function randoms(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
}
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const gradient = (id, stops, dir = 'x1="0" y1="0" x2="0.5" y2="1"') =>
  `<linearGradient id="${id}" ${dir}>${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
const circle = (x, y, r, fill, more = '') => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${fill}" ${more}/>`;
const ellipse = (x, y, rx, ry, fill, more = '') => `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(rx)}" ry="${n1(ry)}" fill="${fill}" ${more}/>`;
const rect = (x, y, w, h, fill, more = '') => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" fill="${fill}" ${more}/>`;
const path = (d, fill, more = '') => `<path d="${d}" fill="${fill}" ${more}/>`;
const at = (x, y, angle, body, scale = 1) => `<g transform="translate(${n1(x)} ${n1(y)}) rotate(${n1(angle)}) scale(${scale})">${body}</g>`;
const LINE = 'stroke="#4e342e" stroke-width="4" stroke-linejoin="round"';

const cloud = (x, y, r, fill = '#ffffff') => `<g opacity="0.9">${circle(x - r, y, r * 0.7, fill)}${circle(x, y - r * 0.4, r, fill)}${circle(x + r, y, r * 0.75, fill)}${rect(x - r, y, r * 2, r * 0.7, fill)}</g>`;
const flower = (x, y, r, color) => times(6, (k) => circle(x + Math.cos((k * Math.PI) / 3) * r * 0.6, y + Math.sin((k * Math.PI) / 3) * r * 0.6, r * 0.45, color)) + circle(x, y, r * 0.4, '#fdd835');
const COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#ec407a', '#00acc1'];

function temple() {
  const r = randoms(11);
  const shikhar = (x, base, w, h, fill) => path(`M${x - w / 2} ${base} C${x - w / 2} ${base - h * 0.55} ${x - w * 0.16} ${base - h * 0.8} ${x - w * 0.1} ${base - h} L${x + w * 0.1} ${base - h} C${x + w * 0.16} ${base - h * 0.8} ${x + w / 2} ${base - h * 0.55} ${x + w / 2} ${base} Z`, fill, LINE)
    + times(4, (k) => path(`M${x - w * (0.46 - k * 0.07)} ${base - h * (0.15 + k * 0.18)} Q${x} ${base - h * (0.08 + k * 0.18)} ${x + w * (0.46 - k * 0.07)} ${base - h * (0.15 + k * 0.18)}`, 'none', 'stroke="#bf360c" stroke-width="5"'))
    + ellipse(x, base - h - 10, w * 0.16, 14, '#ffd54f', LINE) + circle(x, base - h - 34, w * 0.07, '#ffd54f', LINE)
    + `<line x1="${x}" y1="${base - h - 40}" x2="${x}" y2="${base - h - 130}" stroke="#4e342e" stroke-width="6"/>` + path(`M${x} ${base - h - 130} L${x + 80} ${base - h - 108} L${x} ${base - h - 84} Z`, '#ff6f00', LINE);
  const pillar = (x) => rect(x - 18, 690, 36, 220, '#ffe0b2', LINE) + rect(x - 28, 676, 56, 20, '#ffb74d', LINE) + rect(x - 28, 900, 56, 20, '#ffb74d', LINE);
  return gradient('sky', [[0, '#4fc3f7'], [0.45, '#ffe082'], [0.75, '#ff8a65']]) + gradient('wall', [[0, '#ffcc80'], [1, '#f57c00']]) + gradient('lawn', [[0, '#aed581'], [1, '#33691e']])
    + rect(0, 0, S, S, 'url(#sky)') + circle(190, 190, 90, '#fff176') + times(12, (k) => at(190, 190, k * 30, rect(110, -6, 50 + (k % 3) * 18, 12, '#fff176')))
    + cloud(930, 150, 55) + cloud(420, 110, 38) + cloud(1080, 380, 34) + cloud(110, 430, 40)
    + path('M0 900 Q300 780 620 880 T1200 840 V1200 H0 Z', 'url(#lawn)')
    + shikhar(290, 680, 220, 300, '#ffab91') + shikhar(910, 680, 220, 300, '#ffab91') + shikhar(600, 660, 340, 470, 'url(#wall)')
    + rect(160, 660, 880, 260, 'url(#wall)', LINE) + path('M500 920 V790 Q600 660 700 790 V920 Z', '#6d1b1b', LINE) + circle(600, 850, 26, '#ffeb3b')
    + [200, 320, 440, 760, 880, 1000].map(pillar).join('')
    + times(22, (k) => circle(170 + k * 41, 668 + Math.sin(k) * 5, 13, k % 2 ? '#fdd835' : '#e65100'))
    + times(4, (k) => rect(440 - k * 40, 920 + k * 32, 320 + k * 80, 32, ['#ffe0b2', '#ffcc80', '#ffb74d', '#ffa726'][k], LINE))
    + times(34, (k) => { const left = k % 2; return flower(left ? r() * 300 + 20 : r() * 300 + 880, 985 + r() * 190, 16 + r() * 16, COLORS[k % 8]); })
    + times(16, (k) => flower(330 + r() * 540, 1085 + r() * 95, 14 + r() * 12, COLORS[(k + 3) % 8]));
}

function diya() {
  const r = randoms(23);
  const lamp = (x, y, s, color) => at(x, y, 0, circle(0, -95, 120, '#ffeb3b', 'opacity="0.16"') + circle(0, -95, 75, '#ffc107', 'opacity="0.25"')
    + path('M-150 0 Q0 170 150 0 Q0 45 -150 0 Z', color, LINE) + ellipse(0, 4, 148, 26, '#ffb74d', LINE)
    + path('M0 0 Q-55 -75 0 -175 Q55 -75 0 0 Z', '#ff9800') + path('M0 -8 Q-28 -60 0 -115 Q28 -60 0 -8 Z', '#fff59d')
    + times(7, (k) => circle(-90 + k * 30, 52 + (3 - Math.abs(k - 3)) * 9, 9, k % 2 ? '#fdd835' : '#ffffff')), s);
  const ring = (count, rad, rx, ry, a, b) => times(count, (k) => at(600, 700, (k * 360) / count, ellipse(0, -rad, rx, ry, k % 2 ? a : b, 'stroke="#fff3e0" stroke-width="3"')));
  return gradient('night', [[0, '#1a237e'], [0.5, '#6a1b9a'], [1, '#b71c1c']]) + rect(0, 0, S, S, 'url(#night)')
    + times(70, (k) => circle(r() * S, r() * S, 2 + r() * 5, ['#ffffff', '#ffe082', '#80deea'][k % 3], 'opacity="0.85"'))
    + [[230, 210, 130, '#ff5252'], [960, 180, 150, '#40c4ff'], [600, 130, 95, '#b2ff59']].map(([x, y, rad, c], j) => times(16, (k) => at(x, y, k * 22.5 + j * 7, rect(rad * 0.3, -3, rad * 0.55, 6, c) + circle(rad, 0, 8, k % 2 ? '#fff176' : c)))).join('')
    + ring(24, 440, 34, 62, '#00acc1', '#ec407a') + ring(18, 330, 40, 66, '#fdd835', '#43a047') + ring(12, 220, 44, 70, '#ff7043', '#7e57c2') + circle(600, 700, 165, '#4a148c', 'stroke="#ffd54f" stroke-width="8"')
    + lamp(600, 750, 1.25, '#d84315') + lamp(170, 1060, 0.75, '#00897b') + lamp(1030, 1050, 0.8, '#3949ab') + lamp(600, 1120, 0.55, '#c2185b') + lamp(130, 640, 0.5, '#f4511e') + lamp(1085, 630, 0.5, '#7cb342');
}

function peacock() {
  const r = randoms(37);
  const feather = (a, len, s) => at(600, 800, a, rect(-4, -len, 8, len, '#1b5e20') + ellipse(0, -len, 48 * s, 74 * s, '#2e7d32', 'stroke="#aed581" stroke-width="4"')
    + ellipse(0, -len + 6, 34 * s, 50 * s, '#ffb300') + ellipse(0, -len + 12, 25 * s, 34 * s, '#00acc1') + ellipse(0, -len + 18, 14 * s, 19 * s, '#1a237e'));
  const row = (count, len, spread, s) => times(count, (k) => feather(-spread + (k * 2 * spread) / (count - 1), len, s));
  return gradient('dawn', [[0, '#ffe0b2'], [0.5, '#f8bbd0'], [1, '#b39ddb']]) + gradient('body', [[0, '#29b6f6'], [1, '#0d47a1']]) + gradient('grass', [[0, '#9ccc65'], [1, '#2e7d32']])
    + rect(0, 0, S, S, 'url(#dawn)') + cloud(150, 130, 48) + cloud(1060, 170, 56) + cloud(1010, 60, 26)
    + path('M0 930 Q350 820 700 910 T1200 870 V1200 H0 Z', 'url(#grass)')
    + row(17, 640, 92, 1) + row(14, 505, 84, 0.95) + row(11, 370, 76, 0.85) + row(8, 250, 64, 0.7)
    + `<path d="M570 940 L550 1070 M550 1070 l-34 18 M550 1070 l26 22 M640 940 L655 1070 M655 1070 l-28 22 M655 1070 l34 16" stroke="#6d4c41" stroke-width="10" fill="none" stroke-linecap="round"/>`
    + path('M600 470 C520 480 545 600 530 690 C470 780 500 960 605 965 C710 960 735 790 670 690 C655 600 680 490 600 470 Z', 'url(#body)', 'stroke="#0d2b6b" stroke-width="5"')
    + times(5, (k) => times(5 - (k % 2), (j) => path(`M${530 + j * 30 + (k % 2) * 15} ${760 + k * 34} q15 26 30 0`, 'none', 'stroke="#80deea" stroke-width="4"')))
    + circle(600, 470, 62, '#1e88e5', 'stroke="#0d2b6b" stroke-width="5"') + path('M545 478 L478 500 L548 506 Z', '#ffb300', LINE) + ellipse(575, 458, 22, 16, '#ffffff') + circle(570, 459, 9, '#111111')
    + times(5, (k) => at(606, 412, -40 + k * 20, rect(-2, -75, 4, 75, '#0d47a1') + circle(0, -80, 11, '#00acc1', 'stroke="#0d2b6b" stroke-width="3"')))
    + times(40, (k) => flower(20 + r() * 1160, 1000 + r() * 185, 13 + r() * 17, COLORS[k % 8]));
}

function lotusPond() {
  const r = randoms(53);
  const pad = (x, y, w, a, c) => at(x, y, a, path(`M0 0 L${n1(w * 0.966)} ${n1(-w * 0.13)} A${w} ${w * 0.5} 0 1 0 ${n1(w * 0.966)} ${n1(w * 0.13)} Z`, c, 'stroke="#1b5e20" stroke-width="4"') + times(5, (k) => { const t = Math.PI * (0.3 + k * 0.35); return `<line x1="0" y1="0" x2="${n1(Math.cos(t) * w * 0.85)}" y2="${n1(Math.sin(t) * w * 0.42)}" stroke="#1b5e20" stroke-width="3" opacity="0.6"/>`; }));
  const petal = (a, len, w, c) => at(0, 0, a, path(`M0 0 C${-w} ${-len * 0.4} ${-w * 0.7} ${-len * 0.8} 0 ${-len} C${w * 0.7} ${-len * 0.8} ${w} ${-len * 0.4} 0 0 Z`, c, 'stroke="#ad1457" stroke-width="3"'));
  const lotus = (x, y, s, a, b) => at(x, y, 0, [-78, 78, -55, 55].map((d) => petal(d, 150, 40, a)).join('') + [-32, 32].map((d) => petal(d, 165, 42, b)).join('') + petal(0, 175, 44, '#fce4ec') + [-18, 18].map((d) => petal(d, 110, 30, '#fff3f8')).join('') + ellipse(0, -18, 34, 18, '#fdd835'), s);
  const fish = (x, y, a, s, c) => at(x, y, a, path('M60 0 L120 -42 Q100 0 120 42 Z', c, LINE) + ellipse(0, 0, 80, 34, c, LINE) + path('M-20 -32 Q10 -60 34 -27 Z', '#fff3e0', LINE) + ellipse(15, 4, 22, 14, '#fff8e1') + circle(-50, -6, 7, '#222222'), s);
  return gradient('water', [[0, '#80deea'], [0.4, '#26a69a'], [1, '#0d47a1']]) + gradient('air', [[0, '#fff59d'], [1, '#ffab91']], 'x1="0" y1="0" x2="1" y2="0.6"')
    + rect(0, 0, S, 330, 'url(#air)') + circle(960, 130, 70, '#ff7043') + cloud(220, 100, 42) + cloud(620, 70, 30)
    + path('M0 330 Q160 170 340 300 Q520 150 720 290 Q930 190 1200 310 V360 H0 Z', '#66bb6a') + path('M0 340 Q260 260 520 330 T1200 320 V370 H0 Z', '#2e7d32')
    + rect(0, 345, S, 855, 'url(#water)')
    + times(46, () => { const x = r() * S; const y = 375 + r() * 810; const w = 30 + r() * 70; return `<path d="M${n1(x)} ${n1(y)} q${n1(w / 2)} ${n1(-8 - r() * 10)} ${n1(w)} 0" stroke="#e0f7fa" stroke-width="4" fill="none" opacity="0.6" stroke-linecap="round"/>`; })
    + pad(190, 520, 120, 10, '#43a047') + pad(520, 450, 85, 160, '#7cb342') + pad(900, 500, 130, -15, '#388e3c') + pad(1090, 720, 95, 190, '#8bc34a') + pad(610, 760, 170, 5, '#2e7d32') + pad(160, 880, 140, 200, '#689f38') + pad(960, 1010, 160, 20, '#43a047') + pad(430, 1080, 120, -20, '#7cb342')
    + fish(380, 640, 12, 1, '#ff7043') + fish(820, 655, 195, 0.8, '#fdd835') + fish(690, 985, -20, 1, '#ef5350') + fish(150, 1080, 170, 0.85, '#ffa726') + fish(1100, 870, 200, 0.6, '#ab47bc')
    + lotus(190, 530, 0.95, '#ec407a', '#f48fb1') + lotus(900, 510, 1, '#ab47bc', '#ce93d8') + lotus(610, 780, 1.45, '#d81b60', '#f06292') + lotus(160, 890, 0.9, '#ff8a65', '#ffccbc') + lotus(960, 1030, 1.15, '#e91e63', '#f8bbd0') + lotus(430, 1090, 0.7, '#7e57c2', '#b39ddb') + lotus(525, 452, 0.5, '#f06292', '#f8bbd0')
    + times(10, (k) => `<path d="M${20 + k * 14} 420 q${-12 + k * 3} -70 ${-18 + k * 5} ${-120 - (k % 3) * 26}" stroke="${k % 2 ? '#33691e' : '#558b2f'}" stroke-width="7" fill="none"/>`)
    + times(9, (k) => `<path d="M${1080 + k * 14} 430 q${-10 + k * 3} -60 ${-16 + k * 4} ${-110 - (k % 4) * 22}" stroke="${k % 2 ? '#558b2f' : '#33691e'}" stroke-width="7" fill="none"/>`);
}

function kites() {
  const r = randoms(71);
  const kite = (x, y, s, a, c1, c2, c3) => `<path d="M${x} ${y} Q${n1(x + (600 - x) * 0.3)} ${n1(y + 330)} ${n1(x + (600 - x) * 0.55)} 1010" stroke="#455a64" stroke-width="2.5" fill="none" opacity="0.7"/>`
    + at(x, y, a, path('M0 -110 L85 0 L0 110 L-85 0 Z', c1, LINE) + path('M0 -110 L85 0 L0 0 Z', c2) + path('M0 110 L-85 0 L0 0 Z', c3) + path('M0 -110 V110 M-85 0 Q0 -60 85 0', 'none', 'stroke="#4e342e" stroke-width="4"')
      + path('M0 110 L-30 160 L30 160 Z', c2, LINE) + times(4, (k) => circle(Math.sin(k * 1.3) * 16, 182 + k * 24, 9, k % 2 ? c1 : c3)), s);
  const house = (x, w, h, wall, roof) => rect(x, 1080 - h, w, h + 130, wall, LINE) + path(`M${x - 14} ${1080 - h} L${x + w / 2} ${1080 - h - 62} L${x + w + 14} ${1080 - h} Z`, roof, LINE)
    + times(2, (k) => rect(x + w * (0.16 + k * 0.44), 1080 - h + 28, w * 0.24, 44, k ? '#fff59d' : '#80deea', LINE)) + rect(x + w * 0.36, 1120, w * 0.28, 90, '#6d4c41', LINE);
  return gradient('blue', [[0, '#1e88e5'], [0.5, '#81d4fa'], [1, '#ffe0b2']]) + rect(0, 0, S, S, 'url(#blue)')
    + circle(1070, 130, 80, '#ffeb3b') + times(14, (k) => at(1070, 130, k * 25.7, rect(96, -5, 34 + (k % 3) * 16, 10, '#ffeb3b')))
    + cloud(150, 330, 46) + cloud(500, 90, 40) + cloud(830, 420, 52) + cloud(1110, 620, 40) + cloud(330, 690, 36) + cloud(90, 800, 30) + cloud(760, 780, 28)
    + times(11, (k) => `<path d="M${n1(60 + r() * 1080)} ${n1(60 + r() * 780)} q16 -20 30 0 q14 -20 30 0" stroke="#37474f" stroke-width="4.5" fill="none" transform="rotate(${(k % 5) - 2})"/>`)
    + path('M0 1010 Q320 930 640 1000 T1200 960 V1200 H0 Z', '#9ccc65')
    + kite(220, 190, 1.15, -18, '#e53935', '#fdd835', '#fb8c00') + kite(640, 290, 1.3, 12, '#8e24aa', '#ec407a', '#4fc3f7') + kite(960, 350, 1, 24, '#43a047', '#ffee58', '#1b5e20') + kite(420, 480, 0.95, -8, '#00acc1', '#ffffff', '#ff7043') + kite(130, 570, 0.8, -26, '#fb8c00', '#5e35b1', '#fdd835') + kite(860, 640, 0.85, 16, '#d81b60', '#80deea', '#ffca28') + kite(1090, 520, 0.6, 30, '#3949ab', '#ff8a65', '#c5e1a5') + kite(630, 690, 0.6, -14, '#7cb342', '#e53935', '#fff59d') + kite(790, 110, 0.6, 20, '#ff7043', '#00897b', '#fff176')
    + house(20, 190, 150, '#ffab91', '#8d6e63') + house(240, 160, 110, '#fff59d', '#c62828') + house(430, 210, 170, '#b39ddb', '#4527a0') + house(680, 150, 100, '#a5d6a7', '#ef6c00') + house(860, 180, 150, '#f48fb1', '#6a1b9a') + house(1070, 120, 120, '#80cbc4', '#b71c1c')
    + times(24, (k) => flower(25 + k * 50 + r() * 14, 1172 + r() * 16, 10 + r() * 8, COLORS[(k * 3) % 8]));
}

// [title en, title gu, drawing]
const PICTURES = [
  ['Temple', 'મંદિર', temple], ['Diya', 'દીવો', diya], ['Peacock', 'મોર', peacock], ['Lotus Pond', 'કમળનું તળાવ', lotusPond], ['Kites', 'પતંગ', kites],
];
const svgOf = (draw) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${draw()}</svg>`);

/** The content of each sample (pictures stored in MEDIA_DIR/puzzles): [{ titleEn, titleGu, content }]. */
async function buildSamples() {
  const out = [];
  for (const [titleEn, titleGu, draw] of PICTURES) {
    const slug = titleEn.toLowerCase().replace(/\s+/g, '-');
    out.push({ titleEn, titleGu, content: { image: await storePng(svgOf(draw), `sample-jigsaw-${slug}.png`, { width: S, height: S }) } });
  }
  return out;
}

module.exports = { PICTURES, S, svgOf, buildSamples };
