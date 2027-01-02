/* App shell: tree switch, build panel, node card / tooltip, points, saved state. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const KEY = 'poe2bc.v1';
  const POOL_LABEL = { main: 'Passive', w1: 'Weapon set I', w2: 'Weapon set II', asc: 'Ascendancy', atlas: 'Atlas' };
  const POOL_SHORT = { main: 'Pts', w1: 'Set I', w2: 'Set II', asc: 'Asc' };
  const SET_POOL = ['main', 'w1', 'w2'];
  const SCREENS = ['skills', 'equip']; // non-tree screens (the passive tree stays the model behind them)
  const st = { tree: 'passive', set: 0, models: {}, view: null, art: null, sel: null };

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const poolLabel = p => POOL_LABEL[p] || (st.models.atlas && (st.models.atlas.data.subtrees.find(s => 'st' + s.idx === p) || {}).id) || p;

  async function boot() {
    const v = document.documentElement.dataset.v || '';
    const [passive, atlas, art, gems] = await Promise.all(['passive', 'atlas', 'art', 'gems'].map(k => fetch(`data/${k}.json${v}`).then(r => r.json())));
    st.art = art;
    st.models.passive = new TreeModel(passive, 'passive');
    st.models.atlas = new TreeModel(atlas, 'atlas');
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { saved = {}; }
    st.models.passive.load(saved.passive);
    st.models.atlas.load(saved.atlas);
    if (!st.models.passive.cls) st.models.passive.setClass(passive.classes[0].name);
    st.gems = new GemModel(gems);
    st.savedEquip = saved.equip || null;
    if (st.savedEquip && Object.keys(st.savedEquip.items || {}).length) await ensureItems(); // totals + item skills need them
    st.gems.load(saved.skills, st.models.passive, st.items ? st.items.granted() : []);
    st.skills = new SkillsUI({ gems: st.gems, tree: () => st.models.passive, save, toast, itemAttrs, itemSpirit: () => (st.items ? st.items.statSums() : null), itemName: src => st.equip ? st.equip.itemName(src) : 'an item', trial });
    st.skills.bind($('#skills'), $('#gemSheet'), $('#picker'));
    st.equip = new EquipUI({ items: () => st.items, gems: st.gems, skills: st.skills, level: () => st.models.passive.level,
      attrs: () => st.models.passive.attributes(st.gems.data.attrOpt, itemAttrs()), toast, sheet, trial,
      changed: () => { st.gems.sync(st.models.passive, st.items.granted()); save(); } });
    st.equip.bind($('#equip'));
    st.tree = saved.tree === 'atlas' ? 'atlas' : 'passive';
    st.screen = SCREENS.includes(saved.screen) ? saved.screen : st.tree;
    // #t=atlas&v=x,y,zoom opens a tree at a camera position (shareable view; screenshot checks)
    const hp = new URLSearchParams(location.hash.slice(1));
    if (hp.get('t')) { st.screen = SCREENS.includes(hp.get('t')) ? hp.get('t') : hp.get('t') === 'atlas' ? 'atlas' : 'passive'; if (!SCREENS.includes(st.screen)) st.tree = st.screen; }
    st.cam = hp.get('v') && hp.get('v').split(',').map(Number);
    st.focus = +hp.get('n') || null;
    st.set = saved.set | 0;
    st.view = new TreeView($('#tree'), art, { tap, hover });
    window.poe2 = st; // test hook (tools/flow.py probes)
    headerArt();
    bindUI();
    switchTree(st.screen);
  }

  function model() { return st.models[st.tree]; }
  function save() {
    localStorage.setItem(KEY, JSON.stringify({ tree: st.tree, screen: st.screen, set: st.set, passive: st.models.passive.toJSON(),
      atlas: st.models.atlas.toJSON(), skills: st.gems ? st.gems.toJSON() : [], equip: st.items ? st.items.toJSON() : st.savedEquip }));
  }
  // equipment data (data/items.json, ~285 KB gzip) loads on the first Equipment visit or when the saved build has items
  function ensureItems() {
    if (!st.itemsP) {
      const v = document.documentElement.dataset.v || '';
      st.itemsP = fetch(`data/items.json${v}`).then(r => r.json()).then(d => {
        st.items = new ItemModel(d);
        st.items.load(st.savedEquip);
      });
    }
    return st.itemsP;
  }
  function itemAttrs() { return st.items ? st.items.attrStats() : null; }
  // character sheet (STA-1): passives + items of the active weapon set, Spirit as the Skills screen counts it
  function sheet() {
    if (!st.items) return null;
    const m = st.models.passive, S = m.statSums(st.items.statSums()), attrs = m.attributes(st.gems.data.attrOpt, itemAttrs());
    return Object.assign(Sheet.compute(m.level, attrs, S, st.items.sheetProps()), { attrs, spirit: st.gems.spiritTotal(S), inc: Sheet.increases(S) });
  }

  // pick preview (PRV-1): apply(), read the build, restore it exactly; view() renders while the pick is applied.
  // -> { why } when the pick is refused, else { html, lines: [[label, before, after, sign]], notes: [text] }
  function summary() {
    const m = st.models.passive, lvl = m.level, S = st.skills.spiritS(), attrs = m.attributes(st.gems.data.attrOpt, itemAttrs());
    const sp = st.gems.spirit(lvl, S), cap = st.gems.status(lvl, attrs), v = [];
    ['Strength', 'Dexterity', 'Intelligence'].forEach((t, j) => v.push([t, attrs[j], 1]));
    const sh = sheet();
    if (sh) {
      v.push(['Life', sh.life, 1], ['Mana', sh.mana, 1], ['Energy Shield', sh.es, 1], ['Armour', sh.armour, 1], ['Evasion', sh.evasion, 1]);
      for (const r of sh.res) v.push([`${r.e[0].toUpperCase()}${r.e.slice(1)} resistance`, `${r.v}%`, 1]);
      v.push(['Block', `${sh.block}%`, 1], ['Movement speed', `${sh.move}%`, 1], ['Accuracy', sh.accuracy, 1]);
    }
    v.push(['Spirit', sp.total, 1], ['Spirit reserved', `${sp.used}/${sp.total}`, 0], ['Skills disabled', sp.off.size, -1]);
    ['Str', 'Dex', 'Int'].forEach((a, j) => v.push([`${a} support capacity`, `${cap.used[j]}/${cap.cap[j]}`, 0]));
    const skills = st.gems.skills.map(s => st.gems.gem(s.g).n);
    const items = {};
    if (st.items) for (const [slot, it] of Object.entries(st.items.items)) items[slot] = [`${it.b}|${it.u || ''}`, st.equip.name(it)];
    return { v, skills, items };
  }
  function trial(apply, view) {
    const gm = st.gems, im = st.items, keep = { sk: structuredClone(gm.skills), lg: gm.lastGranted, it: im && structuredClone(im.items), ws: im && im.ws };
    const a = summary();
    let out;
    try {
      const why = apply();
      if (why) return { why };
      gm.sync(st.models.passive, im ? im.granted() : []);
      const b = summary();
      out = { html: view ? view() : '', lines: [], notes: [] };
      a.v.forEach(([t, x, sgn], k) => { const y = b.v[k][1]; if (x !== y) out.lines.push([t, x, y, sgn]); });
      const left = [...b.skills];
      for (const n of a.skills) { const k = left.indexOf(n); if (k >= 0) left.splice(k, 1); else out.notes.push(`Removes skill: ${n}`); }
      for (const n of left) out.notes.push(`Adds skill: ${n}`);
      for (const [slot, [id, n]] of Object.entries(a.items)) {
        if (!b.items[slot]) out.notes.push(`Unequips ${n}`);
        else if (b.items[slot][0] !== id) out.notes.push(`Replaces ${n}`);
      }
    } finally {
      gm.skills = keep.sk; gm.lastGranted = keep.lg;
      if (im) { im.items = keep.it; im.ws = keep.ws; }
    }
    return out;
  }

  // ---- tooltip header: the game's 3-slice passive headers, cut from the frames sheet once
  function headerArt() {
    const sheet = new Image();
    sheet.onload = () => {
      const css = [];
      for (const h of ['Normal', 'Notable', 'Keystone', 'Ascendancy', 'Jewel']) {
        for (const part of ['Left', 'Middle', 'Right']) {
          const f = st.art.frames.f[`hdr.${h}.${part}`];
          if (!f) continue;
          const cv = document.createElement('canvas'); cv.width = f[2]; cv.height = f[3];
          cv.getContext('2d').drawImage(sheet, f[0], f[1], f[2], f[3], 0, 0, f[2], f[3]);
          css.push(`.hdr-${h} .h${part[0]}{background-image:url(${cv.toDataURL()})}`);
        }
      }
      const s = document.createElement('style'); s.textContent = css.join('\n'); document.head.appendChild(s);
    };
    sheet.src = st.art.frames.src;
  }
  function hdrKind(n) {
    if (n.a) return 'Ascendancy';
    return { keystone: 'Keystone', notable: 'Notable', jewel: 'Jewel' }[n.k] || 'Normal';
  }

  const needs = n => `Requires ${n.uln.join(', ')}${n.hid ? ` (${n.hid})` : ''}`;

  function nodeHTML(n, plan) {
    const name = n.n || (n.k === 'jewel' ? 'Jewel Socket' : 'Passive');
    let h = `<div class="hdr hdr-${hdrKind(n)}"><i class="hL"></i><b class="hM">${esc(name)}</b><i class="hR"></i></div><div class="tb">`;
    const pk = n.attr && model().attrPick[n.id];
    if (n.s) h += n.s.map((l, i) => {
      if (i === 0 && n.gs != null && st.gems && st.gems.gem(n.gs)) { // the game's underlined "Grants Skill: <name>" link
        const g = st.gems.gem(n.gs);
        return `<p class="mod">${esc(KW.plain(l)).replace(esc(g.n), `<a class="sk-link" data-g="${n.gs}">${esc(g.n)}</a>`)}</p>`;
      }
      if (pk) return `<p class="mod">+${st.gems.data.attrOpt[pk]} to ${{ s: 'Strength', d: 'Dexterity', i: 'Intelligence' }[pk]}</p>`;
      return `<p class="mod">${KW.rich(l, x => (st.skills ? st.skills.linkify(x) : x))}</p>`;
    }).join('');
    if (n.k === 'jewel' && !n.s) h += `<p class="mod">Socket a jewel here</p>`;
    if (n.ft) h += `<p class="flav">${esc(n.ft)}</p>`;
    if (n.q) h += n.q.map(l => `<p class="quest">${esc(l)}</p>`).join('');
    if (n.uln) h += `<p class="quest">${esc(needs(n))}</p>`;
    if (n.anoint) h += `<p class="quest">${esc(n.ah || 'Anointment only')}</p>`;
    if (plan) h += `<p class="cost">${esc(plan)}</p>`;
    return h + '</div>';
  }
  // attribute node on the card: the game's Strength / Dexterity / Intelligence choice (TRE-11)
  function pickHTML(n) {
    const m = model();
    if (!(m.kind === 'passive' && n.attr && m.alloc.has(n.id))) return '';
    const pk = m.attrPick[n.id];
    return `<div class="seg attr">${[['s', 'Strength'], ['d', 'Dexterity'], ['i', 'Intelligence']].map(([k, t]) =>
      `<button data-pick="${k}"${pk === k ? ' class="on"' : ''}>${t}</button>`).join('')}</div>`;
  }

  // what a click on node n would do, in words + the preview sets
  function intent(n) {
    const m = model();
    if (!n) return null;
    if (m.alloc.has(n.id)) {
      const gone = m.planRemove(n.id);
      if (!gone) return { text: n.k === 'root' ? 'Class start' : 'Ascendancy start', none: true };
      return { remove: gone, text: gone.length > 1 ? `Remove ${gone.length} passives` : 'Remove passive' };
    }
    const plan = m.planAllocate(n.id, st.set);
    if (!plan.path) {
      const why = { class: 'Choose a class first', asc: 'Belongs to another ascendancy', start: 'Another class start',
        decor: '', unreachable: 'Not connected to your tree', anoint: 'Not on the passive tree',
        locked: n.uln ? needs(n) : '' }[plan.reason];
      return { text: why || 'Cannot allocate', none: true };
    }
    const where = m.kind === 'passive' && plan.pool !== 'main' ? ` (${poolLabel(plan.pool)})` : '';
    if (!plan.ok) return { path: plan.path, text: `Needs ${plan.cost} ${poolLabel(plan.pool)} point${plan.cost === 1 ? '' : 's'}, ${Math.max(0, m.available(plan.pool) - m.spent(plan.pool))} left`, short: true };
    return { path: plan.path, plan, text: plan.cost ? `Allocate ${plan.path.length > 1 ? plan.path.length + ' passives' : 'passive'}: ${plan.cost} point${plan.cost === 1 ? '' : 's'}${where}` : `Allocate${where}` };
  }

  function setPreview(it) {
    const v = st.view;
    v.preview = it && (it.path || it.remove) ? { path: it.path, pathSet: it.path ? new Set(it.path) : null, removeSet: it.remove ? new Set(it.remove) : null } : null;
    v.draw();
  }

  function hover(n, sx, sy) {
    const tip = $('#tip');
    document.body.classList.toggle('tip-open', !!n);
    if (!n) { tip.hidden = true; setPreview(null); return; }
    const it = intent(n);
    tip.innerHTML = nodeHTML(n, it && it.text);
    tip.hidden = false;
    st.hoverId = n.id;
    if (n.gs != null && st.gems.gem(n.gs)) { // the granted skill's tooltip beside the passive one (GEM-7 on desktop)
      const want = n.id;
      st.skills.tipHTML(n.gs, st.gems.grantedLevel(st.gems.gem(n.gs), st.models.passive.level), { granted: true }).then(h => {
        if (st.hoverId === want && !tip.hidden && !tip.querySelector('.sub')) tip.insertAdjacentHTML('beforeend', `<div class="sub">${h}</div>`);
      });
    }
    const r = tip.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    const stage = $('#stage').getBoundingClientRect();
    let x = stage.left + sx + 18, y = stage.top + sy + 18;
    if (x + r.width > W - 8) x = stage.left + sx - r.width - 18;
    if (y + r.height > H - 8) y = Math.max(8, H - r.height - 8);
    tip.style.left = Math.max(8, x) + 'px'; tip.style.top = y + 'px';
    setPreview(it);
  }

  function act(n, how) {
    const m = model();
    const it = intent(n);
    if (!it || it.none) return it;
    if (it.remove) m.remove(n.id);
    else if (it.plan) {
      m.allocate(n.id, st.set);
      // new attribute nodes take the last pick made (or the class's highest base attribute) until changed on the card
      if (m.kind === 'passive') {
        const fresh = it.plan.path.filter(id => m.nodes.get(id).attr && !m.attrPick[id]);
        if (fresh.length > 1 || (fresh.length && how === 'mouse')) askAttrs(fresh);
        else for (const id of fresh) m.attrPick[id] = lastPick();
      }
    } else { toast(it.text); return it; }
    if (m.kind === 'passive') st.gems.sync(m);
    save(); points(); return it;
  }

  // several attribute nodes allocated at once (or one by mouse, no card): the game's Strength / Dexterity /
  // Intelligence choice asked for each, none chosen in advance; a node left unchosen counts as unassigned (D-046)
  const ATTR = [['s', 'Strength'], ['d', 'Dexterity'], ['i', 'Intelligence']];
  function askAttrs(ids) { st.ask = ids; st.sel = null; st.view.selected = null; card(); renderAsk(); }
  function renderAsk() {
    const el = $('#attrSheet'), m = st.models.passive;
    st.ask = (st.ask || []).filter(id => m.alloc.has(id));
    if (!st.ask.length) { closeAsk(); return; }
    const seg = (id, on) => `<div class="seg attr">${ATTR.map(([k, t]) => `<button data-pick="${k}"${id ? ` data-id="${id}"` : ''}${on === k ? ' class="on"' : ''}>${t}</button>`).join('')}</div>`;
    const first = m.attrPick[st.ask[0]], all = st.ask.every(id => m.attrPick[id] === first) ? first : null;
    el.querySelector('.body').innerHTML = (st.ask.length > 1 ? `<div class="row"><span>All ${st.ask.length}</span>${seg(0, all)}</div>` : '') +
      st.ask.map((id, i) => `<div class="row"><span>Attribute ${i + 1}</span>${seg(id, m.attrPick[id])}</div>`).join('');
    const left = st.ask.filter(id => !m.attrPick[id]).length;
    const go = el.querySelector('.go');
    go.textContent = left ? `Choose ${left} more` : 'Done';
    go.disabled = !!left;
    el.hidden = false; document.body.classList.add('ask-open');
  }
  function pickAttr(ids, k) {
    const m = st.models.passive;
    for (const id of ids) m.attrPick[id] = k;
    st.lastPick = k; after(); renderAsk();
  }
  function closeAsk() { st.ask = null; $('#attrSheet').hidden = true; document.body.classList.remove('ask-open'); }

  function lastPick() {
    if (st.lastPick) return st.lastPick;
    const c = st.models.passive.cls, b = c ? [c.str, c.dex, c.int] : [0, 0, 0];
    return 'sdi'[b.indexOf(Math.max(...b))];
  }

  function tap(n, type, sx, sy) {
    if (type === 'mouse') {
      if (!n) return;
      act(n, 'mouse');
      hover(n, sx, sy);
      return;
    }
    // touch: first tap shows the card + preview, the card's button acts
    st.sel = n || null;
    st.view.selected = st.sel;
    card();
  }

  function card() {
    const c = $('#card'), n = st.sel;
    document.body.classList.toggle('card-open', !!n);
    if (!n) { c.hidden = true; setPreview(null); st.view.draw(); return; }
    const it = intent(n);
    c.querySelector('.body').innerHTML = nodeHTML(n) + pickHTML(n);
    const b = c.querySelector('.go');
    b.textContent = it ? it.text : '';
    b.disabled = !it || it.none || it.short;
    b.classList.toggle('danger', !!(it && it.remove));
    c.hidden = false;
    setPreview(it);
  }

  function toast(t) {
    const el = $('#toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2200);
  }

  // ---- points bar
  function points() {
    const m = model();
    const chips = [];
    for (const p of m.pools()) {
      const sp = m.spent(p), av = m.available(p);
      if (m.kind === 'passive' && p === 'asc' && !m.asc) continue;
      if (m.kind === 'passive' && (p === 'w1' || p === 'w2') && !sp && st.set !== SET_POOL.indexOf(p)) continue;
      if (m.kind === 'atlas' && p !== 'atlas' && !sp && av === Infinity) continue;
      const over = sp > av;
      const short = POOL_SHORT[p] || poolLabel(p);
      chips.push(`<span class="pt${over ? ' over' : ''}"><em class="l">${esc(poolLabel(p))}</em><em class="s">${esc(short)}</em> <b>${sp}</b>${av === Infinity ? '' : `<i>/${av}</i>`}</span>`);
    }
    $('#pts').innerHTML = (m.kind === 'passive' ? `<span class="pt"><em class="l">Level</em><em class="s">Lv</em> <b>${m.level}</b></span>` : '') + chips.join('');
    const ro = document.querySelectorAll('#panelBody .ro');
    if (m.kind === 'passive' && ro.length === 2) { ro[0].textContent = m.level; ro[1].innerHTML = attrLine(m); }
    buildLabel();
    st.view.draw();
  }

  // header button: class over ascendancy on two lines, long ascendancy names shortened (drops "of ...", Gemling
  // Legionnaire -> Gemling) so the points keep their room; panel title: "Class - Ascendancy" in full
  const shortAsc = n => (n === 'Gemling Legionnaire' ? 'Gemling' : n.replace(/ of .*$/, ''));
  function buildLabel() {
    const m = st.models.passive, a = m.asc && m.cls && m.cls.asc.find(x => x.id === m.asc);
    const t = n => (m.cls ? m.cls.name + (a ? ' - ' + n : '') : 'Choose class');
    $('#buildBtn').innerHTML = m.cls ? `<b>${esc(m.cls.name)}</b>${a ? `<small>${esc(shortAsc(a.name))}</small>` : ''}` : 'Choose class';
    $('#buildBtn').setAttribute('aria-label', t(a && a.name));
    $('#panel .phead b').textContent = st.tree === 'atlas' ? 'Atlas' : t(a && a.name);
  }

  // ---- build panel
  function panel() {
    const m = model(), p = $('#panelBody');
    if (m.kind === 'passive') {
      const cls = m.data.classes;
      p.innerHTML = `
        <label>Class <select id="fCls">${cls.map(c => `<option${m.cls && m.cls.name === c.name ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label>Ascendancy <select id="fAsc"><option value="">None</option>${(m.cls ? m.cls.asc : []).map(a => `<option value="${a.id}"${m.asc === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <div class="row"><span>Character level (from points spent)</span><b class="ro">${m.level}</b></div>
        <div class="row"><span>Attributes (class + passives + items)</span><b class="ro">${attrLine(m)}</b></div>
        <label class="chk"><input id="fQ" type="checkbox"${m.quests ? ' checked' : ''}> Count campaign quest points</label>
        <div class="row"><span>Spend points on</span><div class="seg" id="fSet">${['Main tree', 'Set I', 'Set II'].map((t, i) => `<button data-set="${i}"${st.set === i ? ' class="on"' : ''}>${t}</button>`).join('')}</div></div>
        <button id="fReset" class="btn danger wide">Reset passive tree</button>`;
      $('#fCls').onchange = e => { m.setClass(e.target.value); after(true); };
      $('#fAsc').onchange = e => { m.setAsc(e.target.value || null); after(true); };
      $('#fQ').onchange = e => { m.quests = e.target.checked; after(); };
      $('#fSet').onclick = e => { const b = e.target.closest('button'); if (!b) return; st.set = +b.dataset.set; after(true); };
    } else {
      const pools = m.pools();
      p.innerHTML = pools.map(pl => `<label>${esc(poolLabel(pl))} point limit <input data-cap="${pl}" type="number" min="0" inputmode="numeric" placeholder="No limit" value="${m.caps[pl] ?? ''}"></label>`).join('') +
        `<button id="fReset" class="btn danger wide">Reset atlas tree</button>`;
      p.querySelectorAll('[data-cap]').forEach(i => { i.onchange = e => { const v = e.target.value; m.caps[i.dataset.cap] = v === '' ? null : Math.max(0, +v); after(); }; });
    }
    $('#fReset').onclick = () => { m.reset(); after(); toast('Tree reset'); };
  }
  function attrLine(m) {
    const a = m.attributes(st.gems.data.attrOpt, itemAttrs()), un = m.unpicked();
    return `Str ${a[0]} · Dex ${a[1]} · Int ${a[2]}${un ? ` <span class="bad">(${un} unassigned)</span>` : ''}`;
  }
  function after(rebuild) { save(); points(); if (rebuild) panel(); if (st.sel) card(); st.view.draw(); }

  // find bar (TRE-10): every passive whose name or tooltip text (stats, flavour, quest, unlock lines) holds the words
  function find(q) {
    st.find = q;
    const m = model(), cnt = $('#findBar .cnt'); q = q.trim().toLowerCase();
    if ($('#fFind').value !== st.find) $('#fFind').value = st.find;
    if (q.length < 2) { st.view.match = null; cnt.textContent = ''; st.view.draw(); return; }
    const hit = new Set();
    for (const n of m.nodes.values()) {
      if ((n.a && n.a !== m.ascNodes) || n.k === 'root' || n.k === 'ascStart') continue;
      const text = [n.n || '', ...(n.s || []).map(KW.plain), n.ft || '', ...(n.q || []), ...(n.uln || [])].join('\n').toLowerCase();
      if (text.includes(q)) hit.add(n.id);
    }
    st.view.match = hit; cnt.textContent = hit.size ? `${hit.size} found` : 'None found'; st.view.draw();
  }

  function switchTree(t) {
    st.screen = t;
    const sk = t === 'skills', eq = t === 'equip', other = sk || eq;
    st.tree = other ? 'passive' : t;
    st.sel = null; $('#card').hidden = true; $('#tip').hidden = true; KW.hide(); closeAsk();
    document.body.classList.remove('tip-open', 'card-open');
    document.querySelectorAll('.tabs [data-tree]').forEach(b => b.classList.toggle('on', b.dataset.tree === t));
    document.body.dataset.tree = t;
    $('#skills').hidden = !sk; $('#equip').hidden = !eq; $('#stage').hidden = other;
    if (other) {
      if (!st.view.m) st.view.setModel(model());
      st.skills.closeSheet(); st.skills.closePicker();
      if (sk) st.skills.show($('#skills'));
      else ensureItems().then(() => st.equip.show($('#equip')));
      panel(); points(); save(); return;
    }
    st.skills.closeSheet(); st.skills.closePicker();
    st.view.preview = null; st.view.selected = null;
    st.view.setModel(model());
    if (st.cam) { const [x, y, z] = st.cam; Object.assign(st.view, { wx: x, wy: y, z, fitted: true }); st.cam = null; st.view.draw(); }
    if (st.focus && model().nodes.has(st.focus)) { // #n=<node id>: centre on a node and open its card
      const n = model().nodes.get(st.focus); st.focus = null;
      st.view.centerOn(n, Math.max(st.view.z, 0.35)); st.sel = n; st.view.selected = n; setTimeout(card, 0);
    }
    find(st.find || '');
    panel(); points(); save();
  }

  function bindUI() {
    KW.bind();
    document.querySelectorAll('.tabs [data-tree]').forEach(b => { b.onclick = () => switchTree(b.dataset.tree); });
    $('#buildBtn').onclick = () => { const p = $('#panel'); p.hidden = !p.hidden; $('#buildBtn').classList.toggle('on', !p.hidden); };
    $('#panelClose').onclick = () => { $('#panel').hidden = true; $('#buildBtn').classList.remove('on'); };
    $('#fFind').oninput = e => find(e.target.value);
    $('#fFind').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };
    $('#attrSheet').addEventListener('click', e => {
      const b = e.target.closest('[data-pick]');
      if (b) { pickAttr(b.dataset.id ? [+b.dataset.id] : st.ask, b.dataset.pick); return; }
      if (e.target.closest('.go')) closeAsk();
    });
    $('#card .go').onclick = () => { if (st.sel) { act(st.sel); card(); } };
    $('#card .x').onclick = () => { st.sel = null; st.view.selected = null; card(); };
    $('#card').addEventListener('click', e => {
      const a = e.target.closest('[data-g]');
      if (a) { st.skills.openGem(+a.dataset.g); return; }
      const b = e.target.closest('[data-pick]');
      if (b && st.sel) { model().attrPick[st.sel.id] = st.lastPick = b.dataset.pick; after(); }
    });
    addEventListener('resize', () => { if (st.screen === 'skills') st.skills.render(); if (st.screen === 'equip') st.equip.render(); });
    addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!$('#attrSheet').hidden) return closeAsk();
      if (!$('#picker').hidden) return st.skills.closePicker();
      if (!$('#gemSheet').hidden) return st.skills.closeSheet();
      st.sel = null; st.view.selected = null; card();
    });
  }

  boot().catch(e => { console.error(e); document.body.insertAdjacentHTML('beforeend', `<p class="err">Could not load the tree: ${esc(e.message)}</p>`); });
})();
