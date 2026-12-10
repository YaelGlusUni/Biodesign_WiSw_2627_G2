/* Tests for src/core/csv.js and src/core/annotations.js. */
(function () {
  'use strict';
  const A = FC.annot;

  function makeRows(list) {
    return list.map(([fileName, sampleName]) => {
      const r = { fileName, sampleName, fil: fileName };
      r.ann = A.defaults(r);
      return r;
    });
  }
  function applyUpdates(rows, updates) {
    for (const u of updates) Object.assign(rows[u.index].ann, u.fields);
  }

  // Like the seminar files and like the demo data
  const REAL = () => makeRows([
    ['Samples_G2 #1-2_020.fcs', 'G2 #1-2'],
    ['Samples_G2#2-1 #2_029.fcs', 'G2#2-1 #2'],
    ['Samples_G2#3-1_011.fcs', 'G2#3-1'],
  ]);
  const DEMO = () => makeRows([
    ['Specimen_001_C1_001.fcs', 'C1'],
    ['Specimen_001_G1-1_002.fcs', 'G1-1'],
    ['Specimen_001_G1-2_003.fcs', 'G1-2'],
    ['Specimen_001_R1-1_011.fcs', 'R1-1'],
  ]);

  // ---------------------------------------------------------------------------
  suite('CSV');

  test('comma, quotes, doubled quotes, line break inside quotes', () => {
    const rows = FC.csv.parse('a,b,c\r\n"x, y","say ""hi""","two\nlines"\n');
    assert.equal(rows.length, 2);
    assert.equal(rows[1][0], 'x, y');
    assert.equal(rows[1][1], 'say "hi"');
    assert.equal(rows[1][2], 'two\nlines');
  });

  test('semicolon (German Excel) and tab are detected', () => {
    assert.equal(FC.csv.parse('a;b\n1,5;2,5')[1][0], '1,5');
    assert.equal(FC.csv.parse('a\tb\nx y\tz')[1][0], 'x y');
  });

  test('BOM and empty lines are ignored', () => {
    const rows = FC.csv.parse('﻿a,b\n\n1,2\n\n');
    assert.equal(rows.length, 2);
    assert.equal(rows[0][0], 'a');
  });

  test('stringify quotes only when needed, round-trips', () => {
    const data = [['plain', 'with, comma', 'with "quote"', ''], ['1', ' padded ', 'multi\nline', 'x']];
    const text = FC.csv.stringify(data);
    assert.ok(text.startsWith('plain,"with, comma","with ""quote""",\r\n'));
    const back = FC.csv.parse(text);
    assert.equal(back[1][2], 'multi\nline');
    assert.equal(back[0][1], 'with, comma');
  });

  // ---------------------------------------------------------------------------
  suite('Annotations: defaults and normalisation');

  test('default display name = sample name from the file, else file name without .fcs', () => {
    assert.equal(A.defaults({ fileName: 'x.fcs', sampleName: 'G2 #1-2' }).displayName, 'G2 #1-2');
    assert.equal(A.defaults({ fileName: 'tube7.fcs', sampleName: '' }).displayName, 'tube7');
  });

  test('fluorophore names', () => {
    const cases = { GFP: 'GFP', yEGFP: 'GFP', mNeonGreen: 'GFP', green: 'GFP', mCherry: 'RFP', RFP: 'RFP', mScarlet: 'RFP', tdTomato: 'RFP', none: 'none', '-': 'none', WT: 'none', '': '', xyz: '' };
    for (const k in cases) assert.equal(A.normFluor(k), cases[k], k);
  });

  test('role names', () => {
    assert.equal(A.normRole('non-fluorescent control'), 'control');
    assert.equal(A.normRole('Control'), 'control');
    assert.equal(A.normRole('neg'), 'control');
    assert.equal(A.normRole('exclude'), 'exclude');
    assert.equal(A.normRole(''), 'sample');
    assert.equal(A.normRole('sample'), 'sample');
  });

  test('control-like names', () => {
    for (const n of ['WT', 'WT_R1', 'BY4741', 'wild type', 'neg ctrl', 'unstained']) assert.ok(A.looksLikeControl(n), n);
    for (const n of ['pTEF1-GFP_R1', 'TWT', 'negligible']) assert.ok(!A.looksLikeControl(n), n);
  });

  // ---------------------------------------------------------------------------
  suite('Annotations: renaming with a key');

  test('separators: tab, comma, →, ->, semicolon, quoted', () => {
    const k = A.parseKeyText('G1-1\tpTEF1-GFP_R1\nG1-2, pTEF1-GFP_R2\nR1-1 → pTEF1-RFP_R1\nC1 -> WT\nX;Y\n"a,b","c d"');
    assert.equal(k.pairs.length, 6);
    assert.equal(k.pairs[1][1], 'pTEF1-GFP_R2');
    assert.equal(k.pairs[2][0], 'R1-1');
    assert.equal(k.pairs[3][1], 'WT');
    assert.equal(k.pairs[4][1], 'Y');
    assert.equal(k.pairs[5][0], 'a,b');
  });

  test('header line, comments and incomplete lines are skipped', () => {
    const k = A.parseKeyText('short name\tfull name\n# comment\nG1-1\tpTEF1-GFP_R1\nonly-one-column\n');
    assert.equal(k.pairs.length, 1);
    assert.equal(k.skipped.length, 1);
  });

  test('matches the sample name, the file name, or the file name without .fcs', () => {
    const rows = REAL();
    const k = A.parseKeyText('G2 #1-2 → pTEF1-GFP_R1\nSamples_G2#2-1 #2_029.fcs → pTEF1-GFP_R2\nsamples_g2#3-1_011 → WT');
    const res = A.applyKey(rows, k.pairs);
    assert.equal(res.unmatched.length, 0);
    applyUpdates(rows, res.updates);
    assert.equal(rows.map((r) => r.ann.displayName).join('|'), 'pTEF1-GFP_R1|pTEF1-GFP_R2|WT');
  });

  test('matches a whole word of the file name (demo files)', () => {
    const rows = DEMO();
    rows[1].sampleName = ''; // force matching via the file name
    const res = A.applyKey(rows, [['G1-1', 'pTEF1-GFP_R1'], ['002', 'x']]);
    assert.equal(res.updates.length, 2);
    assert.equal(res.updates[0].index, 1);
  });

  test('a partial key does not match ("G1" is not "G1-1")', () => {
    const res = A.applyKey(DEMO(), [['G1', 'x']]);
    assert.equal(res.updates.length, 0);
    assert.equal(res.unmatched[0], 'G1');
  });

  test('ambiguous word match is reported and not applied', () => {
    const res = A.applyKey(DEMO(), [['Specimen', 'x']]);
    assert.equal(res.updates.length, 0);
    assert.equal(res.ambiguous[0].count, 4);
  });

  test('unmatched keys are reported', () => {
    const res = A.applyKey(DEMO(), [['G9-9', 'x'], ['C1', 'WT']]);
    assert.equal(res.unmatched.join(), 'G9-9');
    assert.equal(res.updates.length, 1);
  });

  // ---------------------------------------------------------------------------
  suite('Annotations: CSV import / export');

  test('two-column key CSV without header', () => {
    const rows = DEMO();
    const res = A.importCSV('G1-1,pTEF1-GFP_R1\nG1-2,pTEF1-GFP_R2\n', rows);
    assert.equal(res.kind, 'key');
    assert.equal(res.updates.length, 2);
  });

  test('two-column key CSV with "short;full name" header (semicolons)', () => {
    const rows = DEMO();
    const res = A.importCSV('short;full name\nC1;WT\nR1-1;pTEF1-RFP_R1\n', rows);
    assert.equal(res.updates.length, 2);
    applyUpdates(rows, res.updates);
    assert.equal(rows[3].ann.displayName, 'pTEF1-RFP_R1');
  });

  test('full annotation CSV with varied column names', () => {
    const rows = DEMO();
    const csv = 'File Name,Display name,Reporter,Promoter,Rep,Role\n' +
      'Specimen_001_C1_001.fcs,WT,none,,1,non-fluorescent control\n' +
      'Specimen_001_G1-1_002.fcs,pTEF1-GFP_R1,GFP,pTEF1,R1,sample\n' +
      'Specimen_001_R1-1_011.fcs,pTEF1-RFP_R1,mCherry,pTEF1,1,\n' +
      'not_loaded.fcs,x,GFP,p,1,sample\n';
    const res = A.importCSV(csv, rows);
    assert.equal(res.kind, 'annotation');
    assert.equal(res.unmatched.join(), 'not_loaded.fcs');
    applyUpdates(rows, res.updates);
    assert.equal(rows[0].ann.role, 'control');
    assert.equal(rows[0].ann.fluorophore, 'none');
    assert.equal(rows[1].ann.replicate, 1);
    assert.equal(rows[1].ann.construct, 'pTEF1');
    assert.equal(rows[3].ann.fluorophore, 'RFP');
    assert.equal(rows[3].ann.role, 'sample');
    assert.equal(rows[2].ann.displayName, 'G1-2'); // untouched
  });

  test('annotation CSV without a file or sample column is an error', () => {
    const res = A.importCSV('display name,fluorophore\nx,GFP\n', DEMO());
    assert.equal(res.kind, 'error');
  });

  test('export → import round trip', () => {
    const rows = DEMO();
    Object.assign(rows[1].ann, { displayName: 'pTEF1-GFP_R1, "best"', fluorophore: 'GFP', construct: 'pTEF1', replicate: 1, role: 'sample' });
    Object.assign(rows[0].ann, { displayName: 'WT', fluorophore: 'none', role: 'control' });
    const text = A.exportCSV(rows);
    const fresh = DEMO();
    applyUpdates(fresh, A.importCSV(text, fresh).updates);
    for (let i = 0; i < rows.length; i++) assert.equal(JSON.stringify(fresh[i].ann), JSON.stringify(rows[i].ann), 'row ' + i);
  });

  // ---------------------------------------------------------------------------
  suite('Annotations: fill from display name');

  test('default pattern {construct}-{fluorophore}_R{replicate}', () => {
    const c = A.compilePattern(A.DEFAULT_PATTERN);
    assert.equal(JSON.stringify(A.fieldsFromName('pTEF1-GFP_R2', c)), '{"construct":"pTEF1","fluorophore":"GFP","replicate":2}');
    assert.equal(JSON.stringify(A.fieldsFromName('pRPL18B-mCherry_r10', c)), '{"construct":"pRPL18B","fluorophore":"RFP","replicate":10}');
    assert.equal(A.fieldsFromName('pTEF1 GFP 2', c), null);
  });

  test('construct names containing dashes', () => {
    const c = A.compilePattern(A.DEFAULT_PATTERN);
    assert.equal(A.fieldsFromName('pGAL1-10-GFP_R1', c).construct, 'pGAL1-10');
  });

  test('custom patterns, spaces and {*}', () => {
    let c = A.compilePattern('{fluorophore}_{construct}_{replicate}');
    assert.equal(JSON.stringify(A.fieldsFromName('GFP_pADH1_3', c)), '{"fluorophore":"GFP","construct":"pADH1","replicate":3}');
    c = A.compilePattern('{construct} {fluorophore} rep{replicate}');
    assert.equal(A.fieldsFromName('pCYC1  RFP rep2', c).replicate, 2);
    c = A.compilePattern('{*}_{construct}_R{replicate}');
    assert.equal(A.fieldsFromName('day1_pTEF1_R3', c).construct, 'pTEF1');
  });

  test('pattern errors', () => {
    assert.ok(A.compilePattern('').error);
    assert.ok(A.compilePattern('no placeholders').error);
    assert.ok(A.compilePattern('{construct}-{construct}').error);
  });

  test('fill: matches, controls, unmatched; only empty cells unless overwrite', () => {
    const rows = makeRows([['a.fcs', 'pTEF1-GFP_R1'], ['b.fcs', 'WT'], ['c.fcs', 'mystery'], ['d.fcs', 'pADH1-RFP_R2']]);
    rows[3].ann.construct = 'kept';
    let res = A.fillFromNames(rows, A.DEFAULT_PATTERN, { overwrite: false });
    assert.equal(res.matched, 2);
    assert.equal(res.controls, 1);
    assert.equal(res.unmatched.join(), 'mystery');
    applyUpdates(rows, res.updates);
    assert.equal(rows[0].ann.fluorophore, 'GFP');
    assert.equal(rows[1].ann.role, 'control');
    assert.equal(rows[1].ann.fluorophore, 'none');
    assert.equal(rows[3].ann.construct, 'kept');
    res = A.fillFromNames(rows, A.DEFAULT_PATTERN, { overwrite: true });
    applyUpdates(rows, res.updates);
    assert.equal(rows[3].ann.construct, 'pADH1');
  });

  test('fill skips excluded rows', () => {
    const rows = makeRows([['a.fcs', 'pTEF1-GFP_R1']]);
    rows[0].ann.role = 'exclude';
    assert.equal(A.fillFromNames(rows, A.DEFAULT_PATTERN).updates.length, 0);
  });

  // ---------------------------------------------------------------------------
  suite('Annotations: checks');

  test('duplicates, missing fields, missing control, missing channel', () => {
    const rows = makeRows([['a.fcs', 'x'], ['b.fcs', 'x'], ['c.fcs', 'y'], ['d.fcs', 'z']]);
    Object.assign(rows[0].ann, { fluorophore: 'GFP', construct: 'p1', replicate: 1 });
    Object.assign(rows[1].ann, { fluorophore: 'GFP', construct: 'p1', replicate: 1 });
    Object.assign(rows[2].ann, { fluorophore: 'RFP', construct: '', replicate: '' });
    Object.assign(rows[3].ann, { role: 'exclude' });
    const v = A.validate(rows, { gfp: 'FITC-A', rfp: null });
    assert.ok(v.perRow[0].some((t) => /used 2×/.test(t)));
    assert.ok(v.perRow[0].some((t) => /same construct/.test(t)));
    assert.ok(v.perRow[2].some((t) => /no RFP channel/.test(t)));
    assert.ok(v.perRow[2].some((t) => /no construct/.test(t)));
    assert.ok(!v.perRow[3]);
    assert.ok(v.global.some((g) => /No non-fluorescent control/.test(g.text)));
    assert.ok(v.global.some((g) => /1 file\(s\) excluded/.test(g.text)));
  });

  test('a complete annotation has no row warnings', () => {
    const rows = makeRows([['a.fcs', 'WT'], ['b.fcs', 'pTEF1-GFP_R1']]);
    Object.assign(rows[0].ann, { role: 'control', fluorophore: 'none' });
    Object.assign(rows[1].ann, { fluorophore: 'GFP', construct: 'pTEF1', replicate: 1 });
    const v = A.validate(rows, { gfp: 'FITC-A', rfp: 'PE-A' });
    assert.equal(Object.keys(v.perRow).length, 0);
    assert.equal(v.global.length, 0);
  });
})();
