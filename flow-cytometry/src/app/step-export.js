/* Step 6: export – tables (CSV), plots (SVG/PNG), gate file, analysis settings
 * and optionally the events of a gated population, one file at a time or all
 * together as one ZIP file. Everything is made in the browser; nothing is
 * uploaded. */
(function (FC) {
  'use strict';
  const { h, fmtInt, fmtBytes } = FC.util;
  const app = FC.app;
  const state = app.state;
  const X = FC.exporter;
  const STORE_KEY = 'export.v1';

  function eopts() {
    if (!state.exportOptions) {
      const s = FC.util.store.get(STORE_KEY) || {};
      state.exportOptions = { format: X.FORMATS[s.format] ? s.format : 'intl', png: s.png !== false, events: !!s.events };
    }
    return state.exportOptions;
  }
  function setE(k, v) { eopts()[k] = v; FC.util.store.set(STORE_KEY, eopts()); app.render(); }

  let job = null;      // { text } while a download is being prepared
  let lastDone = null; // message after the last download
  let evSel = null;    // { pop, ids: Set } for the events panel

  const pad = (n) => String(n).padStart(2, '0');
  function stamp(d, withTime) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + (withTime ? ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '');
  }

  function refsOf(d) {
    const out = {};
    for (const fl of d.usedFluors) out[fl] = app.results.reference(d, fl);
    return out;
  }

  // ---------------------------------------------------------------------------
  // File contents

  function sampleCSV(d) { return X.toCSV(X.sampleTable(d, refsOf(d)), X.FORMATS[eopts().format]); }
  function constructCSV(d) { return X.toCSV(X.constructTable(d, refsOf(d)), X.FORMATS[eopts().format]); }
  function annotationCSV() { return '﻿' + FC.annot.exportCSV(app.sampleRows()); }
  function gatesJSON() { return JSON.stringify(app.gating.gateFileObject(), null, 2); }

  function axisText(a) {
    if (!a) return '';
    const tf = a.tf && a.tf.type === 'biex' ? 'biex, w = ' + a.tf.w : (a.tf && a.tf.type) || a.scale;
    return a.ch + ' (' + tf + ')';
  }

  function gateText(p) {
    const g = p.gate;
    if (!g) return 'no gate';
    const s = g.shape;
    let t = s.type === 'range' ? 'range ' + X.num(s.min) + ' to ' + X.num(s.max) : 'polygon with ' + s.vertices.length + ' corners';
    if (g.auto) t += ', set automatically (' + Math.round(100 * g.auto.fraction) + ' % of the events' + (g.auto.sample ? ' of ' + g.auto.sample : '') + ')';
    return t;
  }

  function settingsText(d) {
    const G = app.gating;
    const g = G.gs();
    const m = state.channels.mapping || {};
    const o = d.options;
    const ro = app.results.opts();
    const L = [];
    L.push('Yeast flow cytometry analysis: settings', '='.repeat(40), '');
    L.push('Exported:      ' + stamp(null, true));
    L.push('App build:     ' + FC.BUILD);
    L.push('Population:    "' + d.popName + '" (fluorescence values are computed on these events)');
    L.push('', 'Channels', '--------');
    for (const f of FC.channels.FLUORS) if (m[FC.channels.roleOf(f.key)]) L.push(f.key + ': ' + m[FC.channels.roleOf(f.key)]);
    L.push('', 'Files', '-----');
    for (const f of app.okFiles()) {
      const a = f.ann || {};
      L.push('- ' + f.fileName + ': ' + fmtInt(f.meta.nEvents) + ' events; name "' + a.displayName + '"; role ' + a.role +
        (a.role === 'sample' ? '; ' + (a.fluorophore || 'no fluorophore') + '; strain / construct "' + (a.construct || '') + '"; replicate ' + (a.replicate === '' ? '–' : a.replicate) : ''));
    }
    L.push('', 'Gating (one fixed set of gates for all samples)', '-----------------------------------------------');
    if (!g.plots.length) L.push('No plots: all events are used.');
    g.plots.forEach((p, i) => {
      L.push((i + 1) + '. "' + (p.name || p.id) + '" (parent: ' + G.popName(p.parent) + ')' + (p.id === d.pop ? '   <- results population' : ''));
      L.push('   ' + (p.type === 'hist' ? 'histogram of ' + axisText(p.x) : axisText(p.x) + ' vs ' + axisText(p.y)) + '; ' + gateText(p));
    });
    L.push('The exact gates are in gates.json (load it in the Gating step with "Load gates…").');
    L.push('', 'Options', '-------');
    L.push('Subtract autofluorescence:   ' + (o.subtract ? 'yes' : 'no'));
    L.push('% positive (> control P99):  ' + (o.positive ? 'yes' : 'no'));
    for (const fl of d.usedFluors) {
      const r = app.results.reference(d, fl);
      L.push(fl + ' values relative to:      ' + (r && r.base ? r.name + ' (mean ' + X.num(r.base) + ' = 1)' : 'none (a.u.)'));
    }
    L.push('Plots show:                  ' + (ro.labelMode === 'group' ? 'replicates averaged per strain / construct' : 'each sample'));
    if (d.ctrl) {
      L.push('', 'Non-fluorescent control' + (d.nControls > 1 ? 's (' + d.nControls + ', events pooled)' : ''), '-----------------------');
      for (const fl of d.usedFluors) if (d.ctrl[fl]) L.push(fl + ' channel: median ' + X.num(d.ctrl[fl].median) + ', 99th percentile ' + X.num(d.ctrl[fl].p99) + ' (n = ' + fmtInt(d.ctrl[fl].n) + ')');
    }
    if (d.warnings.length) { L.push('', 'Warnings', '--------'); for (const w of d.warnings) L.push('- ' + w); }
    L.push('', 'Methods', '-------');
    L.push('Median and percentiles: linear interpolation between events (as numpy.percentile).');
    L.push('gMean: geometric mean of the events > 0 (events <= 0 are left out and counted).');
    L.push('Robust CV: (P84.13 - P15.87) / 2 / median.');
    L.push('Noise: CV^2 = (SD / mean)^2 of all events of the population; Fano factor = variance / mean.');
    L.push('Noise minus autofluorescence: (variance - variance of control) / (mean - mean of control)^2.');
    L.push('Per strain / construct: mean and standard deviation (n - 1) of the replicate medians.');
    L.push('Fluorescence values are in arbitrary units (a.u.) of the instrument, as stored in the FCS files.');
    return L.join('\r\n') + '\r\n';
  }

  /** Short notes for the Excel file: how the numbers were made. */
  function notesRows(d) {
    const G = app.gating;
    const m = state.channels.mapping || {};
    const rows = [['Flow cytometry results'], ['Exported', stamp(null, true) + ' (app build ' + FC.BUILD + ')'], []];
    rows.push(['Fluorescence population', d.popName + ' (median and noise are computed on these events)']);
    for (const f of FC.channels.FLUORS) { const ch = m[FC.channels.roleOf(f.key)]; if (ch) rows.push([f.key + ' channel', ch]); }
    rows.push([]);
    rows.push(['Gates', '']);
    for (const p of G.gs().plots) {
      if (!p.gate) continue;
      rows.push(['  ' + G.popName(p.id), (p.type === 'hist' ? 'histogram of ' + p.x.ch : p.x.ch + ' vs ' + p.y.ch) + ', parent: ' + G.popName(p.parent) + (p.id === d.pop ? '  ★ results population' : '')]);
    }
    rows.push([]);
    rows.push(['Median (a.u.)', 'half of the cells are brighter, half dimmer; arbitrary units of the instrument']);
    if (d.ctrl) {
      rows.push(['Median − background', 'median minus the median of the non-fluorescent control' + (d.nControls > 1 ? 's (events pooled)' : '') + ' in the same channel']);
      for (const fl of d.measured || d.usedFluors) if (d.ctrl[fl]) rows.push(['  background ' + fl, d.ctrl[fl].median]);
    } else {
      rows.push(['Median − background', 'not available: no sample is marked as non-fluorescent control']);
    }
    rows.push(['Noise (CV²)', '(standard deviation / mean)² of all cells of the population']);
    rows.push(['Per strain-construct', 'mean and standard deviation (n − 1) of the replicates, each sample in the channel of its own fluorophore']);
    rows.push(['Reporter', 'the fluorophore of the sample; its values in the other channels are about the background level']);
    rows.push([]);
    rows.push(['More detail', 'the ZIP export also contains CSV tables with gMean, robust CV, Fano factor, percentiles and the exact gate coordinates (gates.json)']);
    return rows;
  }

  function workbookSheets(d) {
    return [
      { name: 'Results', header: true, rows: X.summaryTable(d) },
      { name: 'Per strain-construct', header: true, rows: X.constructSummary(d) },
      { name: 'Notes', header: false, rows: notesRows(d) },
    ];
  }

  function xlsxBlob(d) { return FC.xlsx.create(workbookSheets(d)); }
  function xlsxName() { return 'flow-cytometry-results_' + stamp() + '.xlsx'; }

  function readmeText(list) {
    const fmt = X.FORMATS[eopts().format];
    return [
      'Flow cytometry results, exported ' + stamp(null, true) + ' (app build ' + FC.BUILD + ')',
      '',
      'Contents',
    ].concat(list.map((f) => '  ' + f.name + '  ' + f.about)).concat([
      '',
      'CSV format: ' + fmt.label + '.',
      'Empty cells mean "not available" (for example no SD with only one replicate).',
      '',
      'Column names in results_per_sample.csv',
      '  events_all / events_<gate>     number of events in all / in each gate',
      '  n_measured                     events in the results population used for the statistics',
      '  median, gmean                  median and geometric mean fluorescence (a.u.)',
      '  robust_cv_percent              (P84.13 - P15.87) / 2 / median, in %',
      '  mean, sd, cv                   arithmetic mean, standard deviation and SD / mean of all events',
      '  noise_cv2                      gene expression noise: (SD / mean)^2',
      '  fano_factor                    variance / mean (a.u.)',
      '  noise_cv2_minus_autofluorescence  (variance - variance of control) / (mean - mean of control)^2',
      '  median_minus_autofluorescence  median minus the median of the non-fluorescent control',
      '  relative_to_reference          median (or corrected median) divided by the mean of the reference',
      '  percent_positive               % of events above the 99th percentile of the control',
      '',
    ]).join('\r\n');
  }

  async function pngBytes(svg) {
    const b = await FC.svgplots.toPNG(svg, 3);
    return new Uint8Array(await b.arrayBuffer());
  }

  function allFigures(d) {
    const out = [];
    for (const fl of d.usedFluors) for (const f of app.results.figures(d, fl)) out.push(f);
    return out;
  }

  // ---------------------------------------------------------------------------
  // Events of a population

  function popChoices() {
    const G = app.gating;
    return [['root', 'All events']].concat(G.gatedPlots().map((p) => [p.id, G.popName(p.id)]));
  }

  async function eventsFile(f, popId) {
    const names = f.meta.channels.map((c) => c.name);
    const res = await app.engine.call('events', { sampleIds: [f.id], names, gating: app.gating.gatingSpec(popId) });
    if (res.skipped.length) throw new Error(f.ann.displayName + ': ' + (res.skipped[0].error || 'missing channel ' + res.skipped[0].missing.join(', ')));
    return { n: res.n, text: X.eventsCSV(names, res.columns, res.n, X.FORMATS[eopts().format]) };
  }

  function uniqueNamer() {
    const used = new Set();
    return (name) => {
      let n = name, k = 2;
      while (used.has(n.toLowerCase())) n = name.replace(/(\.[a-z]+)$/, '_' + k++ + '$1');
      used.add(n.toLowerCase());
      return n;
    };
  }

  // ---------------------------------------------------------------------------
  // Running a download (with progress, one at a time)

  async function runJob(fn) {
    if (job) return;
    job = { text: 'preparing…' };
    lastDone = null;
    app.render();
    try {
      lastDone = { kind: 'info', text: await fn((t) => { job.text = t; const el = document.getElementById('export-progress'); if (el) el.textContent = t; }) };
    } catch (e) {
      lastDone = { kind: 'err', text: 'Export failed: ' + (e.message || e) };
    }
    job = null;
    app.render();
  }

  function downloadAll(d) {
    return runJob(async (progress) => {
      const o = eopts();
      const dir = 'flow-cytometry-results_' + stamp() + '/';
      const files = [];
      const add = (name, data, about) => files.push({ name, data, about });
      add('results.xlsx', FC.xlsx.build(workbookSheets(d)), 'Excel workbook: per sample the events and % in every gate, median, median − background and noise in each channel; per strain / construct; notes');
      add('results_per_sample.csv', sampleCSV(d), 'one row per sample (and per channel for controls): event counts and fluorescence statistics');
      add('results_per_construct.csv', constructCSV(d), 'mean and SD of the replicate medians per strain / construct');
      add('analysis_settings.txt', settingsText(d), 'files, channels, gates, options and methods used (for the lab notebook)');
      add('gates.json', gatesJSON(), 'the gates; can be loaded again in the Gating step');
      add('sample_annotation.csv', annotationCSV(), 'names, roles, fluorophores, strains / constructs and replicates from the Samples step');
      const figs = allFigures(d);
      for (let i = 0; i < figs.length; i++) {
        const f = figs[i];
        add('plots/' + f.baseName + '.svg', FC.svgplots.toSVGText(f.svg), 'plot (vector graphic, for editing in Inkscape / Illustrator)');
        if (o.png) {
          progress('drawing plot ' + (i + 1) + ' of ' + figs.length + '…');
          add('plots/' + f.baseName + '.png', await pngBytes(f.svg), 'plot (image, 3× resolution)');
        }
      }
      if (o.events) {
        const ok = app.okFiles().filter((f) => f.ann && f.ann.role !== 'exclude');
        const unique = uniqueNamer();
        for (let i = 0; i < ok.length; i++) {
          progress('events of sample ' + (i + 1) + ' of ' + ok.length + '…');
          const ev = await eventsFile(ok[i], d.pop);
          add('events/' + unique(X.safeName(ok[i].ann.displayName) + '_' + X.safeName(d.popName) + '.csv'), ev.text, 'events of "' + d.popName + '", all channels');
        }
      }
      const listed = [];
      for (const f of files) {
        const top = f.name.indexOf('/') > 0 ? f.name.slice(0, f.name.indexOf('/') + 1) : f.name;
        if (!listed.some((x) => x.name === top)) listed.push({ name: top, about: top.endsWith('/') ? (top === 'plots/' ? 'all plots as SVG' + (o.png ? ' and PNG' : '') : 'events of "' + d.popName + '" per sample (CSV), all channels') : f.about });
      }
      files.unshift({ name: 'README.txt', data: readmeText(listed) });
      progress('packing the ZIP file…');
      const blob = FC.zip.create(files.map((f) => ({ name: dir + f.name, data: f.data })));
      FC.util.downloadBlob(dir.slice(0, -1) + '.zip', blob);
      return 'Downloaded ' + dir.slice(0, -1) + '.zip (' + files.length + ' files, ' + fmtBytes(blob.size) + ').';
    });
  }

  function downloadEvents(d) {
    const sel = evSel;
    const list = app.okFiles().filter((f) => sel.ids.has(f.id));
    return runJob(async (progress) => {
      const popName = app.gating.popName(sel.pop);
      if (list.length === 1) {
        progress('reading events…');
        const ev = await eventsFile(list[0], sel.pop);
        const name = X.safeName(list[0].ann.displayName) + '_' + X.safeName(popName) + '.csv';
        FC.util.downloadText(name, ev.text, 'text/csv');
        return 'Downloaded ' + name + ' (' + fmtInt(ev.n) + ' events).';
      }
      const files = [];
      const unique = uniqueNamer();
      let total = 0;
      for (let i = 0; i < list.length; i++) {
        progress('events of sample ' + (i + 1) + ' of ' + list.length + '…');
        const ev = await eventsFile(list[i], sel.pop);
        total += ev.n;
        files.push({ name: unique(X.safeName(list[i].ann.displayName) + '_' + X.safeName(popName) + '.csv'), data: ev.text });
      }
      progress('packing the ZIP file…');
      const name = 'events_' + X.safeName(popName) + '_' + stamp() + '.zip';
      const blob = FC.zip.create(files);
      FC.util.downloadBlob(name, blob);
      return 'Downloaded ' + name + ' (' + list.length + ' files, ' + fmtInt(total) + ' events, ' + fmtBytes(blob.size) + ').';
    });
  }

  // ---------------------------------------------------------------------------
  // View

  function fileButton(label, fn, title) {
    return h('button.btn.small', { onclick: fn, disabled: !!job, title: title || '' }, label);
  }

  function everythingPanel(d) {
    const o = eopts();
    const fmtSel = h('select', { 'aria-label': 'CSV format', onchange: (e) => setE('format', e.target.value) },
      Object.keys(X.FORMATS).map((k) => h('option', { value: k }, X.FORMATS[k].label)));
    fmtSel.value = o.format;
    const box = (k, text) => h('label.row.small', { style: { gap: '.4rem' } },
      h('input', { type: 'checkbox', checked: !!o[k], onchange: (e) => setE(k, e.target.checked) }), text);
    const nEv = d.samples.reduce((a, s) => a + (s.popN || 0), 0);
    const nCh = app.okFiles().reduce((a, f) => Math.max(a, f.meta.channels.length), 0);
    return h('div.panel', null,
      h('h2', null, 'Download everything'),
      h('p.small', null, 'One ZIP file with the result tables, all plots, the gates, the sample table and a settings file that records how the results were made (useful for the lab notebook and the report).'),
      h('label.small', null, 'CSV format: ', fmtSel),
      h('p.small.muted', null, 'Choose "German" if Excel shows everything in one column or turns 1.5 into a date.'),
      box('png', 'Plots also as PNG images (in addition to SVG)'),
      box('events', 'Events of "' + d.popName + '" for every sample (all channels, ~' + fmtBytes(nEv * nCh * 9) + ' of CSV)'),
      h('div.row', { style: { gap: '.6rem', marginTop: '.5rem' } },
        h('button.btn.primary', { onclick: () => downloadAll(d), disabled: !!job }, 'Download all (ZIP)'),
        h('button.btn', { onclick: () => FC.util.downloadBlob(xlsxName(), xlsxBlob(d)), disabled: !!job, title: 'Excel workbook with the summary, gate counts, gates and settings' }, 'Excel workbook only (.xlsx)'),
        job ? h('span.muted', { id: 'export-progress' }, job.text) : null));
  }

  function singlePanel(d) {
    const fmtName = (n) => n;
    return h('div.panel', null,
      h('h2', null, 'Single files'),
      h('table.data.export-list', null, h('tbody', null,
        h('tr', null, h('td', null, fileButton('Excel workbook (.xlsx)', () => FC.util.downloadBlob(xlsxName(), xlsxBlob(d)))),
          h('td.small.muted', null, 'sheets: Results (one row per sample: events and % of parent in every gate; median, median − background and noise CV² in each channel), Per strain-construct (mean ± SD of the replicates), Notes')),
        h('tr', null, h('td', null, fileButton('Results per sample (CSV)', () => FC.util.downloadText('results_per_sample.csv', sampleCSV(d), 'text/csv'))),
          h('td.small.muted', null, 'one row per sample: event counts in every gate, median, gMean, robust CV' + (d.options.subtract && d.ctrl ? ', minus autofluorescence' : '') + (d.options.positive && d.ctrl ? ', % positive' : ''))),
        h('tr', null, h('td', null, fileButton('Results per strain / construct (CSV)', () => FC.util.downloadText('results_per_construct.csv', constructCSV(d), 'text/csv'))),
          h('td.small.muted', null, 'mean ± SD of the replicate medians')),
        h('tr', null, h('td', null, fileButton('Analysis settings (TXT)', () => FC.util.downloadText('analysis_settings.txt', settingsText(d), 'text/plain'))),
          h('td.small.muted', null, 'files, channels, gates, options and methods')),
        h('tr', null, h('td', null, fileButton('Gates (JSON)', () => FC.util.downloadText('gates_' + stamp() + '.json', gatesJSON(), 'application/json'))),
          h('td.small.muted', null, 'load it again in the Gating step to analyse other data the same way')),
        h('tr', null, h('td', null, fileButton('Sample table (CSV)', () => FC.util.downloadText(fmtName('sample_annotation.csv'), annotationCSV(), 'text/csv'))),
          h('td.small.muted', null, 'the table of the Samples step; can be loaded there again')))));
  }

  function plotsPanel(d) {
    const figs = allFigures(d);
    return h('div.panel', null,
      h('h2', null, 'Plots'),
      figs.length ? h('p.small.muted', null, 'As set up in the Results step (colours, style, values relative to a reference). SVG can be edited in Inkscape or Illustrator; PNG is an image at 3× resolution.') : h('p.muted', null, 'No plots.'),
      h('div.export-thumbs', null, figs.map((f) => h('div.export-thumb', null,
        f.svg,
        h('div.small', null, f.baseName),
        h('div.row.small', { style: { gap: '.3rem' } },
          fileButton('SVG', () => FC.util.downloadText(f.baseName + '.svg', FC.svgplots.toSVGText(f.svg), 'image/svg+xml')),
          fileButton('PNG', () => FC.svgplots.toPNG(f.svg, 3).then((b) => FC.util.downloadBlob(f.baseName + '.png', b), (e) => alert(e.message))))))));
  }

  function eventsPanel(d) {
    const files = app.okFiles().filter((f) => f.ann && f.ann.role !== 'exclude');
    const choices = popChoices();
    if (!evSel || !choices.some((c) => c[0] === evSel.pop)) evSel = { pop: d.pop, ids: new Set() };
    const sel = evSel;
    const popSel = h('select', { 'aria-label': 'population for events', onchange: (e) => { sel.pop = e.target.value; app.render(); } },
      choices.map(([v, t]) => h('option', { value: v }, t + (v === d.pop ? ' ★' : ''))));
    popSel.value = sel.pop;
    const known = (f) => {
      const s = d.samples.find((x) => x.id === f.id);
      if (!s) return null;
      if (sel.pop === 'root') return s.total;
      return s.gateCounts[sel.pop] === undefined ? null : s.gateCounts[sel.pop];
    };
    let bytes = 0, unknown = false;
    for (const f of files) if (sel.ids.has(f.id)) { const n = known(f); if (n === null) unknown = true; else bytes += n * f.meta.channels.length * 9; }
    return h('details.panel', { open: sel.ids.size > 0 },
      h('summary', null, h('strong', null, 'Events of one population (for your own analysis in R, Python or Excel)')),
      h('p.small', null, 'One CSV file per sample with one row per event and one column per channel (values as stored in the FCS file). These files can be large; Excel opens at most about one million rows.'),
      h('label.small', null, 'Population: ', popSel),
      h('div.row.small', { style: { gap: '.6rem', margin: '.4rem 0' } },
        h('button.btn.link.small', { onclick: () => { files.forEach((f) => sel.ids.add(f.id)); app.render(); } }, 'select all'),
        h('button.btn.link.small', { onclick: () => { sel.ids.clear(); app.render(); } }, 'none')),
      h('div.export-samples', null, files.map((f) => {
        const n = known(f);
        return h('label.row.small', { style: { gap: '.35rem' } },
          h('input', { type: 'checkbox', checked: sel.ids.has(f.id), onchange: (e) => { if (e.target.checked) sel.ids.add(f.id); else sel.ids.delete(f.id); app.render(); } }),
          f.ann.displayName, n !== null ? h('span.muted', null, fmtInt(n) + ' events') : null);
      })),
      h('div.row', { style: { gap: '.6rem', marginTop: '.5rem' } },
        h('button.btn', { disabled: !sel.ids.size || !!job, onclick: () => downloadEvents(d) },
          sel.ids.size > 1 ? 'Download ' + sel.ids.size + ' files (ZIP)' : 'Download CSV'),
        sel.ids.size ? h('span.small.muted', null, (unknown ? 'at least ' : 'about ') + fmtBytes(bytes)) : null));
  }

  function exportView() {
    const wrap = h('div');
    const c = app.results.compute();
    const d = c.data;
    if (c.error) {
      wrap.appendChild(h('div.msg.err', null, c.error));
      wrap.appendChild(app.stepNav());
      return wrap;
    }
    if (!d) {
      wrap.appendChild(h('div.panel', null, h('p.muted', null, 'computing the results…')));
      wrap.appendChild(app.stepNav());
      return wrap;
    }
    wrap.appendChild(h('div.msg.info', null, '🔒 The files are made here in your browser and saved to your Downloads folder; nothing is uploaded.'));
    if (lastDone) wrap.appendChild(h('div.msg.' + lastDone.kind, null, lastDone.text));
    if (d.pop === 'root') wrap.appendChild(h('div.msg.warn', null, 'No gates are set: the results use all events (including debris and doublets).'));
    wrap.appendChild(everythingPanel(d));
    wrap.appendChild(singlePanel(d));
    wrap.appendChild(plotsPanel(d));
    wrap.appendChild(eventsPanel(d));
    wrap.appendChild(app.stepNav());
    return wrap;
  }

  app.views.export = exportView;
  app.exporter = { settingsText, sampleCSV, constructCSV, workbookSheets };
})(self.FC);
