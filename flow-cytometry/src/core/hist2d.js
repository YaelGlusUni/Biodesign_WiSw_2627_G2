/* 2D histograms on transformed axes, and Gaussian smoothing.
 * Used for density-coloured plots (page) and the automatic density gate (worker).
 *
 * hist2d(xs, ys, Tx, Ty, xRange, yRange, nx, ny, { clamp })
 *   xRange/yRange are raw units; binning happens on the transformed axes.
 *   clamp=true puts off-scale events into the edge bins (as cytometry
 *   software displays them); clamp=false leaves them out.
 *   -> { counts: Float64Array(nx*ny) (row-major, iy*nx+ix), nx, ny, t: { x0, x1, y0, y1 }, inRange, offScale }
 */
(function (FC) {
  'use strict';

  function hist2d(xs, ys, Tx, Ty, xRange, yRange, nx, ny, opts) {
    const clamp = !opts || opts.clamp !== false;
    const counts = new Float64Array(nx * ny);
    const x0 = Tx.f(xRange[0]), x1 = Tx.f(xRange[1]);
    const y0 = Ty.f(yRange[0]), y1 = Ty.f(yRange[1]);
    const sx = nx / (x1 - x0), sy = ny / (y1 - y0);
    const fx = Tx.f, fy = Ty.f;
    let offScale = 0;
    const n = xs.length;
    for (let i = 0; i < n; i++) {
      let ix = Math.floor((fx(xs[i]) - x0) * sx);
      let iy = Math.floor((fy(ys[i]) - y0) * sy);
      if (ix < 0 || ix >= nx || iy < 0 || iy >= ny || ix !== ix || iy !== iy) {
        offScale++;
        if (!clamp || ix !== ix || iy !== iy) continue;
        ix = ix < 0 ? 0 : ix >= nx ? nx - 1 : ix;
        iy = iy < 0 ? 0 : iy >= ny ? ny - 1 : iy;
      }
      counts[iy * nx + ix]++;
    }
    return { counts, nx, ny, t: { x0, x1, y0, y1 }, inRange: n - offScale, offScale };
  }

  function kernel(sigma) {
    const r = Math.max(1, Math.ceil(3 * sigma));
    const k = new Float64Array(2 * r + 1);
    let s = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= s;
    return { k, r };
  }

  /** Separable Gaussian blur (sigma in bins), zero outside the grid. Returns a new array. */
  function gaussianBlur(grid, nx, ny, sigma) {
    if (!(sigma > 0)) return Float64Array.from(grid);
    const { k, r } = kernel(sigma);
    const tmp = new Float64Array(nx * ny);
    const out = new Float64Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      const row = y * nx;
      for (let x = 0; x < nx; x++) {
        let s = 0;
        const a = Math.max(0, x - r), b = Math.min(nx - 1, x + r);
        for (let j = a; j <= b; j++) s += grid[row + j] * k[j - x + r];
        tmp[row + x] = s;
      }
    }
    for (let x = 0; x < nx; x++) {
      for (let y = 0; y < ny; y++) {
        let s = 0;
        const a = Math.max(0, y - r), b = Math.min(ny - 1, y + r);
        for (let j = a; j <= b; j++) s += tmp[j * nx + x] * k[j - y + r];
        out[y * nx + x] = s;
      }
    }
    return out;
  }

  FC.hist2d = { hist2d, gaussianBlur };
})(self.FC);
