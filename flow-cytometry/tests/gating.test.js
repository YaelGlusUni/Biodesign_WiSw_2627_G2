/* Tests for gates and populations (src/core/gating.js) and the engine's
 * gated 'events', 'gateCounts' and 'autoGate' requests. */
(function () {
  'use strict';
  const G = FC.gating;
  const client = FC.engineClient;
  const LIN = (range) => ({ tf: { type: 'linear' }, range });

  /** Deterministic pseudo-random numbers. */
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

  const square = { type: 'polygon', vertices: [[10, 10], [20, 10], [20, 20], [10, 20]] };

  function gridData() {
    // events on a 30 × 30 grid of integer positions 0..29 (900 events)
    const xs = new Float32Array(900), ys = new Float32Array(900);
    for (let i = 0; i < 900; i++) { xs[i] = (i % 30) + 0.5; ys[i] = Math.floor(i / 30) + 0.5; }
    return { xs, ys };
  }

  suite('Gating');

  test('point in polygon', () => {
    const sq = [0, 0, 1, 0, 1, 1, 0, 1];
    assert.ok(G.pointInPolygon(0.5, 0.5, sq));
    assert.ok(!G.pointInPolygon(1.5, 0.5, sq));
    const L = [0, 0, 2, 0, 2, 1, 1, 1, 1, 2, 0, 2]; // L-shape
    assert.ok(G.pointInPolygon(0.5, 1.5, L));
    assert.ok(!G.pointInPolygon(1.5, 1.5, L), 'notch is outside');
  });

  test('polygon gate counts events on linear axes', () => {
    const { xs, ys } = gridData();
    const plot = { type: '2d', x: Object.assign({ ch: 'X' }, LIN([0, 30])), y: Object.assign({ ch: 'Y' }, LIN([0, 30])), gate: { shape: square } };
    const m = G.applyGate((c) => (c === 'X' ? xs : ys), 900, plot, null);
    assert.equal(G.countMask(m, 900), 100);
  });

  test('range gate and parent mask', () => {
    const { xs } = gridData();
    const plot = { type: 'hist', x: Object.assign({ ch: 'X' }, LIN([0, 30])), gate: { shape: { type: 'range', min: 25, max: 10 } } };
    const all = G.applyGate(() => xs, 900, plot, null);
    assert.equal(G.countMask(all, 900), 15 * 30, 'min/max in either order');
    const parent = new Uint8Array(900);
    for (let i = 0; i < 450; i++) parent[i] = 1;
    assert.equal(G.countMask(G.applyGate(() => xs, 900, plot, parent), 900), 15 * 15);
  });

  test('gate membership uses the plot transform (straight lines on log axes)', () => {
    const xs = Float32Array.from([10, 100, 1000, 10000]), ys = Float32Array.from([10, 100, 1000, 10000]);
    const ax = (ch) => ({ ch, tf: { type: 'log', floor: 1 }, range: [1, 1e5] });
    // triangle with corners at (1,1), (1e5,1), (1e5,1e5) on log axes: the diagonal is the edge
    const tri = { type: 'polygon', vertices: [[1, 0.9], [1e5, 0.9], [1e5, 1e5 * 1.01]] };
    const plot = { type: '2d', x: ax('X'), y: ax('Y'), gate: { shape: tri } };
    const off = Float32Array.from([10, 100, 1000, 10000].map((v) => v * 1.5)); // just below the diagonal
    const m = G.applyGate((c) => (c === 'X' ? off : ys), 4, plot, null);
    assert.equal(G.countMask(m, 4), 4);
  });

  test('off-scale events count at the axis edge, as drawn', () => {
    const xs = Float32Array.from([5, 500, -50]);
    const plot = { type: 'hist', x: { ch: 'X', tf: { type: 'linear' }, range: [0, 100] }, gate: { shape: { type: 'range', min: 90, max: 101 } } };
    const m = G.applyGate(() => xs, 3, plot, null);
    assert.equal(Array.from(m).join(''), '010', 'the event at 500 sits on the right edge and is inside');
  });

  test('allMasks: hierarchy, missing channels and descendants', () => {
    const { xs, ys } = gridData();
    const plots = [
      { id: 'a', parent: 'root', type: '2d', x: Object.assign({ ch: 'X' }, LIN([0, 30])), y: Object.assign({ ch: 'Y' }, LIN([0, 30])), gate: { shape: square } },
      { id: 'b', parent: 'a', type: 'hist', x: Object.assign({ ch: 'X' }, LIN([0, 30])), gate: { shape: { type: 'range', min: 15, max: 30 } } },
      { id: 'c', parent: 'root', type: 'hist', x: Object.assign({ ch: 'Z' }, LIN([0, 30])), gate: { shape: { type: 'range', min: 0, max: 1 } } },
      { id: 'd', parent: 'c', type: 'hist', x: Object.assign({ ch: 'X' }, LIN([0, 30])), gate: { shape: { type: 'range', min: 0, max: 30 } } },
      { id: 'e', parent: 'b', type: '2d', x: { ch: 'X' }, y: { ch: 'Y' }, gate: null },
    ];
    const cols = { X: xs, Y: ys };
    const res = G.allMasks((c) => cols[c], (c) => c in cols, 900, plots);
    assert.equal(G.countMask(res.masks.get('a'), 900), 100);
    assert.equal(G.countMask(res.masks.get('b'), 900), 50);
    assert.equal(res.masks.get('c'), false);
    assert.equal(res.missing.c.join(), 'Z');
    assert.equal(res.missing.d.join(), 'Z', 'children inherit the missing channel');
    assert.equal(G.descendants(plots, 'a').join(), 'b,e');
    assert.equal(G.chain(plots, 'b').map((p) => p.id).join(), 'a,b');
  });

  test('contours outline a filled block', () => {
    const nx = 10, ny = 10, mask = new Uint8Array(100);
    for (let j = 2; j < 6; j++) for (let i = 3; i < 8; i++) mask[j * nx + i] = 1;
    const loops = G.contours(mask, nx, ny);
    assert.equal(loops.length, 1);
    assert.close(G.polygonArea(loops[0]), 5 * 4 - 0.5, 1e-9, 'area through the bin centres, corners cut');
    assert.ok(G.simplifyLoop(loops[0], 0.6).length <= 8);
  });

  test('autoPolygon keeps about the requested fraction of a Gaussian cloud plus uniform debris', () => {
    const r = rng(3), n = 20000;
    const xs = new Float32Array(n), ys = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (i < 17000) { xs[i] = 500 + 60 * gauss(r); ys[i] = 400 + 40 * gauss(r); }
      else { xs[i] = 1000 * r(); ys[i] = 1000 * r(); }
    }
    const ax = LIN([0, 1000]);
    for (const f of [0.5, 0.75, 0.9]) {
      const res = G.autoPolygon(xs, ys, ax, ax, f);
      assert.ok(!res.error, res.error);
      assert.ok(Math.abs(res.fraction - f) < 0.04, 'fraction ' + f + ' -> ' + res.fraction);
      const cx = res.vertices.reduce((a, v) => a + v[0], 0) / res.vertices.length;
      assert.ok(Math.abs(cx - 500) < 40, 'centred on the cloud');
    }
  });

  test('autoRange finds the main peak and ignores the doublet tail', () => {
    const r = rng(9), n = 10000;
    const xs = new Float32Array(n);
    for (let i = 0; i < n; i++) xs[i] = i < 8500 ? 60000 + 5000 * gauss(r) : 110000 + 15000 * gauss(r);
    const res = G.autoRange(xs, LIN([0, 200000]), 0.85);
    assert.ok(res.min > 40000 && res.min < 55000, 'min ' + res.min);
    assert.ok(res.max > 65000 && res.max < 85000, 'max ' + res.max);
    assert.ok(Math.abs(res.fraction - 0.85) < 0.02);
  });

  suite('Gate file');

  const setFor = () => ({
    resultPop: 'b', resultPopAuto: false,
    plots: [
      { id: 'p1', parent: 'root', type: '2d', name: 'Cells', x: { ch: 'FSC-A', scale: 'biex', tf: { type: 'biex', w: 50 }, range: [-100, 262144] },
        y: { ch: 'SSC-A', scale: 'log', tf: { type: 'log', floor: 1 }, range: [10, 262144] },
        gate: { shape: { type: 'polygon', vertices: [[1000, 1000], [50000, 1000], [50000, 80000]] }, auto: { fraction: 0.75, sample: 'a.fcs' } } },
      { id: 'b', parent: 'p1', type: 'hist', name: 'Singlets', x: { ch: 'SSC-W', scale: 'linear', tf: { type: 'linear' }, range: [0, 150000] }, y: null,
        gate: { shape: { type: 'range', min: 50000, max: 80000 } } },
      { id: 'p3', parent: 'b', type: '2d', name: '', x: { ch: 'FITC-A', scale: 'biex' }, y: { ch: 'SSC-A', scale: 'biex' }, gate: null },
    ],
  });
  const counts = { 'FSC-A': 3, 'SSC-A': 3, 'SSC-W': 3, 'FITC-A': 3 };

  test('round trip through JSON keeps gates, scales and the results population', () => {
    const file = JSON.parse(JSON.stringify(G.toFile(setFor(), { app: 'test' })));
    assert.equal(file.format, G.FILE_FORMAT);
    assert.equal(file.channels.join(), 'FSC-A,SSC-A,SSC-W,FITC-A');
    const res = G.fromFile(file, counts, 3);
    assert.ok(res.ok, res.errors.join());
    assert.equal(res.warnings.length, 0, res.warnings.join());
    const [a, b, c] = res.set.plots;
    assert.equal(a.gate.shape.vertices[2][1], 80000);
    assert.equal(a.gate.auto.fraction, 0.75);
    assert.equal(a.y.tf.type, 'log');
    assert.equal(b.gate.shape.max, 80000);
    assert.equal(c.x.range, null, 'axes without settings are recomputed');
    assert.equal(res.set.resultPop, 'b');
    assert.ok(!res.set.plots.some((p) => p.id === 'p' + res.set.nextId), 'new ids do not collide');
  });

  test('loaded gates count exactly like the originals', () => {
    const { xs, ys } = gridData();
    const set = { plots: [{ id: 'a', parent: 'root', type: '2d', name: 'A', x: Object.assign({ ch: 'X', scale: 'linear' }, LIN([0, 30])), y: Object.assign({ ch: 'Y', scale: 'linear' }, LIN([0, 30])), gate: { shape: square } }], resultPopAuto: true };
    const res = G.fromFile(JSON.parse(JSON.stringify(G.toFile(set))), { X: 1, Y: 1 }, 1);
    const cols = { X: xs, Y: ys };
    const m = G.allMasks((c) => cols[c], (c) => c in cols, 900, res.set.plots).masks.get('a');
    assert.equal(G.countMask(m, 900), 100);
  });

  test('rejects other files and damaged gates with clear messages', () => {
    assert.ok(!G.fromFile({ hello: 1 }).ok);
    assert.ok(/not a gate file/.test(G.fromFile({ format: 'x' }).errors[0]));
    const f = G.toFile(setFor());
    f.plots[0].gate.shape.vertices = [[1, 2]];
    assert.ok(/damaged/.test(G.fromFile(f, counts, 3).errors[0]));
    const g = G.toFile(setFor());
    g.plots[1].parent = 'nope';
    assert.ok(/not in the file/.test(G.fromFile(g, counts, 3).errors[0]));
    const loop = G.toFile(setFor());
    loop.plots[0].parent = 'b';
    assert.ok(G.fromFile(loop, counts, 3).errors.some((e) => /loop/.test(e)));
  });

  test('channels: error if absent in all files, warning if absent in some', () => {
    const f = G.toFile(setFor());
    const r1 = G.fromFile(f, { 'FSC-A': 3, 'SSC-A': 3, 'FITC-A': 3 }, 3);
    assert.ok(!r1.ok && /SSC-W/.test(r1.errors[0]));
    const r2 = G.fromFile(f, Object.assign({}, counts, { 'SSC-W': 2 }), 3);
    assert.ok(r2.ok);
    assert.ok(r2.warnings.some((w) => /SSC-W is missing in 1 of 3/.test(w)));
  });

  suite('Engine gating requests');

  function gridFile() {
    const { xs, ys } = gridData();
    return FC.fcs.write({ datatype: 'F', channels: [{ name: 'X' }, { name: 'Y' }], data: [xs, ys] });
  }
  const plotsFor = () => [
    { id: 'a', parent: 'root', type: '2d', x: Object.assign({ ch: 'X' }, LIN([0, 30])), y: Object.assign({ ch: 'Y' }, LIN([0, 30])), gate: { shape: square } },
    { id: 'b', parent: 'a', type: 'hist', x: Object.assign({ ch: 'X' }, LIN([0, 30])), gate: { shape: { type: 'range', min: 15, max: 30 } } },
  ];

  test('events of a gated population', async () => {
    await client.call('parse', { sampleId: 'g1', buffer: gridFile().buffer });
    const res = await client.call('events', { sampleIds: ['g1'], names: ['X', 'Y'], gating: { plots: plotsFor(), population: 'b' } });
    assert.equal(res.n, 50);
    assert.ok(Array.from(res.columns[0]).every((x) => x >= 15 && x <= 20));
    assert.ok(Array.from(res.columns[1]).every((y) => y >= 10 && y <= 20));
    const sub = await client.call('events', { sampleIds: ['g1'], names: ['X'], max: 20, gating: { plots: plotsFor(), population: 'a' } });
    assert.equal(sub.n, 20);
    assert.equal(sub.total, 100);
  });

  test('gateCounts for several samples, with a missing channel', async () => {
    const z = FC.fcs.write({ datatype: 'F', channels: [{ name: 'X' }], data: [new Float32Array([1, 2, 3])] });
    await client.call('parse', { sampleId: 'g2', buffer: z.buffer });
    const res = await client.call('gateCounts', { sampleIds: ['g1', 'g2'], plots: plotsFor() });
    assert.equal(res[0].total, 900);
    assert.equal(res[0].counts.a, 100);
    assert.equal(res[0].counts.b, 50);
    assert.equal(res[1].counts.a, null);
    assert.equal(res[1].missing.a.join(), 'Y');
  });

  test('autoGate on a histogram returns a range shape', async () => {
    const plots = plotsFor();
    const p = { id: 'c', parent: 'a', type: 'hist', x: Object.assign({ ch: 'Y' }, LIN([0, 30])), gate: null };
    const res = await client.call('autoGate', { sampleId: 'g1', plots: plots.concat([p]), plot: p, fraction: 0.5 });
    assert.equal(res.shape.type, 'range');
    assert.ok(res.fraction >= 0.5);
    await client.call('clear');
  });
})();
