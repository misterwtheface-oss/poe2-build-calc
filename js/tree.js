/* Passive / atlas tree model: graph, pools, allocation rules (SPEC.md section 4). No DOM; tools/test.mjs runs it in node. */
(function (root) {
  'use strict';

  // A node belongs to one point pool. Passive tree: main points (set 0), weapon set I / II points (sets 1, 2; each set
  // has its own full pool), ascendancy points. Atlas: main atlas points, one pool per sub-tree.
  class TreeModel {
    constructor(data, kind) {
      this.kind = kind;
      this.data = data;
      this.nodes = new Map();
      for (const [id, n] of Object.entries(data.nodes)) this.nodes.set(+id, Object.assign({ id: +id, adj: [] }, n));
      for (const [a, b] of data.edges) {
        const na = this.nodes.get(a), nb = this.nodes.get(b);
        if (!na || !nb) continue;
        na.adj.push(b); nb.adj.push(a);
      }
      this.alloc = new Map(); // id -> weapon set (0 main, 1, 2); ascendancy / atlas nodes always 0
      this.cls = null; this.asc = null;
      this.quests = true;
      this.attrPick = {}; // attribute node id -> 's' | 'd' | 'i' (TRE-11)
      this.caps = {}; // atlas pool caps, null = no cap
      if (kind === 'passive') {
        this.ascStart = new Map();
        for (const n of this.nodes.values()) if (n.k === 'ascStart') this.ascStart.set(n.a, n.id);
      } else {
        for (const n of this.nodes.values()) if (n.k === 'root') this.alloc.set(n.id, 0);
      }
    }

    // ---- classification
    isFree(n) { return n.k === 'root' || n.k === 'ascStart' || !!n.mco || !!n.free; }
    pool(n, set) {
      if (this.kind === 'atlas') return n.st == null ? 'atlas' : 'st' + n.st;
      if (n.a) return 'asc';
      return set === 1 ? 'w1' : set === 2 ? 'w2' : 'main';
    }
    classRoot() { return this.cls ? this.cls.root : null; }

    // unlock conditions (D-013): every node in n.ul allocated first; anointment-only notables are never allocated on
    // the tree. Both stay drawn, dimmed, while their condition is unmet (D-015; the official tree hides them)
    locked(n, alloc = this.alloc) { return !!n.ul && !n.ul.every(id => alloc.has(id)); }
    dim(n) { return !!n.anoint || this.locked(n); }

    // can a path for `set` run through node n (allocated or not)?
    passable(n, ctx) {
      if (n.anoint || this.locked(n)) return false;
      if (this.kind === 'atlas') return (n.st == null ? 'atlas' : 'st' + n.st) === ctx.pool;
      if (ctx.pool === 'asc') return n.a === this.ascNodes;
      if (n.a) return false;
      if (n.k === 'root') return n.id === this.classRoot();
      const s = this.alloc.get(n.id);
      return s === undefined || s === 0 || s === ctx.set;
    }

    // allocated nodes a path in this context may start from
    anchors(ctx) {
      const out = [];
      for (const [id, s] of this.alloc) {
        const n = this.nodes.get(id);
        if (!this.passable(n, ctx)) continue;
        if (this.kind === 'passive' && ctx.pool !== 'asc' && !(s === 0 || s === ctx.set)) continue;
        out.push(id);
      }
      return out;
    }

    ctxFor(n, set) {
      const pool = this.pool(n, set);
      return { pool, set: pool === 'w1' ? 1 : pool === 'w2' ? 2 : 0 };
    }

    // ---- points
    available(pool) {
      if (this.kind === 'atlas') { const c = this.caps[pool]; return c == null ? Infinity : c; }
      let sp = 0, wp = 0;
      for (const id of this.alloc.keys()) { const n = this.nodes.get(id); sp += n.sp || 0; wp += n.wp || 0; }
      // D-020: the level follows the points, so the pool is the level-100 pool (99) + quest + node-granted points
      if (pool === 'main') return 99 + (this.quests ? this.data.questPassive : 0) + sp;
      if (pool === 'w1' || pool === 'w2') return (this.quests ? this.data.questWeapon : 0) + wp;
      if (pool === 'asc') return this.asc ? this.data.ascPoints : 0;
      return 0;
    }
    spent(pool) {
      let c = 0;
      for (const [id, s] of this.alloc) {
        const n = this.nodes.get(id);
        if (!this.isFree(n) && this.pool(n, s) === pool) c++;
      }
      return c;
    }
    pools() {
      if (this.kind === 'atlas') return ['atlas', ...this.data.subtrees.map(s => 'st' + s.idx)];
      return ['main', 'w1', 'w2', 'asc'];
    }

    // character level (D-020, TRE-17): 1 + main-tree points spent, capped at 100; quest points are not subtracted
    get level() { return this.kind === 'passive' ? Math.min(100, 1 + this.spent('main')) : 0; }

    // attribute totals (TRE-11, D-027): client Stat_Strength / Dexterity / Intelligence (extract 17) with the sources the
    // planner has: class base (starting_attribute_*), flat stats of allocated nodes, the pick on each attribute node
    // (PassiveSkills generic_attribute_*, opt = {s, d, i} values); total = max(0, round half away((100 + %) x flat / 100))
    // extra = {flat, pct} from equipment (ItemModel.attrStats, EQP-8)
    attributes(opt, extra) {
      const flat = this.cls ? [this.cls.str, this.cls.dex, this.cls.int] : [0, 0, 0], pct = [0, 0, 0];
      if (extra) for (let j = 0; j < 3; j++) { flat[j] += extra.flat[j]; pct[j] += extra.pct[j]; }
      const idx = { s: 0, d: 1, i: 2 };
      for (const id of this.alloc.keys()) {
        const n = this.nodes.get(id);
        if (n.at) for (let j = 0; j < 3; j++) flat[j] += n.at[j];
        if (n.ap) for (let j = 0; j < 3; j++) pct[j] += n.ap[j];
        const pk = n.attr && this.attrPick[id];
        if (pk && opt) flat[idx[pk]] += opt[pk];
      }
      const round = f => (f >= 0 ? Math.trunc(f + 0.5) : Math.trunc(f - 0.5));
      return flat.map((f, j) => Math.max(0, round(Math.fround(Math.fround((100 + pct[j]) * f) / 100))));
    }
    // summed stats of allocated nodes (node sv: build_data SPIRIT_STATS + SHEET_STATS) added onto extra {stat: value}
    statSums(extra) {
      const out = Object.assign({}, extra || {});
      for (const id of this.alloc.keys()) { const sv = this.nodes.get(id).sv; if (sv) for (const k in sv) out[k] = (out[k] || 0) + sv[k]; }
      return out;
    }
    unpicked() { let c = 0; for (const id of this.alloc.keys()) if (this.nodes.get(id).attr && !this.attrPick[id]) c++; return c; }

    // ---- class / ascendancy
    setClass(name) {
      const c = this.data.classes.find(x => x.name === name) || null;
      if (this.cls && c && this.cls.root === c.root) { this.cls = c; this.setAsc(null); return; }
      this.cls = c; this.asc = null; this.alloc.clear();
      if (c) this.alloc.set(c.root, 0);
    }
    // the passives of the chosen ascendancy: its own, or its base ascendancy's for a variant (Abyssal Lich -> Lich)
    get ascNodes() {
      const a = this.asc && this.cls && this.cls.asc.find(x => x.id === this.asc);
      return a ? a.nodes || a.id : null;
    }
    setAsc(id) {
      for (const nid of [...this.alloc.keys()]) if (this.nodes.get(nid).a) this.alloc.delete(nid);
      this.asc = id && this.cls && this.cls.asc.some(a => a.id === id) ? id : null;
      if (this.asc) this.alloc.set(this.ascStart.get(this.ascNodes), 0);
      if (this.cls) this.prune(); // nodes unlocked by the old ascendancy (Oracle) go with it
    }

    // ---- paths
    // shortest path (fewest new nodes) from the allocated anchors to target, through passable nodes; [] if none
    pathTo(target, set = 0) {
      const t = this.nodes.get(target);
      if (!t || this.alloc.has(target) || t.k === 'root' || t.k === 'ascStart') return null;
      if (this.isBonus(t)) return this.kind === 'passive' && !this.cls ? null : [target];
      const ctx = this.ctxFor(t, set);
      if (!this.passable(t, ctx)) return null;
      const anchors = this.anchors(ctx);
      if (!anchors.length) return null;
      const prev = new Map(anchors.map(a => [a, -1]));
      const q = anchors.slice();
      for (let i = 0; i < q.length; i++) {
        const id = q[i];
        if (id === target) break;
        const n = this.nodes.get(id);
        if (n.mco && id !== target) continue; // an option node is a leaf
        for (const nb of n.adj) {
          if (prev.has(nb)) continue;
          const m = this.nodes.get(nb);
          if (!this.passable(m, ctx)) continue;
          if (this.alloc.has(nb)) continue; // allocated + passable = already an anchor
          if (m.mco && nb !== target) continue;
          if (m.k === 'root' || m.k === 'ascStart') continue;
          prev.set(nb, id); q.push(nb);
        }
      }
      if (!prev.has(target)) return null;
      const path = [];
      for (let id = target; id !== -1 && !this.alloc.has(id); id = prev.get(id)) path.push(id);
      return path.reverse();
    }

    cost(path) { return path.filter(id => !this.isFree(this.nodes.get(id))).length; }

    // what allocating target would do: {path, pool, cost, ok, reason}
    planAllocate(target, set = 0) {
      const path = this.pathTo(target, set);
      if (!path) return { ok: false, reason: this.whyNot(target) };
      const t = this.nodes.get(target);
      const ctx = this.isBonus(t) ? { pool: 'main', set: 0 } : this.ctxFor(t, set);
      const cost = this.cost(path);
      const left = this.available(ctx.pool) - this.spent(ctx.pool);
      const swap = t.mco ? this.mcoSiblings(target).filter(id => this.alloc.has(id)) : [];
      if (cost > left) return { ok: false, path, pool: ctx.pool, cost, reason: 'points' };
      return { ok: true, path, pool: ctx.pool, set: ctx.set, cost, swap };
    }
    whyNot(target) {
      const t = this.nodes.get(target);
      if (!t) return 'decor';
      if (t.anoint) return 'anoint';
      if (this.locked(t)) return 'locked';
      if (this.kind === 'passive') {
        if (!this.cls) return 'class';
        if (t.a && t.a !== this.ascNodes) return 'asc';
        if (t.k === 'root') return 'start';
      }
      return 'unreachable';
    }
    allocate(target, set = 0) {
      const plan = this.planAllocate(target, set);
      if (!plan.ok) return plan;
      for (const id of plan.swap || []) this.alloc.delete(id);
      for (const id of plan.path) this.alloc.set(id, plan.set);
      if (plan.swap && plan.swap.length) this.prune();
      return plan;
    }
    mcoSiblings(id) {
      const n = this.nodes.get(id), out = new Set();
      for (const p of n.adj) { const pn = this.nodes.get(p); if (pn.mc) for (const s of pn.adj) if (s !== id && this.nodes.get(s).mco) out.add(s); }
      return [...out];
    }

    // nodes that stay connected: main from the class root through set-0 nodes, each weapon set through set 0 + its own,
    // ascendancy from its start, atlas pools from their roots
    // a node whose unlock condition fails once others are gone goes too (repeat until stable)
    connected(alloc = this.alloc) {
      let keep = this.reach(alloc);
      for (;;) {
        const bad = [...keep].filter(id => this.locked(this.nodes.get(id), keep));
        if (!bad.length) return keep;
        const trial = new Map(alloc); for (const id of bad) trial.delete(id);
        alloc = trial; keep = this.reach(alloc);
      }
    }
    reach(alloc) {
      const keep = new Set();
      const walk = (start, ok) => {
        if (start == null || !alloc.has(start)) return;
        const q = [start]; const seen = new Set(q);
        for (let i = 0; i < q.length; i++) {
          keep.add(q[i]);
          for (const nb of this.nodes.get(q[i]).adj) if (!seen.has(nb) && alloc.has(nb) && ok(nb)) { seen.add(nb); q.push(nb); }
        }
        return seen;
      };
      if (this.kind === 'atlas') {
        for (const n of this.nodes.values()) if (n.k === 'root') walk(n.id, id => (this.nodes.get(id).st ?? null) === (n.st ?? null));
        return keep;
      }
      const r = this.classRoot();
      const main = walk(r, id => !this.nodes.get(id).a && alloc.get(id) === 0) || new Set();
      for (const s of [1, 2]) {
        const q = [...main]; const seen = new Set(q);
        for (let i = 0; i < q.length; i++) {
          for (const nb of this.nodes.get(q[i]).adj) {
            if (seen.has(nb) || !alloc.has(nb) || this.nodes.get(nb).a) continue;
            if (alloc.get(nb) !== s && alloc.get(nb) !== 0) continue;
            if (alloc.get(nb) === 0) continue; // set-0 nodes off the main walk are orphans
            seen.add(nb); q.push(nb); keep.add(nb);
          }
        }
      }
      if (this.asc) walk(this.ascStart.get(this.ascNodes), id => this.nodes.get(id).a === this.ascNodes);
      for (const id of alloc.keys()) if (this.isBonus(this.nodes.get(id))) keep.add(id);
      return keep;
    }
    prune() {
      const keep = this.connected();
      for (const id of [...this.alloc.keys()]) if (!keep.has(id)) this.alloc.delete(id);
    }
    // what removing target would take with it
    planRemove(target) {
      const t = this.nodes.get(target);
      if (!this.alloc.has(target) || this.isFixed(t)) return null;
      const trial = new Map(this.alloc); trial.delete(target);
      const keep = this.connected(trial);
      return [target, ...[...trial.keys()].filter(id => !keep.has(id))];
    }
    // campaign bonus passives: granted by quests, unconnected, free; toggled on their own
    isBonus(n) { return !!n.free && n.adj.length === 0; }
    isFixed(n) { return n.k === 'root' || n.k === 'ascStart'; }
    remove(target) {
      const gone = this.planRemove(target);
      if (gone) for (const id of gone) this.alloc.delete(id);
      return gone;
    }
    reset() {
      if (this.kind === 'atlas') { for (const id of [...this.alloc.keys()]) if (this.nodes.get(id).k !== 'root') this.alloc.delete(id); return; }
      const c = this.cls, a = this.asc;
      this.alloc.clear(); this.cls = null; this.setClass(c && c.name); if (a) this.setAsc(a);
    }

    // nodes one step from the allocation that a click would take directly
    frontier(set = 0) {
      const out = new Set();
      for (const id of this.alloc.keys()) {
        for (const nb of this.nodes.get(id).adj) {
          if (this.alloc.has(nb)) continue;
          const p = this.pathTo(nb, set);
          if (p && p.length === 1) out.add(nb);
        }
      }
      return out;
    }

    // ---- save / load
    toJSON() {
      return { cls: this.cls && this.cls.name, asc: this.asc, quests: this.quests, caps: this.caps,
        alloc: [...this.alloc].filter(([id]) => !this.isFixed(this.nodes.get(id))),
        attrPick: Object.fromEntries(Object.entries(this.attrPick).filter(([id]) => this.alloc.has(+id))) };
    }
    load(s) {
      if (!s) return;
      if (this.kind === 'passive') {
        this.quests = s.quests !== false;
        this.attrPick = Object.assign({}, s.attrPick);
        this.setClass(s.cls); if (s.asc) this.setAsc(s.asc);
      }
      this.caps = s.caps || {};
      for (const [id, set] of s.alloc || []) if (this.nodes.has(id)) this.alloc.set(id, set | 0);
      this.prune();
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { TreeModel };
  else root.TreeModel = TreeModel;
})(typeof window !== 'undefined' ? window : globalThis);
