/* Export tables (CSV) built from the results of the Results step.
 *
 *   FC.exporter.FORMATS                         -> { intl, de }: delimiter + decimal mark
 *   FC.exporter.num(v, fmt)                     -> number as text ('' for missing values)
 *   FC.exporter.sampleTable(d, refs)            -> rows (arrays) with a header row
 *   FC.exporter.constructTable(d, refs)         -> rows with a header row
 *   FC.exporter.toCSV(rows, fmt)                -> CSV text (with BOM, so Excel reads UTF-8)
 *   FC.exporter.eventsCSV(names, columns, n, fmt)
 *   FC.exporter.summaryTable(d)                 -> Excel "Results" sheet: gates, median, median − background, noise
 *   FC.exporter.constructSummary(d)             -> Excel "Per strain-construct" sheet
 *   FC.exporter.gateCountTable(d)               -> counts and % in every gate per sample
 *
 * d is the result object of the Results step; refs = { GFP: {name, base}|null, RFP: … }
 * is the optional normalization ("values relative to"). Numbers stay numbers in
 * the rows; formatting (decimal comma for German Excel) happens in toCSV. */
(function (FC) {
  'use strict';

  const FORMATS = {
    intl: { label: 'Excel (English) / R / Python: comma-separated, decimal point', delimiter: ',', decimal: '.' },
    de: { label: 'Excel (German): semicolon-separated, decimal comma', delimiter: ';', decimal: ',' },
  };

  function num(v, fmt) {
    if (v === null || v === undefined || typeof v !== 'number' || !isFinite(v)) return '';
    let t = Number.isInteger(v) ? String(v) : String(+v.toPrecision(7));
    if (t.indexOf('e') >= 0) t = v.toExponential(6).replace(/\.?0+e/, 'e');
    return fmt && fmt.decimal === ',' ? t.replace('.', ',') : t;
  }

  const safeName = (t) => String(t).trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'gate';
  const pct = (v) => (v === null || v === undefined || !isFinite(v) ? null : 100 * v);

  const gatesOf = (d) => d.allGates || d.chain.map((p) => ({ id: p.id, name: p.name || p.id, parent: p.parent }));

  function sortedSamples(d) {
    return d.samples.slice().sort((a, b) => (a.role === 'control') !== (b.role === 'control') ? (a.role === 'control' ? -1 : 1)
      : String(a.group).localeCompare(String(b.group), undefined, { numeric: true }) || (Number(a.replicate) || 0) - (Number(b.replicate) || 0));
  }

  function valueOf(d, fl, v) {
    return d.options.subtract && d.ctrl ? v.corrected : v.median;
  }

  /** One row per sample and measured channel (controls get a row for each fluorophore). */
  function sampleTable(d, refs) {
    refs = refs || {};
    const sub = !!(d.options.subtract && d.ctrl);
    const pos = !!(d.options.positive && d.ctrl);
    const anyRef = d.usedFluors.filter((fl) => refs[fl] && refs[fl].base);
    const head = ['sample', 'file', 'strain_construct', 'replicate', 'role', 'fluorophore', 'channel', 'population', 'events_all']
      .concat(gatesOf(d).map((p) => 'events_' + safeName(p.name || p.id)))
      .concat(['percent_of_all_in_population', 'n_measured', 'median', 'gmean', 'n_nonpositive_excluded_from_gmean',
        'robust_cv_percent', 'p15_87', 'p84_13', 'mean', 'sd', 'cv', 'noise_cv2', 'fano_factor'])
      .concat(sub || pos ? ['control_median_autofluorescence'] : [], sub ? ['median_minus_autofluorescence', 'noise_cv2_minus_autofluorescence'] : [])
      .concat(anyRef.length ? ['relative_to_reference', 'reference'] : [])
      .concat(pos ? ['control_p99_threshold', 'percent_positive'] : [])
      .concat(['note']);
    const rows = [head];
    for (const s of sortedSamples(d)) {
      const fls = d.usedFluors.filter((fl) => s.values[fl] && (s.fluor === fl || s.role === 'control'));
      const base = (fl) => [s.name, s.fileName, s.role === 'control' ? '' : s.construct, s.replicate === '' ? '' : Number(s.replicate) || s.replicate,
        s.role, s.role === 'control' ? 'none' : s.fluor || '', fl ? d.channels[fl] : '', d.popName, s.total]
        .concat(gatesOf(d).map((p) => (s.gateCounts[p.id] === undefined ? null : s.gateCounts[p.id])))
        .concat([s.popN !== null && s.total ? (100 * s.popN) / s.total : null]);
      const notes = [];
      if (s.popN !== null && s.popN < 5000) notes.push('fewer than 5000 events');
      if (s.problems && s.problems.length) notes.push(s.problems.join(' / '));
      if (!fls.length) {
        const r = base(null);
        while (r.length < head.length - 1) r.push(null);
        r.push(notes.concat(['no fluorescence values (no fluorophore or channel)']).join('; '));
        rows.push(r);
        continue;
      }
      for (const fl of fls) {
        const v = s.values[fl];
        const c = d.ctrl && d.ctrl[fl];
        const ref = refs[fl] && refs[fl].base ? refs[fl] : null;
        const r = base(fl).concat([v.n, v.median, v.gMean, v.nNonPositive, pct(v.rCV), v.p1587, v.p8413, v.mean, v.sd, v.cv, v.cv2, v.fano])
          .concat(sub || pos ? [c ? c.median : null] : [], sub ? [v.corrected, v.cv2Corrected] : [])
          .concat(anyRef.length ? (ref && s.role !== 'control' ? [valueOf(d, fl, v) / ref.base, ref.name] : [null, '']) : [])
          .concat(pos ? [c ? c.p99 : null, v.pctPositive] : [])
          .concat([notes.join('; ')]);
        rows.push(r);
      }
    }
    return rows;
  }

  /** One row per fluorophore and strain / construct: mean and SD of the replicate medians. */
  function constructTable(d, refs) {
    refs = refs || {};
    const sub = !!(d.options.subtract && d.ctrl);
    const pos = !!(d.options.positive && d.ctrl);
    const anyRef = d.usedFluors.some((fl) => refs[fl] && refs[fl].base);
    const head = ['fluorophore', 'channel', 'population', 'strain_construct', 'n_replicates', 'replicates', 'median_mean', 'median_sd']
      .concat(sub ? ['median_minus_autofluorescence_mean', 'median_minus_autofluorescence_sd'] : [])
      .concat(anyRef ? ['relative_mean', 'relative_sd', 'reference'] : [])
      .concat(['robust_cv_percent_mean', 'noise_cv2_mean', 'noise_cv2_sd'])
      .concat(sub ? ['noise_cv2_minus_autofluorescence_mean', 'noise_cv2_minus_autofluorescence_sd'] : [])
      .concat(pos ? ['percent_positive_mean', 'percent_positive_sd'] : []);
    const rows = [head];
    for (const fl of d.usedFluors) {
      const list = (d.constructs[fl] || []).slice().sort((a, b) => a.construct.localeCompare(b.construct, undefined, { numeric: true }));
      const ref = refs[fl] && refs[fl].base ? refs[fl] : null;
      for (const c of list) {
        const rel = ref ? FC.stats.meanSD(c.samples.map((s) => valueOf(d, fl, s.values[fl]) / ref.base)) : null;
        rows.push([fl, d.channels[fl], d.popName, c.construct, c.median.n, c.samples.map((s) => s.name).join(' | '), c.median.mean, c.median.sd]
          .concat(sub ? [c.corrected.mean, c.corrected.sd] : [])
          .concat(anyRef ? (rel ? [rel.mean, rel.sd, ref.name] : [null, null, '']) : [])
          .concat([pct(c.rCV.mean), c.cv2 ? c.cv2.mean : null, c.cv2 ? c.cv2.sd : null])
          .concat(sub ? [c.cv2Corrected ? c.cv2Corrected.mean : null, c.cv2Corrected ? c.cv2Corrected.sd : null] : [])
          .concat(pos ? [c.pctPositive.mean, c.pctPositive.sd] : []));
      }
    }
    return rows;
  }

  function toCSV(rows, fmt) {
    fmt = fmt || FORMATS.intl;
    const text = rows.map((r) => r.map((v) => (typeof v === 'number' ? num(v, fmt) : v === null || v === undefined ? '' : String(v))));
    return '﻿' + FC.csv.stringify(text, fmt.delimiter);
  }

  /** Event data: one row per event, one column per channel. */
  function eventsCSV(names, columns, n, fmt) {
    fmt = fmt || FORMATS.intl;
    const parts = ['﻿' + FC.csv.stringify([names], fmt.delimiter)];
    const CHUNK = 5000;
    for (let i0 = 0; i0 < n; i0 += CHUNK) {
      const lines = [];
      for (let i = i0; i < Math.min(n, i0 + CHUNK); i++) {
        const cells = new Array(columns.length);
        for (let c = 0; c < columns.length; c++) cells[c] = num(columns[c][i], fmt);
        lines.push(cells.join(fmt.delimiter));
      }
      parts.push(lines.join('\r\n') + '\r\n');
    }
    return parts.join('');
  }

  /**
   * Excel "Results" sheet, kept short on purpose: one row per sample with the
   * events and % of parent in every gate and, for every fluorescence channel,
   * the median, the median minus the background (median of the non-fluorescent
   * control) and the noise CV². Every sample is measured in every channel;
   * "Reporter" names the sample's own fluorophore.
   */
  function summaryTable(d) {
    const gates = gatesOf(d);
    const fls = d.measured || d.usedFluors;
    const bg = (fl) => !!(d.ctrl && d.ctrl[fl]);
    const head = ['Sample', 'Strain / construct', 'Replicate', 'Role', 'Reporter', 'All events'];
    for (const g of gates) head.push(g.name + ' (events)', g.name + ' (% of parent)');
    for (const fl of fls) {
      head.push(fl + ' median (a.u.)');
      if (bg(fl)) head.push(fl + ' median − background');
      head.push(fl + ' noise (CV²)');
    }
    const rows = [head];
    for (const s of sortedSamples(d)) {
      const r = [s.name, s.role === 'control' ? '' : s.construct, s.replicate === '' ? '' : Number(s.replicate) || s.replicate,
        s.role, s.role === 'control' ? 'none (control)' : s.fluor || '', s.total];
      for (const g of gates) {
        const n = s.gateCounts[g.id];
        const par = g.parent === 'root' ? s.total : s.gateCounts[g.parent];
        r.push(n === undefined ? null : n, n !== undefined && n !== null && par ? (100 * n) / par : null);
      }
      for (const fl of fls) {
        const v = s.values[fl] || {};
        r.push(v.median);
        if (bg(fl)) r.push(v.corrected);
        r.push(v.cv2);
      }
      rows.push(r);
    }
    return rows;
  }

  /** Excel "Per strain-construct" sheet: mean and SD of the replicates, own fluorophore only. */
  function constructSummary(d) {
    const anyBg = d.usedFluors.some((fl) => d.ctrl && d.ctrl[fl]);
    const head = ['Fluorophore', 'Strain / construct', 'Replicates (n)', 'Median: mean', 'Median: SD']
      .concat(anyBg ? ['Median − background: mean', 'Median − background: SD'] : [])
      .concat(['Noise (CV²): mean', 'Noise (CV²): SD', 'Samples']);
    const rows = [head];
    for (const fl of d.usedFluors) {
      const list = (d.constructs[fl] || []).slice().sort((a, b) => a.construct.localeCompare(b.construct, undefined, { numeric: true }));
      const hasBg = !!(d.ctrl && d.ctrl[fl]);
      for (const c of list) {
        rows.push([fl, c.construct, c.median.n, c.median.mean, c.median.sd]
          .concat(anyBg ? (hasBg ? [c.corrected.mean, c.corrected.sd] : [null, null]) : [])
          .concat([c.cv2 ? c.cv2.mean : null, c.cv2 ? c.cv2.sd : null, c.samples.map((x) => x.name).join(', ')]));
      }
    }
    return rows;
  }

  /** Long table: one row per sample and gate (count, % of parent, % of all). */
  function gateCountTable(d) {
    const rows = [['Sample', 'Gate', 'Parent', 'Events', '% of parent', '% of all events']];
    for (const s of sortedSamples(d)) {
      rows.push([s.name, 'All events', '', s.total, null, 100]);
      for (const g of gatesOf(d)) {
        const n = s.gateCounts[g.id];
        const par = g.parent === 'root' ? s.total : s.gateCounts[g.parent];
        rows.push([s.name, g.name, g.parentName || (g.parent === 'root' ? 'All events' : g.parent), n === undefined ? null : n,
          n !== undefined && n !== null && par ? (100 * n) / par : null, n !== undefined && n !== null && s.total ? (100 * n) / s.total : null]);
      }
    }
    return rows;
  }

  FC.exporter = { FORMATS, num, safeName, sampleTable, constructTable, summaryTable, constructSummary, gateCountTable, toCSV, eventsCSV };
})(self.FC);
