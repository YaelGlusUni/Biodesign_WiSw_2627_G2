/* Histogram (channel on x, event count on y), drawn on canvas.
 * Shares axes, coordinate conversion and the overlay layer with Scatter.
 *
 *   const p = new FC.plots.Histogram({ width, height });
 *   p.setData({ values, xAxis: { T, range, label } });
 */
(function (FC) {
  'use strict';

  const FILL = 'rgba(0, 114, 178, 0.30)'; // Okabe–Ito blue
  const LINE = '#0072B2';

  class Histogram extends FC.plots.Scatter {
    constructor(opts) {
      super(opts);
      this.nBins = (opts && opts.bins) || 200;
      this.yLabel = opts && opts.yLabel !== undefined ? opts.yLabel : 'Count';
    }

    setData(data) {
      const X = data.xAxis;
      const t0 = X.T.f(X.range[0]), t1 = X.T.f(X.range[1]);
      const nb = this.nBins;
      const counts = new Float64Array(nb);
      const s = nb / (t1 - t0);
      let offScale = 0;
      const v = data.values;
      for (let i = 0; i < v.length; i++) {
        let b = Math.floor((X.T.f(v[i]) - t0) * s);
        if (b !== b) continue;
        if (b < 0 || b >= nb) { offScale++; b = b < 0 ? 0 : nb - 1; }
        counts[b]++;
      }
      let max = 0;
      for (let i = 0; i < nb; i++) if (counts[i] > max) max = counts[i];
      this.counts = counts;
      this.offScale = offScale;
      this.data = {
        x: v, xAxis: X,
        yAxis: { T: FC.transforms.make({ type: 'linear' }), range: [0, Math.max(1, max * 1.08)], label: this.yLabel },
      };
      this.message = null;
      this.draw();
    }

    drawDensity(ctx, r) {
      const nb = this.nBins;
      const ymax = this.data.yAxis.range[1];
      ctx.beginPath();
      ctx.moveTo(r.x, r.y + r.h);
      for (let i = 0; i < nb; i++) {
        const y = r.y + r.h - (this.counts[i] / ymax) * r.h;
        ctx.lineTo(r.x + (i / nb) * r.w, y);
        ctx.lineTo(r.x + ((i + 1) / nb) * r.w, y);
      }
      ctx.lineTo(r.x + r.w, r.y + r.h);
      ctx.closePath();
      ctx.fillStyle = FILL;
      ctx.fill();
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    showReadout(e) {
      if (!this.data) return;
      const [px, py] = this.eventPx(e);
      const r = this.plotRect;
      if (px < r.x || px > r.x + r.w || py < r.y || py > r.y + r.h) { this.readout.textContent = ''; return; }
      this.readout.textContent = this.data.xAxis.label + ' ' + FC.axes.fmtValue(this.fromPx(px, py)[0]);
    }
  }

  FC.plots.Histogram = Histogram;
})(self.FC);
