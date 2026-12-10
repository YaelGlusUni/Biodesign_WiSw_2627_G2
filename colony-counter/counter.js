'use strict';
/*
 * ColonyCounter – dependency-free colony detection for petri-dish photos.
 *
 * Pipeline (inside the plate circle only):
 *   1. greyscale
 *   2. local background estimate (masked box mean, two passes so colonies
 *      don't pull the background toward themselves)
 *   3. robust noise estimate (median / MAD) and polarity detection
 *      (are colonies lighter or darker than the agar?)
 *   4. threshold at k·sigma, optional morphological opening (removes specks,
 *      breaks thin bridges between touching colonies)
 *   5. connected components → size / shape filtering
 *   6. touching-colony clumps are split by area relative to the median colony
 */
const ColonyCounter = (() => {

  /* Mean of `val` over a (2rad+1)² window, using only pixels where msk=1. */
  function boxMeanMasked(val, msk, w, h, rad, out) {
    const W1 = w + 1;
    const S = new Float64Array(W1 * (h + 1));
    const C = new Int32Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) {
      let rs = 0, rc = 0;
      const row = y * w, irow = (y + 1) * W1, prow = y * W1;
      for (let x = 0; x < w; x++) {
        if (msk[row + x]) { rs += val[row + x]; rc++; }
        S[irow + x + 1] = S[prow + x + 1] + rs;
        C[irow + x + 1] = C[prow + x + 1] + rc;
      }
    }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - rad) * W1, y1 = Math.min(h, y + rad + 1) * W1;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - rad), x1 = Math.min(w, x + rad + 1);
        const cnt = C[y1 + x1] - C[y0 + x1] - C[y1 + x0] + C[y0 + x0];
        out[y * w + x] = cnt > 0
          ? (S[y1 + x1] - S[y0 + x1] - S[y1 + x0] + S[y0 + x0]) / cnt
          : NaN;
      }
    }
  }

  /* Robust centre & spread of diff[] where msk=1. */
  function robustStats(diff, msk) {
    const B = 4096, LO = -256, SC = B / 512;
    const hist = new Uint32Array(B);
    let n = 0;
    for (let i = 0; i < diff.length; i++) {
      if (!msk[i]) continue;
      let b = ((diff[i] - LO) * SC) | 0;
      if (b < 0) b = 0; else if (b >= B) b = B - 1;
      hist[b]++; n++;
    }
    if (!n) return { med: 0, sigma: 1 };
    const pick = (h, target, lo, sc) => {
      let acc = 0;
      for (let b = 0; b < h.length; b++) { acc += h[b]; if (acc >= target) return lo + (b + 0.5) / sc; }
      return lo + h.length / sc;
    };
    const med = pick(hist, n / 2, LO, SC);
    const hist2 = new Uint32Array(B);
    const SC2 = B / 256;
    for (let i = 0; i < diff.length; i++) {
      if (!msk[i]) continue;
      let b = (Math.abs(diff[i] - med) * SC2) | 0;
      if (b >= B) b = B - 1;
      hist2[b]++;
    }
    const mad = pick(hist2, n / 2, 0, SC2);
    return { med, sigma: Math.max(0.6, 1.4826 * mad) };
  }

  /* 3×3 cross erosion / dilation on a binary image. */
  function erode(src, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (src[i] && src[i - 1] && src[i + 1] && src[i - w] && src[i + w]) out[i] = 1;
      }
    }
    return out;
  }
  function dilate(src, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!src[i]) continue;
        out[i] = 1;
        if (x > 0) out[i - 1] = 1;
        if (x < w - 1) out[i + 1] = 1;
        if (y > 0) out[i - w] = 1;
        if (y < h - 1) out[i + w] = 1;
      }
    }
    return out;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const a = arr.slice().sort((p, q) => p - q);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /**
   * detect(imageData, plate{cx,cy,r}, opt) → { colonies:[{x,y,r,n,area,src}], stats }
   * opt: polarity 'auto'|'light'|'dark', sensitivity 1–10, minDiam, maxDiam (px),
   *      edgeMargin (% of radius), split (bool), smooth (bool)
   */
  function detect(imageData, plate, opt) {
    const { width: IW, height: IH, data } = imageData;
    const rIn = plate.r * (1 - opt.edgeMargin / 100);
    const x0 = Math.max(0, Math.floor(plate.cx - rIn) - 1);
    const y0 = Math.max(0, Math.floor(plate.cy - rIn) - 1);
    const x1 = Math.min(IW, Math.ceil(plate.cx + rIn) + 2);
    const y1 = Math.min(IH, Math.ceil(plate.cy + rIn) + 2);
    const w = x1 - x0, h = y1 - y0;
    if (w < 16 || h < 16) return { colonies: [], stats: { polarity: 0 } };
    const N = w * h;

    // 1. greyscale + plate mask
    const gray = new Float32Array(N);
    const mask = new Uint8Array(N);
    const r2 = rIn * rIn;
    for (let y = 0; y < h; y++) {
      const gy = y + y0, dy = gy + 0.5 - plate.cy;
      for (let x = 0; x < w; x++) {
        const gx = x + x0, p = (gy * IW + gx) * 4, i = y * w + x;
        gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        const dx = gx + 0.5 - plate.cx;
        if (dx * dx + dy * dy <= r2) mask[i] = 1;
      }
    }

    const k = 2 + (10 - opt.sensitivity) * 0.9;           // threshold in sigmas
    const minContrast = 4 + (10 - opt.sensitivity) * 0.6;  // absolute floor (grey levels)
    const minA = Math.max(3, Math.PI * opt.minDiam * opt.minDiam / 4);
    const maxA = Math.PI * opt.maxDiam * opt.maxDiam / 4;
    const rad = Math.round(Math.max(12, opt.maxDiam * 1.2, plate.r * 0.05));

    // 2. background pass 1
    const bg1 = new Float32Array(N);
    boxMeanMasked(gray, mask, w, h, rad, bg1);
    const diff = new Float32Array(N);
    for (let i = 0; i < N; i++) diff[i] = mask[i] ? gray[i] - bg1[i] : 0;
    let st = robustStats(diff, mask);

    // 3. polarity
    let pol;
    if (opt.polarity === 'light') pol = 1;
    else if (opt.polarity === 'dark') pol = -1;
    else {
      let up = 0, dn = 0;
      const t = 5 * st.sigma + 3;
      for (let i = 0; i < N; i++) {
        if (!mask[i]) continue;
        const d = diff[i] - st.med;
        if (d > t) up++; else if (d < -t) dn++;
      }
      pol = up >= dn ? 1 : -1;
    }

    // pass 1 foreground → exclude from background, re-estimate
    let T = Math.max(minContrast, k * st.sigma);
    let fg = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (mask[i] && pol * (diff[i] - st.med) > T * 0.7) fg[i] = 1;
    let excl = dilate(dilate(dilate(fg, w, h), w, h), w, h);
    const bgMask = new Uint8Array(N);
    for (let i = 0; i < N; i++) bgMask[i] = mask[i] && !excl[i] ? 1 : 0;
    const bg2 = new Float32Array(N);
    boxMeanMasked(gray, bgMask, w, h, rad, bg2);
    for (let i = 0; i < N; i++) {
      if (!mask[i]) { diff[i] = 0; continue; }
      const b = Number.isNaN(bg2[i]) ? bg1[i] : bg2[i];
      diff[i] = gray[i] - b;
    }
    st = robustStats(diff, bgMask);
    T = Math.max(minContrast, k * st.sigma);

    // 4. threshold + opening
    fg = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (mask[i] && pol * (diff[i] - st.med) > T) fg[i] = 1;
    if (opt.smooth) fg = dilate(erode(fg, w, h), w, h);

    // 5. connected components (8-connectivity)
    const lab = new Int32Array(N);
    const stack = new Int32Array(N);
    const comps = [];
    let id = 0;
    for (let s = 0; s < N; s++) {
      if (!fg[s] || lab[s]) continue;
      id++;
      let sp = 0; stack[sp++] = s; lab[s] = id;
      let area = 0, sx = 0, sy = 0, sw = 0, wx = 0, wy = 0;
      let mnx = w, mny = h, mxx = 0, mxy = 0, edge = false;
      while (sp) {
        const j = stack[--sp];
        const x = j % w, y = (j / w) | 0;
        const wt = Math.max(0.1, pol * (diff[j] - st.med));
        area++; sx += x; sy += y; sw += wt; wx += x * wt; wy += y * wt;
        if (x < mnx) mnx = x; if (x > mxx) mxx = x;
        if (y < mny) mny = y; if (y > mxy) mxy = y;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy;
          if (ny < 0 || ny >= h) { edge = true; continue; }
          for (let ox = -1; ox <= 1; ox++) {
            if (!ox && !oy) continue;
            const nx = x + ox;
            if (nx < 0 || nx >= w) { edge = true; continue; }
            const q = ny * w + nx;
            if (!mask[q]) edge = true;
            if (fg[q] && !lab[q]) { lab[q] = id; stack[sp++] = q; }
          }
        }
      }
      const bw = mxx - mnx + 1, bh = mxy - mny + 1;
      comps.push({
        id, mnx, mny, mxx, mxy,
        area, cx: wx / sw, cy: wy / sw,
        fill: area / (bw * bh),
        aspect: Math.max(bw, bh) / Math.min(bw, bh),
        edge,
      });
    }

    // 6. size / shape filter + splitting of touching colonies
    const minPeak = Math.max(1.5, opt.minDiam * 0.35);
    const colonies = [];
    let clumps = 0;
    for (const c of comps) {
      if (c.area < minA) continue;
      if (c.aspect > 4 && c.fill < 0.35) continue;                 // streaks, scratches
      if (c.edge && (c.aspect > 2.5 || c.fill < 0.3)) continue;    // rim glare
      let peaks = null;
      if (opt.split && (c.fill < 0.72 || c.aspect > 1.3 || c.area > maxA)) {
        peaks = splitPeaks(lab, c, w, h, minPeak);
        if (peaks.length < 2) peaks = null;
      }
      if (peaks) {
        if (c.area / peaks.length > maxA) continue;
        clumps++;
        for (const p of peaks) {
          colonies.push({ x: p.x + x0 + 0.5, y: p.y + y0 + 0.5, r: p.d, n: 1, area: c.area / peaks.length, src: 'auto' });
        }
      } else {
        if (c.area > maxA) continue;
        colonies.push({ x: c.cx + x0 + 0.5, y: c.cy + y0 + 0.5, r: Math.sqrt(c.area / Math.PI), n: 1, area: c.area, src: 'auto' });
      }
    }
    const medArea = median(colonies.map(c => c.area));

    return {
      colonies,
      stats: {
        polarity: pol, threshold: T, sigma: st.sigma, clumps,
        medR: medArea ? Math.sqrt(medArea / Math.PI) : 5,
      },
    };
  }

  /*
   * Split one connected blob into individual colonies: chamfer distance
   * transform, then distance-ridge peaks with non-maximum suppression.
   * Returns [{x,y,d}] in crop coordinates (d = distance to blob edge ≈ radius).
   */
  function splitPeaks(lab, c, w, h, minPeak) {
    const bw = c.mxx - c.mnx + 3, bh = c.mxy - c.mny + 3;
    const ox = c.mnx - 1, oy = c.mny - 1;
    const dt = new Float32Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      const gy = y + oy;
      for (let x = 0; x < bw; x++) {
        const gx = x + ox;
        dt[y * bw + x] = (gx >= 0 && gy >= 0 && gx < w && gy < h && lab[gy * w + gx] === c.id) ? 1e9 : 0;
      }
    }
    const D = Math.SQRT2;
    for (let y = 1; y < bh - 1; y++) {
      for (let x = 1; x < bw - 1; x++) {
        const i = y * bw + x;
        if (!dt[i]) continue;
        dt[i] = Math.min(dt[i], dt[i - 1] + 1, dt[i - bw] + 1, dt[i - bw - 1] + D, dt[i - bw + 1] + D);
      }
    }
    let max = 0;
    for (let y = bh - 2; y >= 1; y--) {
      for (let x = bw - 2; x >= 1; x--) {
        const i = y * bw + x;
        if (!dt[i]) continue;
        dt[i] = Math.min(dt[i], dt[i + 1] + 1, dt[i + bw] + 1, dt[i + bw + 1] + D, dt[i + bw - 1] + D);
        if (dt[i] > max) max = dt[i];
      }
    }
    const floor = Math.max(minPeak, max * 0.25);
    const cand = [];
    for (let y = 1; y < bh - 1; y++) {
      for (let x = 1; x < bw - 1; x++) {
        const i = y * bw + x, v = dt[i];
        if (v < floor) continue;
        if (v >= dt[i - 1] && v >= dt[i + 1] && v >= dt[i - bw] && v >= dt[i + bw] &&
            v >= dt[i - bw - 1] && v >= dt[i - bw + 1] && v >= dt[i + bw - 1] && v >= dt[i + bw + 1]) {
          cand.push({ x: x + ox, y: y + oy, d: v });
        }
      }
    }
    cand.sort((a, b) => b.d - a.d);
    const peaks = [];
    for (const p of cand) {
      if (peaks.every(q => Math.hypot(p.x - q.x, p.y - q.y) > 1.15 * Math.max(p.d, q.d))) peaks.push(p);
    }
    return peaks;
  }


  /**
   * findPlate(imageData) → {cx,cy,r,score} or null.
   * Searches circles on a ~320 px blurred thumbnail, scoring each by the mean
   * radial edge strength along its circumference (coarse grid, then refine).
   * Prefers the innermost strong concentric edge (agar edge, not outer rim).
   */
  function findPlate(imageData) {
    const { width: IW, height: IH, data } = imageData;
    const k = Math.min(1, 320 / Math.max(IW, IH));
    const w = Math.max(32, Math.round(IW * k)), h = Math.max(32, Math.round(IH * k));
    const fx = IW / w, fy = IH / h;
    let g = new Float32Array(w * h);
    const step = Math.max(1, Math.floor(Math.min(fx, fy) / 3));
    for (let y = 0; y < h; y++) {
      const sy0 = Math.floor(y * fy), sy1 = Math.max(sy0 + 1, Math.min(IH, Math.floor((y + 1) * fy)));
      for (let x = 0; x < w; x++) {
        const sx0 = Math.floor(x * fx), sx1 = Math.max(sx0 + 1, Math.min(IW, Math.floor((x + 1) * fx)));
        let s = 0, n = 0;
        for (let yy = sy0; yy < sy1; yy += step) {
          for (let xx = sx0; xx < sx1; xx += step) {
            const p = (yy * IW + xx) * 4;
            s += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]; n++;
          }
        }
        g[y * w + x] = s / n;
      }
    }
    // light blur (3×3 box, twice)
    for (let pass = 0; pass < 2; pass++) {
      const o = new Float32Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let s = 0, n = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy; if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx; if (xx < 0 || xx >= w) continue;
              s += g[yy * w + xx]; n++;
            }
          }
          o[y * w + x] = s / n;
        }
      }
      g = o;
    }
    // Sobel
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    let magSum = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        gx[i] = (g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - 1] + g[i + w - 1]);
        gy[i] = (g[i + w - 1] + 2 * g[i + w] + g[i + w + 1]) - (g[i - w - 1] + 2 * g[i - w] + g[i - w + 1]);
        magSum += Math.hypot(gx[i], gy[i]);
      }
    }
    const meanMag = magSum / ((w - 2) * (h - 2)) || 1;

    const trig = (n) => Array.from({ length: n }, (_, i) => [Math.cos(i / n * 2 * Math.PI), Math.sin(i / n * 2 * Math.PI)]);
    const T96 = trig(96), T256 = trig(256);
    const score = (cx, cy, r, T) => {
      let s = 0;
      for (const [c, sn] of T) {
        const x = Math.round(cx + r * c), y = Math.round(cy + r * sn);
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;   // off-image counts as 0
        const i = y * w + x;
        s += Math.abs(gx[i] * c + gy[i] * sn);
      }
      return s / T.length;
    };

    const minD = Math.min(w, h);
    const rMin = Math.round(minD * 0.22), rMax = Math.round(Math.max(w, h) * 0.55);
    let best = { s: 0 };
    for (let cy = Math.round(h * 0.2); cy <= h * 0.8; cy += 4) {
      for (let cx = Math.round(w * 0.2); cx <= w * 0.8; cx += 4) {
        for (let r = rMin; r <= rMax; r += 3) {
          const s = score(cx, cy, r, T96);
          if (s > best.s) best = { cx, cy, r, s };
        }
      }
    }
    if (!best.cx) return null;
    // refine
    const refine = (b, span, rs) => {
      let out = { ...b, s: score(b.cx, b.cy, b.r, T256) };
      for (let cy = b.cy - span; cy <= b.cy + span; cy++) {
        for (let cx = b.cx - span; cx <= b.cx + span; cx++) {
          for (let r = b.r - rs; r <= b.r + rs; r++) {
            const s = score(cx, cy, r, T256);
            if (s > out.s) out = { cx, cy, r, s };
          }
        }
      }
      return out;
    };
    best = refine(best, 4, 3);
    best = refine(best, 1, 1);
    const conf = best.s / meanMag;
    findPlate.debug = { ...best, conf, meanMag, w, h };
    if (conf < 2.5) return null;

    // innermost strong concentric edge (local maximum in radius)
    const prof = [];
    const r0 = Math.round(best.r * 0.86);
    for (let r = r0 - 1; r <= best.r + 1; r++) prof[r] = score(best.cx, best.cy, r, T256);
    let rr = best.r;
    for (let r = r0; r < best.r; r++) {
      if (prof[r] >= best.s * 0.55 && prof[r] >= prof[r - 1] && prof[r] >= prof[r + 1]) { rr = r; break; }
    }
    const f = (fx + fy) / 2;
    return { cx: (best.cx + 0.5) * fx, cy: (best.cy + 0.5) * fy, r: (rr - 1) * f, score: conf };
  }

  return { detect, findPlate };
})();
