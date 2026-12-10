/* Step 2: channel mapping. One mapping (by channel name) for all files. */
(function (FC) {
  'use strict';
  const { h } = FC.util;
  const app = FC.app;
  const state = app.state;
  // Scatter channels are chosen freely in the Gating step; here only the fluorescence channels.
  const ROLES = FC.channels.ROLES.filter((r) => r.fluor);
  const FL = new Map(FC.channels.FLUORS.map((f) => [FC.channels.roleOf(f.key), f]));
  const USE = {};
  for (const r of ROLES) USE[r.key] = 'Fluorescence of ' + r.fluor + ' samples (' + FL.get(r.key).examples + ')';

  /** Problems that block or limit the analysis, for the given mapping. */
  function mappingProblems(m) {
    const errors = [];
    const warnings = [];
    if (!ROLES.some((r) => m[r.key])) errors.push('Choose at least one fluorescence channel.');
    // the same detector for two fluorophores: possible (e.g. GFP and YFP strains measured
    // separately in the FITC channel), but worth a warning
    const byCh = new Map();
    for (const r of ROLES) if (m[r.key]) { if (!byCh.has(m[r.key])) byCh.set(m[r.key], []); byCh.get(m[r.key]).push(r.fluor); }
    for (const [ch, fls] of byCh) {
      if (fls.length > 1) warnings.push(fls.join(' and ') + ' use the same channel (' + ch + '). This is fine if no strain carries both, ' +
        'but their signals cannot be told apart, and the values of the two fluorophores are not comparable with each other.');
    }
    return { errors, warnings };
  }

  /** Per file: which mapped channels are missing, and what that means. */
  function fileIssues(m) {
    const out = [];
    for (const f of app.okFiles()) {
      const missing = FC.channels.missingRoles(m, f.meta).filter((k) => FL.has(k));
      if (missing.length) out.push({ file: f, missing });
    }
    return out;
  }

  function consequence(roleKey, m) {
    switch (roleKey) {
      case 'sscW':
      case 'sscH':
        return m.fscH ? 'singlet gate falls back to FSC-A vs FSC-H for this file' : 'no singlet gate possible for this file';
      case 'fscA':
      case 'sscA':
        return 'this file cannot be gated';
      case 'fscH':
        return 'only matters if this file also lacks SSC-W';
      default:
        return FL.has(roleKey) ? 'no ' + FL.get(roleKey).name + ' value for this file' : '';
    }
  }

  function statusCell(key) {
    const ch = state.channels;
    const det = ch.detected;
    if (ch.edited[key]) {
      return h('span.muted', null, ch.restored.includes(key) ? '✎ your choice (from last time)' : '✎ your choice');
    }
    const conf = det ? det.confidence[key] : 'none';
    const reason = det ? det.reason[key] : '';
    if (conf === 'high') return h('span.status-ok', { title: reason }, '✓ detected', h('div.muted.small', null, reason));
    if (conf === 'low') return h('span.status-warn', null, '⚠ please check', h('div.muted.small', null, reason));
    return h('span.muted', null, '— not found');
  }

  function channelSelect(key, union, nFiles) {
    const cur = state.channels.mapping[key];
    const sel = h('select', {
      'aria-label': FC.channels.roleLabel(key),
      onchange: (e) => app.setChannel(key, e.target.value),
    }, h('option', { value: '' }, '— not used —'),
    union.map((u) => h('option', { value: u.name, selected: u.name === cur },
      u.name + (u.label ? '  (' + u.label + ')' : '') + (u.count < nFiles ? '  — only in ' + u.count + ' of ' + nFiles + ' files' : ''))));
    if (!cur) sel.value = '';
    return sel;
  }

  function channelsView() {
    const ch = state.channels;
    const det = ch.detected;
    if (!det) return h('div', null, h('div.panel', null, h('p', null, 'Load files first.')), app.stepNav());
    const m = ch.mapping;
    const nFiles = app.okFiles().length;
    const issues = fileIssues(m);
    const missingCount = {};
    for (const it of issues) for (const k of it.missing) missingCount[k] = (missingCount[k] || 0) + 1;
    const probs = mappingProblems(m);

    const rows = ROLES.map((r) => h('tr', null,
      h('td', null, h('span.fl-dot', { style: { background: FL.get(r.key).color } }), h('strong', null, r.label)),
      h('td', null, channelSelect(r.key, det.union, nFiles)),
      h('td', null, statusCell(r.key),
        missingCount[r.key] ? h('div.status-warn', null, 'missing in ' + missingCount[r.key] + ' of ' + nFiles + ' files') : null),
      h('td.muted', null, USE[r.key])));

    const panel = h('div.panel', null,
      h('div.row', null,
        h('h2', null, 'Channel mapping'),
        h('span.spacer'),
        h('button.btn.small', { onclick: app.redetectChannels, title: 'Forget your choices and use the automatic detection' }, 'Detect automatically again')),
      h('p.muted', null, 'Choose the channel in which each fluorophore was measured; leave fluorophores you did not use on "not used". The choice applies to all ' + nFiles +
        ' files. Detected channels are pre-selected; please check those marked ⚠. ',
        'Scatter channels (FSC, SSC) are chosen in the Gating step, where you can plot any channel.'),
      h('table.data.mapping', null,
        h('thead', null, h('tr', null, ['Role', 'Channel in your files', 'Status', 'Used for'].map((t) => h('th', null, t)))),
        h('tbody', null, rows)),
      probs.errors.map((t) => h('div.msg.err', null, t)),
      probs.warnings.map((t) => h('div.msg.warn', null, t)));

    const wrap = h('div', null, panel);

    if (issues.length) {
      wrap.appendChild(h('div.panel', null,
        h('h2', null, 'Files missing a mapped channel (' + issues.length + ')'),
        h('table.data', null,
          h('thead', null, h('tr', null, ['File', 'Missing', 'Consequence'].map((t) => h('th', null, t)))),
          h('tbody', null, issues.map((it) => h('tr', null,
            h('td', null, it.file.fileName),
            h('td', null, it.missing.map((k) => FC.channels.roleLabel(k) + ' (' + m[k] + ')').join(', ')),
            h('td', null, it.missing.map((k) => consequence(k, m)).join('; '))))))));
    }

    wrap.appendChild(h('details.explain.panel', null,
      h('summary', null, 'Why does this step matter?'),
      h('p', null, 'Every instrument names its detectors differently. GFP may be called "FITC-A", "488-B-A", "BL1-A" or "B1-A"; ',
        'mCherry and other RFPs "PE-Texas Red-A", "561-C-A", "YL2-A" or "Y2-A"; BFP "Pacific Blue-A", "BV421-A" or "VL1-A". ',
        'GFP and YFP are often measured in the same detector (FITC). The app guesses from the names, ',
        'but only you know which filter your fluorescent protein was measured in. ',
        'Choose the area channel (ending in -A) of each fluorophore: the area is the total signal of a cell. ',
        'What -A, -H and -W mean is explained in the Gating step.')));

    wrap.appendChild(app.stepNav({ blockNext: probs.errors.length > 0, hint: probs.errors.length ? 'Fix the channel mapping first' : '' }));
    return wrap;
  }

  app.views.channels = channelsView;
  app.mappingProblems = mappingProblems;
})(self.FC);
