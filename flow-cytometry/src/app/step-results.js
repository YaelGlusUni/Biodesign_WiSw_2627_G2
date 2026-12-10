/* Step 5: results – event counts and fluorescence statistics.
 *
 * Statistics are computed on the population chosen in the Gating step (★,
 * by default the singlets), each sample in the channel of its own
 * fluorophore (GFP samples in the GFP channel, YFP samples in the YFP
 * channel, …). Non-fluorescent controls are measured in both channels; their
 * pooled events give the autofluorescence (median) and the threshold for
 * "% positive" (99th percentile). Fluorophores are always kept apart. */
(function (FC) {
  'use strict';
  const { h, fmtInt } = FC.util;
  const app = FC.app;
  const state = app.state;
  const MIN_EVENTS = 5000;
  const FLUORS = FC.channels.FLUORS.map((f) => f.key);
  const FL_INFO = new Map(FC.channels.FLUORS.map((f) => [f.key, f]));
  const STORE_KEY = 'results.v1';

  function opts() {
    if (!state.resultOptions) {
      const saved = FC.util.store.get(STORE_KEY) || {};
      state.resultOptions = { subtract: !!saved.subtract, positive: !!saved.positive, logY: !!saved.logY, style: saved.style || 'dots', palettes: palettesFrom(saved), colors: saved.colors || {}, reference: saved.reference || {}, labelMode: saved.labelMode || 'sample' };
    }
    return state.resultOptions;
  }

  function palettesFrom(saved) {
    const ok = (k) => k && FC.palettes.has(k);
    const out = {};
    for (const fl of FLUORS) {
      const p = saved.palettes && saved.palettes[fl];
      out[fl] = ok(p) ? p : saved.palette === 'grey' ? 'Greys' : 'viridis';
    }
    return out;
  }

  function setOpt(k, v) {
    opts()[k] = v;
    FC.util.store.set(STORE_KEY, opts());
    app.render();
  }

  // ---------------------------------------------------------------------------
  // Number formatting: integers above 100, otherwise 3 significant digits

  function fmtNum(v) {
    if (v === null || v === undefined || !isFinite(v)) return '–';
    const a = Math.abs(v);
    if (a >= 100) return fmtInt(Math.round(v));
    if (a === 0) return '0';
    return Number(v.toPrecision(3)).toString();
  }
  const fmtPct = (v) => (v === null || v === undefined || !isFinite(v) ? '–' : v.toFixed(1) + ' %');
  const fmtCV = (v) => (v === null || v === undefined || !isFinite(v) ? '–' : (100 * v).toFixed(1) + ' %');

  // ---------------------------------------------------------------------------
  // Computation (in the engine), cached until gates, annotations or options change

  let cached = null; // { key, promise, data, error }

  function channelFor(fluor) {
    const m = state.channels.mapping || {};
    return FLUORS.indexOf(fluor) >= 0 ? m[FC.channels.roleOf(fluor)] || null : null;
  }

  function inputs() {
    const G = app.gating;
    G.gs(); // make sure the gating state exists
    const pop = G.resultPopulation();
    const spec = G.gatingSpec(pop);
    const files = app.okFiles().filter((f) => f.ann && f.ann.role !== 'exclude');
    const rows = files.map((f) => ({
      id: f.id, fileName: f.fileName, name: f.ann.displayName, construct: f.ann.construct, replicate: f.ann.replicate,
      role: f.ann.role, fluor: f.ann.role === 'control' ? 'control' : f.ann.fluorophore,
    }));
    const o = opts();
    const all = G.gs().plots;
    const allGates = [];
    for (const p of G.gatedPlots()) {
      let ch;
      try { ch = FC.gating.chain(all, p.id); } catch (e) { continue; }
      if (ch.every((q) => G.gatedPlots().indexOf(q) >= 0)) allGates.push(p);
    }
    return { pop, spec, allGates, rows, channels: Object.fromEntries(FLUORS.map((fl) => [fl, channelFor(fl)])), options: { subtract: o.subtract, positive: o.positive } };
  }

  function compute() {
    const inp = inputs();
    const key = JSON.stringify([inp.spec, inp.allGates, inp.rows, inp.channels, inp.options, state.channels.signature]);
    if (cached && cached.key === key) return cached;
    cached = { key, data: null, error: null };
    const mine = cached;
    mine.promise = run(inp).then((d) => { mine.data = d; }, (e) => { mine.error = e.message || String(e); })
      .then(() => { if (cached === mine && (state.step === 'results' || state.step === 'export')) app.render(); });
    return mine;
  }

  /** Log-like (biex) axis covering 99.8 % of the events of all samples shown. */
  function histAxis(summaries) {
    const lo = Math.min.apply(null, summaries.map((s) => s.p001));
    const hi = Math.max.apply(null, summaries.map((s) => s.p999));
    const w = lo < 0 ? Math.min(2000, Math.max(10, -lo)) : 10;
    const tf = { type: 'biex', w };
    const T = FC.transforms.make(tf);
    const t1 = T.f(Math.max(hi, 10) * 1.15);
    let t0 = T.f(Math.min(lo, 0));
    if (t1 - t0 < 2) t0 = t1 - 2;
    t0 -= 0.04 * (t1 - t0);
    return { tf, range: [T.inv(t0), T.inv(t1)] };
  }

  async function run(inp) {
    const { spec, rows, channels } = inp;
    const warnings = [];
    if (spec.plots.some((p) => !p.x.range || (p.type !== 'hist' && !p.y.range))) {
      throw new Error('Some plots of the gating are not set up yet. Open the Gating step once, then come back.');
    }
    const controls = rows.filter((r) => r.role === 'control');
    const usedFluors = FLUORS.filter((fl) => channels[fl] && rows.some((r) => r.fluor === fl));
    // every sample is measured in every chosen fluorescence channel (for the export);
    // the Results step shows each sample in the channel of its own fluorophore
    const measured = FLUORS.filter((fl) => channels[fl]);

    // 1. counts of every gate (all gates, not only those on the way to the results population)
    const countPlots = inp.allGates.length ? inp.allGates : spec.plots;
    const countRes = await app.engine.call('gateCounts', { sampleIds: rows.map((r) => r.id), plots: countPlots });
    const counts = new Map(countRes.map((c) => [c.sampleId, c]));

    // 2. controls, pooled: autofluorescence and threshold per channel
    let ctrl = null;
    if (controls.length && measured.length) {
      const res = await app.engine.call('stats', {
        plots: spec.plots, population: inp.pop,
        groups: [{ key: 'controls', sampleIds: controls.map((r) => r.id), channels: measured.map((fl) => channels[fl]) }],
      });
      const c = res.controls;
      ctrl = {};
      for (const fl of measured) ctrl[fl] = c.channels[channels[fl]];
      for (const t of c.problems) warnings.push('Controls: ' + t);
    }

    // 3. every sample in its own channel (controls in both)
    const groups = [];
    for (const r of rows) {
      const fls = measured;
      if (!fls.length) continue;
      const thresholds = {};
      if (inp.options.positive && ctrl) for (const fl of fls) if (ctrl[fl]) thresholds[channels[fl]] = ctrl[fl].p99;
      groups.push({ key: r.id, sampleIds: [r.id], channels: fls.map((fl) => channels[fl]), thresholds });
    }
    const stats = groups.length ? await app.engine.call('stats', { plots: spec.plots, population: inp.pop, groups }) : {};

    const samples = rows.map((r) => {
      const c = counts.get(r.id);
      const st = stats[r.id];
      // replicates share a strain / construct name; a sample without one is shown on its own
      const out = Object.assign({}, r, { group: r.construct || r.name, total: c ? c.total : null, gateCounts: c ? c.counts : {}, popN: null, values: {}, problems: st ? st.problems : [] });
      out.popN = inp.pop === 'root' ? out.total : c ? c.counts[inp.pop] : null;
      if (st) {
        for (const fl of measured) {
          const s = st.channels[channels[fl]];
          if (!s) continue;
          const v = Object.assign({}, s);
          const c = ctrl && ctrl[fl];
          v.corrected = c && s.median !== null ? s.median - c.median : null;
          // noise after removing the autofluorescence: (var − var_ctrl) / (mean − mean_ctrl)²
          const dm = c && s.mean !== null && c.mean !== null ? s.mean - c.mean : null;
          const dv = c && s.sd !== null && c.sd !== null ? s.sd * s.sd - c.sd * c.sd : null;
          v.cv2Corrected = dm > 0 && dv > 0 ? dv / (dm * dm) : null;
          v.pctPositive = s.nAbove !== null && s.n ? (100 * s.nAbove) / s.n : null;
          out.values[fl] = v;
        }
      }
      return out;
    });

    // histograms of every sample in its channel, on one axis per fluorophore
    const hist = {};
    for (const fl of usedFluors) {
      const ch = channels[fl];
      const members = samples.filter((s) => s.values[fl] && (s.fluor === fl || s.role === 'control'));
      if (!members.length) continue;
      const axis = histAxis(members.map((s) => s.values[fl]));
      const res = await app.engine.call('hist1d', {
        plots: spec.plots, population: inp.pop, tf: axis.tf, range: axis.range, bins: 160,
        items: members.map((s) => ({ key: s.id, sampleId: s.id, channel: ch })),
      });
      hist[fl] = { axis, bySample: res };
    }

    // per construct: mean ± SD of the replicate medians
    const constructs = {};
    for (const fl of usedFluors) {
      const by = new Map();
      for (const s of samples) {
        if (s.role !== 'sample' || s.fluor !== fl || !s.values[fl]) continue;
        const k = s.group;
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(s);
      }
      constructs[fl] = Array.from(by, ([construct, list]) => ({
        construct,
        samples: list,
        median: FC.stats.meanSD(list.map((s) => s.values[fl].median)),
        corrected: FC.stats.meanSD(list.map((s) => s.values[fl].corrected)),
        pctPositive: FC.stats.meanSD(list.map((s) => s.values[fl].pctPositive)),
        rCV: FC.stats.meanSD(list.map((s) => s.values[fl].rCV)),
        cv2: FC.stats.meanSD(list.map((s) => s.values[fl].cv2)),
        cv2Corrected: FC.stats.meanSD(list.map((s) => s.values[fl].cv2Corrected)),
      }));
    }

    // checks
    const noFluor = samples.filter((s) => s.role === 'sample' && FLUORS.indexOf(s.fluor) < 0);
    if (noFluor.length) warnings.push(noFluor.length + ' sample(s) have no fluorophore in the Samples step and get no fluorescence values: ' + noFluor.map((s) => s.name).join(', ') + '.');
    for (const fl of FLUORS) {
      if (!channels[fl] && samples.some((s) => s.fluor === fl)) warnings.push('There are ' + fl + ' samples, but no ' + fl + ' channel is chosen in the Channels step.');
    }
    const low = samples.filter((s) => s.popN !== null && s.popN < MIN_EVENTS);
    if (low.length) warnings.push(low.length + ' sample(s) have fewer than ' + fmtInt(MIN_EVENTS) + ' events in "' + app.gating.popName(inp.pop) + '"; their values are less reliable (marked ⚠).');
    if ((inp.options.subtract || inp.options.positive) && !controls.length) warnings.push('Autofluorescence and % positive need a non-fluorescent control (role "control" in the Samples step).');

    const allGates = countPlots.map((p) => ({ id: p.id, name: app.gating.popName(p.id), parent: p.parent, parentName: app.gating.popName(p.parent), plot: p }));
    return { pop: inp.pop, popName: app.gating.popName(inp.pop), chain: spec.plots, allGates, channels, usedFluors, measured, options: inp.options, ctrl, nControls: controls.length, samples, constructs, hist, warnings };
  }

  // ---------------------------------------------------------------------------
  // Views

  function countsTable(d) {
    const head = [h('th', null, 'Sample'), h('th.num', null, 'All events')]
      .concat(d.chain.map((p) => h('th.num', null, p.name || 'Gate', h('div.muted.small', null, 'count (% of parent)'))))
      .concat(d.chain.length ? [h('th.num', null, '% of all events')] : []);
    const rows = d.samples.map((s) => {
      const cells = [h('td', null, s.name, s.role === 'control' ? h('span.badge', null, 'control') : null), h('td.num', null, fmtInt(s.total))];
      for (const p of d.chain) {
        const n = s.gateCounts[p.id];
        const par = p.parent === 'root' ? s.total : s.gateCounts[p.parent];
        if (n === null || n === undefined) { cells.push(h('td.num.status-warn', null, 'n/a')); continue; }
        const low = p.id === d.pop && n < MIN_EVENTS;
        cells.push(h('td.num', { class: low ? 'low' : '' }, fmtInt(n), h('span.muted', null, ' (' + (par ? (100 * n / par).toFixed(1) : '–') + ' %)'), low ? ' ⚠' : ''));
      }
      if (d.chain.length) cells.push(h('td.num', null, s.popN !== null && s.total ? (100 * s.popN / s.total).toFixed(1) + ' %' : '–'));
      return h('tr', null, cells);
    });
    return h('div.table-scroll', null, h('table.data.results', null, h('thead', null, h('tr', null, head)), h('tbody', null, rows)));
  }

  /** Optional normalization to a reference strain / construct (display only). */
  function reference(d, fl) {
    const name = (opts().reference || {})[fl];
    if (!name) return null;
    const c = d.constructs[fl].find((x) => x.construct === name);
    if (!c) return null;
    const sub = d.options.subtract && d.ctrl;
    const base = (sub ? c.corrected : c.median).mean;
    return base > 0 ? { name, base } : { name, base: null };
  }

  const valueOf = (d, fl, s) => (d.options.subtract && d.ctrl ? s.values[fl].corrected : s.values[fl].median);

  function sampleTable(d, fl) {
    const o = d.options;
    const sub = o.subtract && d.ctrl;
    const pos = o.positive && d.ctrl;
    const ref = reference(d, fl);
    const list = d.samples.filter((s) => s.values[fl] && (s.fluor === fl || s.role === 'control'));
    // controls first, then by strain / construct and replicate
    list.sort((a, b) => (a.role === 'control') !== (b.role === 'control') ? (a.role === 'control' ? -1 : 1)
      : String(a.group).localeCompare(String(b.group), undefined, { numeric: true }) || (Number(a.replicate) || 0) - (Number(b.replicate) || 0));
    const head = ['Sample', 'Strain / construct', 'Rep.', 'n', 'Median (a.u.)'].concat(sub ? ['Median − autofl.'] : [],
      ref && ref.base ? ['Relative to ' + ref.name] : [], ['gMean', 'Robust CV', 'Noise (CV²)'], sub ? ['Noise − autofl.'] : [], pos ? ['% positive'] : []);
    const rows = list.map((s) => {
      const v = s.values[fl];
      const low = s.popN !== null && s.popN < MIN_EVENTS;
      return h('tr', { class: s.role === 'control' ? 'control' : '' },
        h('td', null, s.name, s.role === 'control' ? h('span.badge', null, 'control') : null),
        h('td', null, s.role === 'control' ? '' : s.construct || h('span.muted', { title: 'no strain / construct given: shown on its own' }, '—')),
        h('td.num', null, s.replicate === '' ? '' : String(s.replicate)),
        h('td.num', { class: low ? 'low' : '', title: low ? 'fewer than ' + fmtInt(MIN_EVENTS) + ' events' : '' }, fmtInt(v.n), low ? ' ⚠' : ''),
        h('td.num', null, h('strong', null, fmtNum(v.median))),
        sub ? h('td.num', null, fmtNum(v.corrected)) : null,
        ref && ref.base ? h('td.num', null, fmtNum(valueOf(d, fl, s) / ref.base)) : null,
        h('td.num', { title: v.nNonPositive ? v.nNonPositive + ' events ≤ 0 left out of the geometric mean' : '' }, fmtNum(v.gMean),
          v.nNonPositive ? h('div.muted.small', null, fmtInt(v.nNonPositive) + ' ≤ 0 excluded') : null),
        h('td.num', null, fmtCV(v.rCV)),
        h('td.num', null, fmtNum(v.cv2)),
        sub ? h('td.num', null, fmtNum(v.cv2Corrected)) : null,
        pos ? h('td.num', null, fmtPct(v.pctPositive)) : null);
    });
    return h('div.table-scroll', null, h('table.data.results', null,
      h('thead', null, h('tr', null, head.map((t, i) => h(i >= 2 ? 'th.num' : 'th', null, t)))),
      h('tbody', null, rows)));
  }

  function sortedGroups(d, fl) {
    return d.constructs[fl].slice().sort((a, b) => a.construct.localeCompare(b.construct, undefined, { numeric: true }));
  }

  function constructTable(d, fl) {
    const o = d.options;
    const sub = o.subtract && d.ctrl;
    const pos = o.positive && d.ctrl;
    const ref = reference(d, fl);
    const list = sortedGroups(d, fl);
    if (!list.length) return h('p.muted', null, 'No ' + fl + ' samples.');
    const ms = (m, f) => (m.n ? f(m.mean) + (m.sd !== null ? ' ± ' + f(m.sd) : '') : '–');
    const head = ['Strain / construct', 'n', 'Median, a.u. (mean ± SD)'].concat(sub ? ['Median − autofl. (mean ± SD)'] : [],
      ref && ref.base ? ['Relative to ' + ref.name + ' (mean ± SD)'] : [], ['Robust CV (mean)', 'Noise CV² (mean ± SD)'], sub ? ['Noise − autofl. (mean ± SD)'] : [], pos ? ['% positive (mean ± SD)'] : []);
    const rows = list.map((c) => {
      const rel = ref && ref.base ? FC.stats.meanSD(c.samples.map((s) => valueOf(d, fl, s) / ref.base)) : null;
      return h('tr', null,
        h('td', null, h('strong', null, c.construct)),
        h('td.num', { class: c.median.n < 2 ? 'low' : '', title: c.median.n < 2 ? 'no SD with fewer than 2 replicates' : '' }, String(c.median.n)),
        h('td.num', null, ms(c.median, fmtNum)),
        sub ? h('td.num', null, ms(c.corrected, fmtNum)) : null,
        rel ? h('td.num', null, ms(rel, fmtNum)) : null,
        h('td.num', null, c.rCV.n ? fmtCV(c.rCV.mean) : '–'),
        h('td.num', null, ms(c.cv2, fmtNum)),
        sub ? h('td.num', null, ms(c.cv2Corrected, fmtNum)) : null,
        pos ? h('td.num', null, ms(c.pctPositive, (x) => x.toFixed(1)) + (c.pctPositive.n ? ' %' : '')) : null);
    });
    return h('div.table-scroll', null, h('table.data.results', null,
      h('thead', null, h('tr', null, head.map((t, i) => h(i >= 1 ? 'th.num' : 'th', null, t)))),
      h('tbody', null, rows)));
  }

  // ---------------------------------------------------------------------------
  // Plots

  const P = () => FC.svgplots;
  const CONTROL_COLOR = '#777777';
  const paletteOf = (fl) => (opts().palettes || {})[fl] || 'viridis';

  /**
   * What the plots show for one fluorophore: one item per sample (labelled with
   * the display name from step 3), or one item per strain / construct with the
   * replicates averaged. Default colours follow the strain / construct, so
   * replicates share a colour; every item can be given its own colour.
   */
  function plotItems(d, fl) {
    const o = opts();
    const custom = o.colors || {};
    const groups = sortedGroups(d, fl);
    const pal = FC.palettes.colors(paletteOf(fl), groups.length);
    const groupColor = new Map(groups.map((c, i) => [c.construct, pal[i % pal.length]]));
    const perSample = o.labelMode !== 'group';
    const items = perSample
      ? [].concat(...groups.map((c) => c.samples.slice().sort((a, b) => (Number(a.replicate) || 0) - (Number(b.replicate) || 0) || a.name.localeCompare(b.name))))
        .map((s) => ({ key: 's:' + s.name, label: s.name, samples: [s], group: s.group }))
      : groups.map((c) => ({ key: 'g:' + c.construct, label: c.construct, samples: c.samples, group: c.construct }));
    for (const it of items) it.color = custom[fl + '|' + it.key] || groupColor.get(it.group) || '#000000';
    return { items, perSample };
  }

  function plotCard(svg, baseName, note) {
    const btn = (label, fn) => h('button.btn.small', { onclick: fn }, label);
    return h('div.result-plot-card', null,
      svg,
      h('div.row.small', { style: { gap: '.4rem' } },
        h('span.muted', null, 'Download:'),
        btn('SVG', () => FC.util.downloadText(baseName + '.svg', P().toSVGText(svg), 'image/svg+xml')),
        btn('PNG', () => P().toPNG(svg, 3).then((b) => FC.util.downloadBlob(baseName + '.png', b), (e) => alert(e.message))),
        note ? h('span.muted', null, note) : null));
  }

  function setNested(key, sub, value) {
    const o = opts();
    o[key] = Object.assign({}, o[key] || {});
    if (value === null || value === '') delete o[key][sub]; else o[key][sub] = value;
    FC.util.store.set(STORE_KEY, o);
    app.render();
  }

  let openChooser = null; // fl|key of the colour chooser that is open

  function colorChooser(fl, it) {
    const id = fl + '|' + it.key;
    const open = openChooser === id;
    const toggle = () => { openChooser = open ? null : id; app.render(); };
    const pick = (c) => { openChooser = null; setNested('colors', id, c); };
    const chip = h('button.swatch-btn', { title: 'colour of ' + it.label, 'aria-label': 'colour of ' + it.label, 'aria-expanded': open ? 'true' : 'false', onclick: toggle },
      h('span.swatch-chip', { style: { background: it.color } }), it.label);
    if (!open) return h('span.swatch', null, chip);
    const cur = String(it.color).toLowerCase();
    return h('span.swatch.open', null, chip,
      h('div.palette-pop', { role: 'dialog', 'aria-label': 'choose a colour for ' + it.label },
        h('div.palette-segments', null, FC.palettes.segments(paletteOf(fl)).map((c, i) => h('button.segment', {
          title: paletteOf(fl) + ' ' + (i + 1) + ': ' + c, 'aria-label': paletteOf(fl) + ' colour ' + (i + 1), class: c.toLowerCase() === cur ? 'segment selected' : 'segment',
          style: { background: c }, onclick: () => pick(c),
        }))),
        h('div.row.small', { style: { gap: '.5rem', marginTop: '.35rem' } },
          h('label.row', { style: { gap: '.3rem' } }, 'other:',
            h('input', { type: 'color', value: it.color, onchange: (e) => pick(e.target.value) })),
          h('button.btn.link.small', { onclick: () => { openChooser = null; setNested('colors', id, null); } }, 'default'),
          h('button.btn.link.small', { onclick: toggle }, 'close'))));
  }

  function plotControls(d, fl) {
    const o = opts();
    const groups = sortedGroups(d, fl);
    const { items } = plotItems(d, fl);
    const refSel = h('select', { 'aria-label': 'reference for ' + fl, onchange: (e) => setNested('reference', fl, e.target.value) },
      h('option', { value: '' }, 'none (a.u.)'), groups.map((c) => h('option', { value: c.construct }, c.construct)));
    refSel.value = (o.reference || {})[fl] || '';
    const hasCustom = Object.keys(o.colors || {}).some((k) => k.indexOf(fl + '|') === 0);
    // colour palette of this fluorophore (matplotlib colour maps), grouped by kind
    const groupsOfPal = [];
    for (const p of FC.palettes.LIST) {
      let g = groupsOfPal.find((x) => x.label === p.group);
      if (!g) groupsOfPal.push(g = { label: p.group, items: [] });
      g.items.push(p);
    }
    const palSel = h('select', { 'aria-label': 'colour palette for ' + fl, onchange: (e) => setNested('palettes', fl, e.target.value) },
      groupsOfPal.map((g) => h('optgroup', { label: g.label }, g.items.map((p) => h('option', { value: p.key }, p.label)))));
    palSel.value = paletteOf(fl);
    return h('div.plot-controls-row', null,
      h('label.small.row', { style: { gap: '.4rem' } }, 'Colour palette: ', palSel,
        h('span.palette-preview', { style: { background: FC.palettes.gradient(paletteOf(fl)) }, title: paletteOf(fl) })),
      h('label.small', null, 'Values relative to: ', refSel, h('span.muted', null, ' (mean of its replicates = 1)')),
      h('div.row.small.swatches', null, h('span', null, 'Colours:'), items.map((it) => colorChooser(fl, it)),
        hasCustom ? h('button.btn.link.small', {
          onclick: () => { const c = Object.assign({}, o.colors); for (const k of Object.keys(c)) if (k.indexOf(fl + '|') === 0) delete c[k]; o.colors = c; FC.util.store.set(STORE_KEY, o); app.render(); },
        }, 'reset all') : null));
  }

  /** The result figures of one fluorophore: [{ svg, baseName, note }] (also used by the Export step). */
  function figures(d, fl) {
    const o = opts();
    const sub = d.options.subtract && d.ctrl;
    const ref = reference(d, fl);
    const scale = ref && ref.base ? 1 / ref.base : 1;
    const { items, perSample } = plotItems(d, fl);
    const colorOf = new Map();
    for (const it of items) for (const s of it.samples) colorOf.set(s.id, it.color);
    const groups = items.map((it) => {
      const vals = it.samples.map((s) => ({ v: valueOf(d, fl, s) * scale, name: s.name }));
      const m = FC.stats.meanSD(vals.map((x) => x.v));
      return { label: it.label, color: it.color, values: vals, mean: m.mean, sd: perSample ? null : m.sd, showN: !perSample };
    });
    const ch = d.channels[fl];
    const what = 'Median ' + fl + ' fluorescence' + (sub ? ' − autofl.' : '');
    const yLabel = ref && ref.base ? what + ' (relative to ' + ref.name + ')' : what + ' (a.u.)';
    const notes = [];
    if (ref && !ref.base) notes.push('cannot normalize: ' + ref.name + ' has no positive value');
    const dot = P().dotPlot({
      title: fl + ' fluorescence per ' + (perSample ? 'sample' : 'strain / construct'),
      subtitle: 'channel ' + ch + ' · population "' + d.popName + '"' + (perSample ? ' · median of each sample' : ' · mean ± SD of replicates'),
      yLabel, log: o.logY, style: o.style === 'bars' ? 'bars' : 'dots', groups,
      refLine: !sub && d.ctrl && d.ctrl[fl] ? { v: d.ctrl[fl].median * scale, label: 'control\n(autofluor.)' } : null,
    });
    if (dot.dropped.length) notes.push(dot.dropped.length + ' value(s) ≤ 0 not shown on the log axis');
    const figs = [{ svg: dot.svg, baseName: fl + (ref && ref.base ? '_relative' : '') + (perSample ? '_per_sample' : '_per_construct'), note: notes.join('; ') }];

    const hd = d.hist[fl];
    if (hd) {
      const series = [], legend = [];
      const members = d.samples.filter((s) => hd.bySample[s.id] && hd.bySample[s.id].counts);
      const controls = members.filter((x) => x.role === 'control');
      for (const s of controls) series.push({ label: s.name + ' (control)', color: CONTROL_COLOR, dash: '5 3', counts: hd.bySample[s.id].counts });
      for (const it of items) for (const s of it.samples) {
        if (hd.bySample[s.id] && hd.bySample[s.id].counts) series.push({ label: s.name, color: colorOf.get(s.id), counts: hd.bySample[s.id].counts });
      }
      for (const s of controls) legend.push({ label: s.name + ' (control)', color: CONTROL_COLOR, dash: '5 3' });
      for (const it of items) legend.push({ label: it.label, color: it.color });
      const hist = P().histOverlay({
        title: fl + ' fluorescence distribution per sample',
        subtitle: 'population "' + d.popName + '" · each curve scaled to its own peak',
        xLabel: fl + ' fluorescence (a.u., ' + ch + ')', axis: hd.axis, series, legend,
      });
      figs.push({ svg: hist.svg, baseName: fl + '_histograms', note: perSample ? 'one line per sample' : 'one line per sample; replicates share a colour' });
    }
    return figs;
  }

  function plotsFor(d, fl) {
    return h('div', null, plotControls(d, fl), h('div.result-plots', null, figures(d, fl).map((f) => plotCard(f.svg, f.baseName, f.note))));
  }

  function optionsPanel(d) {
    const o = opts();
    const hasCtrl = d ? d.nControls > 0 : app.okFiles().some((f) => f.ann && f.ann.role === 'control');
    const box = (k, text, needsCtrl) => h('label.row.small', { style: { gap: '.4rem' } },
      h('input', { type: 'checkbox', checked: !!o[k], disabled: needsCtrl && !hasCtrl, onchange: (e) => setOpt(k, e.target.checked) }), text);
    const select = (k, choices, label) => {
      const s = h('select', { 'aria-label': label, onchange: (e) => setOpt(k, e.target.value) }, choices.map(([v, t]) => h('option', { value: v }, t)));
      s.value = o[k] || choices[0][0];
      return h('label.small', null, label + ': ', s);
    };
    const ctrlInfo = d && d.ctrl ? d.usedFluors.map((fl) => d.ctrl[fl] ? fl + ' channel: median ' + fmtNum(d.ctrl[fl].median) + ', 99th percentile ' + fmtNum(d.ctrl[fl].p99) : null).filter(Boolean).join(' · ') : '';
    return h('div.panel', null,
      h('h2', null, 'Options'),
      box('subtract', 'Subtract autofluorescence (median of the non-fluorescent control)', true),
      box('positive', '% positive cells (above the 99th percentile of the control)', true),
      hasCtrl
        ? h('p.small.muted', null, 'Control' + (d && d.nControls > 1 ? 's (' + d.nControls + ', events pooled)' : '') + (ctrlInfo ? ' – ' + ctrlInfo : ''))
        : h('p.small.muted', null, 'No sample is marked as non-fluorescent control (Samples step), so these two options are not available.'),
      h('div.row.small', { style: { gap: '1.2rem', flexWrap: 'wrap', marginTop: '.4rem' } },
        h('strong', null, 'Plots:'),
        select('labelMode', [['sample', 'each sample (names from step 3)'], ['group', 'replicates averaged per strain / construct']], 'Show'),
        select('style', [['dots', 'dots'], ['bars', 'bars + dots']], 'Style'),
        box('logY', 'log scale', false)));
  }

  function explain() {
    return h('details.explain.panel', null,
      h('summary', null, 'What do these numbers mean?'),
      h('ul', null,
        h('li', null, h('strong', null, 'Median'), ': half of the cells are brighter, half dimmer. The main measure of promoter strength here: robust against outliers and the skewed shape of fluorescence distributions.'),
        h('li', null, h('strong', null, 'gMean'), ' (geometric mean): the average on a log scale. Only positive values can be used (the log of 0 or of a negative value does not exist); how many were left out is shown.'),
        h('li', null, h('strong', null, 'Robust CV'), ': cell-to-cell variation (noise) relative to the median, (P84.13 − P15.87) / 2 / median. For a normal distribution this equals the usual CV, but it is not thrown off by outliers.'),
        h('li', null, h('strong', null, 'Noise (CV²)'), ': gene expression noise, the squared coefficient of variation (standard deviation / mean)² of all cells. ',
          'It describes how much the expression differs from cell to cell, independent of how strong the promoter is. ',
          'With "Subtract autofluorescence", "Noise − autofl." also removes the variance and mean of the control: (variance − variance of control) / (mean − mean of control)². ',
          'CV² is sensitive to outliers, so careful gating (cells, singlets) matters. The export also contains the Fano factor (variance / mean, in a.u.).'),
        h('li', null, h('strong', null, 'Autofluorescence'), ': yeast cells give some signal without any fluorescent protein. Subtracting the control’s median gives the signal that comes from the reporter.'),
        h('li', null, h('strong', null, '% positive'), ': share of cells brighter than 99 % of the control cells. By definition about 1 % of the control is "positive".'),
        h('li', null, h('strong', null, 'Per strain / construct'), ': mean ± standard deviation of the replicate medians (biological replicates); n is the number of replicates. The SD needs at least 2 replicates. Samples without a strain / construct name are shown on their own (n = 1).'),
        h('li', null, h('strong', null, 'a.u.'), ' (arbitrary units): the raw numbers depend on the instrument and its settings (laser power, detector voltage), so they can only be compared within one experiment. ',
          '"Values relative to" divides everything by the mean of a reference strain / construct (reference = 1), which makes results easier to compare between experiments. ',
          'Calibrated units (MEF, molecules of equivalent fluorophore) would need calibration beads measured on the same day.')),
      h('p.small.muted', null, 'Different fluorophores are measured in different channels with different detectors and settings, so their values are not comparable with each other; each fluorophore is always shown separately.'));
  }

  function resultsView() {
    const wrap = h('div');
    const c = compute();
    const d = c.data;
    wrap.appendChild(optionsPanel(d));
    if (c.error) {
      wrap.appendChild(h('div.msg.err', null, c.error));
      wrap.appendChild(app.stepNav());
      return wrap;
    }
    if (!d) {
      wrap.appendChild(h('div.panel', null, h('p.muted', null, 'computing…')));
      wrap.appendChild(app.stepNav());
      return wrap;
    }
    if (d.pop === 'root') wrap.appendChild(h('div.msg.warn', null, 'No gates are set: all events (including debris and doublets) are used. Set gates in the Gating step.'));
    for (const t of d.warnings) wrap.appendChild(h('div.msg.warn', null, t));

    wrap.appendChild(h('div.panel', null,
      h('h2', null, 'Event counts'),
      h('p.small.muted', null, 'Fluorescence values below are computed on "' + d.popName + '" (★ in the Gating step).'),
      countsTable(d)));

    for (const fl of d.usedFluors) {
      wrap.appendChild(h('div.panel.fluor-panel', { style: { borderTop: '4px solid ' + FL_INFO.get(fl).color } },
        h('h2', null, fl + ' – channel ' + d.channels[fl]),
        plotsFor(d, fl),
        h('h3', null, 'Per strain / construct'),
        constructTable(d, fl),
        h('h3', null, 'Per sample'),
        sampleTable(d, fl)));
    }
    if (!d.usedFluors.length) wrap.appendChild(h('div.msg.warn', null, 'No samples with a fluorophore and a chosen channel: set the fluorophore in the Samples step and the channels in the Channels step.'));
    wrap.appendChild(explain());
    wrap.appendChild(app.stepNav());
    return wrap;
  }

  app.views.results = resultsView;
  app.results = { compute, fmtNum, figures, reference, valueOf, opts, MIN_EVENTS };
})(self.FC);
