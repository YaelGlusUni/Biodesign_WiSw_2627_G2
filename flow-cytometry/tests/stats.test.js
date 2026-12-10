/* Tests for fluorescence statistics (src/core/stats.js) and the engine's 'stats' request. */
(function () {
  'use strict';
  const S = FC.stats;
  const client = FC.engineClient;

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

  suite('Statistics');

  test('noise: mean, SD, CV² and Fano factor', () => {
    const s = S.summary([2, 4, 4, 4, 5, 5, 7, 9]);
    assert.equal(s.mean, 5);
    assert.close(s.sd, Math.sqrt(32 / 7), 1e-12);
    assert.close(s.cv2, 32 / 7 / 25, 1e-12);
    assert.close(s.fano, 32 / 7 / 5, 1e-12);
    const z = S.summary([-1, 1]);
    assert.equal(z.cv2, null, 'no noise when the mean is not positive');
  });

  test('median and percentiles with linear interpolation (numpy default)', () => {
    const v = Array.from({ length: 101 }, (_, i) => 101 - i); // 1..101, unsorted
    const s = S.summary(v);
    assert.equal(s.n, 101);
    assert.equal(s.median, 51);
    assert.close(s.p1587, 1 + 100 * 0.1587, 1e-9);
    assert.close(s.p8413, 1 + 100 * 0.8413, 1e-9);
    assert.close(s.p99, 100, 1e-9);
    assert.close(s.rCV, (s.p8413 - s.p1587) / 2 / 51, 1e-12);
    assert.equal(S.summary([1, 2, 3, 4]).median, 2.5);
  });

  test('geometric mean uses positive values only and reports how many were left out', () => {
    const s = S.summary([1, 10, 100, 0, -5]);
    assert.close(s.gMean, 10, 1e-12);
    assert.equal(s.nNonPositive, 2);
    assert.equal(s.n, 5);
    assert.equal(S.summary([-1, 0]).gMean, null);
  });

  test('robust CV equals the CV for normally distributed values', () => {
    const r = rng(4);
    const v = new Float32Array(200000);
    for (let i = 0; i < v.length; i++) v[i] = 1000 + 150 * gauss(r);
    const s = S.summary(v);
    assert.close(s.rCV, 0.15, 0.02);
    assert.close(s.median, 1000, 0.005);
  });

  test('robust CV is not thrown off by a few extreme events', () => {
    const r = rng(5);
    const v = [];
    for (let i = 0; i < 10000; i++) v.push(1000 + 100 * gauss(r));
    const base = S.summary(v).rCV;
    for (let i = 0; i < 50; i++) v.push(262144);
    assert.close(S.summary(v).rCV, base, 0.03);
  });

  test('count above a threshold; NaN ignored; empty input', () => {
    const s = S.summary([1, 2, 3, 4, 5, NaN, 5], { threshold: 3 });
    assert.equal(s.n, 6);
    assert.equal(s.nAbove, 3, 'strictly greater');
    const e = S.summary([]);
    assert.equal(e.n, 0);
    assert.equal(e.median, null);
  });

  test('mean ± SD of replicates (n − 1)', () => {
    const m = S.meanSD([2, 4, 4, 4, 5, 5, 7, 9]);
    assert.equal(m.n, 8);
    assert.equal(m.mean, 5);
    assert.close(m.sd, Math.sqrt(32 / 7), 1e-12);
    assert.equal(S.meanSD([3]).sd, null, 'no SD from one replicate');
    assert.equal(S.meanSD([null, 3, NaN, 5]).n, 2);
  });

  suite('Engine statistics request');

  test('stats on a gated population, pooled groups and thresholds', async () => {
    const mk = (vals) => FC.fcs.write({ datatype: 'F', channels: [{ name: 'X' }, { name: 'G' }], data: [Float32Array.from(vals.map((_, i) => i)), Float32Array.from(vals)] });
    await client.call('parse', { sampleId: 's1', buffer: mk([10, 20, 30, 40, 1000]).buffer });
    await client.call('parse', { sampleId: 's2', buffer: mk([1, 2, 3, 4, 5]).buffer });
    // gate: X in [0, 3.5] keeps the first 4 events of each sample
    const plots = [{ id: 'a', parent: 'root', type: 'hist', x: { ch: 'X', tf: { type: 'linear' }, range: [0, 10] }, gate: { shape: { type: 'range', min: -1, max: 3.5 } } }];
    const res = await client.call('stats', {
      plots, population: 'a',
      groups: [
        { key: 'one', sampleIds: ['s1'], channels: ['G', 'Q'], thresholds: { G: 25 } },
        { key: 'pool', sampleIds: ['s1', 's2'], channels: ['G'] },
      ],
    });
    assert.equal(res.one.n, 4);
    assert.equal(res.one.channels.G.median, 25, 'the event at 1000 is outside the gate');
    assert.equal(res.one.channels.G.nAbove, 2);
    assert.equal(res.one.channels.Q, null);
    assert.ok(res.one.problems.some((t) => /Q/.test(t)));
    assert.equal(res.pool.n, 8);
    assert.equal(res.pool.channels.G.median, (4 + 10) / 2);
    await client.call('clear');
  });
  test('hist1d: counts per bin on the transformed axis, off-scale events in the edge bins', async () => {
    const vals = [1, 2, 3, 15, 16, 500];
    const f = FC.fcs.write({ datatype: 'F', channels: [{ name: 'G' }], data: [Float32Array.from(vals)] });
    await client.call('parse', { sampleId: 'h1', buffer: f.buffer });
    const res = await client.call('hist1d', { plots: [], population: 'root', tf: { type: 'linear' }, range: [0, 20], bins: 4, items: [{ key: 'k', sampleId: 'h1', channel: 'G' }, { key: 'm', sampleId: 'h1', channel: 'Z' }] });
    assert.equal(res.k.counts.join(), '3,0,0,3');
    assert.equal(res.k.offScale, 1);
    assert.equal(res.k.n, 6);
    assert.ok(/Z/.test(res.m.error));
    await client.call('clear');
  });

  suite('Result plots (SVG)');

  test('dot plot: one dot per replicate, mean bar, values ≤ 0 dropped on log axis', () => {
    const groups = [
      { label: 'pTEF1', color: '#0072B2', values: [{ v: 100, name: 'a' }, { v: 120, name: 'b' }, { v: 110, name: 'c' }], mean: 110, sd: 10 },
      { label: 'pCYC1', color: '#E69F00', values: [{ v: 5, name: 'd' }, { v: -2, name: 'e' }], mean: 1.5, sd: 4.9 },
    ];
    const lin = FC.svgplots.dotPlot({ title: 't', yLabel: 'y', log: false, groups });
    assert.equal(lin.svg.querySelectorAll('circle').length, 5);
    assert.equal(lin.dropped.length, 0);
    const log = FC.svgplots.dotPlot({ title: 't', yLabel: 'y', log: true, groups });
    assert.equal(log.svg.querySelectorAll('circle').length, 4);
    assert.equal(log.dropped.join(), 'e');
    assert.ok(/^<\?xml/.test(FC.svgplots.toSVGText(lin.svg)));
  });

  test('bar style draws one bar per group from the baseline to the mean', () => {
    const groups = [
      { label: 'A', color: '#0072B2', values: [{ v: 10, name: 'a' }, { v: 12, name: 'b' }], mean: 11, sd: 1.4 },
      { label: 'B', color: '#E69F00', values: [{ v: 3, name: 'c' }], mean: 3, sd: null },
    ];
    const r = FC.svgplots.dotPlot({ title: 't', subtitle: 's', yLabel: 'y', style: 'bars', groups });
    const bars = Array.from(r.svg.querySelectorAll('rect')).slice(1); // first rect is the white background
    assert.equal(bars.length, 2);
    assert.ok(+bars[0].getAttribute('height') > +bars[1].getAttribute('height'), 'taller bar for the larger mean');
    assert.equal(r.svg.querySelectorAll('circle').length, 3, 'replicate dots stay visible');
  });

  test('histogram overlay: one curve per series, normalized to the mode', () => {
    const r = FC.svgplots.histOverlay({
      title: 't', xLabel: 'x', axis: { tf: { type: 'linear' }, range: [0, 10] },
      series: [{ label: 'a', color: '#000', counts: [0, 2, 4, 2] }, { label: 'b', color: '#111', counts: [0, 0, 0, 0] }],
      legend: [{ label: 'a', color: '#000' }],
    });
    const lines = r.svg.querySelectorAll('polyline');
    assert.equal(lines.length, 1, 'empty series are skipped');
    const ys = lines[0].getAttribute('points').split(' ').map((p) => +p.split(',')[1]);
    assert.ok(ys[2] < ys[1] && ys[1] < ys[0], 'mode is the highest point');
  });
})();
