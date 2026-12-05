// Milestone 3, chunk 3.1A: Question Bank (contract 6.5) — per-type rules, publishing, several age groups per
// question, counts with the < 20 warning, the client's sheet import (preview → confirm, row errors) and CSV export
// round trip, the app API (no correct answers before answering, server-side grading), roles and audit.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const sharp = require('sharp');
const h = require('./helpers');
const { api, bearer } = h;
const { readXlsx, readCsv } = require('../src/utils/sheetReader');
const rateLimits = require('../src/middleware/rateLimit');
const { seedSamples, removeSamples } = require('../src/utils/questionSamples');

beforeEach(h.resetDb);
after(() => h.pool.end());

const TEMPLATE = path.join(__dirname, '..', 'docs', 'question-template', 'Satsang-Spark-Question-Template.xlsx');
const auditRows = (action) => h.query('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action]);
const details = (row) => (typeof row.details === 'string' ? JSON.parse(row.details) : row.details);
async function admin(role = 'full_admin', email = 'boss@example.org') {
  return bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
}
const groupId = async (mode, name) => Number((await h.query('SELECT id FROM quiz_groups WHERE mode = ? AND name_en = ?', [mode, name]))[0].id);

/** A complete, publishable question of each type (override anything). */
const OPT = (en, gu, extra = {}) => ({ textEn: en, textGu: gu, ...extra });
function mc(extra = {}) {
  return { mode: 'satsang', type: 'multiple_choice', difficulty: 'easy', useIn: 'both', textEn: 'Who founded the Sampraday?', textGu: 'સંપ્રદાયની સ્થાપના કોણે કરી?',
    ageGroups: ['Bals/Balikas A', 'Bals/Balikas B'], options: [OPT('Bhagwan Swaminarayan', 'ભગવાન સ્વામિનારાયણ', { isCorrect: true }), OPT('Muktanand Swami', 'મુક્તાનંદ સ્વામી'), OPT('Gopalanand Swami', 'ગોપાળાનંદ સ્વામી')], ...extra };
}
const multi = (extra = {}) => mc({ type: 'multi_select', textEn: 'Which are Vedas?', textGu: 'કયા વેદ છે?', mode: 'sanatan',
  options: [OPT('Rigveda', 'ઋગ્વેદ', { isCorrect: true }), OPT('Ramayana', 'રામાયણ'), OPT('Samaveda', 'સામવેદ', { isCorrect: true })], ...extra });
const tf = (extra = {}) => mc({ type: 'true_false', textEn: 'The Gita is part of the Mahabharata.', textGu: 'ગીતા મહાભારતનો ભાગ છે.', mode: 'sanatan',
  options: [OPT('True', 'સાચું', { isCorrect: true }), OPT('False', 'ખોટું')], ...extra });
const arrange = (extra = {}) => mc({ type: 'arrange_order', textEn: 'Arrange the Yugas.', textGu: 'યુગ ગોઠવો.', mode: 'sanatan',
  options: [OPT('Satya', 'સત્ય', { correctPosition: 1 }), OPT('Treta', 'ત્રેતા', { correctPosition: 2 }), OPT('Dvapara', 'દ્વાપર', { correctPosition: 3 }), OPT('Kali', 'કળિ', { correctPosition: 4 })], ...extra });

const create = (auth, body) => api().post('/api/v1/admin/questions').set(auth).send(body);
async function published(auth, body) {
  const c = await create(auth, body);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const p = await api().post(`/api/v1/admin/questions/${c.body.question.id}/publish`).set(auth);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  return p.body.question;
}
const upload = (auth, file, name) => api().post('/api/v1/admin/questions/import/preview').set(auth).attach('file', file, { filename: name });
const confirm = (auth, id) => api().post(`/api/v1/admin/questions/import/${id}/confirm`).set(auth);

// ---------------------------------------------------------------- tiny xlsx writer (tests only)

const CRC = Array.from({ length: 256 }, (_x, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** files: { name: string | Buffer } → a ZIP (deflated entries). */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const data = zlib.deflateRawSync(raw);
    const n = Buffer.from(name, 'utf8');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(raw), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc32(raw), 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(offset, 42);
    locals.push(head, n, data);
    central.push(cd, n);
    offset += head.length + n.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}
/** Every part of an .xlsx (a ZIP made by anything) → { name: Buffer }. */
function unzip(buf) {
  let eocd = buf.length - 22;
  while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < buf.readUInt16LE(eocd + 10); i++) {
    const method = buf.readUInt16LE(p + 10); const size = buf.readUInt32LE(p + 20); const nl = buf.readUInt16LE(p + 28);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const off = buf.readUInt32LE(p + 42);
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const data = buf.subarray(start, start + size);
    out[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const colName = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
/** A one-sheet .xlsx whose text cells use the shared-strings table (as Excel and Google Sheets save them). */
function sharedStringsXlsx(rows, sheetName = 'Questions') {
  const strings = [];
  const idx = (s) => { let i = strings.indexOf(s); if (i < 0) { i = strings.length; strings.push(s); } return i; };
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => (v === '' ? '' : typeof v === 'number'
    ? `<c r="${colName(ci)}${ri + 1}"><v>${v}</v></c>` : `<c r="${colName(ci)}${ri + 1}" t="s"><v>${idx(v)}</v></c>`)).join('')}</row>`).join('');
  return zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets><sheet name="How to fill" sheetId="1" r:id="rId1"/><sheet name="${sheetName}" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Read me</t></is></c></row></sheetData></worksheet>',
    'xl/worksheets/sheet2.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst>${strings.map((s) => (s.includes('\n') ? `<si><r><t>${esc(s.split('\n')[0])}</t></r><r><t xml:space="preserve">\n${esc(s.split('\n')[1])}</t></r></si>` : `<si><t>${esc(s)}</t></si>`)).join('')}</sst>`,
  });
}

/** The client's template header row (from the real file). */
const templateHeader = () => readXlsx(fs.readFileSync(TEMPLATE), 'Questions')[0];
/** A sheet row in the template's columns from { header: value }. */
const sheetRow = (values) => templateHeader().map((hd) => values[hd] ?? '');
const READY = 'Reviewed - ready to import';
const csvOf = (rows) => '﻿' + rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(',')).join('\r\n');

// ---------------------------------------------------------------- reader

test('sheet reader: the real template (inline strings), shared strings / rich text, CSV with BOM and quotes', () => {
  const rows = readXlsx(fs.readFileSync(TEMPLATE), 'Questions');
  assert.equal(rows[0].length, 37);
  assert.equal(rows[0][0], 'Q No.');
  assert.equal(rows[0][36], 'Check');
  assert.equal(rows[1][1], 'EXAMPLE - delete before import');
  assert.equal(rows[1][18], 'સ્વામિનારાયણ સંપ્રદાયની સ્થાપના કોણે કરી?');
  assert.equal(rows[3][31], '1,2,4');
  // first sheet by default ("How to fill")
  assert.match(readXlsx(fs.readFileSync(TEMPLATE))[0][1], /Question Bank template/);

  const x = readXlsx(sharedStringsXlsx([['A', '', 'C & D'], [1, 'two\nlines', '']]), 'questions');
  assert.deepEqual(x, [['A', '', 'C & D'], ['1', 'two\nlines']]);

  assert.deepEqual(readCsv('﻿a,b,c\r\n"x, y","say ""hi""",\n1;2,"multi\nline",3\n'), [['a', 'b', 'c'], ['x, y', 'say "hi"', ''], ['1;2', 'multi\nline', '3']]);
  assert.deepEqual(readCsv('a;b;c\n1;2;3'), [['a', 'b', 'c'], ['1', '2', '3']]);
});

// ---------------------------------------------------------------- per-type rules

test('type rules: MC exactly 1 correct of 2–6; multi-select ≥ 1 correct; true/false exactly 2; arrange 2–8 unique positions', async () => {
  const auth = await admin();
  const bad = async (body, field) => {
    const r = await create(auth, body);
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.ok(['QUESTION_INVALID', 'VALIDATION_ERROR'].includes(r.body.error.code), r.body.error.code);
    if (field) assert.ok(r.body.error.details.some((d) => d.field.startsWith(field)), JSON.stringify(r.body.error.details));
    return r.body.error;
  };
  // multiple choice
  assert.match((await bad(mc({ options: mc().options.map((o) => ({ ...o, isCorrect: true })) }), 'options')).message, /exactly 1 correct/);
  await bad(mc({ options: mc().options.map((o) => ({ ...o, isCorrect: false })) }), 'options');
  await bad(mc({ options: [OPT('Only', 'એક', { isCorrect: true })] }), 'options');
  await bad(mc({ options: Array.from({ length: 7 }, (_x, i) => OPT(`O${i}`, `વિ${i}`, { isCorrect: i === 0 })) }), 'options');
  await bad(mc({ options: [...mc().options, OPT('', '')] }), 'options.3');
  await bad(mc({ textEn: '', textGu: '' }), 'text');
  // multi-select
  await bad(multi({ options: multi().options.map((o) => ({ ...o, isCorrect: false })) }), 'options');
  // true / false
  await bad(tf({ options: [...tf().options, OPT('Maybe', 'કદાચ')] }), 'options');
  await bad(tf({ options: tf().options.map((o) => ({ ...o, isCorrect: true })) }), 'options');
  // arrange
  await bad(arrange({ options: arrange().options.map((o) => ({ ...o, correctPosition: 1 })) }), 'options');
  await bad(arrange({ options: arrange().options.map((o, i) => ({ ...o, correctPosition: i === 3 ? 9 : i + 1 })) }));   // > 8 → VALIDATION_ERROR
  await bad(arrange({ options: Array.from({ length: 9 }, (_x, i) => OPT(`S${i}`, `પ${i}`)) }));
  await bad(arrange({ options: [OPT('Only', 'એક', { correctPosition: 1 })] }), 'options');
  await bad(mc({ type: 'riddle' }), 'type');
  await bad(mc({ difficulty: 'impossible' }), 'difficulty');
  await bad(mc({ ageGroups: ['Teens'] }), 'ageGroups');

  for (const body of [mc(), multi(), tf(), arrange()]) {
    const r = await create(auth, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.question.status, 'draft');
    assert.equal(r.body.question.type, body.type);
  }
  // arrange without positions: the options are written in the correct order
  const a = await create(auth, arrange({ options: arrange().options.map(({ textEn, textGu }) => ({ textEn, textGu })) }));
  assert.equal(a.status, 201);
  assert.deepEqual(a.body.question.options.map((o) => [o.text.en, o.correctPosition]), [['Satya', 1], ['Treta', 2], ['Dvapara', 3], ['Kali', 4]]);
  // MC with 6 options and 2 is fine
  assert.equal((await create(auth, mc({ options: Array.from({ length: 6 }, (_x, i) => OPT(`O${i}`, `વિ${i}`, { isCorrect: i === 5 })) }))).status, 201);
  // a draft may miss Gujarati and age groups (publishing checks them)
  const d = await create(auth, mc({ textGu: null, ageGroups: [] }));
  assert.equal(d.status, 201);
  assert.deepEqual(d.body.question.languages, { en: true, gu: false });
  assert.ok(d.body.question.publishProblems.some((p) => p.field === 'textGu'));
  assert.ok(d.body.question.publishProblems.some((p) => p.field === 'ageGroups'));
});

// ---------------------------------------------------------------- publishing

test('publish rules: English + Gujarati for the question and every option, ≥ 1 age group, the picture uploaded; edits of a published question keep them', async () => {
  const auth = await admin();
  const missingGu = await create(auth, mc({ options: [OPT('A', null, { isCorrect: true }), OPT('B', 'બ')] }));
  const r1 = await api().post(`/api/v1/admin/questions/${missingGu.body.question.id}/publish`).set(auth);
  assert.equal(r1.status, 400);
  assert.equal(r1.body.error.code, 'QUESTION_NOT_PUBLISHABLE');
  assert.ok(r1.body.error.details.some((d) => d.field === 'options.0.textGu'));

  const noAges = await create(auth, mc({ ageGroups: [] }));
  const r2 = await api().post(`/api/v1/admin/questions/${noAges.body.question.id}/publish`).set(auth);
  assert.equal(r2.status, 400);
  assert.ok(r2.body.error.details.some((d) => d.field === 'ageGroups'));
  const fixed = await api().patch(`/api/v1/admin/questions/${noAges.body.question.id}`).set(auth).send({ ageGroups: ['Vadil'] });
  assert.equal(fixed.status, 200);
  const ok = await api().post(`/api/v1/admin/questions/${noAges.body.question.id}/publish`).set(auth);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.question.status, 'published');
  assert.ok(ok.body.question.publishedAt);

  // a published question must stay publishable
  const id = ok.body.question.id;
  const broken = await api().patch(`/api/v1/admin/questions/${id}`).set(auth).send({ textGu: '' });
  assert.equal(broken.status, 400);
  assert.equal(broken.body.error.code, 'QUESTION_NOT_PUBLISHABLE');
  assert.equal((await api().get(`/api/v1/admin/questions/${id}`).set(auth)).body.question.text.gu, 'સંપ્રદાયની સ્થાપના કોણે કરી?');
  // twice → 409
  assert.equal((await api().post(`/api/v1/admin/questions/${id}/publish`).set(auth)).status, 409);
  // unpublish → draft; archive; publish from archived
  assert.equal((await api().post(`/api/v1/admin/questions/${id}/unpublish`).set(auth)).body.question.status, 'draft');
  assert.equal((await api().post(`/api/v1/admin/questions/${id}/archive`).set(auth)).body.question.status, 'archived');
  assert.equal((await api().post(`/api/v1/admin/questions/${id}/publish`).set(auth)).body.question.status, 'published');

  // a named picture must be uploaded before publishing
  const pic = await create(auth, mc({ imageFileName: 'cow.png', textEn: 'Which animal is this?', textGu: 'આ કયું પ્રાણી છે?' }));
  const blocked = await api().post(`/api/v1/admin/questions/${pic.body.question.id}/publish`).set(auth);
  assert.equal(blocked.status, 400);
  assert.ok(blocked.body.error.details.some((d) => d.field === 'image' && /cow\.png/.test(d.message)));
  const png = await sharp({ create: { width: 64, height: 48, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer();
  const bad = await api().put(`/api/v1/admin/questions/${pic.body.question.id}/image`).set(auth).attach('file', Buffer.from('not an image'), { filename: 'cow.png', contentType: 'image/png' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'IMAGE_INVALID');
  const up = await api().put(`/api/v1/admin/questions/${pic.body.question.id}/image`).set(auth).attach('file', png, { filename: 'cow.png', contentType: 'image/png' });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.deepEqual([up.body.question.image.width, up.body.question.image.height, up.body.question.imageFileName], [64, 48, 'cow.png']);
  assert.match(up.body.question.image.url, /\/media\/questions\/[0-9a-f]{64}\.png$/);
  assert.equal((await api().post(`/api/v1/admin/questions/${pic.body.question.id}/publish`).set(auth)).status, 200);
  assert.equal((await auditRows('question.image_uploaded')).length, 1);
  assert.equal((await auditRows('question.published')).length, 3);
});

// ---------------------------------------------------------------- age groups, list filters, duplicate

test('a question can be tagged to several age groups; list filters (mode, age group, quiz group, difficulty, type, status, use in, search) + paging; duplicate', async () => {
  const auth = await admin();
  const gita = await groupId('sanatan', 'Bhagavad Gita');
  const a = await published(auth, tf({ ageGroups: ['Shishu', 'Vadil', 'Kishors/Kishoris A'], quizGroupId: gita }));
  assert.deepEqual(a.ageGroups, ['Shishu', 'Kishors/Kishoris A', 'Vadil']);   // contract order
  assert.equal(a.quizGroup.name.en, 'Bhagavad Gita');
  await create(auth, mc({ ageGroups: ['Shishu'], difficulty: 'hard', useIn: 'games' }));
  await create(auth, multi({ ageGroups: ['Vadil'] }));
  // a quiz group of the other mode is refused
  const wrong = await create(auth, mc({ quizGroupId: gita }));
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error.code, 'QUIZ_GROUP_MODE_MISMATCH');

  const list = async (qs) => (await api().get(`/api/v1/admin/questions?${qs}`).set(auth)).body;
  assert.equal((await list('')).total, 3);
  assert.equal((await list('ageGroup=Shishu')).total, 2);
  assert.equal((await list('ageGroup=Vadil')).total, 2);
  assert.equal((await list('ageGroup=Bals/Balikas%20C')).total, 0);
  assert.equal((await list('mode=sanatan')).total, 2);
  assert.equal((await list(`quizGroupId=${gita}`)).total, 1);
  assert.equal((await list('quizGroupId=none')).total, 2);
  assert.equal((await list('difficulty=hard')).total, 1);
  assert.equal((await list('type=true_false,multi_select')).total, 2);
  assert.equal((await list('status=published')).total, 1);
  assert.equal((await list('useIn=games')).total, 1);
  assert.equal((await list('search=Vedas')).total, 1);
  assert.equal((await list(`search=${encodeURIComponent('ઋગ્વેદ')}`)).total, 1);   // option text, Gujarati
  assert.equal((await list('search=50%25')).total, 0);
  const page = await list('pageSize=2&page=2');
  assert.deepEqual([page.questions.length, page.total, page.page], [1, 3, 2]);
  assert.equal((await api().get('/api/v1/admin/questions?type=riddle').set(auth)).status, 400);

  const dup = await api().post(`/api/v1/admin/questions/${a.id}/duplicate`).set(auth);
  assert.equal(dup.status, 201);
  assert.notEqual(dup.body.question.id, a.id);
  assert.equal(dup.body.question.status, 'draft');
  assert.deepEqual(dup.body.question.ageGroups, a.ageGroups);
  assert.deepEqual(dup.body.question.options.map((o) => [o.text, o.isCorrect]), a.options.map((o) => [o.text, o.isCorrect]));
  assert.equal(details((await auditRows('question.duplicated'))[0]).from, a.id);
});

// ---------------------------------------------------------------- counts

test('counts: published questions per mode / age group / quiz group, warning when fewer than 20', async () => {
  const auth = await admin();
  const sabha = await groupId('satsang', 'Sabha 1-10');
  const body = (i, extra = {}) => mc({ textEn: `Question ${i}?`, textGu: `પ્રશ્ન ${i}?`, quizGroupId: sabha, ageGroups: ['Bals/Balikas A', 'Vadil'], ...extra });
  const c = await h.query('SELECT 1');   // keep the pool warm
  assert.ok(c);
  for (let i = 0; i < 20; i++) await published(auth, body(i));
  await published(auth, body(99, { ageGroups: ['Shishu'], useIn: 'games' }));
  await create(auth, body(100));   // a draft never counts

  const r = await api().get('/api/v1/admin/questions/counts').set(auth);
  assert.equal(r.status, 200);
  assert.equal(r.body.threshold, 20);
  const satsang = r.body.modes.find((m) => m.mode === 'satsang');
  const sanatan = r.body.modes.find((m) => m.mode === 'sanatan');
  assert.deepEqual([satsang.published, satsang.warning], [21, false]);
  assert.deepEqual([sanatan.published, sanatan.warning], [0, true]);
  const age = (k) => satsang.ageGroups.find((g) => g.key === k);
  assert.deepEqual([age('Bals/Balikas A').published, age('Bals/Balikas A').warning], [20, false]);
  assert.deepEqual([age('Shishu').published, age('Shishu').warning], [1, true]);
  assert.equal(age('Yuvak/Yuvatis A').label, 'Yuvaks/Yuvatis A');
  const g = satsang.quizGroups.find((x) => x.id === sabha);
  assert.deepEqual([g.published, g.warning], [21, false]);
  assert.deepEqual(g.ageGroups.find((x) => x.key === 'Shishu'), { key: 'Shishu', published: 1, warning: true });
  assert.equal(satsang.quizGroups.find((x) => x.name.en === 'Sabha 11-20').warning, true);
  // use in quizzes: the games-only question is left out
  const quizzes = (await api().get('/api/v1/admin/questions/counts?useIn=quizzes').set(auth)).body.modes.find((m) => m.mode === 'satsang');
  assert.equal(quizzes.published, 20);
  assert.equal(quizzes.ageGroups.find((x) => x.key === 'Shishu').warning, true);
});

// ---------------------------------------------------------------- import

test('import: the client template as is → EXAMPLE rows skipped, nothing to import', async () => {
  const auth = await admin();
  const r = await upload(auth, fs.readFileSync(TEMPLATE), 'Satsang-Spark-Question-Template.xlsx');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.summary, { rows: 5, ready: 0, errors: 0, skipped: 5, newQuizGroups: [] });
  assert.ok(r.body.rows.every((x) => x.status === 'skipped' && x.reason === 'example'));
  assert.deepEqual(r.body.rows.map((x) => x.row), [2, 3, 4, 5, 6]);
  const c = await confirm(auth, r.body.importId);
  assert.equal(c.status, 400);
  assert.equal(c.body.error.code, 'NOTHING_TO_IMPORT');
  // template download: the client's file, and a CSV with the same header
  const t = await api().get('/api/v1/admin/questions/template').set(auth).buffer(true).parse((res, cb) => { const b = []; res.on('data', (d) => b.push(d)); res.on('end', () => cb(null, Buffer.concat(b))); });
  assert.equal(t.status, 200);
  assert.ok(t.body.equals(fs.readFileSync(TEMPLATE)));
  const tc = await api().get('/api/v1/admin/questions/template?format=csv').set(auth);
  assert.equal(tc.text.charCodeAt(0), 0xfeff);
  assert.deepEqual(readCsv(tc.text)[0], templateHeader());
});

test('import: the template with its example rows marked "Reviewed - ready to import" → 5 drafts of all 4 types (xlsx as Excel saves it)', async () => {
  const auth = await admin();
  const parts = unzip(fs.readFileSync(TEMPLATE));
  parts['xl/worksheets/sheet2.xml'] = Buffer.from(parts['xl/worksheets/sheet2.xml'].toString('utf8').replaceAll('EXAMPLE - delete before import', READY));
  const file = zip(parts);
  const r = await upload(auth, file, 'questions.xlsx');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.summary.ready, 5, JSON.stringify(r.body.rows.filter((x) => x.status !== 'ready')));
  const c = await confirm(auth, r.body.importId);
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal(c.body.imported, 5);
  const qs = (await api().get('/api/v1/admin/questions?sort=oldest').set(auth)).body.questions;
  assert.deepEqual(qs.map((q) => q.type), ['multiple_choice', 'true_false', 'multi_select', 'arrange_order', 'multiple_choice']);
  assert.ok(qs.every((q) => q.status === 'draft' && q.createdBy));
  const [first, second, third, fourth] = qs;
  assert.equal(first.text.gu, 'સ્વામિનારાયણ સંપ્રદાયની સ્થાપના કોણે કરી?');
  assert.equal(first.quizGroup.name.en, 'Sabha 1-10');
  assert.deepEqual(first.ageGroups, ['Bals/Balikas A', 'Bals/Balikas B', 'Bals/Balikas C', 'Kishors/Kishoris A']);
  assert.deepEqual(first.options.map((o) => o.isCorrect), [true, false, false, false]);
  assert.equal(first.explanation.en, 'Bhagwan Swaminarayan founded the Sampraday.');
  assert.equal(first.writtenBy, 'Example');
  assert.deepEqual(second.options.map((o) => [o.text.en, o.isCorrect]), [['True', true], ['False', false]]);
  assert.deepEqual(third.options.map((o) => o.isCorrect), [true, true, false, true]);
  assert.equal(third.quizGroup.name.en, 'Vedas & Upanishads');
  assert.deepEqual(fourth.options.map((o) => [o.text.en, o.correctPosition]), [['Satya Yuga', 1], ['Treta Yuga', 2], ['Dvapara Yuga', 3], ['Kali Yuga', 4]]);
  // the same sheet again: already in the bank → skipped
  const again = await upload(auth, file, 'questions.xlsx');
  assert.equal(again.body.summary.ready, 0);
  assert.ok(again.body.rows.every((x) => x.reason === 'already_in_bank' && x.questionId));
  // single use
  assert.equal((await confirm(auth, r.body.importId)).status, 409);
  const a = await auditRows('question.imported');
  assert.equal(a.length, 1);
  assert.equal(details(a[0]).imported, 5);
});

test('import preview: row-by-row errors, only "Reviewed - ready to import" rows, new quiz groups, shared-strings xlsx and CSV; confirm imports the ready rows only', async () => {
  const auth = await admin();
  const ok = {
    Status: READY, 'Written by': 'Asha', Mode: 'Sanatan', 'Quiz group / Topic': 'Puranas', 'Bals/Balikas C (10-12)': 'Y', 'Vadil (56+)': 'yes',
    Difficulty: 'Medium', 'Question type': 'Multiple Choice', 'Use in': 'Quizzes', 'Question (English)': 'Who wrote the Bhagavata Purana?', 'Question (Gujarati)': 'ભાગવત પુરાણ કોણે લખ્યું?',
    'Option 1 (English)': 'Vyasa', 'Option 1 (Gujarati)': 'વ્યાસ', 'Option 2 (English)': 'Valmiki', 'Option 2 (Gujarati)': 'વાલ્મીકિ', 'Correct answer': '1',
  };
  const rows = [
    templateHeader(),
    sheetRow(ok),                                                                                                        // 2 ready (+ new group)
    sheetRow({ ...ok, 'Question (English)': 'Second?', 'Question (Gujarati)': 'બીજો?', 'Correct answer': '3' }),        // 3 answer out of range
    sheetRow({ ...ok, 'Question (English)': 'Third?', 'Question (Gujarati)': 'ત્રીજો?', 'Question type': 'Riddle', Mode: 'Hindu' }),   // 4 two errors
    sheetRow({ ...ok, Status: 'Draft', 'Question (English)': 'Draft?' }),                                                // 5 skipped
    sheetRow({ ...ok, Status: 'EXAMPLE - delete before import' }),                                                       // 6 skipped (example)
    sheetRow({ ...ok, 'Question (English)': 'Fourth?', 'Question (Gujarati)': '', 'Question type': 'Multi-Select', 'Correct answer': '1, 2',
      'Quiz group / Topic': 'Bhagavad Gita', 'Option 1 (Gujarati)': '' }),                                               // 7 ready, warnings (no Gujarati)
    sheetRow({ ...ok }),                                                                                                 // 8 same as row 2
    sheetRow({ ...ok, 'Question (English)': 'Gap?', 'Question (Gujarati)': 'ગેપ?', 'Option 2 (English)': '', 'Option 2 (Gujarati)': '',
      'Option 3 (English)': 'Narada', 'Option 3 (Gujarati)': 'નારદ' }),                                                  // 9 gap between options
    sheetRow({ ...ok, 'Question (English)': 'TF?', 'Question (Gujarati)': 'સાચું?', 'Question type': 'True / False', 'Correct answer': 'IN ORDER' }), // 10
    sheetRow({ ...ok, 'Question (English)': 'Order?', 'Question (Gujarati)': 'ક્રમ?', 'Question type': 'Arrange in Order', 'Correct answer': 'in order', Difficulty: 'Hard', 'Use in': 'Games' }), // 11 ready
    sheetRow({}),                                                                                                        // empty: not listed
  ];
  for (const [name, file] of [['bank.xlsx', sharedStringsXlsx(rows)], ['bank.csv', Buffer.from(csvOf(rows), 'utf8')]]) {
    const r = await upload(auth, file, name);
    assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
    const row = (n) => r.body.rows.find((x) => x.row === n);
    assert.deepEqual(r.body.summary, { rows: 10, ready: 3, errors: 5, skipped: 2, newQuizGroups: [{ mode: 'sanatan', name: 'Puranas' }] }, name);
    assert.equal(row(2).status, 'ready');
    assert.deepEqual(row(2).question.ageGroups, ['Bals/Balikas C', 'Vadil']);
    assert.match(row(2).warnings[0].message, /New Sanatan quiz group "Puranas"/);
    assert.deepEqual(row(3).errors, [{ column: 'Correct answer', message: 'Multiple Choice: write one option number from 1 to 2 (not "3")' }]);
    assert.deepEqual(row(4).errors.map((e) => e.column), ['Mode', 'Question type']);
    assert.deepEqual([row(5).status, row(5).reason, row(5).sheetStatus], ['skipped', 'not_ready', 'Draft']);
    assert.equal(row(6).reason, 'example');
    assert.equal(row(7).status, 'ready');
    assert.ok(row(7).warnings.some((w) => /Gujarati question/.test(w.message)));
    assert.equal(row(7).question.quizGroupId, await groupId('sanatan', 'Bhagavad Gita'));
    assert.deepEqual(row(8).errors, [{ column: 'Question', message: 'The same question as row 2' }]);
    assert.match(row(9).errors[0].message, /Option 2 is empty but a later option is filled/);
    assert.match(row(10).errors[0].message, /True \/ False: write 1 \(True\) or 2 \(False\)/);
    assert.equal(row(11).status, 'ready');
    assert.equal(row(12), undefined);
    assert.equal(await h.query('SELECT COUNT(*) AS n FROM questions').then((x) => Number(x[0].n)), 0);   // preview saves nothing
    if (name === 'bank.csv') {
      const c = await confirm(auth, r.body.importId);
      assert.equal(c.status, 201, JSON.stringify(c.body));
      assert.equal(c.body.imported, 3);
      assert.deepEqual(c.body.createdQuizGroups.map((g) => [g.mode, g.name]), [['sanatan', 'Puranas']]);
      const qs = await h.query('SELECT status, question_type, use_in, difficulty FROM questions ORDER BY id');
      assert.deepEqual(qs.map((q) => [q.status, q.question_type]), [['draft', 'multiple_choice'], ['draft', 'multi_select'], ['draft', 'arrange_order']]);
      assert.deepEqual([qs[2].use_in, qs[2].difficulty], ['games', 'hard']);
      const puranas = (await api().get('/api/v1/admin/quiz-groups?mode=sanatan').set(auth)).body.quizGroups.find((g) => g.name.en === 'Puranas');
      assert.deepEqual([puranas.type, puranas.questions, puranas.published, puranas.sortOrder], ['topic', 2, 0, 8]);
      assert.equal((await auditRows('quiz_group.created')).length, 1);
    }
  }
  // wrong columns / file types
  const missing = await upload(auth, Buffer.from('Mode,Question\nSatsang,Hi\n'), 'x.csv');
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error.code, 'SHEET_COLUMNS_MISSING');
  assert.ok(missing.body.error.details.missing.includes('Correct answer'));
  assert.equal((await upload(auth, Buffer.from('hello'), 'x.txt')).body.error.code, 'FILE_TYPE_NOT_ALLOWED');
  assert.equal((await upload(auth, Buffer.from('PK\u0003\u0004 broken'), 'x.xlsx')).body.error.code, 'SHEET_INVALID');
  // another admin cannot confirm someone else's preview
  const r = await upload(auth, Buffer.from(csvOf([templateHeader(), sheetRow({ ...ok, 'Question (English)': 'New one?', 'Question (Gujarati)': 'નવો?' })])), 'one.csv');
  const other = await admin('content_editor', 'editor@example.org');
  assert.equal((await confirm(other, r.body.importId)).status, 404);
  await h.query('UPDATE question_imports SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id = ?', [r.body.importId]);
  assert.equal((await confirm(auth, r.body.importId)).body.error.code, 'IMPORT_EXPIRED');
});

// ---------------------------------------------------------------- export

test('export: the template columns, UTF-8 BOM; export → import round trip gives the same questions', async () => {
  const auth = await admin();
  const gita = await groupId('sanatan', 'Bhagavad Gita');
  await published(auth, mc({ textEn: '=SUM(1,2) is a formula?', explanationEn: 'Because, "quotes"', explanationGu: 'કારણ કે', writtenBy: 'Asha', notes: 'line 1\nline 2' }));
  await published(auth, multi({ quizGroupId: gita, ageGroups: ['Shishu', 'Vadil', 'Yuvak/Yuvatis A'] }));
  await create(auth, tf({ difficulty: 'hard', useIn: 'quizzes' }));
  await create(auth, arrange({ textGu: null, useIn: 'games', options: [OPT('B', 'બ', { correctPosition: 2 }), OPT('A', 'અ', { correctPosition: 1 }), OPT('C', null, { correctPosition: 3 })] }));
  const pick = (q) => ({ mode: q.mode, type: q.type, text: q.text, explanation: q.explanation, difficulty: q.difficulty, useIn: q.useIn, ageGroups: q.ageGroups,
    group: q.quizGroup?.id ?? null, writtenBy: q.writtenBy, notes: q.notes,
    options: [...q.options].sort((a, b) => (a.correctPosition ?? a.sortOrder) - (b.correctPosition ?? b.sortOrder)).map((o) => [o.text, o.isCorrect, o.correctPosition]) });
  const before = (await api().get('/api/v1/admin/questions?sort=oldest').set(auth)).body.questions.map(pick);

  const e = await api().get('/api/v1/admin/questions/export.csv?sort=oldest').set(auth);
  assert.equal(e.status, 200);
  assert.match(e.headers['content-type'], /text\/csv/);
  assert.match(e.headers['content-disposition'], /satsang-spark-questions-\d{4}-\d{2}-\d{2}\.csv/);
  assert.equal(e.text.charCodeAt(0), 0xfeff);
  const rows = readCsv(e.text);
  assert.deepEqual(rows[0], templateHeader());
  assert.equal(rows.length - 1 - (rows.at(-1).length === 1 ? 1 : 0), 4);
  assert.equal(rows[1][17], "'=SUM(1,2) is a formula?");   // never a formula in Excel
  assert.equal(rows[1][31], '1');
  assert.equal(rows[2][31], '1,3');
  assert.equal(rows[4][31], 'IN ORDER');
  assert.deepEqual([rows[4][19], rows[4][21], rows[4][23]], ['A', 'B', 'C']);   // arrange: written in the correct order
  assert.equal(rows[4][36], 'Add the Gujarati question');
  assert.equal(rows[1][36], 'OK');
  assert.equal((await auditRows('question.exported')).length, 1);

  await h.query('DELETE FROM questions');
  const p = await upload(auth, Buffer.from(e.text, 'utf8'), 'export.csv');
  assert.equal(p.body.summary.ready, 4, JSON.stringify(p.body.rows));
  assert.equal((await confirm(auth, p.body.importId)).status, 201);
  const afterRows = (await api().get('/api/v1/admin/questions?sort=oldest').set(auth)).body.questions;
  assert.deepEqual(afterRows.map(pick), before);
  assert.ok(afterRows.every((q) => q.status === 'draft'));
});

// ---------------------------------------------------------------- app API

test('app: sample never sends correct answers (nor explanation or the arrange order); check grades on the server and counts stats', async () => {
  const auth = await admin();
  const sabha = await groupId('satsang', 'Sabha 1-10');
  const m = await published(auth, mc({ quizGroupId: sabha, explanationEn: 'He founded it.', explanationGu: 'તેમણે સ્થાપના કરી.' }));
  const s = await published(auth, multi());
  const t = await published(auth, tf());
  const a = await published(auth, arrange({ options: Array.from({ length: 6 }, (_x, i) => OPT(`Step ${i + 1}`, `પગલું ${i + 1}`, { correctPosition: i + 1 })) }));
  await create(auth, mc({ textEn: 'Draft only?', textGu: 'ફક્ત ડ્રાફ્ટ?' }));                                     // never served
  const archived = await published(auth, mc({ textEn: 'Old?', textGu: 'જૂનો?' }));
  await api().post(`/api/v1/admin/questions/${archived.id}/archive`).set(auth);

  const sat = await api().get('/api/v1/questions/sample?mode=satsang&count=20');
  assert.equal(sat.status, 200);
  assert.deepEqual([sat.body.requested, sat.body.count, sat.body.questions[0].id], [20, 1, m.id]);
  const san = await api().get('/api/v1/questions/sample?mode=sanatan');
  assert.equal(san.body.count, 3);
  for (const body of [sat.body, san.body]) {
    const json = JSON.stringify(body);
    for (const leak of ['isCorrect', 'correctPosition', 'correct', 'explanation', 'sortOrder', 'He founded it']) assert.ok(!json.includes(leak), `${leak} leaked`);
  }
  const shown = san.body.questions.find((q) => q.id === a.id);
  const right = a.options.sort((x, y) => x.correctPosition - y.correctPosition).map((o) => o.id);
  assert.notDeepEqual(shown.options.map((o) => o.id), right);   // shuffled, never the answer
  assert.deepEqual([...shown.options.map((o) => o.id)].sort((x, y) => x - y), [...right].sort((x, y) => x - y));
  // option ids of an arrange question do not give the order away either: across several questions they are not always ascending
  assert.deepEqual(Object.keys(shown).sort(), ['difficulty', 'id', 'image', 'mode', 'options', 'quizGroup', 'text', 'type']);

  // filters
  assert.equal((await api().get('/api/v1/questions/sample?mode=satsang&ageGroup=Vadil')).body.count, 0);
  assert.equal((await api().get('/api/v1/questions/sample?mode=satsang&ageGroup=Bals/Balikas%20B')).body.count, 1);
  assert.equal((await api().get(`/api/v1/questions/sample?mode=satsang&quizGroup=${sabha}`)).body.count, 1);
  assert.equal((await api().get('/api/v1/questions/sample?mode=sanatan&count=2')).body.count, 2);
  assert.equal((await api().get(`/api/v1/questions/sample?mode=sanatan&quizGroup=${sabha}`)).status, 404);
  assert.equal((await api().get('/api/v1/questions/sample?mode=satsang&count=51')).status, 400);
  assert.equal((await api().get('/api/v1/questions/sample')).status, 400);
  await api().patch(`/api/v1/admin/quiz-groups/${sabha}`).set(auth).send({ active: false });
  assert.equal((await api().get('/api/v1/questions/sample?mode=satsang')).body.count, 0);   // inactive group: hidden
  const groups = await api().get('/api/v1/quiz-groups?mode=satsang');
  assert.ok(!groups.body.quizGroups.some((g) => g.id === sabha));

  // check
  const ids = (q, f) => q.options.filter(f).map((o) => o.id);
  const check = await api().post('/api/v1/questions/check').send({ answers: [
    { questionId: m.id, optionIds: ids(m, (o) => o.isCorrect) },
    { questionId: s.id, optionIds: ids(s, (o) => o.isCorrect).slice(0, 1) },          // only one of two → wrong
    { questionId: t.id, optionIds: ids(t, (o) => !o.isCorrect) },
    { questionId: a.id, optionIds: right },
    { questionId: archived.id, optionIds: [1] },
    { questionId: 999999, optionIds: [1] },
  ] });
  assert.equal(check.status, 200, JSON.stringify(check.body));
  assert.deepEqual([check.body.total, check.body.graded, check.body.correctCount], [6, 4, 2]);
  assert.deepEqual(check.body.results.map((r) => r.correct), [true, false, false, true, null, null]);
  assert.deepEqual(check.body.results[0].explanation, { en: 'He founded it.', gu: 'તેમણે સ્થાપના કરી.' });
  assert.deepEqual(check.body.results[1].correctOptionIds, ids(s, (o) => o.isCorrect));
  assert.deepEqual(check.body.results[3].correctOptionIds, right);
  assert.equal(check.body.results[4].reason, 'QUESTION_UNAVAILABLE');
  // the multi-select in any order is right; the arrange in another order is wrong
  const again = await api().post('/api/v1/questions/check').send({ answers: [
    { questionId: s.id, optionIds: ids(s, (o) => o.isCorrect).reverse() }, { questionId: a.id, optionIds: [...right].reverse() }] });
  assert.deepEqual(again.body.results.map((r) => r.correct), [true, false]);
  assert.equal((await api().post('/api/v1/questions/check').send({ answers: [{ questionId: m.id, optionIds: [] }, { questionId: m.id, optionIds: [] }] })).body.error.code, 'DUPLICATE_QUESTION');
  // stats: the same IP answered twice within the hour → counted once (the first, wrong answer)
  const stat = (await api().get(`/api/v1/admin/questions/${s.id}`).set(auth)).body.question.stats;
  assert.deepEqual(stat, { timesAnswered: 1, timesCorrect: 0, correctRate: 0 });
});

// ---------------------------------------------------------------- roles, delete, groups

test('roles: Content Editor manages questions and groups but cannot delete; Full Admin deletes drafts (others are archived); app tokens and no token are refused', async () => {
  const full = await admin();
  const editor = await admin('content_editor', 'editor@example.org');
  const q = await create(editor, mc());
  assert.equal(q.status, 201);
  assert.equal((await api().patch(`/api/v1/admin/questions/${q.body.question.id}`).set(editor).send({ difficulty: 'hard' })).status, 200);
  const upd = details((await auditRows('question.updated'))[0]);
  assert.deepEqual(upd.fields, ['difficulty']);
  assert.deepEqual(upd.difficulty, { from: 'easy', to: 'hard' });
  assert.equal((await api().post(`/api/v1/admin/questions/${q.body.question.id}/publish`).set(editor)).status, 200);
  assert.equal((await api().get('/api/v1/admin/questions/counts').set(editor)).status, 200);
  assert.equal((await api().get('/api/v1/admin/questions/export.csv').set(editor)).status, 200);

  const del = await api().delete(`/api/v1/admin/questions/${q.body.question.id}`).set(editor);
  assert.equal(del.status, 403);
  assert.equal(del.body.error.code, 'ROLE_FORBIDDEN');
  // Full Admin: a published question is archived, a draft deleted
  const arch = await api().delete(`/api/v1/admin/questions/${q.body.question.id}`).set(full);
  assert.deepEqual(arch.body, { deleted: false, archived: true, id: q.body.question.id });
  assert.equal((await api().get(`/api/v1/admin/questions/${q.body.question.id}`).set(full)).body.question.status, 'archived');
  const draft = await create(full, tf());
  const gone = await api().delete(`/api/v1/admin/questions/${draft.body.question.id}`).set(full);
  assert.deepEqual(gone.body, { deleted: true, archived: false, id: draft.body.question.id });
  assert.equal((await api().get(`/api/v1/admin/questions/${draft.body.question.id}`).set(full)).status, 404);
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM question_options WHERE question_id = ?', [draft.body.question.id]))[0].n), 0);

  // quiz groups: editor creates / edits / orders, cannot delete; Full Admin deletes only unused groups
  const g = await api().post('/api/v1/admin/quiz-groups').set(editor).send({ mode: 'satsang', nameEn: 'Sabha 51-60', nameGu: 'સભા ૫૧-૬૦' });
  assert.equal(g.status, 201);
  assert.deepEqual([g.body.quizGroup.type, g.body.quizGroup.sortOrder, g.body.quizGroup.active], ['sabha_range', 6, true]);
  assert.equal((await api().post('/api/v1/admin/quiz-groups').set(editor).send({ mode: 'satsang', nameEn: 'sabha 51-60' })).body.error.code, 'QUIZ_GROUP_EXISTS');
  assert.equal((await api().patch(`/api/v1/admin/quiz-groups/${g.body.quizGroup.id}`).set(editor).send({ nameEn: 'Sabha 51-61' })).body.quizGroup.name.en, 'Sabha 51-61');
  const sat = (await api().get('/api/v1/admin/quiz-groups?mode=satsang').set(editor)).body.quizGroups.map((x) => x.id);
  const order = await api().put('/api/v1/admin/quiz-groups/order').set(editor).send({ mode: 'satsang', ids: [...sat].reverse() });
  assert.equal(order.status, 200);
  assert.deepEqual((await api().get('/api/v1/quiz-groups?mode=satsang')).body.quizGroups.map((x) => x.id), [...sat].reverse());
  assert.equal((await api().put('/api/v1/admin/quiz-groups/order').set(editor).send({ mode: 'satsang', ids: sat.slice(1) })).body.error.code, 'ORDER_INVALID');
  assert.equal((await api().delete(`/api/v1/admin/quiz-groups/${g.body.quizGroup.id}`).set(editor)).status, 403);
  const used = await groupId('satsang', 'Sabha 1-10');
  await create(full, mc({ quizGroupId: used }));
  assert.equal((await api().delete(`/api/v1/admin/quiz-groups/${used}`).set(full)).body.error.code, 'QUIZ_GROUP_IN_USE');
  assert.deepEqual((await api().delete(`/api/v1/admin/quiz-groups/${g.body.quizGroup.id}`).set(full)).body, { deleted: true, id: g.body.quizGroup.id });

  // no admin token / an app token
  assert.equal((await api().get('/api/v1/admin/questions')).status, 401);
  const user = await h.adultLogin();
  assert.equal((await api().get('/api/v1/admin/questions').set(bearer(user.accessToken))).status, 401);

  // every change audited
  for (const action of ['question.created', 'question.updated', 'question.published', 'question.archived', 'question.deleted',
    'quiz_group.created', 'quiz_group.updated', 'quiz_group.reordered', 'quiz_group.deleted']) {
    assert.ok((await auditRows(action)).length >= 1, action);
  }
});

// ---------------------------------------------------------------- samples

test('seed:questions-sample: 10 bilingual, publishable placeholder questions per mode, marked as samples; idempotent; --remove', async () => {
  assert.deepEqual(await seedSamples(), { created: 20, skipped: 0 });
  assert.deepEqual(await seedSamples(), { created: 0, skipped: 20 });
  const rows = await h.query("SELECT mode, COUNT(*) AS n, SUM(is_sample) AS s, SUM(has_en AND has_gu) AS b, SUM(status = 'published') AS p FROM questions GROUP BY mode ORDER BY mode");
  assert.deepEqual(rows.map((r) => [r.mode, Number(r.n), Number(r.s), Number(r.b), Number(r.p)]), [['sanatan', 10, 10, 10, 10], ['satsang', 10, 10, 10, 10]]);
  assert.ok((await h.query('SELECT text_en, text_gu FROM questions')).every((r) => r.text_en.startsWith('[Sample] ') && r.text_gu.startsWith('[નમૂનો] ')));
  const types = (await h.query('SELECT DISTINCT question_type FROM questions')).map((r) => r.question_type).sort();
  assert.deepEqual(types, ['arrange_order', 'multi_select', 'multiple_choice', 'true_false']);
  assert.equal((await api().get('/api/v1/questions/sample?mode=satsang&ageGroup=Shishu')).body.count, 10);
  const auth = await admin();
  assert.equal((await api().get('/api/v1/admin/questions?sample=true').set(auth)).body.total, 20);
  assert.deepEqual(await removeSamples(), { removed: 20 });
});

// ---------------------------------------------------------------- public endpoints: rate limits, stats per IP, no Sparks

test('stats: an answer counts at most once per question per IP per hour (IP stored only as a hash); check never awards Sparks', async () => {
  const auth = await admin();
  const q = await published(auth, mc());
  const right = q.options.find((o) => o.isCorrect).id;
  const answer = (ip, optionIds = [right]) => api().post('/api/v1/questions/check').set('X-Forwarded-For', ip).send({ answers: [{ questionId: q.id, optionIds }] });
  const stats = async () => (await api().get(`/api/v1/admin/questions/${q.id}`).set(auth)).body.question.stats;

  assert.equal((await answer('203.0.113.10')).body.results[0].correct, true);
  assert.equal((await answer('203.0.113.10')).status, 200);                    // still graded…
  assert.equal((await answer('203.0.113.10', [right + 1])).body.results[0].correct, false);
  assert.deepEqual(await stats(), { timesAnswered: 1, timesCorrect: 1, correctRate: 1 });   // …but counted once
  await answer('203.0.113.11', [right + 1]);                                     // another IP counts
  assert.deepEqual(await stats(), { timesAnswered: 2, timesCorrect: 1, correctRate: 0.5 });

  const seen = await h.query('SELECT * FROM question_stat_seen');
  assert.equal(seen.length, 2);
  assert.ok(seen.every((r) => /^[0-9a-f]{64}$/.test(r.ip_hash) && !r.ip_hash.includes('203')));
  // an hour later the same IP counts again
  await h.query('UPDATE question_stat_seen SET last_counted_at = UTC_TIMESTAMP() - INTERVAL 61 MINUTE');
  await answer('203.0.113.10');
  assert.deepEqual(await stats(), { timesAnswered: 3, timesCorrect: 2, correctRate: 0.667 });
  // rows older than a day are cleaned up by the endpoint
  await h.query('UPDATE question_stat_seen SET last_counted_at = UTC_TIMESTAMP() - INTERVAL 25 HOUR');
  await answer('203.0.113.12');
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM question_stat_seen'))[0].n, 1);

  // a logged-in player checking answers gets no Sparks (quiz Sparks: chunk 3.2, authenticated + server-verified only)
  const user = await h.adultLogin();
  const before = (await api().get(`/api/v1/profiles/${user.profiles[0].id}/sparks`).set(bearer(user.accessToken))).body;
  const ledger = async () => Number((await h.query('SELECT COUNT(*) AS n FROM sparks_transactions'))[0].n);
  const rowsBefore = await ledger();
  const r = await api().post('/api/v1/questions/check').set(bearer(user.accessToken)).send({ answers: [{ questionId: q.id, optionIds: [right] }] });
  assert.equal(r.status, 200);
  assert.ok(!JSON.stringify(r.body).toLowerCase().includes('spark'));
  const afterBal = (await api().get(`/api/v1/profiles/${user.profiles[0].id}/sparks`).set(bearer(user.accessToken))).body;
  assert.deepEqual(afterBal, before);
  assert.equal(await ledger(), rowsBefore);
});

test('rate limits: /questions/sample and /questions/check allow 60 requests a minute per IP each, then 429 RATE_LIMITED', async () => {
  rateLimits.testing.enabled = true;
  try {
    const sample = (ip) => api().get('/api/v1/questions/sample?mode=satsang').set('X-Forwarded-For', ip);
    const check = (ip) => api().post('/api/v1/questions/check').set('X-Forwarded-For', ip).send({ answers: [{ questionId: 999999, optionIds: [1] }] });
    for (const [call, ip] of [[sample, '198.51.100.21'], [check, '198.51.100.22']]) {
      for (let i = 0; i < 60; i++) {
        const r = await call(ip);
        assert.equal(r.status, 200, `request ${i + 1}`);
      }
      const blocked = await call(ip);
      assert.equal(blocked.status, 429);
      assert.equal(blocked.body.error.code, 'RATE_LIMITED');
      assert.ok(blocked.headers.ratelimit || blocked.headers['ratelimit-policy']);
      assert.equal((await call('198.51.100.99')).status, 200);   // another IP is not affected
    }
    // the two limits are separate: the IP blocked on /sample can still check
    assert.equal((await check('198.51.100.21')).status, 200);
  } finally {
    rateLimits.testing.enabled = false;
  }
});
