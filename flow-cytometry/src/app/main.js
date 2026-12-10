/* App shell: shared state, step navigation, rendering.
 * Each step lives in its own file (step-*.js) and registers a view with
 * FC.app.views[stepId] = () => HTMLElement. boot.js renders the first time. */
(function (FC) {
  'use strict';
  const { h } = FC.util;

  const STEPS = [
    { id: 'load', title: 'Load files' },
    { id: 'channels', title: 'Channels' },
    { id: 'samples', title: 'Samples' },
    { id: 'gating', title: 'Gating' },
    { id: 'results', title: 'Results' },
    { id: 'export', title: 'Export' },
  ];

  function freshChannelState() {
    return {
      mapping: null,   // { roleKey: channel name | null }
      detected: null,  // result of FC.channels.detectForFiles
      edited: {},      // roleKey -> true when the user chose the channel
      restored: [],    // role keys restored from the last session
      signature: '',   // channel names of the loaded files (to notice changes)
    };
  }

  const state = {
    step: 'load',
    // { id, fileName, size, status: 'parsing'|'ok'|'error', error, meta, annotation? }
    files: [],
    notice: null, // { kind: 'info'|'warn'|'err', text }
    busy: false,
    demoKey: null, // [[short, full]] when demo data is loaded
    channels: freshChannelState(),
    gating: null, // created by step-gating.js
  };

  const views = {};

  function okFiles() { return state.files.filter((f) => f.status === 'ok'); }

  // ---------------------------------------------------------------------------
  // Channel mapping: kept in step with the loaded files.
  const STORE_KEY = 'channelMapping.v1';

  function syncChannels() {
    const ch = state.channels;
    const files = okFiles();
    const names = new Set();
    for (const f of files) for (const c of f.meta.channels) names.add(c.name);
    // Changes whenever a file is added or removed (channel counts per file change).
    const sig = files.map((f) => f.id).join(',') + '|' + Array.from(names).sort().join('\u0001');
    if (sig === ch.signature) return;
    ch.signature = sig;
    if (!files.length) { ch.detected = null; return; }

    const det = FC.channels.detectForFiles(files.map((f) => f.meta));
    ch.detected = det;
    if (!ch.mapping) {
      // First files: start from detection, then re-apply the user's own
      // choices from the last session where those channels exist.
      ch.mapping = Object.assign({}, det.mapping);
      ch.edited = {};
      ch.restored = [];
      const saved = FC.util.store.get(STORE_KEY);
      if (saved && typeof saved === 'object') {
        for (const r of FC.channels.ROLES) {
          if (!(r.key in saved)) continue;
          const v = saved[r.key];
          if (v === null || names.has(v)) {
            ch.mapping[r.key] = v;
            ch.edited[r.key] = true;
            ch.restored.push(r.key);
          }
        }
      }
    } else {
      // More files: keep the user's choices if still available, else re-detect.
      for (const r of FC.channels.ROLES) {
        const cur = ch.mapping[r.key];
        if (!ch.edited[r.key] || (cur && !names.has(cur))) {
          ch.mapping[r.key] = det.mapping[r.key];
          ch.edited[r.key] = false;
        }
      }
    }
  }

  function saveEdits() {
    const ch = state.channels;
    const out = {};
    for (const k in ch.edited) if (ch.edited[k]) out[k] = ch.mapping[k];
    FC.util.store.set(STORE_KEY, out);
  }

  function setChannel(role, name) {
    const ch = state.channels;
    ch.mapping[role] = name || null;
    ch.edited[role] = true;
    saveEdits();
    render();
  }

  function redetectChannels() {
    const ch = state.channels;
    ch.edited = {};
    ch.restored = [];
    if (ch.detected) ch.mapping = Object.assign({}, ch.detected.mapping);
    FC.util.store.remove(STORE_KEY);
    render();
  }

  // ---------------------------------------------------------------------------
  // Sample annotations (display name, fluorophore, …), autosaved per file so
  // that reloading the same files restores the student's work.
  const ANN_KEY = 'annotations.v1';
  const annStoreKey = (f) => f.fileName + '|' + f.meta.nEvents;

  function rowOf(f) {
    return { id: f.id, fileName: f.fileName, sampleName: f.meta.sampleName, fil: f.meta.fil, ann: f.ann };
  }

  function syncAnnotations() {
    let saved = null;
    for (const f of okFiles()) {
      if (f.ann) continue;
      saved = saved || FC.util.store.get(ANN_KEY) || {};
      const s = saved[annStoreKey(f)];
      const base = FC.annot.defaults({ fileName: f.fileName, sampleName: f.meta.sampleName });
      f.ann = s ? Object.assign(base, pickAnn(s)) : base;
      f.annRestored = !!s;
    }
  }

  function pickAnn(s) {
    const out = {};
    for (const k of ['displayName', 'fluorophore', 'construct', 'replicate', 'role']) if (k in s) out[k] = s[k];
    return out;
  }

  function saveAnnotations() {
    const saved = FC.util.store.get(ANN_KEY) || {};
    const now = Date.now();
    for (const f of okFiles()) if (f.ann) saved[annStoreKey(f)] = Object.assign(pickAnn(f.ann), { t: now });
    const keys = Object.keys(saved);
    if (keys.length > 2000) { // keep the most recent entries only
      keys.sort((a, b) => (saved[b].t || 0) - (saved[a].t || 0)).slice(2000).forEach((k) => delete saved[k]);
    }
    FC.util.store.set(ANN_KEY, saved);
  }

  /** Rows for FC.annot functions; row.ann is the file's live annotation object. */
  function sampleRows() { return okFiles().map(rowOf); }

  /** Apply [{ index (into sampleRows()), fields }] and save. */
  function updateAnnotations(updates) {
    const files = okFiles();
    for (const u of updates) Object.assign(files[u.index].ann, u.fields);
    saveAnnotations();
  }

  function resetForNewData() {
    state.files = [];
    state.demoKey = null;
    state.notice = null;
    state.channels = freshChannelState();
    state.gating = null;
  }

  // ---------------------------------------------------------------------------
  function render() {
    syncChannels();
    syncAnnotations();
    renderStepper();
    const main = document.getElementById('step-content');
    const scrollY = window.scrollY;
    main.replaceChildren();
    const view = views[state.step] || placeholderView;
    main.appendChild(view());
    window.scrollTo(0, scrollY);
  }

  function hasData() { return okFiles().length > 0; }

  function renderStepper() {
    const nav = document.getElementById('stepper');
    const loaded = hasData();
    nav.replaceChildren(...STEPS.map((s, i) => h('button', {
      class: s.id === state.step ? 'active' : '',
      disabled: s.id !== 'load' && !loaded,
      title: s.id !== 'load' && !loaded ? 'Load at least one file first' : '',
      onclick: () => goTo(s.id),
    }, h('span.num', null, i + 1), s.title)));
  }

  function goTo(id) {
    state.step = id;
    render();
    window.scrollTo(0, 0);
  }

  /** "← Back" / "Continue →" row at the bottom of a step. */
  function stepNav(opts) {
    const i = STEPS.findIndex((s) => s.id === state.step);
    const prev = STEPS[i - 1];
    const next = STEPS[i + 1];
    return h('div.row.step-nav', null,
      prev ? h('button.btn', { onclick: () => goTo(prev.id) }, '← ' + prev.title) : null,
      h('span.spacer'),
      opts && opts.hint ? h('span.muted', null, opts.hint) : null,
      next ? h('button.btn.primary', {
        disabled: !hasData() || (opts && opts.blockNext),
        onclick: () => goTo(next.id),
      }, 'Continue: ' + next.title + ' →') : null);
  }

  function placeholderView() {
    const step = STEPS.find((s) => s.id === state.step);
    return h('div', null,
      h('div.panel', null, h('h2', null, step.title), h('p.muted', null, 'This step is not built yet.')),
      stepNav());
  }

  FC.app = {
    state, views, render, goTo, stepNav, okFiles, resetForNewData,
    setChannel, redetectChannels, engine: FC.engineClient,
    sampleRows, updateAnnotations, saveAnnotations,
  };
})(self.FC);
