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
  const TILE = 512;              // still-tree tile size in canvas px (D-045)
  const TP = Math.min(window.devicePixelRatio || 1, 2); // tile px per screen px (dpr 3 phones share dpr 2 tiles: memory)
  const LEVELS = 4;              // tile zoom levels per doubling: a tile is shown at 84-100 % of its painted size
  const BUDGET_MS = 9;           // tile painting per frame; the rest comes on the next frames
  const MAX_NEW = 2;             // and at most this many tiles (canvas work is deferred, so the clock under-counts it)
  const MIN_TILES = 24;          // tile cache floor (3 screens of tiles kept, about 1 MB each)
  const CELL = 1000;             // world units per spatial grid cell (tiles find their nodes and links)

  function img(src) { const i = new Image(); i.decoding = 'async'; i.src = src; return i; }
  const ready = i => i && i.complete && i.naturalWidth > 0;

  class TreeView {
    constructor(canvas, art, hooks) {
      this.cv = canvas; this.cx = canvas.getContext('2d');
      this.art = art; this.hooks = hooks;
      this.sheet = { frames: img(art.frames.src), iconsLo: img(art.icons.lo), iconsHi: null };
      this.sheet.frames.onload = this.sheet.iconsLo.onload = () => this.imageLoaded();
      this.tiles = new Map(); this.pool = [];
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
      if (!this.images[key]) { this.images[key] = img(src); this.images[key].onload = () => this.imageLoaded(); }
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
      this.m = model; this.scene = null;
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
      this.cv.style.width = this.W + 'px'; this.cv.style.height = this.H + 'px';
      if (!this.fitted && this.m) this.fit();
      this.draw();
    }
    fit() {
      if (!this.W || !this.m) return;
      const b = this.box();
      this.z = this.zMin();
      this.wx = (b.x0 + b.x1) / 2; this.wy = (b.y0 + b.y1) / 2;
      this.fitted = true; this.draw();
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
      if (this.m.asc) for (const n of this.m.nodes.values()) if (n.a === this.m.ascNodes) test(n);
      const gx = Math.floor(x / 500), gy = Math.floor(y / 500);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const n of this.grid.get(`${gx + i},${gy + j}`) || []) test(n);
      return best;
    }

    // ---- drawing (TRE-18, D-045): the still tree (backdrop, glows, links, nodes in their allocated / normal state) is
    // painted once into 512 px tiles per zoom level (4 levels per doubling) and kept in a small cache; a frame only
    // places tiles, then draws what changes without a rebuild on top (preview path, hover, selection, search rings)
    draw() {
      if (this.raf || !this.W) return;
      this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); });
    }
    // an image finished loading: tiles painted without it are redrawn
    imageLoaded() {
      for (const [k, t] of this.tiles) if (t.miss) { this.pool.push(t.cv); this.tiles.delete(k); }
      this.draw();
    }
    // nodes and links of what is shown (main tree + the chosen ascendancy in the hub), with bounds and a grid to find
    // the ones a tile touches; rebuilt when the tree or the ascendancy changes
    sceneOf(m) {
      const key = `${m.kind}|${m.asc}`;
      if (this.scene && this.scene.key === key && this.scene.m === m) return this.scene;
      const shown = n => n && (!n.a || n.a === m.ascNodes);
      const grid = new Map(), put = (x0, y0, x1, y1, list, i) => {
        for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
          for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
            const k = gx * 65536 + gy; let c = grid.get(k);
            if (!c) grid.set(k, c = { n: [], e: [] });
            c[list].push(i);
          }
      };
      const nodes = [], edges = [], adj = new Map();
      for (const n of m.nodes.values()) {
        if (!shown(n)) continue;
        const [x, y] = this.pos(n), r = n.r * 2.5;
        put(x - r, y - r, x + r, y + r, 'n', nodes.length);
        nodes.push({ n, x, y });
      }
      for (const [a, b, arc, dcx, dcy] of m.data.edges) {
        const na = m.nodes.get(a), nb = m.nodes.get(b);
        if (!shown(na) || !shown(nb) || !na.a !== !nb.a) continue; // the ascendancy-start to class-start link stays hidden
        const [ax, ay] = this.pos(na), [bx, by] = this.pos(nb);
        const e = { a, b, na, nb, ax, ay, bx, by, arc: 0 };
        let pad = 0;
        if (arc) { // centre from build_data (official drawPathBetweenNodes), shorter way round
          const cx = ax + dcx, cy = ay + dcy, r = m.data.radii[arc];
          const a0 = Math.atan2(ay - cy, ax - cx), a1 = Math.atan2(by - cy, bx - cx);
          let d = a1 - a0; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
          Object.assign(e, { arc, cx, cy, r, a0, a1, ccw: d < 0 });
          pad = r * (1 - Math.cos(Math.min(Math.PI, Math.abs(d)) / 2)); // sagitta: how far the arc bows past its chord
        }
        put(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad, 'e', edges.length);
        for (const id of [a, b]) (adj.get(id) || adj.set(id, []).get(id)).push(edges.length);
        edges.push(e);
      }
      return (this.scene = { key, m, nodes, edges, adj, grid });
    }
    // node and link indices a world rectangle touches
    query(s, x0, y0, x1, y1) {
      const ns = new Set(), es = new Set();
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
        for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
          const c = s.grid.get(gx * 65536 + gy);
          if (c) { for (const i of c.n) ns.add(i); for (const i of c.e) es.add(i); }
        }
      return { nodes: [...ns].sort((p, q) => p - q).map(i => s.nodes[i]), edges: [...es].map(i => s.edges[i]) };
    }
    // what the still tiles show; a change drops every tile
    stamp(m) {
      let h = 0, x = 0;
      for (const id of m.alloc.keys()) { h = (h + Math.imul(id, 2654435761)) >>> 0; x ^= Math.imul(id + 1, 40503); }
      return `${m.kind}|${m.cls && m.cls.name}|${m.asc}|${m.alloc.size}|${h}|${x}`;
    }

    paint() {
      const m = this.m;
      if (!m) return;
      this.clamp();
      const c = this.cx, dpr = this.dpr, s = this.sceneOf(m);
      const key = this.stamp(m);
      if (key !== this.tileKey) { for (const t of this.tiles.values()) this.pool.push(t.cv); this.tiles.clear(); this.tileKey = key; }
      if (this.cv.width !== Math.round(this.W * dpr)) { this.cv.width = Math.round(this.W * dpr); this.cv.height = Math.round(this.H * dpr); }
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = this.bg();
      c.fillRect(0, 0, this.cv.width, this.cv.height);
      const view = { x0: this.wx - this.W / 2 / this.z, y0: this.wy - this.H / 2 / this.z, x1: this.wx + this.W / 2 / this.z, y1: this.wy + this.H / 2 / this.z };

      // tile level: the nearest level at or above the camera zoom (tiles are only ever shrunk, never blown up)
      const L = Math.ceil(Math.log2(this.z) * LEVELS - 1e-9), zl = 2 ** (L / LEVELS), span = TILE / (zl * TP);
      const tx0 = Math.floor(view.x0 / span), ty0 = Math.floor(view.y0 / span), tx1 = Math.floor(view.x1 / span), ty1 = Math.floor(view.y1 / span);
      const want = [];
      for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) want.push([tx, ty]);
      const sx = x => Math.round(((x - this.wx) * this.z + this.W / 2) * dpr), sy = y => Math.round(((y - this.wy) * this.z + this.H / 2) * dpr);
      const put = t => { const x0 = sx(t.x), y0 = sy(t.y), x1 = sx(t.x + t.span), y1 = sy(t.y + t.span); c.drawImage(t.cv, x0, y0, x1 - x0, y1 - y0); };
      // under the wanted level: tiles of other levels still cached (the farthest first), so a new level fills in over them
      let missing = 0;
      const others = [];
      for (const t of this.tiles.values()) if (t.L !== L && t.x < view.x1 && t.x + t.span > view.x0 && t.y < view.y1 && t.y + t.span > view.y0) others.push(t);
      if (want.some(([tx, ty]) => !this.tiles.has(`${L}/${tx}/${ty}`))) {
        others.sort((p, q) => Math.abs(q.L - L) - Math.abs(p.L - L));
        for (const t of others) put(t);
      }
      // paint missing tiles nearest the centre first, within the frame budget (always at least one)
      const cx = (tx0 + tx1) / 2, cy = (ty0 + ty1) / 2;
      want.sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy));
      const t0 = performance.now();
      let made = 0;
      for (const [tx, ty] of want) {
        const k = `${L}/${tx}/${ty}`;
        let t = this.tiles.get(k);
        if (t) { this.tiles.delete(k); this.tiles.set(k, t); } // most recently used last
        else if (!made || (made < MAX_NEW && performance.now() - t0 < BUDGET_MS)) { t = this.tile(s, L, zl, span, tx, ty); this.tiles.set(k, t); made++; }
        if (t) put(t); else missing++;
      }
      // when the screen is complete, paint one ring of tiles around it ahead of a pan
      if (!missing && !made) {
        for (let tx = tx0 - 1; tx <= tx1 + 1 && performance.now() - t0 < BUDGET_MS / 2; tx++)
          for (let ty = ty0 - 1; ty <= ty1 + 1 && performance.now() - t0 < BUDGET_MS / 2; ty++) {
            const k = `${L}/${tx}/${ty}`;
            if (!this.tiles.has(k)) { this.tiles.set(k, this.tile(s, L, zl, span, tx, ty)); missing++; break; }
          }
      }
      const cap = Math.max(MIN_TILES, want.length * 3);
      for (const [k, t] of this.tiles) { if (this.tiles.size <= cap) break; this.pool.push(t.cv); this.tiles.delete(k); }
      if (missing) this.draw();

      c.setTransform(dpr * this.z, 0, 0, dpr * this.z, dpr * (this.W / 2 - this.wx * this.z), dpr * (this.H / 2 - this.wy * this.z));
      this.overlay(c, s, view);
    }
    bg() { return this.m.kind === 'atlas' ? '#05050c' : '#070605'; }

    // one still tile: world square [x, x + span) at level zoom zl, TILE px at TP px per screen px
    tile(s, L, zl, span, tx, ty) {
      const cv = this.pool.pop() || document.createElement('canvas');
      cv.width = cv.height = TILE;
      const c = cv.getContext('2d'), x = tx * span, y = ty * span;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1; c.fillStyle = this.bg(); c.fillRect(0, 0, TILE, TILE);
      const k = zl * TP;
      c.setTransform(k, 0, 0, k, -x * k, -y * k);
      this.miss = false;
      const view = { x0: x, y0: y, x1: x + span, y1: y + span };
      this.icons = this.iconSheet(zl * S * TP);
      this.backdrop(c, view);
      this.glows(c, view, zl);
      const pad = Math.max(this.lineStyle.n.w, 2 / zl);
      const q = this.query(s, x - pad, y - pad, x + span + pad, y + span + pad);
      this.links(c, q.edges, zl, e => {
        const aa = this.m.alloc.has(e.a), ab = this.m.alloc.has(e.b);
        return aa && ab ? 'a' : this.m.dim(e.na) || this.m.dim(e.nb) ? 'd' : 'n';
      });
      this.nodes(c, q.nodes, view, zl, n => (this.m.alloc.has(n.id) ? 'a' : 'n'));
      return { cv, L, x, y, span, miss: this.miss };
    }
    // node picture sheet for a pixel scale: the full sheet once pictures draw above ~half size, else the half sheet
    iconSheet(px) {
      const hi = px > 0.55;
      if (hi && !this.sheet.iconsHi) { this.sheet.iconsHi = img(this.art.icons.src); this.sheet.iconsHi.onload = () => this.imageLoaded(); }
      if (hi && ready(this.sheet.iconsHi)) return [this.sheet.iconsHi, 1];
      if (hi) this.miss = true;
      return [this.sheet.iconsLo, 0.5];
    }

    // drawn over the tiles every frame: the preview path (can allocate / to remove), search, hover and selection rings
    overlay(c, s, view) {
      const m = this.m, z = this.z, pv = this.preview;
      if (pv) {
        const es = new Set();
        for (const id of [...(pv.path || []), ...(pv.removeSet || [])]) for (const i of s.adj.get(id) || []) es.add(s.edges[i]);
        const state = e => {
          const aa = m.alloc.has(e.a), ab = m.alloc.has(e.b);
          if (pv.pathSet && (pv.pathSet.has(e.a) || aa) && (pv.pathSet.has(e.b) || ab) && !(aa && ab)) return 'i';
          if (pv.removeSet && aa && ab && (pv.removeSet.has(e.a) || pv.removeSet.has(e.b))) return 'r';
          return null;
        };
        this.icons = this.iconSheet(z * S * this.dpr);
        this.links(c, [...es], z, state);
        if (pv.path) this.nodes(c, s.nodes.filter(o => pv.pathSet.has(o.n.id) && !m.alloc.has(o.n.id)), view, z, () => 'c');
      }
      const inView = (x, y, r) => x + r > view.x0 && x - r < view.x1 && y + r > view.y0 && y - r < view.y1;
      const tiny = 138 * S * z < 9;
      const ring = (o, r, col, w) => { if (!inView(o.x, o.y, r)) return; c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.arc(o.x, o.y, r, 0, Math.PI * 2); c.stroke(); };
      if (this.match) for (const o of s.nodes) if (this.match.has(o.n.id))
        ring(o, tiny ? Math.max(o.n.r, 5 / z) : o.n.r * 1.25, '#ffd86a', tiny ? 2 / z : Math.max(6, 2.5 / z));
      const sel = this.hover || this.selected, so = sel && s.nodes.find(o => o.n === sel);
      if (so) ring(so, tiny ? Math.max(sel.r, 6 / z) : sel.r * 1.08, tiny ? '#fff0c8' : 'rgba(255,240,200,0.9)', tiny ? 2 / z : Math.max(4, 1.5 / z));
    }

    backdrop(c, view) {
      const m = this.m;
      if (m.kind === 'passive') {
        // the hub shows the class illustration, replaced by the ascendancy's once one is chosen (same 1500 px round art)
        const cls = m.cls && this.image(m.asc || m.cls.name);
        if (cls && ready(cls)) {
          if (view.x1 < -HUB_ART / 2 || view.x0 > HUB_ART / 2 || view.y1 < -HUB_ART / 2 || view.y0 > HUB_ART / 2) return;
          c.save(); c.beginPath(); c.arc(0, 0, HUB_ART / 2, 0, Math.PI * 2); c.clip();
          c.drawImage(cls, -HUB_ART / 2, -HUB_ART / 2, HUB_ART, HUB_ART); c.restore();
        } else if (cls) this.miss = true;
      } else {
        const g = this.image('bg.atlas');
        const b = this.bounds;
        if (ready(g)) {
          const w = (b.x1 - b.x0) * 1.6, h = w * g.naturalHeight / g.naturalWidth;
          c.drawImage(g, (b.x0 + b.x1) / 2 - w / 2, (b.y0 + b.y1) / 2 - h / 2, w, h);
        } else if (g) this.miss = true;
        for (const n of m.nodes.values()) {
          if (n.k !== 'root') continue;
          const d = n.st == null ? 3200 : 1400;
          if (n.x + d / 2 < view.x0 || n.x - d / 2 > view.x1 || n.y + d / 2 < view.y0 || n.y - d / 2 > view.y1) continue;
          const key = n.st == null ? 'atlasMain' : 'st.' + m.data.subtrees.find(s => s.idx === n.st).id;
          const im = this.image(key);
          if (!ready(im)) { if (im) this.miss = true; continue; }
          c.drawImage(im, n.x - d / 2, n.y - d / 2, d, d);
        }
      }
    }

    // mastery glows behind their groups (D-011, official web tree renderMastery): art at GLOW_SCALE x its size, centred on the
    // mastery's spot; 20 % alpha until a notable / keystone of the group is allocated, then full alpha + 0.25 brighter
    glows(c, view, z) {
      const gl = this.m.data.glows;
      if (!gl || z < GLOW_MIN_Z) return;
      for (const g of gl) {
        const w = g.w * GLOW_SCALE, h = g.h * GLOW_SCALE;
        if (g.x + w / 2 < view.x0 || g.x - w / 2 > view.x1 || g.y + h / 2 < view.y0 || g.y - h / 2 > view.y1) continue;
        const im = this.image('m.' + g.m);
        if (!ready(im)) { this.miss = true; continue; }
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

    // links batched per state (stateOf(e) = 'n' | 'd' | 'a' | 'i' | 'r' | null to skip), the game's line cross-section
    links(c, edges, z, stateOf) {
      const paths = {};
      for (const e of edges) {
        const st = stateOf(e);
        if (!st) continue;
        const p = paths[st] || (paths[st] = new Path2D());
        p.moveTo(e.ax, e.ay);
        if (e.arc) p.arc(e.cx, e.cy, e.r, e.a0, e.a1, e.ccw); else p.lineTo(e.bx, e.by);
      }
      c.lineCap = 'round';
      const minW = 1.4 / z;
      for (const st of ['d', 'n', 'i', 'a', 'r']) {
        if (!paths[st]) continue;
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
    }

    // nodes ({n, x, y}) in the state stateOf(n) = 'n' | 'a' | 'c': dots when far out, else icon under frame
    nodes(c, list, view, z, stateOf) {
      const m = this.m;
      const inView = (x, y, r) => x + r > view.x0 && x - r < view.x1 && y + r > view.y0 && y - r < view.y1;
      const frames = this.sheet.frames, [isheet, ik] = this.icons;
      if (!ready(frames) || !ready(isheet)) this.miss = true;
      const tiny = 138 * S * z < 9; // small frames under ~9 px: round dots, batched per colour
      const dots = tiny ? { a: new Path2D(), c: new Path2D(), big: new Path2D(), n: new Path2D() } : null;
      for (const { n, x, y } of list) {
        if (!inView(x, y, n.r * 2.5)) continue;
        const st = stateOf(n);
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
        }
        if (fr && ready(frames)) {
          const w = fr[2] * S, h = fr[3] * S;
          c.globalAlpha = base;
          c.drawImage(frames, fr[0], fr[1], fr[2], fr[3], x - w / 2, y - h / 2, w, h);
        }
        c.globalAlpha = 1;
      }
      if (dots) for (const [k, col] of [['n', '#3e3a32'], ['big', '#6d6450'], ['c', '#b09a68'], ['a', '#e8c46a']]) { c.fillStyle = col; c.fill(dots[k]); }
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
