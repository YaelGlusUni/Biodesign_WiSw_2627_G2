/* Minimal ZIP writer (no compression, "stored"), enough to bundle the export
 * files into one download. Opens in Windows Explorer, macOS Finder, 7-Zip.
 *
 *   const blob = FC.zip.create([{ name: 'a.csv', data: 'text' | Uint8Array }, ...], date);
 *   FC.zip.crc32(bytes)
 */
(function (FC) {
  'use strict';

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function dosTime(d) {
    return {
      time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    };
  }

  /** files: [{ name, data: string | Uint8Array }] -> Uint8Array of the ZIP file */
  function build(files, date) {
    const enc = new TextEncoder();
    const dt = dosTime(date || new Date());
    const entries = files.map((f) => {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      return { name, data, crc: crc32(data) };
    });
    let size = 22;
    for (const e of entries) size += 30 + e.name.length + e.data.length + 46 + e.name.length;
    const out = new Uint8Array(size);
    const v = new DataView(out.buffer);
    let p = 0;
    const FLAG_UTF8 = 0x0800;
    for (const e of entries) {
      e.offset = p;
      v.setUint32(p, 0x04034b50, true); v.setUint16(p + 4, 20, true); v.setUint16(p + 6, FLAG_UTF8, true);
      v.setUint16(p + 8, 0, true); v.setUint16(p + 10, dt.time, true); v.setUint16(p + 12, dt.date, true);
      v.setUint32(p + 14, e.crc, true); v.setUint32(p + 18, e.data.length, true); v.setUint32(p + 22, e.data.length, true);
      v.setUint16(p + 26, e.name.length, true); v.setUint16(p + 28, 0, true);
      out.set(e.name, p + 30);
      out.set(e.data, p + 30 + e.name.length);
      p += 30 + e.name.length + e.data.length;
    }
    const cdStart = p;
    for (const e of entries) {
      v.setUint32(p, 0x02014b50, true); v.setUint16(p + 4, 20, true); v.setUint16(p + 6, 20, true);
      v.setUint16(p + 8, FLAG_UTF8, true); v.setUint16(p + 10, 0, true); v.setUint16(p + 12, dt.time, true); v.setUint16(p + 14, dt.date, true);
      v.setUint32(p + 16, e.crc, true); v.setUint32(p + 20, e.data.length, true); v.setUint32(p + 24, e.data.length, true);
      v.setUint16(p + 28, e.name.length, true); v.setUint16(p + 30, 0, true); v.setUint16(p + 32, 0, true);
      v.setUint16(p + 34, 0, true); v.setUint16(p + 36, 0, true); v.setUint32(p + 38, 0, true); v.setUint32(p + 42, e.offset, true);
      out.set(e.name, p + 46);
      p += 46 + e.name.length;
    }
    v.setUint32(p, 0x06054b50, true); v.setUint16(p + 4, 0, true); v.setUint16(p + 6, 0, true);
    v.setUint16(p + 8, entries.length, true); v.setUint16(p + 10, entries.length, true);
    v.setUint32(p + 12, p - cdStart, true); v.setUint32(p + 16, cdStart, true); v.setUint16(p + 20, 0, true);
    if (p + 22 > 0xffffffff) throw new Error('The export is too large for one ZIP file.');
    return out;
  }

  /** Read the entries of a stored ZIP back (used by the tests). */
  function read(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dec = new TextDecoder();
    const files = [];
    let p = 0;
    while (p + 4 <= bytes.length && v.getUint32(p, true) === 0x04034b50) {
      const size = v.getUint32(p + 18, true), nlen = v.getUint16(p + 26, true), xlen = v.getUint16(p + 28, true);
      const name = dec.decode(bytes.subarray(p + 30, p + 30 + nlen));
      const data = bytes.subarray(p + 30 + nlen + xlen, p + 30 + nlen + xlen + size);
      files.push({ name, data, crc: v.getUint32(p + 14, true) });
      p += 30 + nlen + xlen + size;
    }
    return files;
  }

  FC.zip = { build, read, crc32, create: (files, date) => new Blob([build(files, date)], { type: 'application/zip' }) };
})(self.FC);
