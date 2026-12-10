/* Minimal FCS writer, used to generate synthetic files for the parser tests
 * and the demo data set.
 *
 * FC.fcs.write({
 *   version: '3.1' | '3.0' | '2.0',
 *   datatype: 'F' | 'D' | 'I',
 *   byteOrder: 'little' | 'big',
 *   channels: [{ name, label?, bits?, range?, ampl? }],   // ampl e.g. '4,1'
 *   data: [column0, column1, ...],      // numbers, one array per channel
 *   text: { KEY: value },               // extra keywords (override defaults)
 *   delimiter: '/',
 *   textStart: 256,                     // byte where TEXT begins
 *   headerDataZero: false,              // write 0 for DATA offsets in HEADER
 *   next: Uint8Array                    // optional following data set ($NEXTDATA)
 * }) -> Uint8Array
 */
(function (FC) {
  'use strict';

  const PAD = 12; // fixed width of offset keywords, so TEXT length does not depend on their values

  function pad(n) { return String(n).padStart(PAD, '0'); }

  function write(opts) {
    const version = opts.version || '3.1';
    const datatype = opts.datatype || 'F';
    const little = opts.byteOrder !== 'big';
    const channels = opts.channels;
    const data = opts.data;
    const nEvents = data.length ? data[0].length : 0;
    const delim = opts.delimiter || '/';
    const textStart = opts.textStart || 256;

    const bits = channels.map((c) => (datatype === 'F' ? 32 : datatype === 'D' ? 64 : c.bits || 16));
    const widths = bits.map((b) => b / 8);
    const bytesPerEvent = widths.reduce((a, b) => a + b, 0);

    // ---- DATA ----
    const dataBytes = new Uint8Array(nEvents * bytesPerEvent);
    const dv = new DataView(dataBytes.buffer);
    let off = 0;
    for (let e = 0; e < nEvents; e++) {
      for (let p = 0; p < channels.length; p++) {
        const v = data[p][e];
        if (datatype === 'F') dv.setFloat32(off, v, little);
        else if (datatype === 'D') dv.setFloat64(off, v, little);
        else {
          const iv = Math.round(v);
          switch (bits[p]) {
            case 8: dv.setUint8(off, iv); break;
            case 16: dv.setUint16(off, iv, little); break;
            case 24: {
              const b = [iv & 255, (iv >>> 8) & 255, (iv >>> 16) & 255];
              if (!little) b.reverse();
              dv.setUint8(off, b[0]); dv.setUint8(off + 1, b[1]); dv.setUint8(off + 2, b[2]);
              break;
            }
            case 32: dv.setUint32(off, iv >>> 0, little); break;
            case 64: dv.setBigUint64(off, BigInt(iv), little); break;
            default: throw new Error('writer: unsupported bit width ' + bits[p]);
          }
        }
        off += widths[p];
      }
    }

    // ---- TEXT (rendered twice: once to measure, once with real offsets) ----
    function render(offsets) {
      const kw = [];
      kw.push(['$BYTEORD', little ? '1,2,3,4' : '4,3,2,1']);
      kw.push(['$DATATYPE', datatype]);
      kw.push(['$MODE', 'L']);
      kw.push(['$NEXTDATA', pad(offsets.next)]);
      kw.push(['$PAR', String(channels.length)]);
      kw.push(['$TOT', String(nEvents)]);
      if (version !== '2.0') {
        kw.push(['$BEGINANALYSIS', pad(0)], ['$ENDANALYSIS', pad(0)]);
        kw.push(['$BEGINSTEXT', pad(0)], ['$ENDSTEXT', pad(0)]);
        kw.push(['$BEGINDATA', pad(offsets.dataStart)], ['$ENDDATA', pad(offsets.dataEnd)]);
      }
      channels.forEach((c, i) => {
        const p = i + 1;
        kw.push(['$P' + p + 'N', c.name]);
        if (c.label) kw.push(['$P' + p + 'S', c.label]);
        kw.push(['$P' + p + 'B', String(bits[i])]);
        kw.push(['$P' + p + 'R', String(c.range !== undefined ? c.range : 262144)]);
        kw.push(['$P' + p + 'E', c.ampl || '0,0']);
      });
      const extra = opts.text || {};
      for (const k in extra) {
        const idx = kw.findIndex((x) => x[0].toUpperCase() === k.toUpperCase());
        if (idx >= 0) kw[idx][1] = String(extra[k]);
        else kw.push([k, String(extra[k])]);
      }
      const esc = (s) => (s === '' ? ' ' : s.split(delim).join(delim + delim));
      let s = delim;
      for (const [k, v] of kw) s += esc(k) + delim + esc(v) + delim;
      return new TextEncoder().encode(s);
    }

    const probe = render({ next: 0, dataStart: 0, dataEnd: 0 });
    const textEnd = textStart + probe.length - 1;
    const dataStart = textEnd + 1;
    const dataEnd = dataStart + dataBytes.length - 1;
    const total = dataEnd + 1;
    const textBytes = render({ next: opts.next ? total : 0, dataStart, dataEnd });

    // ---- HEADER ----
    const field = (n) => String(n > 99999999 ? 0 : n).padStart(8, ' ');
    let header = 'FCS' + version + '    ' + field(textStart) + field(textEnd);
    header += opts.headerDataZero ? field(0) + field(0) : field(dataStart) + field(dataEnd);
    header += field(0) + field(0);
    header = header.padEnd(textStart, ' ');

    const out = new Uint8Array(total + (opts.next ? opts.next.length : 0));
    for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
    out.set(textBytes, textStart);
    out.set(dataBytes, dataStart);
    if (opts.next) out.set(opts.next, total);
    return out;
  }

  FC.fcs = Object.assign(FC.fcs || {}, { write });
})(self.FC);
