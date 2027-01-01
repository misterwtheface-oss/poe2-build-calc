/* Skill gem model: skill cards, supports, limits and requirement marks (SPEC.md section 5). No DOM; tools/test.mjs
   runs it in node. Data = data/gems.json (tools/build_gems.py). Rules:
   - refused (D-021): a support that does not fit (D-024 / D-027, client SupportGem_CanSupportSkill), a second support of a
     family on one skill, the same support twice on one skill, a lineage support on a second skill;
   - marked only (D-021): gem character-level and attribute requirements, support capacity per colour, Kalguuran limit;
   - Spirit (D-040): a gem or support whose reservation does not fit the free Spirit is refused when added ("Not enough
     Spirit"); cards past the total after a later change are marked "Disabled: not enough Spirit", as the game does. */
(function (root) {
  'use strict';
  const OR = 69, AND = 70, NOT = 71; // ActiveSkillType rows used as operators (client ids 0x46 / 0x47 / 0x48)
  const ATTR = ['Str', 'Dex', 'Int'];

  // client SkillType_EvalExpression: postfix bool stack; any true left = true. Empty = null (caller decides)
  function evalExpr(expr, has) {
    if (!expr || !expr.length) return null;
    const st = [];
    for (const t of expr) {
      if (t === NOT) st.push(!st.pop());
      else if (t === OR || t === AND) { const b = st.pop(), a = st.pop(); st.push(t === OR ? a || b : a && b); }
      else st.push(has(t));
    }
    return st.some(Boolean);
  }

  class GemModel {
    constructor(data) {
      this.data = data;
      this.gems = new Map(Object.entries(data.gems).map(([k, g]) => [+k, Object.assign({ row: +k }, g)]));
      this.skills = []; // [{g, lvl, so, sup: [row|null] x so, src: 'gem' | node id, shut}]
    }
    gem(row) { return this.gems.get(row); }
    isSupport(row) { const g = this.gem(row); return !!g && g.k === 's'; }
    l0(g) { return g.l0 || 1; }
    maxLevel(g) { return this.l0(g) + g.cl.length - 1; }
    at(g, lvl, arr) { return arr[Math.min(arr.length - 1, Math.max(0, lvl - this.l0(g)))]; }
    req(g, lvl) { return this.at(g, lvl, g.rq); }          // [str, dex, int]
    charLevel(g, lvl) { return this.at(g, lvl, g.cl); }
    colourIdx(g) { const r = g.rq[0]; return r[0] ? 0 : r[1] ? 1 : r[2] ? 2 : -1; }

    // GEM-3 default level (D-022): highest level whose character-level and attribute requirements are met, minimum 1
    bestLevel(g, level, attrs) {
      let best = this.l0(g);
      for (let L = this.l0(g); L <= this.maxLevel(g); L++) {
        const r = this.req(g, L);
        if (this.charLevel(g, L) <= level && r.every((v, j) => v <= attrs[j])) best = L;
      }
      return best;
    }
    // granted skill level (extract 02): highest gem level whose character-level requirement <= owner level
    grantedLevel(g, level) {
      let best = this.l0(g);
      for (let L = this.l0(g); L <= this.maxLevel(g); L++) if (this.charLevel(g, L) <= level) best = L;
      return best;
    }
    grantedSockets(lvl) { let s = 0; for (const [L, n] of this.data.grantedSockets) if (lvl >= L) s = n; return s; }

    // ---- cards
    add(row, level, attrs) {
      const g = this.gem(row);
      if (!g || g.k === 's') return null;
      const s = { g: row, lvl: this.bestLevel(g, level, attrs), so: 5, sup: [null, null, null, null, null], src: 'gem' };
      this.skills.push(s);
      return s;
    }
    removeSkill(i) { if (this.skills[i] && this.skills[i].src === 'gem') this.skills.splice(i, 1); }
    move(i, d) {
      const j = i + d;
      if (j < 0 || j >= this.skills.length) return;
      [this.skills[i], this.skills[j]] = [this.skills[j], this.skills[i]];
    }
    setLevel(i, lvl) { const s = this.skills[i], g = this.gem(s.g); s.lvl = Math.max(this.l0(g), Math.min(this.maxLevel(g), lvl | 0)); }
    setSockets(i, n) {
      const s = this.skills[i];
      if (s.src !== 'gem') return;
      s.so = Math.max(2, Math.min(5, n | 0));
      for (let k = s.so; k < 5; k++) s.sup[k] = null;
    }
    sockets(s, level) { return s.src === 'gem' ? s.so : this.grantedSockets(this.level(s, level)); }
    // granted: owner level = character level for passives, item level for items (DQ-13)
    level(s, level) { return s.src === 'gem' ? s.lvl : this.grantedLevel(this.gem(s.g), s.own != null ? s.own : level); }

    // passive / ascendancy nodes with a granted skill (node.gs) appear and vanish with the allocation (GEM-2)
    // ... and skills of equipped items (EQP-9): granted = ItemModel.granted() [{slot, g, own}], src 'item:<slot>:<gem row>'
    sync(tree, granted) {
      const want = [];
      for (const id of tree.alloc.keys()) { const n = tree.nodes.get(id); if (n.gs != null && this.gems.has(n.gs)) want.push(id); }
      const items = new Map();
      for (const x of granted || this.lastGranted || []) if (this.gems.has(x.g)) items.set(`item:${x.slot}:${x.g}`, x);
      if (granted) this.lastGranted = granted;
      const have = new Set(this.skills.filter(s => s.src !== 'gem').map(s => s.src));
      this.skills = this.skills.filter(s => s.src === 'gem' || want.includes(s.src) || items.has(s.src));
      for (const s of this.skills) if (items.has(s.src)) s.own = items.get(s.src).own;
      for (const id of want) {
        if (have.has(id)) continue;
        this.skills.push({ g: tree.nodes.get(id).gs, src: id, sup: [null, null, null, null, null], asc: !!tree.nodes.get(id).a });
      }
      for (const [src, x] of items) {
        if (have.has(src)) continue;
        this.skills.push({ g: x.g, src, own: x.own, sup: [null, null, null, null, null], item: true });
      }
    }

    // ---- supports
    // client SupportGem_CanSupportSkill (D-027)
    fits(skillRow, supRow, others = []) {
      const s = this.gem(skillRow), p = this.gem(supRow);
      if (!s || !p || p.k !== 's' || s.k === 's' || s.cbs) return false;
      const types = new Set(s.ty);
      for (const o of others) { const og = this.gem(o); if (og && og.ad) og.ad.forEach(t => types.add(t)); }
      if (!p.im && s.mt) s.mt.forEach(t => types.add(t));
      const has = t => types.has(t);
      if (evalExpr(p.al, has) === false) return false;
      if (evalExpr(p.ex, has) === true) return false;
      if (p.wr && s.wq && !p.wr.some(w => s.wq.includes(w))) return false;
      return true;
    }
    // why supRow cannot go into skill i, slot k (hard refusals only); null = allowed
    refuse(i, k, supRow) {
      const s = this.skills[i], p = this.gem(supRow);
      const others = s.sup.filter((r, j) => r != null && j !== k);
      if (!this.fits(s.g, supRow, others)) return 'Cannot support this skill';
      if (others.includes(supRow)) return 'Already socketed in this skill';
      const fam = new Set(p.fam || []);
      const clash = others.find(o => (this.gem(o).fam || []).some(f => fam.has(f)));
      if (clash != null) return `Same category as ${this.gem(clash).n}`;
      if (p.lin && this.skills.some((o, j) => j !== i && o.sup.includes(supRow))) return 'Lineage support already used on another skill';
      return null;
    }
    socket(i, k, supRow) {
      const s = this.skills[i];
      if (supRow == null) { s.sup[k] = null; return null; }
      const why = this.refuse(i, k, supRow);
      if (!why) s.sup[k] = supRow;
      return why;
    }

    // ---- Spirit (D-040; extract 35_life_mana_es_w2 spirit + spirit_reservation). S = {stat: value} over allocated nodes
    // and equipped items (ItemModel.spiritStats -> TreeModel.spiritStats)
    spiritTotal(S) {
      if (S.keystone_darkness) return 0;
      const base = (S.base_spirit || 0) + (S.base_spirit_from_equipment || 0);
      return Math.max(0, Math.round(base * Math.max(0, 1 + (S['spirit_+%'] || 0) / 100) * (S.keystone_lord_of_the_wilds ? 0.5 : 1)));
    }
    // Spirit one card reserves: base = trunc(support multiplier product (permyriad) x (gem Reservation + Spirit reserved by
    // its supports) / 10000), + the Tactician final % on persistent buffs, then / (100 + reservation efficiency) x 100, rounded.
    // sup = support rows to count (default: the card's filled sockets)
    reserve(s, level, S, sup) {
      const g = this.gem(s.g);
      const n = this.sockets(s, level);
      const sups = (sup || s.sup.filter((r, k) => r != null && k < n)).map(r => this.gem(r));
      let flat = g.rs ? this.at(g, this.level(s, level), g.rs) : 0;
      if (!flat) return 0; // supports reserve only on a skill that reserves (DQ-23)
      for (const p of sups) if (p.rs) flat += p.rs[0];
      const pm = Math.round(sups.reduce((m, p) => m * (p.rm || 100) / 100, 1) * 10000);
      let r = Math.trunc(pm * flat / 10000);
      const t = new Set(g.t || []), minion = t.has('Minion');
      const tact = S['tactician_spirit_reservation_+%_final_for_permanent_buffs'] || 0;
      if (tact && g.b && t.has('Persistent') && !minion) r += Math.trunc(r * tact / 100);
      const e = k => S[`reservation_efficiency_+%_of_${k}_skills`] || 0;
      const eff = (S['base_spirit_reservation_efficiency_+%'] || 0) + (t.has('Herald') ? e('herald') : 0) + (minion ? e('minion') : e('non_minion'))
        + (g.k === 'm' ? e('meta') : 0) + (t.has('Companion') ? e('companion') : 0);
      return Math.max(0, Math.round(r * 100 / Math.max(1, 100 + eff)));
    }
    // used / total; off = card indices past the total, in list order (which card the game switches off: DQ-23)
    spirit(level, S) {
      const total = this.spiritTotal(S), per = this.skills.map(s => this.reserve(s, level, S)), off = new Set();
      let used = 0;
      per.forEach((r, i) => { if (!r) return; if (used + r > total) off.add(i); else used += r; });
      return { total, used, per, off, want: per.reduce((a, b) => a + b, 0) };
    }
    // refusal text when a change would reserve more than the free Spirit (null = fits); before / after = this card's reservation
    spiritRefuse(level, S, before, after) {
      if (after <= before) return null;
      const sp = this.spirit(level, S), free = sp.total - sp.used;
      return after - before > free ? `Not enough Spirit (needs ${after - before}, ${Math.max(0, free)} free)` : null;
    }

    // ---- requirement marks (GEM-5)
    kalLimit(level) { let n = 0; for (const [L, c] of this.data.kal) if (level >= L) n = c; return n; }
    status(level, attrs) {
      const cap = attrs.map(a => Math.floor(a / this.data.perSupport));
      const used = [0, 0, 0];
      let kal = 0;
      for (const s of this.skills) {
        const n = this.sockets(s, level);
        for (const [k, r] of s.sup.entries()) {
          if (r == null || k >= n) continue;
          const g = this.gem(r);
          if (g.kal) { kal++; continue; }
          const c = this.colourIdx(g);
          if (c >= 0) used[c]++;
        }
      }
      return { cap, used, kal, kalMax: this.kalLimit(level), over: used.map((u, j) => u > cap[j]) };
    }
    // unmet requirements of one gem at a level: ['Level 90', '157 Int'] (empty = met)
    unmet(row, lvl, level, attrs) {
      const g = this.gem(row), out = [];
      const cl = this.charLevel(g, lvl);
      if (cl > level) out.push(`Level ${cl}`);
      this.req(g, lvl).forEach((v, j) => { if (v > attrs[j] && !(g.k === 's')) out.push(`${v} ${ATTR[j]}`); });
      return out;
    }

    toJSON() { return this.skills.map(s => (s.src === 'gem' ? { g: s.g, lvl: s.lvl, so: s.so, sup: s.sup, shut: s.shut || undefined } : { src: s.src, sup: s.sup, shut: s.shut || undefined })); }
    load(list, tree, granted) {
      this.skills = [];
      for (const s of list || []) {
        const sup = (s.sup || []).slice(0, 5).map(r => (r != null && this.isSupport(r) ? r : null));
        while (sup.length < 5) sup.push(null);
        if (s.src == null) {
          const g = this.gem(s.g);
          if (!g || g.k === 's') continue;
          this.skills.push({ g: s.g, lvl: Math.max(this.l0(g), Math.min(this.maxLevel(g), s.lvl | 0 || 1)), so: Math.max(2, Math.min(5, s.so | 0 || 5)), sup, src: 'gem', shut: !!s.shut });
        } else if (typeof s.src === 'string' && s.src.startsWith('item:')) {
          const g = +s.src.split(':')[2];
          if (this.gem(g)) this.skills.push({ g, src: s.src, sup, item: true, shut: !!s.shut });
        } else if (tree && tree.alloc.has(s.src) && tree.nodes.get(s.src).gs != null) {
          const n = tree.nodes.get(s.src);
          this.skills.push({ g: n.gs, src: s.src, sup, asc: !!n.a, shut: !!s.shut });
        }
      }
      if (tree) this.sync(tree, granted || []);
    }
  }

  const api = { GemModel, evalExpr, ATTR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
