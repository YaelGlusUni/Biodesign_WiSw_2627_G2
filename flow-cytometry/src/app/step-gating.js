/* Step 4: gating.
 *
 * The user builds the gating step by step: each plot shows a population
 * (all events, or the result of an earlier gate), with freely chosen channels,
 * as a 2D dot plot or a histogram, and may hold one gate (polygon or interval)
 * that defines a new population. One sample is shown at a time; the gates are
 * the same for every sample, and a table lists the result for all samples. */
(function (FC) {
  'use strict';
  const { h, fmtInt } = FC.util;
  const app = FC.app;
  const state = app.state;
  const TF = FC.transforms;
  const G = FC.gating;

  const SCALES = [['biex', 'log (shows 0 and negatives)'], ['log', 'log (values ≤ 1 on the edge)'], ['linear', 'linear']];
  const DEFAULT_FRACTION = { '2d': 0.75, hist: 0.85 };
  const MAX_EVENTS = 100000;
  const STORE_KEY = 'gating.v1';
  const MIN_EVENTS = 5000;

  // ---------------------------------------------------------------------------
  // State

  function gs() {
    if (!state.gating) {
      state.gating = { display: null, plots: [], resultPop: null, resultPopAuto: true, nextId: 1, notice: null };
      restoreSaved(state.gating);
    }
    return state.gating;
  }

  function save() {
    const g = gs();
    FC.util.store.set(STORE_KEY, { plots: g.plots, resultPop: g.resultPop, resultPopAuto: g.resultPopAuto, nextId: g.nextId });
  }

  /**
   * The last gating set is offered (not applied) if all its channels exist in
   * the loaded files; the user decides whether to use it.
   */
  function restoreSaved(g) {
    const saved = FC.util.store.get(STORE_KEY);
    if (!saved || !Array.isArray(saved.plots) || !saved.plots.length) return;
    const names = new Set(allChannels().map((c) => c.name));
    const ok = saved.plots.every((p) => (!p.x.ch || names.has(p.x.ch)) && (p.type === 'hist' || !p.y || !p.y.ch || names.has(p.y.ch)));
    if (!ok) return;
    g.offer = saved;
  }

  function useOffer() {
    const g = gs();
    const saved = g.offer;
    g.offer = null;
    Object.assign(g, { plots: saved.plots, resultPop: saved.resultPop, resultPopAuto: saved.resultPopAuto !== false, nextId: saved.nextId || saved.plots.length + 1 });
    g.notice = { kind: 'info', text: 'Gates from last time loaded. Check them on a few samples; you can change or remove any of them.' };
    save();
    app.render();
  }

  function offerPanel(g) {
    const saved = g.offer;
    const describe = (p) => {
      const what = p.type === 'hist' ? p.x.ch + ' histogram' : p.x.ch + ' vs ' + (p.y && p.y.ch);
      return h('li', null, h('strong', null, p.name || 'Plot'), ' – ', what, p.gate ? '' : ' (no gate)');
    };
    return h('div.panel.offer', null,
      h('h2', null, 'Gates from last time'),
      h('p', null, 'This browser remembers the gating you set up last time, and it fits the channels of the loaded files:'),
      h('ul', null, saved.plots.map(describe)),
      h('p.small.muted', null, 'Use them to analyse new data exactly like before, or start with empty gating. ',
        'Once you add plots of your own, the gates from last time are replaced.'),
      h('div.row', null,
        h('button.btn.primary', { onclick: useOffer }, 'Use these gates'),
        h('button.btn', { onclick: () => { g.offer = null; app.render(); } }, 'Start with empty gating')));
  }

  const activeFiles = () => app.okFiles().filter((f) => !f.ann || f.ann.role !== 'exclude');
  const fileById = (id) => app.okFiles().find((f) => f.id === id);
  const plotById = (id) => gs().plots.find((p) => p.id === id);
  const displayName = (f) => (f.ann ? f.ann.displayName : f.fileName);

  function allChannels() {
    const det = state.channels.detected;
    return det ? det.union : [];
  }

  function channelRange(name) {
    for (const f of app.okFiles()) {
      const c = f.meta.channels.find((x) => x.name === name);
      if (c && c.range) return c.range;
    }
    return null;
  }

  const defaultScale = (ch) => (/(-|\s|_)W$|width|tof|time/i.test(ch || '') ? 'linear' : 'biex');

  function popName(id) {
    if (id === 'root') return 'All events';
    const p = plotById(id);
    return p ? p.name || 'Gate in plot ' + p.id.slice(1) : '?';
  }

  const gatedPlots = () => gs().plots.filter((p) => p.gate && p.x.range && (p.type === 'hist' || (p.y && p.y.range)));

  function plotReady(p) {
    return p.x.ch && (p.type === 'hist' || (p.y && p.y.ch));
  }

  /** Population used for fluorescence results: chosen by the user, or the last scatter gate. */
  function resultPopulation() {
    const g = gs();
    if (!g.resultPopAuto && g.resultPop && (g.resultPop === 'root' || (plotById(g.resultPop) && plotById(g.resultPop).gate))) return g.resultPop;
    return autoResultPopulation();
  }

  function autoResultPopulation() {
    const m = state.channels.mapping || {};
    const fl = FC.channels.FLUORS.map((f) => m[FC.channels.roleOf(f.key)]).filter(Boolean);
    const cand = gatedPlots().filter((p) => !G.channelsOf(p).some((c) => fl.indexOf(c) >= 0));
    return cand.length ? cand[cand.length - 1].id : 'root';
  }

  // ---------------------------------------------------------------------------
  // Data from the engine

  const cache = new Map();
  function gatingSpec(popId) {
    if (popId === 'root') return { plots: [], population: 'root' };
    return { plots: G.chain(gs().plots, popId), population: popId };
  }

  async function fetchPopulation(sampleId, names, popId, max) {
    max = max || MAX_EVENTS;
    const spec = gatingSpec(popId);
    const key = sampleId + '§' + names.join(',') + '§' + max + '§' + JSON.stringify(spec) + '§' + state.channels.signature;
    if (cache.has(key)) return cache.get(key);
    const pr = app.engine.call('events', { sampleIds: [sampleId], names, max, seed: 5, gating: spec });
    cache.set(key, pr);
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    try { return await pr; } catch (e) { cache.delete(key); throw e; }
  }

  let displayCounts = null; // { total, counts, missing } for the shown sample
  let allCounts = null;     // [{ sampleId, total, counts, missing }]

  async function refreshCounts() {
    const g = gs();
    if (!g.display) return;
    const res = await app.engine.call('gateCounts', { sampleIds: [g.display], plots: gatedPlots() });
    displayCounts = res[0];
    updateLiveText();
  }

  let allTimer = null;
  function scheduleAllCounts() {
    clearTimeout(allTimer);
    allTimer = setTimeout(async () => {
      const ids = activeFiles().map((f) => f.id);
      allCounts = await app.engine.call('gateCounts', { sampleIds: ids, plots: gatedPlots() });
      renderTable();
      scheduleOverview();
    }, 250);
  }

  // ---------------------------------------------------------------------------
  // Plot views (canvas + editor objects survive re-rendering)

  const views = {};

  function viewFor(p) {
    let v = views[p.id];
    if (v && v.type !== p.type) { delete views[p.id]; v = null; }
    if (!v) {
      const plot = p.type === 'hist' ? new FC.plots.Histogram({ width: 440, height: 340 }) : new FC.plots.Scatter({ width: 440, height: 380 });
      v = { type: p.type, plot, token: 0, autoSeq: 0, msg: h('div.small'), stats: h('div.gate-stats'), info: h('div.small.muted'), hint: h('div.small.hint') };
      v.editor = new FC.plots.GateEditor(plot, {
        kind: p.type === 'hist' ? 'range' : 'polygon',
        onChange: (shape) => {
          // a gate edited by hand is no longer an automatic gate: hide its slider
          const wasAuto = !!(p.gate && p.gate.auto);
          setMsg(v, '');
          onGateChanged(p.id, shape, null);
          if (wasAuto) app.render();
        },
        label: () => gateLabel(p.id),
        onModeChange: (mode) => { v.drawing = mode === 'drawing'; app.render(); },
      });
      views[p.id] = v;
    }
    return v;
  }

  function setMsg(v, text, warn) {
    v.msg.textContent = text || '';
    v.msg.className = 'small ' + (warn ? 'status-warn' : 'muted');
  }

  function axisObj(a) {
    return { T: TF.make(a.tf), range: a.range, label: a.ch };
  }

  const needsAxis = (axis) => !!axis && !(axis.range && axis.tf && axis.tf.type === axis.scale);
  const axesPending = {};

  /**
   * Axis ranges are set once, from a subsample of all samples (so that dim and
   * bright samples fit on the same axes), and then kept.
   */
  function ensureAxes(p) {
    if (!needsAxis(p.x) && !(p.type !== 'hist' && needsAxis(p.y))) return Promise.resolve();
    if (axesPending[p.id]) return axesPending[p.id];
    const names = p.type === 'hist' ? [p.x.ch] : [p.x.ch, p.y.ch];
    const pr = (async () => {
      const pool = await app.engine.call('events', { sampleIds: activeFiles().map((f) => f.id), names, max: 40000, seed: 11, gating: gatingSpec(p.parent) });
      for (const [axis, k] of [[p.x, 0], [p.type === 'hist' ? null : p.y, 1]]) {
        if (!needsAxis(axis)) continue;
        const col = pool.n ? pool.columns[k] : new Float32Array([0, 1]);
        const auto = TF.autoAxis(TF.sortedCopy(col), axis.scale, channelRange(axis.ch));
        axis.tf = auto.tf;
        axis.range = auto.range;
      }
      save();
      if (p.gate) {
        refreshCounts();
        scheduleAllCounts();
        for (const id of G.descendants(gs().plots, p.id)) { const c = plotById(id); if (c) refreshPlot(c); }
      }
    })();
    axesPending[p.id] = pr;
    const done = () => { delete axesPending[p.id]; };
    pr.then(done, done);
    return pr;
  }

  async function refreshPlot(p) {
    const v = viewFor(p);
    const my = ++v.token;
    const g = gs();
    if (!plotReady(p)) { v.plot.setMessage('Choose the channel' + (p.type === 'hist' ? '' : 's') + ' above'); v.info.textContent = ''; return; }
    if (p.parent !== 'root' && !(plotById(p.parent) && plotById(p.parent).gate)) {
      v.plot.setMessage('The population this plot shows has no gate'); return;
    }
    const names = p.type === 'hist' ? [p.x.ch] : [p.x.ch, p.y.ch];
    if (!v.plot.data) v.plot.setMessage('loading…');
    try {
      const ev = await fetchPopulation(g.display, names, p.parent);
      if (my !== v.token) return;
      if (ev.skipped.length) {
        const s = ev.skipped[0];
        v.plot.setMessage(s.error || 'This sample has no channel ' + s.missing.join(', '));
        v.info.textContent = '';
        return;
      }
      await ensureAxes(p);
      if (my !== v.token) return;
      if (p.type === 'hist') v.plot.setData({ values: ev.columns[0], xAxis: axisObj(p.x) });
      else v.plot.setData({ x: ev.columns[0], y: ev.columns[1], xAxis: axisObj(p.x), yAxis: axisObj(p.y) });
      v.editor.setShape(p.gate ? p.gate.shape : null);
      v.info.textContent = fmtInt(ev.n) + ' events of "' + popName(p.parent) + '" shown' +
        (ev.n < ev.total ? ' (random subset of ' + fmtInt(ev.total) + ')' : '') +
        (v.plot.offScale ? '; ' + fmtInt(v.plot.offScale) + ' off-scale events drawn on the edges' : '') + '.';
    } catch (e) {
      if (my === v.token) v.plot.setMessage('Could not draw: ' + e.message);
    }
  }

  function refreshAllPlots() {
    for (const p of gs().plots) refreshPlot(p);
  }

  // ---------------------------------------------------------------------------
  // Gate changes

  function gateLabel(plotId) {
    const p = plotById(plotId);
    if (!p || !p.gate) return '';
    const pct = popPercent(plotId);
    return (p.name || 'Gate') + (pct === null ? '' : '  ' + pct.toFixed(1) + ' %');
  }

  function popCount(id, counts) {
    counts = counts || displayCounts;
    if (!counts) return null;
    if (id === 'root') return counts.total;
    const c = counts.counts[id];
    return c === undefined ? null : c;
  }

  function popPercent(id, counts) {
    const p = plotById(id);
    if (!p) return null;
    const c = popCount(id, counts), par = popCount(p.parent, counts);
    return c === null || !par ? null : (100 * c) / par;
  }

  /** auto: { fraction, sample } when the gate was set automatically, else null. */
  async function onGateChanged(plotId, shape, auto) {
    const p = plotById(plotId);
    if (!p) return;
    if (!p.name) p.name = defaultGateName(p);
    p.gate = shape ? (auto ? { shape, auto } : { shape }) : null;
    save();
    await refreshCounts();
    for (const id of G.descendants(gs().plots, plotId)) { const c = plotById(id); if (c) refreshPlot(c); }
    scheduleAllCounts();
    scheduleOverview();
    if (views[plotId]) views[plotId].plot.drawOverlay();
  }

  function defaultGateName(p) {
    const n = gs().plots.filter((q) => q.name).length + 1;
    return 'Gate ' + n;
  }

  /** Children of a plot lose their population when its gate or the plot goes: show the grandparent instead. */
  function reparentChildren(p) {
    const moved = gs().plots.filter((c) => c.parent === p.id);
    for (const c of moved) c.parent = p.parent;
    return moved.length;
  }

  // ---------------------------------------------------------------------------
  // Actions

  function addPlot(spec) {
    const g = gs();
    const last = gatedPlots().slice(-1)[0];
    const p = Object.assign({
      id: 'p' + g.nextId++, parent: last ? last.id : 'root', type: '2d', name: '',
      x: { ch: '', scale: 'biex' }, y: { ch: '', scale: 'biex' }, gate: null,
    }, spec || {});
    g.plots.push(p);
    save();
    return p;
  }

  async function quickStart() {
    const m = (state.channels.detected && state.channels.detected.mapping) || {};
    if (!m.fscA || !m.sscA) { gs().notice = { kind: 'warn', text: 'FSC-A / SSC-A were not found automatically; please add the plots yourself.' }; app.render(); return; }
    const cells = addPlot({ parent: 'root', name: 'Cells', x: { ch: m.fscA, scale: 'biex' }, y: { ch: m.sscA, scale: 'biex' } });
    let singlets;
    if (m.sscW) singlets = addPlot({ parent: cells.id, type: 'hist', name: 'Singlets', x: { ch: m.sscW, scale: 'linear' }, y: null });
    else if (m.fscH) singlets = addPlot({ parent: cells.id, name: 'Singlets', x: { ch: m.fscA, scale: 'biex' }, y: { ch: m.fscH, scale: 'biex' } });
    app.render();
    await autoGate(cells, DEFAULT_FRACTION['2d']);
    if (singlets) await autoGate(singlets, DEFAULT_FRACTION.hist);
    gs().notice = { kind: 'info', text: 'Standard gates added and set automatically on "' + displayName(fileById(gs().display)) + '". Please check them, adjust if needed, and look at other samples with ◀ ▶.' };
    app.render();
  }

  /**
   * Set the gate automatically on the sample shown. live = called while the
   * slider moves: no re-render (it would replace the slider being dragged).
   */
  async function autoGate(p, fraction, live) {
    const v = viewFor(p);
    const seq = ++v.autoSeq;
    const fail = (text) => { if (seq !== v.autoSeq) return; setMsg(v, text, true); if (!live) app.render(); };
    try { await ensureAxes(p); } catch (e) { fail('Automatic gate failed: ' + e.message); return; }
    if (!p.x.range || (p.type !== 'hist' && !p.y.range)) { fail('Automatic gate: choose the channels first.'); return; }
    const sampleId = gs().display;
    let res;
    try {
      res = await app.engine.call('autoGate', { sampleId, plots: gs().plots.filter((q) => q.gate || q.id === p.id), plot: p, fraction });
    } catch (e) { fail('Automatic gate failed: ' + e.message); return; }
    if (seq !== v.autoSeq) return; // a newer slider position is being computed
    if (res.error) { fail(res.error); return; }
    v.editor.setShape(res.shape);
    const f = fileById(sampleId);
    setMsg(v, 'Set automatically on "' + (f ? displayName(f) : '?') + '": the gate holds ' + (100 * res.fraction).toFixed(1) +
      ' % of "' + popName(p.parent) + '" there. Editing the gate by hand ends automatic mode.');
    const wasAuto = !!(p.gate && p.gate.auto);
    await onGateChanged(p.id, res.shape, { fraction, sample: f ? f.fileName : null });
    if (!live || !wasAuto) app.render();
  }

  function deletePlot(p) {
    const n = p.gate ? reparentChildren(p) : 0;
    gs().plots = gs().plots.filter((q) => q.id !== p.id);
    delete views[p.id];
    if (n) gs().notice = { kind: 'info', text: n + ' plot(s) that showed "' + popName(p.id) + '" now show "' + popName(p.parent) + '".' };
    save();
    refreshCounts();
    scheduleAllCounts();
    app.render();
  }

  function clearGate(p) {
    const n = reparentChildren(p);
    if (n) gs().notice = { kind: 'info', text: n + ' plot(s) that showed "' + popName(p.id) + '" now show "' + popName(p.parent) + '".' };
    if (views[p.id]) views[p.id].editor.setShape(null);
    onGateChanged(p.id, null);
    app.render();
  }

  function removeAll() {
    if (!confirm('Remove all plots and gates?')) return;
    const g = gs();
    g.plots = [];
    g.resultPopAuto = true;
    g.overviewPlot = null;
    g.notice = null;
    for (const k in views) delete views[k];
    save();
    refreshCounts();
    scheduleAllCounts();
    app.render();
  }

  function setDisplay(id) {
    gs().display = id;
    for (const k in views) setMsg(views[k], '');
    app.render();
  }

  // ---------------------------------------------------------------------------
  // Rendering

  let liveTable = null;
  let liveTree = null;

  function updateLiveText() {
    for (const p of gs().plots) {
      const v = views[p.id];
      if (!v) continue;
      v.plot.drawOverlay();
      v.stats.replaceChildren();
      if (p.gate && displayCounts) {
        const c = popCount(p.id), par = popCount(p.parent), tot = displayCounts.total;
        if (c === null) v.stats.textContent = 'Not available in this sample.';
        else {
          v.stats.append(h('strong', null, (p.name || 'Gate') + ': ' + fmtInt(c)),
            ' of ' + fmtInt(par) + ' events (' + (par ? (100 * c / par).toFixed(1) : '–') + ' % of "' + popName(p.parent) + '", ' +
            (tot ? (100 * c / tot).toFixed(1) : '–') + ' % of all events)');
        }
      }
    }
    if (liveTree) liveTree.replaceChildren(...treeNodes());
  }

  function treeNodes() {
    const g = gs();
    const res = resultPopulation();
    const node = (id, depth) => {
      const c = popCount(id);
      const pct = id === 'root' ? null : popPercent(id);
      const kids = g.plots.filter((p) => p.parent === id && p.gate);
      return [h('div.tree-node', { style: { paddingLeft: depth * 1.2 + 'rem' } },
        depth ? '└ ' : '',
        h('strong', null, popName(id)),
        ' ', h('span.muted', null, c === null ? (displayCounts ? 'not available' : '') : fmtInt(c) + (pct === null ? '' : ' (' + pct.toFixed(1) + ' %)')),
        id === res ? h('span.badge', { title: 'Fluorescence results are computed on this population' }, '★ used for results') : null,
        id === res && c !== null && c < MIN_EVENTS ? h('span.status-warn.small', null, '  ⚠ fewer than ' + fmtInt(MIN_EVENTS) + ' events') : null)]
        .concat(...kids.map((k) => node(k.id, depth + 1)));
    };
    return node('root', 0);
  }

  function guide() {
    const g = gs();
    return h('details.explain.panel.guide', { open: !g.plots.length },
      h('summary', null, 'How to gate – read me first'),
      h('div.guide-grid', null,
        h('div', null,
          h('h3', null, 'Step by step'),
          h('p', null, 'Add a plot, choose which population it shows and which channels to plot. Draw a gate around the events you want to keep. ',
            'The gated population can then be shown in the next plot, and so on.'),
          h('p', null, h('strong', null, 'Gates are set once and applied unchanged to every sample'),
            ', so all samples are analysed in the same way and their results are comparable. Set the gates on a representative sample, ',
            'then step through the other samples with ◀ ▶ and check the table at the bottom.')),
        h('div', null,
          h('h3', null, 'What do -A, -H and -W mean?'),
          h('p', null, 'Each particle produces a short light pulse as it passes the laser. Every detector reports three numbers for it: ',
            h('strong', null, 'A'), ' (area), the total signal of the pulse; ',
            h('strong', null, 'H'), ' (height), its maximum; and ',
            h('strong', null, 'W'), ' (width), how long it lasts.'),
          h('p', null, 'Two cells stuck together pass the laser one after the other: the pulse gets longer (larger W, larger A) with about the same height. ',
            'This is how the singlet gate (2) finds doublets. Fluorescence and cell size are measured with the area signal (-A).')),
        h('div', null,
          h('h3', null, '1 · Cells'),
          h('p', null, 'Dot plot FSC-A vs SSC-A (log axes). FSC reflects cell size, SSC internal complexity. Debris and electronic noise sit at low FSC and SSC; ',
            'the yeast cells form the main dense cloud. Draw the gate around that cloud, not too tightly.')),
        h('div', null,
          h('h3', null, '2 · Single cells'),
          h('p', null, 'Budding yeast and cell clumps pass the laser as one particle and give longer pulses. Show the ', h('em', null, 'Cells'),
            ' population as a histogram of SSC-W (pulse width): single cells form the main peak, doublets and clumps the tail to the right. ',
            'Set the interval around the main peak. (Alternative: dot plot SSC-H vs SSC-W.)')),
        h('div', null,
          h('h3', null, '3 · Positive fluorescence (optional)'),
          h('p', null, 'Show the single cells as a histogram of a fluorescence channel (e.g. GFP). Select the non-fluorescent control with the sample selector: ',
            'its signal is autofluorescence. Cells above the control’s distribution are positive. The Results step also computes "% positive" ',
            'from the control automatically, so a manual gate is not required.'))),
      h('p.small.muted', null, 'Drawing: click to place corners, click the first corner (or double-click) to close. Drag corners or the whole gate to adjust, ',
        'double-click an edge to add a corner, right-click a corner to remove it. "Auto gate" keeps the densest part of the population (the chosen %).'));
  }

  // ---------------------------------------------------------------------------
  // Gate file

  function gateFileObject() {
    const g = gs();
    return G.toFile({ plots: g.plots, resultPop: g.resultPop, resultPopAuto: g.resultPopAuto }, { app: 'yeast flow cytometry app, build ' + FC.BUILD });
  }

  function saveGateFile() {
    const g = gs();
    const obj = gateFileObject();
    const d = new Date();
    const stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    FC.util.downloadText('gates_' + stamp + '.json', JSON.stringify(obj, null, 2), 'application/json');
    g.notice = { kind: 'info', text: 'Gates saved as a file (' + g.plots.length + ' plot' + (g.plots.length === 1 ? '' : 's') + '). Load it later with "Load gates…" to analyse other data in exactly the same way.' };
    app.render();
  }

  async function loadGateFile() {
    const g = gs();
    const picked = await FC.util.pickTextFile('.json,application/json');
    if (!picked) return;
    let obj;
    try { obj = JSON.parse(picked.text); } catch (e) {
      g.notice = { kind: 'err', text: '"' + picked.name + '" is not a valid JSON file.' };
      app.render();
      return;
    }
    const counts = {};
    for (const c of allChannels()) counts[c.name] = c.count;
    const res = G.fromFile(obj, counts, app.okFiles().length);
    if (!res.ok) {
      g.notice = { kind: 'err', text: 'Could not load "' + picked.name + '": ' + res.errors.join(' ') };
      app.render();
      return;
    }
    if (g.plots.length && !confirm('Replace your current ' + g.plots.length + ' plot(s) and gates with the ones from "' + picked.name + '"?')) return;
    Object.assign(g, res.set, { offer: null, overviewPlot: null });
    for (const k in views) delete views[k];
    save();
    const auto = res.set.plots.filter((p) => p.gate && p.gate.auto).length;
    g.notice = {
      kind: res.warnings.length ? 'warn' : 'info',
      text: 'Loaded ' + res.set.plots.length + ' plot(s) from "' + picked.name + '"' +
        (obj.created ? ' (saved ' + String(obj.created).slice(0, 10) + ')' : '') + '. The gates are used exactly as saved' +
        (auto ? ', including automatic ones (they are not recalculated on the new data)' : '') + '. ' + res.warnings.join(' '),
    };
    refreshCounts();
    scheduleAllCounts();
    app.render();
  }

  // ---------------------------------------------------------------------------
  // Overview: one plot for every sample, as small plots

  const TW = 210, TH = 180;
  const thumbs = {};
  let liveOverview = null;
  let overviewTimer = null;

  function overviewPlot() {
    const g = gs();
    const gated = gatedPlots();
    if (g.overviewPlot && gated.some((p) => p.id === g.overviewPlot)) return plotById(g.overviewPlot);
    const res = plotById(resultPopulation());
    return res && res.gate ? res : gated[gated.length - 1] || null;
  }

  function thumbFor(sampleId, p) {
    let t = thumbs[sampleId];
    if (t && t.type !== p.type) t = null;
    if (!t) {
      const opts = { width: TW, height: TH, readout: false, margin: { left: 38, right: 6, top: 6, bottom: 24 } };
      const plot = p.type === 'hist' ? new FC.plots.Histogram(Object.assign({ bins: 80, yLabel: '' }, opts)) : new FC.plots.Scatter(Object.assign({ binPx: 3 }, opts));
      const editor = new FC.plots.GateEditor(plot, { kind: p.type === 'hist' ? 'range' : 'polygon', readOnly: true, small: true });
      t = { type: p.type, plot, editor, token: 0, title: h('div.thumb-title'), pct: h('div.thumb-pct') };
      t.card = h('div.thumb', { onclick: () => { setDisplay(sampleId); window.scrollTo({ top: 0, behavior: 'smooth' }); }, title: 'show this sample above' },
        t.title, plot.el, t.pct);
      thumbs[sampleId] = t;
    }
    return t;
  }

  function scheduleOverview() {
    clearTimeout(overviewTimer);
    overviewTimer = setTimeout(refreshOverview, 120);
  }

  function refreshOverview() {
    if (!liveOverview || !liveOverview.isConnected) return;
    const p = overviewPlot();
    const files = activeFiles();
    if (!p) { liveOverview.replaceChildren(h('p.muted', null, 'Set a gate first.')); return; }
    const byId = allCounts ? new Map(allCounts.map((c) => [c.sampleId, c])) : new Map();
    const stats = allCounts ? outlierStats([p], files, byId) : {};
    const names = p.type === 'hist' ? [p.x.ch] : [p.x.ch, p.y.ch];
    const label = (a) => ({ T: TF.make(a.tf), range: a.range, label: '' });
    const cards = files.map((f) => {
      const t = thumbFor(f.id, p);
      t.title.textContent = displayName(f);
      const c = byId.get(f.id);
      const n = c ? popCount(p.id, c) : null;
      const pct = c ? popPercent(p.id, c) : null;
      const out = isOutlier(stats, p.id, pct);
      t.pct.textContent = !c ? '…' : n === null ? 'missing channel' : pct.toFixed(1) + ' % (' + fmtInt(n) + ')';
      t.card.className = 'thumb' + (out ? ' outlier' : '') + (f.id === gs().display ? ' current' : '') + (c && n === null ? ' missing' : '');
      t.card.title = out ? 'Differs strongly from the median of all samples (' + stats[p.id].med.toFixed(1) + ' %). Click to show this sample above.' : 'Click to show this sample above.';
      // data (cached per sample and population)
      const my = ++t.token;
      fetchPopulation(f.id, names, p.parent, 6000).then((ev) => {
        if (my !== t.token) return;
        if (ev.skipped.length) { t.plot.setMessage('n/a'); return; }
        if (p.type === 'hist') t.plot.setData({ values: ev.columns[0], xAxis: label(p.x) });
        else t.plot.setData({ x: ev.columns[0], y: ev.columns[1], xAxis: label(p.x), yAxis: label(p.y) });
        t.editor.setShape(p.gate ? p.gate.shape : null);
      }, () => { if (my === t.token) t.plot.setMessage('n/a'); });
      return t.card;
    });
    liveOverview.replaceChildren(h('div.thumb-grid', null, cards));
  }

  function overviewPanel() {
    const g = gs();
    const gated = gatedPlots();
    if (!gated.length) return null;
    const cur = overviewPlot();
    const sel = h('select', {
      'aria-label': 'plot shown in the overview',
      onchange: (e) => { g.overviewPlot = e.target.value; refreshOverview(); },
    }, gated.map((p) => h('option', { value: p.id }, (p.name || 'Gate') + ' – ' +
      (p.type === 'hist' ? p.x.ch + ' histogram' : p.x.ch + ' vs ' + p.y.ch) + ' (showing ' + popName(p.parent) + ')')));
    sel.value = cur.id;
    liveOverview = h('div');
    return h('div.panel', null,
      h('div.row', null, h('h2', null, 'Overview: every sample with the same gate'), h('span.spacer'), h('label.small', null, 'Plot: ', sel)),
      h('p.small.muted', null, 'Each small plot shows one sample (a random subset of up to 6,000 events). ',
        'Check that the gate fits the population in every sample. Highlighted samples keep a very different share than the others. Click a sample to show it above.'),
      liveOverview);
  }

  function toolbar() {
    const g = gs();
    const files = activeFiles();
    const idx = files.findIndex((f) => f.id === g.display);
    const sel = h('select', { 'aria-label': 'sample shown', onchange: (e) => setDisplay(e.target.value) },
      files.map((f) => h('option', { value: f.id }, displayName(f) + (f.ann && f.ann.role === 'control' ? '  (control)' : ''))));
    sel.value = g.display;
    return h('div.panel.row.gating-toolbar', null,
      h('strong', null, 'Sample shown:'),
      h('button.btn.small', { title: 'previous sample', disabled: idx <= 0, onclick: () => setDisplay(files[idx - 1].id) }, '◀'),
      sel,
      h('button.btn.small', { title: 'next sample', disabled: idx >= files.length - 1, onclick: () => setDisplay(files[idx + 1].id) }, '▶'),
      h('span.muted.small', null, (idx + 1) + ' of ' + files.length),
      h('span.spacer'),
      h('span.small.muted', null, 'Gates apply to all samples.'),
      h('button.btn.small', { onclick: loadGateFile, title: 'Use gates saved earlier as a file' }, 'Load gates…'),
      g.plots.length ? h('button.btn.small', { onclick: saveGateFile, title: 'Save all plots and gates as a file (JSON)' }, 'Save gates…') : null,
      g.plots.length ? h('button.btn.small', { onclick: removeAll }, 'Remove all plots') : null);
  }

  function channelSelect(value, onChange, label) {
    const fl = state.channels.mapping || {};
    const s = h('select', { 'aria-label': label, onchange: (e) => onChange(e.target.value) },
      h('option', { value: '' }, '— channel —'),
      allChannels().map((c) => h('option', { value: c.name },
        c.name + (c.label ? ' (' + c.label + ')' : '') + FC.channels.FLUORS.filter((f) => fl[FC.channels.roleOf(f.key)] === c.name).map((f) => ' – ' + f.key).join(''))));
    s.value = value || '';
    return s;
  }

  function scaleSelect(value, onChange, label) {
    const s = h('select', { 'aria-label': label, onchange: (e) => onChange(e.target.value) }, SCALES.map(([v, t]) => h('option', { value: v }, t)));
    s.value = value;
    return s;
  }

  function confirmLoseGate(p, what) {
    return !p.gate || confirm('Changing the ' + what + ' removes the gate of this plot. Continue?');
  }

  function plotCard(p, index) {
    const g = gs();
    const v = viewFor(p);
    const parentOpts = ['root'].concat(gatedPlots().filter((q) => q.id !== p.id && G.descendants(g.plots, p.id).indexOf(q.id) < 0).map((q) => q.id));
    const parentSel = h('select', {
      'aria-label': 'population shown',
      onchange: (e) => { p.parent = e.target.value; save(); app.render(); },
    }, parentOpts.map((id) => h('option', { value: id }, popName(id))));
    parentSel.value = p.parent;

    const typeSel = h('select', {
      'aria-label': 'plot type',
      onchange: (e) => {
        if (!confirmLoseGate(p, 'plot type')) { e.target.value = p.type; return; }
        if (p.gate) reparentChildren(p);
        p.type = e.target.value;
        p.gate = null;
        if (p.type === 'hist') p.y = null;
        else p.y = { ch: '', scale: 'biex' };
        save();
        onGateChanged(p.id, null);
        app.render();
      },
    }, h('option', { value: '2d' }, 'Dot plot (2 channels)'), h('option', { value: 'hist' }, 'Histogram (1 channel)'));
    typeSel.value = p.type;

    const axisControls = (axis, key, label) => h('div.axis-pick', null,
      h('span.small', null, label + ': '),
      channelSelect(axis.ch, (val) => {
        if (!confirmLoseGate(p, 'channel')) { app.render(); return; }
        if (p.gate) { reparentChildren(p); p.gate = null; onGateChanged(p.id, null); }
        axis.ch = val;
        axis.scale = defaultScale(val);
        axis.range = null;
        save();
        app.render();
      }, label + ' channel'),
      scaleSelect(axis.scale, (val) => {
        axis.scale = val;
        axis.range = null;
        if (p.gate) setMsg(v, 'Scale changed: the gate keeps its corner points; please check it.', true);
        save();
        app.render();
      }, label + ' scale'));

    const auto = p.gate && p.gate.auto;
    const autoFraction = auto ? auto.fraction : DEFAULT_FRACTION[p.type];
    let slider = null;
    if (auto) {
      const fracLabel = h('span.small.frac', null, Math.round(autoFraction * 100) + ' %');
      let timer = null;
      slider = h('label.row.small.auto-slider', { title: 'Share of the population the automatic gate keeps (in the sample shown)' },
        'Automatic gate – keep',
        h('input', {
          type: 'range', min: 0.3, max: 0.99, step: 0.01, value: autoFraction, 'aria-label': 'fraction kept by the automatic gate',
          oninput: (e) => {
            const f = parseFloat(e.target.value);
            fracLabel.textContent = Math.round(f * 100) + ' %';
            clearTimeout(timer);
            timer = setTimeout(() => autoGate(p, f, true), 60);
          },
        }),
        fracLabel);
    }
    const ready = plotReady(p);
    const nameInput = h('input.gate-name', {
      type: 'text', value: p.name, placeholder: 'name of the gated population',
      onchange: (e) => { p.name = e.target.value.trim(); save(); app.render(); },
    });

    v.hint.textContent = v.drawing
      ? (p.type === 'hist' ? 'Press and drag across the histogram to set the interval. Esc cancels.' : 'Click to place corners; click the first corner or double-click to finish. Esc cancels, Backspace removes the last corner.')
      : '';

    const card = h('div.panel.plot-card', null,
      h('div.row', null,
        h('h2', null, 'Plot ' + (index + 1)),
        h('span.small', null, 'showing ', parentSel),
        h('span.spacer'),
        h('button.btn.small', { title: 'delete this plot', onclick: () => { if (confirm('Delete plot ' + (index + 1) + (p.gate ? ' and its gate "' + p.name + '"' : '') + '?')) deletePlot(p); } }, '✕')),
      h('div.row.plot-controls', null, typeSel),
      h('div.plot-controls', null,
        axisControls(p.x, 'x', 'X'),
        p.type === '2d' ? axisControls(p.y, 'y', 'Y') : null),
      v.plot.el,
      v.hint,
      h('div.row.gate-tools', null,
        nameInput,
        v.drawing
          ? h('button.btn.small', { onclick: () => v.editor.cancel() }, 'Cancel drawing')
          : h('button.btn.small.primary', { disabled: !ready, onclick: () => { if (!p.name) { p.name = defaultGateName(p); save(); } v.editor.startDrawing(); } }, p.gate ? 'Redraw gate' : 'Draw gate'),
        auto ? null : h('button.btn.small', { disabled: !ready, onclick: () => autoGate(p, autoFraction), title: 'Gate the densest part of the population automatically; then adjust the share it keeps with a slider' }, 'Auto gate'),
        p.gate ? h('button.btn.small', { onclick: () => clearGate(p) }, 'Remove gate') : null),
      slider,
      v.msg,
      v.stats,
      v.info);
    return card;
  }

  function resultSelect() {
    const g = gs();
    const cur = resultPopulation();
    const s = h('select', {
      'aria-label': 'population used for results',
      onchange: (e) => {
        g.resultPopAuto = e.target.value === '__auto';
        g.resultPop = g.resultPopAuto ? null : e.target.value;
        save();
        app.render();
      },
    },
    h('option', { value: '__auto' }, 'automatic (last scatter gate: ' + popName(autoResultPopulation()) + ')'),
    ['root'].concat(gatedPlots().map((p) => p.id)).map((id) => h('option', { value: id }, popName(id))));
    s.value = g.resultPopAuto ? '__auto' : cur;
    return h('label.small', null, 'Fluorescence results use: ', s);
  }

  /** Per gate: median % of parent over all samples and the tolerance beyond which a sample is highlighted. */
  function outlierStats(gates, files, byId) {
    const stats = {};
    for (const p of gates) {
      const vals = files.map((f) => popPercent(p.id, byId.get(f.id))).filter((x) => x !== null).sort((a, b) => a - b);
      const med = vals.length ? TF.quantileSorted(Float64Array.from(vals), 0.5) : null;
      const mad = vals.length ? TF.quantileSorted(Float64Array.from(vals.map((x) => Math.abs(x - med)).sort((a, b) => a - b)), 0.5) : 0;
      stats[p.id] = { med, tol: Math.max(5, 3 * 1.4826 * mad) };
    }
    return stats;
  }

  function isOutlier(stats, plotId, pct) {
    const st = stats[plotId];
    return !!st && st.med !== null && pct !== null && Math.abs(pct - st.med) > st.tol;
  }

  function renderTable() {
    if (!liveTable) return;
    const g = gs();
    const gates = gatedPlots();
    const files = activeFiles();
    if (!gates.length) { liveTable.replaceChildren(h('p.muted', null, 'No gates yet.')); return; }
    if (!allCounts) { liveTable.replaceChildren(h('p.muted', null, 'computing…')); return; }
    const byId = new Map(allCounts.map((c) => [c.sampleId, c]));
    const stats = outlierStats(gates, files, byId);
    const res = resultPopulation();
    const rows = files.map((f) => {
      const c = byId.get(f.id);
      if (!c) return null;
      return h('tr', { class: f.id === g.display ? 'current' : '', onclick: () => setDisplay(f.id), title: 'show this sample' },
        h('td', null, displayName(f)),
        h('td.num', null, fmtInt(c.total)),
        gates.map((p) => {
          const n = popCount(p.id, c);
          if (n === null) return h('td.num.status-warn', { title: 'missing channel' }, 'missing ' + (c.missing[p.id] || []).join(', '));
          const pct = popPercent(p.id, c);
          const out = stats[p.id].med !== null && Math.abs(pct - stats[p.id].med) > stats[p.id].tol;
          const low = p.id === res && n < MIN_EVENTS;
          return h('td.num', { class: (out ? 'outlier ' : '') + (low ? 'low' : ''), title: out ? 'differs strongly from the median (' + stats[p.id].med.toFixed(1) + ' %)' : '' },
            fmtInt(n), h('span.muted', null, ' (' + pct.toFixed(1) + ' %)'), low ? ' ⚠' : '');
        }));
    });
    liveTable.replaceChildren(
      h('div.table-scroll', null, h('table.data.counts', null,
        h('thead', null, h('tr', null, h('th', null, 'Sample'), h('th', null, 'All events'),
          gates.map((p) => h('th', null, p.name || 'Gate', p.id === res ? ' ★' : '', h('div.muted.small', null, 'count (% of ' + popName(p.parent) + ')'))))),
        h('tbody', null, rows))),
      h('p.small.muted', null, 'Highlighted: % far from the median of all samples (check the gate on that sample). ⚠: fewer than ' +
        fmtInt(MIN_EVENTS) + ' events in the population used for results. Click a row to show that sample.'));
  }

  function gatingView() {
    const g = gs();
    const files = activeFiles();
    if (!files.length) return h('div', null, h('div.panel', null, 'All files are excluded (step 3).'), app.stepNav());
    if (!files.some((f) => f.id === g.display)) g.display = (files.find((f) => f.ann && f.ann.role !== 'control') || files[0]).id;

    liveTree = h('div.tree');
    liveTable = h('div');
    const wrap = h('div', null, guide(), toolbar());
    if (g.offer && g.plots.length) g.offer = null;
    if (g.offer) wrap.appendChild(offerPanel(g));
    if (g.notice) {
      wrap.appendChild(h('div.msg.' + g.notice.kind, null, h('div.row', null, h('span', null, g.notice.text), h('span.spacer'),
        h('button.btn.link.small', { onclick: () => { g.notice = null; app.render(); } }, 'dismiss'))));
    }
    wrap.appendChild(h('div.panel', null,
      h('div.row', null, h('h2', null, 'Populations in this sample'), h('span.spacer'), resultSelect()),
      liveTree));

    const grid = h('div.plot-grid');
    g.plots.forEach((p, i) => grid.appendChild(plotCard(p, i)));
    grid.appendChild(h('div.panel.plot-card.add-card', null,
      h('h2', null, 'Add a plot'),
      h('p.small.muted', null, 'Choose the population and the channels in the new plot. A new plot shows the last gated population by default.'),
      h('button.btn.primary', { onclick: () => { addPlot(); app.render(); } }, '+ Add plot'),
      !g.plots.length ? h('div', { style: { marginTop: '1rem' } },
        h('p.small.muted', null, 'Or start with the usual yeast gating (Cells: FSC-A vs SSC-A → Single cells: SSC-W histogram), set automatically, which you can then adjust:'),
        h('button.btn', { onclick: quickStart }, 'Add standard gates')) : null));
    wrap.appendChild(grid);

    const ov = overviewPanel();
    if (ov) wrap.appendChild(ov);
    else liveOverview = null;
    wrap.appendChild(h('div.panel', null, h('h2', null, 'All samples'), liveTable));
    wrap.appendChild(app.stepNav());

    setTimeout(() => {
      refreshAllPlots();
      refreshCounts().then(renderTable);
      scheduleAllCounts();
      refreshOverview();
    }, 0);
    updateLiveText();
    renderTable();
    return wrap;
  }

  app.views.gating = gatingView;
  app.gating = { resultPopulation, gs, views, gatingSpec, gatedPlots, popName, gateFileObject };
})(self.FC);
