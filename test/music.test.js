// Milestone 2, chunk 2.4A: Audio & Background Music (contract section 7) — tracks, featured slots, opening jingle.
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { api, bearer } = h;
const config = require('../src/config');
const F = require('./audioFixtures');

beforeEach(h.resetDb);
after(() => h.pool.end());

const auditRows = (action) => h.query('SELECT * FROM audit_log WHERE action = ? ORDER BY id', [action]);
const details = (row) => (typeof row.details === 'string' ? JSON.parse(row.details) : row.details);
async function admin(role = 'full_admin', email = 'boss@example.org') {
  return bearer((await h.adminLogin(await h.makeAdmin(email, role))).token);
}
const upload = (auth, file, name, type, fields = { titleEn: 'Track' }) => {
  const r = api().post('/api/v1/admin/music').set(auth);
  for (const [k, v] of Object.entries(fields)) r.field(k, v);
  return file ? r.attach('file', file, { filename: name, contentType: type }) : r;
};
const putJingle = (auth, file, name = 'jingle.mp3', type = 'audio/mpeg') =>
  api().put('/api/v1/admin/music/jingle').set(auth).attach('file', file, { filename: name, contentType: type });
const featured = (auth, slots) => api().put('/api/v1/admin/music/featured').set(auth).send({ slots });
const localPath = (url) => path.join(config.mediaDir, new URL(url).pathname.replace(/^\/media\//, ''));

test('nothing seeded: no tracks ("No Music" only) and no jingle', async () => {
  const m = await api().get('/api/v1/music');
  assert.equal(m.status, 200);
  assert.deepEqual(m.body, { tracks: [] });
  const c = await api().get('/api/v1/meta/config');
  assert.equal(c.body.jingleUrl, null);
  assert.equal(c.body.jingleVersion, null);
  for (const k of ['onboardingUrl', 'onboardingVersion', 'congratsUrl', 'congratsVersion']) {
    assert.ok(k in c.body, k);
    assert.equal(c.body[k], null, k);
  }
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM music_tracks'))[0].n), 0);
});

test('upload: MP3, OGG and M4A accepted with server-read duration, size, hashed URL served with a 1-year cache', async () => {
  const ed = await admin('content_editor', 'ed@example.org');   // content work: Content Editor may manage music
  const mp3 = F.mp3(40);
  const r = await upload(ed, mp3, 'Bhajan.MP3', 'audio/mpeg', { titleEn: 'Morning Bhajan', titleGu: 'સવારનું ભજન' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const t = r.body.track;
  assert.deepEqual(t.title, { en: 'Morning Bhajan', gu: 'સવારનું ભજન' });
  assert.equal(t.size, mp3.length);
  assert.ok(Math.abs(t.duration - 1.045) < 0.01, String(t.duration));
  assert.equal(t.mimeType, 'audio/mpeg');
  assert.equal(t.active, true);
  assert.equal(t.slot, null);
  assert.match(t.version, /^[0-9a-f]{16}$/);
  assert.match(t.url, new RegExp(`^http://localhost:3000/media/music/${t.version}[0-9a-f]{48}\\.mp3$`));
  assert.ok(fs.existsSync(localPath(t.url)));

  const file = await api().get(new URL(t.url).pathname).buffer(true);
  assert.equal(file.status, 200);
  assert.match(file.headers['content-type'], /^audio\/mpeg/);
  assert.match(file.headers['cache-control'], /max-age=31536000/);
  assert.match(file.headers['cache-control'], /immutable/);
  assert.equal(file.headers['cross-origin-resource-policy'], 'cross-origin');

  const o = await upload(ed, F.ogg(2), 'chant.ogg', 'audio/ogg', { titleEn: 'Chant' });
  assert.equal(o.status, 201, JSON.stringify(o.body));
  assert.equal(o.body.track.duration, 2);
  assert.match(o.body.track.url, /\.ogg$/);
  const a = await upload(ed, F.m4a(3), 'flute.m4a', 'audio/x-m4a', { titleEn: 'Flute' });
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.track.duration, 3);
  assert.equal(a.body.track.mimeType, 'audio/mp4');

  const up = await auditRows('music.uploaded');
  assert.equal(up.length, 3);
  assert.deepEqual(details(up[0]).titleEn, 'Morning Bhajan');
  assert.equal(up[0].admin_email, 'ed@example.org');
  // uploaded but not featured: the app still has no music
  assert.deepEqual((await api().get('/api/v1/music')).body.tracks, []);
});

test('upload validation: type, extension, real audio bytes, size limit, title, duplicates, auth', async () => {
  const fa = await admin();
  const bad = async (res, status, code) => { assert.equal(res.status, status, JSON.stringify(res.body)); assert.equal(res.body.error.code, code); };
  await bad(await upload(fa, null, null, null), 400, 'FILE_REQUIRED');
  await bad(await upload(fa, F.mp3(), 'song.wav', 'audio/wav'), 400, 'FILE_TYPE_NOT_ALLOWED');
  await bad(await upload(fa, F.mp3(), 'song.mp3', 'video/mp4'), 400, 'FILE_TYPE_NOT_ALLOWED');        // declared type must fit
  await bad(await upload(fa, F.mp3(), 'song', 'audio/mpeg'), 400, 'FILE_TYPE_NOT_ALLOWED');           // no extension
  await bad(await upload(fa, Buffer.from('<?php echo 1; ?> not audio at all'), 'x.mp3', 'audio/mpeg'), 400, 'AUDIO_INVALID');
  await bad(await upload(fa, F.ogg(), 'renamed.mp3', 'audio/mpeg'), 400, 'AUDIO_INVALID');           // OGG bytes named .mp3
  await bad(await upload(fa, Buffer.concat([Buffer.from('OggS'), Buffer.alloc(200)]), 'x.ogg', 'audio/ogg'), 400, 'AUDIO_INVALID');
  const big = Buffer.concat([F.mp3(1), Buffer.alloc(config.musicMaxMb * 1024 * 1024)]);
  await bad(await upload(fa, big, 'big.mp3', 'audio/mpeg'), 413, 'FILE_TOO_LARGE');
  await bad(await upload(fa, F.mp3(), 'a.mp3', 'audio/mpeg', {}), 400, 'VALIDATION_ERROR');              // titleEn required
  await bad(await upload(fa, F.mp3(), 'a.mp3', 'audio/mpeg', { titleEn: 'x'.repeat(101) }), 400, 'VALIDATION_ERROR');
  assert.equal(Number((await h.query('SELECT COUNT(*) AS n FROM music_tracks'))[0].n), 0);
  assert.ok(!fs.existsSync(path.join(config.mediaDir, 'music')) || fs.readdirSync(path.join(config.mediaDir, 'music')).length === 0, 'rejected files are not stored');

  assert.equal((await upload(fa, F.mp3(10), 'a.mp3', 'audio/mpeg')).status, 201);
  await bad(await upload(fa, F.mp3(10), 'same-again.mp3', 'audio/mpeg', { titleEn: 'Again' }), 409, 'TRACK_DUPLICATE');

  assert.equal((await api().post('/api/v1/admin/music').attach('file', F.mp3(), 'a.mp3')).status, 401);
  assert.equal((await api().get('/api/v1/admin/music')).status, 401);
});

test('featured slots: up to 3, unique, active only; app gets them in slot order, never inactive tracks', async () => {
  const fa = await admin();
  const ids = [];
  for (let i = 1; i <= 4; i++) ids.push((await upload(fa, F.mp3(10 + i), `t${i}.mp3`, 'audio/mpeg', { titleEn: `T${i}` })).body.track.id);

  const s = await featured(fa, [ids[2], null, ids[0]]);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  let app = (await api().get('/api/v1/music')).body.tracks;
  assert.deepEqual(app.map((t) => [t.slot, t.title.en]), [[1, 'T3'], [3, 'T1']]);
  assert.deepEqual(Object.keys(app[0]).sort(), ['duration', 'id', 'mimeType', 'size', 'slot', 'title', 'url', 'version']);

  // one track per slot, one slot per track
  const dup = await featured(fa, [ids[0], ids[0], null]);
  assert.equal(dup.status, 400);
  assert.equal(dup.body.error.code, 'SLOT_DUPLICATE');
  assert.equal((await featured(fa, [ids[0], null])).status, 400);                     // exactly 3 slots
  assert.equal((await featured(fa, [ids[0], null, null, ids[1]])).status, 400);
  assert.equal((await featured(fa, [999999, null, null])).body.error.code, 'TRACK_NOT_FOUND');
  // DB enforces it too
  await assert.rejects(h.query('UPDATE music_tracks SET featured_slot = 1 WHERE id = ?', [ids[1]]), /Duplicate/);
  await assert.rejects(h.query('UPDATE music_tracks SET featured_slot = 4 WHERE id = ?', [ids[1]]), /chk_music_tracks_slot|check constraint/i);

  // moving tracks between slots in one call works (slot swap)
  assert.equal((await featured(fa, [ids[0], ids[1], ids[2]])).status, 200);
  app = (await api().get('/api/v1/music')).body.tracks;
  assert.deepEqual(app.map((t) => t.title.en), ['T1', 'T2', 'T3']);

  // inactive tracks cannot be featured, and a featured one cannot be deactivated
  assert.equal((await api().patch(`/api/v1/admin/music/${ids[3]}`).set(fa).send({ active: false })).status, 200);
  const inact = await featured(fa, [ids[3], null, null]);
  assert.equal(inact.status, 409);
  assert.equal(inact.body.error.code, 'TRACK_INACTIVE');
  const deact = await api().patch(`/api/v1/admin/music/${ids[1]}`).set(fa).send({ active: false });
  assert.equal(deact.status, 409);
  assert.equal(deact.body.error.code, 'TRACK_FEATURED');
  // even if the DB were changed by hand, an inactive track is never returned to the app
  await h.query('UPDATE music_tracks SET is_active = 0 WHERE id = ?', [ids[1]]);
  assert.deepEqual((await api().get('/api/v1/music')).body.tracks.map((t) => t.title.en), ['T1', 'T3']);

  const ch = await auditRows('music.featured_changed');
  assert.equal(ch.length, 2);
  assert.deepEqual(details(ch[1]), { from: [ids[2], null, ids[0]], to: [ids[0], ids[1], ids[2]] });
  // saving the same slots again is not a change
  await h.query('UPDATE music_tracks SET is_active = 1');
  assert.equal((await featured(fa, [ids[0], ids[1], ids[2]])).status, 200);
  assert.equal((await auditRows('music.featured_changed')).length, 2);
  // clear all → "No Music" only
  assert.equal((await featured(fa, [null, null, null])).status, 200);
  assert.deepEqual((await api().get('/api/v1/music')).body.tracks, []);
});

test('edit title / active (audited from → to); delete removes the file, not while featured', async () => {
  const fa = await admin();
  const t = (await upload(fa, F.mp3(), 'a.mp3', 'audio/mpeg', { titleEn: 'Old' })).body.track;
  const p = await api().patch(`/api/v1/admin/music/${t.id}`).set(fa).send({ titleEn: 'New', titleGu: 'નવું' });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.track.title, { en: 'New', gu: 'નવું' });
  assert.deepEqual(details((await auditRows('music.updated'))[0]), { titleEn: { from: 'Old', to: 'New' }, titleGu: { from: null, to: 'નવું' } });
  assert.equal((await api().patch(`/api/v1/admin/music/${t.id}`).set(fa).send({})).status, 400);
  assert.equal((await api().patch('/api/v1/admin/music/999999').set(fa).send({ titleEn: 'x' })).status, 404);

  await featured(fa, [null, t.id, null]);
  const d = await api().delete(`/api/v1/admin/music/${t.id}`).set(fa);
  assert.equal(d.status, 409);
  assert.equal(d.body.error.code, 'TRACK_FEATURED');
  assert.ok(fs.existsSync(localPath(t.url)));

  await featured(fa, [null, null, null]);
  const ok = await api().delete(`/api/v1/admin/music/${t.id}`).set(fa);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { deleted: true, id: t.id });
  assert.ok(!fs.existsSync(localPath(t.url)), 'file removed');
  assert.equal((await api().get(new URL(t.url).pathname)).status, 404);
  assert.equal((await api().get(`/api/v1/admin/music/${t.id}`).set(fa)).status, 404);
  assert.equal(details((await auditRows('music.deleted'))[0]).titleEn, 'New');
  // the same file can be uploaded again after a delete
  assert.equal((await upload(fa, F.mp3(), 'a.mp3', 'audio/mpeg')).status, 201);
});

test('opening jingle: upload, replace (new version, old file removed), remove; /meta/config follows', async () => {
  const ed = await admin('content_editor', 'ed@example.org');
  const first = await putJingle(ed, F.mp3(20));
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const j1 = first.body.jingle;
  assert.match(j1.url, /^http:\/\/localhost:3000\/media\/jingle\/[0-9a-f]{64}\.mp3$/);
  let c = (await api().get('/api/v1/meta/config')).body;
  assert.equal(c.jingleUrl, j1.url);
  assert.equal(c.jingleVersion, j1.version);
  assert.equal((await api().get(new URL(j1.url).pathname)).status, 200);

  const second = await putJingle(ed, F.ogg(1), 'open.ogg', 'audio/ogg');
  assert.equal(second.status, 200);
  const j2 = second.body.jingle;
  assert.notEqual(j2.version, j1.version);
  c = (await api().get('/api/v1/meta/config')).body;
  assert.equal(c.jingleUrl, j2.url);
  assert.equal(c.jingleVersion, j2.version);
  assert.ok(!fs.existsSync(localPath(j1.url)), 'old jingle file removed');
  assert.equal(details((await auditRows('jingle.replaced'))[0]).previousVersion, j1.version);

  // same validation as music
  const bad = await putJingle(ed, Buffer.from('nope nope nope'), 'x.mp3');
  assert.equal(bad.body.error.code, 'AUDIO_INVALID');
  assert.equal((await api().get('/api/v1/meta/config')).body.jingleVersion, j2.version, 'a failed upload keeps the jingle');

  assert.equal((await api().get('/api/v1/admin/music/jingle').set(ed)).body.jingle.version, j2.version);
  assert.equal((await api().delete('/api/v1/admin/music/jingle').set(ed)).status, 200);
  c = (await api().get('/api/v1/meta/config')).body;
  assert.equal(c.jingleUrl, null);
  assert.equal(c.jingleVersion, null);
  assert.ok(!fs.existsSync(localPath(j2.url)));
  assert.equal((await api().delete('/api/v1/admin/music/jingle').set(ed)).status, 404);
  for (const a of ['jingle.uploaded', 'jingle.replaced', 'jingle.removed']) assert.equal((await auditRows(a)).length, 1, a);
});

test('admin list shows inactive tracks, the jingle and the upload limits; Swagger documents the endpoints', async () => {
  const fa = await admin();
  const t = (await upload(fa, F.mp3(), 'a.mp3', 'audio/mpeg')).body.track;
  await api().patch(`/api/v1/admin/music/${t.id}`).set(fa).send({ active: false });
  const l = await api().get('/api/v1/admin/music').set(fa);
  assert.equal(l.status, 200);
  assert.equal(l.body.tracks.length, 1);
  assert.equal(l.body.tracks[0].active, false);
  assert.equal(l.body.jingle, null);
  assert.equal(l.body.onboarding, null);
  assert.equal(l.body.congrats, null);
  assert.deepEqual(l.body.limits, { maxBytes: 10 * 1024 * 1024, maxMb: 10, extensions: ['mp3', 'ogg', 'm4a'], featuredSlots: 3 });

  const doc = (await api().get('/api-docs.json')).body;
  for (const p of ['/music', '/admin/music', '/admin/music/{id}', '/admin/music/featured', '/admin/music/jingle', '/admin/music/onboarding', '/admin/music/congrats']) assert.ok(doc.paths[p], p);
  for (const p of ['/admin/music/onboarding', '/admin/music/congrats']) for (const m of ['get', 'put', 'delete']) assert.ok(doc.paths[p][m], `${m} ${p}`);
  const props = doc.paths['/meta/config'].get.responses['200'].content['application/json'].schema.properties;
  for (const k of ['jingleUrl', 'jingleVersion', 'onboardingUrl', 'onboardingVersion', 'congratsUrl', 'congratsVersion']) assert.ok(props[k], k);
});

for (const [name, notFoundCode] of [['onboarding', 'ONBOARDING_NOT_FOUND'], ['congrats', 'CONGRATS_NOT_FOUND']]) {
  test(`${name} sound: upload, replace (old file removed), validation, remove; /meta/config follows; independent of the jingle`, async () => {
    const ed = await admin('content_editor', 'ed@example.org');
    const put = (file, fname = `${name}.mp3`, type = 'audio/mpeg') =>
      api().put(`/api/v1/admin/music/${name}`).set(ed).attach('file', file, { filename: fname, contentType: type });
    const jingle = (await putJingle(ed, F.mp3(5))).body.jingle;

    const first = await put(F.mp3(20));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const s1 = first.body[name];
    assert.match(s1.url, new RegExp(`^http://localhost:3000/media/${name}/[0-9a-f]{64}\\.mp3$`));
    assert.equal(s1.mimeType, 'audio/mpeg');
    let c = (await api().get('/api/v1/meta/config')).body;
    assert.equal(c[`${name}Url`], s1.url);
    assert.equal(c[`${name}Version`], s1.version);
    assert.equal(c.jingleVersion, jingle.version, 'the jingle is untouched');
    const file = await api().get(new URL(s1.url).pathname);
    assert.equal(file.status, 200);
    assert.match(file.headers['cache-control'], /max-age=31536000/);
    assert.match(file.headers['cache-control'], /immutable/);

    const second = await put(F.ogg(1), `${name}.ogg`, 'audio/ogg');
    assert.equal(second.status, 200);
    const s2 = second.body[name];
    assert.notEqual(s2.version, s1.version);
    assert.ok(!fs.existsSync(localPath(s1.url)), 'old file removed');
    assert.equal((await api().get('/api/v1/meta/config')).body[`${name}Version`], s2.version);
    assert.equal(details((await auditRows(`${name}.replaced`))[0]).previousVersion, s1.version);

    // same validation as music and the jingle
    assert.equal((await put(Buffer.from('nope nope nope'), 'x.mp3')).body.error.code, 'AUDIO_INVALID');
    assert.equal((await put(F.mp3(), 'x.wav', 'audio/wav')).body.error.code, 'FILE_TYPE_NOT_ALLOWED');
    assert.equal((await api().put(`/api/v1/admin/music/${name}`).set(ed)).body.error.code, 'FILE_REQUIRED');
    assert.equal((await api().get('/api/v1/meta/config')).body[`${name}Version`], s2.version, 'a failed upload keeps the sound');

    const g = await api().get(`/api/v1/admin/music/${name}`).set(ed);
    assert.equal(g.body[name].version, s2.version);
    assert.ok(g.body.limits);
    assert.equal((await api().get('/api/v1/admin/music').set(ed)).body[name].version, s2.version);

    assert.equal((await api().delete(`/api/v1/admin/music/${name}`).set(ed)).status, 200);
    c = (await api().get('/api/v1/meta/config')).body;
    assert.equal(c[`${name}Url`], null);
    assert.equal(c[`${name}Version`], null);
    assert.equal(c.jingleVersion, jingle.version, 'removing it keeps the jingle');
    assert.ok(!fs.existsSync(localPath(s2.url)));
    const again = await api().delete(`/api/v1/admin/music/${name}`).set(ed);
    assert.equal(again.status, 404);
    assert.equal(again.body.error.code, notFoundCode);
    for (const a of [`${name}.uploaded`, `${name}.replaced`, `${name}.removed`]) assert.equal((await auditRows(a)).length, 1, a);
    assert.equal((await auditRows(`${name}.uploaded`))[0].entity_id, name);

    assert.equal((await api().put(`/api/v1/admin/music/${name}`).attach('file', F.mp3(), { filename: 'a.mp3', contentType: 'audio/mpeg' })).status, 401);
  });
}
