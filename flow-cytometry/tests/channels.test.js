/* Tests for src/core/channels.js: automatic channel detection. */
(function () {
  'use strict';
  const { detect, detectForFiles, missingRoles } = FC.channels;

  const ch = (names, labels) => names.map((n, i) => ({ name: n, label: (labels && labels[i]) || '' }));

  function expectMapping(channels, expected, title) {
    const r = detect(channels);
    for (const k in expected) assert.equal(r.mapping[k], expected[k], (title || '') + ' ' + k);
    return r;
  }

  suite('Channel detection');

  test('BD FACSCanto, laser-detector names (seminar instrument)', () => {
    const r = expectMapping(
      ch(['FSC-A', 'FSC-H', 'FSC-W', 'SSC-A', 'SSC-H', 'SSC-W', '561-C-A', '561-C-H', '561-C-W', '488-B-A', '488-B-H', 'Time']),
      { fscA: 'FSC-A', fscH: 'FSC-H', sscA: 'SSC-A', sscH: 'SSC-H', sscW: 'SSC-W', gfp: '488-B-A', rfp: '561-C-A' });
    assert.equal(r.confidence.gfp, 'high');
    assert.equal(r.confidence.rfp, 'high');
    assert.match(r.reason.gfp, /488 nm laser/);
  });

  test('BD with dye names', () => {
    expectMapping(
      ch(['FSC-A', 'FSC-H', 'SSC-A', 'SSC-H', 'SSC-W', 'FITC-A', 'PE-A', 'PE-Texas Red-A', 'PerCP-Cy5-5-A', 'APC-A', 'Time']),
      { gfp: 'FITC-A', rfp: 'PE-Texas Red-A', sscW: 'SSC-W' });
  });

  test('BD "Blue B" / "YG C" names with $PnS labels', () => {
    expectMapping(
      ch(['FSC-A', 'SSC-A', 'Blue A-A', 'Blue B-A', 'YG D-A', 'YG C-A', 'Red A-A'], ['', '', '', 'GFP', '', 'mCherry', '']),
      { gfp: 'Blue B-A', rfp: 'YG C-A' });
  });

  test('labels win over detector names', () => {
    expectMapping(ch(['FSC-A', 'SSC-A', 'FL1-A', 'FL2-A', 'FL3-A'], ['', '', '', 'mScarlet', '']), { gfp: 'FL1-A', rfp: 'FL2-A' });
  });

  test('Attune NxT', () => {
    expectMapping(
      ch(['FSC-A', 'SSC-A', 'BL1-A', 'BL2-A', 'YL1-A', 'YL2-A', 'YL3-A', 'RL1-A', 'FSC-H', 'SSC-H', 'BL1-H']),
      { gfp: 'BL1-A', rfp: 'YL2-A', sscW: null });
  });

  test('MACSQuant VYB', () => {
    expectMapping(ch(['FSC-A', 'FSC-H', 'SSC-A', 'SSC-H', 'B1-A', 'B2-A', 'Y1-A', 'Y2-A', 'Y3-A', 'Y4-A']), { gfp: 'B1-A', rfp: 'Y2-A' });
  });

  test('CytoFLEX (ECD for mCherry; violet SSC is not chosen)', () => {
    expectMapping(
      ch(['FSC-A', 'FSC-H', 'SSC-A', 'SSC-H', 'SSC-B-A', 'SSC-B-H', 'FITC-A', 'PE-A', 'ECD-A', 'PC5.5-A', 'FSC-Width']),
      { sscA: 'SSC-A', sscH: 'SSC-H', gfp: 'FITC-A', rfp: 'ECD-A' });
  });

  test('Accuri C6: FL1 for GFP, FL3 suggested for RFP with low confidence', () => {
    const r = expectMapping(ch(['FSC-A', 'SSC-A', 'FL1-A', 'FL2-A', 'FL3-A', 'FL4-A', 'FSC-H', 'SSC-H', 'Width']), { gfp: 'FL1-A', rfp: 'FL3-A' });
    assert.equal(r.confidence.rfp, 'low');
  });

  test('explicit fluorophore names', () => {
    expectMapping(ch(['FSC-A', 'SSC-A', 'GFP-A', 'mCherry-A', 'GFP-H']), { gfp: 'GFP-A', rfp: 'mCherry-A' });
  });

  test('wavelength filter names', () => {
    expectMapping(ch(['FSC-A', 'SSC-A', 'B 530/30-A', 'YG 610/20-A', 'YG 586/15-A']), { gfp: 'B 530/30-A', rfp: 'YG 610/20-A' });
  });

  test('Beckman INT / PEAK / TOF suffixes', () => {
    expectMapping(ch(['FS INT', 'FS PEAK', 'SS INT', 'SS PEAK', 'SS TOF', 'FL1 INT', 'FL3 INT']),
      { fscA: 'FS INT', fscH: 'FS PEAK', sscA: 'SS INT', sscH: 'SS PEAK', sscW: 'SS TOF', gfp: 'FL1 INT' });
  });

  test('height is used for fluorescence only when no area exists', () => {
    expectMapping(ch(['FSC-A', 'SSC-A', 'FITC-H', 'FITC-A']), { gfp: 'FITC-A' });
    const r = expectMapping(ch(['FSC-A', 'SSC-A', 'FITC-H']), { gfp: 'FITC-H' });
    assert.equal(r.confidence.gfp, 'low');
  });

  test('width channels are never chosen for fluorescence', () => {
    expectMapping(ch(['FSC-A', 'SSC-A', 'FITC-W']), { gfp: null });
  });

  test('GFP and RFP never get the same channel', () => {
    const r = detect(ch(['FSC-A', 'SSC-A', 'PE-A']));
    assert.ok(r.mapping.gfp !== r.mapping.rfp || r.mapping.gfp === null);
  });

  test('"Green" and "Red" laser names are not taken as fluorophores', () => {
    expectMapping(ch(['FSC-A', 'SSC-A', 'Red A-A', 'Green C-A']), { gfp: null, rfp: 'Green C-A' });
  });

  test('missing SSC-W → null; no fluorescence → null', () => {
    const r = expectMapping(ch(['FSC-A', 'FSC-H', 'SSC-A', 'SSC-H', 'Time']), { sscW: null, gfp: null, rfp: null });
    assert.equal(r.confidence.sscW, 'none');
  });

  test('case and spacing variants', () => {
    expectMapping(ch(['fsc-a', 'ssc_a', 'SSC H', 'ssc-w', 'Comp-FITC-A']), { fscA: 'fsc-a', sscA: 'ssc_a', sscH: 'SSC H', sscW: 'ssc-w', gfp: 'Comp-FITC-A' });
  });

  suite('Channel mapping across files');

  const meta = (names) => ({ channels: ch(names) });

  test('union over files, preferring channels present in every file', () => {
    const files = [
      meta(['FSC-A', 'SSC-A', 'SSC-H', 'SSC-W', 'FITC-A']),
      meta(['FSC-A', 'SSC-A', 'SSC-H', 'FITC-A', 'GFP-A']),
      meta(['FSC-A', 'SSC-A', 'SSC-H', 'SSC-W', 'FITC-A']),
    ];
    const r = detectForFiles(files);
    assert.equal(r.union.length, 6);
    assert.equal(r.union.find((u) => u.name === 'SSC-W').count, 2);
    assert.equal(r.mapping.sscW, 'SSC-W');
    assert.equal(r.mapping.gfp, 'GFP-A'); // explicit name still wins
  });

  test('missingRoles lists mapped channels absent from a file', () => {
    const mapping = { fscA: 'FSC-A', sscA: 'SSC-A', sscH: 'SSC-H', sscW: 'SSC-W', fscH: null, gfp: 'FITC-A', rfp: null };
    assert.equal(missingRoles(mapping, meta(['FSC-A', 'SSC-A', 'SSC-H', 'FITC-A'])).join(), 'sscW');
    assert.equal(missingRoles(mapping, meta(['FSC-A', 'SSC-A', 'SSC-H', 'SSC-W', 'FITC-A'])).length, 0);
  });

  test('more fluorophores: YFP, CFP and BFP channels by name; GFP keeps FITC', () => {
    const r = FC.channels.detect(['FSC-A', 'SSC-A', 'FITC-A', 'PE-Texas Red-A', 'Pacific Blue-A', 'BV510-A', 'YFP-A'].map((name) => ({ name, label: '' })));
    assert.equal(r.mapping.gfp, 'FITC-A');
    assert.equal(r.mapping.rfp, 'PE-Texas Red-A');
    assert.equal(r.mapping.bfp, 'Pacific Blue-A');
    assert.equal(r.mapping.cfp, 'BV510-A');
    assert.equal(r.mapping.yfp, 'YFP-A');
    const r2 = FC.channels.detect(['FSC-A', 'SSC-A', 'FITC-A'].map((name) => ({ name, label: '' })));
    assert.equal(r2.mapping.yfp, null, 'no guessing of YFP on the GFP detector');
  });

  test('fluorophore names in sample tables', () => {
    const cases = { 'Venus': 'YFP', 'eYFP': 'YFP', 'mTurquoise2': 'CFP', 'mCerulean': 'CFP', 'TagBFP': 'BFP', 'sfGFP': 'GFP', 'mCherry': 'RFP', 'mNeonGreen': 'GFP' };
    for (const k in cases) {
      const rows = [{ fileName: k + '.fcs', ann: FC.annot.defaults({ fileName: k + '.fcs' }) }];
      const res = FC.annot.importCSV('file,fluorophore\n' + k + '.fcs,' + k + '\n', rows);
      assert.equal(res.updates && res.updates[0] ? res.updates[0].fields.fluorophore : rows[0].ann.fluorophore, cases[k], k);
    }
  });
})();
