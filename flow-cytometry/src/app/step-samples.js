/* Step 3: sample table and renaming.
 * Three ways to rename: edit cells, paste a key ("short → full"), upload a
 * key or full annotation CSV. Columns can be filled from the display name
 * with a pattern such as "{construct}-{fluorophore}_R{replicate}". */
(function (FC) {
  'use strict';
  const { h } = FC.util;
  const A = FC.annot;
  const FL_CHOICES = FC.channels.FLUORS.map((f) => [f.key, f.key]).concat([['none', 'none']]);
  const app = FC.app;
  const state = app.state;

  // UI state of this step (kept while switching steps)
  const ui = {
    selected: new Set(), // file ids
    keyText: '',
    pattern: A.DEFAULT_PATTERN,
    overwrite: false,
    message: null, // { kind, text, details: [] }
  };

  // Live references for updating warnings without rebuilding the table
  // (rebuilding would steal the keyboard focus while typing).
  let liveRefs = null;

  function samplesView() {
    const rows = app.sampleRows();
    const restored = app.okFiles().filter((f) => f.annRestored).length;
    const wrap = h('div');

    if (restored) {
      wrap.appendChild(h('div.msg.info', null,
        'Annotations for ' + restored + ' file(s) were restored from your last session on this computer.'));
    }

    wrap.appendChild(h('div.tools', null, keyPanel(rows), patternPanel(rows)));
    if (ui.message) wrap.appendChild(messageBox(ui.message));
    wrap.appendChild(tablePanel(rows));
    wrap.appendChild(explainPanel());
    wrap.appendChild(app.stepNav());
    refreshChecks();
    return wrap;
  }

  // ---------------------------------------------------------------------------
  // Rename with a key / CSV

  function keyPanel(rows) {
    const ta = h('textarea', {
      rows: 6, spellcheck: false,
      placeholder: 'One sample per line, short name and full name separated by a tab, comma or →\n\nG1-1 → pTEF1-GFP_R1\nG1-2 → pTEF1-GFP_R2\nC1 → WT',
      oninput: (e) => { ui.keyText = e.target.value; },
    });
    ta.value = ui.keyText;
    return h('div.panel', null,
      h('h2', null, 'Rename with a key'),
      h('p.muted.small', null, 'Paste two columns (e.g. copied from Excel). The first column is matched against the file name or the sample name.'),
      ta,
      h('div.row', { style: { marginTop: '.5rem' } },
        h('button.btn.primary', { onclick: () => applyKeyText(rows) }, 'Apply key'),
        h('button.btn', { onclick: () => uploadCSV(rows), title: 'A two-column key, or a full annotation table (e.g. one you downloaded earlier)' }, 'Upload key or annotation CSV…'),
        state.demoKey ? h('button.btn.link', { onclick: insertDemoKey, title: 'For practising: the key that belongs to the demo data' }, 'Insert demo key') : null));
  }

  function insertDemoKey() {
    ui.keyText = state.demoKey.map(([s, f]) => s + ' → ' + f).join('\n');
    app.render();
  }

  function applyKeyText(rows) {
    const parsed = A.parseKeyText(ui.keyText);
    if (!parsed.pairs.length) {
      ui.message = { kind: 'warn', text: 'No pairs found. Put one sample per line: short name, then a tab, comma or → , then the full name.' };
      app.render();
      return;
    }
    const res = A.applyKey(rows, parsed.pairs);
    app.updateAnnotations(res.updates);
    ui.message = resultMessage('Key applied', res, parsed.skipped);
    app.render();
  }

  async function uploadCSV(rows) {
    const file = await FC.util.pickTextFile('.csv,.tsv,.txt,text/csv,text/plain');
    if (!file) return;
    const res = A.importCSV(file.text, rows);
    if (res.kind === 'error' || res.kind === 'empty') {
      ui.message = { kind: 'err', text: file.name + ': ' + (res.error || 'the file is empty.') };
    } else {
      app.updateAnnotations(res.updates);
      ui.message = resultMessage(file.name + (res.kind === 'annotation' ? ' (annotation table)' : ' (key)'), res, []);
    }
    app.render();
  }

  function resultMessage(title, res, skipped) {
    const n = new Set(res.updates.map((u) => u.index)).size;
    const details = [];
    if (res.unmatched.length) details.push('No matching file for: ' + res.unmatched.join(', '));
    if (res.ambiguous.length) details.push('Matches several files, not applied: ' + res.ambiguous.map((a) => a.key + ' (' + a.count + ' files)').join(', '));
    if (skipped && skipped.length) details.push('Lines not understood: ' + skipped.join(' | '));
    return { kind: details.length ? 'warn' : 'ok', text: title + ': ' + n + ' file(s) updated.', details };
  }

  // ---------------------------------------------------------------------------
  // Fill columns from display names

  function patternPanel(rows) {
    const preview = h('span.muted.small');
    const updatePreview = () => {
      const res = A.fillFromNames(rows, ui.pattern, { overwrite: true });
      if (res.error) { preview.textContent = res.error; preview.className = 'status-warn small'; return; }
      const active = rows.filter((r) => r.ann.role !== 'exclude').length;
      preview.className = 'muted small';
      preview.textContent = res.matched + ' of ' + active + ' names fit the pattern' +
        (res.controls ? ', ' + res.controls + (res.controls === 1 ? ' looks like a control' : ' look like controls') : '') + '.';
    };
    const input = h('input.pattern', {
      type: 'text', value: ui.pattern, spellcheck: false,
      oninput: (e) => { ui.pattern = e.target.value; updatePreview(); },
    });
    const example = rows.find((r) => A.compilePattern(ui.pattern).re && A.fieldsFromName(r.ann.displayName, A.compilePattern(ui.pattern)));
    updatePreview();
    return h('div.panel', null,
      h('h2', null, 'Fill columns from the names'),
      h('p.muted.small', null, 'Reads fluorophore, construct and replicate from each display name. ',
        'Use {construct}, {fluorophore}, {replicate} and {*} (anything). Names such as "WT" or "control" become non-fluorescent controls.'),
      h('div.row', null, input, h('button.btn.small', { onclick: () => { ui.pattern = A.DEFAULT_PATTERN; app.render(); } }, 'Default')),
      h('div', { style: { margin: '.35rem 0' } }, preview,
        example ? h('div.muted.small', null, 'Example: "' + example.ann.displayName + '" → ' + describe(A.fieldsFromName(example.ann.displayName, A.compilePattern(ui.pattern)))) : null),
      h('div.row', null,
        h('label.small', null, h('input', { type: 'checkbox', checked: ui.overwrite, onchange: (e) => { ui.overwrite = e.target.checked; } }), ' overwrite cells that are already filled'),
        h('span.spacer'),
        h('button.btn.primary', { onclick: () => fill(rows) }, 'Fill columns')));
  }

  function describe(f) {
    return ['fluorophore', 'construct', 'replicate'].filter((k) => k in f).map((k) => k + ' ' + f[k]).join(', ');
  }

  function fill(rows) {
    const res = A.fillFromNames(rows, ui.pattern, { overwrite: ui.overwrite });
    if (res.error) { ui.message = { kind: 'err', text: res.error }; app.render(); return; }
    app.updateAnnotations(res.updates);
    const details = [];
    if (res.unmatched.length) details.push('Names that do not fit the pattern: ' + res.unmatched.join(', '));
    ui.message = {
      kind: res.unmatched.length ? 'warn' : 'ok',
      text: 'Filled from the names: ' + res.matched + ' sample(s)' + (res.controls ? ', ' + res.controls + ' control(s)' : '') +
        '; ' + res.updates.length + ' row(s) changed' + (ui.overwrite ? '' : ' (filled cells were kept)') + '.',
      details,
    };
    app.render();
  }

  // ---------------------------------------------------------------------------
  // Table

  function tablePanel(rows) {
    const files = app.okFiles();
    // forget selections of files that are gone
    for (const id of Array.from(ui.selected)) if (!files.some((f) => f.id === id)) ui.selected.delete(id);

    liveRefs = { notes: [], trs: [], global: h('div') };
    const allSelected = files.length > 0 && files.every((f) => ui.selected.has(f.id));

    const body = rows.map((r, i) => {
      const a = r.ann;
      const set = (field, value) => {
        app.updateAnnotations([{ index: i, fields: { [field]: value } }]);
        refreshChecks();
      };
      const notes = h('td.notes');
      liveRefs.notes.push(notes);
      const tr = h('tr', null,
        h('td', null, h('input', {
          type: 'checkbox', checked: ui.selected.has(r.id), 'aria-label': 'select ' + a.displayName,
          onchange: (e) => { if (e.target.checked) ui.selected.add(r.id); else ui.selected.delete(r.id); app.render(); },
        })),
        h('td.small', null, r.fileName),
        h('td.small', null, r.sampleName || h('span.muted', null, '–')),
        h('td', null, h('input.cell.name', {
          type: 'text', value: a.displayName, spellcheck: false, 'aria-label': 'display name of ' + r.fileName,
          onchange: (e) => set('displayName', e.target.value.trim()),
        })),
        h('td', null, selectEl([['', '–']].concat(FL_CHOICES), a.fluorophore,
          (v) => set('fluorophore', v), 'fluorophore of ' + r.fileName)),
        h('td', null, h('input.cell.construct', {
          type: 'text', value: a.construct, spellcheck: false, 'aria-label': 'construct of ' + r.fileName,
          onchange: (e) => set('construct', e.target.value.trim()),
        })),
        h('td', null, h('input.cell.rep', {
          type: 'number', min: 1, step: 1, value: a.replicate, 'aria-label': 'replicate of ' + r.fileName,
          onchange: (e) => set('replicate', A.normReplicate(e.target.value)),
        })),
        h('td', null, selectEl(A.ROLES.map((x) => [x.value, x.label]), a.role, (v) => set('role', v), 'role of ' + r.fileName)),
        notes);
      liveRefs.trs.push({ tr, ann: a });
      return tr;
    });

    return h('div.panel', null,
      h('div.row', null,
        h('h2', null, 'Samples (' + rows.length + ')'),
        h('span.spacer'),
        h('button.btn.small', { onclick: resetNames, title: 'Set all display names back to the names stored in the files and clear the other columns' }, 'Reset all'),
        h('button.btn.small', { onclick: () => uploadCSV(rows) }, 'Upload annotation CSV…'),
        h('button.btn.small', { onclick: downloadCSV }, 'Download annotation CSV')),
      ui.selected.size ? bulkBar() : null,
      h('div.table-scroll', null,
        h('table.data.samples', null,
          h('thead', null, h('tr', null,
            h('th', null, h('input', {
              type: 'checkbox', checked: allSelected, 'aria-label': 'select all',
              onchange: (e) => { ui.selected = new Set(e.target.checked ? files.map((f) => f.id) : []); app.render(); },
            })),
            ['File', 'Sample name (file)', 'Display name', 'Fluorophore', 'Strain / construct', 'Rep.', 'Role', 'Checks'].map((t) => h('th', null, t)))),
          h('tbody', null, body))),
      liveRefs.global);
  }

  function selectEl(options, value, onChange, label) {
    const s = h('select', { 'aria-label': label, onchange: (e) => onChange(e.target.value) },
      options.map(([v, t]) => h('option', { value: v }, t)));
    s.value = value;
    return s;
  }

  function bulkBar() {
    const n = ui.selected.size;
    const indices = () => app.okFiles().map((f, i) => (ui.selected.has(f.id) ? i : -1)).filter((i) => i >= 0);
    const applyAll = (fields) => {
      app.updateAnnotations(indices().map((index) => ({ index, fields })));
      app.render();
    };
    const construct = h('input.cell.construct', { type: 'text', placeholder: 'strain / construct' });
    return h('div.bulk.row', null,
      h('strong', null, n + ' selected:'),
      selectEl([['', 'set fluorophore…']].concat(FL_CHOICES), '', (v) => v && applyAll({ fluorophore: v }), 'set fluorophore of selected'),
      selectEl([['', 'set role…']].concat(A.ROLES.map((x) => [x.value, x.label])), '', (v) => v && applyAll({ role: v }), 'set role of selected'),
      construct,
      h('button.btn.small', { onclick: () => applyAll({ construct: construct.value.trim() }) }, 'set strain / construct'),
      h('span.spacer'),
      h('button.btn.small', { onclick: () => { ui.selected.clear(); app.render(); } }, 'clear selection'));
  }

  /** Update the "Checks" column and summary without rebuilding the table. */
  function refreshChecks() {
    if (!liveRefs) return;
    const rows = app.sampleRows();
    const v = A.validate(rows, state.channels.mapping);
    rows.forEach((r, i) => {
      const td = liveRefs.notes[i];
      if (!td) return;
      const msgs = v.perRow[i] || [];
      td.replaceChildren(...msgs.map((m) => h('div.status-warn.small', null, '⚠ ' + m)));
      if (!msgs.length && r.ann.role !== 'exclude') td.appendChild(h('span.status-ok.small', null, '✓'));
    });
    liveRefs.trs.forEach(({ tr, ann }) => tr.classList.toggle('excluded', ann.role === 'exclude'));
    liveRefs.global.replaceChildren(...v.global.map((g) => h('div.msg.' + g.kind, null, g.text)));
  }

  function downloadCSV() {
    FC.util.downloadText('sample-annotation.csv', '﻿' + A.exportCSV(app.sampleRows()), 'text/csv');
  }

  function resetNames() {
    if (!confirm('Reset all display names to the names stored in the files and clear fluorophore, construct, replicate and role?')) return;
    const updates = app.okFiles().map((f, index) => ({ index, fields: A.defaults({ fileName: f.fileName, sampleName: f.meta.sampleName }) }));
    app.updateAnnotations(updates);
    ui.message = { kind: 'ok', text: 'All annotations were reset.' };
    app.render();
  }

  function messageBox(m) {
    return h('div.msg.' + (m.kind === 'ok' ? 'info' : m.kind), null,
      h('div.row', null, h('span', null, m.text), h('span.spacer'),
        h('button.btn.link.small', { onclick: () => { ui.message = null; app.render(); } }, 'dismiss')),
      (m.details || []).map((d) => h('div.small', null, d)));
  }

  function explainPanel() {
    return h('details.explain.panel', null,
      h('summary', null, 'Tips for annotating samples'),
      h('ul', null,
        h('li', null, 'Give replicates of the same strain or construct the same name in ', h('strong', null, 'Strain / construct'), ' (e.g. "pTEF1" or "G2#2-1"); their values are averaged in the results. Samples left empty are shown on their own, under their display name.'),
        h('li', null, 'Constructs with the same promoter but different fluorophores (e.g. GFP and RFP) are separate constructs: their intensities are never compared with each other.'),
        h('li', null, 'Mark the strain without a fluorescent reporter as ', h('strong', null, 'non-fluorescent control'),
          '. It is used to subtract autofluorescence and to define "% positive".'),
        h('li', null, 'Set ', h('strong', null, 'exclude'), ' for files you do not want to analyse (e.g. a failed measurement).'),
        h('li', null, 'Download the annotation CSV to reuse it later, or to share it with your group.')));
  }

  app.views.samples = samplesView;
})(self.FC);
