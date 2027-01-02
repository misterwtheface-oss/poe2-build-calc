/* Equipment screen (PRD EQP-1..10): the game's paper doll (ItemBoxPaperDollInventoryLayout positions, inventory panel
   art), weapon set I / II, flasks and charms, item sheet (the game's item tooltip + editing), base / unique / affix /
   augment pickers. Rules live in js/items.js; the sheet and pickers are the Skills screen's (one shared implementation). */
(function (root) {
  'use strict';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const RAR = { N: 'Normal', M: 'Magic', R: 'Rare', U: 'Unique' };
  const SLOT_NAME = { Weapon1: 'Weapon', Offhand1: 'Off-hand', Weapon2: 'Weapon', Offhand2: 'Off-hand', Helm1: 'Helmet',
    BodyArmour1: 'Body armour', Amulet1: 'Amulet', Ring1: 'Left ring', Ring2: 'Right ring', Gloves1: 'Gloves', Boots1: 'Boots',
    Belt1: 'Belt', Flask1: 'Life flask', Flask2: 'Mana flask', Charm1: 'Charm', Charm2: 'Charm', Charm3: 'Charm' };

  class EquipUI {
    constructor(ctx) {
      this.ctx = ctx; // {items: () => ItemModel, gems, tree, attrs, level, save, toast, skills: SkillsUI}
    }
    get im() { return this.ctx.items(); }
    get D() { return this.im.data; }
    get T() { return this.D.txt; }
    get sk() { return this.ctx.skills; }

    load() { return this.loading || (this.loading = this.loadArt()); }
    async loadArt() {
      const a = this.D.art.panel;
      const im = await new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = a.src; });
      this.sheet = { src: a.src, f: a.f, W: im ? im.naturalWidth : 1, H: im ? im.naturalHeight : 1 };
      if (!im) return;
      const css = [];
      for (const r of ['Normal', 'Magic', 'Rare', 'Unique']) {
        for (const part of ['Left', 'Middle', 'Right']) {
          const f = a.f[`hdr.${r}.${part}`];
          if (!f) continue;
          const cv = document.createElement('canvas'); cv.width = f[2]; cv.height = f[3];
          cv.getContext('2d').drawImage(im, f[0], f[1], f[2], f[3], 0, 0, f[2], f[3]);
          css.push(`.hdr-${r} .h${part[0]}{background-image:url(${cv.toDataURL()})}`);
        }
        const f = a.f[`sep.${r}`];
        if (f) {
          const cv = document.createElement('canvas'); cv.width = f[2]; cv.height = f[3];
          cv.getContext('2d').drawImage(im, f[0], f[1], f[2], f[3], 0, 0, f[2], f[3]);
          css.push(`.sep-${r}{background-image:url(${cv.toDataURL()})}`);
        }
        css.push(`.rar-${r}{color:rgb(${this.D.frames[r].col.join(',')})}`);
      }
      const s = document.createElement('style'); s.textContent = css.join('\n'); document.head.appendChild(s);
    }
    spr(key, w, h) {
      const sh = this.sheet, f = sh && sh.f[key];
      if (!f) return `width:calc(var(--u)*${w});height:calc(var(--u)*${h})`;
      const sx = w / f[2], sy = h / f[3];
      return `width:calc(var(--u)*${w});height:calc(var(--u)*${h});background:url(${sh.src}) no-repeat;` +
        `background-size:calc(var(--u)*${sh.W * sx}) calc(var(--u)*${sh.H * sy});background-position:calc(var(--u)*${-f[0] * sx}) calc(var(--u)*${-f[1] * sy})`;
    }

    // ---- geometry: the game's inventory panel backdrop (InventoryPanelUpperBackground, 1x px), which carries the ten slot
    // frames; slots from ItemBoxPaperDollInventoryLayout, whose origin sits 77 px above the backdrop (measured: helmet and
    // weapon frame centres match the layout's to the pixel). Flasks + charms: the panel's own frames on the lower band,
    // placed as in the game (user's inventory shot, 2027-01-01; provisional, no layout table found).
    layout() {
      const cell = this.D.cell, bg = this.D.art.bg, L = {}, Y0 = 77;
      for (const [k, s] of Object.entries(this.D.slots)) {
        const [x, y, w, h] = s.r;
        L[k] = [x, y - Y0, w * cell, h * cell];
      }
      L.Weapon2 = L.Weapon1; L.Offhand2 = L.Offhand1;
      const fy = bg.h - 165, fx = (bg.w - (119 + 245 + 119)) / 2, cx = fx + 119, cy = fy + (165 - 87) / 2;
      const deco = [['InventoryPanelPotionLifeLeft', fx, fy, 119, 165], ['InventoryPanelCharmSlots3x1', cx, cy, 245, 87],
        ['InventoryPanelPotionManaRight', cx + 245, fy, 119, 165]];
      L.Flask1 = [fx + 20, fy + 6, 95, 153];
      L.Flask2 = [cx + 245 + 4, fy + 6, 95, 153];
      [0, 1, 2].forEach(i => { L['Charm' + (i + 1)] = [cx + 5 + i * 79, cy + 5, 77, 77]; });
      // weapon set I / II tabs on the top edge above each weapon, as in the game
      const tabs = ['Weapon1', 'Offhand1'].map(k => L[k][0] + L[k][2] / 2 - 46);
      return { L, W: bg.w, H: bg.h, deco, tabs };
    }

    async show(el) { this.el = el; await this.load(); this.render(); }
    render() {
      if (!this.el) return;
      const im = this.im, lvl = this.ctx.level(), attrs = this.ctx.attrs();
      const { L, W, H, deco, tabs } = this.layout();
      const w = Math.min(this.el.clientWidth - 16, 760), u = w / W;
      const cs = im.charmSlots(), cu = im.charmsUsed();
      const lim = im.limits().map(([t, n, m]) => `<span class="${n > m ? 'bad' : ''}">${esc(t)} (${n}/${m})</span>`).join(' · ');
      const at = (x, y) => `left:calc(var(--u)*${x});top:calc(var(--u)*${y})`;
      let h = `<div class="eq-col" style="--u:${u}px;width:${w}px">
        <div class="eq-head"><div class="eq-sum">Level ${lvl} · Str ${attrs[0]} · Dex ${attrs[1]} · Int ${attrs[2]}<br>
          <span class="${cu > cs ? 'bad' : ''}">${esc(this.T.charms)} ${cu}/${cs}</span>${lim ? ' · ' + lim : ''}</div></div>
        <div class="eq-doll" style="height:calc(var(--u)*${H});background-image:url(${this.D.art.bg.src})">`;
      for (const [k, x, y, fw, fh] of deco) h += `<i class="eq-deco" style="${at(x, y)};${this.spr(k, fw, fh)}"></i>`;
      for (const x of tabs) {
        h += [1, 2].map(n => `<button class="eq-set${im.ws === n ? ' on' : ''}" data-ws="${n}" aria-label="Weapon set ${n}"
          style="${at(x + (n - 1) * 46, 0)};${this.spr(`InventoryPanelWeaponSwap${n}${im.ws === n ? 'Active' : 'Inactive'}`, 46, 39)}"></button>`).join('');
      }
      for (const slot of im.activeSlots()) h += this.slotHTML(slot, L[slot], lvl, attrs, cs);
      this.el.innerHTML = h + `</div><p class="eq-hint">Tap a slot to add or edit an item</p>${this.sheetHTML()}</div>`;
    }
    // character sheet under the doll (STA-1): the game's panel values, then summed increases
    sheetHTML() {
      const c = this.ctx.sheet();
      if (!c) return '';
      const n = v => v.toLocaleString('en-US'), pct = v => `${v > 0 ? '+' : ''}${v}%`;
      const row = (t, v, cls = '', sub = '') => `<div class="cs-row"><span>${t}</span><b class="${cls}">${v}${sub ? ` <i>${sub}</i>` : ''}</b></div>`;
      const grp = (t, rows) => rows.length ? `<section class="cs-grp"><h3>${t}</h3>${rows.join('')}</section>` : '';
      const RES = { fire: 'Fire', cold: 'Cold', lightning: 'Lightning', chaos: 'Chaos' };
      const [s, d, i] = c.attrs;
      return `<div class="cs">${grp('Attributes', [row('Strength', s), row('Dexterity', d), row('Intelligence', i)])}
        ${grp('Resources', [row('Life', n(c.life)), row('Mana', n(c.mana)), row('Energy shield', n(c.es)), row('Spirit', n(c.spirit))])}
        ${grp('Defences', [row('Armour', n(c.armour)), row('Evasion', n(c.evasion)),
          ...c.res.map(r => row(`${RES[r.e]} resistance`, `${r.v}%`, r.v < 0 ? 'bad' : '', `max ${r.max}%`)),
          ...(c.block ? [row('Block chance', `${c.block}%`, '', `max ${c.blockMax}%`)] : [])])}
        ${grp('Recovery', [row('Life regeneration', `${c.lifeRegen.toFixed(1)}/s`), row('Mana regeneration', `${c.manaRegen.toFixed(1)}/s`)])}
        ${grp('Other', [row('Movement speed', pct(c.move), c.move < 0 ? 'bad' : ''), row('Accuracy', n(c.accuracy)), row('Ailment threshold', n(c.ailment))])}
        ${grp('Increases', c.inc.map(([t, v]) => row(t, pct(v), v < 0 ? 'bad' : '')))}</div>`;
    }
    slotHTML(slot, [x, y, w, hh], lvl, attrs, charmSlots) {
      const it = this.im.items[slot];
      const pos = `left:calc(var(--u)*${x});top:calc(var(--u)*${y});width:calc(var(--u)*${w});height:calc(var(--u)*${hh})`;
      const locked = /^Charm/.test(slot) && +slot.slice(-1) > charmSlots;
      if (!it) {
        return `<button class="eq-slot empty" data-slot="${slot}" aria-label="Add ${esc(SLOT_NAME[slot])}" style="${pos}">${locked
          ? `<i style="${this.spr('InventoryPanelCharmBlocker', w, hh)}"></i>` : ''}</button>`;
      }
      const b = this.im.base(it.b), pic = this.pic(it), bad = this.im.unmet(it, lvl, attrs).length > 0;
      return `<button class="eq-slot r-${RAR[it.r]}${bad ? ' bad' : ''}${locked ? ' over' : ''}" data-slot="${slot}" aria-label="${esc(this.name(it))}" style="${pos}">
        ${pic ? `<img src="${pic}" alt="" draggable="false">` : `<span>${esc(b.n)}</span>`}</button>`;
    }
    pic(it) { const u = it.u && this.D.uniques[it.u]; return (u && u.i) || this.im.base(it.b).i; }
    name(it) { return it.u || this.im.base(it.b).n; }
    itemName(src) { const slot = String(src).split(':')[1], it = this.im.items[slot]; return it ? this.name(it) : 'an item'; }

    // ---- item tooltip: the game's layout (header by rarity, properties, requirements, implicit / augment / explicit lines)
    tipHTML(slot) {
      const im = this.im, it = im.items[slot], b = im.base(it.b), T = this.T, r = RAR[it.r];
      const p = im.props(it), lvl = this.ctx.level(), attrs = this.ctx.attrs();
      const sep = `<i class="sep sep-${r}"></i>`;
      const two = it.u ? `<b class="hM"><span>${esc(it.u)}</span><span>${esc(b.n)}</span></b>` : `<b class="hM">${esc(b.n)}</b>`;
      let h = `<div class="hdr hdr-${r}${it.u ? ' two' : ''}"><i class="hL"></i>${two}<i class="hR"></i></div><div class="tb item rar-${r}">`;
      const prop = (k, v, aug) => `<p class="prop">${esc(k)}: <b class="${aug ? 'aug' : ''}">${v}</b></p>`;
      h += `<p class="prop dim">${esc(im.cls(b).n)}</p>`;
      if (p.q) h += prop(T.quality, `+${p.q}%`, true);
      if (p.phys && (p.phys[1] || !Object.keys(p.ele).length)) h += prop(T.phys, `${p.phys[0]}-${p.phys[1]}`, p.phys[1] !== b.wp[1]);
      if (p.ele) for (const [e, [lo, hi]] of Object.entries(p.ele)) h += `<p class="prop">${esc(T[e] || e)}: <b class="el-${e}">${lo}-${hi}</b></p>`;
      if (p.crit != null) h += prop(T.crit, `${(p.crit / 100).toFixed(2)}%`, p.crit !== b.wp[2]);
      if (p.aps) h += prop(T.aps, p.aps.toFixed(2), Math.abs(p.aps - 1000 / b.wp[3]) > 1e-6);
      if (p.reload) h += prop(T.reload, `${p.reload.toFixed(2)}s`);
      if (p.block) h += prop(T.block, `${p.block}%`);
      if (p.armour) h += prop(T.armour, p.armour, p.armour !== b.ar[0]);
      if (p.evasion) h += prop(T.evasion, p.evasion, p.evasion !== b.ar[1]);
      if (p.es) h += prop(T.es, p.es, p.es !== b.ar[2]);
      if (p.spirit) h += prop(T.spirit, p.spirit, p.spirit !== b.sp);
      const S = im.sum(it);
      if (b.c === 'Belt') h += prop(T.charms, (S.local_charm_slots || 1) + (S.local_additional_charm_slots || 0));
      const req = [], lr = im.levelReq(it);
      if (lr > 1) req.push([`Level ${lr}`, lr > lvl]);
      im.attrReq(it).forEach((v, j) => { if (v) req.push([`${v} ${['Str', 'Dex', 'Int'][j]}`, v > attrs[j]]); });
      if (req.length) h += `<p class="req">${esc(T.req)} ${req.map(([s, bad]) => `<span class="${bad ? 'bad' : ''}">${esc(s)}</span>`).join(', ')}</p>`;
      h += `<p class="prop dim">${esc(T.ilvl)}: ${it.il}</p>`;
      const sm = this.sk, link = s => KW.rich(s, x => sm.linkify(x));
      const imp = b.imp.flatMap((rw, k) => modText(im.mod(rw), it.imp[k] ?? 1));
      if (imp.length) h += sep + imp.map(l => `<p class="mod">${link(l)}</p>`).join('');
      const aug = [], bond = [];
      for (const a of it.aug) {
        if (a == null) continue;
        const e = im.augCat(it, a);
        if (e) { aug.push(...e.tx); if (e.btx) bond.push(...e.btx); }
      }
      const uq = it.u && this.D.uniques[it.u];
      const ex = it.m.flatMap(x => modText(im.mod(x.r), x.v));
      const gs = im.granted().filter(g => g.slot === slot);
      if (aug.length || ex.length || gs.length || (uq && (uq.tx || uq.fs))) h += sep;
      for (const g of gs) {
        const gem = this.ctx.gems.gem(g.g);
        if (gem) h += `<p class="mod">Grants Skill: <a class="sk-link" data-g="${g.g}">Level ${this.ctx.gems.grantedLevel(gem, g.own)} ${esc(gem.n)}</a></p>`;
      }
      h += aug.map(l => `<p class="mod aug">${link(l)}</p>`).join('');
      if (bond.length) h += `<p class="dim">${esc(T.bonded)}</p>` + bond.map(l => `<p class="mod dim">${link(l)}</p>`).join('');
      h += ex.map(l => `<p class="mod">${link(l)}</p>`).join('');
      if (uq && uq.tx) h += uq.tx.map(l => `<p class="mod prov" title="Wiki text: not yet matched to a game affix">${link(l)}</p>`).join('');
      if (uq && uq.fs) h += `<p class="mod">Has ${uq.fs[0]} ${esc(uq.fs[1][0].toUpperCase() + uq.fs[1].slice(1))} Sockets</p>`;
      if (it.so && !(uq && uq.fs)) h += `<p class="prop dim">${esc(T.sockets)}: ${it.aug.filter(a => a != null).length}/${it.so}</p>`;
      return h + '</div>';
    }
  }

  // ---- interaction: slots, item sheet (tooltip + editing), pickers (the Skills screen's sheet / picker)
  Object.assign(EquipUI.prototype, {
    bind(el) {
      el.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.ws) { this.im.ws = +b.dataset.ws; this.changed(); }
        else if (b.dataset.slot) { const s = b.dataset.slot; if (this.im.items[s]) this.openItem(s); else this.pickBase(s); }
      });
    },
    changed() { this.ctx.changed(); this.render(); },

    openItem(slot) {
      const im = this.im, it = im.items[slot], b = im.base(it.b), sk = this.sk;
      const opt = (vals, cur, lab) => vals.map(v => `<option value="${v}"${v === cur ? ' selected' : ''}>${lab ? lab(v) : v}</option>`).join('');
      const range = n => Array.from({ length: n + 1 }, (_, i) => i);
      let h = this.tipHTML(slot) + `<div class="sk-ctl">`;
      if (!it.u) h += `<label>Rarity <select data-ch="rar">${['N', 'M', 'R'].map((r, i) => `<option value="${i}"${it.r === r ? ' selected' : ''}>${esc(this.T[RAR[r]])}</option>`).join('')}</select></label>`;
      h += `<label>${esc(this.T.ilvl)} <select data-ch="il">${opt(range(100).slice(1), it.il)}</select></label>`;
      if (b.q) h += `<label>${esc(this.T.quality)} <select data-ch="q">${opt(range(b.q), it.q, v => v + '%')}</select></label>`;
      const uq = it.u && this.D.uniques[it.u];
      if (b.so && !(uq && uq.fs)) h += `<label>${esc(this.T.sockets)} <select data-ch="so">${opt(range(b.so), it.so)}</select></label>`;
      h += `</div>`;
      // affix rows: text at the roll, tier, roll slider, remove
      const rows = [];
      b.imp.forEach((r, k) => { const m = im.mod(r); if (m.t.some(t => t[1] !== t[2])) rows.push(this.rollRow(modText(m, it.imp[k] ?? 1), `imp:${k}`, it.imp[k] ?? 1, null, null, 'Implicit')); });
      it.m.forEach((x, k) => {
        const m = im.mod(x.r), varies = m.t.some(t => t[1] !== t[2]);
        let tier = null;
        if (!it.u) {
          const ts = im.tiers(slot, x.r);
          tier = `<select data-ch="tier:${k}" aria-label="Tier">${ts.map((r, i) => `<option value="${r}"${r === x.r ? ' selected' : ''}${im.mod(r).lv > it.il ? ' disabled' : ''}>T${i + 1} · level ${im.mod(r).lv}</option>`).join('')}</select>`;
        }
        rows.push(this.rollRow(modText(m, x.v), varies ? `roll:${k}` : null, x.v, tier, it.u ? null : k, m.g === 1 ? 'Prefix' : m.g === 2 ? 'Suffix' : ''));
      });
      if (rows.length) h += `<div class="eq-mods">${rows.join('')}</div>`;
      const btns = [];
      if (!it.u && it.r !== 'N') {
        const [mp, ms] = im.caps(it), [p, s] = im.counts(it);
        btns.push(`<button class="btn" data-act="pre"${p >= mp ? ' disabled' : ''}>Add prefix (${p}/${mp})</button>`);
        btns.push(`<button class="btn" data-act="suf"${s >= ms ? ' disabled' : ''}>Add suffix (${s}/${ms})</button>`);
      }
      for (let k = 0; k < it.so; k++) {
        const a = it.aug[k] != null ? this.D.augments[it.aug[k]] : null;
        btns.push(`<button class="btn" data-act="aug:${k}">${a ? `Change ${esc(a.n)}` : `Add augment ${k + 1}`}</button>`);
      }
      btns.push(`<button class="btn" data-act="swap">Replace item</button><button class="btn danger" data-act="rm">Remove item</button>`);
      h += `<div class="sk-btns">${btns.join('')}</div>`;
      const acts = {
        pre: () => this.pickAffix(slot, 1), suf: () => this.pickAffix(slot, 2),
        swap: () => { sk.closeSheet(); this.pickBase(slot); },
        rm: () => { im.clear(slot); this.changed(); sk.closeSheet(); },
      };
      for (let k = 0; k < it.so; k++) acts[`aug:${k}`] = () => this.pickAug(slot, k);
      it.m.forEach((_, k) => { acts[`del:${k}`] = () => { im.removeMod(slot, k); this.changed(); this.openItem(slot); }; });
      const re = () => { this.changed(); this.openItem(slot); };
      const ch = {
        rar: v => { im.setRarity(slot, 'NMR'[v]); re(); }, il: v => { im.setLevel(slot, v); re(); },
        q: v => { im.setQuality(slot, v); re(); }, so: v => { im.setSockets(slot, v); re(); },
      };
      b.imp.forEach((_, k) => { ch[`imp:${k}`] = v => { im.setRoll(slot, k, v / 100, true); re(); }; });
      it.m.forEach((x, k) => {
        ch[`roll:${k}`] = v => { im.setRoll(slot, k, v / 100); re(); };
        ch[`tier:${k}`] = v => { const why = im.addMod(slot, v, x.v, k); if (why) this.ctx.toast(why); re(); };
      });
      sk.sheet(h, acts, ch);
    },
    rollRow(lines, key, v, tier, del, label) {
      return `<div class="eq-mod"><div class="eq-mt">${label ? `<em>${esc(label)}</em>` : ''}${lines.map(l => `<span>${KW.rich(l)}</span>`).join('')}</div>
        <div class="eq-mc">${tier || ''}${key ? `<input type="range" min="0" max="100" value="${Math.round(v * 100)}" data-ch="${key}" aria-label="Roll">` : ''}
        ${del != null ? `<button class="btn" data-act="del:${del}" aria-label="Remove affix">Remove</button>` : ''}</div></div>`;
    },

    // ---- pickers
    pickBase(slot) {
      const im = this.im, D = this.D, rows = [], classes = new Map();
      for (const [row, b] of Object.entries(D.bases)) {
        if (im.fits(slot, +row)) continue;
        classes.set(b.c, im.cls(b).n);
        rows.push({ row: 'b' + row, n: b.n, c: b.c, sub: `${im.cls(b).n} · level ${b.lv}${this.baseSummary(b)}`, ico: this.ico(b.i), lv: b.lv });
      }
      for (const [name, u] of Object.entries(D.uniques)) {
        const b = D.bases[u.b];
        if (im.fits(slot, u.b)) continue;
        // a unique is its base's class; its requirement = the base's with the unique's own affixes (attrReq)
        const rq = im.attrReq({ b: u.b, u: name, r: 'U', il: 82, m: u.m.map(r => ({ r, v: 1 })), imp: b.imp.map(() => 1), q: 0, so: 0, aug: [] });
        rows.push({ row: 'u' + name, n: name, c: b.c, u: 1, rq, sub: `${b.n} · ${im.cls(b).n}`, ico: this.ico(u.i || b.i), cls: 'rar-Unique', lv: b.lv });
      }
      rows.sort((a, b) => !!a.u - !!b.u || a.lv - b.lv || a.n.localeCompare(b.n));
      const filters = [{ opts: [['', 'All item types'], ...[...classes].map(([c, n]) => [c, n])], test: (r, v) => r.c.toLowerCase() === v },
        this.sk.attrSpec(rows, r => r.rq || D.bases[r.row.slice(1)].rq || [0, 0, 0]),
        { tog: 'Uniques only', test: r => !!r.u }];
      if (classes.size < 2) filters.shift();
      const put = key => key[0] === 'u' ? im.equip(slot, D.uniques[key.slice(1)].b, key.slice(1)) : im.equip(slot, +key.slice(1));
      this.sk.picker(`Choose ${SLOT_NAME[slot].toLowerCase()}`, rows, key => this.preview(slot, () => put(key), 'Equip item'), filters);
    },
    baseSummary(b) {
      if (b.wp) return ` · ${b.wp[0]}-${b.wp[1]} physical · ${(1000 / b.wp[3]).toFixed(2)}/s`;
      if (b.ar) return ' · ' + [['armour', 0], ['evasion', 1], ['energy shield', 2]].filter(([, j]) => b.ar[j]).map(([n, j]) => `${b.ar[j]} ${n}`).join(' / ');
      return '';
    },
    ico(src) { return `<i class="eq-ico">${src ? `<img src="${src}" alt="" loading="lazy">` : ''}</i>`; },
    pickAffix(slot, g) {
      const im = this.im, it = im.items[slot], seen = new Map();
      for (const { r } of im.pool(slot)) {
        const m = im.mod(r);
        if (m.g !== g) continue;
        const k = tierKey(m), best = seen.get(k);
        // the family's best tier the item level allows (else its lowest, refused with the level it needs)
        const okLv = m.lv <= it.il;
        if (!best || (okLv && (im.mod(best).lv > it.il || m.lv > im.mod(best).lv)) || (!okLv && im.mod(best).lv > it.il && m.lv < im.mod(best).lv)) seen.set(k, r);
      }
      const rows = [...seen.values()].map(r => {
        const m = im.mod(r), ts = im.tiers(slot, r), t = ts.indexOf(r) + 1;
        return { row: r, n: KW.plain((m.rg || m.hi || [m.id]).join(' / ')), c: '', sub: `${m.n ? m.n + ' · ' : ''}T${t} of ${ts.length} · level ${m.lv}`, why: im.refuseMod(it, r), ico: '' };
      }).sort((a, b) => !!a.why - !!b.why || a.n.localeCompare(b.n));
      this.sk.picker(g === 1 ? 'Add prefix' : 'Add suffix', rows, r => this.preview(slot, () => im.addMod(slot, r, 1), g === 1 ? 'Add prefix' : 'Add suffix'), [['', 'All']]);
    },
    pickAug(slot, k) {
      const im = this.im, it = im.items[slot], lvl = this.ctx.level(), kinds = new Set();
      const rows = [];
      for (const [row, a] of Object.entries(this.D.augments)) {
        const e = im.augCat(it, +row);
        if (!e) continue;
        kinds.add(a.k);
        rows.push({ row: +row, n: a.n, c: a.k, sub: KW.plain(e.tx.join(' / ')), why: im.refuseAug(slot, k, +row), warn: a.lv > lvl ? `Requires Level ${a.lv}` : '', ico: this.ico(a.i), lv: a.lv });
      }
      rows.sort((a, b) => a.c.localeCompare(b.c) || a.lv - b.lv || a.n.localeCompare(b.n));
      const cur = it.aug[k];
      if (cur != null) rows.unshift({ row: 'none', n: 'Empty socket', c: '', sub: 'Remove the augment', ico: '' });
      this.sk.picker(`Augment socket ${k + 1}`, rows, r => this.preview(slot, () => im.setAug(slot, k, r === 'none' ? null : r), r === 'none' ? 'Empty socket' : 'Socket augment'),
        [['', 'All augments'], ...[...kinds].sort().map(x => [x, x])]);
    },
    // PRV-1: the item as it would be (tooltip + what changes) over the list; the button applies it and opens the item
    preview(slot, apply, label) {
      this.sk.preview(this.ctx.trial(apply, () => this.tipHTML(slot)), '', label, () => {
        const why = apply();
        if (why) return this.ctx.toast(why);
        this.sk.closePicker(); this.changed(); this.openItem(slot);
      });
    },
  });

  root.EquipUI = EquipUI;
})(window);
