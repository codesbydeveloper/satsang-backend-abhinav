// Milestone 3, Learn tab part 1: the Sanatan PDF library (admin uploads, app list).
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const h = require('./helpers');
const { api, bearer } = h;
const config = require('../src/config');
const { makePdf } = require('./pdfFixtures');

beforeEach(h.resetDb);
after(() => h.pool.end());

const ADMIN = '/api/v1/admin/learn/sanatan-pdfs';
const APP = '/api/v1/learn/sanatan-pdfs';
const MB = 1024 * 1024;

const auditRows = (action) => h.query('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action]);
async function admin(role = 'full_admin', email = 'boss@example.org') {
  return bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
}
const png = (color = '#f80') => sharp({ create: { width: 30, height: 40, channels: 3, background: color } }).png().toBuffer();
const attachPdf = (r, file, filename = 'gita.pdf', contentType = 'application/pdf') => r.attach('file', file, { filename, contentType });
function create(auth, { file = makePdf(), name, type, cover, coverName = 'cover.png', coverType = 'image/png', fields = { titleEn: 'Bhagavad Gita' } } = {}) {
  const r = api().post(ADMIN).set(auth);
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  if (file) attachPdf(r, file, name, type);
  if (cover) r.attach('cover', cover, { filename: coverName, contentType: coverType });
  return r;
}
async function created(auth, titleEn, extra = {}) {
  const r = await create(auth, { file: makePdf({ text: titleEn }), ...extra, fields: { titleEn, ...(extra.fields || {}) } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.pdf;
}
const appList = async () => {
  const r = await api().get(APP);
  assert.equal(r.status, 200);
  return r.body.pdfs;
};
const code = (r, status, c) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.equal(r.body.error.code, c); };
const localPath = (url) => path.join(config.mediaDir, new URL(url).pathname.replace(/^\/media\//, ''));
const storedFiles = (folder) => { try { return fs.readdirSync(path.join(config.mediaDir, 'learn', folder)); } catch { return []; } };

test('nothing seeded; the app list needs no login', async () => {
  assert.deepEqual(await appList(), []);
  const r = await api().get(ADMIN).set(await admin());
  assert.deepEqual(r.body.pdfs, []);
  assert.equal(r.body.limits.maxBytes, 25 * MB);
});

test('create with every field: views, stored files, served PDF, audit', async () => {
  const auth = await admin();
  const file = makePdf({ pages: 3 });
  const cover = await png();
  const r = await create(auth, { file, cover, fields: {
    titleEn: '  Bhagavad Gita ', titleGu: 'ભગવદ્ ગીતા', descriptionEn: 'The song of God', descriptionGu: 'ભગવાનનું ગીત', published: 'true' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const p = r.body.pdf;
  assert.deepEqual(p.title, { en: 'Bhagavad Gita', gu: 'ભગવદ્ ગીતા' });
  assert.deepEqual(p.description, { en: 'The song of God', gu: 'ભગવાનનું ગીત' });
  assert.equal(p.size, file.length);
  assert.equal(p.pageCount, 3);
  assert.equal(p.published, true);
  assert.equal(p.sortOrder, 1);
  assert.match(p.url, /\/media\/learn\/pdfs\/[0-9a-f]{64}\.pdf$/);
  assert.match(p.cover.url, /\/media\/learn\/covers\/[0-9a-f]{64}\.png$/);
  assert.deepEqual([p.cover.width, p.cover.height], [30, 40]);
  assert.deepEqual(fs.readFileSync(localPath(p.url)), file);

  const got = await api().get(new URL(p.url).pathname).buffer(true);
  assert.equal(got.status, 200);
  assert.match(got.headers['content-type'], /application\/pdf/);
  assert.match(got.headers['cache-control'], /immutable/);

  const [a] = await appList();
  const en = { url: p.url, version: p.version, mimeType: 'application/pdf', size: file.length, pageCount: 3 };
  assert.deepEqual(a, { id: p.id, title: p.title, description: p.description, cover: p.cover, ...en,
    files: { en, gu: { url: null, version: null, mimeType: null, size: null, pageCount: null } } });
  assert.equal((await auditRows('learn_pdf.uploaded')).length, 1);
  assert.deepEqual((await api().get(`${ADMIN}/${p.id}`).set(auth)).body.pdf, p);
});

test('only the English title is required: gu null (the app falls back to English), no cover, not published', async () => {
  const auth = await admin();
  const p = await created(auth, 'Ramayana', { fields: { titleGu: ' ', descriptionEn: '' } });
  assert.deepEqual(p.title, { en: 'Ramayana', gu: null });
  assert.deepEqual(p.description, { en: null, gu: null });
  assert.equal(p.cover, null);
  assert.equal(p.published, false);
  assert.deepEqual(await appList(), []);
});

test('roles: Content Editor can do everything; no login or a player token cannot', async () => {
  const ed = await admin('content_editor', 'editor@example.org');
  const p = await created(ed, 'Gita');
  const id = `${ADMIN}/${p.id}`;
  assert.equal((await api().get(ADMIN).set(ed)).status, 200);
  assert.equal((await api().patch(id).set(ed).send({ titleEn: 'Gita 2' })).status, 200);
  assert.equal((await attachPdf(api().put(`${id}/file`).set(ed), makePdf({ text: 'new' }))).status, 200);
  assert.equal((await api().put(`${id}/cover`).set(ed).attach('file', await png(), { filename: 'c.png', contentType: 'image/png' })).status, 200);
  assert.equal((await api().delete(`${id}/cover`).set(ed)).status, 200);
  assert.equal((await api().post(`${id}/publish`).set(ed)).status, 200);
  assert.equal((await api().post(`${id}/unpublish`).set(ed)).status, 200);
  assert.equal((await api().put(`${ADMIN}/order`).set(ed).send({ ids: [p.id] })).status, 200);

  const player = bearer((await h.adultLogin()).accessToken);
  for (const auth of [{}, player]) {
    for (const [m, url] of [['get', ADMIN], ['post', ADMIN], ['put', `${ADMIN}/order`], ['get', id], ['patch', id], ['put', `${id}/file`], ['put', `${id}/cover`],
      ['delete', `${id}/cover`], ['post', `${id}/publish`], ['post', `${id}/unpublish`], ['delete', id]]) {
      assert.equal((await api()[m](url).set(auth)).status, 401, `${m} ${url}`);
    }
  }
  assert.equal((await api().get(APP).set(player)).status, 200);
  assert.equal((await api().delete(id).set(ed)).status, 200);
});

test('validation: texts', async () => {
  const auth = await admin();
  for (const fields of [{}, { titleEn: '   ' }, { titleEn: 'x'.repeat(151) }, { titleEn: 'x', titleGu: 'x'.repeat(151) }, { titleEn: 'x', descriptionEn: 'x'.repeat(501) },
    { titleEn: 'x', descriptionGu: 'ગ'.repeat(501) }, { titleEn: 'x', published: 'yes' }]) {
    code(await create(auth, { fields }), 400, 'VALIDATION_ERROR');
  }
  assert.equal((await create(auth, { fields: { titleEn: 'x', descriptionGu: 'ગ'.repeat(500) } })).status, 201);
  assert.equal(storedFiles('pdfs').length, 1);
});

test('validation: only real PDF files, at most 25 MB; nothing is stored on failure', async () => {
  const auth = await admin();
  code(await create(auth, { file: null }), 400, 'FILE_REQUIRED');
  code(await create(auth, { name: 'gita.exe' }), 400, 'FILE_TYPE_NOT_ALLOWED');
  code(await create(auth, { type: 'text/html' }), 400, 'FILE_TYPE_NOT_ALLOWED');
  code(await create(auth, { file: await png(), name: 'gita.png', type: 'image/png' }), 400, 'FILE_TYPE_NOT_ALLOWED');
  code(await create(auth, { file: await png() }), 400, 'PDF_INVALID');                              // a picture renamed .pdf
  code(await create(auth, { file: Buffer.from('<html>hi</html>') }), 400, 'PDF_INVALID');
  code(await create(auth, { file: Buffer.from('%PDF-1.4\nnot really a PDF') }), 400, 'PDF_INVALID'); // only the first bytes are right
  code(await create(auth, { file: makePdf({ password: true }) }), 400, 'PDF_PASSWORD_PROTECTED');
  code(await create(auth, { file: Buffer.concat([makePdf(), Buffer.alloc(25 * MB)]) }), 413, 'FILE_TOO_LARGE');
  code(await attachPdf(create(auth), makePdf({ text: 'second' })), 400, 'UPLOAD_INVALID');          // two files
  assert.deepEqual(storedFiles('pdfs'), []);
  assert.equal((await h.query('SELECT COUNT(*) AS n FROM sanatan_pdfs'))[0].n, 0);
});

test('a PDF just under 25 MB is accepted', async () => {
  const p = await created(await admin(), 'Big', { file: makePdf({ padTo: 25 * MB - 1000 }) });
  assert.ok(p.size > 24.9 * MB && p.size <= 25 * MB);
});

test('a bad cover rejects the whole create', async () => {
  const auth = await admin();
  code(await create(auth, { cover: Buffer.from('nope') }), 400, 'IMAGE_INVALID');
  code(await create(auth, { cover: await png(), coverName: 'c.gif', coverType: 'image/gif' }), 400, 'FILE_TYPE_NOT_ALLOWED');
  code(await create(auth, { cover: Buffer.alloc(5 * MB + 1) }), 413, 'FILE_TOO_LARGE');
  assert.deepEqual(storedFiles('pdfs'), []);
  assert.deepEqual(storedFiles('covers'), []);
});

test('path tricks: the uploaded file name never becomes a path', async () => {
  const p = await created(await admin(), 'Tricky', { name: '../../../evil/..%2f..%2fx.pdf' });
  assert.match(p.url, /\/media\/learn\/pdfs\/[0-9a-f]{64}\.pdf$/);
  assert.deepEqual(storedFiles('pdfs'), [`${p.sha256}.pdf`]);
  assert.deepEqual(fs.readdirSync(config.mediaDir), ['learn']);
});

test('the same file twice → 409 and the first one keeps its file', async () => {
  const auth = await admin();
  const p = await created(auth, 'One', { file: makePdf() });
  code(await create(auth, { file: makePdf() }), 409, 'PDF_DUPLICATE');
  const two = await created(auth, 'Two');
  code(await attachPdf(api().put(`${ADMIN}/${two.id}/file`).set(auth), makePdf()), 409, 'PDF_DUPLICATE');
  assert.ok(fs.existsSync(localPath(p.url)));
  assert.ok(fs.existsSync(localPath(two.url)));
});

test('edit texts: from → to audit, clearing, errors', async () => {
  const auth = await admin();
  const p = await created(auth, 'Gita', { fields: { titleGu: 'ગીતા', descriptionEn: 'Old' } });
  const r = await api().patch(`${ADMIN}/${p.id}`).set(auth).send({ titleEn: 'Bhagavad Gita', titleGu: null, descriptionEn: '', descriptionGu: 'નવું' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.pdf.title, { en: 'Bhagavad Gita', gu: null });
  assert.deepEqual(r.body.pdf.description, { en: null, gu: 'નવું' });
  assert.equal(r.body.pdf.url, p.url);
  const [row] = await auditRows('learn_pdf.updated');
  const d = typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
  assert.deepEqual(d.titleEn, { from: 'Gita', to: 'Bhagavad Gita' });
  code(await api().patch(`${ADMIN}/${p.id}`).set(auth).send({}), 400, 'VALIDATION_ERROR');
  code(await api().patch(`${ADMIN}/${p.id}`).set(auth).send({ titleEn: '' }), 400, 'VALIDATION_ERROR');
  code(await api().patch(`${ADMIN}/${p.id}`).set(auth).send({ titleEn: null }), 400, 'VALIDATION_ERROR');
});

test('replace the PDF: new URL, old file removed, the rest stays; a failed upload keeps the old file', async () => {
  const auth = await admin();
  const p = await created(auth, 'Gita', { cover: await png(), fields: { published: 'true' } });
  const put = (file, ...a) => attachPdf(api().put(`${ADMIN}/${p.id}/file`).set(auth), file, ...a);
  code(await put(Buffer.from('nope')), 400, 'PDF_INVALID');
  code(await put(Buffer.concat([makePdf(), Buffer.alloc(25 * MB)])), 413, 'FILE_TOO_LARGE');
  code(await api().put(`${ADMIN}/${p.id}/file`).set(auth), 400, 'FILE_REQUIRED');
  assert.ok(fs.existsSync(localPath(p.url)));

  const r = await put(makePdf({ pages: 2, text: 'v2' }));
  assert.equal(r.status, 200);
  const n = r.body.pdf;
  assert.notEqual(n.url, p.url);
  assert.equal(n.pageCount, 2);
  assert.deepEqual([n.title, n.cover, n.published, n.sortOrder], [p.title, p.cover, true, p.sortOrder]);
  assert.deepEqual(storedFiles('pdfs'), [`${n.sha256}.pdf`]);
  assert.equal((await appList())[0].url, n.url);
  assert.equal((await auditRows('learn_pdf.replaced')).length, 1);

  assert.equal((await put(makePdf({ pages: 2, text: 'v2' }))).status, 200);   // the same file again: still there
  assert.ok(fs.existsSync(localPath(n.url)));
});

test('cover: upload, replace, remove; a cover shared by two PDFs stays until both are gone', async () => {
  const auth = await admin();
  const a = await created(auth, 'A');
  const b = await created(auth, 'B', { cover: await png('#00f') });
  const put = (buf, name = 'c.png', type = 'image/png') => api().put(`${ADMIN}/${a.id}/cover`).set(auth).attach('file', buf, { filename: name, contentType: type });
  code(await put(makePdf(), 'c.pdf', 'application/pdf'), 400, 'FILE_TYPE_NOT_ALLOWED');
  code(await api().put(`${ADMIN}/${a.id}/cover`).set(auth), 400, 'FILE_REQUIRED');
  code(await api().delete(`${ADMIN}/${a.id}/cover`).set(auth), 404, 'COVER_NOT_FOUND');

  const c1 = (await put(await png('#f00'))).body.pdf.cover;
  const c2 = (await put(await png('#00f'))).body.pdf.cover;   // the same picture as B's
  assert.ok(!fs.existsSync(localPath(c1.url)));
  assert.equal(c2.url, b.cover.url);
  assert.equal((await api().delete(`${ADMIN}/${a.id}/cover`).set(auth)).body.pdf.cover, null);
  assert.ok(fs.existsSync(localPath(b.cover.url)));
  await api().delete(`${ADMIN}/${b.id}`).set(auth);
  assert.deepEqual(storedFiles('covers'), []);
  for (const x of ['uploaded', 'replaced', 'removed']) assert.equal((await auditRows(`learn_pdf.cover_${x}`)).length, 1, x);
});

test('publish / unpublish: the app sees only published PDFs; repeating changes nothing', async () => {
  const auth = await admin();
  const p = await created(auth, 'Gita');
  for (let i = 0; i < 2; i++) assert.equal((await api().post(`${ADMIN}/${p.id}/publish`).set(auth)).body.pdf.published, true);
  assert.deepEqual((await appList()).map((x) => x.id), [p.id]);
  for (let i = 0; i < 2; i++) assert.equal((await api().post(`${ADMIN}/${p.id}/unpublish`).set(auth)).body.pdf.published, false);
  assert.deepEqual(await appList(), []);
  assert.equal((await auditRows('learn_pdf.published')).length, 1);
  assert.equal((await auditRows('learn_pdf.unpublished')).length, 1);
});

test('order: new PDFs go last; reorder needs every id once; the app follows it', async () => {
  const auth = await admin();
  const ids = [];
  for (const t of ['A', 'B', 'C']) ids.push((await created(auth, t, { fields: { published: t === 'B' ? 'false' : 'true' } })).id);
  const [a, b, c] = ids;
  assert.deepEqual((await appList()).map((x) => x.id), [a, c]);
  const put = (list) => api().put(`${ADMIN}/order`).set(auth).send({ ids: list });
  for (const bad of [[a, b], [a, b, b], [a, b, c, c + 1], [a, b, c + 1]]) code(await put(bad), 400, 'ORDER_INVALID');
  code(await put([]), 400, 'VALIDATION_ERROR');
  assert.equal((await put([c, b, a])).status, 200);
  assert.deepEqual((await appList()).map((x) => x.id), [c, a]);
  assert.deepEqual((await api().get(ADMIN).set(auth)).body.pdfs.map((x) => [x.id, x.sortOrder]), [[c, 1], [b, 2], [a, 3]]);
  assert.equal((await put([c, b, a])).status, 200);
  assert.equal((await auditRows('learn_pdf.reordered')).length, 1);
  assert.equal((await created(auth, 'D')).sortOrder, 4);
});

test('delete removes the row, the PDF and the cover; its URL is then 404', async () => {
  const auth = await admin();
  const keep = await created(auth, 'Keep');
  const p = await created(auth, 'Gone', { cover: await png(), fields: { published: 'true' } });
  const r = await api().delete(`${ADMIN}/${p.id}`).set(auth);
  assert.deepEqual(r.body, { deleted: true, id: p.id });
  assert.ok(!fs.existsSync(localPath(p.url)));
  assert.ok(!fs.existsSync(localPath(p.cover.url)));
  assert.ok(fs.existsSync(localPath(keep.url)));
  assert.equal((await api().get(new URL(p.url).pathname)).status, 404);
  assert.deepEqual(await appList(), []);
  assert.equal((await auditRows('learn_pdf.deleted')).length, 1);
});

// ---------------------------------------------------------------- optional Gujarati PDF file

const putGu = (auth, id, file, name = 'gita-gu.pdf', type = 'application/pdf') => attachPdf(api().put(`${ADMIN}/${id}/gujarati-file`).set(auth), file, name, type);
const NO_GU = { url: null, version: null, mimeType: null, size: null, pageCount: null };

test('Gujarati file: upload, replace, remove; own size and page count; the app gets both files; English stays; audited', async () => {
  const auth = await admin('content_editor', 'ed@example.org');
  const p = await created(auth, 'Gita', { fields: { published: 'true' } });
  assert.deepEqual(p.files.gu, NO_GU);
  assert.equal(p.sha256Gu, null);

  const gu1 = makePdf({ pages: 5, text: 'ગીતા 1' });
  const up = await putGu(auth, p.id, gu1);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const g = up.body.pdf.files.gu;
  assert.match(g.url, /\/media\/learn\/pdfs\/[0-9a-f]{64}\.pdf$/);
  assert.deepEqual([g.size, g.pageCount, g.mimeType], [gu1.length, 5, 'application/pdf']);
  assert.deepEqual(fs.readFileSync(localPath(g.url)), gu1);
  assert.deepEqual(up.body.pdf.files.en, { url: p.url, version: p.version, mimeType: 'application/pdf', size: p.size, pageCount: p.pageCount }, 'English unchanged');
  assert.equal(up.body.pdf.url, p.url);
  const served = await api().get(new URL(g.url).pathname).buffer(true);
  assert.equal(served.status, 200);
  assert.match(served.headers['cache-control'], /immutable/);

  const [app1] = await appList();
  assert.deepEqual(app1.files.gu, g);
  assert.equal(app1.files.en.url, p.url);

  const gu2 = makePdf({ pages: 2, text: 'ગીતા 2' });
  const rp = await putGu(auth, p.id, gu2);
  assert.equal(rp.status, 200);
  assert.deepEqual([rp.body.pdf.files.gu.size, rp.body.pdf.files.gu.pageCount], [gu2.length, 2]);
  assert.notEqual(rp.body.pdf.files.gu.url, g.url);
  assert.ok(!fs.existsSync(localPath(g.url)), 'the old Gujarati file is removed');
  assert.ok(fs.existsSync(localPath(p.url)), 'the English file stays');
  assert.equal((await putGu(auth, p.id, gu2)).status, 200, 'the same Gujarati file again is fine');
  assert.ok(fs.existsSync(localPath(rp.body.pdf.files.gu.url)));

  const del = await api().delete(`${ADMIN}/${p.id}/gujarati-file`).set(auth);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body.pdf.files.gu, NO_GU);
  assert.equal(del.body.pdf.url, p.url);
  assert.ok(!fs.existsSync(localPath(rp.body.pdf.files.gu.url)));
  assert.deepEqual((await appList())[0].files.gu, NO_GU);
  code(await api().delete(`${ADMIN}/${p.id}/gujarati-file`).set(auth), 404, 'GUJARATI_FILE_NOT_FOUND');

  const up1 = await auditRows('learn_pdf.gujarati_uploaded');
  assert.equal(up1.length, 1);
  const d = typeof up1[0].details === 'string' ? JSON.parse(up1[0].details) : up1[0].details;
  assert.deepEqual([d.fileName, d.size, d.pageCount], ['gita-gu.pdf', gu1.length, 5]);
  assert.equal((await auditRows('learn_pdf.gujarati_replaced')).length, 2);
  assert.equal((await auditRows('learn_pdf.gujarati_removed')).length, 1);
  // the English file is still required: it cannot be removed (there is no such endpoint)
  assert.equal((await api().delete(`${ADMIN}/${p.id}/file`).set(auth)).status, 404);
});

test('Gujarati file: same validation as the English file; nothing stored or changed on failure', async () => {
  const auth = await admin();
  const p = await created(auth, 'Gita');
  const before = storedFiles('pdfs').length;
  code(await api().put(`${ADMIN}/${p.id}/gujarati-file`).set(auth), 400, 'FILE_REQUIRED');
  code(await putGu(auth, p.id, makePdf(), 'gita.txt', 'text/plain'), 400, 'FILE_TYPE_NOT_ALLOWED');
  code(await putGu(auth, p.id, Buffer.from('%PDF-1.4 not really a pdf'), 'fake.pdf'), 400, 'PDF_INVALID');
  code(await putGu(auth, p.id, makePdf({ password: true, text: 'locked' })), 400, 'PDF_PASSWORD_PROTECTED');
  code(await putGu(auth, p.id, Buffer.alloc(25 * MB + 1, 0x25)), 413, 'FILE_TOO_LARGE');
  assert.equal(storedFiles('pdfs').length, before);
  assert.deepEqual((await api().get(`${ADMIN}/${p.id}`).set(auth)).body.pdf.files.gu, NO_GU);
  assert.equal((await auditRows('learn_pdf.gujarati_uploaded')).length, 0);
  assert.equal((await api().put(`${ADMIN}/${p.id}/gujarati-file`).attach('file', makePdf(), { filename: 'a.pdf', contentType: 'application/pdf' })).status, 401);
});

test('duplicates are checked across every English and Gujarati file', async () => {
  const auth = await admin();
  const enA = makePdf({ text: 'A en' });
  const guA = makePdf({ text: 'A gu' });
  const a = await created(auth, 'A', { file: enA });
  const b = await created(auth, 'B');
  code(await putGu(auth, a.id, enA), 409, 'PDF_DUPLICATE');                // its own English file
  code(await putGu(auth, b.id, enA), 409, 'PDF_DUPLICATE');                // another entry's English file
  assert.equal((await putGu(auth, a.id, guA)).status, 200);
  code(await putGu(auth, b.id, guA), 409, 'PDF_DUPLICATE');                // another entry's Gujarati file
  code(await create(auth, { file: guA, fields: { titleEn: 'C' } }), 409, 'PDF_DUPLICATE');   // a new entry with a Gujarati file
  code(await attachPdf(api().put(`${ADMIN}/${b.id}/file`).set(auth), guA), 409, 'PDF_DUPLICATE');   // English replace with a Gujarati file
  code(await attachPdf(api().put(`${ADMIN}/${a.id}/file`).set(auth), guA), 409, 'PDF_DUPLICATE');   // its own Gujarati file as English
  assert.equal((await attachPdf(api().put(`${ADMIN}/${a.id}/file`).set(auth), enA)).status, 200, 'its own English file again is fine');
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM sanatan_pdfs'))[0].n), 2);
});

test('deleting an entry deletes both files (and the cover); other entries keep theirs', async () => {
  const auth = await admin();
  const keep = await created(auth, 'Keep');
  const keepGu = (await putGu(auth, keep.id, makePdf({ text: 'keep gu' }))).body.pdf.files.gu;
  const p = await created(auth, 'Gone', { cover: await png() });
  const gu = (await putGu(auth, p.id, makePdf({ text: 'gone gu' }))).body.pdf.files.gu;
  const r = await api().delete(`${ADMIN}/${p.id}`).set(auth);
  assert.deepEqual(r.body, { deleted: true, id: p.id });
  for (const u of [p.url, gu.url, p.cover.url]) assert.ok(!fs.existsSync(localPath(u)), u);
  assert.equal((await api().get(new URL(gu.url).pathname)).status, 404);
  assert.ok(fs.existsSync(localPath(keep.url)));
  assert.ok(fs.existsSync(localPath(keepGu.url)));
  const d = (await auditRows('learn_pdf.deleted'))[0];
  assert.ok((typeof d.details === 'string' ? JSON.parse(d.details) : d.details).gujaratiVersion);
});

test('unknown or invalid id', async () => {
  const auth = await admin();
  const id = `${ADMIN}/999`;
  code(await api().get(id).set(auth), 404, 'PDF_NOT_FOUND');
  code(await api().patch(id).set(auth).send({ titleEn: 'x' }), 404, 'PDF_NOT_FOUND');
  code(await attachPdf(api().put(`${id}/file`).set(auth), makePdf()), 404, 'PDF_NOT_FOUND');
  code(await api().put(`${id}/cover`).set(auth).attach('file', await png(), { filename: 'c.png', contentType: 'image/png' }), 404, 'PDF_NOT_FOUND');
  code(await api().delete(`${id}/cover`).set(auth), 404, 'PDF_NOT_FOUND');
  code(await attachPdf(api().put(`${id}/gujarati-file`).set(auth), makePdf()), 404, 'PDF_NOT_FOUND');
  code(await api().delete(`${id}/gujarati-file`).set(auth), 404, 'PDF_NOT_FOUND');
  code(await api().post(`${id}/publish`).set(auth), 404, 'PDF_NOT_FOUND');
  code(await api().delete(id).set(auth), 404, 'PDF_NOT_FOUND');
  code(await api().get(`${ADMIN}/abc`).set(auth), 400, 'VALIDATION_ERROR');
});

test('every Learn endpoint is in /api-docs', async () => {
  const { paths } = (await api().get('/api-docs.json')).body;
  const base = '/admin/learn/sanatan-pdfs';
  for (const [p, ms] of Object.entries({ '/learn/sanatan-pdfs': ['get'], [base]: ['get', 'post'], [`${base}/order`]: ['put'], [`${base}/{id}`]: ['get', 'patch', 'delete'],
    [`${base}/{id}/file`]: ['put'], [`${base}/{id}/gujarati-file`]: ['put', 'delete'], [`${base}/{id}/cover`]: ['put', 'delete'], [`${base}/{id}/publish`]: ['post'], [`${base}/{id}/unpublish`]: ['post'] })) {
    for (const m of ms) assert.ok(paths[p]?.[m], `${m} ${p}`);
  }
});
