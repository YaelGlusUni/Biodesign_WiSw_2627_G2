'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const MAX_SIDE = 2800;   // working resolution (long side, px) – high enough for tiny colonies
  const COLORS = ['#ff4d8d', '#3da5ff', '#ffb020', '#a070ff', '#19c3b0', '#ff7a3d', '#9be03c'];
  const DEFAULTS = { polarity: 'auto', sensitivity: 6, minDiam: 4, maxDiam: 150, edgeMargin: 4, split: true };
  const HINTS = {
    exclude: 'Draw around writing, labels or scratches to ignore them · tap an excluded area to bring it back',
    view: 'Drag to move · pinch or scroll to zoom',
    plate: 'Drag the yellow circle onto the inside edge of the plate · drag the handle or the edge to resize',
    edit: 'Tap a marked colony to remove it · tap empty agar to add a missed colony',
    region: 'Draw a loop around the area you want to count',
    regionCircle: 'Press at the centre of the area and drag outward',
  };

  /* ───────────── state ───────────── */
  const S = {
    img: null, imgData: null, W: 0, H: 0,
    plate: null, colonies: [], removed: [], regions: [], excluded: [],
    counted: false, stale: false, stats: null,
    mode: 'view', shape: 'free',
    view: { s: 1, tx: 0, ty: 0 }, needFit: false,
    rec: null, settings: { ...DEFAULTS },
    undo: [], dirty: false, draft: null, regionNum: 1,
  };

  /* ───────────── small helpers ───────────── */
  const sumN = (cols) => cols.reduce((a, c) => a + c.n, 0);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  const fmtInt = (n) => Math.round(n).toLocaleString();

  function pip(x, y, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const countIn = (cols, pts) => cols.reduce((a, c) => a + (pip(c.x, c.y, pts) ? c.n : 0), 0);
  function polyArea(pts) {
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y);
    return Math.abs(a / 2);
  }
  function bbox(pts) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  }
  /* Share of the plate's area covered by the polygon (grid sampling). */
  function areaFraction(pts, plate) {
    const step = plate.r / 120, r2 = plate.r * plate.r, b = bbox(pts);
    let inPlate = 0, inBoth = 0;
    for (let y = plate.cy - plate.r + step / 2; y < plate.cy + plate.r; y += step) {
      for (let x = plate.cx - plate.r + step / 2; x < plate.cx + plate.r; x += step) {
        const dx = x - plate.cx, dy = y - plate.cy;
        if (dx * dx + dy * dy > r2) continue;
        inPlate++;
        if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && pip(x, y, pts)) inBoth++;
      }
    }
    return inPlate ? inBoth / inPlate : 0;
  }
  const circlePts = (c, r) => Array.from({ length: 72 }, (_, i) => ({
    x: c.x + r * Math.cos((i / 72) * Math.PI * 2), y: c.y + r * Math.sin((i / 72) * Math.PI * 2),
  }));
  function decimate(pts, max = 300) {
    if (pts.length <= max) return pts;
    const k = pts.length / max;
    return Array.from({ length: max }, (_, i) => pts[Math.floor(i * k)]);
  }
  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  function loadImg(src) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('This image could not be opened'));
      im.src = src;
    });
  }
  const canvasBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));

  let toastTimer = 0;
  function toast(msg, ms = 2600) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }
  function busy(on, msg) {
    $('#busy').hidden = !on;
    if (msg) $('#busyMsg').textContent = msg;
  }

  /* ───────────── storage (IndexedDB) ───────────── */
  const DB = {
    db: null,
    open() {
      if (this.db) return Promise.resolve(this.db);
      return new Promise((res, rej) => {
        const r = indexedDB.open('colony-counter', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('plates', { keyPath: 'id' });
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => rej(r.error);
      });
    },
    async run(mode, fn) {
      const db = await this.open();
      return new Promise((res, rej) => {
        const tx = db.transaction('plates', mode);
        const req = fn(tx.objectStore('plates'));
        tx.oncomplete = () => res(req && req.result);
        tx.onerror = () => rej(tx.error);
        tx.onabort = () => rej(tx.error || new Error('Storage aborted'));
      });
    },
    put(rec) { return this.run('readwrite', (s) => s.put(rec)); },
    get(id) { return this.run('readonly', (s) => s.get(id)); },
    all() { return this.run('readonly', (s) => s.getAll()); },
    del(id) { return this.run('readwrite', (s) => s.delete(id)); },
  };

  /* ───────────── canvas & view ───────────── */
  const stage = $('#stage'), cv = $('#cv'), ctx = cv.getContext('2d');
  let dpr = 1, cw = 0, ch = 0, raf = 0;

  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = window.devicePixelRatio || 1; cw = r.width; ch = r.height;
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    cv.style.width = cw + 'px'; cv.style.height = ch + 'px';
    if (S.needFit) { S.needFit = false; fitView(); } else paint();
  }
  new ResizeObserver(resize).observe(stage);

  const draw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
  const fitScale = () => (S.W ? Math.min(cw / S.W, ch / S.H) : 1);
  const clampScale = (s) => Math.max(fitScale() * 0.5, Math.min(s, Math.max(fitScale() * 30, 8)));

  function fitView() {
    if (!S.img || !cw) { S.needFit = true; return; }
    let bx = 0, by = 0, bw = S.W, bh = S.H;
    if (S.plate) { const m = S.plate.r * 1.06; bx = S.plate.cx - m; by = S.plate.cy - m; bw = bh = 2 * m; }
    const s = Math.min(cw / bw, ch / bh);
    S.view = { s, tx: (cw - bw * s) / 2 - bx * s, ty: (ch - bh * s) / 2 - by * s };
    paint();
  }
  function zoomAt(p, f) {
    const v = S.view, ns = clampScale(v.s * f), k = ns / v.s;
    v.tx = p.x - (p.x - v.tx) * k; v.ty = p.y - (p.y - v.ty) * k; v.s = ns;
    draw();
  }

  function paint() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#14181c'; ctx.fillRect(0, 0, cw, ch);
    if (!S.img) return;
    const v = S.view;
    ctx.save();
    ctx.translate(v.tx, v.ty); ctx.scale(v.s, v.s);
    ctx.imageSmoothingEnabled = v.s < 2.5;
    ctx.drawImage(S.img, 0, 0);
    drawOverlays(ctx, v.s, true);
    ctx.restore();
  }

  function colonyColor(c) {
    if (c.g >= 0 && S.regions[c.g]) return S.regions[c.g].color;
    return c.src === 'manual' ? '#38e1ff' : '#4dff88';
  }

  function drawOverlays(c, s, ui) {
    const px = 1 / s, pl = S.plate;
    if (pl) {
      c.save();
      c.beginPath(); c.rect(0, 0, S.W, S.H); c.arc(pl.cx, pl.cy, pl.r, 0, Math.PI * 2, true);
      c.fillStyle = 'rgba(8,10,12,0.55)'; c.fill();
      c.restore();
      const editing = ui && S.mode === 'plate';
      c.lineWidth = (editing ? 2.5 : 1.5) * px;
      c.strokeStyle = editing ? '#ffd23f' : 'rgba(255,255,255,0.55)';
      c.beginPath(); c.arc(pl.cx, pl.cy, pl.r, 0, Math.PI * 2); c.stroke();
      if (editing) {
        const ri = pl.r * (1 - S.settings.edgeMargin / 100);
        c.setLineDash([6 * px, 5 * px]); c.lineWidth = 1.3 * px; c.strokeStyle = 'rgba(255,210,63,0.75)';
        c.beginPath(); c.arc(pl.cx, pl.cy, ri, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
        // resize handle
        c.beginPath(); c.arc(pl.cx + pl.r, pl.cy, 13 * px, 0, Math.PI * 2);
        c.fillStyle = '#ffd23f'; c.fill(); c.lineWidth = 2 * px; c.strokeStyle = '#2a2a2a'; c.stroke();
        c.beginPath();
        c.moveTo(pl.cx + pl.r - 6 * px, pl.cy); c.lineTo(pl.cx + pl.r + 6 * px, pl.cy);
        c.stroke();
        // centre cross
        c.strokeStyle = '#ffd23f'; c.lineWidth = 2 * px; c.beginPath();
        c.moveTo(pl.cx - 12 * px, pl.cy); c.lineTo(pl.cx + 12 * px, pl.cy);
        c.moveTo(pl.cx, pl.cy - 12 * px); c.lineTo(pl.cx, pl.cy + 12 * px); c.stroke();
      }
    }

    // excluded areas (writing, labels, scratches)
    for (const ex of S.excluded) {
      c.beginPath();
      ex.forEach((p, j) => (j ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.closePath();
      c.fillStyle = 'rgba(15,15,18,0.55)'; c.fill();
      c.save(); c.clip();
      const b = bbox(ex), stp = 10 * px;
      c.beginPath();
      for (let t = b.x0 - (b.y1 - b.y0); t < b.x1; t += stp) { c.moveTo(t, b.y1); c.lineTo(t + (b.y1 - b.y0), b.y0); }
      c.lineWidth = 1.5 * px; c.strokeStyle = 'rgba(255,90,90,0.55)'; c.stroke();
      c.restore();
      c.setLineDash([6 * px, 4 * px]); c.lineWidth = 2 * px; c.strokeStyle = '#ff5a5a';
      c.beginPath(); ex.forEach((p, j) => (j ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.closePath(); c.stroke();
      c.setLineDash([]);
    }

    // fractions
    for (const r of S.regions) {
      c.beginPath();
      r.pts.forEach((p, j) => (j ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.closePath();
      c.fillStyle = hexA(r.color, 0.14); c.fill();
      c.lineWidth = 2.5 * px; c.strokeStyle = r.color; c.stroke();
    }

    // colonies, batched by colour: dark halo pass, then colour pass
    const groups = new Map();
    for (const k of S.colonies) {
      const col = colonyColor(k);
      if (!groups.has(col)) groups.set(col, []);
      groups.get(col).push(k);
    }
    const minR = 4 * px;
    for (const pass of [0, 1]) {
      for (const [col, list] of groups) {
        c.beginPath();
        for (const k of list) {
          const rr = Math.max(k.r + 2 * px, minR);
          c.moveTo(k.x + rr, k.y); c.arc(k.x, k.y, rr, 0, Math.PI * 2);
        }
        c.lineWidth = (pass ? 1.7 : 3.8) * px;
        c.strokeStyle = pass ? col : 'rgba(0,0,0,0.6)';
        c.stroke();
      }
    }
    // clump counts
    c.font = `700 ${12 * px}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineJoin = 'round';
    for (const k of S.colonies) {
      if (k.n < 2) continue;
      const rr = Math.max(k.r + 2 * px, minR), x = k.x + rr * 0.72 + 6 * px, y = k.y - rr * 0.72 - 6 * px;
      c.lineWidth = 3.5 * px; c.strokeStyle = 'rgba(0,0,0,.85)'; c.strokeText(k.n, x, y);
      c.fillStyle = '#fff'; c.fillText(k.n, x, y);
    }

    // fraction labels
    c.font = `700 ${14 * px}px system-ui, sans-serif`;
    for (const r of S.regions) {
      const b = bbox(r.pts), txt = `${r.name} · ${r.count ?? 0}`;
      const tw = c.measureText(txt).width + 16 * px, th = 24 * px;
      let x = (b.x0 + b.x1) / 2, y = b.y0 - th / 2 - 4 * px;
      const topOnScreen = ui ? (y - th / 2) * s + S.view.ty : y - th / 2;
      if (topOnScreen < 0) y = b.y0 + th / 2 + 4 * px;
      c.fillStyle = r.color;
      roundRect(c, x - tw / 2, y - th / 2, tw, th, 6 * px); c.fill();
      c.fillStyle = '#fff'; c.fillText(txt, x, y + 0.5 * px);
    }

    // shape being drawn
    if (S.draft) {
      c.setLineDash([7 * px, 5 * px]); c.lineWidth = 2.5 * px; c.strokeStyle = '#fff';
      c.beginPath();
      if (S.draft.type === 'circle') c.arc(S.draft.c.x, S.draft.c.y, S.draft.r, 0, Math.PI * 2);
      else S.draft.pts.forEach((p, j) => (j ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.stroke(); c.setLineDash([]);
    }
  }
  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  /* ───────────── pointer / touch gestures ───────────── */
  const ptrs = new Map();
  let G = null;
  const evPt = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const toImg = (p) => ({ x: (p.x - S.view.tx) / S.view.s, y: (p.y - S.view.ty) / S.view.s });

  cv.addEventListener('pointerdown', (e) => {
    if (!S.img) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic / stale pointer */ }
    const p = evPt(e);
    ptrs.set(e.pointerId, p);
    if (ptrs.size === 2) { if (G && G.cancel) G.cancel(); G = pinchStart(); }
    else if (ptrs.size === 1) G = singleStart(p);
    else G = null;
  });
  cv.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    const p = evPt(e);
    ptrs.set(e.pointerId, p);
    if (G) G.move(p);
  });
  function endPtr(e) {
    if (!ptrs.has(e.pointerId)) return;
    const p = evPt(e);
    ptrs.delete(e.pointerId);
    if (!G) return;
    if (G.type === 'pinch') { if (ptrs.size < 2) G = null; return; }
    if (e.type === 'pointerup') G.end(p); else if (G.cancel) G.cancel();
    G = null;
  }
  cv.addEventListener('pointerup', endPtr);
  cv.addEventListener('pointercancel', endPtr);
  cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(evPt(e), Math.exp(-e.deltaY * 0.0015)); }, { passive: false });

  function pinchStart() {
    const [a, b] = [...ptrs.values()];
    const d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const m0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const v0 = { ...S.view };
    const P = { x: (m0.x - v0.tx) / v0.s, y: (m0.y - v0.ty) / v0.s };
    return {
      type: 'pinch',
      move() {
        const [a2, b2] = [...ptrs.values()];
        if (!b2) return;
        const d = Math.hypot(a2.x - b2.x, a2.y - b2.y) || 1;
        const m = { x: (a2.x + b2.x) / 2, y: (a2.y + b2.y) / 2 };
        const s = clampScale((v0.s * d) / d0);
        S.view = { s, tx: m.x - P.x * s, ty: m.y - P.y * s };
        draw();
      },
    };
  }

  function singleStart(p) {
    const t0 = performance.now(), v0 = { ...S.view }, ip = toImg(p);
    let moved = false;
    const panMove = (q) => {
      if (Math.hypot(q.x - p.x, q.y - p.y) > 8) moved = true;
      S.view.tx = v0.tx + (q.x - p.x); S.view.ty = v0.ty + (q.y - p.y);
      draw();
    };
    const pan = { type: 'pan', move: panMove, end() {} };
    const isTap = (q) => !moved && Math.hypot(q.x - p.x, q.y - p.y) < 10 && performance.now() - t0 < 700;

    if (S.mode === 'plate' && S.plate) {
      const pl = S.plate, tol = 30 / S.view.s;
      const d = Math.hypot(ip.x - pl.cx, ip.y - pl.cy);
      const onHandle = Math.hypot(ip.x - (pl.cx + pl.r), ip.y - pl.cy) < tol;
      if (onHandle || Math.abs(d - pl.r) < tol * 0.7) {
        return {
          type: 'resize',
          move(q) { const iq = toImg(q); pl.r = Math.max(20, Math.hypot(iq.x - pl.cx, iq.y - pl.cy)); plateChanged(); },
          end() { plateDone(); },
        };
      }
      if (d < pl.r) {
        const c0 = { x: pl.cx, y: pl.cy };
        return {
          type: 'move',
          move(q) { const iq = toImg(q); pl.cx = c0.x + iq.x - ip.x; pl.cy = c0.y + iq.y - ip.y; plateChanged(); },
          end() { plateDone(); },
        };
      }
      return pan;
    }
    if (S.mode === 'edit') return { type: 'edit', move: panMove, end(q) { if (isTap(q)) toggleColony(ip); } };
    if (S.mode === 'exclude') {
      S.draft = { type: 'free', pts: [ip] };
      return {
        type: 'draw',
        move(q) {
          if (Math.hypot(q.x - p.x, q.y - p.y) > 8) moved = true;
          const iq = toImg(q), last = S.draft.pts[S.draft.pts.length - 1];
          if (Math.hypot(iq.x - last.x, iq.y - last.y) * S.view.s > 3) { S.draft.pts.push(iq); draw(); }
        },
        end(q) {
          const pts = S.draft.pts; S.draft = null;
          if (isTap(q)) {                     // tap inside an excluded area → restore it
            const i = S.excluded.findIndex((ex) => pip(ip.x, ip.y, ex));
            if (i >= 0) { pushUndo(); S.excluded.splice(i, 1); runCount({ undo: false }); }
            else draw();
            return;
          }
          if (pts.length >= 6 && polyArea(pts) * S.view.s * S.view.s > 300) {
            pushUndo();
            S.excluded.push(decimate(pts));
            runCount({ undo: false });
          } else { draw(); toast('Draw a loop around the writing you want to ignore'); }
        },
        cancel() { S.draft = null; draw(); },
      };
    }
    if (S.mode === 'region') {
      if (S.shape === 'circle') {
        S.draft = { type: 'circle', c: ip, r: 0 };
        return {
          type: 'draw',
          move(q) { const iq = toImg(q); S.draft.r = Math.hypot(iq.x - ip.x, iq.y - ip.y); draw(); },
          end() {
            const d = S.draft; S.draft = null;
            if (d.r * S.view.s > 12) addRegion(circlePts(d.c, d.r)); else { draw(); toast('Drag outward to size the circle'); }
          },
          cancel() { S.draft = null; draw(); },
        };
      }
      S.draft = { type: 'free', pts: [ip] };
      return {
        type: 'draw',
        move(q) {
          const iq = toImg(q), last = S.draft.pts[S.draft.pts.length - 1];
          if (Math.hypot(iq.x - last.x, iq.y - last.y) * S.view.s > 3) { S.draft.pts.push(iq); draw(); }
        },
        end() {
          const pts = S.draft.pts; S.draft = null;
          if (pts.length >= 6 && polyArea(pts) * S.view.s * S.view.s > 500) addRegion(decimate(pts));
          else { draw(); toast('Draw a loop around the area you want to count'); }
        },
        cancel() { S.draft = null; draw(); },
      };
    }
    return pan;
  }

  /* ───────────── editing ───────────── */
  function snapshot() { return JSON.stringify({ c: S.colonies, rm: S.removed, rg: S.regions, n: S.regionNum, ex: S.excluded }); }
  function pushUndo() {
    S.undo.push(snapshot());
    if (S.undo.length > 50) S.undo.shift();
    $('#btnUndo').disabled = false;
    markDirty();
  }
  function undo() {
    const s = S.undo.pop();
    if (!s) return;
    const o = JSON.parse(s);
    S.colonies = o.c; S.removed = o.rm; S.regions = o.rg; S.regionNum = o.n; S.excluded = o.ex || [];
    $('#btnUndo').disabled = !S.undo.length;
    markDirty(); refresh();
  }

  function toggleColony(ip) {
    if (!S.plate) return;
    const tol = Math.max(16 / S.view.s, 3);
    let best = -1, bd = Infinity;
    S.colonies.forEach((c, i) => {
      const d = Math.hypot(c.x - ip.x, c.y - ip.y);
      if (d < Math.max(c.r + tol * 0.5, tol) && d < bd) { bd = d; best = i; }
    });
    if (best >= 0) {
      pushUndo();
      const [c] = S.colonies.splice(best, 1);
      if (c.src === 'auto') S.removed.push({ x: c.x, y: c.y });
    } else {
      if (Math.hypot(ip.x - S.plate.cx, ip.y - S.plate.cy) > S.plate.r) { toast('Tap inside the plate to add a colony'); return; }
      pushUndo();
      S.colonies.push({ x: ip.x, y: ip.y, r: (S.stats && S.stats.medR) || 5, n: 1, src: 'manual' });
      S.counted = true;
    }
    refresh();
  }

  function addRegion(pts) {
    pushUndo();
    const i = S.regionNum++;
    S.regions.push({ name: `Fraction ${i}`, color: COLORS[(i - 1) % COLORS.length], pts, frac: areaFraction(pts, S.plate) });
    refresh();
    const r = S.regions[S.regions.length - 1];
    toast(`${r.name}: ${r.count} colonies — tap its name in the panel to rename`);
  }

  function plateChanged() { if (S.counted) S.stale = true; draw(); }
  function plateDone() {
    for (const r of S.regions) r.frac = areaFraction(r.pts, S.plate);
    markDirty(); refresh();
  }

  /* recompute fraction membership + counts */
  function recalc() {
    for (const c of S.colonies) c.g = -1;
    S.regions.forEach((r, i) => {
      let n = 0;
      for (const c of S.colonies) if (pip(c.x, c.y, r.pts)) { n += c.n; if (c.g < 0) c.g = i; }
      r.count = n;
    });
  }
  function refresh() { recalc(); updatePanel(); draw(); }

  /* ───────────── counting ───────────── */
  async function runCount({ undo = true } = {}) {
    if (!S.img || !S.plate) return;
    busy(true, 'Counting colonies…');
    await nextFrame();
    try {
      const res = ColonyCounter.detect(S.imgData, S.plate, { ...S.settings, exclude: S.excluded });
      if (S.counted && undo) pushUndo(); else markDirty();
      const manual = S.colonies.filter((c) => c.src === 'manual');
      const auto = res.colonies.filter((c) => !S.removed.some((r) => Math.hypot(r.x - c.x, r.y - c.y) < Math.max(c.r, 5)));
      S.colonies = auto.concat(manual);
      S.stats = res.stats; S.counted = true; S.stale = false;
      refresh();
    } catch (err) {
      console.error(err);
      toast('Counting failed: ' + err.message);
    } finally {
      busy(false);
    }
  }

  /* ───────────── panel ───────────── */
  function updatePanel() {
    const total = sumN(S.colonies);
    $('#total').textContent = S.counted ? fmtInt(total) : '–';
    $('#btnCount').textContent = S.counted ? 'Count again' : 'Count colonies';
    const note = $('#countNote');
    note.classList.toggle('warn', S.stale);
    if (S.stale) note.textContent = 'Plate edge changed — tap “Count again” to update.';
    else if (S.counted) {
      const parts = [];
      const man = S.colonies.filter((c) => c.src === 'manual').length;
      const clumps = (S.stats && S.stats.clumps) || 0;
      if (clumps) parts.push(`${clumps} touching group${clumps > 1 ? 's' : ''} split`);
      if (man) parts.push(`${man} added by hand`);
      if (S.removed.length) parts.push(`${S.removed.length} removed by hand`);
      if (S.stats && S.stats.polarity) parts.push(`colonies ${S.stats.polarity > 0 ? 'lighter' : 'darker'} than agar`);
      note.textContent = parts.join(' · ');
    } else note.textContent = '';
    const nx = S.excluded.length;
    $('#exclRow').hidden = !nx;
    $('#exclText').textContent = `${nx} area${nx > 1 ? 's' : ''} excluded from counting`;
    renderRegions();
  }

  function renderRegions() {
    const ul = $('#regionList');
    ul.innerHTML = '';
    $('#regionEmpty').hidden = S.regions.length > 0;
    S.regions.forEach((r, i) => {
      const li = document.createElement('li');
      li.className = 'region';
      const est = r.frac > 0 ? r.count / r.frac : 0;
      li.innerHTML = `
        <span class="sw" style="background:${r.color}"></span>
        <input type="text" aria-label="Fraction name" autocomplete="off">
        <button class="del" title="Delete fraction" aria-label="Delete fraction">✕</button>
        <div class="st"><b>${fmtInt(r.count || 0)}</b> colonies · ${(r.frac * 100).toFixed(1)}% of plate${r.frac > 0.005 ? ` · ≈ ${fmtInt(est)} whole plate` : ''}</div>`;
      const inp = li.querySelector('input');
      inp.value = r.name;
      inp.addEventListener('input', () => { r.name = inp.value; markDirty(); draw(); });
      inp.addEventListener('change', () => { if (!r.name.trim()) { r.name = `Fraction ${i + 1}`; inp.value = r.name; draw(); } });
      li.querySelector('.del').addEventListener('click', () => {
        pushUndo(); S.regions.splice(i, 1); refresh();
      });
      ul.appendChild(li);
    });
  }

  function fillForm() {
    $('#plateName').value = S.rec.name || '';
    $('#plateDil').value = S.rec.dilution || '';
    $('#plateVol').value = S.rec.volume || '';
    $('#plateNotes').value = S.rec.notes || '';
    $('#plateName').classList.remove('need');
    fillSettings();
  }
  function readForm() {
    S.rec.name = $('#plateName').value.trim();
    S.rec.dilution = $('#plateDil').value.trim();
    S.rec.volume = $('#plateVol').value.trim();
    S.rec.notes = $('#plateNotes').value.trim();
  }
  for (const id of ['#plateName', '#plateDil', '#plateVol', '#plateNotes']) {
    $(id).addEventListener('input', () => { readForm(); markDirty(); if (id === '#plateName') $(id).classList.remove('need'); });
  }

  function fillSettings() {
    const st = S.settings;
    $('#sSens').value = st.sensitivity; $('#vSens').textContent = st.sensitivity;
    $('#sMin').value = st.minDiam; $('#vMin').textContent = st.minDiam + ' px';
    $('#sMax').value = st.maxDiam; $('#vMax').textContent = st.maxDiam + ' px';
    $('#sEdge').value = st.edgeMargin; $('#vEdge').textContent = st.edgeMargin + '%';
    $('#cSplit').checked = st.split;
    for (const b of $$('#polSeg button')) b.classList.toggle('on', b.dataset.pol === st.polarity);
  }
  function settingChanged() {
    fillSettings(); markDirty(); draw();
    if (S.counted) runCount();
  }
  const sliders = { '#sSens': 'sensitivity', '#sMin': 'minDiam', '#sMax': 'maxDiam', '#sEdge': 'edgeMargin' };
  for (const [id, key] of Object.entries(sliders)) {
    $(id).addEventListener('input', () => { S.settings[key] = +$(id).value; fillSettings(); draw(); });
    $(id).addEventListener('change', settingChanged);
  }
  $('#cSplit').addEventListener('change', (e) => { S.settings.split = e.target.checked; settingChanged(); });
  $('#btnClearExcl').addEventListener('click', () => {
    if (!S.excluded.length) return;
    pushUndo(); S.excluded = []; runCount({ undo: false });
  });
  $('#polSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.settings.polarity = b.dataset.pol; settingChanged();
  });
  $('#btnResetSettings').addEventListener('click', () => { S.settings = { ...DEFAULTS }; settingChanged(); });

  function markDirty() { S.dirty = true; setSaveState(); }
  function setSaveState() {
    const el = $('#saveState');
    if ($('#work').hidden) { el.textContent = ''; return; }
    el.textContent = S.dirty ? 'Not saved' : 'Saved';
    el.classList.toggle('unsaved', S.dirty);
  }

  /* ───────────── modes ───────────── */
  function setMode(m) {
    S.mode = m;
    for (const b of $$('#modeSeg button')) b.classList.toggle('on', b.dataset.mode === m);
    $('#shapeSeg').hidden = m !== 'region';
    for (const b of $$('#shapeSeg button')) b.classList.toggle('on', b.dataset.shape === S.shape);
    $('#hint').textContent = m === 'region' && S.shape === 'circle' ? HINTS.regionCircle : HINTS[m];
    draw();
  }
  $('#modeSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
  $('#shapeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.shape = b.dataset.shape; setMode('region');
  });
  $('#btnAddRegion').addEventListener('click', () => {
    if (!S.counted) { toast('Count the colonies first'); return; }
    setMode('region');
  });
  $('#btnUndo').addEventListener('click', undo);
  $('#btnFit').addEventListener('click', fitView);
  $('#btnCount').addEventListener('click', runCount);
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !$('#work').hidden && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); undo(); }
  });

  /* ───────────── navigation ───────────── */
  function showWork() {
    $('#home').hidden = true; $('#work').hidden = false; $('#btnBack').hidden = false;
    S.needFit = true; resize(); setSaveState();
  }
  async function showHome() {
    $('#work').hidden = true; $('#home').hidden = false; $('#btnBack').hidden = true;
    setSaveState();
    await renderHome();
  }
  $('#btnBack').addEventListener('click', () => {
    if (S.dirty && S.counted && !confirm('Leave this plate without saving it?')) return;
    showHome();
  });

  /* ───────────── loading images ───────────── */
  function setImage(src) {
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    const W = Math.round(w * k), H = Math.round(h * k);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, W, H);
    S.img = c; S.W = W; S.H = H;
    S.imgData = g.getImageData(0, 0, W, H);
  }

  async function startNew(src, meta = {}) {
    setImage(src);
    S.rec = { id: null, name: meta.name || '', notes: meta.notes || '', dilution: '', volume: '', created: Date.now() };
    S.colonies = []; S.removed = []; S.regions = []; S.excluded = []; S.regionNum = 1;
    S.counted = false; S.stale = false; S.stats = null; S.undo = []; S.draft = null;
    S.settings = { ...DEFAULTS };
    $('#btnUndo').disabled = true;
    S.plate = ColonyCounter.findPlate(S.imgData);
    const found = !!S.plate;
    if (!S.plate) S.plate = { cx: S.W / 2, cy: S.H / 2, r: Math.min(S.W, S.H) * 0.45 };
    fillForm(); showWork(); refresh();
    S.dirty = true; setSaveState();
    await runCount();
    setMode('view');
    toast(found
      ? 'Counted. Check the circle matches the plate (“Plate edge” to adjust) and fix any misses with “Add / remove”.'
      : 'Plate edge not found automatically — use “Plate edge” to place the circle, then tap “Count again”.', 5200);
    if (!found) setMode('plate');
  }

  async function loadFile(file) {
    if (!file) return;
    busy(true, 'Opening photo…');
    const url = URL.createObjectURL(file);
    try {
      const im = await loadImg(url);
      busy(false);
      await startNew(im);
    } catch (err) {
      busy(false);
      toast(err.message || 'Could not open that image');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  $('#btnCamera').addEventListener('click', () => $('#fileCamera').click());
  $('#btnGallery').addEventListener('click', () => $('#fileGallery').click());
  for (const id of ['#fileCamera', '#fileGallery']) {
    $(id).addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; loadFile(f); });
  }
  $('#btnSample').addEventListener('click', async () => {
    const { canvas, n } = makeSample();
    await startNew(canvas, { notes: `Synthetic sample, ${n} colonies placed` });
  });

  /* ───────────── save / open ───────────── */
  function requireName() {
    readForm();
    if (S.rec.name) return true;
    const inp = $('#plateName');
    inp.classList.add('need'); inp.focus();
    inp.scrollIntoView({ block: 'center', behavior: 'smooth' });
    toast('Please give the plate a name first');
    return false;
  }

  function makeThumb() {
    const c = document.createElement('canvas'); c.width = c.height = 160;
    const g = c.getContext('2d'), p = S.plate;
    g.drawImage(S.img, p.cx - p.r, p.cy - p.r, 2 * p.r, 2 * p.r, 0, 0, 160, 160);
    return c.toDataURL('image/jpeg', 0.75);
  }
  const plainColony = (c) => ({ x: c.x, y: c.y, r: c.r, n: c.n, src: c.src });

  async function savePlate() {
    if (!S.img || !requireName()) return;
    busy(true, 'Saving…');
    try {
      const image = S.rec.image || (await canvasBlob(S.img, 'image/jpeg', 0.9));
      const rec = {
        ...S.rec, id: S.rec.id || uid(), image, updated: Date.now(),
        plate: { ...S.plate }, colonies: S.colonies.map(plainColony), removed: S.removed,
        regions: S.regions.map((r) => ({ name: r.name, color: r.color, pts: r.pts, frac: r.frac })),
        regionNum: S.regionNum, excluded: S.excluded, settings: S.settings, counted: S.counted, stats: S.stats,
        total: sumN(S.colonies), thumb: makeThumb(),
      };
      await DB.put(rec);
      S.rec = rec; S.dirty = false; setSaveState();
      toast(`Saved “${rec.name}”`);
    } catch (err) {
      console.error(err);
      toast('Could not save: ' + err.message);
    } finally {
      busy(false);
    }
  }
  $('#btnSave').addEventListener('click', savePlate);

  async function openSaved(id) {
    busy(true, 'Opening…');
    try {
      const rec = await DB.get(id);
      const url = URL.createObjectURL(rec.image);
      const im = await loadImg(url);
      URL.revokeObjectURL(url);
      setImage(im);
      S.rec = rec; S.plate = { ...rec.plate };
      S.colonies = rec.colonies.map((c) => ({ ...c })); S.removed = rec.removed || [];
      S.regions = rec.regions.map((r) => ({ ...r })); S.regionNum = rec.regionNum || S.regions.length + 1;
      S.excluded = rec.excluded || [];
      S.settings = { ...DEFAULTS, ...rec.settings }; S.stats = rec.stats || null;
      S.counted = rec.counted !== false; S.stale = false; S.undo = []; S.draft = null;
      $('#btnUndo').disabled = true;
      fillForm(); showWork(); setMode('view'); refresh();
      S.dirty = false; setSaveState();
    } catch (err) {
      toast('Could not open plate: ' + err.message);
    } finally {
      busy(false);
    }
  }

  /* ───────────── home list ───────────── */
  let homeRecs = [];
  const selected = new Set();
  async function renderHome() {
    try { homeRecs = await DB.all(); } catch { homeRecs = []; }
    homeRecs.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    for (const id of [...selected]) if (!homeRecs.some((r) => r.id === id)) selected.delete(id);
    const ul = $('#plateList');
    ul.innerHTML = '';
    $('#emptyMsg').hidden = homeRecs.length > 0;
    for (const r of homeRecs) {
      const li = document.createElement('li');
      li.className = 'plate-item';
      const d = new Date(r.updated);
      li.innerHTML = `
        <label class="check"><input type="checkbox" aria-label="Select for export"></label>
        <img alt="">
        <div><div class="t"></div><div class="s"></div></div>
        <div class="b"><button class="btn open">Open</button><button class="btn danger del">Delete</button></div>`;
      li.querySelector('img').src = r.thumb;
      li.querySelector('.t').textContent = r.name;
      const nf = (r.regions || []).length;
      li.querySelector('.s').textContent =
        `${fmtInt(r.total ?? sumN(r.colonies))} colonies · ${nf} fraction${nf === 1 ? '' : 's'} · ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      const cb = li.querySelector('input');
      cb.checked = selected.has(r.id);
      cb.addEventListener('change', () => { cb.checked ? selected.add(r.id) : selected.delete(r.id); updateSel(); });
      li.querySelector('.open').addEventListener('click', () => openSaved(r.id));
      li.querySelector('.del').addEventListener('click', async () => {
        if (!confirm(`Delete “${r.name}”? This cannot be undone.`)) return;
        await DB.del(r.id); selected.delete(r.id); renderHome();
      });
      ul.appendChild(li);
    }
    updateSel();
  }
  function updateSel() {
    $('#btnExportSel').disabled = selected.size === 0;
    $('#btnExportSel').textContent = selected.size ? `Export ${selected.size} plate${selected.size > 1 ? 's' : ''} (.csv)` : 'Export selected (.csv)';
    $('#selAll').checked = homeRecs.length > 0 && selected.size === homeRecs.length;
  }
  $('#selAll').addEventListener('change', (e) => {
    selected.clear();
    if (e.target.checked) homeRecs.forEach((r) => selected.add(r.id));
    for (const cb of $$('#plateList input[type=checkbox]')) cb.checked = e.target.checked;
    updateSel();
  });
  $('#btnExportSel').addEventListener('click', () => {
    const recs = homeRecs.filter((r) => selected.has(r.id));
    if (!recs.length) return;
    const name = recs.length === 1 ? recs[0].name : `${recs.length}-plates`;
    deliver(new Blob([buildCSV(recs)], { type: 'text/csv;charset=utf-8' }), `colony-counts_${safeName(name)}_${today()}.csv`);
  });

  /* ───────────── export ───────────── */
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const safeName = (s) => (s || 'plate').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_').slice(0, 60);
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@]/.test(s) && isNaN(Number(s))) s = "'" + s;   // block spreadsheet formula injection
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function buildCSV(recs) {
    const head = ['Plate name', 'Date', 'Type', 'Area name', 'Colonies counted', 'Area (% of plate)',
      'Estimated whole-plate colonies', 'Dilution factor', 'Volume plated (mL)', 'CFU per mL', 'Notes'];
    const rows = [head];
    for (const r of recs) {
      const d = new Date(r.updated || Date.now());
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const df = parseFloat(String(r.dilution || '').replace(',', '.'));
      const vol = parseFloat(String(r.volume || '').replace(',', '.'));
      const cfu = (est) => (df > 0 && vol > 0 && est !== '' ? +(est * df / vol).toPrecision(4) : '');
      const total = sumN(r.colonies);
      rows.push([r.name, date, 'Whole plate', 'Whole plate', total, 100, total, r.dilution, r.volume, cfu(total), r.notes]);
      for (const g of r.regions || []) {
        const n = countIn(r.colonies, g.pts);
        const frac = g.frac ?? areaFraction(g.pts, r.plate);
        const est = frac > 0 ? Math.round(n / frac) : '';
        rows.push([r.name, date, 'Fraction', g.name, n, +(frac * 100).toFixed(2), est, r.dilution, r.volume, cfu(est), r.notes]);
      }
    }
    return '﻿' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  async function deliver(blob, name) {
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare) {
      const file = new File([blob], name, { type: blob.type.split(';')[0] });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); return; }
        catch (err) { if (err.name === 'AbortError') return; }
      }
    }
    download(blob, name);
    toast(`Exported ${name}`);
  }

  $('#btnExport').addEventListener('click', () => {
    if (!S.counted) { toast('Count the colonies first'); return; }
    if (!requireName()) return;
    const rec = { ...S.rec, updated: Date.now(), plate: S.plate, colonies: S.colonies, regions: S.regions };
    deliver(new Blob([buildCSV([rec])], { type: 'text/csv;charset=utf-8' }), `colony-counts_${safeName(S.rec.name)}_${today()}.csv`);
  });

  $('#btnImage').addEventListener('click', async () => {
    if (!S.img) return;
    readForm();
    const p = S.plate, m = p.r * 1.06;
    const x0 = Math.max(0, p.cx - m), y0 = Math.max(0, p.cy - m);
    const x1 = Math.min(S.W, p.cx + m), y1 = Math.min(S.H, p.cy + m);
    const px = Math.max(S.W, S.H) / 1400, band = 64 * px;
    const c = document.createElement('canvas');
    c.width = Math.round(x1 - x0); c.height = Math.round(y1 - y0 + band);
    const g = c.getContext('2d');
    g.fillStyle = '#14181c'; g.fillRect(0, 0, c.width, c.height);
    g.save(); g.translate(-x0, band - y0);
    g.drawImage(S.img, 0, 0);
    const mode = S.mode; S.mode = 'view';
    drawOverlays(g, 1 / px, false);
    S.mode = mode;
    g.restore();
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = `700 ${22 * px}px system-ui, sans-serif`;
    const fr = S.regions.map((r) => `${r.name}: ${r.count}`).join('   ');
    g.fillText(`${S.rec.name || 'Unnamed plate'} — ${sumN(S.colonies)} colonies`, 14 * px, band * 0.35);
    g.font = `500 ${15 * px}px system-ui, sans-serif`; g.fillStyle = '#c9d3d7';
    g.fillText(fr || new Date().toLocaleString(), 14 * px, band * 0.75);
    const blob = await canvasBlob(c, 'image/jpeg', 0.9);
    deliver(blob, `colonies_${safeName(S.rec.name)}_${today()}.jpg`);
  });

  /* ───────────── synthetic sample plate ───────────── */
  function makeSample() {
    const W = 1500, H = 1300, c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.fillStyle = '#1d2226'; g.fillRect(0, 0, W, H);
    const cx = 760, cy = 640, R = 560;
    g.beginPath(); g.arc(cx, cy, R + 26, 0, Math.PI * 2); g.fillStyle = '#5d6469'; g.fill();
    g.beginPath(); g.arc(cx, cy, R + 14, 0, Math.PI * 2); g.fillStyle = '#9aa1a4'; g.fill();
    const agar = g.createRadialGradient(cx - 120, cy - 140, 40, cx, cy, R);
    agar.addColorStop(0, '#d9b36a'); agar.addColorStop(1, '#b38a45');
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fillStyle = agar; g.fill();
    // handwritten label on the plate bottom, seen through the agar
    g.save();
    g.filter = 'blur(1px)';
    g.fillStyle = 'rgba(20,28,60,0.85)';
    g.textBaseline = 'top';
    g.font = 'bold 64px "Segoe Print", "Comic Sans MS", cursive';
    g.fillText('E. coli 10-4', cx - 330, cy - 300);
    g.font = 'bold 46px "Segoe Print", "Comic Sans MS", cursive';
    g.fillText('rep 2  YG', cx - 330, cy - 205);
    g.restore();
    const onLabel = (x, y, r) => x > cx - 350 - r && x < cx + 120 + r && y > cy - 315 - r && y < cy - 130 + r;
    const placed = [];
    let n = 0;
    while (n < 160) {
      let x, y, r = 5 + rnd() * 11;
      if (placed.length && rnd() < 0.12) {                // some touching pairs
        const o = placed[Math.floor(rnd() * placed.length)], a = rnd() * Math.PI * 2;
        x = o.x + Math.cos(a) * (o.r + r) * 0.95; y = o.y + Math.sin(a) * (o.r + r) * 0.95;
      } else {
        const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * (R - 40);
        x = cx + Math.cos(a) * d; y = cy + Math.sin(a) * d;
      }
      if (Math.hypot(x - cx, y - cy) > R - 30) continue;
      if (onLabel(x, y, r + 4)) continue;
      if (placed.some((o) => Math.hypot(o.x - x, o.y - y) < (o.r + r) * 0.8)) continue;
      placed.push({ x, y, r }); n++;
      const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      gr.addColorStop(0, '#fffaf0'); gr.addColorStop(0.8, '#f3e6c4'); gr.addColorStop(1, 'rgba(240,225,185,0.6)');
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = gr; g.fill();
    }
    const id = g.getImageData(0, 0, W, H), d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const e = (rnd() - 0.5) * 12;
      d[i] += e; d[i + 1] += e; d[i + 2] += e;
    }
    g.putImageData(id, 0, 0);
    // glare streak
    g.save(); g.globalAlpha = 0.18; g.strokeStyle = '#fff'; g.lineWidth = 14;
    g.beginPath(); g.arc(cx, cy, R - 6, Math.PI * 1.1, Math.PI * 1.45); g.stroke(); g.restore();
    return { canvas: c, n };
  }

  /* ───────────── boot ───────────── */
  window.ColonyApp = { state: S };   // handy for debugging in the browser console
  renderHome();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
