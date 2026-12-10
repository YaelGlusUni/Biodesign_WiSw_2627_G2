/* Tick marks and labels for linear, log and biex axes.
 * ticks(T, range) -> [{ v (raw), t (transformed), label, major }]  */
(function (FC) {
  'use strict';

  const SUP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };
  const sup = (n) => String(n).split('').map((c) => SUP[c] || c).join('');

  /** 262144 -> "262K", 1500 -> "1.5K", 0.25 -> "0.25" */
  function fmtShort(v) {
    const a = Math.abs(v);
    const trim = (x) => String(Math.round(x * 10) / 10);
    if (a >= 1e6) return trim(v / 1e6) + 'M';
    if (a >= 1e3) return trim(v / 1e3) + 'K';
    if (a >= 1 || a === 0) return trim(v);
    return String(Number(v.toPrecision(2)));
  }

  function niceStep(span, maxCount) {
    const raw = span / Math.max(1, maxCount);
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
    return 10 * p;
  }

  function linearTicks(lo, hi, maxCount) {
    const step = niceStep(hi - lo, maxCount || 6);
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
      const vv = Math.abs(v) < step * 1e-9 ? 0 : v;
      out.push({ v: vv, t: vv, label: fmtShort(vv), major: true });
    }
    return out;
  }

  function decadeTicks(T, lo, hi) {
    const out = [];
    const add = (v, major) => {
      if (v < lo || v > hi) return;
      let label = '';
      if (major) {
        if (v === 0) label = '0';
        else {
          const e = Math.round(Math.log10(Math.abs(v)));
          label = (v < 0 ? '−' : '') + '10' + sup(e);
        }
      }
      out.push({ v, t: T.f(v), label, major });
    };
    const maxE = Math.ceil(Math.log10(Math.max(Math.abs(hi), Math.abs(lo), 10)));
    const minPosE = T.spec.type === 'log' ? Math.floor(Math.log10(Math.max(lo, 1e-12))) : 0;
    for (let e = minPosE; e <= maxE; e++) {
      const d = Math.pow(10, e);
      add(d, true);
      for (let m = 2; m <= 9; m++) add(m * d, false);
    }
    if (T.spec.type === 'biex') {
      add(0, true);
      for (let e = 0; e <= maxE; e++) {
        const d = Math.pow(10, e);
        add(-d, true);
        for (let m = 2; m <= 9; m++) add(-m * d, false);
      }
    }
    // Few decades visible: also label 2× and 5× ticks (e.g. "20K", "50K").
    const labelled = out.filter((t) => t.major && t.v !== 0).length;
    if (labelled < 3) {
      for (const t of out) {
        const m = Math.abs(t.v) / Math.pow(10, Math.floor(Math.log10(Math.abs(t.v) || 1)));
        if (!t.major && (Math.abs(m - 2) < 1e-9 || Math.abs(m - 5) < 1e-9)) t.label = fmtShort(t.v);
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }

  function ticks(T, range) {
    const [lo, hi] = range;
    if (T.spec.type === 'linear') return linearTicks(lo, hi);
    return decadeTicks(T, lo, hi);
  }

  /** Readable value for read-outs ("12,345", "-41.2", "0.53"). */
  function fmtValue(v) {
    if (!Number.isFinite(v)) return '–';
    const a = Math.abs(v);
    if (a >= 100) return Math.round(v).toLocaleString('en-US');
    if (a >= 1) return v.toFixed(1);
    return v.toPrecision(2);
  }

  FC.axes = { ticks, linearTicks, fmtShort, fmtValue, sup };
})(self.FC);
