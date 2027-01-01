// Keyword terms (KWD-1): tooltip text keeps the game's [Id|text] marks for terms its KeywordPopups table explains; they
// render with the game's dotted underline and open that definition on hover / tap. Definitions mark terms in turn, so
// a popup opens the next one in place with a Back step. Data: data/keywords.json {Id: [term, definition]}, loaded on
// first use. One popup for the whole app; every tooltip renders its text through rich().
(function (root) {
  'use strict';
  const RE = /\[([A-Za-z][\w-]*)(?:\|([^\]]+))?\]/g;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plain = s => String(s).replace(RE, (m, id, t) => t || id);
  // html of a text line: keyword spans, the rest escaped and passed through more (skill links)
  function rich(s, more = x => x) {
    s = String(s);
    let out = '', at = 0;
    for (const m of s.matchAll(RE)) {
      out += more(esc(s.slice(at, m.index))) + `<span class="kw" data-kw="${m[1]}">${esc(m[2] || m[1])}</span>`;
      at = m.index + m[0].length;
    }
    return out + more(esc(s.slice(at)));
  }

  let data = null, pop = null, stack = [], anchor = null, pinned = false, hideT = 0;
  const load = () => data || (data = fetch(`data/keywords.json${document.documentElement.dataset.v || ''}`).then(r => r.json()));

  async function show(id, el, push) {
    const d = (await load())[id];
    if (!d) return;
    if (!pop) {
      pop = document.createElement('div');
      pop.id = 'kwPop'; pop.className = 'tipbox'; pop.hidden = true;
      document.body.appendChild(pop);
      pop.addEventListener('mouseenter', () => clearTimeout(hideT));
      pop.addEventListener('mouseleave', () => { if (!pinned) hideSoon(); });
    }
    if (push) stack.push(id); else { stack = [id]; anchor = el; }
    const body = d[1].split(/\n+/).map(p => `<p>${rich(p)}</p>`).join('');
    pop.innerHTML = `<div class="hdr hdr-Normal"><i class="hL"></i><b class="hM">${esc(d[0])}</b><i class="hR"></i></div>` +
      `<div class="tb kw-b">${body}</div>${stack.length > 1 ? '<button class="btn kw-back" data-kwback="1">Back</button>' : ''}`;
    pop.hidden = false;
    place();
  }
  // beside the term: below it when there is room, else above; inside the screen either way
  function place() {
    const r = anchor.getBoundingClientRect(), W = innerWidth, H = innerHeight, m = 6;
    pop.style.maxHeight = ''; pop.style.left = '0px'; pop.style.top = '0px';
    const w = pop.offsetWidth, h = pop.offsetHeight;
    const below = H - r.bottom - m, above = r.top - m;
    const down = below >= h || below >= above;
    pop.style.maxHeight = `${Math.max(120, (down ? below : above) - m)}px`;
    const hh = Math.min(h, pop.offsetHeight);
    pop.style.left = `${Math.max(m, Math.min(W - w - m, r.left + r.width / 2 - w / 2))}px`;
    pop.style.top = `${down ? r.bottom + m : r.top - m - hh}px`;
  }
  function hide() { if (pop) pop.hidden = true; stack = []; anchor = null; pinned = false; clearTimeout(hideT); }
  function hideSoon() { clearTimeout(hideT); hideT = setTimeout(hide, 180); }
  const open = () => pop && !pop.hidden;

  function bind() {
    // taps: a term opens (inside the popup: the next definition, with Back); a tap elsewhere only closes the popup
    document.addEventListener('click', e => {
      const k = e.target.closest('.kw'), inPop = pop && pop.contains(e.target);
      if (k) { e.preventDefault(); e.stopPropagation(); pinned = true; show(k.dataset.kw, k, inPop); return; }
      if (inPop) {
        if (e.target.closest('[data-kwback]')) { stack.pop(); const id = stack.pop(); show(id, anchor, true); }
        e.stopPropagation();
        return;
      }
      if (open() && pinned) { e.preventDefault(); e.stopPropagation(); }
      if (open()) hide();
    }, true);
    // mouse: hovering a term outside the popup shows it until the pointer leaves both
    if (matchMedia('(hover: hover)').matches) {
      document.addEventListener('mouseover', e => {
        const k = e.target.closest('.kw');
        if (!k || pinned || (pop && pop.contains(k))) return;
        clearTimeout(hideT);
        if (anchor !== k || !open()) show(k.dataset.kw, k, false);
      });
      document.addEventListener('mouseout', e => {
        const k = e.target.closest('.kw');
        if (k && !pinned && anchor === k && !(pop && pop.contains(e.relatedTarget))) hideSoon();
      });
    }
    addEventListener('keydown', e => { if (e.key === 'Escape' && open()) { e.stopImmediatePropagation(); hide(); } }, true);
    addEventListener('resize', hide);
    document.addEventListener('scroll', e => { if (open() && !pop.contains(e.target)) hide(); }, true);
  }

  const api = { rich, plain, esc, hide, bind, RE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KW = api;
})(typeof window !== 'undefined' ? window : globalThis);
