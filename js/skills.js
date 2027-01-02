/* Skills screen (PRD GEM-1..8): the game's Skills panel art, skill cards with their socket strip, gem / support pickers,
   gem tooltips (GEM-6) and skill-name links (GEM-7). Rules live in js/gems.js; this file only draws and dispatches.
   Card geometry is in the art's own pixels (839-wide strips), scaled by --u = card width / 839. */
(function (root) {
  'use strict';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLOUR = { 1: 'Red', 2: 'Green', 3: 'Blue', 4: 'White' };
  // socket centres in SkillPanelExpandGem (839 x 189) and SkillPanelCollapseGem (839 x 79), measured on the art
  const EXP = { act: [107, 134], sup: [243, 361, 479, 597, 715], y: 134 };
  const COL = { act: [188, 40], sup: [263, 331, 399, 467, 535], y: 40 };

  class SkillsUI {
    constructor(ctx) {
      this.ctx = ctx; // {gems: GemModel, tree: () => TreeModel, save, toast, data}
      this.sheets = null;
    }
    get gm() { return this.ctx.gems; }
    get txt() { return this.gm.data.txt; }
    level() { return this.ctx.tree().level; }
    attrs() { return this.ctx.tree().attributes(this.gm.data.attrOpt, this.ctx.itemAttrs && this.ctx.itemAttrs()); }
    spiritS() { return this.ctx.tree().statSums(this.ctx.itemSpirit && this.ctx.itemSpirit()); }

    // ---- art: three sheets, loaded on the first visit (their natural size is needed for the background maths)
    load() { return this.loading || (this.loading = this.loadSheets()); }
    async loadSheets() {
      const a = this.gm.data.art, out = {};
      await Promise.all(Object.entries(a).map(([k, s]) => new Promise(res => {
        const im = new Image();
        im.onload = () => { out[k] = { src: s.src, f: s.f, W: im.naturalWidth, H: im.naturalHeight, im }; res(); };
        im.onerror = () => { out[k] = { src: s.src, f: s.f, W: 1, H: 1 }; res(); };
        im.src = s.src;
      })));
      this.sheets = out;
      // gem tooltip header: the game's ItemsHeaderGem 3-slice, cut once (same pattern as the passive headers)
      const p = out.panel, css = [];
      for (const part of ['Left', 'Middle', 'Right']) {
        const f = p.im && p.f[`hdr.Gem.${part}`];
        if (!f) continue;
        const cv = document.createElement('canvas'); cv.width = f[2]; cv.height = f[3];
        cv.getContext('2d').drawImage(p.im, f[0], f[1], f[2], f[3], 0, 0, f[2], f[3]);
        css.push(`.hdr-Gem .h${part[0]}{background-image:url(${cv.toDataURL()})}`);
      }
      const s = document.createElement('style'); s.textContent = css.join('\n'); document.head.appendChild(s);
    }
    // CSS for one frame of a sheet drawn into a box of w x h art units (u = card unit)
    spr(sheet, key, w, h) {
      const sh = this.sheets[sheet], f = sh && sh.f[key];
      if (!f) return `width:calc(var(--u)*${w});height:calc(var(--u)*${h})`;
      const sx = w / f[2], sy = h / f[3];
      return `width:calc(var(--u)*${w});height:calc(var(--u)*${h});background:url(${sh.src}) no-repeat;` +
        `background-size:calc(var(--u)*${sh.W * sx}) calc(var(--u)*${sh.H * sy});` +
        `background-position:calc(var(--u)*${-f[0] * sx}) calc(var(--u)*${-f[1] * sy})`;
    }
    at(x, y, css) { return `position:absolute;left:calc(var(--u)*${x});top:calc(var(--u)*${y});${css}`; }
    // a box centred on (cx, cy)
    mid(cx, cy, w, h, css) { return this.at(cx - w / 2, cy - h / 2, css); }
    icon(g, size) {
      if (g.i && this.sheets.icons.f[g.i]) return this.spr('icons', g.i, size, size);
      return g.it ? this.spr('items', g.it, size, size) : ''; // 5 supports have only their item art (extract 02)
    }

    // ---- screen
    async show(el) {
      this.el = el;
      await this.load();
      this.render();
    }
    render() {
      if (!this.el) return;
      const gm = this.gm, lvl = this.level(), attrs = this.attrs();
      gm.sync(this.ctx.tree());
      const st = gm.status(lvl, attrs), sp = this.sp = gm.spirit(lvl, this.spiritS());
      // the game's panel (GEM-10): SkillPanelFrame (969 wide, plaque 30-138, border 42 / 41, foot 19) over the
      // SkillGemPanelBG parchment; cards (839 wide) centred in the frame's opening; --u = panel width / 969
      const P = Math.min(this.el.clientWidth - 8, 700), u = P / 969;
      const capTxt = ['Str', 'Dex', 'Int'].map((a, j) => `<b class="${st.over[j] ? 'bad' : ''}">${a}</b> (${st.used[j]}/${st.cap[j]})`).join(', ');
      const kal = st.kal ? ` · <span class="${st.kal > st.kalMax ? 'bad' : ''}">Kalguuran (${st.kal}/${st.kalMax})</span>` : '';
      const un = this.ctx.tree().unpicked();
      const pb = this.gm.data.pbg;
      let h = `<div class="sk-panel" style="--u:${u}px;width:${P}px;--frame:url(${pb.frame});--bgt:url(${pb.bg_top});--bgf:url(${pb.bg_fill});--bgb:url(${pb.bg_bottom})">
        <div class="sk-title">${esc(this.txt.title)}</div>
        <div class="sk-col">
        <div class="sk-head"><div>${esc(this.txt.cap)}</div><div>${capTxt}${kal}</div>
          <div class="sk-attr">Level ${lvl} · Str ${attrs[0]} · Dex ${attrs[1]} · Int ${attrs[2]} · <span class="${sp.off.size ? 'bad' : ''}">Spirit ${sp.want}/${sp.total}</span>${un ? ` · <span class="bad">${un} attribute node${un > 1 ? 's' : ''} unassigned</span>` : ''}</div></div>`;
      // one list, as in the game: skill and Spirit (buff) gems together; supports sit in each card's small sockets
      h += gm.skills.map((s, i) => this.card(s, i, lvl, attrs)).join('');
      h += `<button class="btn wide sk-add" data-add="1">Add skill gem</button>`;
      h += `<button class="btn wide sk-add" data-browse="1">Browse gems</button>`;
      this.el.innerHTML = h + '</div></div>';
    }
    card(s, i, lvl, attrs) {
      const gm = this.gm, g = gm.gem(s.g), L = gm.level(s, lvl), n = gm.sockets(s, lvl);
      const unmet = gm.unmet(s.g, L, lvl, attrs);
      const shut = !!s.shut;
      const asc = s.src !== 'gem';
      let h = `<div class="sk-card${shut ? ' shut' : ''}" data-i="${i}" style="height:calc(var(--u)*${shut ? 79 : 189})">`;
      if (shut) h += `<i style="${this.at(0, 0, this.spr('panel', asc ? 'SkillPanelCollapseAscendancy' : 'SkillPanelCollapseGem', 839, 79))}"></i>`;
      else if (asc) {
        h += `<i style="${this.at(0, 0, this.spr('panel', 'SkillPanelExpandAscendancy', 839, 79))}"></i>`;
        h += `<i style="${this.at(0, 80, this.spr('panel', 'SkillPanelExpandSockets', 839, 109))}"></i>`;
      } else h += `<i style="${this.at(0, 0, this.spr('panel', 'SkillPanelExpandGem', 839, 189))}"></i>`;
      h += `<button class="sk-fold" data-fold="${i}" aria-label="${shut ? 'Expand' : 'Collapse'}" style="${this.at(18, 22, this.spr('panel', 'InfoArrow', 36, 36))};transform:rotate(${shut ? 90 : -90}deg)"></button>`;
      h += `<button class="sk-ico" data-gem="${i}" aria-label="${esc(g.n)}" style="${this.at(77, 10, this.icon(g, 60))}"></button>`;
      if (!shut) {
        h += `<button class="sk-name" data-gem="${i}" style="${this.at(160, 0, 'height:calc(var(--u)*79);width:calc(var(--u)*300)')}">${esc(g.n)}</button>`;
        h += `<span class="sk-lvl${unmet.length ? ' bad' : ''}" style="${this.at(460, 0, 'height:calc(var(--u)*79);width:calc(var(--u)*110)')}">${esc(this.txt.level)} <b>${L}</b></span>`;
        const rs = this.sp && this.sp.per[i];
        if (rs) h += `<span class="sk-spirit${this.sp.off.has(i) ? ' bad' : ''}" style="${this.at(580, 0, 'height:calc(var(--u)*79);width:calc(var(--u)*240)')}">${this.sp.off.has(i) ? 'Disabled' : `Spirit <b>${rs}</b>`}</span>`;
      }
      const geo = shut ? COL : EXP;
      // active socket: the gem's own art in the white ring, or the ascendancy badge for a granted skill
      const ad = shut ? 70 : 97;
      if (asc) h += `<button class="sk-act" data-gem="${i}" style="${this.mid(geo.act[0], geo.act[1], shut ? 60 : 77, shut ? 60 : 77, this.spr('panel', s.item ? 'SkillPanelItemIcon' : 'SkillPanelAscendancyIcon', shut ? 60 : 77, shut ? 60 : 77))}"></button>`;
      else {
        h += `<i style="${this.mid(geo.act[0], geo.act[1], ad, ad, this.spr('panel', shut ? 'SkillPanelSocketActiveCollapseWhite' : 'SkillPanelSocketActiveExpandWhite', ad, ad))}"></i>`;
        h += `<button class="sk-act" data-gem="${i}" style="${this.mid(geo.act[0], geo.act[1], ad * 0.7, ad * 0.7, g.it ? this.spr('items', g.it, ad * 0.7, ad * 0.7) : '')}"></button>`;
      }
      const sd = shut ? 55 : 71;
      for (let k = 0; k < 5; k++) {
        const cx = geo.sup[k], cy = geo.y;
        if (k >= n) continue; // past the skill's socket count: the art's dark circle
        const r = s.sup[k], p = r != null ? gm.gem(r) : null;
        if (shut) {
          if (p) h += `<button class="sk-sup" data-sup="${i}:${k}" style="${this.mid(cx, cy, 49, 49, this.spr('panel', 'SkillPanelGemSupportCollapse' + (COLOUR[p.c] || 'White'), 49, 49))}"></button>`;
          continue;
        }
        h += `<i style="${this.mid(cx, cy, sd, sd, this.spr('panel', 'SkillPanelSocketSupport' + (p ? COLOUR[p.c] || 'White' : 'White'), sd, sd))}"></i>`;
        const bad = p && gm.unmet(r, 1, lvl, attrs).length > 0;
        h += `<button class="sk-sup${p ? ' full' : ''}${bad ? ' bad' : ''}" data-sup="${i}:${k}" aria-label="${p ? esc(p.n) : 'Socket a support'}"
          style="${this.mid(cx, cy, 52, 52, p ? this.icon(p, 52) : '')}"></button>`;
      }
      return h + '</div>';
    }
    // ---- gem tooltip (GEM-6): the game's item tooltip layout at one gem level
    async tipHTML(row, lvl, opts = {}) {
      await this.load();
      const gm = this.gm, g = gm.gem(row);
      const v = document.documentElement.dataset.v || '';
      const cache = this.tipCache || (this.tipCache = {});
      const t = await (cache[row] || (cache[row] = fetch(`data/gem/${row}.json${v}`).then(r => r.json())));
      const L = Math.max(gm.l0(g), Math.min(gm.maxLevel(g), lvl || gm.l0(g)));
      const d = t.lv[L] || t.lv[Object.keys(t.lv)[0]];
      const level = this.level(), attrs = this.attrs();
      const link = s => KW.rich(s, x => this.linkify(x, row));
      let h = `<div class="hdr hdr-Gem"><i class="hL"></i><b class="hM">${esc(g.n)}</b><i class="hR"></i></div><div class="tb gem">`;
      if (g.t) h += `<p class="tags">${esc(g.t.join(', '))}</p>`;
      if (g.k !== 's' || gm.maxLevel(g) > 1) h += `<p>${esc(this.txt.level)} <b>${L}</b>${opts.granted ? ' <span class="dim">(granted)</span>' : ''}</p>`;
      for (const [k, val] of d.h) h += `<p>${esc(k)}: <b>${esc(val)}</b></p>`;
      const req = [];
      const cl = gm.charLevel(g, L);
      if (cl > 1) req.push([`Level ${cl}`, cl > level]);
      gm.req(g, L).forEach((x, j) => { if (x) req.push([`${x} ${['Str', 'Dex', 'Int'][j]}`, g.k !== 's' && x > attrs[j]]); });
      if (req.length) h += `<p class="req">${esc(this.txt.req)} ${req.map(([s, bad]) => `<span class="${bad ? 'bad' : ''}">${esc(s)}</span>`).join(', ')}</p>`;
      if (t.d) h += `<p class="desc">${link(t.d)}</p>`;
      for (const [lab, lines, desc] of d.b) { // desc: a skill shown inside this one (its own command, a triggered skill)
        if (lab) h += `<p class="blk">${esc(lab)}</p>`;
        if (desc) h += `<p class="desc">${link(desc)}</p>`;
        h += lines.map(l => `<p class="mod">${link(l)}</p>`).join('');
      }
      return h + '</div>';
    }
    // GEM-7: confident skill names in rendered text become links (never the gem's own name)
    linkify(html, self) {
      const refs = this.gm.data.refs;
      if (!this.refRe) {
        const names = Object.keys(refs).sort((a, b) => b.length - a.length).map(n => esc(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        this.refRe = names.length ? new RegExp(`\\b(${names.join('|')})\\b`, 'g') : null;
      }
      if (!this.refRe) return html;
      return html.replace(this.refRe, (m, _g, at, all) => {
        // part of a longer capitalised name ("Cold Infusion" is a mechanic, not the Infusion gem): leave plain
        if (/[A-Z][\w']* $/.test(all.slice(Math.max(0, at - 20), at)) || /^ [A-Z]/.test(all.slice(at + m.length, at + m.length + 2))) return m;
        const r = refs[m.replace(/&#39;|&amp;/g, x => ({ '&#39;': "'", '&amp;': '&' }[x]))];
        return r == null || r === self ? m : `<a class="sk-link" data-g="${r}">${m}</a>`;
      });
    }
  }

  // ---- interaction: taps on the screen, the gem sheet (tooltip + actions) and the pickers
  Object.assign(SkillsUI.prototype, {
    bind(el, sheet, picker) {
      this.sheetEl = sheet; this.pickEl = picker;
      el.addEventListener('click', e => {
        const b = e.target.closest('button,[data-g]');
        if (!b) return;
        const d = b.dataset;
        if (d.add) this.pickSkill();
        else if (d.browse) this.browse();
        else if (d.fold) { const s = this.gm.skills[+d.fold]; s.shut = !s.shut; this.changed(); }
        else if (d.gem) this.openSkill(+d.gem);
        else if (d.sup) { const [i, k] = d.sup.split(':').map(Number); this.openSocket(i, k); }
        else if (d.tip) this.openGem(+d.tip);
        else if (d.g) this.openGem(+d.g);
      });
      sheet.addEventListener('click', e => {
        const b = e.target.closest('button,[data-g]');
        if (!b) return;
        const d = b.dataset;
        if (d.g) return this.openGem(+d.g);
        if (d.x) return this.closeSheet();
        const act = this.sheetAct && this.sheetAct[d.act];
        if (act) act();
      });
      sheet.addEventListener('change', e => { const f = this.sheetChange && this.sheetChange[e.target.dataset.ch]; if (f) f(+e.target.value); });
      picker.addEventListener('input', () => this.filterPicker());
      picker.addEventListener('change', () => this.filterPicker());
      picker.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.x) return this.closePicker();
        if (b.dataset.clear) return this.clearPicker();
        if (b.classList.contains('ptog')) { b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); return this.filterPicker(); }
        if (b.dataset.pick && this.onPick && !b.disabled) this.onPick(isNaN(+b.dataset.pick) ? b.dataset.pick : +b.dataset.pick);
      });
    },
    changed() { this.ctx.save(); this.render(); },

    sheet(html, acts, changes) {
      this.sheetAct = acts || {}; this.sheetChange = changes || {};
      this.sheetEl.querySelector('.body').innerHTML = html;
      this.sheetEl.hidden = false;
      document.body.classList.add('sheet-open');
    },
    closeSheet() { KW.hide(); this.sheetEl.hidden = true; document.body.classList.remove('sheet-open'); },

    // a skill card's gem: tooltip + level / sockets / order / remove
    async openSkill(i) {
      const gm = this.gm, s = gm.skills[i], g = gm.gem(s.g), lvl = this.level();
      const L = gm.level(s, lvl), isGem = s.src === 'gem';
      let h = await this.tipHTML(s.g, L, { granted: !isGem });
      const sp = this.sp || gm.spirit(lvl, this.spiritS());
      if (sp.per[i]) h += `<p class="sk-sp${sp.off.has(i) ? ' bad' : ''}">${sp.off.has(i) ? `Disabled: not enough Spirit (reserves ${sp.per[i]}, ${Math.max(0, sp.total - sp.used)} free)` : `Reserves ${sp.per[i]} Spirit`}</p>`;
      h += `<div class="sk-ctl">`;
      if (isGem) {
        const opts = [];
        for (let x = gm.l0(g); x <= gm.maxLevel(g); x++) opts.push(`<option${x === L ? ' selected' : ''}>${x}</option>`);
        h += `<label>Gem level <select data-ch="lvl">${opts.join('')}</select></label>`;
        h += `<label>Support sockets <select data-ch="so">${[2, 3, 4, 5].map(x => `<option${x === s.so ? ' selected' : ''}>${x}</option>`).join('')}</select></label>`;
      } else if (s.item) h += `<p class="dim">Granted by ${esc(this.ctx.itemName ? this.ctx.itemName(s.src) : 'an item')}: level follows the item level</p>`;
      else h += `<p class="dim">Granted by ${esc(this.ctx.tree().nodes.get(s.src).n)}: level and sockets follow the character level</p>`;
      h += `</div><div class="sk-btns"><button class="btn" data-act="up">Move up</button><button class="btn" data-act="down">Move down</button>`;
      if (isGem) h += `<button class="btn danger" data-act="rm">Remove skill</button>`;
      h += `</div>`;
      this.sheet(h, {
        up: () => { gm.move(i, -1); this.changed(); this.closeSheet(); },
        down: () => { gm.move(i, 1); this.changed(); this.closeSheet(); },
        rm: () => { gm.removeSkill(i); this.changed(); this.closeSheet(); },
      }, {
        lvl: v => { gm.setLevel(i, v); this.changed(); this.openSkill(i); },
        so: v => { gm.setSockets(i, v); this.changed(); this.openSkill(i); },
      });
    },
    // any gem's tooltip (links, support list)
    async openGem(row) {
      const g = this.gm.gem(row);
      if (!g) return;
      const lvl = g.k === 's' ? 1 : this.gm.bestLevel(g, this.level(), this.attrs());
      const X = await this.index(), rel = this.gemWeapons(X, g), wn = s => [...s].map(c => (X.wpn.find(x => x[0] === c) || [c, c])[1]).join(', ');
      const src = this.gemSources(X, row).map(e => e[0] === 'wpn' || e[0] === 'base' ? `${e[1]} (base)` : e[1]);
      const t = X.tab[row], lines = [['Source', src.join(' · ')]];
      if (t) lines.push(['Gem cutting', `${t.slice(1).map(i => X.tabs[i]).join(', ')} tab · uncut level ${t[0]}`]);
      if (X.need[row] != null) lines.push(['Requires equipped', KW.plain(X.reqs[X.need[row]])]);
      if (rel.base.size) lines.push([rel.only ? 'Only from a base' : 'Granted by a base', wn(rel.base)]);
      if (rel.sup.size) lines.push(['Support limited to', wn(rel.sup)]);
      this.sheet(await this.tipHTML(row, lvl) + `<div class="sk-src">${lines.map(([k, v]) => `<p><b>${esc(k)}:</b> ${esc(v)}</p>`).join('')}</div>`);
    },
    async openSocket(i, k) {
      const gm = this.gm, s = gm.skills[i], r = s.sup[k];
      if (r == null) return this.pickSupport(i, k);
      const h = await this.tipHTML(r, 1) + `<div class="sk-btns"><button class="btn" data-act="swap">Replace support</button><button class="btn danger" data-act="rm">Remove support</button></div>`;
      this.sheet(h, {
        swap: () => { this.closeSheet(); this.pickSupport(i, k); },
        rm: () => { gm.socket(i, k, null); this.changed(); this.closeSheet(); },
      });
    },

    // ---- pickers (house style: overlay list, search + drop-down filters)
    // shared by the Skills and Equipment screens: rows {row, g | (n, c, ico html), sub, why, warn}. filters:
    //   [[value, label]]   one drop-down on row.c (Equipment pickers)
    //   [spec]             {opts: [[value, label]], test(row, value)} drop-downs, {ph, test(row, text)} text boxes or
    //                      {tog: label, test(row)} on / off toggles
    //   undefined          gem colours
    // a spec's def presets it; the filters a list was left with come back the next time it opens (key, default the title)
    picker(title, rows, onPick, filters, key) {
      this.onPick = onPick;
      const p = this.pickEl;
      if (!filters) filters = [['', 'All colours'], ['1', 'Red (Strength)'], ['2', 'Green (Dexterity)'], ['3', 'Blue (Intelligence)'], ['4', 'White']];
      if (Array.isArray(filters[0])) filters = filters.length < 3 ? [] : [{ opts: filters, test: (r, v) => String(r.g ? r.g.c : r.c).toLowerCase() === v }];
      this.pickRows = rows; this.pickSpecs = filters; this.pickKey = key || title.replace(/\d+/g, '#');
      p.querySelector('.ptitle').textContent = title;
      const lab = f => f.opts ? f.opts[0][1] : f.ph || f.tog;
      p.querySelector('.pfilter').innerHTML = `<input type="search" placeholder="Find by name" aria-label="Find by name">` +
        filters.map((f, j) => f.tog ? `<button type="button" class="btn ptog" data-f="${j}" aria-pressed="false">${esc(f.tog)}</button>` : f.opts
          ? `<select data-f="${j}" aria-label="${esc(lab(f))}">${f.opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select>`
          : `<input type="search" data-f="${j}" placeholder="${esc(f.ph)}" aria-label="${esc(f.ph)}">`).join('') +
        `<button type="button" class="btn pclear" data-clear="1">Clear filters</button>`;
      p.querySelector('.plist').innerHTML = rows.map((r, i) => {
        const n = r.g ? r.g.n : r.n;
        const ico = r.ico != null ? r.ico : `<i style="--u:0.6px;${this.icon(r.g, 52)}"></i>`;
        return `<button class="prow${r.why ? ' off' : ''}" data-pick="${r.row}" data-i="${i}"${r.why ? ' disabled' : ''}>
        ${ico}<span><b${r.cls ? ` class="${r.cls}"` : ''}>${esc(n)}</b><em>${esc(r.sub)}</em>${r.why ? `<em class="bad">${esc(r.why)}</em>` : r.warn ? `<em class="bad">${esc(r.warn)}</em>` : ''}</span></button>`;
      }).join('');
      const mem = (this.pickMem || {})[this.pickKey];
      p.querySelector('.pfilter > input:not([data-f])').value = mem ? mem.q : '';
      for (const el of p.querySelectorAll('[data-f]')) {
        const f = filters[+el.dataset.f], v = mem ? mem.f[lab(f)] || '' : f.def || '';
        if (el.tagName === 'BUTTON') el.setAttribute('aria-pressed', String(v === '1'));
        else if (el.tagName !== 'SELECT' || [...el.options].some(o => o.value === v)) el.value = v;
      }
      this.filterPicker();
      p.hidden = false;
      document.body.classList.add('pick-open');
    },
    clearPicker() {
      const p = this.pickEl;
      p.querySelector('.pfilter > input:not([data-f])').value = '';
      for (const el of p.querySelectorAll('[data-f]')) el.tagName === 'BUTTON' ? el.setAttribute('aria-pressed', 'false') : (el.value = '');
      this.filterPicker();
    },
    filterPicker() {
      const p = this.pickEl, q = p.querySelector('.pfilter > input:not([data-f])').value.trim().toLowerCase();
      const val = el => el.tagName === 'BUTTON' ? (el.getAttribute('aria-pressed') === 'true' ? '1' : '') : el.value.trim().toLowerCase();
      const els = [...p.querySelectorAll('[data-f]')], lab = f => f.opts ? f.opts[0][1] : f.ph || f.tog;
      els.forEach(el => { this.pickSpecs[+el.dataset.f].cur = val(el); }); // specs that read another's value (weapon + relation)
      const on = els.map(el => [this.pickSpecs[+el.dataset.f], val(el)]).filter(([, v]) => v), ord = on.find(([f]) => f.order);
      (this.pickMem = this.pickMem || {})[this.pickKey] = { q, f: Object.fromEntries(on.map(([f, v]) => [lab(f), v])) };
      p.querySelector('.pclear').disabled = !q && !on.length;
      for (const b of p.querySelectorAll('.prow')) {
        const r = this.pickRows[+b.dataset.i], n = (r.g ? r.g.n : r.n).toLowerCase();
        b.hidden = !!(q && !n.includes(q)) || on.some(([f, v]) => !f.test(r, v));
        b.style.order = ord ? ord[0].order(r, ord[1]) : '';
      }
    },
    closePicker() { this.pickEl.hidden = true; document.body.classList.remove('pick-open'); },
    // pick preview (PRV-1, shared with the Equipment screen): a tapped row opens its tooltip over the list with what it
    // would change (ctx.trial); only the button commits it. fx = ctx.trial(...) result, html = tooltip when not in fx
    preview(fx, html, label, commit) {
      if (fx.why) return this.ctx.toast(fx.why);
      const cls = (x, y, sg) => { const d = parseFloat(y) - parseFloat(x); return !sg || !d ? '' : d * sg > 0 ? ' class="up"' : ' class="bad"'; };
      const delta = (x, y) => { const d = parseFloat(y) - parseFloat(x); return typeof x === 'number' || /%$/.test(x) ? ` (${d > 0 ? '+' : ''}${d}${/%$/.test(x) ? '%' : ''})` : ''; };
      const rows = fx.lines.map(([t, x, y, sg]) => `<p><span>${esc(t)}</span><b${cls(x, y, sg)}>${esc(String(x))} → ${esc(String(y))}${delta(x, y)}</b></p>`)
        .concat(fx.notes.map(n => `<p><span>${esc(n)}</span></p>`));
      this.sheet((fx.html || html) + `<div class="sk-fx"><p class="sk-fxh">${rows.length ? 'Changes' : 'No change to attributes, defences or Spirit'}</p>${rows.join('')}</div>` +
        `<div class="sk-btns"><button class="btn go" data-act="ok">${esc(label)}</button></div>`, { ok: () => { this.closeSheet(); commit(); } });
    },
    // attribute requirement filter, shared by gem and item pickers: attrs(row) -> [str, dex, int] (only > 0 counts)
    attrSpec(rows, attrs) {
      const key = a => ['', 'str', 'dex', 'strdex', 'int', 'intstr', 'dexint', 'strdexint'][(a[0] > 0) | ((a[1] > 0) << 1) | ((a[2] > 0) << 2)] || 'na';
      const ALL = [['dex', 'DEX'], ['int', 'INT'], ['str', 'STR'], ['dexint', 'DEX/INT'], ['intstr', 'INT/STR'], ['strdex', 'STR/DEX'],
        ['strdexint', 'STR/DEX/INT'], ['na', 'N/A (no requirement)']];
      const has = new Set(rows.map(r => key(attrs(r))));
      return { opts: [['', 'All attributes'], ...ALL.filter(([k]) => has.has(k))], test: (r, v) => key(attrs(r)) === v };
    },

    // ---- gem list filters (GEM-11): kind, colour, tag, source, weapon, stat text; data/gem_index.json on first use
    index() {
      const v = document.documentElement.dataset.v || '';
      return this.idx || (this.idx = fetch(`data/gem_index.json${v}`).then(r => r.json()).then(x => {
        x.low = x.st.map(t => t.toLowerCase());
        return x;
      }));
    },
    gemSources(X, row) {
      const es = X.src[row] || [];
      return es.length ? es : [['none', 'No source found']];
    },
    // weapon classes a gem goes with, by relation: need = a skill needs one equipped (ActiveSkillWeaponRequirement; one of
    // the classes), sup = a support limited to them (SupportWeaponRestrictions), base = a weapon base of that class grants
    // it (only = no other source)
    gemWeapons(X, g) {
      const cls = ws => new Set((ws || []).map(w => X.wield[w]).filter(Boolean));
      const es = X.src[g.row] || [], base = new Set(es.filter(e => e[0] === 'wpn').map(e => e[2]));
      return { need: cls(g.wq), sup: cls(g.wr), base, only: base.size > 0 && es.every(e => e[0] === 'wpn' || e[0] === 'base') };
    },
    kindOf(g) { return g.k === 's' ? 'support' : g.b ? 'buff' : 'skill'; },
    gemFilters(X, rows, kind) {
      const SRC = [['cut', 'Uncut gem'], ['lin', 'Lineage support'], ['wpn', 'Weapon base'], ['base', 'Other item base'],
        ['uniq', 'Unique item'], ['affix', 'Item affix'], ['asc', 'Ascendancy'], ['tree', 'Passive tree'], ['none', 'No source found']];
      const has = new Set(), tags = new Set(), wpn = new Set(), kinds = new Set();
      for (const r of rows) {
        for (const e of this.gemSources(X, r.g.row)) has.add(e[0]);
        (r.g.t || []).forEach(t => tags.add(t));
        const rel = this.gemWeapons(X, r.g);
        for (const k of ['need', 'sup', 'base']) rel[k].forEach(w => wpn.add(w));
        kinds.add(this.kindOf(r.g));
      }
      const specs = [];
      const KINDS = [['skill', 'Skill gems'], ['buff', 'Buff gems'], ['support', 'Support gems']];
      if (kinds.size > 1) specs.push({ opts: [['', 'All gems'], ...KINDS.filter(([k]) => kinds.has(k))], test: (r, v) => this.kindOf(r.g) === v, def: kind });
      specs.push(this.attrSpec(rows, r => r.g.p || [0, 0, 0]));
      specs.push({ opts: [['', 'All tags'], ...[...tags].sort().map(t => [t, t])], test: (r, v) => (r.g.t || []).some(t => t.toLowerCase() === v) });
      specs.push({ opts: [['', 'All sources'], ...SRC.filter(([k]) => has.has(k))], test: (r, v) => this.gemSources(X, r.g.row).some(e => e[0] === v) });
      // weapon + how the gem relates to it; each drop-down narrows the other (a weapon alone: any relation)
      const RELS = [['need', 'Requires it equipped'], ['base', 'Only from its base'], ['sup', 'Support limited to it']];
      const relOf = (r, rv) => { const w = this.gemWeapons(X, r.g); return rv === 'base' ? (w.only ? w.base : new Set()) : rv ? w[rv] : new Set([...w.need, ...w.sup, ...w.base]); };
      const wSpec = { opts: [['', 'Any weapon or none'], ...X.wpn.filter(([c]) => wpn.has(c))],
        test: (r, v) => [...relOf(r, rSpec.cur)].some(c => c.toLowerCase() === v) };
      const rSpec = { opts: [['', 'Any weapon relation'], ...RELS],
        test: (r, v) => { const s = relOf(r, v); return wSpec.cur ? [...s].some(c => c.toLowerCase() === wSpec.cur) : s.size > 0; } };
      specs.push(wSpec, rSpec);
      // the gem-cutting window's weapon tabs, listed in uncut level order (DQ-22)
      if (rows.some(r => X.tab[r.g.row]))
        specs.push({ opts: [['', 'All gem cutting tabs'], ...X.tabs.map((t, i) => [String(i), `Cutting tab: ${t}`])],
          test: (r, v) => (X.tab[r.g.row] || []).slice(1).includes(+v), order: r => (X.tab[r.g.row] || [0])[0] });
      specs.push({ ph: 'Find in gem text', test: (r, v) => (X.gs[r.g.row] || []).some(k => X.low[k].includes(v)) });
      return specs;
    },
    srcText(X, row) {
      const out = this.gemSources(X, row).filter(e => e[0] !== 'none' && e[0] !== 'cut').map(e => e[0] === 'wpn' || e[0] === 'base' ? `${e[1]} (base)` : e[1]);
      if (X.tab[row]) out.push(`uncut level ${X.tab[row][0]}`);
      if (X.need[row] != null) out.push(`requires ${KW.plain(X.reqs[X.need[row]])}`);
      return out.join(' · ');
    },
    // a gem picker with the gem filters; kind presets the kind drop-down
    async gemPicker(title, rows, onPick, kind, key) {
      const X = await this.index();
      for (const r of rows) { const s = this.srcText(X, r.g.row); if (s) r.sub = r.sub ? `${r.sub} · ${s}` : s; }
      const specs = this.gemFilters(X, rows, kind);
      this.picker(title, rows, onPick, specs, key);
    },
    // browse every live gem; a tap opens its tooltip over the list
    browse() {
      const rows = [...this.gm.gems.values()].filter(g => g.it || g.i).sort((a, b) => a.n.localeCompare(b.n))
        .map(g => ({ row: g.row, g, sub: (g.t || []).filter(t => t !== 'Support').join(', ') }));
      this.gemPicker('Browse gems', rows, row => this.openGem(row), undefined, 'browse');
    },
    pickSkill() {
      const gm = this.gm, lvl = this.level(), attrs = this.attrs(), S = this.spiritS();
      const rows = [...gm.gems.values()].filter(g => g.k !== 's' && (g.it || g.i))
        .sort((a, b) => a.n.localeCompare(b.n))
        .map(g => {
          const L = gm.bestLevel(g, lvl, attrs), un = gm.unmet(g.row, L, lvl, attrs);
          const rs = g.rs ? gm.reserve({ g: g.row, lvl: L, so: 5, sup: [], src: 'gem' }, lvl, S) : 0;
          return { row: g.row, g, sub: `${(g.t || []).join(', ')} · level ${L}${rs ? ` · ${rs} Spirit` : ''}`, why: rs ? gm.spiritRefuse(lvl, S, 0, rs) : null,
            warn: un.length ? 'Requires ' + un.join(', ') : '' };
        });
      this.gemPicker('Add skill gem', rows, async row => {
        const g = gm.gem(row), html = await this.tipHTML(row, gm.bestLevel(g, this.level(), this.attrs()));
        this.preview(this.ctx.trial(() => { gm.add(row, this.level(), this.attrs()); }), html, 'Add skill', () => {
          gm.add(row, this.level(), this.attrs()); this.closePicker(); this.changed();
        });
      }, undefined, 'skill');
    },
    pickSupport(i, k) {
      const gm = this.gm, s = gm.skills[i], lvl = this.level(), attrs = this.attrs(), S = this.spiritS();
      const others = s.sup.filter((r, j) => r != null && j !== k), before = gm.reserve(s, lvl, S);
      const rows = [...gm.gems.values()].filter(p => p.k === 's' && gm.fits(s.g, p.row, others))
        .sort((a, b) => a.n.localeCompare(b.n))
        .map(p => {
          const un = gm.unmet(p.row, 1, lvl, attrs);
          const why = gm.refuse(i, k, p.row) || (before || p.rs ? gm.spiritRefuse(lvl, S, before, gm.reserve(s, lvl, S, [...others, p.row])) : null);
          return { row: p.row, g: p, sub: (p.t || []).filter(t => t !== 'Support').join(', '), why, warn: un.length ? 'Requires ' + un.join(', ') : '' };
        });
      this.gemPicker(`Socket a support in ${gm.gem(s.g).n}`, rows, async row => {
        const html = await this.tipHTML(row, 1);
        this.preview(this.ctx.trial(() => gm.socket(i, k, row)), html, 'Socket support', () => {
          const why = gm.socket(i, k, row);
          if (why) return this.ctx.toast(why);
          this.closePicker(); this.changed();
        });
      }, undefined, 'support');
    },
  });

  root.SkillsUI = SkillsUI;
})(window);
