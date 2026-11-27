const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../../db');
const validate = require('../../middleware/validate');
const { requireAdmin, requireRole } = require('../../middleware/adminAuth');
const { audit } = require('../../utils/audit');
const { notFound, conflict, badRequest } = require('../../utils/errors');
const M = require('../../utils/music');

// Audio & Background Music (Milestone 2, chunk 2.4A, contract section 7): background music tracks, the 3 featured
// slots the app offers, and the opening jingle. Full Admin and Content Editor (content work, like News). Every change
// is audited. Uploads are multipart/form-data with the audio in the field "file".
const router = express.Router();
router.use(requireAdmin, requireRole('full_admin', 'content_editor'));

const idParam = z.object({ id: z.coerce.number().int().positive() });
const load = async (id, q = query) => {
  const r = (await q('SELECT * FROM music_tracks WHERE id = ?', [id]))[0];
  if (!r) throw notFound('TRACK_NOT_FOUND', 'Music track not found');
  return r;
};
const titleEn = z.string().trim().min(1).max(100).transform((s) => s.normalize('NFC'));
const titleGu = z.string().trim().max(100).transform((s) => s.normalize('NFC') || null);

router.get('/', async (_req, res) => {
  const rows = await query('SELECT * FROM music_tracks ORDER BY featured_slot IS NULL, featured_slot, id DESC');
  res.json({ tracks: rows.map(M.adminTrackView), jingle: M.jingleView(await M.loadJingle()), limits: M.limits() });
});

// ---------- the opening jingle (before /:id) ----------

router.get('/jingle', async (_req, res) => {
  res.json({ jingle: M.jingleView(await M.loadJingle()), limits: M.limits() });
});

router.put('/jingle', M.uploadOne, async (req, res) => {
  const a = await M.inspectUpload(req.file);
  const before = await M.loadJingle();
  const rel = await M.storeFile('jingle', a);
  await query(
    `INSERT INTO audio_jingle (id, file_path, file_sha256, mime_type, duration_ms, size_bytes, updated_by, updated_at)
     VALUES (1,?,?,?,?,?,?,UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE file_path = VALUES(file_path), file_sha256 = VALUES(file_sha256), mime_type = VALUES(mime_type),
       duration_ms = VALUES(duration_ms), size_bytes = VALUES(size_bytes), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    [rel, a.sha256, a.mime, a.durationMs, a.size, req.admin.id]);
  if (before && before.file_path !== rel) await M.removeFile(before.file_path);
  const after = await M.loadJingle();
  await audit(req, before ? 'jingle.replaced' : 'jingle.uploaded', { entityType: 'jingle', entityId: 1, details: {
    fileName: String(req.file.originalname).slice(0, 120), size: a.size, durationMs: a.durationMs, version: after.file_sha256.slice(0, 16),
    ...(before ? { previousVersion: before.file_sha256.slice(0, 16) } : {}) } });
  res.status(before ? 200 : 201).json({ jingle: M.jingleView(after) });
});

router.delete('/jingle', async (req, res) => {
  const before = await M.loadJingle();
  if (!before) throw notFound('JINGLE_NOT_FOUND', 'No opening jingle is uploaded');
  await query('DELETE FROM audio_jingle WHERE id = 1');
  await M.removeFile(before.file_path);
  await audit(req, 'jingle.removed', { entityType: 'jingle', entityId: 1, details: { version: before.file_sha256.slice(0, 16) } });
  res.json({ deleted: true });
});

// ---------- featured slots (before /:id) ----------

// Replaces all 3 slots at once: slots[0] = slot 1 … slots[2] = slot 3; null = empty. A track fills at most one slot
// and must be active.
router.put('/featured', validate(z.object({
  slots: z.array(z.number().int().positive().nullable()).length(M.FEATURED_SLOTS),
})), async (req, res) => {
  const { slots } = req.body;
  const ids = slots.filter((x) => x != null);
  if (new Set(ids).size !== ids.length) throw badRequest('SLOT_DUPLICATE', 'A track can fill only one featured slot');
  const result = await tx(async (c) => {
    const rows = ids.length ? await c.query(`SELECT * FROM music_tracks WHERE id IN (${ids.map(() => '?').join(',')}) FOR UPDATE`, ids) : [];
    const byId = new Map(rows.map((r) => [Number(r.id), r]));
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) throw notFound('TRACK_NOT_FOUND', `Music track ${id} not found`);
      if (!r.is_active) throw conflict('TRACK_INACTIVE', `"${r.title_en}" is inactive: activate it before featuring it`);
    }
    const before = (await c.query('SELECT id, featured_slot FROM music_tracks WHERE featured_slot IS NOT NULL FOR UPDATE'))
      .reduce((s, r) => { s[Number(r.featured_slot) - 1] = Number(r.id); return s; }, Array(M.FEATURED_SLOTS).fill(null));
    await c.query('UPDATE music_tracks SET featured_slot = NULL, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE featured_slot IS NOT NULL', [req.admin.id]);
    for (const [i, id] of slots.entries()) {
      if (id != null) await c.query('UPDATE music_tracks SET featured_slot = ?, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?', [i + 1, req.admin.id, id]);
    }
    return before;
  });
  if (JSON.stringify(result) !== JSON.stringify(slots)) {
    await audit(req, 'music.featured_changed', { entityType: 'music', entityId: null, details: { from: result, to: slots } });
  }
  const rows = await query('SELECT * FROM music_tracks WHERE featured_slot IS NOT NULL ORDER BY featured_slot');
  res.json({ slots: slots, tracks: rows.map(M.adminTrackView) });
});

// ---------- tracks ----------

// multipart/form-data: file (MP3 / OGG / M4A, ≤ MUSIC_MAX_MB), titleEn (required), titleGu (optional).
// New tracks are active and not featured.
router.post('/', M.uploadOne, validate(z.object({ titleEn, titleGu: titleGu.optional() })), async (req, res) => {
  const a = await M.inspectUpload(req.file);
  const dup = (await query('SELECT id, title_en FROM music_tracks WHERE file_sha256 = ?', [a.sha256]))[0];
  if (dup) throw conflict('TRACK_DUPLICATE', `This file is already uploaded as "${dup.title_en}" (track ${dup.id})`);
  const rel = await M.storeFile('music', a);
  const r = await query(
    `INSERT INTO music_tracks (title_en, title_gu, file_path, file_sha256, mime_type, duration_ms, size_bytes, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,UTC_TIMESTAMP())`,
    [req.body.titleEn, req.body.titleGu ?? null, rel, a.sha256, a.mime, a.durationMs, a.size, req.admin.id]);
  const row = await load(r.insertId);
  await audit(req, 'music.uploaded', { entityType: 'music', entityId: row.id, details: {
    titleEn: row.title_en, fileName: String(req.file.originalname).slice(0, 120), size: a.size, durationMs: a.durationMs, version: a.sha256.slice(0, 16) } });
  res.status(201).json({ track: M.adminTrackView(row) });
});

router.get('/:id', validate(idParam, 'params'), async (req, res) => {
  res.json({ track: M.adminTrackView(await load(req.validated.params.id)) });
});

// Title and active. A featured track cannot be deactivated: take it out of its slot first.
router.patch('/:id', validate(idParam, 'params'), validate(z.object({
  titleEn: titleEn.optional(), titleGu: titleGu.nullable().optional(), active: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, 'Send at least one field')), async (req, res) => {
  const before = await load(req.validated.params.id);
  const b = req.body;
  if (b.active === false && before.featured_slot != null) {
    throw conflict('TRACK_FEATURED', `This track is in featured slot ${before.featured_slot}: take it out of the slot before deactivating it`);
  }
  const cols = { titleEn: 'title_en', titleGu: 'title_gu', active: 'is_active' };
  const keys = Object.keys(b);
  const val = (k) => (k === 'active' ? (b[k] ? 1 : 0) : b[k]);
  await query(`UPDATE music_tracks SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_by = ?, updated_at = UTC_TIMESTAMP() WHERE id = ?`,
    [...keys.map(val), req.admin.id, before.id]);
  const after = await load(before.id);
  const pick = (r, k) => (k === 'active' ? !!r.is_active : r[cols[k]] ?? null);
  const changed = Object.fromEntries(keys.filter((k) => pick(before, k) !== pick(after, k)).map((k) => [k, { from: pick(before, k), to: pick(after, k) }]));
  if (Object.keys(changed).length) await audit(req, 'music.updated', { entityType: 'music', entityId: before.id, details: changed });
  res.json({ track: M.adminTrackView(after) });
});

// Deletes the track and its file. Not while it is in a featured slot.
router.delete('/:id', validate(idParam, 'params'), async (req, res) => {
  const row = await load(req.validated.params.id);
  if (row.featured_slot != null) {
    throw conflict('TRACK_FEATURED', `This track is in featured slot ${row.featured_slot}: take it out of the slot before deleting it`);
  }
  const r = await query('DELETE FROM music_tracks WHERE id = ? AND featured_slot IS NULL', [row.id]);
  if (!r.affectedRows) throw conflict('TRACK_FEATURED', 'This track was just featured: take it out of the slot before deleting it');
  await M.removeFile(row.file_path);
  await audit(req, 'music.deleted', { entityType: 'music', entityId: row.id, details: { titleEn: row.title_en, version: row.file_sha256.slice(0, 16) } });
  res.json({ deleted: true, id: Number(row.id) });
});

module.exports = router;
