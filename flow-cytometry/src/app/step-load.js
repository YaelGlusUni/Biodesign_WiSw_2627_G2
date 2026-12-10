/* Step 1: load files (drag-and-drop / picker / demo data).
 * Files are read here and handed to the analysis engine, which parses them
 * and keeps the event data; the page only keeps metadata. */
(function (FC) {
  'use strict';
  const { h, fmtInt, fmtBytes } = FC.util;
  const app = FC.app;
  const state = app.state;
  const engine = app.engine;
  let nextId = 1;

  function loadView() {
    const input = h('input', {
      type: 'file', multiple: true, accept: '.fcs,.FCS,.lmd,.LMD', style: { display: 'none' },
      onchange: (e) => { addFiles(e.target.files); e.target.value = ''; },
    });
    const zone = h('div.dropzone', null,
      h('p', null, h('strong', null, 'Drop .fcs files here')),
      h('p', null, 'or ', h('button.btn', { onclick: () => input.click() }, 'choose files…')),
      h('p.muted', null, 'You can add several files at once, and add more later.'),
      input);
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('over');
      addFiles(e.dataTransfer.files);
    });

    const demo = h('div.panel.row', { style: { marginTop: '1rem' } },
      h('div', null,
        h('strong', null, 'No data yet? '),
        'Load a synthetic practice data set: a non-fluorescent control and 3 GFP and 3 RFP promoters × 3 replicates, ',
        'with debris and doublets like real yeast samples.'),
      h('span.spacer'),
      h('button.btn', { disabled: state.busy, onclick: loadDemo }, 'Load demo data'));

    const wrap = h('div', null, zone, demo);
    if (state.notice) wrap.appendChild(h('div.msg.' + state.notice.kind, null, state.notice.text));
    if (state.files.length) wrap.appendChild(fileTable());
    wrap.appendChild(app.stepNav());
    return wrap;
  }

  function fileTable() {
    const nOk = state.files.filter((f) => f.status === 'ok').length;
    const nErr = state.files.filter((f) => f.status === 'error').length;
    const rows = state.files.map((f) => {
      const m = f.meta;
      let status;
      if (f.status === 'parsing') status = h('span.status-busy', null, 'reading…');
      else if (f.status === 'error') status = h('span.status-err', null, '✗ ' + f.error);
      else {
        status = h('div', null,
          h('span.status-ok', null, '✓ read'),
          m.warnings.length ? h('ul.warnings', null, m.warnings.map((w) => h('li', null, w))) : null);
      }
      return h('tr', { class: f.status === 'error' ? 'error' : '' },
        h('td', null, f.fileName, h('div.muted', null, fmtBytes(f.size))),
        h('td', null, m ? m.sampleName : ''),
        h('td', null, m ? 'FCS ' + m.version + ' · ' + m.datatype : ''),
        h('td.num', null, m ? fmtInt(m.nEvents) : ''),
        h('td', null, m ? channelDetails(m) : ''),
        h('td', null, status),
        h('td', null, h('button.btn.small', { title: 'Remove this file', onclick: () => removeFile(f.id) }, '✕')));
    });
    return h('div.panel', { style: { marginTop: '1rem' } },
      h('div.row', null,
        h('h2', null, 'Files (' + state.files.length + ')'),
        h('span.muted', null, nOk + ' read' + (nErr ? ', ' + nErr + ' with errors' : '')),
        h('span.spacer'),
        h('span.muted', null, fmtInt(state.files.reduce((s, f) => s + (f.meta ? f.meta.nEvents : 0), 0)) + ' events in total'),
        h('button.btn.small', { onclick: async () => { await clearAll(); app.render(); } }, 'Remove all')),
      h('table.data', null,
        h('thead', null, h('tr', null,
          ['File', 'Sample name (from file)', 'Format', 'Events', 'Channels', 'Status', ''].map((t) => h('th', null, t)))),
        h('tbody', null, rows)));
  }

  function channelDetails(m) {
    return h('details.channels', null,
      h('summary', null, m.channels.length + ' channels'),
      h('table.data', null,
        h('thead', null, h('tr', null, ['#', '$PnN', '$PnS', 'bits', 'range', 'log'].map((t) => h('th', null, t)))),
        h('tbody', null, m.channels.map((c) => h('tr', null,
          h('td', null, c.index + 1), h('td', null, c.name), h('td', null, c.label),
          h('td.num', null, c.bits), h('td.num', null, c.range === null ? '–' : fmtInt(c.range)),
          h('td', null, c.logDecades ? c.logDecades + ' decades' : '–'))))));
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList);
    const skipped = [];
    const entries = [];
    for (const file of files) {
      const dup = state.files.some((f) => f.fileName === file.name && f.size === file.size);
      if (dup) { skipped.push(file.name); continue; }
      entries.push({ id: 'f' + nextId++, fileName: file.name, size: file.size, status: 'parsing', file });
    }
    state.notice = skipped.length ? { kind: 'info', text: 'Already loaded, skipped: ' + skipped.join(', ') } : null;
    state.files.push(...entries);
    app.render();
    for (const entry of entries) {
      try {
        const buf = await entry.file.arrayBuffer();
        const res = await engine.call('parse', { sampleId: entry.id, buffer: buf }, [buf]);
        if (res.ok) {
          entry.status = 'ok';
          entry.meta = res.meta;
        } else {
          entry.status = 'error';
          entry.error = res.error;
        }
      } catch (e) {
        entry.status = 'error';
        entry.error = 'The file could not be read (' + e.message + ').';
      }
      delete entry.file;
      if (!state.files.includes(entry)) engine.call('remove', { sampleId: entry.id }); // removed while reading
      app.render();
    }
  }

  async function loadDemo() {
    if (state.files.length && !confirm('Replace the loaded files with the demo data set?')) return;
    await clearAll();
    state.busy = true;
    state.notice = { kind: 'info', text: 'Generating demo data…' };
    app.render();
    try {
      const res = await engine.call('demo', { idPrefix: 'd' + nextId++ + '-', options: {} });
      state.files = res.files.map((f) => ({
        id: f.sampleId, fileName: f.fileName, size: f.size,
        status: f.ok ? 'ok' : 'error', error: f.error, meta: f.meta, annotation: f.annotation,
      }));
      state.demoKey = res.key;
      state.notice = { kind: 'info', text: 'Demo data loaded: ' + res.files.length + ' synthetic samples. The sample names are short codes (e.g. "G1-2"); you will rename them in step 3.' };
    } catch (e) {
      state.notice = { kind: 'err', text: 'The demo data could not be generated: ' + e.message };
    }
    state.busy = false;
    app.render();
  }

  async function clearAll() {
    app.resetForNewData();
    await engine.call('clear');
  }

  function removeFile(id) {
    state.files = state.files.filter((f) => f.id !== id);
    engine.call('remove', { sampleId: id });
    app.render();
  }

  // A file dropped next to the drop zone would otherwise make the browser open
  // it and lose all work.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  app.views.load = loadView;
})(self.FC);
