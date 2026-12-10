/* Result plots drawn as SVG (sharp at any size, downloadable as SVG or PNG).
 *
 *   FC.svgplots.dotPlot({ title, yLabel, log, groups: [{ label, color, values: [{ v, name }], mean, sd }], refLine: { v, label } })
 *   FC.svgplots.histOverlay({ title, xLabel, axis: { tf, range }, series: [{ label, color, dash, counts }], legend: [{ label, color, dash }] })
 *   FC.svgplots.toSVGText(svg), FC.svgplots.toPNG(svg, scale) -> Promise<Blob>
 *
 * Colours: Okabe–Ito palette (distinguishable with colour-vision deficiency).
 */
(function (FC) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  const INK = '#1f2328', MUTED = '#656d76', GRID = '#e6e9ec';
  const PALETTE = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#000000', '#999933'];

  function el(tag, attrs, children) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (children) for (const c of [].concat(children)) if (c !== null && c !== undefined) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    return e;
  }

  function text(x, y, str, attrs) {
    return el('text', Object.assign({ x, y, 'font-family': FONT, 'font-size': 11, fill: INK }, attrs || {}), String(str));
  }

  function frame(width, height, title, subtitle) {
    const svg = el('svg', { xmlns: NS, width, height, viewBox: '0 0 ' + width + ' ' + height, class: 'result-plot' });
    svg.appendChild(el('rect', { x: 0, y: 0, width, height, fill: '#fff' }));
    if (title) svg.appendChild(text(width / 2, 18, title, { 'font-size': 13, 'font-weight': 600, 'text-anchor': 'middle' }));
    if (subtitle) svg.appendChild(text(width / 2, 33, subtitle, { 'font-size': 10, fill: MUTED, 'text-anchor': 'middle' }));
    return svg;
  }

  /** Y axis with grid lines; returns the value -> px function. */
  function yAxis(svg, r, T, range, label) {
    const t0 = T.f(range[0]), t1 = T.f(range[1]);
    const py = (v) => r.y + r.h - ((T.f(v) - t0) / (t1 - t0)) * r.h;
    let last = Infinity;
    for (const tk of FC.axes.ticks(T, range)) {
      const y = r.y + r.h - ((tk.t - t0) / (t1 - t0)) * r.h;
      if (y < r.y - 0.5 || y > r.y + r.h + 0.5) continue;
      if (tk.major) svg.appendChild(el('line', { x1: r.x, x2: r.x + r.w, y1: y, y2: y, stroke: GRID }));
      svg.appendChild(el('line', { x1: r.x - (tk.major ? 5 : 3), x2: r.x, y1: y, y2: y, stroke: INK }));
      if (tk.label && last - y >= 14) { svg.appendChild(text(r.x - 8, y + 4, tk.label, { 'text-anchor': 'end' })); last = y; }
    }
    svg.appendChild(el('line', { x1: r.x, x2: r.x, y1: r.y, y2: r.y + r.h, stroke: INK }));
    svg.appendChild(el('text', { transform: 'translate(16 ' + (r.y + r.h / 2) + ') rotate(-90)', 'text-anchor': 'middle', 'font-family': FONT, 'font-size': 12, 'font-weight': 600, fill: INK }, label));
    return py;
  }

  /** Small deterministic jitter so replicate dots with similar values do not hide each other. */
  const jitter = (i, n) => (n <= 1 ? 0 : (i / (n - 1) - 0.5));

  function dotPlot(o) {
    const groups = o.groups;
    const right = o.refLine ? 74 : 16; // room for the reference line label
    const top = o.subtitle ? 46 : 32;
    const width = Math.max(o.subtitle ? 380 : 340, 54 + right + groups.length * 78);
    // long category names are drawn at an angle instead of wrapped
    const longest = Math.max.apply(null, groups.map((g) => String(g.label).length).concat([0]));
    const angled = longest * 6.6 > 74;
    const bottom = angled ? Math.min(150, 34 + longest * 5.2) : 64;
    const height = 306 + bottom;
    const r = { x: 70, y: top, w: width - 70 - right, h: height - top - bottom };
    const svg = frame(width, height, o.title, o.subtitle);
    // y range: all replicate values, mean ± SD, the reference line
    const vals = [];
    for (const g of groups) {
      for (const p of g.values) vals.push(p.v);
      if (g.mean !== null && g.sd !== null) vals.push(g.mean + g.sd, g.mean - g.sd);
    }
    if (o.refLine) vals.push(o.refLine.v);
    let T, range;
    const dropped = [];
    if (o.log) {
      const pos = vals.filter((v) => v > 0);
      T = FC.transforms.make({ type: 'log', floor: 1e-9 });
      const lo = pos.length ? Math.min.apply(null, pos) : 1, hi = pos.length ? Math.max.apply(null, pos) : 10;
      range = [Math.pow(10, Math.floor(Math.log10(lo) - 0.05)), Math.pow(10, Math.ceil(Math.log10(hi) + 0.05))];
      for (const g of groups) for (const p of g.values) if (!(p.v > 0)) dropped.push(p.name);
    } else {
      T = FC.transforms.make({ type: 'linear' });
      const hi = vals.length ? Math.max.apply(null, vals) : 1;
      const lo = vals.length ? Math.min.apply(null, vals) : 0;
      range = [Math.min(0, lo * 1.08), hi > 0 ? hi * 1.08 : 1];
    }
    const py = yAxis(svg, r, T, range, o.yLabel);
    const clampY = (v) => Math.max(r.y, Math.min(r.y + r.h, py(v)));
    // reference line (e.g. autofluorescence of the control)
    if (o.refLine && (!o.log || o.refLine.v > 0)) {
      const y = py(o.refLine.v);
      if (y >= r.y && y <= r.y + r.h) {
        svg.appendChild(el('line', { x1: r.x, x2: r.x + r.w, y1: y, y2: y, stroke: MUTED, 'stroke-dasharray': '5 4' }));
        String(o.refLine.label).split('\n').forEach((line, k) =>
          svg.appendChild(text(r.x + r.w + 6, y + 3 + 11 * k, line, { fill: MUTED, 'font-size': 10 })));
      }
    }
    const step = r.w / Math.max(1, groups.length);
    groups.forEach((g, i) => {
      const cx = r.x + step * (i + 0.5);
      const col = g.color;
      // bar from the axis baseline to the mean (bar style)
      if (o.style === 'bars' && g.mean !== null && (!o.log || g.mean > 0)) {
        const base = o.log ? r.y + r.h : clampY(Math.max(range[0], 0));
        const ym = clampY(g.mean);
        svg.appendChild(el('rect', { x: cx - 20, y: Math.min(ym, base), width: 40, height: Math.abs(base - ym), fill: col, 'fill-opacity': 0.3, stroke: col, 'stroke-width': 1.2 }));
      }
      // SD error bar and mean
      if (g.mean !== null && (!o.log || g.mean > 0)) {
        if (g.sd !== null) {
          const ya = clampY(g.mean - g.sd), yb = clampY(g.mean + g.sd);
          svg.appendChild(el('line', { x1: cx, x2: cx, y1: ya, y2: yb, stroke: col, 'stroke-width': 1.5 }));
          for (const yy of [ya, yb]) svg.appendChild(el('line', { x1: cx - 7, x2: cx + 7, y1: yy, y2: yy, stroke: col, 'stroke-width': 1.5 }));
        }
        if (o.style !== 'bars' && g.values.length > 1) {
          const ym = py(g.mean);
          svg.appendChild(el('line', { x1: cx - 18, x2: cx + 18, y1: ym, y2: ym, stroke: col, 'stroke-width': 3 }));
        }
      }
      // replicate dots
      g.values.forEach((p, k) => {
        if (o.log && !(p.v > 0)) return;
        const c = el('circle', { cx: cx + 16 * jitter(k, g.values.length), cy: py(p.v), r: 4.5, fill: col, 'fill-opacity': 0.75, stroke: '#fff', 'stroke-width': 1 });
        c.appendChild(el('title', null, p.name + ': ' + FC.axes.fmtValue(p.v)));
        svg.appendChild(c);
      });
      // category label (wrapped at ~12 characters)
      if (angled) {
        const lx = cx + 4, ly = r.y + r.h + 14;
        svg.appendChild(text(lx, ly, g.label + (g.showN === false ? '' : ' (n = ' + g.values.length + ')'), { 'text-anchor': 'end', 'font-weight': 600, transform: 'rotate(-40 ' + lx + ' ' + ly + ')' }));
        return;
      }
      const words = String(g.label).match(/.{1,12}(\s|$|[-_])|.{1,12}/g) || [g.label];
      const maxLines = g.showN === false ? 3 : 2;
      words.slice(0, maxLines).forEach((w, k) => svg.appendChild(text(cx, r.y + r.h + 18 + 13 * k, w.trim(), { 'text-anchor': 'middle', 'font-weight': 600 })));
      if (g.showN !== false) svg.appendChild(text(cx, r.y + r.h + 18 + 13 * Math.min(2, words.length), 'n = ' + g.values.length, { 'text-anchor': 'middle', fill: MUTED, 'font-size': 10 }));
    });
    svg.appendChild(el('line', { x1: r.x, x2: r.x + r.w, y1: r.y + r.h, y2: r.y + r.h, stroke: INK }));
    return { svg, dropped };
  }

  function histOverlay(o) {
    const width = 560, height = 370;
    const legendW = 150;
    const top = o.subtitle ? 46 : 32;
    const r = { x: 58, y: top, w: width - 58 - 16 - legendW, h: height - top - 46 };
    const svg = frame(width, height, o.title, o.subtitle);
    const T = FC.transforms.make(o.axis.tf);
    const t0 = T.f(o.axis.range[0]), t1 = T.f(o.axis.range[1]);
    // y: normalized to the mode (highest bin = 1)
    const lin = FC.transforms.make({ type: 'linear' });
    yAxis(svg, r, lin, [0, 1.05], 'Normalized count (mode = 1)');
    // x axis
    let last = -Infinity;
    for (const tk of FC.axes.ticks(T, o.axis.range)) {
      const x = r.x + ((tk.t - t0) / (t1 - t0)) * r.w;
      if (x < r.x - 0.5 || x > r.x + r.w + 0.5) continue;
      svg.appendChild(el('line', { x1: x, x2: x, y1: r.y + r.h, y2: r.y + r.h + (tk.major ? 5 : 3), stroke: INK }));
      if (tk.label && x - last >= 28) { svg.appendChild(text(x, r.y + r.h + 18, tk.label, { 'text-anchor': 'middle' })); last = x; }
    }
    svg.appendChild(el('line', { x1: r.x, x2: r.x + r.w, y1: r.y + r.h, y2: r.y + r.h, stroke: INK }));
    svg.appendChild(text(r.x + r.w / 2, height - 8, o.xLabel, { 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600 }));
    // curves
    const g = el('g', { 'clip-path': null });
    for (const s of o.series) {
      const nb = s.counts.length;
      let max = 0;
      for (const c of s.counts) if (c > max) max = c;
      if (!max) continue;
      const pts = s.counts.map((c, i) => (r.x + ((i + 0.5) / nb) * r.w).toFixed(1) + ',' + (r.y + r.h - (c / max / 1.05) * r.h).toFixed(1));
      // filled area under the curve (semi-transparent, so overlapping samples stay visible)
      const base = (r.y + r.h).toFixed(1);
      const area = [(r.x + (0.5 / nb) * r.w).toFixed(1) + ',' + base].concat(pts, [(r.x + ((nb - 0.5) / nb) * r.w).toFixed(1) + ',' + base]);
      g.appendChild(el('polygon', { points: area.join(' '), fill: s.color, 'fill-opacity': s.dash ? 0.12 : 0.22, stroke: 'none' }));
      const line = el('polyline', { points: pts.join(' '), fill: 'none', stroke: s.color, 'stroke-width': s.width || 1.6, 'stroke-opacity': 0.9, 'stroke-dasharray': s.dash || null, 'stroke-linejoin': 'round' });
      line.appendChild(el('title', null, s.label));
      g.appendChild(line);
    }
    svg.appendChild(g);
    // legend
    let ly = r.y + 6;
    const lx = r.x + r.w + 18;
    for (const L of o.legend) {
      if (ly > r.y + r.h) break;
      svg.appendChild(el('line', { x1: lx, x2: lx + 22, y1: ly, y2: ly, stroke: L.color, 'stroke-width': 2.5, 'stroke-dasharray': L.dash || null }));
      const label = String(L.label);
      svg.appendChild(text(lx + 28, ly + 4, label.length > 18 ? label.slice(0, 17) + '…' : label));
      ly += 18;
    }
    return { svg };
  }

  function toSVGText(svg) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(svg);
  }

  /** Render an SVG element to a PNG blob (scale 2 = sharp on slides and in print). */
  function toPNG(svg, scale) {
    scale = scale || 2;
    const w = +svg.getAttribute('width'), hgt = +svg.getAttribute('height');
    const url = URL.createObjectURL(new Blob([toSVGText(svg)], { type: 'image/svg+xml;charset=utf-8' }));
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = Math.round(w * scale);
        c.height = Math.round(hgt * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('PNG export failed')); };
      img.src = url;
    });
  }

  FC.svgplots = { dotPlot, histOverlay, toSVGText, toPNG, PALETTE };
})(self.FC);
