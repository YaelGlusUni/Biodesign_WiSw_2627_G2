/* Analysis engine. Holds all event data and does the heavy computation.
 *
 * Runs inside the Web Worker (see worker-main.js). If a worker cannot be
 * started, engine-client.js calls the same FC.engine.handle() on the page.
 *
 * handle(msg) -> Promise<{ result, transfer? }>
 *   { type: 'parse', sampleId, buffer }      -> { ok, meta } | { ok:false, error }
 *   { type: 'demo', idPrefix, options }      -> { files: [{ sampleId, fileName, size, ok, meta, annotation }], key }
 *   { type: 'remove', sampleId }             -> true
 *   { type: 'clear' }                        -> true
 *   { type: 'columns', sampleId, channels: [index...], max?, seed? }
 *        -> { n, total, columns: [Float32Array...] }  (random subsample if max < total)
 *   { type: 'events', sampleIds, names, max?, seed? }  -> pooled events by channel name (see eventsRequest)
 *   { type: 'ping' }                         -> 'pong'
 */
(function (FC) {
  'use strict';

  const samples = new Map(); // sampleId -> parsed FCS (with data columns)

  /** Everything about a parsed file except the event data. */
  function metaOf(r) {
    return {
      version: r.version, datatype: r.datatype, littleEndian: r.littleEndian,
      nEvents: r.nEvents, channels: r.channels, text: r.text,
      warnings: r.warnings, fil: r.fil, sampleName: r.sampleName,
    };
  }

  function parseInto(sampleId, buffer) {
    const res = FC.fcs.safeParse(buffer);
    if (!res.ok) return { ok: false, error: res.error };
    samples.set(sampleId, res.result);
    return { ok: true, meta: metaOf(res.result) };
  }

  /** Indices 0..k-1 of a seeded random subset of size k from n (sorted). */
  function subsetIndices(n, k, seed) {
    const idx = new Uint32Array(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    let s = seed >>> 0 || 1;
    for (let i = 0; i < k; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const j = i + (s % (n - i));
      const t = idx[i]; idx[i] = idx[j]; idx[j] = t;
    }
    return idx.subarray(0, k).sort();
  }

  function getSample(id) {
    const s = samples.get(id);
    if (!s) throw new Error('Sample ' + id + ' is not loaded.');
    return s;
  }

  /**
   * { type: 'events', sampleIds: [...], names: [channel names], max?, seed? }
   * Events of one or several samples (pooled), selected by channel NAME.
   * With max, each sample contributes an equal share (random subsample), so a
   * pooled plot is not dominated by the largest file. Samples lacking one of
   * the channels are skipped and listed.
   * -> { n, total, columns: [Float32Array per name], included: [{ sampleId, n, total }], skipped: [{ sampleId, missing }] }
   */
  function columnGetter(s) {
    const byName = new Map(s.channels.map((c, i) => [c.name, i]));
    return {
      get: (name) => s.data[byName.get(name)],
      has: (name) => byName.has(name),
    };
  }

  /** Indices of events in a population (null = all events). Throws if unavailable. */
  function populationIndices(s, gating) {
    if (!gating || !gating.population || gating.population === 'root') return null;
    const cols = columnGetter(s);
    const res = FC.gating.allMasks(cols.get, cols.has, s.nEvents, gating.plots);
    const mask = res.masks.get(gating.population);
    if (mask === false || mask === undefined) {
      const miss = res.missing[gating.population];
      throw new Error(miss && miss.length ? 'This sample has no channel ' + miss.join(', ') + ' (needed by a gate above this plot).' : 'Population not available.');
    }
    let k = 0;
    for (let i = 0; i < mask.length; i++) k += mask[i];
    const idx = new Uint32Array(k);
    for (let i = 0, j = 0; i < mask.length; i++) if (mask[i]) idx[j++] = i;
    return idx;
  }

  function eventsRequest(msg) {
    const names = msg.names;
    const parts = [];
    const skipped = [];
    for (const id of msg.sampleIds) {
      const s = getSample(id);
      const idx = names.map((n) => s.channels.findIndex((c) => c.name === n));
      const missing = names.filter((n, i) => idx[i] < 0);
      if (missing.length) { skipped.push({ sampleId: id, missing }); continue; }
      let pop = null;
      if (msg.gating) {
        try { pop = populationIndices(s, msg.gating); } catch (e) { skipped.push({ sampleId: id, missing: [], error: e.message }); continue; }
      }
      parts.push({ id, s, idx, pop });
    }
    const quota = msg.max ? Math.max(1, Math.floor(msg.max / Math.max(1, parts.length))) : Infinity;
    let n = 0, total = 0;
    const picks = parts.map((p, k) => {
      const tot = p.pop ? p.pop.length : p.s.nEvents;
      const take = Math.min(tot, quota);
      let sel = take < tot ? subsetIndices(tot, take, (msg.seed || 1) + 7919 * k) : null;
      if (p.pop) sel = sel ? sel.map((i) => p.pop[i]) : p.pop;
      n += take;
      total += tot;
      return Object.assign(p, { take, tot, sel });
    });
    const columns = names.map(() => new Float32Array(n));
    let off = 0;
    for (const p of picks) {
      names.forEach((name, c) => {
        const src = p.s.data[p.idx[c]];
        const dst = columns[c];
        if (p.sel) for (let i = 0; i < p.take; i++) dst[off + i] = src[p.sel[i]];
        else dst.set(src, off);
      });
      off += p.take;
    }
    return {
      result: {
        n, total, columns,
        included: picks.map((p) => ({ sampleId: p.id, n: p.take, total: p.tot })),
        skipped,
      },
      transfer: columns.map((c) => c.buffer),
    };
  }

  async function handle(msg) {
    switch (msg.type) {
      case 'ping':
        return { result: 'pong' };

      case 'parse':
        return { result: parseInto(msg.sampleId, msg.buffer) };

      case 'demo': {
        const demo = FC.demo.generate(msg.options || {});
        const files = demo.files.map((f, i) => {
          const sampleId = msg.idPrefix + (i + 1);
          const r = parseInto(sampleId, f.bytes);
          return Object.assign({ sampleId, fileName: f.fileName, size: f.bytes.length, annotation: f.annotation }, r);
        });
        return { result: { files, key: demo.key } };
      }

      case 'remove':
        samples.delete(msg.sampleId);
        return { result: true };

      case 'clear':
        samples.clear();
        return { result: true };

      case 'columns': {
        const s = getSample(msg.sampleId);
        const total = s.nEvents;
        const k = msg.max && msg.max < total ? msg.max : total;
        const idx = k < total ? subsetIndices(total, k, msg.seed || 1) : null;
        const columns = msg.channels.map((c) => {
          const src = s.data[c];
          if (!src) throw new Error('Channel index ' + c + ' does not exist in sample ' + msg.sampleId + '.');
          if (!idx) return src.slice();
          const out = new Float32Array(k);
          for (let i = 0; i < k; i++) out[i] = src[idx[i]];
          return out;
        });
        return { result: { n: k, total, columns }, transfer: columns.map((c) => c.buffer) };
      }

      case 'events':
        return eventsRequest(msg);

      case 'gateCounts': {
        // { sampleIds, plots } -> [{ sampleId, total, counts: { popId: n | null }, missing: { popId: [names] } }]
        const out = msg.sampleIds.map((id) => {
          const s = getSample(id);
          const cols = columnGetter(s);
          const res = FC.gating.allMasks(cols.get, cols.has, s.nEvents, msg.plots);
          const counts = {};
          for (const [pid, mask] of res.masks) counts[pid] = FC.gating.countMask(mask, s.nEvents);
          return { sampleId: id, total: s.nEvents, counts, missing: res.missing };
        });
        return { result: out };
      }

      case 'stats': {
        // { plots, population, groups: [{ key, sampleIds, channels: [names], thresholds: { name: value } }] }
        // Each group's samples are pooled (e.g. several control samples).
        // -> { key: { n, channels: { name: summary }, problems: [text] } }
        const out = {};
        for (const grp of msg.groups) {
          const problems = [];
          const parts = [];
          for (const id of grp.sampleIds) {
            const s = getSample(id);
            const cols = columnGetter(s);
            let pop;
            try { pop = populationIndices(s, { plots: msg.plots, population: msg.population }); } catch (e) { problems.push(e.message); continue; }
            parts.push({ s, cols, pop });
          }
          const n = parts.reduce((a, p) => a + (p.pop ? p.pop.length : p.s.nEvents), 0);
          const channels = {};
          for (const name of grp.channels) {
            const usable = parts.filter((p) => p.cols.has(name));
            if (usable.length < parts.length) problems.push('Channel ' + name + ' is missing.');
            if (!usable.length) { channels[name] = null; continue; }
            const len = usable.reduce((a, p) => a + (p.pop ? p.pop.length : p.s.nEvents), 0);
            const vals = new Float32Array(len);
            let off = 0;
            for (const p of usable) {
              const src = p.cols.get(name);
              if (p.pop) { for (let i = 0; i < p.pop.length; i++) vals[off + i] = src[p.pop[i]]; off += p.pop.length; }
              else { vals.set(src, off); off += src.length; }
            }
            const thr = grp.thresholds ? grp.thresholds[name] : undefined;
            channels[name] = FC.stats.summary(vals, { threshold: thr });
          }
          out[grp.key] = { n, channels, problems: Array.from(new Set(problems)) };
        }
        return { result: out };
      }

      case 'hist1d': {
        // { plots, population, tf, range: [lo, hi], bins, items: [{ key, sampleId, channel }] }
        // -> { key: { counts: number[], n, offScale } | { error } }  (bins on the transformed axis; off-scale events in the edge bins)
        const T = FC.transforms.make(msg.tf);
        const t0 = T.f(msg.range[0]), t1 = T.f(msg.range[1]);
        const nb = msg.bins || 128;
        const sc = nb / (t1 - t0);
        const pops = new Map();
        const out = {};
        for (const it of msg.items) {
          const s = getSample(it.sampleId);
          const cols = columnGetter(s);
          if (!cols.has(it.channel)) { out[it.key] = { error: 'no channel ' + it.channel }; continue; }
          let pop = pops.get(it.sampleId);
          if (pop === undefined) {
            try { pop = populationIndices(s, { plots: msg.plots, population: msg.population }); } catch (e) { pop = e; }
            pops.set(it.sampleId, pop);
          }
          if (pop instanceof Error) { out[it.key] = { error: pop.message }; continue; }
          const src = cols.get(it.channel);
          const counts = new Array(nb).fill(0);
          const n = pop ? pop.length : s.nEvents;
          let off = 0;
          for (let k = 0; k < n; k++) {
            const v = src[pop ? pop[k] : k];
            let b = Math.floor((T.f(v) - t0) * sc);
            if (b !== b) continue;
            if (b < 0 || b >= nb) { off++; b = b < 0 ? 0 : nb - 1; }
            counts[b]++;
          }
          out[it.key] = { counts, n, offScale: off };
        }
        return { result: out };
      }

      case 'autoGate': {
        // { sampleId, plots, plot, fraction } -> { shape, fraction } | { error }
        const s = getSample(msg.sampleId);
        const p = msg.plot;
        const names = FC.gating.channelsOf(p);
        const cols = columnGetter(s);
        const miss = names.filter((c) => !cols.has(c));
        if (miss.length) return { result: { error: 'This sample has no channel ' + miss.join(', ') + '.' } };
        const pop = populationIndices(s, { plots: msg.plots, population: p.parent });
        const pick = (name) => {
          const src = cols.get(name);
          if (!pop) return src;
          const out = new Float32Array(pop.length);
          for (let i = 0; i < pop.length; i++) out[i] = src[pop[i]];
          return out;
        };
        if (p.type === 'hist') {
          const r = FC.gating.autoRange(pick(p.x.ch), p.x, msg.fraction);
          return { result: r.error ? r : { shape: { type: 'range', min: r.min, max: r.max }, fraction: r.fraction } };
        }
        const r = FC.gating.autoPolygon(pick(p.x.ch), pick(p.y.ch), p.x, p.y, msg.fraction);
        return { result: r.error ? r : { shape: { type: 'polygon', vertices: r.vertices }, fraction: r.fraction } };
      }

      default:
        throw new Error('Unknown engine request "' + msg.type + '".');
    }
  }

  FC.engine = { handle, _subsetIndices: subsetIndices };
})(self.FC);
