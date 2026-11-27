// Tiny but valid audio files for the music tests (no binary fixtures in the repo).

/** MP3: `frames` silent MPEG-1 Layer III frames, 128 kbit/s, 44.1 kHz (1152 samples ≈ 26.1 ms each). */
function mp3(frames = 40) {
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9064, 0);
  return Buffer.concat(Array.from({ length: frames }, () => frame));
}

const CRC_TABLE = Array.from({ length: 256 }, (_, i) => {
  let r = i << 24;
  for (let j = 0; j < 8; j++) r = r & 0x80000000 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
  return r >>> 0;
});
const oggCrc = (buf) => { let c = 0; for (const b of buf) c = ((c << 8) ^ CRC_TABLE[((c >>> 24) ^ b) & 0xff]) >>> 0; return c; };
function oggPage(type, granule, seq, packet) {
  const segs = [];
  for (let n = packet.length; ; n -= 255) { segs.push(Math.min(n, 255)); if (n < 255) break; }
  const h = Buffer.alloc(27 + segs.length);
  h.write('OggS', 0, 'ascii'); h[5] = type;
  h.writeBigUInt64LE(BigInt(granule), 6); h.writeUInt32LE(1, 14); h.writeUInt32LE(seq, 18);
  h[26] = segs.length; segs.forEach((s, i) => { h[27 + i] = s; });
  const page = Buffer.concat([h, packet]);
  page.writeUInt32LE(oggCrc(page), 22);
  return page;
}
/** OGG (Opus): header pages + one audio page whose granule position says `seconds` of 48 kHz audio. */
function ogg(seconds = 2) {
  const head = Buffer.alloc(19); head.write('OpusHead', 0, 'ascii'); head[8] = 1; head[9] = 2; head.writeUInt32LE(48000, 12);
  const vendor = 'test';
  const tags = Buffer.alloc(8 + 4 + vendor.length + 4); tags.write('OpusTags', 0, 'ascii'); tags.writeUInt32LE(vendor.length, 8); tags.write(vendor, 12, 'ascii');
  return Buffer.concat([oggPage(2, 0, 0, head), oggPage(0, 0, 1, tags), oggPage(4, seconds * 48000, 2, Buffer.from([0xfc, 0xff, 0xfe]))]);
}

const box = (type, ...parts) => { const body = Buffer.concat(parts); const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length, 0); h.write(type, 4, 'ascii'); return Buffer.concat([h, body]); };
/** M4A: ftyp + moov/mvhd saying `seconds` long (timescale 1000). */
function m4a(seconds = 3) {
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(seconds * 1000, 16); mvhd.writeUInt32BE(0x00010000, 20); mvhd.writeUInt16BE(0x0100, 24);
  return Buffer.concat([box('ftyp', Buffer.from('M4A '), Buffer.from([0, 0, 2, 0]), Buffer.from('M4A isommp42')), box('moov', box('mvhd', mvhd))]);
}

module.exports = { mp3, ogg, m4a };
