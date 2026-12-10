/* Interactive gate drawing and editing on a Scatter or Histogram plot.
 *
 * Polygon (2D plots):
 *   draw: click to add corners; click the first corner or double-click to close; Esc cancels; Backspace removes the last corner
 *   edit: drag a corner; drag inside to move the whole gate; double-click an edge to add a corner;
 *         right-click a corner to delete it
 * Range (histograms):
 *   draw: press, drag across, release
 *   edit: drag either edge, or drag inside to move
 *
 * A gate pulled onto the plot edge is stored slightly beyond the axis range,
 * so events drawn on the edge (off-scale) are included, as shown.
 *
 *   const ed = new FC.plots.GateEditor(plot, { kind: 'polygon', onChange(shape) {}, label: () => 'Cells 72 %' });
 *   ed.setShape(shape); ed.startDrawing(); ed.cancel();
 */
(function (FC) {
  'use strict';

  const COLOR = '#D55E00'; // Okabe–Ito vermillion
  const FILL = 'rgba(213, 94, 0, 0.08)';
  const HIT = 7;

  const clone = (s) => (s ? JSON.parse(JSON.stringify(s)) : null);
  const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

  function segDist2(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const L = dx * dx + dy * dy || 1e-12;
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L;
    t = Math.max(0, Math.min(1, t));
    return dist2(p, [a[0] + t * dx, a[1] + t * dy]);
  }

  function pipPx(p, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  class GateEditor {
    constructor(plot, opts) {
      this.plot = plot;
      this.kind = opts.kind;
      this.onChange = opts.onChange || (() => {});
      this.label = opts.label || (() => '');
      this.onModeChange = opts.onModeChange || (() => {});
      this.shape = null;
      this.mode = 'idle';
      this.draft = [];
      this.hover = null;
      this.drag = null;
      plot.onOverlay = (ctx) => this.paint(ctx);
      this.small = !!opts.small;
      if (opts.readOnly) return; // display only (overview thumbnails)
      const el = plot.overlay;
      el.style.touchAction = 'none';
      el.addEventListener('pointerdown', (e) => this.down(e));
      el.addEventListener('pointermove', (e) => this.move(e));
      el.addEventListener('pointerup', (e) => this.up(e));
      el.addEventListener('dblclick', (e) => this.dbl(e));
      el.addEventListener('contextmenu', (e) => this.context(e));
      this.keyHandler = (e) => this.key(e);
    }

    setShape(shape) {
      this.shape = clone(shape);
      this.plot.drawOverlay();
    }

    startDrawing() {
      this.mode = 'drawing';
      this.draft = [];
      this.plot.overlay.style.cursor = 'crosshair';
      window.addEventListener('keydown', this.keyHandler);
      this.onModeChange(this.mode);
      this.plot.drawOverlay();
    }

    cancel() {
      if (this.mode !== 'drawing') return;
      this.mode = 'idle';
      this.draft = [];
      this.plot.overlay.style.cursor = '';
      window.removeEventListener('keydown', this.keyHandler);
      this.onModeChange(this.mode);
      this.plot.drawOverlay();
    }

    finish(shape) {
      this.mode = 'idle';
      this.draft = [];
      this.plot.overlay.style.cursor = '';
      window.removeEventListener('keydown', this.keyHandler);
      this.shape = shape;
      this.plot.drawOverlay();
      this.onChange(clone(shape));
      this.onModeChange(this.mode);
    }

    // ---- coordinates ------------------------------------------------------
    /** Canvas px -> raw values, snapping to just outside the axis range at the edges. */
    toRaw(px, py) {
      const r = this.plot.plotRect;
      let x = px, y = py;
      if (x <= r.x + 2) x = r.x - 0.01 * r.w; else if (x >= r.x + r.w - 2) x = r.x + r.w + 0.01 * r.w;
      if (y <= r.y + 2) y = r.y - 0.01 * r.h; else if (y >= r.y + r.h - 2) y = r.y + r.h + 0.01 * r.h;
      return this.plot.fromPx(x, y);
    }

    vertsPx() {
      return this.shape && this.shape.type === 'polygon' ? this.shape.vertices.map(([x, y]) => this.plot.toPx(x, y)) : [];
    }

    rangePx() {
      if (!this.shape || this.shape.type !== 'range') return null;
      const r = this.plot.plotRect;
      const a = this.plot.toPx(this.shape.min, 0)[0], b = this.plot.toPx(this.shape.max, 0)[0];
      return [Math.max(r.x - 2, Math.min(a, b)), Math.min(r.x + r.w + 2, Math.max(a, b))];
    }

    // ---- events -----------------------------------------------------------
    down(e) {
      if (!this.plot.data || e.button !== 0) return;
      const p = this.plot.eventPx(e);
      if (this.mode === 'drawing') {
        if (this.kind === 'range') {
          this.draft = [p[0], p[0]];
          this.plot.overlay.setPointerCapture(e.pointerId);
          this.drag = { type: 'draw-range' };
        } else {
          const first = this.draft[0];
          if (this.draft.length >= 3 && first && dist2(p, this.plot.toPx(first[0], first[1])) <= HIT * HIT) {
            this.finish({ type: 'polygon', vertices: this.draft });
            return;
          }
          this.draft.push(this.toRaw(p[0], p[1]));
        }
        this.plot.drawOverlay();
        return;
      }
      if (!this.shape) return;
      if (this.kind === 'polygon') {
        const v = this.vertsPx();
        const hit = v.findIndex((q) => dist2(p, q) <= HIT * HIT);
        if (hit >= 0) this.drag = { type: 'vertex', i: hit };
        else if (pipPx(p, v)) this.drag = { type: 'move', start: p, orig: v };
      } else {
        const rp = this.rangePx();
        if (Math.abs(p[0] - rp[0]) <= HIT) this.drag = { type: 'edge', which: 'min' };
        else if (Math.abs(p[0] - rp[1]) <= HIT) this.drag = { type: 'edge', which: 'max' };
        else if (p[0] > rp[0] && p[0] < rp[1]) this.drag = { type: 'move', start: p, orig: rp };
      }
      if (this.drag) this.plot.overlay.setPointerCapture(e.pointerId);
    }

    move(e) {
      if (!this.plot.data) return;
      const p = this.plot.eventPx(e);
      this.hover = p;
      if (this.drag) {
        const d = this.drag;
        if (d.type === 'draw-range') this.draft[1] = p[0];
        else if (d.type === 'vertex') this.shape.vertices[d.i] = this.toRaw(p[0], p[1]);
        else if (d.type === 'edge') this.shape[d.which] = this.toRaw(p[0], 0)[0];
        else if (d.type === 'move') {
          const dx = p[0] - d.start[0], dy = p[1] - d.start[1];
          if (this.kind === 'polygon') this.shape.vertices = d.orig.map(([x, y]) => this.plot.fromPx(x + dx, y + dy));
          else { this.shape.min = this.plot.fromPx(d.orig[0] + dx, 0)[0]; this.shape.max = this.plot.fromPx(d.orig[1] + dx, 0)[0]; }
        }
        this.plot.drawOverlay();
        return;
      }
      if (this.mode === 'drawing') { this.plot.drawOverlay(); return; }
      // hover cursor
      let cursor = '';
      if (this.shape && this.kind === 'polygon') {
        const v = this.vertsPx();
        if (v.some((q) => dist2(p, q) <= HIT * HIT)) cursor = 'pointer';
        else if (pipPx(p, v)) cursor = 'move';
      } else if (this.shape) {
        const rp = this.rangePx();
        if (Math.abs(p[0] - rp[0]) <= HIT || Math.abs(p[0] - rp[1]) <= HIT) cursor = 'ew-resize';
        else if (p[0] > rp[0] && p[0] < rp[1]) cursor = 'move';
      }
      this.plot.overlay.style.cursor = cursor;
    }

    up(e) {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      try { this.plot.overlay.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (d.type === 'draw-range') {
        const [a, b] = this.draft;
        if (Math.abs(b - a) < 3) { this.draft = []; this.plot.drawOverlay(); return; }
        const lo = this.toRaw(Math.min(a, b), 0)[0], hi = this.toRaw(Math.max(a, b), 0)[0];
        this.finish({ type: 'range', min: lo, max: hi });
        return;
      }
      if (this.shape && this.shape.type === 'range' && this.shape.min > this.shape.max) {
        const t = this.shape.min; this.shape.min = this.shape.max; this.shape.max = t;
      }
      this.onChange(clone(this.shape));
    }

    dbl(e) {
      if (!this.plot.data || this.kind !== 'polygon') return;
      const p = this.plot.eventPx(e);
      if (this.mode === 'drawing') {
        // the two clicks of the double-click added corners; drop duplicates
        while (this.draft.length > 1) {
          const a = this.plot.toPx(...this.draft[this.draft.length - 1]);
          const b = this.plot.toPx(...this.draft[this.draft.length - 2]);
          if (dist2(a, b) <= 16) this.draft.pop(); else break;
        }
        if (this.draft.length >= 3) this.finish({ type: 'polygon', vertices: this.draft });
        return;
      }
      if (!this.shape) return;
      const v = this.vertsPx();
      for (let i = 0; i < v.length; i++) {
        const a = v[i], b = v[(i + 1) % v.length];
        if (segDist2(p, a, b) <= HIT * HIT) {
          this.shape.vertices.splice(i + 1, 0, this.toRaw(p[0], p[1]));
          this.plot.drawOverlay();
          this.onChange(clone(this.shape));
          return;
        }
      }
    }

    context(e) {
      if (this.kind !== 'polygon' || !this.shape || this.mode === 'drawing') return;
      const p = this.plot.eventPx(e);
      const hit = this.vertsPx().findIndex((q) => dist2(p, q) <= HIT * HIT);
      if (hit < 0) return;
      e.preventDefault();
      if (this.shape.vertices.length <= 3) return;
      this.shape.vertices.splice(hit, 1);
      this.plot.drawOverlay();
      this.onChange(clone(this.shape));
    }

    key(e) {
      if (this.mode !== 'drawing') return;
      if (e.key === 'Escape') { this.cancel(); e.preventDefault(); }
      else if (e.key === 'Backspace' && this.draft.length) { this.draft.pop(); this.plot.drawOverlay(); e.preventDefault(); }
    }

    // ---- painting ---------------------------------------------------------
    paint(ctx) {
      const r = this.plot.plotRect;
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x - 3, r.y - 3, r.w + 6, r.h + 6);
      ctx.clip();
      if (this.kind === 'polygon') this.paintPolygon(ctx);
      else this.paintRange(ctx, r);
      ctx.restore();
    }

    paintPolygon(ctx) {
      const handles = (pts) => {
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = COLOR;
        ctx.lineWidth = 1.5;
        for (const [x, y] of pts) { ctx.fillRect(x - 3.5, y - 3.5, 7, 7); ctx.strokeRect(x - 3.5, y - 3.5, 7, 7); }
      };
      if (this.mode === 'drawing') {
        const pts = this.draft.map(([x, y]) => this.plot.toPx(x, y));
        ctx.strokeStyle = COLOR;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (this.hover && pts.length) ctx.lineTo(this.hover[0], this.hover[1]);
        ctx.stroke();
        ctx.setLineDash([]);
        handles(pts);
        if (pts.length >= 3) {
          ctx.beginPath();
          ctx.arc(pts[0][0], pts[0][1], 7, 0, 2 * Math.PI);
          ctx.stroke();
        }
        return;
      }
      const v = this.vertsPx();
      if (v.length < 3) return;
      ctx.beginPath();
      v.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = FILL;
      ctx.fill();
      // white halo first, so the line stays visible on bright (yellow) density
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 4.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = this.small ? '#B03A00' : COLOR;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (!this.small) handles(v);
      const top = v.reduce((a, b) => (b[1] < a[1] ? b : a));
      this.paintLabel(ctx, top[0], top[1] - 12);
    }

    paintRange(ctx, r) {
      let a, b;
      if (this.mode === 'drawing') {
        if (this.draft.length !== 2) {
          if (this.hover) {
            ctx.strokeStyle = COLOR;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(this.hover[0], r.y);
            ctx.lineTo(this.hover[0], r.y + r.h);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          return;
        }
        [a, b] = [Math.min(...this.draft), Math.max(...this.draft)];
      } else {
        const rp = this.rangePx();
        if (!rp) return;
        [a, b] = rp;
      }
      ctx.fillStyle = FILL;
      ctx.fillRect(a, r.y, b - a, r.h);
      for (const [style, width] of [['rgba(255,255,255,0.9)', 4.5], [COLOR, 2]]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = width;
        for (const x of [a, b]) {
          ctx.beginPath();
          ctx.moveTo(x, r.y);
          ctx.lineTo(x, r.y + r.h);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = COLOR;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a, r.y + 10);
      ctx.lineTo(b, r.y + 10);
      ctx.stroke();
      if (this.mode !== 'drawing') this.paintLabel(ctx, (a + b) / 2, r.y + 24);
    }

    paintLabel(ctx, x, y) {
      const text = this.label();
      if (!text || this.small) return;
      const r = this.plot.plotRect;
      ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      const w = ctx.measureText(text).width + 8;
      const lx = Math.max(r.x + 2, Math.min(r.x + r.w - w - 2, x - w / 2));
      const ly = Math.max(r.y + 2, Math.min(r.y + r.h - 18, y - 9));
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillRect(lx, ly, w, 17);
      ctx.fillStyle = COLOR;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, lx + 4, ly + 9);
    }
  }

  FC.plots.GateEditor = GateEditor;
})(self.FC);
