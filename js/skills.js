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
      this.tab = 1;
      this.sheets = null;
    }
    get gm() { return this.ctx.gems; }
    get txt() { return this.gm.data.txt; }
    level() { return this.ctx.tree().level; }
    attrs() { return this.ctx.tree().attributes(this.gm.data.attrOpt, this.ctx.itemAttrs && this.ctx.itemAttrs()); }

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
      const st = gm.status(lvl, attrs);
      const W = Math.min(this.el.clientWidth - 16, 620), u = W / 839;
      const tabs = this.txt.tabs.map((t, i) => `<button class="sk-tab${this.tab === i ? ' on' : ''}" data-tab="${i}"
        style="${this.spr('panel', this.tab === i ? 'TabInventoryActive' : 'TabInventoryInactive', 279, 54)}">${esc(t)}</button>`).join('');
      const capTxt = ['Str', 'Dex', 'Int'].map((a, j) => `<b class="${st.over[j] ? 'bad' : ''}">${a}</b> (${st.used[j]}/${st.cap[j]})`).join(', ');
      const kal = st.kal ? ` · <span class="${st.kal > st.kalMax ? 'bad' : ''}">Kalguuran (${st.kal}/${st.kalMax})</span>` : '';
      const un = this.ctx.tree().unpicked();
      let h = `<div class="sk-col" style="--u:${u}px;width:${W}px">
        <div class="sk-tabs">${tabs}</div>
        <div class="sk-head"><div>${esc(this.txt.cap)}</div><div>${capTxt}${kal}</div>
          <div class="sk-attr">Level ${lvl} · Str ${attrs[0]} · Dex ${attrs[1]} · Int ${attrs[2]}${un ? ` · <span class="bad">${un} attribute node${un > 1 ? 's' : ''} unassigned</span>` : ''}</div></div>`;
      if (this.tab === 2) h += this.supportList();
      else {
        const list = gm.skills.map((s, i) => [s, i]).filter(([s]) => !!gm.gem(s.g).b === (this.tab === 0));
        h += list.map(([s, i]) => this.card(s, i, lvl, attrs)).join('');
        h += `<button class="btn wide sk-add" data-add="1">${this.tab === 0 ? 'Add buff gem' : 'Add skill gem'}</button>`;
      }
      this.el.innerHTML = h + '</div>';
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
    supportList() {
      const gm = this.gm, used = new Map();
      for (const s of gm.skills) for (const r of s.sup) if (r != null) { if (!used.has(r)) used.set(r, []); used.get(r).push(gm.gem(s.g).n); }
      if (!used.size) return `<p class="sk-empty">No support gems socketed yet. Tap an empty support socket on a skill.</p>`;
      return `<div class="sk-slist">${[...used].sort((a, b) => gm.gem(a[0]).n.localeCompare(gm.gem(b[0]).n)).map(([r, on]) => {
        const p = gm.gem(r);
        return `<button class="sk-srow" data-tip="${r}"><i style="--u:0.62px;${this.icon(p, 52)}"></i><span><b>${esc(p.n)}</b><em>${esc(on.join(', '))}</em></span></button>`;
      }).join('')}</div>`;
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
      const link = s => this.linkify(esc(s), row);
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
      for (const [lab, lines] of d.b) {
        if (lab) h += `<p class="blk">${esc(lab)}</p>`;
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
        if (d.tab) { this.tab = +d.tab; this.render(); }
        else if (d.add) this.pickSkill();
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
    closeSheet() { this.sheetEl.hidden = true; document.body.classList.remove('sheet-open'); },

    // a skill card's gem: tooltip + level / sockets / order / remove
    async openSkill(i) {
      const gm = this.gm, s = gm.skills[i], g = gm.gem(s.g), lvl = this.level();
      const L = gm.level(s, lvl), isGem = s.src === 'gem';
      let h = await this.tipHTML(s.g, L, { granted: !isGem });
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
      this.sheet(await this.tipHTML(row, lvl));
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

    // ---- pickers (house style: overlay list, search + one drop-down filter)
    // shared by the Skills and Equipment screens: rows {row, g | (n, c, ico html), sub, why, warn}; filters = [[value, label]]
    // for the drop-down (default: gem colours)
    picker(title, rows, onPick, filters) {
      this.onPick = onPick;
      const p = this.pickEl, sel = p.querySelector('select');
      if (this.colourOpts == null) this.colourOpts = sel.innerHTML;
      sel.innerHTML = filters ? filters.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('') : this.colourOpts;
      sel.hidden = !!filters && filters.length < 3;
      p.querySelector('.ptitle').textContent = title;
      p.querySelector('input').value = '';
      sel.value = '';
      p.querySelector('.plist').innerHTML = rows.map(r => {
        const n = r.g ? r.g.n : r.n, c = r.g ? r.g.c : r.c;
        const ico = r.ico != null ? r.ico : `<i style="--u:0.6px;${this.icon(r.g, 52)}"></i>`;
        return `<button class="prow${r.why ? ' off' : ''}" data-pick="${r.row}" data-n="${esc(n.toLowerCase())}" data-c="${esc(c)}"${r.why ? ' disabled' : ''}>
        ${ico}<span><b${r.cls ? ` class="${r.cls}"` : ''}>${esc(n)}</b><em>${esc(r.sub)}</em>${r.why ? `<em class="bad">${esc(r.why)}</em>` : r.warn ? `<em class="bad">${esc(r.warn)}</em>` : ''}</span></button>`;
      }).join('');
      p.hidden = false;
      document.body.classList.add('pick-open');
    },
    filterPicker() {
      const p = this.pickEl, q = p.querySelector('input').value.trim().toLowerCase(), c = p.querySelector('select').value;
      for (const b of p.querySelectorAll('.prow')) b.hidden = !!((q && !b.dataset.n.includes(q)) || (c && b.dataset.c !== c));
    },
    closePicker() { this.pickEl.hidden = true; document.body.classList.remove('pick-open'); },
    pickSkill() {
      const gm = this.gm, lvl = this.level(), attrs = this.attrs(), buff = this.tab === 0;
      const rows = [...gm.gems.values()].filter(g => g.k !== 's' && !!g.b === buff && (g.it || g.i))
        .sort((a, b) => a.n.localeCompare(b.n))
        .map(g => {
          const L = gm.bestLevel(g, lvl, attrs), un = gm.unmet(g.row, L, lvl, attrs);
          return { row: g.row, g, sub: `${(g.t || []).join(', ')} · level ${L}`, warn: un.length ? 'Requires ' + un.join(', ') : '' };
        });
      this.picker(buff ? 'Add buff gem' : 'Add skill gem', rows, row => {
        gm.add(row, this.level(), this.attrs()); this.closePicker(); this.changed();
      });
    },
    pickSupport(i, k) {
      const gm = this.gm, s = gm.skills[i], lvl = this.level(), attrs = this.attrs();
      const others = s.sup.filter((r, j) => r != null && j !== k);
      const rows = [...gm.gems.values()].filter(p => p.k === 's' && gm.fits(s.g, p.row, others))
        .sort((a, b) => a.n.localeCompare(b.n))
        .map(p => {
          const un = gm.unmet(p.row, 1, lvl, attrs);
          return { row: p.row, g: p, sub: (p.t || []).filter(t => t !== 'Support').join(', '), why: gm.refuse(i, k, p.row), warn: un.length ? 'Requires ' + un.join(', ') : '' };
        });
      this.picker(`Socket a support in ${gm.gem(s.g).n}`, rows, row => {
        const why = gm.socket(i, k, row);
        if (why) return this.ctx.toast(why);
        this.closePicker(); this.changed();
      });
    },
  });

  root.SkillsUI = SkillsUI;
})(window);
