'use strict';
/*
 * ColonyCounter – dependency-free colony detection for petri-dish photos.
 *
 * Pipeline (inside the plate circle, minus any user-excluded areas):
 *   1. greyscale, light 3×3 smoothing of the contrast image
 *   2. local background (masked box mean). The second pass leaves out both
 *      colonies AND opposite-contrast objects such as marker ink, so writing on
 *      the plate doesn't make the agar around it look like colonies
 *   3. robust noise estimate (median / MAD); polarity chosen by which contrast
 *      direction produces more round, colony-like blobs
 *   4. threshold at k·sigma (no erosion, so tiny colonies survive)
 *   5. connected components; blobs are split into colonies at distance-map and
 *      brightness peaks that are separated by a real dip (touching colonies)
 *   6. stroke-like blobs whose area isn't explained by round colonies (text,
 *      scratches) and blobs hugging ink are rejected
 */
const ColonyCounter = (() => {

  /*
   * Local mean of `val` over pixels where msk=1, in a (2r+1)² window. Tries
   * each radius in `radii` (small → large) and uses the first one that has
   * enough usable pixels, so the estimate stays local wherever possible.
   */
  function localMean(val, msk, w, h, radii, out, fallback) {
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
    const need = radii.map(r => Math.max(12, 0.1 * (2 * r + 1) * (2 * r + 1)));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v = NaN;
        for (let k = 0; k < radii.length; k++) {
          const r = radii[k];
          const ya = Math.max(0, y - r) * W1, yb = Math.min(h, y + r + 1) * W1;
          const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
          const cnt = C[yb + xb] - C[ya + xb] - C[yb + xa] + C[ya + xa];
          if (cnt >= need[k] || (k === radii.length - 1 && cnt > 0)) {
            v = (S[yb + xb] - S[ya + xb] - S[yb + xa] + S[ya + xa]) / cnt;
            break;
          }
        }
        const i = y * w + x;
        out[i] = Number.isNaN(v) && fallback ? fallback[i] : v;
      }
    }
  }

  /* Robust centre & spread of v[] where msk=1. */
  function robustStats(v, msk) {
    const B = 4096, LO = -256, SC = B / 512;
    const hist = new Uint32Array(B);
    let n = 0;
    for (let i = 0; i < v.length; i++) {
      if (!msk[i]) continue;
      let b = ((v[i] - LO) * SC) | 0;
      if (b < 0) b = 0; else if (b >= B) b = B - 1;
      hist[b]++; n++;
    }
    if (!n) return { med: 0, sigma: 1 };
    const pick = (hh, target, lo, sc) => {
      let acc = 0;
      for (let b = 0; b < hh.length; b++) { acc += hh[b]; if (acc >= target) return lo + (b + 0.5) / sc; }
      return lo + hh.length / sc;
    };
    const med = pick(hist, n / 2, LO, SC);
    const hist2 = new Uint32Array(B);
    const SC2 = B / 256;
    for (let i = 0; i < v.length; i++) {
      if (!msk[i]) continue;
      let b = (Math.abs(v[i] - med) * SC2) | 0;
      if (b >= B) b = B - 1;
      hist2[b]++;
    }
    const mad = pick(hist2, n / 2, 0, SC2);
    return { med, sigma: Math.max(0.5, 1.4826 * mad) };
  }

  /* 3×3 cross dilation of a binary image. */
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

  /* [1 2 1]² / 16 smoothing; pixels outside the mask don't contribute. */
  function smooth3(src, msk, w, h) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!msk[i]) continue;
        const l = x > 0 && msk[i - 1] ? src[i - 1] : src[i];
        const r = x < w - 1 && msk[i + 1] ? src[i + 1] : src[i];
        tmp[i] = (l + 2 * src[i] + r) / 4;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!msk[i]) continue;
        const u = y > 0 && msk[i - w] ? tmp[i - w] : tmp[i];
        const d = y < h - 1 && msk[i + w] ? tmp[i + w] : tmp[i];
        out[i] = (u + 2 * tmp[i] + d) / 4;
      }
    }
    return out;
  }

  /* Chamfer distance to the nearest background pixel. */
  function distanceMap(fg, w, h) {
    const dt = new Float32Array(w * h);
    const D = Math.SQRT2;
    for (let i = 0; i < dt.length; i++) dt[i] = fg[i] ? 1e9 : 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!dt[i]) continue;
        const L = x > 0 ? dt[i - 1] : 0;
        const U = y > 0 ? dt[i - w] : 0;
        const UL = x > 0 && y > 0 ? dt[i - w - 1] : 0;
        const UR = x < w - 1 && y > 0 ? dt[i - w + 1] : 0;
        dt[i] = Math.min(dt[i], L + 1, U + 1, UL + D, UR + D);
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      for (let x = w - 1; x >= 0; x--) {
        const i = y * w + x;
        if (!dt[i]) continue;
        const R = x < w - 1 ? dt[i + 1] : 0;
        const B = y < h - 1 ? dt[i + w] : 0;
        const BR = x < w - 1 && y < h - 1 ? dt[i + w + 1] : 0;
        const BL = x > 0 && y < h - 1 ? dt[i + w - 1] : 0;
        dt[i] = Math.min(dt[i], R + 1, B + 1, BR + D, BL + D);
      }
    }
    return dt;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const a = arr.slice().sort((p, q) => p - q);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function pointInPoly(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /* How many round, colony-sized blobs does this binary image contain? */
  function countBlobs(bin, w, h, minA, maxA, lab, stack) {
    lab.fill(0);
    let id = 0, count = 0;
    for (let s = 0; s < bin.length; s++) {
      if (!bin[s] || lab[s]) continue;
      id++;
      let sp = 0; stack[sp++] = s; lab[s] = id;
      let area = 0, mnx = w, mny = h, mxx = 0, mxy = 0;
      while (sp) {
        const j = stack[--sp], x = j % w, y = (j / w) | 0;
        area++;
        if (x < mnx) mnx = x; if (x > mxx) mxx = x;
        if (y < mny) mny = y; if (y > mxy) mxy = y;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy; if (ny < 0 || ny >= h) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = x + ox; if (nx < 0 || nx >= w) continue;
            const q = ny * w + nx;
            if (bin[q] && !lab[q]) { lab[q] = id; stack[sp++] = q; }
          }
        }
      }
      const bw = mxx - mnx + 1, bh = mxy - mny + 1;
      if (area >= minA && area <= maxA && area / (bw * bh) > 0.5 && Math.max(bw, bh) / Math.min(bw, bh) < 2) count++;
    }
    return count;
  }

  /**
   * detect(imageData, plate{cx,cy,r}, opt) → { colonies:[{x,y,r,n,area,src}], stats }
   * opt: polarity 'auto'|'light'|'dark', sensitivity 1–10, minDiam, maxDiam (px),
   *      edgeMargin (% of radius), split (bool), exclude ([[{x,y}…]…] polygons to ignore)
   */
  function detect(imageData, plate, opt) {
    const { width: IW, height: IH, data } = imageData;
    const rIn = plate.r * (1 - opt.edgeMargin / 100);
    const x0 = Math.max(0, Math.floor(plate.cx - rIn) - 1);
    const y0 = Math.max(0, Math.floor(plate.cy - rIn) - 1);
    const x1 = Math.min(IW, Math.ceil(plate.cx + rIn) + 2);
    const y1 = Math.min(IH, Math.ceil(plate.cy + rIn) + 2);
    const w = x1 - x0, h = y1 - y0;
    const empty = { colonies: [], stats: { polarity: 0, clumps: 0, medR: 5 } };
    if (w < 16 || h < 16) return empty;
    const N = w * h;

    // 1. greyscale + plate mask (minus excluded areas)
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
    for (const pts of opt.exclude || []) {
      if (!pts || pts.length < 3) continue;
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const p of pts) { bx0 = Math.min(bx0, p.x); by0 = Math.min(by0, p.y); bx1 = Math.max(bx1, p.x); by1 = Math.max(by1, p.y); }
      const ya = Math.max(0, Math.floor(by0) - y0), yb = Math.min(h - 1, Math.ceil(by1) - y0);
      const xa = Math.max(0, Math.floor(bx0) - x0), xb = Math.min(w - 1, Math.ceil(bx1) - x0);
      for (let y = ya; y <= yb; y++) {
        for (let x = xa; x <= xb; x++) {
          const i = y * w + x;
          if (mask[i] && pointInPoly(x + x0 + 0.5, y + y0 + 0.5, pts)) mask[i] = 0;
        }
      }
    }
    let inMask = 0;
    for (let i = 0; i < N; i++) inMask += mask[i];
    if (inMask < 200) return empty;

    const k = 2 + (10 - opt.sensitivity) * 0.8;            // threshold in sigmas
    const minContrast = 2.5 + (10 - opt.sensitivity) * 0.5; // absolute floor (grey levels)
    const minA = Math.max(3, 0.8 * Math.PI * opt.minDiam * opt.minDiam / 4);
    const maxA = Math.PI * opt.maxDiam * opt.maxDiam / 4;
    const rad = Math.round(Math.max(12, opt.maxDiam * 1.2, plate.r * 0.05));

    // 2. background, pass 1: wide window over the whole plate
    const bg1 = new Float32Array(N);
    localMean(gray, mask, w, h, [rad], bg1, null);
    const diff = new Float32Array(N);
    for (let i = 0; i < N; i++) diff[i] = mask[i] ? gray[i] - (Number.isNaN(bg1[i]) ? 0 : bg1[i]) : 0;
    let ds = smooth3(diff, mask, w, h);
    let st = robustStats(ds, mask);
    let T = Math.max(minContrast, k * st.sigma);

    // 3. polarity: whichever direction gives more round, colony-like blobs
    let pol;
    if (opt.polarity === 'light') pol = 1;
    else if (opt.polarity === 'dark') pol = -1;
    else {
      const lab = new Int32Array(N), stack = new Int32Array(N), bin = new Uint8Array(N);
      const count = (p) => {
        for (let i = 0; i < N; i++) bin[i] = mask[i] && p * (ds[i] - st.med) > T ? 1 : 0;
        return countBlobs(bin, w, h, minA, maxA, lab, stack);
      };
      pol = count(1) >= count(-1) ? 1 : -1;
    }

    // passes 2–3: local background from agar only – colonies AND strong
    // opposite-contrast objects (marker ink, labels, rim shadow) are left out,
    // and the window only widens where too little agar is nearby.
    const rLoc = Math.max(8, Math.round(plate.r * 0.035));
    const radii = [rLoc, rLoc * 3, rLoc * 9];
    const bgMask = new Uint8Array(N);
    const bg = new Float32Array(N);
    for (let pass = 0; pass < 2; pass++) {
      // pass 2 removes only ink and obvious colonies (pass-1 contrast is biased
      // near writing); pass 3 then also removes faint colony candidates
      const lightCut = pass === 0 ? 3 * T : 0.6 * T;
      const near = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        if (!mask[i]) continue;
        const v = pol * (ds[i] - st.med);
        if (v > lightCut || v < -T) near[i] = 1;
      }
      const ex = dilate(dilate(dilate(near, w, h), w, h), w, h);
      for (let i = 0; i < N; i++) bgMask[i] = mask[i] && !ex[i] ? 1 : 0;
      localMean(gray, bgMask, w, h, radii, bg, bg1);
      for (let i = 0; i < N; i++) diff[i] = mask[i] ? gray[i] - bg[i] : 0;
      ds = smooth3(diff, mask, w, h);
      st = robustStats(ds, bgMask);
      T = Math.max(minContrast, k * st.sigma);
    }

    // 4. threshold → colony mask; opposite-contrast mask (ink)
    const C = new Float32Array(N);      // contrast toward colony polarity
    const fg = new Uint8Array(N);
    const opp = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      if (!mask[i]) continue;
      const v = pol * (ds[i] - st.med);
      C[i] = v;
      if (v > T) fg[i] = 1; else if (v < -1.5 * T) opp[i] = 1;
    }
    // size of each opposite-contrast object (ink strokes are large; a halo
    // ring around a colony is not), spread 3 px outward
    const oppArea = new Int32Array(N);
    {
      const st2 = new Int32Array(N), seen = new Uint8Array(N), list = [];
      for (let s0 = 0; s0 < N; s0++) {
        if (!opp[s0] || seen[s0]) continue;
        let sp = 0; st2[sp++] = s0; seen[s0] = 1; list.length = 0;
        while (sp) {
          const j = st2[--sp]; list.push(j);
          const x = j % w, y = (j / w) | 0;
          for (let oy = -1; oy <= 1; oy++) {
            const ny = y + oy; if (ny < 0 || ny >= h) continue;
            for (let ox = -1; ox <= 1; ox++) {
              const nx = x + ox; if (nx < 0 || nx >= w) continue;
              const q = ny * w + nx;
              if (opp[q] && !seen[q]) { seen[q] = 1; st2[sp++] = q; }
            }
          }
        }
        for (const j of list) oppArea[j] = list.length;
      }
      for (let it = 0; it < 3; it++) {           // grow by 1 px per pass, keeping the max
        const src = oppArea.slice();
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const i = y * w + x;
            let m = src[i];
            if (x > 0 && src[i - 1] > m) m = src[i - 1];
            if (x < w - 1 && src[i + 1] > m) m = src[i + 1];
            if (y > 0 && src[i - w] > m) m = src[i - w];
            if (y < h - 1 && src[i + w] > m) m = src[i + w];
            oppArea[i] = m;
          }
        }
      }
    }
    const dt = distanceMap(fg, w, h);

    // 5. connected components (8-connectivity); pixel lists kept for splitting
    const lab = new Int32Array(N), stack = new Int32Array(N), pix = new Int32Array(N);
    let pn = 0, id = 0;
    const comps = [];
    for (let s = 0; s < N; s++) {
      if (!fg[s] || lab[s]) continue;
      id++;
      const start = pn;
      let sp = 0; stack[sp++] = s; lab[s] = id;
      let area = 0, sw = 0, wx = 0, wy = 0, bnd = 0, bndList = [], vmax = 0;
      let mnx = w, mny = h, mxx = 0, mxy = 0, edge = false;
      while (sp) {
        const j = stack[--sp];
        pix[pn++] = j;
        const x = j % w, y = (j / w) | 0;
        const wt = Math.max(0.1, C[j]);
        if (C[j] > vmax) vmax = C[j];
        area++; sw += wt; wx += x * wt; wy += y * wt;
        if (x < mnx) mnx = x; if (x > mxx) mxx = x;
        if (y < mny) mny = y; if (y > mxy) mxy = y;
        let border = false;
        for (let oy = -1; oy <= 1; oy++) {
          const ny = y + oy;
          if (ny < 0 || ny >= h) { edge = true; border = true; continue; }
          for (let ox = -1; ox <= 1; ox++) {
            if (!ox && !oy) continue;
            const nx = x + ox;
            if (nx < 0 || nx >= w) { edge = true; border = true; continue; }
            const q = ny * w + nx;
            if (!mask[q]) edge = true;
            if (!fg[q]) border = true;
            else if (!lab[q]) { lab[q] = id; stack[sp++] = q; }
          }
        }
        if (border) { bnd++; if (oppArea[j]) bndList.push(oppArea[j]); }
      }
      const bw = mxx - mnx + 1, bh = mxy - mny + 1;
      comps.push({
        id, start, end: pn, area, edge, bnd, bndList, vmax,
        cx: wx / sw, cy: wy / sw,
        fill: area / (bw * bh),
        aspect: Math.max(bw, bh) / Math.min(bw, bh),
      });
    }

    // 6. per blob: reject non-colonies, split touching colonies
    const minPeak = Math.max(1, opt.minDiam * 0.3);
    const minSep = Math.max(1.5, opt.minDiam * 0.5);
    const uf = new Int32Array(N).fill(-1), pk = new Int32Array(N);
    const ctx = { lab, dt, C, pix, uf, pk, w, h, minPeak, minSep, sigma: st.sigma,
      dRel: opt.neckDrop ?? 0.3, vRel: opt.seamDrop ?? 0.12 };
    const colonies = [];
    let clumps = 0;
    for (const c of comps) {
      if (c.area < minA) continue;
      if (c.area < 3 * minA && c.vmax < 1.35 * T) continue;          // tiny and barely above noise
      // next to large opposite-contrast shapes (writing) → part of the label
      const big = Math.max(4 * c.area, 6 * minA);
      const inkRim = c.bnd ? c.bndList.filter(a => a >= big).length / c.bnd : 0;
      if (inkRim > 0.45 || (c.area < 3 * minA && inkRim > 0.15)) continue;
      if (c.edge && (c.aspect > 2.5 || c.fill < 0.3)) continue;      // rim glare
      let peaks = findPeaks(c, ctx);
      if (!peaks.length) {
        let best = c.start;
        for (let t = c.start; t < c.end; t++) if (dt[pix[t]] > dt[pix[best]]) best = t;
        const i = pix[best];
        peaks = [{ x: i % w, y: (i / w) | 0, d: dt[i], v: C[i] }];
      }
      // area that round colonies at the peaks can't explain → strokes, scratches, text
      let explained = 0;
      for (const p of peaks) explained += Math.PI * Math.max(p.d - 0.3, 0.8) ** 2;
      if (c.area > 3 * minA && c.area > 2.6 * explained) continue;
      if (opt.split && peaks.length > 1) {
        if (c.area / peaks.length > maxA) continue;
        clumps++;
        for (const p of peaks) {
          colonies.push({ x: p.x + x0 + 0.5, y: p.y + y0 + 0.5, r: Math.max(p.d, 1), n: 1, area: c.area / peaks.length, src: 'auto' });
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
   * Significant maxima of `val` inside one blob, by flooding from the top
   * (component tree): a maximum is kept if, before it merges with a higher
   * one, the landscape drops by at least drop(peakValue). A pen stroke has a
   * flat ridge, so it yields one maximum; touching colonies have a neck in
   * width or a seam in brightness between them, so each keeps its own.
   */
  function floodPeaks(c, val, drop, k) {
    const { lab, pix, uf, pk, w, h } = k;
    const id = c.id;
    const order = pix.subarray(c.start, c.end).slice().sort((a, b) => val[b] - val[a]);
    const find = (i) => { while (uf[i] !== i) { uf[i] = uf[uf[i]]; i = uf[i]; } return i; };
    const out = [];
    for (const i of order) {
      uf[i] = i; pk[i] = i;
      const x = i % w, y = (i / w) | 0, L = val[i];
      for (let oy = -1; oy <= 1; oy++) {
        const ny = y + oy; if (ny < 0 || ny >= h) continue;
        for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          const nx = x + ox; if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (lab[q] !== id || uf[q] === -1) continue;
          const ri = find(i), rq = find(q);
          if (ri === rq) continue;
          const a = pk[ri], b = pk[rq];
          const hi = val[a] >= val[b] ? a : b, lo = hi === a ? b : a;
          if (val[lo] - L >= drop(val[lo])) out.push(lo);
          const loRoot = lo === a ? ri : rq, hiRoot = loRoot === ri ? rq : ri;
          uf[loRoot] = hiRoot; pk[hiRoot] = hi;
        }
      }
    }
    out.push(pk[find(order[0])]);
    for (let t = c.start; t < c.end; t++) uf[pix[t]] = -1;   // reset for the next blob
    return out;
  }

  /* Colony centres inside one blob: width peaks plus brightness peaks. */
  function findPeaks(c, k) {
    const { dt, C, w, minPeak, minSep, sigma, dRel, vRel } = k;
    const mk = (i) => ({ x: i % w, y: (i / w) | 0, d: dt[i], v: C[i] });
    const peaks = floodPeaks(c, dt, (p) => Math.max(0.6, dRel * p), k)
      .filter(i => dt[i] >= minPeak).map(mk);
    const bright = floodPeaks(c, C, (p) => Math.max(vRel * p, 3 * sigma), k)
      .filter(i => dt[i] >= minPeak).map(mk).sort((a, b) => b.v - a.v);
    for (const p of bright) {
      if (peaks.every(q => Math.hypot(p.x - q.x, p.y - q.y) > Math.max(minSep, 0.8 * Math.max(p.d, q.d)))) peaks.push(p);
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
