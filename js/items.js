/* Equipment model: items per slot, affixes, augments, item properties, requirements and the stats items add (SPEC.md
   section 6). No DOM; tools/test.mjs runs it in node. Data = data/items.json (tools/build_items.py). Rules:
   - refused (D-021: the game cannot build it): a base in a slot it does not fit, an off-hand beside a two-handed weapon
     (a quiver only beside a bow), an affix outside the base's pool or above the item level, a second affix of one
     family, more prefixes / suffixes than the rarity allows, more augments than sockets, an augment with no effect on
     the item class, a non-unique-socketable augment in a unique;
   - marked only: level and attribute requirements, charms past the belt's charm slots, augment limits. */
(function (root) {
  'use strict';
  const ATTR = ['Str', 'Dex', 'Int'];
  const SLOTS = ['Weapon1', 'Offhand1', 'Weapon2', 'Offhand2', 'Helm1', 'BodyArmour1', 'Amulet1', 'Ring1', 'Ring2',
    'Gloves1', 'Boots1', 'Belt1', 'Flask1', 'Flask2', 'Charm1', 'Charm2', 'Charm3'];
  const SLOT_CLASS = { Flask1: ['LifeFlask'], Flask2: ['ManaFlask'], Charm1: ['UtilityFlask'], Charm2: ['UtilityFlask'], Charm3: ['UtilityFlask'] };
  const F_WEAPON = 0, F_ONE_HAND = 1; // ItemClassFlags (extract 01)
  const f32 = Math.fround;
  const rnd = f => Math.trunc(f32(f + 0.5)); // cvttss2si(x + 0.5), the client's rounding for these values (x >= 0)

  class ItemModel {
    constructor(data) {
      this.data = data;
      this.items = {};       // slot -> item
      this.ws = 1;           // active weapon set (1 | 2)
    }
    base(row) { return this.data.bases[row]; }
    cls(b) { return this.data.classes[b.c]; }
    mod(row) { return this.data.mods[row]; }
    twoHand(b) { const f = this.cls(b).f; return f.includes(F_WEAPON) && !f.includes(F_ONE_HAND); }
    invOf(slot) { return slot.startsWith('Weapon') ? 'Weapon' : slot.startsWith('Offhand') ? 'Offhand' : slot.replace(/\d+$/, '').replace('Helm', 'Helm'); }
    pair(slot) { const n = slot.slice(-1); return slot.startsWith('Weapon') ? 'Offhand' + n : slot.startsWith('Offhand') ? 'Weapon' + n : null; }
    activeSlots() { return SLOTS.filter(s => !/^(Weapon|Offhand)/.test(s) || s.endsWith(String(this.ws))); }

    // ---- slot fit (refused)
    fits(slot, baseRow) {
      const b = this.base(baseRow);
      if (!b) return 'Unknown item';
      if (SLOT_CLASS[slot]) return SLOT_CLASS[slot].includes(b.c) ? null : 'Does not fit this slot';
      const inv = this.cls(b).inv, want = this.data.slots[slot] ? this.data.slots[slot].inv : this.data.slots[slot.replace('2', '1')].inv;
      const f = this.cls(b).f;
      if (slot.startsWith('Offhand')) {
        const main = this.items[this.pair(slot)], mb = main && this.base(main.b);
        const oneHandWeapon = inv === 'Weapon' && f.includes(F_ONE_HAND);
        if (inv !== 'Offhand' && !oneHandWeapon) return 'Does not fit this slot';
        if (mb && this.twoHand(mb) && !(mb.c === 'Bow' && b.c === 'Quiver')) return `${this.cls(mb).n} use both hands`;
        if (b.c === 'Quiver' && mb && mb.c !== 'Bow') return 'Quivers go with a bow';
        if (oneHandWeapon && mb && !this.cls(mb).f.includes(F_ONE_HAND)) return 'Dual wielding needs a one-handed weapon in the main hand';
        return null;
      }
      return inv === want ? null : 'Does not fit this slot';
    }
    // ---- items
    equip(slot, baseRow, unique) {
      const why = this.fits(slot, baseRow);
      if (why) return why;
      const b = this.base(baseRow), u = unique ? this.data.uniques[unique] : null;
      const it = { b: baseRow, r: u ? 'U' : 'R', il: 82, q: b.q || 0, m: [], imp: b.imp.map(() => 1), so: u && u.fs ? (u.fs[1] === 'augment' ? u.fs[0] : 0) : b.so, aug: [] };
      if (u) { it.u = unique; it.m = u.m.map(r => ({ r, v: 1 })); }
      this.items[slot] = it;
      // a two-handed weapon empties its off-hand (a bow keeps a quiver)
      if (slot.startsWith('Weapon') && this.twoHand(b)) {
        const o = this.items[this.pair(slot)];
        if (o && !(b.c === 'Bow' && this.base(o.b).c === 'Quiver')) delete this.items[this.pair(slot)];
      }
      if (slot.startsWith('Weapon')) { const o = this.items[this.pair(slot)]; if (o && this.fits(this.pair(slot), o.b)) delete this.items[this.pair(slot)]; }
      return null;
    }
    clear(slot) { delete this.items[slot]; }

    setRarity(slot, r) {
      const it = this.items[slot];
      if (!it || it.u || !'NMR'.includes(r)) return;
      it.r = r;
      if (r === 'N') it.m = [];
      const [mp, ms] = this.caps(it);
      let p = 0, s = 0;
      it.m = it.m.filter(x => { const g = this.mod(x.r).g; return g === 1 ? ++p <= mp : ++s <= ms; });
    }
    setLevel(slot, il) {
      const it = this.items[slot];
      if (!it) return;
      it.il = Math.max(1, Math.min(100, il | 0));
      if (!it.u) it.m = it.m.filter(x => this.mod(x.r).lv <= it.il);
    }
    setQuality(slot, q) { const it = this.items[slot]; if (it) it.q = Math.max(0, Math.min(this.base(it.b).q || 0, q | 0)); }
    setRoll(slot, k, v, imp) { const it = this.items[slot]; const arr = imp ? it.imp : it.m; if (imp) arr[k] = clamp01(v); else arr[k].v = clamp01(v); }

    caps(it) { const c = it.r === 'M' ? this.data.rarity.Magic : it.r === 'R' ? this.data.rarity.Rare : [0, 0]; return c; }
    counts(it) { let p = 0, s = 0; for (const x of it.m) (this.mod(x.r).g === 1 ? p++ : s++); return [p, s]; }
    // affixes this item can take, with the reason each is refused ('' = allowed); grouped by family in the UI
    pool(slot) {
      const it = this.items[slot];
      if (!it || it.u) return [];
      const rows = this.data.pools[this.base(it.b).p] || [];
      return rows.map(r => ({ r, why: this.refuseMod(it, r) }));
    }
    refuseMod(it, r, replacing = -1) {
      const m = this.mod(r);
      if (!m) return 'Unknown affix';
      if (m.lv > it.il) return `Item level ${m.lv} needed`;
      const fam = new Set(m.f);
      if (it.m.some((x, k) => k !== replacing && this.mod(x.r).f.some(f => fam.has(f)))) return 'An affix of this kind is already on the item';
      const [mp, ms] = this.caps(it), c = this.counts(it);
      if (replacing >= 0) { const g = this.mod(it.m[replacing].r).g; c[g === 1 ? 0 : 1]--; }
      if (m.g === 1 && c[0] >= mp) return mp ? `No prefix left (${mp} max)` : 'Normal items have no affixes';
      if (m.g === 2 && c[1] >= ms) return ms ? `No suffix left (${ms} max)` : 'Normal items have no affixes';
      return '';
    }
    addMod(slot, r, v = 1, replacing = -1) {
      const it = this.items[slot];
      const why = this.refuseMod(it, r, replacing);
      if (why) return why;
      if (replacing >= 0) it.m[replacing] = { r, v }; else it.m.push({ r, v });
      it.m.sort((a, b) => this.mod(a.r).g - this.mod(b.r).g);
      return null;
    }
    removeMod(slot, k) { const it = this.items[slot]; if (it && !it.u) it.m.splice(k, 1); }
    // tiers of one affix family on this base: mod rows sorted best first (T1 = highest level)
    tiers(slot, r) {
      const it = this.items[slot], m = this.mod(r);
      const key = tierKey(m);
      return (this.data.pools[this.base(it.b).p] || []).filter(x => tierKey(this.mod(x)) === key).sort((a, b) => this.mod(b).lv - this.mod(a).lv);
    }

    // ---- augments
    augCat(it, aRow) {
      const a = this.data.augments[aRow], c = this.base(it.b).c;
      for (const [k, e] of Object.entries(a.by)) if (this.data.cats[k].c.includes(c)) return e;
      return null;
    }
    refuseAug(slot, k, aRow) {
      const it = this.items[slot], a = this.data.augments[aRow];
      if (!it || !a) return 'Unknown';
      if (k >= it.so) return 'No socket';
      if (!this.augCat(it, aRow)) return 'No effect on this item';
      if (it.u && !a.u) return 'Cannot go in a unique';
      if (this.cls(this.base(it.b)).f.includes(6) && !a.j) return 'Cannot go in jewellery';
      return '';
    }
    setAug(slot, k, aRow) {
      const it = this.items[slot];
      if (aRow == null) { it.aug[k] = null; return null; }
      const why = this.refuseAug(slot, k, aRow);
      if (why) return why;
      it.aug[k] = aRow;
      return null;
    }
    setSockets(slot, n) {
      const it = this.items[slot], u = it.u && this.data.uniques[it.u];
      if (u && u.fs) return; // fixed by the unique (Tabula Rasa: jewel sockets, no augment sockets)
      it.so = Math.max(0, Math.min(this.base(it.b).so, n | 0));
      it.aug = it.aug.slice(0, it.so);
    }

    // ---- stats of one item: [[stat, value, source]] (source 'imp' | 'mod' | 'aug')
    value(t, v) { const [, a, b] = t; return Math.round(a + (b - a) * v); }
    stats(it) {
      const out = [], b = this.base(it.b);
      b.imp.forEach((r, k) => { for (const t of this.mod(r).t) out.push([t[0], this.value(t, it.imp[k] ?? 1), 'imp']); });
      for (const x of it.m) for (const t of this.mod(x.r).t) out.push([t[0], this.value(t, x.v), 'mod']);
      for (const a of it.aug) {
        if (a == null) continue;
        const e = this.augCat(it, a);
        if (e) for (const [s, v] of e.t) out.push([s, v, 'aug']);
      }
      return out;
    }
    sum(it) { const m = {}; for (const [s, v] of this.stats(it)) m[s] = (m[s] || 0) + v; return m; }

    // ---- item properties (client code, SPEC section 6): weapon damage / speed / crit, defences
    props(it) {
      const b = this.base(it.b), S = this.sum(it), g = s => S[s] || 0, out = {};
      const q = (it.q || 0) + g('local_item_quality_+');
      if (b.wp) {
        const [dmin, dmax, crit, speed, range, reload] = b.wp;
        const hid = ['fire', 'cold', 'lightning', 'chaos'].map(e => g(`local_weapon_implicit_hidden_%_base_damage_is_${e}`));
        const baseOf = v => Math.trunc(((100 - hid.reduce((a, x) => a + x, 0)) * v) / 100);
        const qd = g('local_quality_does_not_increase_damage') ? 0 : q;
        const phys = (base, add) => {
          if (g('local_weapon_no_physical_damage')) return 0;
          return Math.max(0, rnd(f32(f32(f32(qd * 0.01 + 1) * f32(g('local_physical_damage_+%') * 0.01 + 1)) * (add + base))));
        };
        out.phys = [phys(baseOf(dmin), g('local_minimum_added_physical_damage')), phys(baseOf(dmax), g('local_maximum_added_physical_damage'))];
        out.ele = {};
        ['fire', 'cold', 'lightning', 'chaos'].forEach((e, j) => {
          const lo = Math.max(0, rnd(g(`local_minimum_added_${e}_damage`) + Math.trunc((hid[j] * dmin) / 100)));
          const hi = Math.max(0, rnd(g(`local_maximum_added_${e}_damage`) + Math.trunc((hid[j] * dmax) / 100)));
          if (hi) out.ele[e] = [lo, hi];
        });
        const ov = g('local_weapon_base_crit_chance_permyriad_override');
        out.crit = ov || Math.trunc(((g('local_critical_strike_chance') + crit) * (g('local_critical_strike_chance_+%') + 100 + (q >> 2) * g('local_critical_strike_chance_+%_per_4%_quality'))) / 100);
        const ms = Math.trunc(f32(speed / f32(((q >> 3) * g('local_attack_speed_+%_per_8%_quality') + g('local_attack_speed_+%')) * 0.01 + 1)));
        out.aps = 1000 / ms;
        if (reload) out.reload = reload / 1000 / (1 + g('local_reload_speed_+%') / 100);
        out.range = range;
      }
      if (b.ar) {
        const qd = g('local_quality_does_not_increase_defences') ? 0 : q;
        const def = (base, flat, inc) => rnd(f32(f32(f32(inc * 0.01 + 1) * f32(qd * 0.01 + 1)) * (base + flat)));
        const aeES = g('local_armour_and_evasion_and_energy_shield_+%');
        const ar = def(b.ar[0], g('local_base_physical_damage_reduction_rating'),
          g('local_physical_damage_reduction_rating_+%') + g('local_armour_and_energy_shield_+%') + g('local_armour_and_evasion_+%') + aeES);
        const ev = def(b.ar[1], g('local_base_evasion_rating') + g('local_evasion_rating_and_energy_shield'),
          g('local_evasion_rating_+%') + g('local_evasion_and_energy_shield_+%') + g('local_armour_and_evasion_+%') + aeES);
        const noES = g('local_unique_tabula_rasa_no_requirement_or_energy_shield') || g('local_no_energy_shield') || g('local_hidden_no_energy_shield');
        const es = noES ? 0 : def(b.ar[2], g('local_energy_shield') + g('local_evasion_rating_and_energy_shield'),
          g('local_energy_shield_+%') + g('local_evasion_and_energy_shield_+%') + g('local_armour_and_energy_shield_+%') + aeES);
        if (ar) out.armour = ar;
        if (ev) out.evasion = ev;
        if (es) out.es = es;
        if (b.ar[4]) out.move = b.ar[4] / 100;
      }
      if (b.bl) out.block = b.bl;
      // local % as the defences' client rounding, without quality (provisional: DQ-23)
      if (b.sp) out.spirit = rnd(f32(f32(g('local_spirit_+%') * 0.01 + 1) * (b.sp + g('local_spirit'))));
      if (b.fl) out.flask = b.fl;
      out.q = q;
      return out;
    }

    // ---- requirements (client Item_AttributeRequirement / item level requirement, SPEC section 6)
    levelReq(it) {
      const S = this.sum(it), b = this.base(it.b);
      if (S.local_level_requirement_override) return Math.max(0, S.local_level_requirement_override);
      let lv = b.lv;
      const mods = [...b.imp, ...it.m.map(x => x.r)];
      for (const r of mods) lv = Math.max(lv, Math.trunc((this.mod(r).lv * 4) / 5));
      return lv;
    }
    attrReq(it) {
      const b = this.base(it.b), S = this.sum(it);
      if (!b.rq || S.local_unique_tabula_rasa_no_requirement_or_energy_shield || S.local_no_attribute_requirements) return [0, 0, 0];
      const pct = S['local_attribute_requirements_+%'] || 0;
      return b.rq.map(v => Math.max(0, Math.trunc(((pct + 100) * v) / 100)));
    }
    unmet(it, level, attrs) {
      const out = [], lv = this.levelReq(it);
      if (lv > level) out.push(`Level ${lv}`);
      this.attrReq(it).forEach((v, j) => { if (v > attrs[j]) out.push(`${v} ${ATTR[j]}`); });
      return out;
    }

    // ---- what equipped items add to the character (active weapon set): attribute flat / % (TRE-11), charm slots
    attrStats() {
      const flat = [0, 0, 0], pct = [0, 0, 0], A = this.data.attr;
      for (const s of this.activeSlots()) {
        const it = this.items[s];
        if (!it) continue;
        for (const [st, v] of this.stats(it)) {
          if (A.flat[st]) for (const j of A.flat[st]) flat[j] += v;
          if (A.pct[st]) for (const j of A.pct[st]) pct[j] += v;
        }
      }
      return { flat, pct };
    }
    // global stats of equipped items (active weapon set): every non-local stat summed, the base's Spirit as
    // base_spirit_from_equipment (Spirit, GEM-14; character sheet, STA-1)
    statSums() {
      const out = {};
      const add = (k, v) => { if (v) out[k] = (out[k] || 0) + v; };
      for (const s of this.activeSlots()) {
        const it = this.items[s];
        if (!it) continue;
        add('base_spirit_from_equipment', this.props(it).spirit || 0);
        for (const [st, v] of this.stats(it)) if (!st.startsWith('local_')) add(st, v);
      }
      return out;
    }
    // what the items' own properties give the character sheet (STA-1): armour / evasion / energy shield of every equipped
    // piece (joins the global % as the game's base_<slot>_* stats: provisional, DQ-24), the shield's block, the body
    // armour's movement penalty, the main-hand weapon's accuracy
    sheetProps() {
      const out = { armour: 0, evasion: 0, es: 0, block: 0, move: 0, acc: 0 };
      for (const s of this.activeSlots()) {
        const it = this.items[s];
        if (!it) continue;
        const p = this.props(it), S = this.sum(it);
        out.armour += p.armour || 0; out.evasion += p.evasion || 0; out.es += p.es || 0; out.move += p.move || 0;
        if (p.block) out.block += p.block + (S['local_additional_block_chance_%'] || 0);
        if (s.startsWith('Weapon')) out.acc += S.local_accuracy_rating || 0;
      }
      return out;
    }
    // client belt charm slots 0x142bb5450: (local_charm_slots or 1) + local_additional_charm_slots; no belt = none
    charmSlots() {
      const b = this.items.Belt1;
      if (!b) return 0;
      const S = this.sum(b);
      return (S.local_charm_slots || 1) + (S.local_additional_charm_slots || 0);
    }
    charmsUsed() { return ['Charm1', 'Charm2', 'Charm3'].filter(s => this.items[s]).length; }
    // augment limits (SoulCoreLimits): [[text, used, max]] over equipped items
    limits() {
      const use = {};
      for (const s of this.activeSlots()) {
        const it = this.items[s];
        if (!it) continue;
        for (const a of it.aug) {
          const L = a != null && this.data.augments[a].lim;
          if (L) { use[L[0]] = use[L[0]] || [L[2], 0, L[1]]; use[L[0]][1]++; }
        }
      }
      return Object.values(use);
    }
    // skills granted by active items: [{slot, g gem row, lvl owner level = item level (DQ-13)}]
    granted() {
      const out = [];
      for (const s of this.activeSlots()) {
        const it = this.items[s];
        if (!it) continue;
        const rows = [...(this.base(it.b).sk || [])];
        for (const x of it.m) rows.push(...(this.mod(x.r).sk || []));
        for (const g of rows) out.push({ slot: s, g, own: it.il });
      }
      return out;
    }

    toJSON() { return { ws: this.ws, items: this.items }; }
    load(s) {
      this.items = {};
      this.ws = s && s.ws === 2 ? 2 : 1;
      for (const [slot, it] of Object.entries((s && s.items) || {})) {
        if (!SLOTS.includes(slot) || !it || !this.base(it.b)) continue;
        if (it.u && !this.data.uniques[it.u]) continue;
        const b = this.base(it.b);
        const x = { b: it.b, r: it.u ? 'U' : 'NMR'.includes(it.r) ? it.r : 'R', il: Math.max(1, Math.min(100, it.il | 0 || 82)),
          q: Math.max(0, Math.min(b.q || 0, it.q | 0)), m: (it.m || []).filter(m => this.mod(m.r)).map(m => ({ r: m.r, v: clamp01(m.v) })),
          imp: b.imp.map((_, k) => clamp01((it.imp || [])[k] ?? 1)), so: Math.max(0, it.so | 0),
          aug: (it.aug || []).map(a => (a != null && this.data.augments[a] ? a : null)) };
        if (it.u) x.u = it.u;
        this.items[slot] = x;
      }
    }
  }
  function clamp01(v) { v = +v; return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1; }
  // one family of tiers = same generation type + family + stats (IncreasedLife1..13)
  function tierKey(m) { return `${m.g}|${m.f.join(',')}|${m.t.map(t => t[0]).join(',')}`; }

  // text of an affix at a roll: the numbers of its minimum and maximum renders interpolated (handlers are linear)
  function modText(m, v) {
    if (!m.lo) return [];
    return m.lo.map((lo, i) => {
      const hi = m.hi[i];
      if (hi == null || lo === hi) return lo;
      const a = lo.match(/-?\d+(?:\.\d+)?/g) || [], b = hi.match(/-?\d+(?:\.\d+)?/g) || [];
      if (a.length !== b.length || lo.replace(/-?\d+(?:\.\d+)?/g, '#') !== hi.replace(/-?\d+(?:\.\d+)?/g, '#')) return v >= 0.5 ? hi : lo;
      let k = 0;
      return lo.replace(/-?\d+(?:\.\d+)?/g, () => {
        const x = +a[k], y = +b[k], dp = Math.max((a[k].split('.')[1] || '').length, (b[k].split('.')[1] || '').length);
        k++;
        const n = x + (y - x) * v;
        return dp ? n.toFixed(dp) : String(Math.round(n));
      });
    });
  }

  const api = { ItemModel, modText, tierKey, SLOTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== 'undefined' ? window : globalThis);
