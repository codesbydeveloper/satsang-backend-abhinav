const zlib = require('zlib');
const { badRequest } = require('./errors');

// Reads the client's question sheet (chunk 3.1A) without a spreadsheet library: an .xlsx file is a ZIP of XML parts,
// and only the cell values of one worksheet are needed. Also reads CSV (Google Sheets "Download → .csv", Excel "CSV
// UTF-8"). Both return rows as arrays of strings (empty cells = ''), the header row first.

const MAX_ENTRY_BYTES = 40 * 1024 * 1024;   // unpacked size of one XML part (zip-bomb guard)
const MAX_ROWS = 5000;
const MAX_COLS = 200;

const invalid = (msg = 'This file is not a readable .xlsx or .csv file') => badRequest('SHEET_INVALID', msg);

// ---------------------------------------------------------------- ZIP

/** name → { method, compressedSize, size, offset } from the ZIP central directory. */
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw invalid();
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw invalid();
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.set(name, { method, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The unpacked text of one ZIP entry, or null when it is not there. */
function zipText(buf, entries, name) {
  const e = entries.get(name);
  if (!e) return null;
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw invalid();
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const data = buf.subarray(start, start + e.compressedSize);
  if (e.size > MAX_ENTRY_BYTES) throw invalid('The sheet is too large');
  let raw;
  try {
    if (e.method === 0) raw = data;
    else if (e.method === 8) raw = zlib.inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES });
    else throw new Error('method');
  } catch { throw invalid(); }
  return raw.toString('utf8');
}

// ---------------------------------------------------------------- XML bits

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e) => {
  if (e[0] !== '#') return ENT[e];
  const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
});
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decode(m[1]) : null;
};
/** The text of <t> runs in a string item (plain or rich text), phonetic runs (<rPh>) left out. */
const itemText = (xml) => {
  let s = '';
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  for (const m of clean.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) s += m[1] ? decode(m[1]) : '';
  return s;
};

/** "AF" → 31 (0-based). */
const colIndex = (letters) => {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Resolves a relationship target ("worksheets/sheet2.xml" or "/xl/worksheets/sheet2.xml") to a ZIP entry name. */
const partName = (target) => (target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`);

/**
 * Rows of the worksheet named `sheetName` (case-insensitive); else the first worksheet whose first non-empty row
 * passes `isHeader(row)` (when given); else the first worksheet. Values are the cell text as shown (shared / inline
 * strings, numbers as stored, booleans TRUE/FALSE, formula results).
 */
function readXlsx(buf, sheetName = null, isHeader = null) {
  if (!Buffer.isBuffer(buf) || buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw invalid();
  const entries = zipEntries(buf);
  const workbook = zipText(buf, entries, 'xl/workbook.xml');
  const rels = zipText(buf, entries, 'xl/_rels/workbook.xml.rels');
  if (!workbook || !rels) throw invalid();
  const targets = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: attr(m[0], 'name') || '', rid: attr(m[0], 'r:id') }));
  if (!sheets.length) throw invalid();
  const sstXml = zipText(buf, entries, 'xl/sharedStrings.xml');
  const shared = sstXml ? [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => (m[1] ? itemText(m[1]) : '')) : [];
  const rowsOf = (s) => {
    const target = targets.get(s.rid);
    const xml = target && zipText(buf, entries, partName(target));
    if (!xml) throw invalid();
    return sheetRows(xml, shared);
  };

  const named = sheetName && sheets.find((s) => s.name.trim().toLowerCase() === sheetName.toLowerCase());
  if (named) return rowsOf(named);
  if (isHeader) {
    for (const s of sheets) {
      const rows = rowsOf(s);
      const head = rows.find((r) => r.some((v) => String(v).trim() !== ''));
      if (head && isHeader(head)) return rows;
    }
  }
  return rowsOf(sheets[0]);
}

/** The rows of one worksheet's XML. */
function sheetRows(xml, shared) {
  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(`<row ${rm[1]}>`, 'r')) || rows.length + 1;
    if (r > MAX_ROWS + 1) throw badRequest('SHEET_TOO_LARGE', `A sheet can have at most ${MAX_ROWS} question rows`);
    const cells = [];
    let next = 0;
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = `<c ${cm[1]}>`;
      const ref = attr(head, 'r');
      const col = ref ? colIndex(ref.replace(/\d+/g, '')) : next;
      next = col + 1;
      if (col < 0 || col >= MAX_COLS) continue;
      const type = attr(head, 't');
      const inner = cm[2] || '';
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let value = '';
      if (type === 'inlineStr') value = itemText((inner.match(/<is>([\s\S]*?)<\/is>/) || [])[1] || '');
      else if (type === 's') value = v == null ? '' : (shared[Number(v)] ?? '');
      else if (type === 'b') value = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (v != null) value = decode(v);
      cells[col] = value;
    }
    while (rows.length < r - 1) rows.push([]);
    rows.push(Array.from(cells, (x) => x ?? ''));
  }
  return rows;
}

// ---------------------------------------------------------------- CSV

/** RFC 4180 CSV (quotes, "" inside quotes, CRLF / LF, a UTF-8 BOM). Comma, or semicolon / tab when the header uses them. */
function readCsv(text) {
  let s = String(text);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const firstLine = s.slice(0, s.search(/\r?\n|$/));
  const count = (ch) => firstLine.split(ch).length - 1;
  const sep = count(',') >= count(';') && count(',') >= count('\t') ? ',' : count(';') >= count('\t') ? ';' : '\t';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
      if (rows.length > MAX_ROWS + 1) throw badRequest('SHEET_TOO_LARGE', `A sheet can have at most ${MAX_ROWS} question rows`);
    } else cell += ch;
  }
  if (quoted) throw invalid('The CSV file has an unclosed quote');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Rows of an uploaded .xlsx or .csv (by content: an .xlsx starts with the ZIP signature). */
function readSheet(buf, sheetName, isHeader = null) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw badRequest('FILE_REQUIRED', 'Choose the question sheet (.xlsx or .csv) in the form field "file"');
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return readXlsx(buf, sheetName, isHeader);
  const text = buf.toString('utf8');
  if (text.includes('\u0000')) throw invalid();
  return readCsv(text);
}

module.exports = { readSheet, readXlsx, readCsv, MAX_ROWS };
