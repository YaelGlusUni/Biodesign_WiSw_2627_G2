/* FCS 2.0 / 3.0 / 3.1 parser.
 *
 * FC.fcs.parse(arrayBufferOrUint8Array) -> {
 *   version, text, channels[], nEvents, data[] (one Float32Array per channel),
 *   datatype, littleEndian, warnings[], fil, sampleName
 * }
 * Throws FC.fcs.FCSParseError with a readable message on failure.
 * FC.fcs.safeParse(...) never throws: returns {ok:true, result} or {ok:false, error}.
 *
 * Supported: HEADER/TEXT/DATA segments, supplemental TEXT, both byte orders,
 * $DATATYPE I (8/16/24/32/64 bit, per-channel widths), F and D, $PnR bit
 * masking for integers, $PnE log amplification for integers, $PnN/$PnS names.
 * Multiple data sets ($NEXTDATA): the first is read, with a warning.
 */
(function (FC) {
  'use strict';

  class FCSParseError extends Error {
    constructor(message) {
      super(message);
      this.name = 'FCSParseError';
    }
  }

  const HEADER_LENGTH = 58;
  const KNOWN_VERSIONS = ['2.0', '3.0', '3.1'];

  function fail(msg) { throw new FCSParseError(msg); }

  /** Integer from a keyword value; NaN when missing or malformed. */
  function toInt(v) {
    if (v === undefined || v === null) return NaN;
    const s = String(v).trim();
    return /^[+-]?\d+$/.test(s) ? parseInt(s, 10) : NaN;
  }

  function toFloat(v) {
    if (v === undefined || v === null) return NaN;
    const x = parseFloat(String(v).trim());
    return Number.isFinite(x) ? x : NaN;
  }

  function ascii(bytes, start, end) {
    let s = '';
    for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function parseHeader(bytes) {
    if (bytes.length < HEADER_LENGTH) {
      fail('File is too short to be an FCS file (' + bytes.length + ' bytes).');
    }
    const magic = ascii(bytes, 0, 6);
    if (!/^FCS\d\.\d$/.test(magic)) {
      fail('Not an FCS file: it should start with "FCS3.1", "FCS3.0" or "FCS2.0", but starts with "' +
        magic.replace(/[^\x20-\x7e]/g, '?') + '".');
    }
    const field = (i) => {
      const s = ascii(bytes, 10 + 8 * i, 18 + 8 * i).trim();
      if (s === '') return 0;
      const n = toInt(s);
      if (Number.isNaN(n)) fail('Malformed offset "' + s + '" in the FCS HEADER.');
      return n;
    };
    return {
      version: magic.slice(3),
      textStart: field(0), textEnd: field(1),
      dataStart: field(2), dataEnd: field(3),
    };
  }

  function decodeText(bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      return new TextDecoder('latin1').decode(bytes); // FCS 2.0/3.0 files from older software
    }
  }

  /** Parse a TEXT segment string into {UPPERCASE_KEY: value}. A doubled
   * delimiter inside a key or value stands for one literal delimiter. */
  function parseTextSegment(str, warnings) {
    const delim = str[0];
    if (!delim) fail('The TEXT segment is empty.');
    // Drop padding after the last delimiter (NULs, spaces, line breaks), but
    // never the delimiter itself (some files use a whitespace delimiter).
    let end = str.length;
    while (end > 1) {
      const c = str[end - 1];
      if (c === delim || (c !== '\0' && c !== ' ' && c !== '\r' && c !== '\n')) break;
      end--;
    }
    str = str.slice(0, end);
    const tokens = [];
    let cur = '';
    let i = 1;
    const n = str.length;
    while (i < n) {
      const c = str[i];
      if (c === delim) {
        if (i + 1 < n && str[i + 1] === delim) { cur += delim; i += 2; continue; }
        tokens.push(cur);
        cur = '';
        i++;
      } else {
        cur += c;
        i++;
      }
    }
    if (cur.trim() !== '') tokens.push(cur); // missing final delimiter
    if (tokens.length % 2 === 1) {
      warnings.push('The TEXT segment has an odd number of entries; the last one ("' +
        tokens[tokens.length - 1].slice(0, 30) + '") was ignored.');
    }
    const text = {};
    for (let k = 0; k + 1 < tokens.length; k += 2) {
      const key = tokens[k].trim().toUpperCase();
      if (key) text[key] = tokens[k + 1].trim();
    }
    return text;
  }

  /** true = little endian, false = big endian. */
  function parseByteOrder(s) {
    if (!s) fail('Keyword $BYTEORD (byte order) is missing.');
    const parts = String(s).split(',').map((x) => toInt(x));
    if (parts.some(Number.isNaN)) fail('Malformed $BYTEORD "' + s + '".');
    if (parts.every((v, i) => v === i + 1)) return true;
    if (parts.every((v, i) => v === parts.length - i)) return false;
    fail('Unsupported byte order $BYTEORD=' + s + ' (only little- or big-endian data can be read).');
  }

  function makeReader(datatype, bits, little) {
    if (datatype === 'F') return (dv, o) => dv.getFloat32(o, little);
    if (datatype === 'D') return (dv, o) => dv.getFloat64(o, little);
    switch (bits) {
      case 8: return (dv, o) => dv.getUint8(o);
      case 16: return (dv, o) => dv.getUint16(o, little);
      case 24: return little
        ? (dv, o) => dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getUint8(o + 2) << 16)
        : (dv, o) => (dv.getUint8(o) << 16) | (dv.getUint8(o + 1) << 8) | dv.getUint8(o + 2);
      case 32: return (dv, o) => dv.getUint32(o, little);
      case 64: return (dv, o) => Number(dv.getBigUint64(o, little));
      default: fail('Integer bit width $PnB=' + bits + ' is not supported (supported: 8, 16, 24, 32, 64).');
    }
  }

  function parse(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const warnings = [];
    const hdr = parseHeader(bytes);

    if (KNOWN_VERSIONS.indexOf(hdr.version) < 0) {
      warnings.push('FCS version ' + hdr.version + ' is not one of 2.0/3.0/3.1; reading it like FCS 3.1.');
    }

    // ---- TEXT ----
    if (!(hdr.textStart > 0) || hdr.textEnd < hdr.textStart) {
      fail('The HEADER does not give a valid TEXT segment position.');
    }
    if (hdr.textEnd >= bytes.length) {
      fail('The file is truncated: the TEXT segment ends at byte ' + hdr.textEnd +
        ' but the file has only ' + bytes.length + ' bytes.');
    }
    const text = parseTextSegment(decodeText(bytes.subarray(hdr.textStart, hdr.textEnd + 1)), warnings);

    const sBegin = toInt(text.$BEGINSTEXT);
    const sEnd = toInt(text.$ENDSTEXT);
    if (sBegin > 0 && sEnd > sBegin && sBegin !== hdr.textStart) {
      if (sEnd < bytes.length) {
        try {
          const sup = parseTextSegment(decodeText(bytes.subarray(sBegin, sEnd + 1)), warnings);
          for (const k in sup) if (!(k in text)) text[k] = sup[k];
        } catch (e) {
          warnings.push('The supplemental TEXT segment could not be read and was ignored.');
        }
      } else {
        warnings.push('The supplemental TEXT segment lies outside the file and was ignored.');
      }
    }

    // ---- data description ----
    const mode = (text.$MODE || 'L').toUpperCase();
    if (mode !== 'L') {
      fail('$MODE=' + mode + ' (histogram data) is not supported; only list-mode files can be analysed.');
    }
    const nPar = toInt(text.$PAR);
    if (!(nPar > 0)) fail('Keyword $PAR (number of channels) is missing or invalid.');
    if (nPar > 5000) fail('Keyword $PAR says the file has ' + nPar + ' channels, which is not plausible.');

    const datatype = (text.$DATATYPE || '').toUpperCase();
    if (datatype === 'A') fail('ASCII data ($DATATYPE=A) is not supported.');
    if (['I', 'F', 'D'].indexOf(datatype) < 0) {
      fail('Unknown or missing $DATATYPE "' + (text.$DATATYPE || '') + '" (expected I, F or D).');
    }
    const little = parseByteOrder(text.$BYTEORD);

    const channels = [];
    let ignoredFloatAmp = false;
    for (let p = 1; p <= nPar; p++) {
      const name = (text['$P' + p + 'N'] || 'P' + p).trim();
      const label = (text['$P' + p + 'S'] || '').trim();
      let bits = toInt(text['$P' + p + 'B']);
      const expected = datatype === 'F' ? 32 : datatype === 'D' ? 64 : null;
      if (expected !== null) {
        if (bits !== expected) {
          if (!Number.isNaN(bits)) {
            warnings.push('$P' + p + 'B=' + bits + ' does not match $DATATYPE=' + datatype + '; using ' + expected + ' bits.');
          }
          bits = expected;
        }
      } else if (Number.isNaN(bits)) {
        fail('Keyword $P' + p + 'B (bit width of channel ' + p + ') is missing or invalid.');
      } else if ([8, 16, 24, 32, 64].indexOf(bits) < 0) {
        fail('Integer bit width $P' + p + 'B=' + bits + ' is not supported (supported: 8, 16, 24, 32, 64).');
      }
      const range = toFloat(text['$P' + p + 'R']);
      let f1 = 0, f2 = 0;
      const ampStr = text['$P' + p + 'E'];
      if (ampStr) {
        const parts = ampStr.split(',');
        f1 = toFloat(parts[0]) || 0;
        f2 = toFloat(parts[1]) || 0;
      }
      let logDecades = 0, logOffset = 0;
      if (f1 > 0) {
        if (datatype === 'I') {
          logDecades = f1;
          logOffset = f2 > 0 ? f2 : 1; // "4,0" is a common FCS 2.0 quirk meaning offset 1
        } else {
          ignoredFloatAmp = true;
        }
      }
      channels.push({
        index: p - 1, name, label, bits,
        range: Number.isNaN(range) ? null : range,
        ampl: [f1, f2], logDecades, logOffset,
      });
    }
    if (ignoredFloatAmp) {
      warnings.push('$PnE log amplification is set for floating-point data; it was ignored (values are already linear).');
    }

    const bytesPerEvent = channels.reduce((s, c) => s + c.bits / 8, 0);

    // ---- DATA position ----
    let dataStart = hdr.dataStart;
    let dataEnd = hdr.dataEnd;
    if (!(dataStart > 0) || !(dataEnd > 0)) {
      dataStart = toInt(text.$BEGINDATA);
      dataEnd = toInt(text.$ENDDATA);
    }
    if (!(dataStart > 0)) fail('The position of the DATA segment could not be found.');
    const dataMissing = 'The file is truncated: the DATA segment should start at byte ' + dataStart +
      ' but the file has only ' + bytes.length + ' bytes.';
    if (dataStart > bytes.length) fail(dataMissing);

    let nEvents = toInt(text.$TOT);
    const segLen = dataEnd >= dataStart ? dataEnd - dataStart + 1 : NaN;
    if (!(nEvents >= 0)) {
      if (Number.isNaN(segLen)) fail('Neither $TOT (event count) nor a valid DATA end position is given.');
      nEvents = Math.floor(segLen / bytesPerEvent);
      warnings.push('Keyword $TOT is missing; the event count (' + nEvents + ') was computed from the DATA size.');
    }
    const available = Math.max(0, Math.floor((bytes.length - dataStart) / bytesPerEvent));
    if (nEvents > 0 && available === 0) fail(dataMissing);
    if (nEvents > available) {
      warnings.push('The file appears truncated: $TOT says ' + nEvents + ' events, but only ' +
        available + ' complete events are present. Reading ' + available + '.');
      nEvents = available;
    } else if (!Number.isNaN(segLen) && Math.abs(segLen - nEvents * bytesPerEvent) > 1) {
      warnings.push('The DATA segment size (' + segLen + ' bytes) does not match $TOT × event size (' +
        nEvents * bytesPerEvent + ' bytes); $TOT was used.');
    }
    if (nEvents === 0) warnings.push('The file contains no events.');

    // ---- read events (stored event by event: e1p1 e1p2 ... e2p1 ...) ----
    const data = channels.map(() => new Float32Array(nEvents));
    if (nEvents > 0) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset + dataStart, nEvents * bytesPerEvent);
      const readers = channels.map((c) => makeReader(datatype, c.bits, little));
      const widths = channels.map((c) => c.bits / 8);
      const masks = channels.map((c) => {
        if (datatype !== 'I' || !(c.range > 0)) return 0;
        const need = Math.ceil(Math.log2(c.range));
        return need < c.bits && need > 0 ? need : 0; // number of bits to keep, 0 = no masking
      });
      let masked = 0;
      let off = 0;
      const np = channels.length;
      for (let e = 0; e < nEvents; e++) {
        for (let p = 0; p < np; p++) {
          let v = readers[p](dv, off);
          off += widths[p];
          const mb = masks[p];
          if (mb) {
            const m = mb <= 31 ? ((v & ((1 << mb) - 1)) >>> 0) : v % Math.pow(2, mb);
            if (m !== v) { masked++; v = m; }
          }
          data[p][e] = v;
        }
      }
      if (masked > 0) {
        warnings.push(masked + ' integer value(s) had bits above $PnR set; they were masked as the FCS standard requires.');
      }
      for (let p = 0; p < np; p++) {
        const c = channels[p];
        if (c.logDecades > 0) {
          const r = c.range > 0 ? c.range : Math.pow(2, c.bits);
          const col = data[p];
          const k = c.logDecades / r;
          for (let e = 0; e < nEvents; e++) col[e] = c.logOffset * Math.pow(10, k * col[e]);
        }
      }
    }

    const next = toInt(text.$NEXTDATA);
    if (next > 0) {
      warnings.push('This file contains more than one data set ($NEXTDATA). Only the first data set was read.');
    }

    const fil = text.$FIL || '';
    const sampleName = text['TUBE NAME'] || text['$SMNO'] || text['SAMPLE ID'] || text['$SRC'] || fil || '';

    return {
      version: hdr.version, text, channels, nEvents, data,
      datatype, littleEndian: little, warnings, fil, sampleName,
    };
  }

  /** Never throws. Unexpected internal errors are reported as parse errors. */
  function safeParse(input) {
    try {
      return { ok: true, result: parse(input) };
    } catch (e) {
      if (e instanceof FCSParseError) return { ok: false, error: e.message };
      return { ok: false, error: 'Could not read the file (' + (e && e.message ? e.message : String(e)) + ').' };
    }
  }

  FC.fcs = Object.assign(FC.fcs || {}, { parse, safeParse, FCSParseError, _parseTextSegment: parseTextSegment });
})(self.FC);
