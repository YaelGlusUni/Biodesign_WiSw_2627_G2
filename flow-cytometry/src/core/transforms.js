/* Axis transforms (raw channel value -> display coordinate).
 *
 *  { type: 'linear' }
 *  { type: 'log',  floor: 1 }      log10; values <= floor are drawn at the floor
 *  { type: 'biex', w: 100 }        "log with a linear zone around zero":
 *        t = asinh(x / 2w) / ln10 + log10(w)
 *     For x >> w this equals log10(x), so the axis reads like a log axis, but
 *     zero and negative values (common in fluorescence after baseline
 *     restoration) are shown instead of dropped. w sets the width of the
 *     linear zone. Comparable to the logicle / "biexponential" display.
 *
 * FC.transforms.make(spec) -> { spec, f(x), inv(t) }
 * The spec is plain JSON, so it can be stored with gates.
 */
(function (FC) {
  'use strict';
  const LN10 = Math.LN10;

  function make(spec) {
    spec = spec || { type: 'linear' };
    switch (spec.type) {
      case 'linear':
        return { spec, f: (x) => x, inv: (t) => t };
      case 'log': {
        const floor = spec.floor > 0 ? spec.floor : 1;
        const lf = Math.log10(floor);
        return { spec, f: (x) => (x > floor ? Math.log10(x) : lf), inv: (t) => Math.pow(10, t) };
      }
      case 'biex': {
        const w = spec.w > 0 ? spec.w : 100;
        const k = 2 * w;
        const c = Math.log10(w);
        return { spec, f: (x) => Math.asinh(x / k) / LN10 + c, inv: (t) => k * Math.sinh((t - c) * LN10) };
      }
      default:
        throw new Error('Unknown transform "' + spec.type + '".');
    }
  }

  /** Quantile (linear interpolation, like numpy's default) of a sorted array. */
  function quantileSorted(sorted, q) {
    const n = sorted.length;
    if (!n) return NaN;
    const pos = (n - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.min(n - 1, lo + 1);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function sortedCopy(values) {
    const s = Float64Array.from(values);
    s.sort();
    return s;
  }

  /** Linear-zone width for a biex axis: wide enough to show the negative spread. */
  function autoBiexWidth(sorted) {
    const low = quantileSorted(sorted, 0.005);
    if (!(low < 0)) return 10;
    return Math.min(2000, Math.max(10, -low));
  }

  /**
   * Default display range (raw units) for one axis, from data (sorted) and the
   * channel's $PnR. Returns { tf: spec, range: [lo, hi] }.
   */
  function autoAxis(sorted, type, maxRange) {
    const top = maxRange > 0 ? maxRange : Infinity;
    const q0 = quantileSorted(sorted, 0.0005);
    const q1 = Math.min(top, quantileSorted(sorted, 0.9995));
    if (type === 'linear') {
      const lo = Math.min(0, q0);
      const hi = Math.min(top, q1 * 1.08);
      return { tf: { type: 'linear' }, range: [lo, hi > lo ? hi : lo + 1] };
    }
    const spec = type === 'log' ? { type: 'log', floor: 1 } : { type: 'biex', w: autoBiexWidth(sorted) };
    const T = make(spec);
    const t1 = T.f(Math.max(q1, 10));
    // at least two decades, so debris and dim events are not squashed onto the edge
    const t0 = Math.min(T.f(Math.max(q0, type === 'log' ? 1 : -Infinity)), t1 - 2);
    const span = Math.max(0.5, t1 - t0);
    const hiT = Math.min(T.f(top === Infinity ? q1 * 2 : top), t1 + 0.06 * span);
    return { tf: spec, range: [T.inv(t0 - 0.06 * span), T.inv(Math.max(hiT, t1))] };
  }

  FC.transforms = { make, quantileSorted, sortedCopy, autoBiexWidth, autoAxis };
})(self.FC);
