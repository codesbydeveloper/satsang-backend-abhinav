const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');
const { query } = require('../db');
const { ApiError, badRequest } = require('./errors');

// Audio & Background Music (Milestone 2, chunk 2.4A, contract section 7): upload validation, file storage under
// MEDIA_DIR, and the views the app and the Admin Panel get. Files are named by their SHA-256, so the URL changes
// whenever the content does and can be cached by the app for good (offline).

const FEATURED_SLOTS = 3;
const MAX_BYTES = () => config.musicMaxMb * 1024 * 1024;

/**
 * Accepted formats: file extension → the MIME types browsers send for it, how to recognise the bytes, and the
 * container music-metadata must report.
 */
const FORMATS = {
  mp3: { mime: 'audio/mpeg', accept: ['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mpeg-3'],
    sniff: (b) => b.slice(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0), container: /^MPEG$/ },
  ogg: { mime: 'audio/ogg', accept: ['audio/ogg', 'application/ogg', 'audio/opus', 'audio/vorbis'],
    sniff: (b) => b.slice(0, 4).toString('latin1') === 'OggS', container: /^Ogg$/ },
  m4a: { mime: 'audio/mp4', accept: ['audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'audio/x-aac'],
    sniff: (b) => b.slice(4, 8).toString('latin1') === 'ftyp', container: /^(M4A|mp4|isom|mp42)/i },
};
const EXTENSIONS = Object.keys(FORMATS);

/** multer for one field "file", in memory, at most MUSIC_MAX_MB. Errors become the API's error shape. */
const uploadOne = (req, res, next) => {
  multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES(), files: 1, fields: 10, fieldSize: 2000 } })
    .single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, 'FILE_TOO_LARGE', `The file is larger than ${config.musicMaxMb} MB`));
      if (err instanceof multer.MulterError) return next(badRequest('UPLOAD_INVALID', 'Send one audio file in the form field "file"'));
      return next(err);
    });
};

/**
 * Checks the uploaded file (extension, declared type, the bytes themselves, a readable duration) and returns
 * { ext, mime, sha256, size, durationMs, buffer }. 400 AUDIO_INVALID / FILE_TYPE_NOT_ALLOWED / FILE_REQUIRED otherwise.
 */
async function inspectUpload(file) {
  if (!file || !file.buffer || !file.buffer.length) throw badRequest('FILE_REQUIRED', 'Choose an MP3, OGG or M4A file (form field "file")');
  const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
  const f = FORMATS[ext];
  const declared = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  if (!f || !f.accept.includes(declared)) {
    throw badRequest('FILE_TYPE_NOT_ALLOWED', 'Only MP3, OGG or M4A audio files can be uploaded', { extension: ext || null, type: declared || null, allowed: EXTENSIONS });
  }
  if (file.buffer.length > MAX_BYTES()) throw new ApiError(413, 'FILE_TOO_LARGE', `The file is larger than ${config.musicMaxMb} MB`);
  if (!f.sniff(file.buffer)) throw badRequest('AUDIO_INVALID', `This file is not a valid ${ext.toUpperCase()} audio file`);
  let meta = null;
  try {
    const mm = await import('music-metadata');
    meta = await mm.parseBuffer(file.buffer, { mimeType: f.mime, size: file.buffer.length }, { duration: true, skipCovers: true });
  } catch { /* unreadable */ }
  const seconds = meta && meta.format && meta.format.duration;
  if (!meta || !f.container.test(String(meta.format.container || '')) || !Number.isFinite(seconds) || seconds <= 0) {
    throw badRequest('AUDIO_INVALID', `This file is not a valid ${ext.toUpperCase()} audio file`);
  }
  return {
    ext, mime: f.mime, buffer: file.buffer, size: file.buffer.length, durationMs: Math.round(seconds * 1000),
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
  };
}

/** Writes the file to MEDIA_DIR/<folder>/<sha256>.<ext> (atomic rename) and returns that relative path. */
async function storeFile(folder, a) {
  const rel = `${folder}/${a.sha256}.${a.ext}`;
  const full = path.join(config.mediaDir, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  const tmp = `${full}.${crypto.randomBytes(6).toString('hex')}.part`;
  await fs.writeFile(tmp, a.buffer);
  await fs.rename(tmp, full);
  return rel;
}

/** Removes a stored file; a missing file is fine. Never leaves MEDIA_DIR. */
async function removeFile(rel) {
  if (!rel) return;
  const full = path.resolve(config.mediaDir, rel);
  if (!full.startsWith(config.mediaDir + path.sep)) return;
  await fs.rm(full, { force: true });
}

const fileUrl = (rel) => `${config.publicBaseUrl}/media/${rel}`;
const version = (sha) => sha.slice(0, 16);
const seconds = (ms) => Math.round(Number(ms)) / 1000;

/** What the app gets for a track. Titles in both languages (the app falls back to English). */
const trackView = (r) => ({
  id: Number(r.id), slot: r.featured_slot == null ? null : Number(r.featured_slot),
  title: { en: r.title_en, gu: r.title_gu ?? null },
  url: fileUrl(r.file_path), version: version(r.file_sha256), mimeType: r.mime_type,
  duration: seconds(r.duration_ms), size: Number(r.size_bytes),
});
const adminTrackView = (r) => ({
  ...trackView(r), active: !!r.is_active, sha256: r.file_sha256,
  createdBy: r.created_by == null ? null : Number(r.created_by), createdAt: r.created_at,
  updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at,
});

/** The up to 3 featured tracks the app offers, slot order. Inactive tracks never. */
const featuredTracks = async () =>
  (await query('SELECT * FROM music_tracks WHERE is_active = 1 AND featured_slot IS NOT NULL ORDER BY featured_slot')).map(trackView);

/**
 * Single sounds the admin uploads, replaces or removes (no row = no sound: the app plays nothing). Each is stored in
 * MEDIA_DIR/<name>/<sha256>.<ext>, audited as <name>.uploaded / .replaced / .removed and reported in /meta/config as
 * <name>Url + <name>Version. The jingle keeps its own table (migration 022); the others share audio_sounds (023).
 *   jingle     = opening sound when the app opens
 *   onboarding = background loop on Welcome / Sign up / profile setup
 *   congrats   = one-shot on the Congratulations page
 */
const SOUNDS = {
  jingle: { table: 'audio_jingle', keyCol: 'id', key: 1, label: 'opening jingle', notFound: 'JINGLE_NOT_FOUND' },
  onboarding: { table: 'audio_sounds', keyCol: 'sound_key', key: 'onboarding', label: 'onboarding sound', notFound: 'ONBOARDING_NOT_FOUND' },
  congrats: { table: 'audio_sounds', keyCol: 'sound_key', key: 'congrats', label: 'congrats sound', notFound: 'CONGRATS_NOT_FOUND' },
};
const SOUND_KEYS = Object.keys(SOUNDS);

const loadSound = async (name) => {
  const s = SOUNDS[name];
  return (await query(`SELECT * FROM ${s.table} WHERE ${s.keyCol} = ?`, [s.key]))[0] || null;
};
/** Inserts or replaces the sound's row (a = inspectUpload result, rel = storeFile path). */
const saveSound = (name, rel, a, adminId) => {
  const s = SOUNDS[name];
  return query(
    `INSERT INTO ${s.table} (${s.keyCol}, file_path, file_sha256, mime_type, duration_ms, size_bytes, updated_by, updated_at)
     VALUES (?,?,?,?,?,?,?,UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE file_path = VALUES(file_path), file_sha256 = VALUES(file_sha256), mime_type = VALUES(mime_type),
       duration_ms = VALUES(duration_ms), size_bytes = VALUES(size_bytes), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
    [s.key, rel, a.sha256, a.mime, a.durationMs, a.size, adminId]);
};
const deleteSound = (name) => {
  const s = SOUNDS[name];
  return query(`DELETE FROM ${s.table} WHERE ${s.keyCol} = ?`, [s.key]);
};

const soundView = (r) => (r ? {
  url: fileUrl(r.file_path), version: version(r.file_sha256), mimeType: r.mime_type, duration: seconds(r.duration_ms), size: Number(r.size_bytes),
  updatedBy: r.updated_by == null ? null : Number(r.updated_by), updatedAt: r.updated_at,
} : null);
const loadJingle = () => loadSound('jingle');
const jingleView = soundView;

/** For the admin list: { jingle, onboarding, congrats }, each null when not uploaded. */
async function soundViews() {
  const out = {};
  for (const k of SOUND_KEYS) out[k] = soundView(await loadSound(k));
  return out;
}

/** For /meta/config: { jingleUrl, jingleVersion, onboardingUrl, …, congratsVersion }; null when that sound is not uploaded. */
async function soundConfig() {
  const out = {};
  for (const k of SOUND_KEYS) {
    const r = await loadSound(k);
    out[`${k}Url`] = r ? fileUrl(r.file_path) : null;
    out[`${k}Version`] = r ? version(r.file_sha256) : null;
  }
  return out;
}

const limits = () => ({ maxBytes: MAX_BYTES(), maxMb: config.musicMaxMb, extensions: EXTENSIONS, featuredSlots: FEATURED_SLOTS });

module.exports = {
  FEATURED_SLOTS, FORMATS, EXTENSIONS, uploadOne, inspectUpload, storeFile, removeFile, fileUrl, trackView, adminTrackView,
  featuredTracks, SOUNDS, SOUND_KEYS, loadSound, saveSound, deleteSound, soundView, soundViews, soundConfig,
  loadJingle, jingleView, limits,
};
