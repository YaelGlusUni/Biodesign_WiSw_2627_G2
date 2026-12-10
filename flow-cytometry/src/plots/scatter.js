/* Density-coloured scatter plot on canvas.
 *
 *   const p = new FC.plots.Scatter({ width: 420, height: 360 });
 *   container.appendChild(p.el);
 *   p.setData({ x, y, xAxis: { T, range, label }, yAxis: { T, range, label } });
 *   p.toPx(rawX, rawY) / p.fromPx(px, py)       coordinate conversion
 *   p.onOverlay = (ctx, plot) => { ... }; p.drawOverlay();   (gates, stage 6)
 *
 * Events are binned on the transformed axes (2 × 2 px bins), lightly smoothed
 * and coloured by log density with the colour-blind-safe viridis map. Drawing
 * cost does not depend on the number of events after binning. Off-scale
 * events are shown on the plot edge, as cytometry software does.
 */
(function (FC) {
  'use strict';

  // viridis control points (colour-blind safe, readable in greyscale)
  const VIRIDIS = [[68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142], [38, 130, 142],
    [31, 158, 137], [53, 183, 121], [109, 205, 89], [180, 222, 44], [253, 231, 37]];
  const LUT = (() => {
    const lut = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) {
      const p = (i / 255) * (VIRIDIS.length - 1);
      const a = Math.floor(p), b = Math.min(VIRIDIS.length - 1, a + 1), f = p - a;
      for (let c = 0; c < 3; c++) lut[i * 3 + c] = VIRIDIS[a][c] + (VIRIDIS[b][c] - VIRIDIS[a][c]) * f;
    }
    return lut;
  })();

  const FONT = '11px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const INK = '#1f2328', MUTED = '#656d76', GRID = '#d8dee4';

  class Scatter {
    constructor(opts) {
      opts = opts || {};
      this.width = opts.width || 420;
      this.height = opts.height || 360;
      this.margin = Object.assign({ left: 62, right: 14, top: 10, bottom: 44 }, opts.margin || {});
      this.binPx = opts.binPx || 2;
      this.readoutEnabled = opts.readout !== false;
      this.el = document.createElement('div');
      this.el.className = 'scatter';
      Object.assign(this.el.style, { position: 'relative', width: this.width + 'px', height: this.height + 'px' });
      this.base = document.createElement('canvas');
      this.overlay = document.createElement('canvas');
      for (const c of [this.base, this.overlay]) {
        Object.assign(c.style, { position: 'absolute', left: 0, top: 0, width: this.width + 'px', height: this.height + 'px' });
        this.el.appendChild(c);
      }
      this.readout = document.createElement('div');
      this.readout.className = 'scatter-readout';
      this.el.appendChild(this.readout);
      this.message = null;
      this.data = null;
      this.onOverlay = null;
      this.resize();
      if (this.readoutEnabled) {
        this.overlay.addEventListener('mousemove', (e) => this.showReadout(e));
        this.overlay.addEventListener('mouseleave', () => { this.readout.textContent = ''; });
      }
    }

    resize() {
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      this.dpr = dpr;
      for (const c of [this.base, this.overlay]) {
        c.width = Math.round(this.width * dpr);
        c.height = Math.round(this.height * dpr);
      }
    }

    get plotRect() {
      const m = this.margin;
      return { x: m.left, y: m.top, w: this.width - m.left - m.right, h: this.height - m.top - m.bottom };
    }

    /** data: { x, y, xAxis: { T, range, label }, yAxis: { T, range, label } } */
    setData(data) {
      this.data = data;
      this.message = null;
      this.draw();
    }

    setMessage(text) {
      this.data = null;
      this.message = text;
      this.draw();
    }

    toPx(rx, ry) {
      const d = this.data, r = this.plotRect;
      const tx0 = d.xAxis.T.f(d.xAxis.range[0]), tx1 = d.xAxis.T.f(d.xAxis.range[1]);
      const ty0 = d.yAxis.T.f(d.yAxis.range[0]), ty1 = d.yAxis.T.f(d.yAxis.range[1]);
      return [
        r.x + ((d.xAxis.T.f(rx) - tx0) / (tx1 - tx0)) * r.w,
        r.y + r.h - ((d.yAxis.T.f(ry) - ty0) / (ty1 - ty0)) * r.h,
      ];
    }

    fromPx(px, py) {
      const d = this.data, r = this.plotRect;
      const tx0 = d.xAxis.T.f(d.xAxis.range[0]), tx1 = d.xAxis.T.f(d.xAxis.range[1]);
      const ty0 = d.yAxis.T.f(d.yAxis.range[0]), ty1 = d.yAxis.T.f(d.yAxis.range[1]);
      return [
        d.xAxis.T.inv(tx0 + ((px - r.x) / r.w) * (tx1 - tx0)),
        d.yAxis.T.inv(ty0 + ((r.y + r.h - py) / r.h) * (ty1 - ty0)),
      ];
    }

    /** Mouse event -> canvas CSS pixel coordinates. */
    eventPx(e) {
      const b = this.overlay.getBoundingClientRect();
      return [(e.clientX - b.left) * (this.width / b.width), (e.clientY - b.top) * (this.height / b.height)];
    }

    showReadout(e) {
      if (!this.data) return;
      const [px, py] = this.eventPx(e);
      const r = this.plotRect;
      if (px < r.x || px > r.x + r.w || py < r.y || py > r.y + r.h) { this.readout.textContent = ''; return; }
      const [vx, vy] = this.fromPx(px, py);
      this.readout.textContent = this.data.xAxis.label + ' ' + FC.axes.fmtValue(vx) + ' · ' + this.data.yAxis.label + ' ' + FC.axes.fmtValue(vy);
    }

    draw() {
      const ctx = this.base.getContext('2d');
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, this.width, this.height);
      const r = this.plotRect;
      if (!this.data) {
        ctx.strokeStyle = GRID;
        ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
        ctx.fillStyle = MUTED;
        ctx.font = FONT;
        ctx.textAlign = 'center';
        ctx.fillText(this.message || 'loading…', r.x + r.w / 2, r.y + r.h / 2);
        this.drawOverlay();
        return;
      }
      this.drawDensity(ctx, r);
      this.drawAxes(ctx, r);
      this.drawOverlay();
    }

    drawDensity(ctx, r) {
      const d = this.data;
      const nx = Math.max(10, Math.round(r.w / this.binPx));
      const ny = Math.max(10, Math.round(r.h / this.binPx));
      const hist = FC.hist2d.hist2d(d.x, d.y, d.xAxis.T, d.yAxis.T, d.xAxis.range, d.yAxis.range, nx, ny, { clamp: true });
      this.offScale = hist.offScale;
      const sm = FC.hist2d.gaussianBlur(hist.counts, nx, ny, 0.6);
      let max = 0;
      for (let i = 0; i < sm.length; i++) if (sm[i] > max) max = sm[i];
      const off = document.createElement('canvas');
      off.width = nx;
      off.height = ny;
      const octx = off.getContext('2d');
      const img = octx.createImageData(nx, ny);
      const lmax = Math.log1p(max);
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const c = sm[iy * nx + ix];
          if (c < 0.02) continue; // empty
          const li = Math.min(255, Math.max(0, Math.round((Math.log1p(c) / lmax) * 255)));
          const p = ((ny - 1 - iy) * nx + ix) * 4;
          img.data[p] = LUT[li * 3];
          img.data[p + 1] = LUT[li * 3 + 1];
          img.data[p + 2] = LUT[li * 3 + 2];
          img.data[p + 3] = 255;
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, r.x, r.y, r.w, r.h);
      ctx.restore();
    }

    drawAxes(ctx, r) {
      const d = this.data;
      ctx.strokeStyle = MUTED;
      ctx.lineWidth = 1;
      ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      ctx.font = FONT;
      ctx.fillStyle = INK;

      // x axis
      const tx0 = d.xAxis.T.f(d.xAxis.range[0]), tx1 = d.xAxis.T.f(d.xAxis.range[1]);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      let lastLabel = -Infinity;
      for (const tk of FC.axes.ticks(d.xAxis.T, d.xAxis.range)) {
        const px = r.x + ((tk.t - tx0) / (tx1 - tx0)) * r.w;
        if (px < r.x - 0.5 || px > r.x + r.w + 0.5) continue;
        ctx.beginPath();
        ctx.moveTo(Math.round(px) + 0.5, r.y + r.h);
        ctx.lineTo(Math.round(px) + 0.5, r.y + r.h + (tk.major ? 5 : 3));
        ctx.stroke();
        if (tk.label && px - lastLabel >= 30) {
          ctx.fillText(tk.label, px, r.y + r.h + 7);
          lastLabel = px;
        }
      }
      ctx.font = '600 ' + FONT;
      ctx.fillText(d.xAxis.label, r.x + r.w / 2, this.height - 16);

      // y axis
      ctx.font = FONT;
      const ty0 = d.yAxis.T.f(d.yAxis.range[0]), ty1 = d.yAxis.T.f(d.yAxis.range[1]);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      lastLabel = Infinity;
      for (const tk of FC.axes.ticks(d.yAxis.T, d.yAxis.range)) {
        const py = r.y + r.h - ((tk.t - ty0) / (ty1 - ty0)) * r.h;
        if (py < r.y - 0.5 || py > r.y + r.h + 0.5) continue;
        ctx.beginPath();
        ctx.moveTo(r.x - (tk.major ? 5 : 3), Math.round(py) + 0.5);
        ctx.lineTo(r.x, Math.round(py) + 0.5);
        ctx.stroke();
        if (tk.label && lastLabel - py >= 16) {
          ctx.fillText(tk.label, r.x - 7, py);
          lastLabel = py;
        }
      }
      ctx.save();
      ctx.translate(14, r.y + r.h / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.font = '600 ' + FONT;
      ctx.fillText(d.yAxis.label, 0, 0);
      ctx.restore();
    }

    drawOverlay() {
      const ctx = this.overlay.getContext('2d');
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);
      if (this.data && this.onOverlay) this.onOverlay(ctx, this);
    }

    /** PNG of both layers (data URL). */
    toPNG() {
      const c = document.createElement('canvas');
      c.width = this.base.width;
      c.height = this.base.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(this.base, 0, 0);
      ctx.drawImage(this.overlay, 0, 0);
      return c.toDataURL('image/png');
    }
  }

  FC.plots = Object.assign(FC.plots || {}, { Scatter, VIRIDIS_LUT: LUT });
})(self.FC);
