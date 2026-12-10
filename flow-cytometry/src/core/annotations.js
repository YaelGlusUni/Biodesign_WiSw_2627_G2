/* Sample annotations: display name, fluorophore, construct, replicate, role.
 *
 * Rows passed in are { fileName, sampleName, fil, ann }, where
 * ann = { displayName, fluorophore: 'GFP'|'RFP'|'YFP'|'CFP'|'BFP'|'none'|'', construct, replicate: number|'', role: 'sample'|'control'|'exclude' }.
 * Functions here are pure: they return updates, the caller applies them.
 */
(function (FC) {
  'use strict';

  const FLUORS = (FC.channels ? FC.channels.FLUORS.map((f) => f.key) : ['GFP', 'RFP', 'YFP', 'CFP', 'BFP']).concat(['none']);
  const ROLES = [
    { value: 'sample', label: 'sample' },
    { value: 'control', label: 'non-fluorescent control' },
    { value: 'exclude', label: 'exclude' },
  ];

  const stripExt = (s) => String(s || '').replace(/\.(fcs|lmd)$/i, '');
  const norm = (s) => String(s || '').trim().toLowerCase();

  function defaults(file) {
    return {
      displayName: (file.sampleName || stripExt(file.fileName)).trim(),
      fluorophore: '', construct: '', replicate: '', role: 'sample',
    };
  }

  /** 'GFP' | 'RFP' | 'YFP' | 'CFP' | 'BFP' | 'none' | '' (unrecognised). */
  function normFluor(s) {
    const v = norm(s);
    if (!v) return '';
    // specific variants first: "eyfp" or "mturquoise" must not end up as GFP
    if (/yfp|venus|citrine|ypet|topaz|yellow/.test(v)) return 'YFP';
    if (/cfp|cerulean|turquoise|amcyan|tfp|cyan/.test(v)) return 'CFP';
    if (/bfp|azurite|sirius|blue/.test(v)) return 'BFP';
    if (/gfp|green|fitc|neongreen|clover/.test(v)) return 'GFP';
    if (/rfp|cherry|red|scarlet|tomato|ruby|kate|dsred/.test(v)) return 'RFP';
    if (/^(none|no|-|–|n\/a|na|wt|control|neg|negative|nonfluorescent|non-fluorescent)$/.test(v)) return 'none';
    return '';
  }

  function normRole(s) {
    const v = norm(s);
    if (/excl|skip|ignore|drop/.test(v)) return 'exclude';
    if (/control|ctrl|^neg|non.?fluo|autofl|blank|unstained/.test(v)) return 'control';
    return 'sample';
  }

  function normReplicate(s) {
    const m = String(s === undefined || s === null ? '' : s).match(/\d+/);
    return m ? parseInt(m[0], 10) : '';
  }

  const CONTROL_RE = /(^|[^a-z0-9])(wt|wild[\s-]?type|control|ctrl|neg|negative|blank|unstained|non[\s-]?fluorescent|by474[12]|w303)(?=$|[^a-z0-9])/i;
  function looksLikeControl(name) { return CONTROL_RE.test(String(name || '')); }

  // ---------------------------------------------------------------------------
  // Matching a key ("G1-2") to files

  function exactKeys(row) {
    const s = new Set();
    for (const v of [row.fileName, stripExt(row.fileName), row.sampleName, row.fil, stripExt(row.fil)]) {
      if (v) s.add(norm(v));
    }
    return s;
  }

  function tokens(row) {
    const s = new Set();
    for (const v of [stripExt(row.fileName), row.sampleName, stripExt(row.fil)]) {
      for (const t of String(v || '').split(/[_\s]+/)) if (t) s.add(norm(t));
    }
    return s;
  }

  /** Indices of rows matching a key: exact name first, else a whole "word" of the file/sample name. */
  function matchRows(rows, key) {
    const k = norm(key);
    if (!k) return { indices: [], how: 'none' };
    const exact = [];
    rows.forEach((r, i) => { if (exactKeys(r).has(k)) exact.push(i); });
    if (exact.length) return { indices: exact, how: 'exact' };
    const tok = [];
    rows.forEach((r, i) => { if (tokens(r).has(k)) tok.push(i); });
    return { indices: tok, how: tok.length ? 'token' : 'none' };
  }

  const HEADER_WORDS = /^(short|short name|old|old name|from|original|original name|key|file|file name|filename|sample|sample name|tube|tube name|code|abbreviation|abbr|id)$/;

  /** Parse pasted text with one "short → full" pair per line. */
  function parseKeyText(text) {
    const pairs = [];
    const skipped = [];
    const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/);
    lines.forEach((line, n) => {
      const t = line.trim();
      if (!t || t.startsWith('#')) return;
      let parts;
      if (t.indexOf('\t') >= 0) parts = t.split('\t');
      else if (t.indexOf('→') >= 0) parts = t.split('→');
      else if (/->|=>/.test(t)) parts = t.split(/->|=>/);
      else {
        const rows = FC.csv.parse(t, t.indexOf(';') >= 0 ? ';' : ',');
        parts = rows[0] || [];
      }
      parts = parts.map((p) => p.trim().replace(/^"(.*)"$/, '$1').trim());
      if (parts.length < 2 || !parts[0] || !parts[1]) { skipped.push(t); return; }
      if (pairs.length === 0 && HEADER_WORDS.test(norm(parts[0]))) return; // header line
      pairs.push([parts[0], parts[1]]);
    });
    return { pairs, skipped };
  }

  /** -> { updates: [{ index, fields: { displayName } }], unmatched: [key], ambiguous: [{ key, count }] } */
  function applyKey(rows, pairs) {
    const updates = [];
    const unmatched = [];
    const ambiguous = [];
    for (const [from, to] of pairs) {
      const m = matchRows(rows, from);
      if (!m.indices.length) { unmatched.push(from); continue; }
      if (m.how === 'token' && m.indices.length > 1) { ambiguous.push({ key: from, count: m.indices.length }); continue; }
      for (const index of m.indices) updates.push({ index, fields: { displayName: to } });
    }
    return { updates, unmatched, ambiguous };
  }

  // ---------------------------------------------------------------------------
  // CSV import / export

  const COLUMN_ALIASES = {
    file: /^(file|file ?name|filename|original file ?name|fcs ?file|datei)$/,
    sample: /^(sample|sample ?name|\$fil|fil|tube|tube ?name|short|short ?name|old ?name|code|key)$/,
    displayName: /^(display ?name|display_name|name|full ?name|new ?name|sample display name)$/,
    fluorophore: /^(fluorophore|fluor|fluorescent protein|reporter|fp|colou?r)$/,
    construct: /^(construct|promoter|construct\/promoter|construct ?\/ ?promoter|plasmid|strain)$/,
    replicate: /^(replicate|rep|replicate ?(number|no\.?|#)|biological replicate)$/,
    role: /^(role|type|sample ?type)$/,
  };

  function headerMap(header) {
    const map = {};
    header.forEach((hRaw, i) => {
      const hNorm = norm(hRaw).replace(/_/g, ' ');
      for (const field in COLUMN_ALIASES) {
        if (!(field in map) && (COLUMN_ALIASES[field].test(hNorm) || COLUMN_ALIASES[field].test(norm(hRaw)))) {
          map[field] = i;
          break;
        }
      }
    });
    return map;
  }

  /** Import a CSV: a full annotation table (with header) or a two-column key. */
  function importCSV(text, rows) {
    const table = FC.csv.parse(text);
    if (!table.length) return { kind: 'empty', updates: [], unmatched: [], ambiguous: [] };
    const map = headerMap(table[0]);
    const isAnnotation = ('fluorophore' in map) || ('construct' in map) || ('role' in map) || ('replicate' in map) ||
      (('displayName' in map) && (('file' in map) || ('sample' in map)));
    if (!isAnnotation) {
      const pairs = table.filter((r) => r.length >= 2 && r[0] && r[1]).map((r) => [r[0], r[1]]);
      if (pairs.length && HEADER_WORDS.test(norm(pairs[0][0]))) pairs.shift();
      return Object.assign({ kind: 'key', pairs: pairs.length }, applyKey(rows, pairs));
    }
    const keyCol = 'file' in map ? map.file : map.sample;
    if (keyCol === undefined) {
      return { kind: 'error', error: 'The CSV needs a "file" (or "sample name") column to know which row belongs to which file.', updates: [], unmatched: [], ambiguous: [] };
    }
    const updates = [];
    const unmatched = [];
    const ambiguous = [];
    for (const r of table.slice(1)) {
      const key = r[keyCol];
      if (!key) continue;
      let m = matchRows(rows, key);
      if (!m.indices.length && 'sample' in map && keyCol !== map.sample) m = matchRows(rows, r[map.sample]);
      if (!m.indices.length) { unmatched.push(key); continue; }
      if (m.how === 'token' && m.indices.length > 1) { ambiguous.push({ key, count: m.indices.length }); continue; }
      const fields = {};
      if ('displayName' in map && r[map.displayName]) fields.displayName = r[map.displayName];
      if ('fluorophore' in map) fields.fluorophore = normFluor(r[map.fluorophore]);
      if ('construct' in map) fields.construct = r[map.construct] || '';
      if ('replicate' in map) fields.replicate = normReplicate(r[map.replicate]);
      if ('role' in map) fields.role = normRole(r[map.role]);
      for (const index of m.indices) updates.push({ index, fields });
    }
    return { kind: 'annotation', updates, unmatched, ambiguous };
  }

  function exportCSV(rows) {
    const out = [['file', 'sample_name', 'display_name', 'fluorophore', 'construct', 'replicate', 'role']];
    for (const r of rows) {
      const a = r.ann;
      out.push([r.fileName, r.sampleName || '', a.displayName, a.fluorophore, a.construct, a.replicate, a.role]);
    }
    return FC.csv.stringify(out);
  }

  // ---------------------------------------------------------------------------
  // Filling columns from the display name with a pattern

  const DEFAULT_PATTERN = '{construct}-{fluorophore}_R{replicate}';
  const PLACEHOLDER = /\{(construct|fluorophore|replicate|\*)\}/gi;

  /** -> { re, fields } or { error } */
  function compilePattern(tpl) {
    tpl = String(tpl || '').trim();
    if (!tpl) return { error: 'Enter a pattern.' };
    const fields = [];
    let re = '^';
    let last = 0;
    let m;
    PLACEHOLDER.lastIndex = 0;
    while ((m = PLACEHOLDER.exec(tpl))) {
      re += tpl.slice(last, m.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
      const f = m[1].toLowerCase();
      if (f === 'construct') { re += '(.+?)'; fields.push('construct'); }
      else if (f === 'fluorophore') { re += '([A-Za-z][A-Za-z0-9]*?)'; fields.push('fluorophore'); }
      else if (f === 'replicate') { re += '(\\d+)'; fields.push('replicate'); }
      else re += '.*?';
      last = m.index + m[0].length;
    }
    re += tpl.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '$';
    if (!fields.length) return { error: 'The pattern needs at least one of {construct}, {fluorophore}, {replicate}.' };
    const dup = fields.find((f, i) => fields.indexOf(f) !== i);
    if (dup) return { error: '{' + dup + '} appears twice in the pattern.' };
    return { re: new RegExp(re, 'i'), fields };
  }

  /** Fields read from one name, or null when the name does not fit the pattern. */
  function fieldsFromName(name, compiled) {
    const m = String(name || '').trim().match(compiled.re);
    if (!m) return null;
    const out = {};
    compiled.fields.forEach((f, i) => {
      const v = m[i + 1].trim();
      if (f === 'fluorophore') { const fl = normFluor(v); if (fl) out.fluorophore = fl; }
      else if (f === 'replicate') out.replicate = parseInt(v, 10);
      else out.construct = v;
    });
    return out;
  }

  const isEmpty = (field, v) => v === '' || v === null || v === undefined || (field === 'role' && v === 'sample');

  /** -> { updates, matched, controls, unmatched: [displayName] } (excluded rows are skipped). */
  function fillFromNames(rows, tpl, opts) {
    const overwrite = !!(opts && opts.overwrite);
    const compiled = compilePattern(tpl);
    if (compiled.error) return { error: compiled.error, updates: [], matched: 0, controls: 0, unmatched: [] };
    const updates = [];
    const unmatched = [];
    let matched = 0, controls = 0;
    rows.forEach((r, index) => {
      if (r.ann.role === 'exclude') return;
      let found = fieldsFromName(r.ann.displayName, compiled);
      if (found) matched++;
      else if (looksLikeControl(r.ann.displayName)) { found = { role: 'control', fluorophore: 'none' }; controls++; }
      else { unmatched.push(r.ann.displayName); return; }
      const fields = {};
      for (const k in found) if (overwrite || isEmpty(k, r.ann[k])) fields[k] = found[k];
      if (Object.keys(fields).length) updates.push({ index, fields });
    });
    return { updates, matched, controls, unmatched };
  }

  // ---------------------------------------------------------------------------
  // Checks shown in the Samples step

  /** -> { global: [{kind, text}], perRow: { index: [text] } } */
  function validate(rows, mapping) {
    const perRow = {};
    const global = [];
    const add = (i, t) => { (perRow[i] = perRow[i] || []).push(t); };
    const active = rows.map((r, i) => ({ r, i })).filter((x) => x.r.ann.role !== 'exclude');

    const byName = {};
    for (const { r, i } of active) {
      const n = norm(r.ann.displayName);
      if (!n) add(i, 'no display name');
      else (byName[n] = byName[n] || []).push(i);
    }
    for (const n in byName) if (byName[n].length > 1) byName[n].forEach((i) => add(i, 'display name used ' + byName[n].length + '×'));

    const reps = {};
    let nSamples = 0, nControls = 0;
    for (const { r, i } of active) {
      const a = r.ann;
      if (a.role === 'control') { nControls++; continue; }
      nSamples++;
      if (!a.fluorophore) add(i, 'choose the fluorophore (or none)');
      else if (a.fluorophore === 'none') add(i, 'sample without fluorophore: no fluorescence value');
      else {
        if (mapping && !mapping[a.fluorophore.toLowerCase()]) add(i, 'no ' + a.fluorophore + ' channel chosen in step 2');
        if (!a.construct) add(i, 'no construct: will not appear in the per-construct summary');
        if (a.replicate === '' || a.replicate === null) add(i, 'no replicate number');
        else if (a.construct) {
          const k = a.fluorophore + '|' + norm(a.construct) + '|' + a.replicate;
          (reps[k] = reps[k] || []).push(i);
        }
      }
    }
    for (const k in reps) if (reps[k].length > 1) reps[k].forEach((i) => add(i, 'same construct, fluorophore and replicate as another sample'));

    if (!nSamples) global.push({ kind: 'warn', text: 'No samples: every file is a control or excluded.' });
    if (!nControls) global.push({ kind: 'info', text: 'No non-fluorescent control: autofluorescence subtraction and "% positive" will not be available.' });
    const nExcluded = rows.length - active.length;
    if (nExcluded) global.push({ kind: 'info', text: nExcluded + ' file(s) excluded from the analysis.' });
    return { global, perRow };
  }

  FC.annot = {
    FLUORS, ROLES, DEFAULT_PATTERN,
    defaults, normFluor, normRole, normReplicate, looksLikeControl,
    matchRows, parseKeyText, applyKey, importCSV, exportCSV,
    compilePattern, fieldsFromName, fillFromNames, validate,
  };
})(self.FC);
