/* Gates and populations.
 *
 * A gating set is a list of plots. Each plot shows one population (its
 * parent: 'root' = all events, or the id of another plot whose gate defines a
 * population) and may hold one gate:
 *
 *   { id: 'p1', parent: 'root', type: '2d' | 'hist', name: 'Cells',
 *     x: { ch: 'FSC-A', tf: {type:'biex', w:10}, range: [lo, hi] },
 *     y: { ch: 'SSC-A', tf: {...}, range: [...] }          // 2d only
 *     gate: null | { shape: { type: 'polygon', vertices: [[x, y], ...] }   // raw units
 *                          | { type: 'range', min, max } } }
 *
 * Membership is evaluated on the plot's transformed axes (so gate edges are
 * the straight lines seen on screen), with events outside the axis range
 * placed on the edge, exactly as drawn. Everything here is plain JSON plus
 * functions, used in the Web Worker and on the page.
 */
(function (FC) {
  'use strict';
  const TF = FC.transforms;

  function byId(plots) {
    const m = new Map();
    for (const p of plots) m.set(p.id, p);
    return m;
  }

  function channelsOf(plot) {
    return plot.type === 'hist' ? [plot.x.ch] : [plot.x.ch, plot.y.ch];
  }

  /** Plots from the root down to (and including) the plot defining popId. */
  function chain(plots, popId) {
    const m = byId(plots);
    const out = [];
    const seen = new Set();
    let id = popId;
    while (id && id !== 'root') {
      if (seen.has(id)) throw new Error('The gate hierarchy contains a loop.');
      seen.add(id);
      const p = m.get(id);
      if (!p || !p.gate) throw new Error('Population "' + id + '" has no gate.');
      out.unshift(p);
      id = p.parent;
    }
    return out;
  }

  /** Ids of all plots below a population (children, grandchildren, …). */
  function descendants(plots, popId) {
    const out = [];
    const walk = (id) => {
      for (const p of plots) if (p.parent === id && out.indexOf(p.id) < 0) { out.push(p.id); walk(p.id); }
    };
    walk(popId);
    return out;
  }

  /** Ray casting; poly = flat [x0, y0, x1, y1, ...]. */
  function pointInPolygon(x, y, poly) {
    let inside = false;
    const n = poly.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = poly[2 * i], yi = poly[2 * i + 1], xj = poly[2 * j], yj = poly[2 * j + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function axisT(axis) {
    const T = TF.make(axis.tf);
    const a = T.f(axis.range[0]), b = T.f(axis.range[1]);
    return { T, lo: Math.min(a, b), hi: Math.max(a, b) };
  }

  const clampT = (t, lo, hi) => (t < lo ? lo : t > hi ? hi : t);

  /**
   * Events inside one gate (and inside parentMask, if given).
   * getCol(name) -> Float32Array. Returns a Uint8Array (1 = inside).
   */
  function applyGate(getCol, n, plot, parentMask) {
    const out = new Uint8Array(n);
    const shape = plot.gate && plot.gate.shape;
    if (!shape) return out;
    const X = axisT(plot.x);
    const xs = getCol(plot.x.ch);
    const fx = X.T.f;
    if (shape.type === 'range') {
      let a = fx(shape.min), b = fx(shape.max);
      if (a > b) { const t = a; a = b; b = t; }
      for (let i = 0; i < n; i++) {
        if (parentMask && !parentMask[i]) continue;
        const t = clampT(fx(xs[i]), X.lo, X.hi);
        if (t >= a && t <= b) out[i] = 1;
      }
      return out;
    }
    const Y = axisT(plot.y);
    const ys = getCol(plot.y.ch);
    const fy = Y.T.f;
    const v = shape.vertices;
    const poly = new Float64Array(v.length * 2);
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    v.forEach(([x, y], k) => {
      const tx = fx(x), ty = fy(y);
      poly[2 * k] = tx;
      poly[2 * k + 1] = ty;
      if (tx < bx0) bx0 = tx; if (tx > bx1) bx1 = tx;
      if (ty < by0) by0 = ty; if (ty > by1) by1 = ty;
    });
    if (v.length < 3) return out;
    for (let i = 0; i < n; i++) {
      if (parentMask && !parentMask[i]) continue;
      const tx = clampT(fx(xs[i]), X.lo, X.hi);
      const ty = clampT(fy(ys[i]), Y.lo, Y.hi);
      if (tx < bx0 || tx > bx1 || ty < by0 || ty > by1) continue;
      if (pointInPolygon(tx, ty, poly)) out[i] = 1;
    }
    return out;
  }

  /**
   * Masks of every gated population for one sample.
   * -> { masks: Map(popId -> Uint8Array | false), missing: { popId: [channel names] } }
   * false = population not available (a needed channel is missing in this sample).
   */
  function allMasks(getCol, hasCol, n, plots) {
    const m = byId(plots);
    const masks = new Map();
    const missing = {};
    const visiting = new Set();
    function mask(id) {
      if (id === 'root') return null;
      if (masks.has(id)) return masks.get(id);
      const p = m.get(id);
      if (!p || !p.gate || visiting.has(id)) { masks.set(id, false); return false; }
      visiting.add(id);
      const parent = mask(p.parent);
      let result;
      if (parent === false) {
        missing[id] = missing[p.parent] || [];
        result = false;
      } else {
        const need = channelsOf(p).filter((c) => !hasCol(c));
        if (need.length) { missing[id] = need; result = false; }
        else result = applyGate(getCol, n, p, parent);
      }
      visiting.delete(id);
      masks.set(id, result);
      return result;
    }
    for (const p of plots) if (p.gate) mask(p.id);
    return { masks, missing };
  }

  function countMask(mask, n) {
    if (mask === null) return n;
    if (mask === false) return null;
    let c = 0;
    for (let i = 0; i < mask.length; i++) c += mask[i];
    return c;
  }

  // ---------------------------------------------------------------------------
  // Automatic density gates (like FlowCal's density2d): histogram on the
  // transformed axes, Gaussian smoothing, keep the densest bins until a
  // fraction of the events is covered, then draw the outline as a polygon.

  /** Marching squares on a 0/1 grid (nx × ny, values at bin centres). Returns closed loops in bin coordinates. */
  function contours(mask, nx, ny) {
    const val = (i, j) => (i < 0 || j < 0 || i >= nx || j >= ny ? 0 : mask[j * nx + i]);
    // edge midpoints: e0 bottom, e1 right, e2 top, e3 left (of the square with lower-left corner (i, j))
    const E = [(i, j) => [i + 0.5, j], (i, j) => [i + 1, j + 0.5], (i, j) => [i + 0.5, j + 1], (i, j) => [i, j + 0.5]];
    const SEG = {
      1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 5: [[3, 0], [1, 2]], 6: [[0, 2]], 7: [[3, 2]],
      8: [[2, 3]], 9: [[0, 2]], 10: [[0, 1], [2, 3]], 11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[0, 3]],
    };
    const adj = new Map();
    const key = (p) => p[0] * 2 + ',' + p[1] * 2;
    const link = (a, b) => {
      const ka = key(a), kb = key(b);
      if (!adj.has(ka)) adj.set(ka, { p: a, n: [] });
      if (!adj.has(kb)) adj.set(kb, { p: b, n: [] });
      adj.get(ka).n.push(kb);
      adj.get(kb).n.push(ka);
    };
    for (let j = -1; j < ny; j++) {
      for (let i = -1; i < nx; i++) {
        const c = val(i, j) | (val(i + 1, j) << 1) | (val(i + 1, j + 1) << 2) | (val(i, j + 1) << 3);
        const segs = SEG[c];
        if (!segs) continue;
        for (const [a, b] of segs) link(E[a](i, j), E[b](i, j));
      }
    }
    const loops = [];
    const used = new Set();
    for (const [k0] of adj) {
      if (used.has(k0)) continue;
      const loop = [];
      let prev = null, cur = k0;
      while (cur && !used.has(cur)) {
        used.add(cur);
        const node = adj.get(cur);
        loop.push(node.p);
        const next = node.n.find((x) => x !== prev && !used.has(x));
        prev = cur;
        cur = next;
      }
      if (loop.length >= 3) loops.push(loop);
    }
    return loops;
  }

  function polygonArea(pts) {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
    return Math.abs(a / 2);
  }

  /** Douglas–Peucker simplification of a closed loop. */
  function simplifyLoop(pts, tol) {
    if (pts.length <= 4) return pts;
    // split at the point farthest from pts[0]
    let far = 0, best = -1;
    for (let i = 1; i < pts.length; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
      if (d > best) { best = d; far = i; }
    }
    const dp = (a) => {
      if (a.length <= 2) return a;
      const [x1, y1] = a[0], [x2, y2] = a[a.length - 1];
      const L = Math.hypot(x2 - x1, y2 - y1) || 1e-12;
      let idx = 0, dmax = 0;
      for (let i = 1; i < a.length - 1; i++) {
        const d = Math.abs((y2 - y1) * a[i][0] - (x2 - x1) * a[i][1] + x2 * y1 - y2 * x1) / L;
        if (d > dmax) { dmax = d; idx = i; }
      }
      if (dmax <= tol) return [a[0], a[a.length - 1]];
      const left = dp(a.slice(0, idx + 1));
      return left.slice(0, -1).concat(dp(a.slice(idx)));
    };
    const first = dp(pts.slice(0, far + 1));
    const second = dp(pts.slice(far).concat([pts[0]]));
    return first.slice(0, -1).concat(second.slice(0, -1));
  }

  /**
   * Polygon around the densest region holding `fraction` of the events.
   * -> { vertices: [[x, y] raw], fraction (actually inside the polygon) } or { error }
   */
  function autoPolygon(xs, ys, xAxis, yAxis, fraction, opts) {
    const n = xs.length;
    if (n < 20) return { error: 'Too few events for an automatic gate.' };
    const nb = (opts && opts.bins) || 128;
    const sigma = (opts && opts.sigma) || 1.5;
    const X = axisT(xAxis), Y = axisT(yAxis);
    const h = FC.hist2d.hist2d(xs, ys, X.T, Y.T, [X.T.inv(X.lo), X.T.inv(X.hi)], [Y.T.inv(Y.lo), Y.T.inv(Y.hi)], nb, nb, { clamp: true });
    const sm = FC.hist2d.gaussianBlur(h.counts, nb, nb, sigma);
    const order = Array.from(sm.keys()).sort((a, b) => sm[b] - sm[a]);
    const target = fraction * n;
    const mask = new Uint8Array(nb * nb);
    let acc = 0;
    for (const k of order) {
      if (acc >= target) break;
      mask[k] = 1;
      acc += h.counts[k];
    }
    const loops = contours(mask, nb, nb);
    if (!loops.length) return { error: 'No dense region found.' };
    let loop = loops.reduce((a, b) => (polygonArea(b) > polygonArea(a) ? b : a));
    loop = simplifyLoop(loop, (opts && opts.tolerance) || 0.6);
    // Contour coordinates g are in bin-centre units (g = i is the centre of bin i).
    // Outline points on the grid border are pushed just outside the axis
    // range, so events drawn on the edge (off-scale) are inside the gate.
    const toT = (g, lo, hi) => {
      if (g <= -0.5) return lo - 0.01 * (hi - lo);
      if (g >= nb - 0.5) return hi + 0.01 * (hi - lo);
      return lo + ((g + 0.5) / nb) * (hi - lo);
    };
    const vertices = loop.map(([bx, by]) => [X.T.inv(toT(bx, X.lo, X.hi)), Y.T.inv(toT(by, Y.lo, Y.hi))]);
    const plot = { type: '2d', x: xAxis, y: yAxis, gate: { shape: { type: 'polygon', vertices } } };
    const inside = applyGate((c) => (c === 'x' ? xs : ys), n, Object.assign({}, plot, { x: Object.assign({}, xAxis, { ch: 'x' }), y: Object.assign({}, yAxis, { ch: 'y' }) }), null);
    return { vertices, fraction: countMask(inside, n) / n };
  }

  /**
   * Interval around the histogram peak holding `fraction` of the events
   * (grown from the densest bin towards the denser neighbour).
   * -> { min, max (raw), fraction } or { error }
   */
  function autoRange(xs, xAxis, fraction, opts) {
    const n = xs.length;
    if (n < 20) return { error: 'Too few events for an automatic gate.' };
    const nb = (opts && opts.bins) || 256;
    const X = axisT(xAxis);
    const counts = new Float64Array(nb);
    const s = nb / (X.hi - X.lo);
    for (let i = 0; i < n; i++) {
      const t = clampT(X.T.f(xs[i]), X.lo, X.hi);
      if (t !== t) continue;
      counts[Math.min(nb - 1, Math.floor((t - X.lo) * s))]++;
    }
    const sm = FC.hist2d.gaussianBlur(counts, nb, 1, (opts && opts.sigma) || 2);
    let peak = 0;
    for (let i = 1; i < nb; i++) if (sm[i] > sm[peak]) peak = i;
    let a = peak, b = peak, acc = counts[peak];
    const target = fraction * n;
    while (acc < target && (a > 0 || b < nb - 1)) {
      const left = a > 0 ? sm[a - 1] : -1;
      const right = b < nb - 1 ? sm[b + 1] : -1;
      if (left >= right) { a--; acc += counts[a]; } else { b++; acc += counts[b]; }
    }
    const binT = (i) => X.lo + i / s;
    // edge bins include off-scale events: extend the gate beyond the axis range there
    const tMin = a === 0 ? X.lo - 0.01 * (X.hi - X.lo) : binT(a);
    const tMax = b === nb - 1 ? X.hi + 0.01 * (X.hi - X.lo) : binT(b + 1);
    return { min: X.T.inv(tMin), max: X.T.inv(tMax), fraction: acc / n };
  }

  // ---------------------------------------------------------------------------
  // Gate file (JSON). Coordinates are raw instrument values of the named
  // channels; each axis carries its scale (transform), because gate edges are
  // straight lines on the transformed axes.

  const FILE_FORMAT = 'yeast-flow-cytometry-gates';
  const FILE_VERSION = 1;
  const SCALE_TYPES = ['biex', 'log', 'linear'];

  function cleanAxis(a) {
    return a ? { ch: a.ch, scale: a.scale, tf: a.tf ? Object.assign({}, a.tf) : null, range: a.range ? a.range.slice() : null } : null;
  }

  /** set = { plots, resultPop, resultPopAuto }; info = { app, sample } -> plain object for JSON.stringify */
  function toFile(set, info) {
    info = info || {};
    const plots = set.plots.map((p) => {
      const out = { id: p.id, parent: p.parent, name: p.name || '', type: p.type, x: cleanAxis(p.x) };
      if (p.type !== 'hist') out.y = cleanAxis(p.y);
      out.gate = p.gate ? JSON.parse(JSON.stringify(p.gate)) : null;
      return out;
    });
    const channels = [];
    for (const p of plots) for (const c of channelsOf(p)) if (c && channels.indexOf(c) < 0) channels.push(c);
    return {
      format: FILE_FORMAT,
      version: FILE_VERSION,
      created: new Date().toISOString(),
      app: info.app || null,
      about: 'Gates of the yeast flow cytometry app. Gate coordinates are raw values of the named channels; ' +
        'gate edges are straight lines on the axis scale given with each plot (biex: asinh(x/2w)/ln10 + log10(w)).',
      channels,
      resultPopulation: set.resultPopAuto ? 'auto' : set.resultPop,
      plots,
    };
  }

  const isNum = (v) => typeof v === 'number' && isFinite(v);

  /**
   * Check a parsed gate file. channelCounts = { name: number of loaded files that have it }, nFiles.
   * -> { ok, errors: [..], warnings: [..], set: { plots, resultPop, resultPopAuto, nextId } }
   */
  function fromFile(obj, channelCounts, nFiles) {
    const errors = [], warnings = [];
    const fail = (t) => ({ ok: false, errors: errors.concat([t]), warnings });
    if (!obj || typeof obj !== 'object') return fail('The file is not a gate file (no JSON object).');
    if (obj.format !== FILE_FORMAT) return fail('The file is not a gate file of this app (format "' + obj.format + '").');
    if (!(obj.version >= 1)) return fail('Unknown gate file version.');
    if (obj.version > FILE_VERSION) warnings.push('The file was written by a newer version of the app; some settings may be ignored.');
    if (!Array.isArray(obj.plots) || !obj.plots.length) return fail('The file contains no plots.');

    const ids = new Set();
    const plots = [];
    for (let k = 0; k < obj.plots.length; k++) {
      const q = obj.plots[k] || {};
      const where = 'Plot ' + (k + 1) + (q.name ? ' ("' + q.name + '")' : '');
      if (typeof q.id !== 'string' || !q.id || q.id === 'root' || ids.has(q.id)) { errors.push(where + ': missing or duplicate id.'); continue; }
      ids.add(q.id);
      if (q.type !== '2d' && q.type !== 'hist') { errors.push(where + ': unknown plot type "' + q.type + '".'); continue; }
      const axis = (a, label) => {
        if (!a || typeof a.ch !== 'string' || !a.ch) { errors.push(where + ': no ' + label + ' channel.'); return null; }
        const scale = SCALE_TYPES.indexOf(a.scale) >= 0 ? a.scale : (a.tf && SCALE_TYPES.indexOf(a.tf.type) >= 0 ? a.tf.type : 'biex');
        let tf = a.tf && a.tf.type === scale ? a.tf : null;
        if (tf && tf.type === 'biex' && !(isNum(tf.w) && tf.w > 0)) tf = null;
        if (tf && tf.type === 'log' && tf.floor !== undefined && !(isNum(tf.floor) && tf.floor > 0)) tf = null;
        const range = Array.isArray(a.range) && a.range.length === 2 && isNum(a.range[0]) && isNum(a.range[1]) && a.range[0] !== a.range[1] ? a.range.slice() : null;
        return { ch: a.ch, scale, tf: tf && range ? Object.assign({}, tf) : null, range: tf && range ? range : null };
      };
      const x = axis(q.x, 'x');
      const y = q.type === '2d' ? axis(q.y, 'y') : null;
      if (!x || (q.type === '2d' && !y)) continue;
      let gate = null;
      const s = q.gate && q.gate.shape;
      if (s) {
        if (s.type === 'polygon' && q.type === '2d' && Array.isArray(s.vertices) && s.vertices.length >= 3 &&
            s.vertices.every((v) => Array.isArray(v) && isNum(v[0]) && isNum(v[1]))) {
          gate = { shape: { type: 'polygon', vertices: s.vertices.map((v) => [v[0], v[1]]) } };
        } else if (s.type === 'range' && q.type === 'hist' && isNum(s.min) && isNum(s.max)) {
          gate = { shape: { type: 'range', min: Math.min(s.min, s.max), max: Math.max(s.min, s.max) } };
        } else {
          errors.push(where + ': the gate is damaged or does not fit the plot type.');
          continue;
        }
        if (q.gate.auto && isNum(q.gate.auto.fraction)) gate.auto = { fraction: q.gate.auto.fraction, sample: q.gate.auto.sample || null };
        if (!x.range || (y && !y.range)) warnings.push(where + ': axis scale settings are missing; the gate may need checking.');
      }
      plots.push({ id: q.id, parent: typeof q.parent === 'string' ? q.parent : 'root', name: String(q.name || ''), type: q.type, x, y, gate });
    }
    if (errors.length) return { ok: false, errors, warnings };

    // hierarchy: parents must exist and have a gate; no loops
    const m = byId(plots);
    for (const p of plots) {
      if (p.parent === 'root') continue;
      const par = m.get(p.parent);
      if (!par || !par.gate) { errors.push('Plot "' + (p.name || p.id) + '" shows a population that is not in the file.'); continue; }
      const seen = new Set([p.id]);
      let id = p.parent;
      while (id !== 'root' && m.has(id)) {
        if (seen.has(id)) { errors.push('The gate hierarchy in the file contains a loop.'); break; }
        seen.add(id);
        id = m.get(id).parent;
      }
    }
    if (errors.length) return { ok: false, errors: Array.from(new Set(errors)), warnings };

    // channels in the loaded files
    if (channelCounts) {
      const need = [];
      for (const p of plots) for (const c of channelsOf(p)) if (need.indexOf(c) < 0) need.push(c);
      const absent = need.filter((c) => !channelCounts[c]);
      if (absent.length) {
        return { ok: false, errors: ['None of the loaded files has the channel' + (absent.length > 1 ? 's ' : ' ') + absent.join(', ') + '. These gates were made for data from another instrument or with other channel names.'], warnings };
      }
      for (const c of need) {
        if (nFiles && channelCounts[c] < nFiles) warnings.push('Channel ' + c + ' is missing in ' + (nFiles - channelCounts[c]) + ' of ' + nFiles + ' files; gates using it cannot be applied to those files.');
      }
    }

    let resultPop = null, resultPopAuto = true;
    if (obj.resultPopulation && obj.resultPopulation !== 'auto') {
      if (obj.resultPopulation === 'root' || (m.get(obj.resultPopulation) && m.get(obj.resultPopulation).gate)) {
        resultPop = obj.resultPopulation;
        resultPopAuto = false;
      } else warnings.push('The population chosen for results is not in the file; the automatic choice is used.');
    }
    const nums = plots.map((p) => parseInt(String(p.id).replace(/\D/g, ''), 10)).filter((n) => n >= 0);
    const nextId = Math.max(plots.length, nums.length ? Math.max.apply(null, nums) : 0) + 1;
    // ids from other files may look like anything; make sure new ids never collide
    let next = nextId;
    while (m.has('p' + next)) next++;
    return { ok: true, errors, warnings, set: { plots, resultPop, resultPopAuto, nextId: next } };
  }

  FC.gating = {
    chain, descendants, channelsOf, pointInPolygon, applyGate, allMasks, countMask,
    contours, simplifyLoop, polygonArea, autoPolygon, autoRange,
    toFile, fromFile, FILE_FORMAT,
  };
})(self.FC);
