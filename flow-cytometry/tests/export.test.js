/* Tests for the ZIP writer (src/core/zip.js) and the export tables (src/core/export.js). */
(function () {
  'use strict';
  const X = FC.exporter;

  suite('Export: ZIP and CSV');

  test('CRC-32 of a known string', () => {
    assert.equal(FC.zip.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  });

  test('ZIP round trip: names (UTF-8), contents and CRCs', () => {
    const bin = new Uint8Array([0, 1, 2, 255, 128]);
    const bytes = FC.zip.build([{ name: 'dir/a.csv', data: 'x,y\r\n1,2\r\n' }, { name: 'plots/µ-GFP.png', data: bin }], new Date(2026, 11, 10, 16, 30));
    const files = FC.zip.read(bytes);
    assert.equal(files.length, 2);
    assert.equal(files[0].name, 'dir/a.csv');
    assert.equal(new TextDecoder().decode(files[0].data), 'x,y\r\n1,2\r\n');
    assert.equal(files[1].name, 'plots/µ-GFP.png');
    assert.equal(Array.from(files[1].data).join(','), '0,1,2,255,128');
    for (const f of files) assert.equal(f.crc, FC.zip.crc32(f.data));
    // end-of-central-directory record with 2 entries
    const v = new DataView(bytes.buffer);
    const e = bytes.length - 22;
    assert.equal(v.getUint32(e, true), 0x06054b50);
    assert.equal(v.getUint16(e + 10, true), 2);
  });

  test('numbers: 7 significant digits, decimal comma for German Excel', () => {
    assert.equal(X.num(25369.12345678), '25369.12');
    assert.equal(X.num(0.5, X.FORMATS.de), '0,5');
    assert.equal(X.num(12), '12');
    assert.equal(X.num(null), '');
    assert.equal(X.num(NaN), '');
    assert.equal(X.num(Math.fround(123.456)), '123.456');
  });

  // a small result object as made by the Results step
  function fakeResults() {
    const val = (median, extra) => Object.assign({ n: 9000, median, gMean: median * 0.9, nNonPositive: 0, rCV: 0.4, p1587: median * 0.6, p8413: median * 1.4, corrected: median - 100, pctPositive: 95, nAbove: 8550, mean: median * 1.1, sd: median * 0.5, cv: 0.5 / 1.1, cv2: (0.5 / 1.1) ** 2, fano: (median * 0.25) / 1.1, cv2Corrected: 0.2 }, extra || {});
    const sample = (id, name, construct, rep, median) => ({ id, name, fileName: name + '.fcs', construct, replicate: rep, role: 'sample', fluor: 'GFP', group: construct || name,
      total: 12000, gateCounts: { p1: 10000, p2: 9000 }, popN: 9000, problems: [], values: { GFP: val(median) } });
    const ctrl = { id: 'c', name: 'WT', fileName: 'WT.fcs', construct: '', replicate: '', role: 'control', fluor: 'control', group: 'WT',
      total: 12000, gateCounts: { p1: 10000, p2: 9000 }, popN: 9000, problems: [], values: { GFP: val(100, { corrected: 0, pctPositive: 1 }) } };
    const samples = [sample('a', 'A1', 'pA', 1, 1100), sample('b', 'A2', 'pA', 2, 900), sample('x', 'B1', '', '', 400), ctrl];
    const ms = (l) => FC.stats.meanSD(l);
    const grp = (k, list) => ({ construct: k, samples: list, median: ms(list.map((s) => s.values.GFP.median)), corrected: ms(list.map((s) => s.values.GFP.corrected)),
      pctPositive: ms(list.map((s) => s.values.GFP.pctPositive)), rCV: ms(list.map((s) => s.values.GFP.rCV)) });
    return {
      pop: 'p2', popName: 'Singlets', chain: [{ id: 'p1', name: 'Cells' }, { id: 'p2', name: 'Singlets' }],
      channels: { GFP: 'FITC-A', RFP: null }, usedFluors: ['GFP'], options: { subtract: true, positive: false },
      ctrl: { GFP: { median: 100, p99: 300, n: 9000 } }, nControls: 1, samples,
      constructs: { GFP: [grp('pA', samples.slice(0, 2)), grp('B1', [samples[2]])] }, hist: {}, warnings: [],
    };
  }

  test('per-sample table: header, controls first, gate counts, corrected and relative values', () => {
    const rows = X.sampleTable(fakeResults(), { GFP: { name: 'pA', base: 900 } });
    const head = rows[0];
    const col = (r, k) => r[head.indexOf(k)];
    assert.ok(head.indexOf('events_Cells') > 0 && head.indexOf('events_Singlets') > 0);
    assert.ok(head.indexOf('median_minus_autofluorescence') > 0);
    assert.ok(head.indexOf('percent_positive') < 0, 'no % positive column when the option is off');
    assert.equal(rows.length, 5);
    assert.equal(col(rows[1], 'role'), 'control');
    assert.equal(rows.slice(1).map((r) => col(r, 'sample')).join(','), 'WT,B1,A1,A2', 'control first, then by strain / construct');
    const a1 = rows.find((r) => col(r, 'sample') === 'A1');
    assert.equal(col(a1, 'events_Cells'), 10000);
    assert.equal(col(a1, 'median_minus_autofluorescence'), 1000);
    assert.close(col(a1, 'relative_to_reference'), 1000 / 900, 1e-12);
    assert.equal(col(rows[1], 'relative_to_reference'), null, 'the control is not normalized');
    assert.close(col(a1, 'robust_cv_percent'), 40, 1e-9);
  });

  test('per-construct table: mean, SD and replicate names; CSV in German format', () => {
    const rows = X.constructTable(fakeResults(), {});
    assert.equal(rows.length, 3);
    const head = rows[0];
    const pA = rows.find((r) => r[3] === 'pA');
    assert.equal(pA[head.indexOf('n_replicates')], 2);
    assert.equal(pA[head.indexOf('median_mean')], 1000);
    assert.close(pA[head.indexOf('median_sd')], Math.sqrt(20000), 1e-9);
    assert.equal(pA[head.indexOf('replicates')], 'A1 | A2');
    const csv = X.toCSV(rows, X.FORMATS.de);
    assert.equal(csv.charCodeAt(0), 0xfeff, 'BOM for Excel');
    const line = csv.split('\r\n').find((l) => l.indexOf('pA') >= 0);
    assert.ok(line.indexOf(';141,4214;') >= 0, line);
  });

  test('Excel results sheet: gates with count and %, median, median − background and noise per channel', () => {
    const d = fakeResults();
    d.allGates = [{ id: 'p1', name: 'Cells', parent: 'root' }, { id: 'p2', name: 'Singlets', parent: 'p1' }, { id: 'p3', name: 'Big', parent: 'p1' }];
    d.measured = ['GFP'];
    for (const s of d.samples) s.gateCounts.p3 = 2500;
    const rows = X.summaryTable(d);
    const head = rows[0];
    assert.equal(head.join('|'), 'Sample|Strain / construct|Replicate|Role|Reporter|All events|Cells (events)|Cells (% of parent)|Singlets (events)|Singlets (% of parent)|Big (events)|Big (% of parent)|GFP median (a.u.)|GFP median − background|GFP noise (CV²)');
    assert.equal(rows.length, 5);
    const a1 = rows.find((r) => r[0] === 'A1');
    assert.equal(a1[head.indexOf('Big (events)')], 2500);
    assert.close(a1[head.indexOf('Big (% of parent)')], 25, 1e-9);
    assert.close(a1[head.indexOf('Singlets (% of parent)')], 90, 1e-9);
    assert.equal(a1[head.indexOf('GFP median (a.u.)')], 1100);
    assert.equal(a1[head.indexOf('GFP median − background')], 1000);
    // without a control there is no background column
    d.ctrl = null;
    assert.ok(X.summaryTable(d)[0].indexOf('GFP median − background') < 0);
    const c = X.constructSummary(fakeResults());
    const pA = c.find((r) => r[1] === 'pA');
    assert.equal(c[0].length, pA.length);
    assert.equal(pA[c[0].indexOf('Median: mean')], 1000);
    assert.equal(pA[c[0].indexOf('Replicates (n)')], 2);
    const g = X.gateCountTable(d);
    assert.equal(g.length, 1 + 4 * 4, 'All events + 3 gates per sample');
  });

  test('xlsx workbook: valid parts, numbers as numbers, text escaped, frozen header', () => {
    const bytes = FC.xlsx.build([{ name: 'Summary', header: true, rows: [['Sample', 'Median'], ['A<1> & "B"', 1234.5], ['C', null]] }, { name: 'a/b:c', rows: [['x']] }]);
    const files = FC.zip.read(bytes);
    const names = files.map((f) => f.name);
    for (const n of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(names.indexOf(n) >= 0, n);
    const text = (n) => new TextDecoder().decode(files.find((f) => f.name === n).data);
    const parse = (t) => new DOMParser().parseFromString(t, 'application/xml');
    for (const f of files) assert.equal(parse(text(f.name)).getElementsByTagName('parsererror').length, 0, 'well-formed ' + f.name);
    const sh = text('xl/worksheets/sheet1.xml');
    assert.ok(sh.indexOf('<c r="B2"><v>1234.5</v></c>') >= 0, 'number cell');
    assert.ok(sh.indexOf('A&lt;1&gt; &amp; &quot;B&quot;') >= 0, 'escaped text');
    assert.ok(sh.indexOf('state="frozen"') >= 0);
    assert.ok(text('xl/workbook.xml').indexOf('name="a-b-c"') >= 0, 'sheet name cleaned');
    assert.equal(FC.xlsx.colName(0) + FC.xlsx.colName(25) + FC.xlsx.colName(26) + FC.xlsx.colName(701), 'AZAAZZ');
  });

  test('palettes: viridis ends, qualitative cycling, all palettes give n colours', () => {
    const P = FC.palettes;
    assert.equal(P.at('viridis', 0), '#440154');
    assert.equal(P.at('viridis', 1), '#fde725');
    assert.equal(P.colors('tab10', 12)[10], '#1f77b4');
    for (const p of P.LIST) {
      const c = P.colors(p.key, 5);
      assert.equal(c.length, 5, p.key);
      assert.ok(c.every((x) => /^#[0-9a-f]{6}$/.test(x)), p.key + ' ' + c.join(','));
    }
    assert.ok(P.LIST.length >= 10);
  });

  test('events CSV: one row per event, one column per channel', () => {
    const csv = X.eventsCSV(['FSC-A', 'GFP'], [new Float32Array([1.5, 2]), new Float32Array([-3, 1000.25])], 2);
    assert.equal(csv.slice(1), 'FSC-A,GFP\r\n1.5,-3\r\n2,1000.25\r\n');
  });
})();
