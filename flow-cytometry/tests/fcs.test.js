/* Tests for src/fcs/parser.js, using synthetic files from src/fcs/writer.js. */
(function () {
  'use strict';
  const { parse, safeParse, write, FCSParseError } = FC.fcs;

  // Values exactly representable in float32, including negatives and zero.
  const FLOAT_VALUES = [
    [0, 1.5, -2.25, 1000.125, 65536, -0.5, 3.75e5],
    [10, -100.5, 0.25, 7, 123456, 2.5, -1],
  ];
  const FLOAT_CHANNELS = [
    { name: 'FSC-A', label: 'Forward scatter' },
    { name: 'FITC-A', label: 'GFP' },
  ];

  function roundTrip(opts) {
    return parse(write(opts));
  }

  // ---------------------------------------------------------------------------
  suite('FCS: floating-point data (F, D) × byte order × version');

  for (const datatype of ['F', 'D']) {
    for (const byteOrder of ['little', 'big']) {
      for (const version of ['3.0', '3.1', '2.0']) {
        test(datatype + ' / ' + byteOrder + '-endian / FCS' + version, () => {
          const r = roundTrip({ version, datatype, byteOrder, channels: FLOAT_CHANNELS, data: FLOAT_VALUES });
          assert.equal(r.version, version);
          assert.equal(r.datatype, datatype);
          assert.equal(r.littleEndian, byteOrder === 'little');
          assert.equal(r.nEvents, 7);
          assert.equal(r.channels.length, 2);
          assert.arrayClose(Array.from(r.data[0]), FLOAT_VALUES[0], 0);
          assert.arrayClose(Array.from(r.data[1]), FLOAT_VALUES[1], 0);
          assert.equal(r.warnings.length, 0, 'warnings: ' + r.warnings.join('; '));
        });
      }
    }
  }

  test('D: double values are stored as float32 (relative error < 1e-7)', () => {
    const vals = [[Math.PI, 1 / 3, 123456.789, -98765.4321]];
    const r = roundTrip({ datatype: 'D', channels: [{ name: 'X' }], data: vals });
    for (let i = 0; i < vals[0].length; i++) assert.close(r.data[0][i], vals[0][i], 1e-7);
  });

  // ---------------------------------------------------------------------------
  suite('FCS: integer data (I) × bit width × byte order');

  const INT_CASES = {
    8: [0, 1, 127, 255],
    16: [0, 1, 1023, 65535],
    24: [0, 1, 65536, 16777215],
    32: [0, 1, 70000, 4294967295],
    64: [0, 1, 4294967296, 9007199254740991],
  };
  for (const bits of [8, 16, 24, 32, 64]) {
    for (const byteOrder of ['little', 'big']) {
      test(bits + '-bit / ' + byteOrder + '-endian', () => {
        const vals = INT_CASES[bits];
        const range = Math.pow(2, bits); // no masking
        const r = roundTrip({
          datatype: 'I', byteOrder,
          channels: [{ name: 'A', bits, range }],
          data: [vals],
        });
        // Float32 storage: compare after the same rounding.
        assert.arrayClose(Array.from(r.data[0]), vals.map(Math.fround), 0);
        assert.equal(r.warnings.length, 0, 'warnings: ' + r.warnings.join('; '));
      });
    }
  }

  test('mixed bit widths per channel (16 + 32 + 8)', () => {
    const data = [[1, 2, 3], [100000, 200000, 300000], [7, 8, 9]];
    for (const byteOrder of ['little', 'big']) {
      const r = roundTrip({
        datatype: 'I', byteOrder,
        channels: [{ name: 'A', bits: 16, range: 65536 }, { name: 'B', bits: 32, range: 4294967296 }, { name: 'C', bits: 8, range: 256 }],
        data,
      });
      data.forEach((col, p) => assert.arrayClose(Array.from(r.data[p]), col, 0, byteOrder + ' ch' + p));
    }
  });

  test('$PnR masking: bits above the range are removed, with a warning', () => {
    const r = roundTrip({
      datatype: 'I', channels: [{ name: 'A', bits: 16, range: 1024 }],
      data: [[5, 1024 + 5, 1023, 4096 + 1023]],
    });
    assert.arrayClose(Array.from(r.data[0]), [5, 5, 1023, 1023], 0);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /2 integer value\(s\).*masked/);
  });

  test('$PnE log amplification "4,1": x -> 10^(4·x/R)', () => {
    const r = roundTrip({
      datatype: 'I', channels: [{ name: 'A', bits: 16, range: 1024, ampl: '4,1' }],
      data: [[0, 256, 512, 1023]],
    });
    assert.close(r.data[0][0], 1, 1e-6);
    assert.close(r.data[0][1], 10, 1e-6);
    assert.close(r.data[0][2], 100, 1e-6);
    assert.close(r.data[0][3], Math.pow(10, 4 * 1023 / 1024), 1e-6);
    assert.equal(r.channels[0].logDecades, 4);
  });

  test('$PnE "4,0" (FCS 2.0 quirk) is read as offset 1', () => {
    const r = roundTrip({
      version: '2.0', datatype: 'I', channels: [{ name: 'A', bits: 16, range: 1024, ampl: '4,0' }],
      data: [[512]],
    });
    assert.close(r.data[0][0], 100, 1e-6);
  });

  test('$PnE "2,10": offset multiplies', () => {
    const r = roundTrip({
      datatype: 'I', channels: [{ name: 'A', bits: 16, range: 1000, ampl: '2,10' }],
      data: [[500]],
    });
    assert.close(r.data[0][0], 100, 1e-6);
  });

  test('$PnE on float data is ignored with a warning', () => {
    const r = roundTrip({ datatype: 'F', channels: [{ name: 'A', ampl: '4,1' }], data: [[123.5]] });
    assert.equal(r.data[0][0], 123.5);
    assert.ok(r.warnings.some((w) => /ignored/.test(w)));
  });

  // ---------------------------------------------------------------------------
  suite('FCS: TEXT segment and metadata');

  test('$PnN and $PnS names', () => {
    const r = roundTrip({ channels: FLOAT_CHANNELS, data: FLOAT_VALUES });
    assert.equal(r.channels[0].name, 'FSC-A');
    assert.equal(r.channels[0].label, 'Forward scatter');
    assert.equal(r.channels[1].name, 'FITC-A');
    assert.equal(r.channels[1].label, 'GFP');
  });

  test('escaped delimiter inside a value ($FIL "a/b.fcs")', () => {
    const r = roundTrip({ channels: [{ name: 'A' }], data: [[1]], text: { $FIL: 'pTEF1/GFP_R1.fcs' } });
    assert.equal(r.fil, 'pTEF1/GFP_R1.fcs');
    assert.equal(r.text.$PAR, '1');
  });

  test('other delimiter ("|") and form-feed delimiter', () => {
    for (const delimiter of ['|', '\f']) {
      const r = roundTrip({ delimiter, channels: FLOAT_CHANNELS, data: FLOAT_VALUES, text: { $FIL: 'x.fcs' } });
      assert.equal(r.fil, 'x.fcs');
      assert.equal(r.channels[1].name, 'FITC-A');
    }
  });

  test('keywords are case-insensitive; sample name from TUBE NAME', () => {
    const r = roundTrip({ channels: [{ name: 'A' }], data: [[1]], text: { 'Tube Name': 'S12', $FIL: 'Specimen_001_S12.fcs' } });
    assert.equal(r.text['TUBE NAME'], 'S12');
    assert.equal(r.sampleName, 'S12');
    assert.equal(r.fil, 'Specimen_001_S12.fcs');
  });

  test('UTF-8 characters in labels (FCS 3.1)', () => {
    const r = roundTrip({ channels: [{ name: 'Y2-A', label: 'mCherry – 610/20 µ' }], data: [[1]] });
    assert.equal(r.channels[0].label, 'mCherry – 610/20 µ');
  });

  test('DATA offsets only in keywords (HEADER has 0)', () => {
    const r = roundTrip({ headerDataZero: true, channels: FLOAT_CHANNELS, data: FLOAT_VALUES });
    assert.equal(r.nEvents, 7);
    assert.arrayClose(Array.from(r.data[1]), FLOAT_VALUES[1], 0);
  });

  test('TEXT directly after a 58-byte HEADER', () => {
    const r = roundTrip({ textStart: 58, channels: FLOAT_CHANNELS, data: FLOAT_VALUES });
    assert.arrayClose(Array.from(r.data[0]), FLOAT_VALUES[0], 0);
  });

  test('$NEXTDATA: first data set is read, with a warning', () => {
    const second = write({ channels: [{ name: 'B' }], data: [[9, 9, 9]] });
    const r = parse(write({ channels: [{ name: 'A' }], data: [[1, 2]], next: second }));
    assert.equal(r.nEvents, 2);
    assert.equal(r.channels[0].name, 'A');
    assert.ok(r.warnings.some((w) => /more than one data set/.test(w)));
  });

  test('zero events is allowed (with a warning)', () => {
    const r = roundTrip({ channels: [{ name: 'A' }], data: [[]] });
    assert.equal(r.nEvents, 0);
    assert.ok(r.warnings.some((w) => /no events/.test(w)));
  });

  test('missing $TOT: count computed from DATA size', () => {
    const bytes = write({ channels: [{ name: 'A' }], data: [[1, 2, 3]], text: { $TOT: 'x' } });
    const r = parse(bytes);
    assert.equal(r.nEvents, 3);
    assert.ok(r.warnings.some((w) => /\$TOT is missing/.test(w)));
  });

  test('accepts ArrayBuffer and Uint8Array views with an offset', () => {
    const bytes = write({ channels: FLOAT_CHANNELS, data: FLOAT_VALUES });
    assert.equal(parse(bytes.buffer).nEvents, 7);
    const padded = new Uint8Array(bytes.length + 10);
    padded.set(bytes, 10);
    assert.equal(parse(padded.subarray(10)).nEvents, 7);
  });

  // ---------------------------------------------------------------------------
  suite('FCS: errors and damaged files');

  test('not an FCS file', () => {
    const bytes = new TextEncoder().encode('This is a text file, definitely not FCS data. '.repeat(3));
    assert.throws(() => parse(bytes), /Not an FCS file/);
  });

  test('file shorter than the HEADER', () => {
    assert.throws(() => parse(new TextEncoder().encode('FCS3.1')), /too short/);
  });

  test('truncated TEXT segment', () => {
    const bytes = write({ channels: FLOAT_CHANNELS, data: FLOAT_VALUES });
    assert.throws(() => parse(bytes.subarray(0, 300)), /truncated/);
  });

  test('truncated DATA: complete events are read, with a warning', () => {
    const bytes = write({ channels: FLOAT_CHANNELS, data: FLOAT_VALUES }); // 8 bytes per event
    const r = parse(bytes.subarray(0, bytes.length - 12)); // drop 1.5 events
    assert.equal(r.nEvents, 5);
    assert.arrayClose(Array.from(r.data[0]), FLOAT_VALUES[0].slice(0, 5), 0);
    assert.ok(r.warnings.some((w) => /truncated/.test(w)));
  });

  test('histogram mode ($MODE=C) is rejected', () => {
    const bytes = write({ channels: [{ name: 'A' }], data: [[1]], text: { $MODE: 'C' } });
    assert.throws(() => parse(bytes), /histogram/);
  });

  test('ASCII data ($DATATYPE=A) is rejected', () => {
    const bytes = write({ channels: [{ name: 'A' }], data: [[1]], text: { $DATATYPE: 'A' } });
    assert.throws(() => parse(bytes), /ASCII/);
  });

  test('unusual byte order 3,4,1,2 is rejected', () => {
    const bytes = write({ channels: [{ name: 'A' }], data: [[1]], text: { $BYTEORD: '3,4,1,2' } });
    assert.throws(() => parse(bytes), /byte order/);
  });

  test('byte order "1,2" / "2,1" (16-bit files) is understood', () => {
    for (const [ord, byteOrder] of [['1,2', 'little'], ['2,1', 'big']]) {
      const r = parse(write({ datatype: 'I', byteOrder, channels: [{ name: 'A', bits: 16, range: 65536 }], data: [[258]], text: { $BYTEORD: ord } }));
      assert.equal(r.data[0][0], 258, ord);
    }
  });

  test('missing $PAR is reported', () => {
    const bytes = write({ channels: [{ name: 'A' }], data: [[1]], text: { $PAR: '' } });
    assert.throws(() => parse(bytes), /\$PAR/);
  });

  test('throws FCSParseError (not a generic error)', () => {
    try { parse(new Uint8Array(10)); } catch (e) { assert.ok(e instanceof FCSParseError); return; }
    throw new Error('no error thrown');
  });

  test('robustness: random corruption never crashes safeParse', () => {
    const good = write({ datatype: 'I', channels: [{ name: 'A', bits: 16, range: 1024, ampl: '4,1' }, { name: 'B', bits: 32, range: 262144 }], data: [[1, 2, 3, 4], [5, 6, 7, 8]] });
    let seed = 12345;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let trial = 0; trial < 500; trial++) {
      const bytes = good.slice(0, 1 + Math.floor(rand() * good.length));
      const flips = Math.floor(rand() * 6);
      for (let k = 0; k < flips; k++) bytes[Math.floor(rand() * bytes.length)] = Math.floor(rand() * 256);
      const res = safeParse(bytes);
      assert.ok(res.ok === true || typeof res.error === 'string', 'trial ' + trial);
      if (!res.ok) assert.ok(!/Could not read the file \(/.test(res.error), 'unexpected internal error in trial ' + trial + ': ' + res.error);
    }
  });
})();
