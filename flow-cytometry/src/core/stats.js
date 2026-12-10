/* Fluorescence statistics of one population in one channel.
 *
 *   median      50th percentile
 *   gMean       geometric mean of the positive values only (log of 0 or
 *               negative values is undefined); nNonPositive says how many were left out
 *   rCV         robust CV = (P84.13 − P15.87) / 2 / median   (equals the CV for a normal distribution)
 *   p99         99th percentile (threshold for "% positive" when computed on the control)
 *   nAbove      events above a given threshold (for % positive)
 *   mean, sd    arithmetic mean and standard deviation (n − 1) of all events
 *   cv          sd / mean
 *   cv2         noise η² = (sd / mean)², the usual measure of gene expression noise
 *   fano        Fano factor sd² / mean (depends on the units, a.u.)
 *
 * Percentiles use linear interpolation between order statistics (numpy's default).
 */
(function (FC) {
  'use strict';
  const TF = FC.transforms;

  const P_LO = 0.1587, P_HI = 0.8413; // ±1 SD of a normal distribution

  /** values: array-like of numbers (NaN ignored). opts.threshold: count values above it. */
  function summary(values, opts) {
    const sorted = TF.sortedCopy(values);
    let n = sorted.length;
    while (n && sorted[n - 1] !== sorted[n - 1]) n--; // NaN sorts last
    const s = n === sorted.length ? sorted : sorted.subarray(0, n);
    const out = { n, median: null, gMean: null, nNonPositive: 0, rCV: null, p1587: null, p8413: null, p99: null, p001: null, p999: null, nAbove: null, mean: null, sd: null, cv: null, cv2: null, fano: null };
    if (!n) return out;
    const q = (p) => TF.quantileSorted(s, p);
    out.median = q(0.5);
    out.p1587 = q(P_LO);
    out.p8413 = q(P_HI);
    out.p99 = q(0.99);
    out.p001 = q(0.001); // range of the histogram axes
    out.p999 = q(0.999);
    out.rCV = out.median > 0 ? (out.p8413 - out.p1587) / 2 / out.median : null;
    let sumLog = 0, nPos = 0;
    for (let i = 0; i < n; i++) {
      const v = s[i];
      if (v > 0) { sumLog += Math.log(v); nPos++; }
    }
    out.nNonPositive = n - nPos;
    // mean and SD (two passes for accuracy)
    let sum = 0;
    for (let i = 0; i < n; i++) sum += s[i];
    const mean = sum / n;
    let ss = 0;
    for (let i = 0; i < n; i++) { const d = s[i] - mean; ss += d * d; }
    out.mean = mean;
    out.sd = n > 1 ? Math.sqrt(ss / (n - 1)) : null;
    if (out.sd !== null && mean > 0) {
      out.cv = out.sd / mean;
      out.cv2 = out.cv * out.cv;
      out.fano = (out.sd * out.sd) / mean;
    }
    out.gMean = nPos ? Math.exp(sumLog / nPos) : null;
    if (opts && opts.threshold !== undefined && opts.threshold !== null) {
      // first index with value > threshold (binary search)
      let lo = 0, hi = n;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid] > opts.threshold) hi = mid; else lo = mid + 1; }
      out.nAbove = n - lo;
    }
    return out;
  }

  /** Mean, sample SD (n − 1) and n of the finite numbers in a list. */
  function meanSD(list) {
    const v = list.filter((x) => typeof x === 'number' && isFinite(x));
    const n = v.length;
    if (!n) return { n: 0, mean: null, sd: null };
    const mean = v.reduce((a, b) => a + b, 0) / n;
    const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : null;
    return { n, mean, sd };
  }

  FC.stats = { summary, meanSD, P_LO, P_HI };
})(self.FC);
