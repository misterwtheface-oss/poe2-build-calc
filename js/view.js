/* Tree renderer + input: canvas 2D, world units = tree coordinates, game art at 4K sprite scale (SPEC.md section 5). */
(function (root) {
  'use strict';

  const S = 0.6;                 // world units per 4K sprite pixel
  const U = 1.353 * S;           // world units per 1080p sprite pixel (4K / 1080p frame size = 138 / 102)
  const ICON_IN_FRAME = 0.72;    // icon diameter as a share of its frame
  const HUB_ART = 2600;          // class illustration diameter in the hub
  const TAP_SLOP = 8;
  const GLOW_SCALE = 1.0;        // mastery glow size = art px in world units (D-012: official x1.35 is on a smaller copy;
                                 // measured against the official tree's falloff, 1.35 x 0.74)
  const DIM_ALPHA = 0.4;        // locked / anointment-only nodes (official tree hides them; D-014, D-015): app styling
  const GLOW_MIN_Z = 0.04;       // glows load and draw from this zoom in (whole-tree view would fetch all 72 images)
  const RIM = 600;               // world units of backdrop kept around the tree's outermost nodes
  const SLACK = 0.3;             // share of the screen that may pan past the rim (room for the phone card)
  const LINE_BANDS = 4;          // stripes kept per link (TRE-18: 9-19 texture rows cost half the frame; 4 look the same)
  const SETTLE_MS = 140;         // after the last camera move, redraw at full pixel density (TRE-18)

  function img(src) { const i = new Image(); i.decoding = 'async'; i.src = src; return i; }
  const ready = i => i && i.complete && i.naturalWidth > 0;

  class TreeView {
    constructor(canvas, art, hooks) {
      this.cv = canvas; this.cx = canvas.getContext('2d');
      this.art = art; this.hooks = hooks;
      this.sheet = { frames: img(art.frames.src), iconsLo: img(art.icons.lo), iconsHi: null };
      this.sheet.frames.onload = this.sheet.iconsLo.onload = () => this.draw();
      this.images = {};
      this.z = 0.02; this.wx = 0; this.wy = 0;
      this.hover = null; this.preview = null; this.match = null;
      this.lineStyle = this.lineStyles(art.lines.passive);
      this.bindInput();
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    }

    image(key) {
      const src = this.art.art[key] || (key.startsWith('bg.') ? this.art.bg[key.slice(3)] : null);
      if (!src) return null;
      if (!this.images[key]) { this.images[key] = img(src); this.images[key].onload = () => this.draw(); }
      return this.images[key];
    }

    // game line textures -> concentric bands, outermost first: each texture row from the edge to the centre becomes a
    // stroke as wide as its distance from the centre line, so the stroked link reproduces the texture's cross-section
    lineStyles(prof) {
      const out = {};
      for (const [st, p] of Object.entries(prof)) {
        const rows = p.px;
        const c = rows.reduce((best, r, i) => (r[3] >= 250 ? i : best), 0) + rows.findIndex(r => r[3] >= 250);
        const mid = Math.round(c / 2);
        const bands = [];
        for (let i = 0; i <= mid; i++) {
          const [r, g, b, a] = rows[i];
          if (a < 6) continue;
          bands.push({ w: (2 * (mid - i) + 1) * U, color: `rgba(${r},${g},${b},${(a / 255).toFixed(3)})` });
        }
        // keep LINE_BANDS stripes spread from the outermost to the centre line (each drawn over the wider ones)
        const keep = bands.length <= LINE_BANDS ? bands
          : [...new Set(Array.from({ length: LINE_BANDS }, (_, k) => Math.round(k * (bands.length - 1) / (LINE_BANDS - 1))))].map(i => bands[i]);
        out[st] = { bands: keep, w: bands.length ? bands[0].w : 8 };
      }
      return out;
    }

    setModel(model) {
      this.m = model;
      this.lineStyle = this.lineStyles(this.art.lines[model.kind]);
      this.index();
      this.fit();
    }

    // ascendancy nodes live far outside the tree; the chosen one is drawn in the hub at true scale, its box centred on
    // the hub (D-017: the largest reaches 1,487 units, the innermost main nodes sit from 1,613)
    ascOffset(id) {
      if (!this.ascBox) {
        this.ascBox = {};
        for (const n of this.m.nodes.values()) if (n.a) {
          const b = this.ascBox[n.a] || (this.ascBox[n.a] = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 });
          b.x0 = Math.min(b.x0, n.x); b.y0 = Math.min(b.y0, n.y); b.x1 = Math.max(b.x1, n.x); b.y1 = Math.max(b.y1, n.y);
        }
      }
      const b = this.ascBox[id];
      return b ? { dx: -(b.x0 + b.x1) / 2, dy: -(b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0 } : { dx: 0, dy: 0, w: 0, h: 0 };
    }
    pos(n) {
      if (n.a) { const o = this.ascOffset(n.a); return [n.x + o.dx, n.y + o.dy]; }
      return [n.x, n.y];
    }

    frameOf(n, state) {
      const f = this.art.frames.f;
      if (n.k === 'root') return null;
      return n.f ? f[`${n.f}.${state}`] : null;
    }
    radius(n) {
      if (n.k === 'root') return 120;
      const fr = this.frameOf(n, 'n');
      if (fr) return fr[2] * S / 2;
      const ic = n.i && this.art.icons.f[n.i];
      return ic ? ic[2] * S / 2 : 30;
    }

    index() {
      this.ascBox = null;
      this.grid = new Map();
      this.bounds = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 };
      for (const n of this.m.nodes.values()) {
        n.r = this.radius(n);
        if (n.a) continue;
        const b = this.bounds;
        b.x0 = Math.min(b.x0, n.x); b.y0 = Math.min(b.y0, n.y); b.x1 = Math.max(b.x1, n.x); b.y1 = Math.max(b.y1, n.y);
        const k = `${Math.floor(n.x / 500)},${Math.floor(n.y / 500)}`;
        (this.grid.get(k) || this.grid.set(k, []).get(k)).push(n);
      }
    }

    // ---- camera
    resize() {
      const p = this.cv.parentElement, dpr = Math.min(window.devicePixelRatio || 1, 3);
      this.W = p.clientWidth; this.H = p.clientHeight; this.dpr = dpr;
      this.pd = 0; // pixel density the canvas holds now (paint sets it: full at rest, half while moving)
      this.cv.style.width = this.W + 'px'; this.cv.style.height = this.H + 'px';
      if (this.ascPending) this.focusAsc();
      else if (!this.fitted && this.m) this.fit();
      this.draw();
    }
    fit() {
      if (!this.W || !this.m) return;
      const b = this.box();
      this.z = this.zMin();
      this.wx = (b.x0 + b.x1) / 2; this.wy = (b.y0 + b.y1) / 2;
      this.fitted = true; this.draw();
    }
    // camera onto the hub: the chosen ascendancy fitted with a rim
    focusAsc() {
      if (!this.m || !this.m.asc) return;
      if (!this.W) { this.ascPending = true; return; }
      this.ascPending = false;
      const o = this.ascOffset(this.m.asc), h = Math.max(o.w, o.h) / 2 + 150;
      this.wx = 0; this.wy = 0; this.z = Math.min(this.W, this.H) / (2 * h); this.fitted = true; this.draw();
    }
    // camera bounds: the tree plus a rim; zoom stops at Show all, panning keeps the tree in view
    box() {
      const b = this.bounds;
      return { x0: b.x0 - RIM, y0: b.y0 - RIM, x1: b.x1 + RIM, y1: b.y1 + RIM };
    }
    zMin() { const b = this.box(); return Math.min(this.W / (b.x1 - b.x0), this.H / (b.y1 - b.y0)); }
    clamp() {
      if (!this.W || !this.m) return;
      const b = this.box();
      this.z = Math.min(this.zMax(), Math.max(this.zMin(), this.z));
      const axis = (c, lo, hi, span) => {
        const half = span / 2 / this.z, slack = span * SLACK / this.z;
        const min = lo + half - slack, max = hi - half + slack;
        return min > max ? (lo + hi) / 2 : Math.min(max, Math.max(min, c));
      };
      this.wx = axis(this.wx, b.x0, b.x1, this.W); this.wy = axis(this.wy, b.y0, b.y1, this.H);
    }
    zMax() { return 2.2 / S / 2; }
    centerOn(n, z) {
      const [x, y] = this.pos(n);
      this.wx = x; this.wy = y; if (z) this.z = z; this.fitted = true; this.draw();
    }
    zoomAt(f, sx, sy) {
      const z = Math.min(this.zMax(), Math.max(this.zMin(), this.z * f));
      const [wx, wy] = this.toWorld(sx, sy);
      this.z = z;
      this.wx = wx - (sx - this.W / 2) / z; this.wy = wy - (sy - this.H / 2) / z;
      this.draw();
    }
    toWorld(sx, sy) { return [this.wx + (sx - this.W / 2) / this.z, this.wy + (sy - this.H / 2) / this.z]; }
    toScreen(x, y) { return [(x - this.wx) * this.z + this.W / 2, (y - this.wy) * this.z + this.H / 2]; }

    // ---- input
    bindInput() {
      const cv = this.cv, ptrs = new Map();
      let drag = null, pinch = null, moved = false;
      cv.addEventListener('pointerdown', e => {
        cv.setPointerCapture(e.pointerId);
        ptrs.set(e.pointerId, [e.offsetX, e.offsetY]);
        if (ptrs.size === 1) { drag = { x: e.offsetX, y: e.offsetY, wx: this.wx, wy: this.wy }; moved = false; }
        if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()];
          pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: this.z, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
          moved = true;
        }
      });
      cv.addEventListener('pointermove', e => {
        if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, [e.offsetX, e.offsetY]);
        if (pinch && ptrs.size >= 2) {
          const [a, b] = [...ptrs.values()];
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
          const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
          this.wx -= (mx - pinch.mx) / this.z; this.wy -= (my - pinch.my) / this.z;
          pinch.mx = mx; pinch.my = my;
          this.zoomAt((pinch.z * d / pinch.d) / this.z, mx, my);
          return;
        }
        if (drag && ptrs.size === 1) {
          const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
          if (!moved && Math.hypot(dx, dy) > TAP_SLOP) moved = true;
          if (moved) { this.wx = drag.wx - dx / this.z; this.wy = drag.wy - dy / this.z; this.draw(); }
          return;
        }
        if (e.pointerType === 'mouse') this.setHover(this.hit(e.offsetX, e.offsetY), e.offsetX, e.offsetY);
      });
      const up = e => {
        const wasTap = drag && !moved && ptrs.size === 1;
        ptrs.delete(e.pointerId);
        if (ptrs.size < 2) pinch = null;
        if (ptrs.size === 0) drag = null;
        if (wasTap && e.type === 'pointerup') {
          const n = this.hit(e.offsetX, e.offsetY);
          this.hooks.tap(n, e.pointerType, e.offsetX, e.offsetY);
        }
        if (ptrs.size === 1) { const [p] = [...ptrs.values()]; drag = { x: p[0], y: p[1], wx: this.wx, wy: this.wy }; }
      };
      cv.addEventListener('pointerup', up);
      cv.addEventListener('pointercancel', up);
      cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !drag) this.setHover(null); });
      cv.addEventListener('wheel', e => { e.preventDefault(); this.zoomAt(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY); }, { passive: false });
    }
    setHover(n, sx, sy) {
      if (n === this.hover) { if (n) this.hooks.hover(n, sx, sy); return; }
      this.hover = n; this.hooks.hover(n, sx, sy); this.draw();
    }
    hit(sx, sy) {
      const [x, y] = this.toWorld(sx, sy);
      const slop = 14 / this.z;
      let best = null, bd = Infinity;
      const test = n => {
        const [nx, ny] = this.pos(n);
        const d = Math.hypot(nx - x, ny - y);
        if (d < Math.max(n.r, slop) && d < bd) { best = n; bd = d; }
      };
      if (this.m.asc) for (const n of this.m.nodes.values()) if (n.a === this.m.asc) test(n);
      const gx = Math.floor(x / 500), gy = Math.floor(y / 500);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const n of this.grid.get(`${gx + i},${gy + j}`) || []) test(n);
      return best;
    }

    // ---- drawing
    draw() {
      if (this.raf || !this.W) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); });
    }
    paint() {
      const c = this.cx, m = this.m;
      if (!m) return;
      this.clamp();
      // while the camera moves (pan / pinch / wheel), draw at half density; SETTLE_MS after the last move, full again
      const cam = `${this.wx},${this.wy},${this.z}`, moved = this.cam != null && cam !== this.cam;
      this.cam = cam;
      if (moved) { clearTimeout(this.settle); this.settle = setTimeout(() => { this.settle = 0; this.draw(); }, SETTLE_MS); }
      const pd = this.settle ? Math.max(1, this.dpr / 2) : this.dpr;
      if (pd !== this.pd) { this.pd = pd; this.cv.width = Math.round(this.W * pd); this.cv.height = Math.round(this.H * pd); }
      c.setTransform(pd, 0, 0, pd, 0, 0);
      c.fillStyle = m.kind === 'atlas' ? '#05050c' : '#070605';
      c.fillRect(0, 0, this.W, this.H);
      c.setTransform(pd * this.z, 0, 0, pd * this.z, pd * (this.W / 2 - this.wx * this.z), pd * (this.H / 2 - this.wy * this.z));
      const view = { x0: this.wx - this.W / 2 / this.z, y0: this.wy - this.H / 2 / this.z, x1: this.wx + this.W / 2 / this.z, y1: this.wy + this.H / 2 / this.z };
      const hiNeeded = this.z * S * this.dpr > 0.55;
      if (hiNeeded && !this.sheet.iconsHi) { this.sheet.iconsHi = img(this.art.icons.src); this.sheet.iconsHi.onload = () => this.draw(); }
      this.icons = hiNeeded && ready(this.sheet.iconsHi) ? [this.sheet.iconsHi, 1] : [this.sheet.iconsLo, 0.5];

      this.backdrop(c, view);
      this.glows(c, view);
      const shown = n => n && (!n.a || n.a === m.asc);
      const nodes = [...m.nodes.values()].filter(shown);
      // links inside the main tree or inside the chosen ascendancy; the graph's ascendancy-start to class-start link stays hidden
      this.layer(c, nodes, view, m.data.edges.filter(e => { const a = m.nodes.get(e[0]), b = m.nodes.get(e[1]); return shown(a) && shown(b) && !a.a === !b.a; }));
    }

    backdrop(c, view) {
      const m = this.m;
      if (m.kind === 'passive') {
        // the hub shows the class illustration, replaced by the ascendancy's once one is chosen (same 1500 px round art)
        const cls = m.cls && this.image(m.asc || m.cls.name);
        if (cls && ready(cls)) {
          c.save(); c.beginPath(); c.arc(0, 0, HUB_ART / 2, 0, Math.PI * 2); c.clip();
          c.drawImage(cls, -HUB_ART / 2, -HUB_ART / 2, HUB_ART, HUB_ART); c.restore();
        }
      } else {
        const g = this.image('bg.atlas');
        const b = this.bounds;
        if (ready(g)) {
          const w = (b.x1 - b.x0) * 1.6, h = w * g.naturalHeight / g.naturalWidth;
          c.drawImage(g, (b.x0 + b.x1) / 2 - w / 2, (b.y0 + b.y1) / 2 - h / 2, w, h);
        }
        for (const n of m.nodes.values()) {
          if (n.k !== 'root') continue;
          const key = n.st == null ? 'atlasMain' : 'st.' + m.data.subtrees.find(s => s.idx === n.st).id;
          const im = this.image(key);
          if (!ready(im)) continue;
          const d = n.st == null ? 3200 : 1400;
          c.drawImage(im, n.x - d / 2, n.y - d / 2, d, d);
        }
      }
    }

    // mastery glows behind their groups (D-011, official web tree renderMastery): art at GLOW_SCALE x its size, centred on the
    // mastery's spot; 20 % alpha until a notable / keystone of the group is allocated, then full alpha + 0.25 brighter
    glows(c, view) {
      const gl = this.m.data.glows;
      if (!gl || this.z < GLOW_MIN_Z) return;
      for (const g of gl) {
        const w = g.w * GLOW_SCALE, h = g.h * GLOW_SCALE;
        if (g.x + w / 2 < view.x0 || g.x - w / 2 > view.x1 || g.y + h / 2 < view.y0 || g.y - h / 2 > view.y1) continue;
        const im = this.image('m.' + g.m);
        if (!ready(im)) continue;
        const lit = g.ids.some(id => this.m.alloc.has(id));
        c.globalAlpha = lit ? 1 : 0.2;
        c.drawImage(lit ? this.litGlow(g.m, im) : im, g.x - w / 2, g.y - h / 2, w, h);
      }
      c.globalAlpha = 1;
    }
    // the official allocated filter adds 0.25 to each colour channel (colour matrix offset): image + 64 grey under its alpha
    litGlow(key, im) {
      this.lit = this.lit || {};
      if (!this.lit[key]) {
        const cv = document.createElement('canvas'), add = document.createElement('canvas');
        cv.width = add.width = im.naturalWidth; cv.height = add.height = im.naturalHeight;
        const a = add.getContext('2d');
        a.drawImage(im, 0, 0); a.globalCompositeOperation = 'source-in'; a.fillStyle = 'rgb(64,64,64)'; a.fillRect(0, 0, add.width, add.height);
        const x = cv.getContext('2d');
        x.drawImage(im, 0, 0); x.globalCompositeOperation = 'lighter'; x.drawImage(add, 0, 0);
        this.lit[key] = cv;
      }
      return this.lit[key];
    }

    nodeState(n) {
      const m = this.m;
      if (m.alloc.has(n.id)) return 'a';
      if (this.preview && this.preview.path && this.preview.pathSet.has(n.id)) return 'c';
      return 'n';
    }

    layer(c, nodes, view, edges) {
      const m = this.m, z = this.z;
      const pv = this.preview;
      const inView = (x, y, r) => x + r > view.x0 && x - r < view.x1 && y + r > view.y0 && y - r < view.y1;
      // edges, batched per state
      const paths = { n: new Path2D(), i: new Path2D(), a: new Path2D(), r: new Path2D(), d: new Path2D() };
      for (const [a, b, arc, dcx, dcy] of edges) {
        const na = m.nodes.get(a), nb = m.nodes.get(b);
        if (!na || !nb) continue;
        const [ax, ay] = this.pos(na), [bx, by] = this.pos(nb);
        if (Math.max(ax, bx) < view.x0 || Math.min(ax, bx) > view.x1 || Math.max(ay, by) < view.y0 || Math.min(ay, by) > view.y1) continue;
        const aa = m.alloc.has(a), ab = m.alloc.has(b);
        let st = aa && ab ? 'a' : 'n';
        if (pv) {
          if (pv.pathSet && (pv.pathSet.has(a) || aa) && (pv.pathSet.has(b) || ab) && st !== 'a') st = 'i';
          if (pv.removeSet && (pv.removeSet.has(a) || pv.removeSet.has(b)) && st === 'a') st = 'r';
        }
        const p = paths[st === 'n' && (m.dim(na) || m.dim(nb)) ? 'd' : st];
        p.moveTo(ax, ay);
        if (arc) { // centre from build_data (official drawPathBetweenNodes), shorter way round
          const cx = ax + dcx, cy = ay + dcy, r = m.data.radii[arc];
          const a0 = Math.atan2(ay - cy, ax - cx), a1 = Math.atan2(by - cy, bx - cx);
          let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
          p.arc(cx, cy, r, a0, a1, d < 0);
          continue;
        }
        p.lineTo(bx, by);
      }
      c.lineCap = 'round';
      const minW = 1.4 / z;
      for (const st of ['d', 'n', 'i', 'a', 'r']) {
        const ls = this.lineStyle[st === 'r' || st === 'd' ? 'n' : st];
        c.globalAlpha = st === 'd' ? DIM_ALPHA : 1; // links to locked / anointment-only nodes (D-015)
        if (ls.w < minW) { // zoomed far out: one flat stroke in the line's body colour
          c.strokeStyle = st === 'r' ? '#b03a2e' : st === 'a' ? '#e8c46a' : st === 'i' ? '#c8955a' : '#4a4436';
          c.lineWidth = minW; c.stroke(paths[st]); continue;
        }
        for (const b of ls.bands) { c.strokeStyle = b.color; c.lineWidth = b.w; c.stroke(paths[st]); }
        if (st === 'r') { c.strokeStyle = 'rgba(200,60,40,0.75)'; c.lineWidth = ls.w * 0.45; c.stroke(paths[st]); }
      }
      c.globalAlpha = 1;

      // nodes
      const frames = this.sheet.frames, [isheet, ik] = this.icons;
      const tiny = 138 * S * z < 9; // small frames under ~9 px: round dots, batched per colour
      const dots = tiny ? { a: new Path2D(), c: new Path2D(), big: new Path2D(), n: new Path2D() } : null;
      for (const n of nodes) {
        const [x, y] = this.pos(n);
        if (!inView(x, y, n.r * 2.5)) continue;
        const st = this.nodeState(n);
        if (tiny) {
          const p = dots[st === 'n' && (n.k === 'keystone' || n.k === 'notable' || n.k === 'root') ? 'big' : st];
          const r = Math.max(n.r * 0.7, 1.6 / z);
          p.moveTo(x + r, y); p.arc(x, y, r, 0, Math.PI * 2);
          continue;
        }
        if (n.k === 'root') { this.drawRoot(c, n, x, y); continue; }
        const base = m.dim(n) ? DIM_ALPHA : 1; // anointment-only / unmet unlock: shown dimmed, not allocatable (D-014, D-015)
        const fr = this.frameOf(n, st);
        const ic = n.i && this.art.icons.f[n.i];
        if (ic && ready(isheet)) {
          const d = fr ? fr[2] * S * ICON_IN_FRAME : ic[2] * S;
          c.globalAlpha = base * (st === 'a' ? 1 : st === 'c' ? 0.85 : 0.5);
          c.drawImage(isheet, ic[0] * ik, ic[1] * ik, ic[2] * ik, ic[3] * ik, x - d / 2, y - d / 2, d, d);
          c.globalAlpha = base;
        }
        if (fr && ready(frames)) {
          const w = fr[2] * S, h = fr[3] * S;
          c.globalAlpha = base;
          c.drawImage(frames, fr[0], fr[1], fr[2], fr[3], x - w / 2, y - h / 2, w, h);
        }
        c.globalAlpha = 1;
        if (this.match && this.match.has(n.id)) {
          c.strokeStyle = '#ffd86a'; c.lineWidth = Math.max(6, 2.5 / z);
          c.beginPath(); c.arc(x, y, n.r * 1.25, 0, Math.PI * 2); c.stroke();
        }
        if (this.hover === n || (this.selected === n)) {
          c.strokeStyle = 'rgba(255,240,200,0.9)'; c.lineWidth = Math.max(4, 1.5 / z);
          c.beginPath(); c.arc(x, y, n.r * 1.08, 0, Math.PI * 2); c.stroke();
        }
      }
      if (dots) {
        for (const [k, col] of [['n', '#3e3a32'], ['big', '#6d6450'], ['c', '#b09a68'], ['a', '#e8c46a']]) { c.fillStyle = col; c.fill(dots[k]); }
        if (this.match) {
          c.strokeStyle = '#ffd86a'; c.lineWidth = 2 / z;
          for (const n of nodes) if (this.match.has(n.id)) { const [x, y] = this.pos(n); c.beginPath(); c.arc(x, y, Math.max(n.r, 5 / z), 0, Math.PI * 2); c.stroke(); }
        }
        const sel = this.hover || this.selected;
        if (sel && nodes.includes(sel)) { const [x, y] = this.pos(sel); c.strokeStyle = '#fff0c8'; c.lineWidth = 2 / z; c.beginPath(); c.arc(x, y, Math.max(sel.r, 6 / z), 0, Math.PI * 2); c.stroke(); }
      }
    }

    drawRoot(c, n, x, y) {
      const m = this.m, f = this.art.frames.f, frames = this.sheet.frames;
      if (!ready(frames)) return;
      if (m.kind === 'atlas') return;
      const mine = m.cls && m.cls.root === n.id;
      const fr = mine ? f['start.' + m.cls.name] : f.PassiveSkillScreenStartNodeBackgroundInactive;
      if (!fr) return;
      const w = fr[2] * S * 1.0, h = fr[3] * S * 1.0;
      c.drawImage(frames, fr[0], fr[1], fr[2], fr[3], x - w / 2, y - h / 2, w, h);
    }
  }

  root.TreeView = TreeView;
})(window);
