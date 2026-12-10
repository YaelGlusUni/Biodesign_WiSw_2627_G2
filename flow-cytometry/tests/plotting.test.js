/* Tests for transforms, axis ticks, 2D histograms and the pooled 'events' request. */
(function () {
  'use strict';
  const TF = FC.transforms;

  suite('Transforms');

  test('linear and log, with inverse', () => {
    const L = TF.make({ type: 'linear' });
    assert.equal(L.f(5), 5);
    const G = TF.make({ type: 'log', floor: 1 });
    assert.close(G.f(1000), 3);
    assert.close(G.inv(3), 1000);
    assert.equal(G.f(-5), 0, 'values below the floor are drawn at the floor');
    assert.equal(G.f(0), 0);
  });

  test('biex: equals log10 for large values, linear and symmetric around 0', () => {
    for (const w of [10, 100, 500]) {
      const B = TF.make({ type: 'biex', w });
      assert.close(B.f(1e5), 5, 1e-4, 'w=' + w);
      assert.close(B.f(1e4), 4, 1e-3, 'w=' + w);
      assert.close(B.f(0), Math.log10(w), 1e-12);
      assert.close(B.f(w / 10) - B.f(0), B.f(0) - B.f(-w / 10), 1e-12, 'symmetric');
      // nearly linear close to 0
      const d1 = B.f(w / 100) - B.f(0), d2 = B.f(w / 50) - B.f(0);
      assert.close(d2 / d1, 2, 1e-3);
    }
  });

  test('biex: inverse round trip incl. negatives', () => {
    const B = TF.make({ type: 'biex', w: 50 });
    for (const x of [-5000, -50, -1, 0, 0.5, 3, 77, 1234.5, 262144]) assert.close(B.inv(B.f(x)), x, 1e-9);
  });

  test('transforms are strictly increasing', () => {
    for (const spec of [{ type: 'linear' }, { type: 'biex', w: 30 }]) {
      const T = TF.make(spec);
      let prev = -Infinity;
      for (let x = -1000; x <= 1e5; x += 97) { const t = T.f(x); assert.ok(t > prev, spec.type + ' at ' + x); prev = t; }
    }
  });

  test('quantiles match numpy (linear interpolation)', () => {
    const s = TF.sortedCopy([4, 1, 3, 2, 5]);
    assert.close(TF.quantileSorted(s, 0.5), 3);
    assert.close(TF.quantileSorted(s, 0.25), 2);
    assert.close(TF.quantileSorted(s, 0.1), 1.4);
    assert.close(TF.quantileSorted(s, 1), 5);
  });

  test('autoBiexWidth follows the negative spread', () => {
    assert.equal(TF.autoBiexWidth(TF.sortedCopy([1, 2, 3, 100])), 10);
    const vals = [];
    for (let i = 0; i < 1000; i++) vals.push(-300 + i * 10);
    const w = TF.autoBiexWidth(TF.sortedCopy(vals));
    assert.ok(w > 250 && w < 300, 'w ' + w);
  });

  test('autoAxis: linear starts at 0, log axes span at least 2 decades, capped at $PnR', () => {
    const vals = [];
    for (let i = 0; i < 5000; i++) vals.push(50000 + (i % 100) * 500);
    const s = TF.sortedCopy(vals);
    const lin = TF.autoAxis(s, 'linear', 262144);
    assert.equal(lin.range[0], 0);
    assert.ok(lin.range[1] > 99500 && lin.range[1] <= 262144);
    const bx = TF.autoAxis(s, 'biex', 262144);
    const T = TF.make(bx.tf);
    assert.ok(T.f(bx.range[1]) - T.f(bx.range[0]) >= 2, 'at least 2 decades');
    assert.ok(bx.range[1] <= 262144 * 1.0001);
  });

  // ---------------------------------------------------------------------------
  suite('Axis ticks');

  test('linear ticks are "nice"', () => {
    const t = FC.axes.linearTicks(0, 262144);
    assert.equal(t.map((x) => x.label).join(','), '0,50K,100K,150K,200K,250K');
  });

  test('log ticks: decades labelled with superscripts, minors unlabelled', () => {
    const T = TF.make({ type: 'log', floor: 1 });
    const t = FC.axes.ticks(T, [10, 1e5]);
    const labels = t.filter((x) => x.label).map((x) => x.label);
    assert.equal(labels.join(','), '10¹,10²,10³,10⁴,10⁵');
    assert.equal(t.filter((x) => !x.major).length, 8 * 4);
  });

  test('biex ticks include 0 and negative decades', () => {
    const T = TF.make({ type: 'biex', w: 100 });
    const labels = FC.axes.ticks(T, [-1000, 1e5]).filter((x) => x.label).map((x) => x.label);
    for (const l of ['−10³', '−10²', '0', '10²', '10⁵']) assert.ok(labels.includes(l), l + ' in ' + labels.join(' '));
  });

  test('narrow log range labels 2× and 5× ticks', () => {
    const T = TF.make({ type: 'log', floor: 1 });
    const labels = FC.axes.ticks(T, [15000, 262144]).filter((x) => x.label).map((x) => x.label);
    assert.equal(labels.join(','), '20K,50K,10⁵,200K');
  });

  test('value formatting', () => {
    assert.equal(FC.axes.fmtShort(262144), '262.1K');
    assert.equal(FC.axes.fmtShort(1500), '1.5K');
    assert.equal(FC.axes.fmtValue(12345.6), '12,346');
    assert.equal(FC.axes.fmtValue(-41.25), '-41.3');
  });

  // ---------------------------------------------------------------------------
  suite('2D histogram');

  test('counts, bins on transformed axes, off-scale clamping', () => {
    const L = TF.make({ type: 'linear' });
    const xs = [0.5, 1.5, 1.5, 9.9, 20, -3];
    const ys = [0.5, 0.5, 0.5, 9.9, 5, 5];
    const hc = FC.hist2d.hist2d(xs, ys, L, L, [0, 10], [0, 10], 10, 10, { clamp: true });
    assert.equal(hc.counts[0], 1);
    assert.equal(hc.counts[1], 2);
    assert.equal(hc.counts[99], 1);
    assert.equal(hc.counts[5 * 10 + 9], 1, 'x=20 clamped to right edge');
    assert.equal(hc.counts[5 * 10 + 0], 1, 'x=-3 clamped to left edge');
    assert.equal(hc.offScale, 2);
    const hn = FC.hist2d.hist2d(xs, ys, L, L, [0, 10], [0, 10], 10, 10, { clamp: false });
    assert.equal(hn.counts.reduce((a, b) => a + b, 0), 4);
  });

  test('log binning: one bin per decade', () => {
    const G = TF.make({ type: 'log', floor: 1 });
    const hc = FC.hist2d.hist2d([5, 50, 500, 5000], [5, 5, 5, 5], G, G, [1, 1e4], [1, 1e4], 4, 4);
    assert.equal(Array.from(hc.counts.slice(0, 4)).join(), '1,1,1,1');
  });

  test('Gaussian blur keeps the total (away from edges) and spreads symmetrically', () => {
    const g = new Float64Array(21 * 21);
    g[10 * 21 + 10] = 100;
    const b = FC.hist2d.gaussianBlur(g, 21, 21, 1.5);
    assert.close(b.reduce((a, c) => a + c, 0), 100, 1e-9);
    assert.close(b[10 * 21 + 9], b[10 * 21 + 11], 1e-12);
    assert.close(b[9 * 21 + 10], b[10 * 21 + 9], 1e-12);
    assert.ok(b[10 * 21 + 10] < 100 && b[10 * 21 + 10] > b[10 * 21 + 11]);
  });

  // ---------------------------------------------------------------------------
  suite('Engine: pooled events by channel name');

  const file = (names, n, offset) => FC.fcs.write({
    channels: names.map((name) => ({ name })),
    data: names.map((_, c) => Float32Array.from({ length: n }, (_, i) => offset + c * 1e6 + i)),
  });

  test('channels are found by name even in a different order', async () => {
    const c = FC.engineClient;
    await c.call('clear');
    await c.call('parse', { sampleId: 'a', buffer: file(['FSC-A', 'SSC-A'], 100, 0).buffer });
    await c.call('parse', { sampleId: 'b', buffer: file(['SSC-A', 'X', 'FSC-A'], 300, 5000).buffer });
    const r = await c.call('events', { sampleIds: ['a', 'b'], names: ['FSC-A', 'SSC-A'] });
    assert.equal(r.n, 400);
    assert.equal(r.columns[0][0], 0);         // a: FSC-A first value
    assert.equal(r.columns[1][0], 1e6);       // a: SSC-A
    assert.equal(r.columns[0][100], 5000 + 2e6); // b: FSC-A is its 3rd channel
    assert.equal(r.columns[1][100], 5000);       // b: SSC-A is its 1st channel
  });

  test('equal share per sample when subsampling; missing channels are skipped', async () => {
    const c = FC.engineClient;
    await c.call('parse', { sampleId: 'noW', buffer: file(['FSC-A', 'SSC-A'], 50, 0).buffer });
    await c.call('parse', { sampleId: 'w1', buffer: file(['SSC-H', 'SSC-W'], 1000, 0).buffer });
    await c.call('parse', { sampleId: 'w2', buffer: file(['SSC-H', 'SSC-W'], 5000, 0).buffer });
    const r = await c.call('events', { sampleIds: ['noW', 'w1', 'w2'], names: ['SSC-W', 'SSC-H'], max: 600 });
    assert.equal(r.skipped.length, 1);
    assert.equal(r.skipped[0].sampleId, 'noW');
    assert.equal(r.included.map((x) => x.n).join(), '300,300');
    assert.equal(r.n, 600);
    assert.equal(r.total, 6000);
    await c.call('clear');
  });
})();
