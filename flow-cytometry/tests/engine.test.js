/* Tests for the analysis engine (src/worker/engine.js), the engine client and
 * the demo data generator. On this unbuilt test page there is no inlined
 * worker source, so the client runs the engine on the page ('page' mode);
 * the built app runs the identical code in a Web Worker. */
(function () {
  'use strict';
  const client = FC.engineClient;

  function median(arr) {
    const s = Float64Array.from(arr).sort();
    const n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }

  function sampleFile(nEvents) {
    const a = new Float32Array(nEvents), b = new Float32Array(nEvents);
    for (let i = 0; i < nEvents; i++) { a[i] = i; b[i] = 1000 + 2 * i; }
    return FC.fcs.write({ channels: [{ name: 'FSC-A' }, { name: 'SSC-A' }], data: [a, b] });
  }

  // ---------------------------------------------------------------------------
  suite('Engine');

  test('client falls back to page mode on the test page and answers ping', async () => {
    assert.equal(await client.ready, 'page');
    assert.equal(await client.call('ping'), 'pong');
  });

  test('parse stores the sample and returns metadata without event data', async () => {
    const bytes = sampleFile(100);
    const res = await client.call('parse', { sampleId: 't1', buffer: bytes.buffer });
    assert.ok(res.ok);
    assert.equal(res.meta.nEvents, 100);
    assert.equal(res.meta.channels[1].name, 'SSC-A');
    assert.ok(!('data' in res.meta), 'meta must not carry event data');
  });

  test('columns returns all events in order', async () => {
    const r = await client.call('columns', { sampleId: 't1', channels: [1, 0] });
    assert.equal(r.n, 100);
    assert.equal(r.total, 100);
    assert.equal(r.columns[0][5], 1010);
    assert.equal(r.columns[1][99], 99);
  });

  test('columns subsample: k distinct events, sorted, consistent across channels, reproducible', async () => {
    await client.call('parse', { sampleId: 't2', buffer: sampleFile(5000).buffer });
    const r = await client.call('columns', { sampleId: 't2', channels: [0, 1], max: 300, seed: 7 });
    assert.equal(r.n, 300);
    assert.equal(r.total, 5000);
    const a = r.columns[0];
    for (let i = 1; i < a.length; i++) assert.ok(a[i] > a[i - 1], 'strictly increasing at ' + i);
    for (let i = 0; i < a.length; i++) assert.equal(r.columns[1][i], 1000 + 2 * a[i]);
    const again = await client.call('columns', { sampleId: 't2', channels: [0], max: 300, seed: 7 });
    assert.arrayClose(Array.from(again.columns[0]), Array.from(a), 0);
  });

  test('parse error is returned per file, not thrown', async () => {
    const res = await client.call('parse', { sampleId: 'bad', buffer: new Uint8Array(20).buffer });
    assert.equal(res.ok, false);
    assert.match(res.error, /too short/);
  });

  test('remove and clear forget samples', async () => {
    await client.call('remove', { sampleId: 't1' });
    let msg = '';
    try { await client.call('columns', { sampleId: 't1', channels: [0] }); } catch (e) { msg = e.message; }
    assert.match(msg, /not loaded/);
    await client.call('clear');
    msg = '';
    try { await client.call('columns', { sampleId: 't2', channels: [0] }); } catch (e) { msg = e.message; }
    assert.match(msg, /not loaded/);
  });

  test('unknown request is rejected', async () => {
    let msg = '';
    try { await client.call('nonsense'); } catch (e) { msg = e.message; }
    assert.match(msg, /Unknown engine request/);
  });

  // ---------------------------------------------------------------------------
  suite('Demo data');

  let demo = null;
  const getDemo = () => demo || (demo = FC.demo.generate({ eventsPerFile: 8000 }));
  const byShort = (short) => {
    const d = getDemo();
    const i = d.key.findIndex((k) => k[0] === short);
    return FC.fcs.parse(d.files[i].bytes);
  };

  test('19 files: 1 control + 2 fluorophores × 3 promoters × 3 replicates', () => {
    const d = getDemo();
    assert.equal(d.files.length, 19);
    assert.equal(d.key.length, 19);
    const roles = d.files.map((f) => f.annotation.role);
    assert.equal(roles.filter((r) => r === 'control').length, 1);
    assert.equal(d.files.filter((f) => f.annotation.fluorophore === 'GFP').length, 9);
    assert.equal(d.files.filter((f) => f.annotation.fluorophore === 'RFP').length, 9);
    assert.equal(d.key[1][0], 'G1-1');
    assert.equal(d.key[1][1], 'pTEF1-GFP_R1');
  });

  test('files parse cleanly with BD-like metadata', () => {
    const r = byShort('G1-2');
    assert.equal(r.nEvents, 8000);
    assert.equal(r.warnings.length, 0);
    assert.equal(r.sampleName, 'G1-2');
    assert.equal(r.channels.map((c) => c.name).join(','), 'FSC-A,FSC-H,FSC-W,SSC-A,SSC-H,SSC-W,FITC-A,PE-Texas Red-A,Time');
  });

  test('reproducible with the same seed', () => {
    const a = FC.demo.generate({ eventsPerFile: 500, seed: 3 });
    const b = FC.demo.generate({ eventsPerFile: 500, seed: 3 });
    assert.equal(a.files[4].bytes.length, b.files[4].bytes.length);
    assert.ok(a.files[4].bytes.every((v, i) => v === b.files[4].bytes[i]));
  });

  test('GFP promoters are ordered pTEF1 > pADH1 > pCYC1 > control in the GFP channel', () => {
    const m = ['G1-1', 'G2-1', 'G3-1', 'C1'].map((s) => median(byShort(s).data[6]));
    assert.ok(m[0] > m[1] && m[1] > m[2] && m[2] > m[3], 'medians ' + m.map(Math.round));
  });

  test('RFP strains are at background in the GFP channel and bright in the RFP channel', () => {
    const r = byShort('R1-1');
    const c = byShort('C1');
    const gfpRatio = median(r.data[6]) / median(c.data[6]);
    assert.ok(gfpRatio > 0.8 && gfpRatio < 1.25, 'GFP ratio ' + gfpRatio);
    assert.ok(median(r.data[7]) > 20 * median(c.data[7]));
  });

  test('dim fluorescence includes negative values (instrument noise)', () => {
    const c = byShort('C1');
    assert.ok(c.data[7].some((v) => v < 0));
  });

  test('debris fraction: about 6–12 %, but about 35 % in the messy sample G2-3', () => {
    const frac = (r) => r.data[0].filter((v) => v < 20000).length / r.nEvents;
    const normal = frac(byShort('G1-1'));
    const messy = frac(byShort('G2-3'));
    assert.ok(normal > 0.04 && normal < 0.15, 'normal ' + normal);
    assert.ok(messy > 0.28 && messy < 0.42, 'messy ' + messy);
  });

  test('doublets: wider SSC-W pulses at similar SSC-H', () => {
    const r = byShort('G1-1');
    const w = r.data[5];
    const medW = median(w);
    const wide = w.filter((v) => v > 1.35 * medW).length / r.nEvents;
    assert.ok(wide > 0.05 && wide < 0.2, 'wide fraction ' + wide);
    assert.ok(medW > 60000 && medW < 80000, 'median SSC-W ' + medW);
  });

  test('engine "demo" request loads all files', async () => {
    const res = await client.call('demo', { idPrefix: 'demo-', options: { eventsPerFile: 1000 } });
    assert.equal(res.files.length, 19);
    assert.ok(res.files.every((f) => f.ok));
    assert.equal(res.files[0].sampleId, 'demo-1');
    const cols = await client.call('columns', { sampleId: 'demo-5', channels: [0] });
    assert.equal(cols.n, 1000);
    await client.call('clear');
  });
})();
