// Allocation rule checks against the built data (PLAN.md chunk 1 acceptance). node tools/test.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { TreeModel } = require('../js/tree.js');
const load = k => JSON.parse(readFileSync(new URL(`../data/${k}.json`, import.meta.url)));

let fails = 0;
const ok = (c, msg) => { if (!c) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

const P = load('passive');
const m = new TreeModel(P, 'passive');
ok(P.classes.length >= 10, `classes shipped: ${P.classes.map(c => c.name).join(', ')}`);
m.setClass('Warrior');
const root = m.cls.root;
ok(m.alloc.has(root) && m.alloc.size === 1, 'class start allocated alone');
ok(m.available('main') === 99 + P.questPassive, `level 100 + quests = ${m.available('main')} passive points`);

// a direct neighbour costs 1
const nb = m.nodes.get(root).adj.find(id => m.pathTo(id));
const p1 = m.planAllocate(nb);
ok(p1.ok && p1.cost === 1 && p1.path.length === 1, 'neighbour of the start costs 1 point');

// a far node: path through several nodes, cost = path length
const far = [...m.nodes.values()].find(n => n.k === 'notable' && !n.a && Math.hypot(n.x, n.y) < 4500 && m.pathTo(n.id) && m.pathTo(n.id).length > 3);
const pf = m.planAllocate(far.id);
ok(pf.ok && pf.cost === pf.path.length, `far notable ${far.n}: path ${pf.path.length}, cost ${pf.cost}`);
m.allocate(far.id);
ok(pf.path.every(id => m.alloc.has(id)), 'whole path allocated');
ok(m.spent('main') === pf.cost, 'spent = path cost');

// removing the first node of the path orphans the rest
const gone = m.planRemove(pf.path[0]);
ok(gone && gone.length === pf.path.length, `removing the path's first node takes ${gone && gone.length} nodes`);
m.remove(pf.path[0]);
ok(m.alloc.size === 1, 'tree back to the start');

// other class starts and ascendancy nodes are blocked
const otherRoot = P.roots.find(r => r !== root);
ok(!m.pathTo(otherRoot), 'other class start not allocatable');
const ascNode = [...m.nodes.values()].find(n => n.a && n.k === 'small');
ok(!m.pathTo(ascNode.id), 'ascendancy node blocked without that ascendancy');

// point limit
m.quests = false;
ok(m.available('main') === 99, 'no quests = 99 points (level follows points, D-020)');
{ // fill the 99-point pool (no quests), then the next node is refused; level follows the points (D-020)
  const f = new TreeModel(P, 'passive'); f.setClass(P.classes[0].name); f.quests = false;
  ok(f.level === 1, 'fresh build = level 1');
  let guard = 0;
  while (f.spent('main') < f.available('main') && guard++ < 400) {
    const nx = [...f.frontier()].find(id => { const n = f.nodes.get(id); return !n.a && !f.isFree(n) && !f.isBonus(n); });
    if (!nx) break;
    f.allocate(nx);
  }
  ok(f.spent('main') === f.available('main') && f.level === 100, `pool full at ${f.spent('main')} points, level ${f.level} (cap 100)`);
  const nx = [...f.frontier()].find(id => { const n = f.nodes.get(id); return !n.a && !f.isFree(n) && !f.isBonus(n); });
  ok(nx && !f.planAllocate(nx).ok && f.planAllocate(nx).reason === 'points', 'allocation refused when out of points');
  f.reset(); f.allocate(f.nodes.get(f.cls.root).adj.find(id => f.pathTo(id)));
  ok(f.level === 1 + f.spent('main'), 'level = 1 + points spent');
}
{ // attribute totals (TRE-11, D-027): class base + flat node stats + attribute picks, (100 + %) x flat / 100
  const G = load('gems');
  const t = new TreeModel(P, 'passive'); t.setClass(P.classes[0].name);
  const c = t.cls;
  ok(JSON.stringify(t.attributes(G.attrOpt)) === JSON.stringify([c.str, c.dex, c.int]), `class base ${c.name} = ${t.attributes(G.attrOpt)}`);
  const an = [...t.nodes.values()].find(n => n.attr && t.pathTo(n.id) && t.pathTo(n.id).length < 6);
  t.allocate(an.id);
  const before = t.attributes(G.attrOpt), un = t.unpicked(); t.attrPick[an.id] = 'i';
  const after = t.attributes(G.attrOpt);
  ok(after[2] === before[2] + G.attrOpt.i && t.unpicked() === un - 1, `attribute pick Int adds ${G.attrOpt.i}`);
  const saved2 = new TreeModel(P, 'passive'); saved2.load(JSON.parse(JSON.stringify(t.toJSON())));
  ok(saved2.attrPick[an.id] === 'i', 'attribute pick survives save / load');
  const pc = [...t.nodes.values()].find(n => n.ap && n.ap[0] && !n.at);
  ok(pc, `a % attribute node exists (${pc && pc.n}: ${pc && pc.ap})`);
}
m.quests = true;

// ascendancy
const asc = m.cls.asc[0];
m.setAsc(asc.id);
const ascStart = m.ascStart.get(asc.id);
ok(m.alloc.has(ascStart), `ascendancy ${asc.name}: start allocated`);
ok(m.available('asc') === 8, '8 ascendancy points');
const an = m.nodes.get(ascStart).adj.find(id => m.pathTo(id));
const pa = m.allocate(an);
ok(pa.ok && pa.pool === 'asc' && m.spent('asc') === pa.cost, 'ascendancy node spends ascendancy points');
ok(m.spent('main') === 0, 'main pool untouched');
let guard = 0;
while (m.spent('asc') < 8 && guard++ < 50) {
  const f = [...m.frontier()].find(id => m.nodes.get(id).a === asc.id && !m.nodes.get(id).mco);
  if (!f) break;
  m.allocate(f);
}
const extra = [...m.frontier()].find(id => m.nodes.get(id).a === asc.id && !m.isFree(m.nodes.get(id)));
ok(m.spent('asc') <= 8 && (!extra || !m.planAllocate(extra).ok), `ascendancy capped at 8 (spent ${m.spent('asc')})`);

// weapon sets: set I nodes hang off the main tree and use their own pool
m.setAsc(null);
const w = m.allocate(nb, 1);
ok(w.ok && w.pool === 'w1' && m.spent('w1') === 1 && m.spent('main') === 0, 'weapon set I point spent on a set I node');
const nb2 = m.nodes.get(nb).adj.find(id => !m.alloc.has(id) && m.pathTo(id, 2));
ok(!nb2 || m.pathTo(nb2, 2)[0] !== nb, 'set II cannot path through a set I node');
m.remove(nb);

// save / load round trip
m.allocate(far.id);
const saved = JSON.parse(JSON.stringify(m.toJSON()));
const m2 = new TreeModel(P, 'passive'); m2.load(saved);
ok(m2.alloc.size === m.alloc.size && m2.cls.name === 'Warrior', 'save / load keeps the allocation');

// atlas
const A = load('atlas');
const a = new TreeModel(A, 'atlas');
ok(a.alloc.size === A.roots.length, `atlas: ${A.roots.length} roots allocated`);
const aroot = A.roots.find(r => a.nodes.get(r).st == null);
const anb = a.nodes.get(aroot).adj.find(id => a.pathTo(id));
ok(anb && a.allocate(anb).ok && a.spent('atlas') === 1, 'atlas main node costs an atlas point');
a.caps.atlas = 1;
const anb2 = [...a.frontier()].find(id => a.nodes.get(id).st == null);
ok(!anb2 || !a.planAllocate(anb2).ok, 'atlas cap enforced');
const st0 = A.subtrees[0];
const snb = a.nodes.get(st0.root).adj.find(id => a.pathTo(id));
ok(snb && a.planAllocate(snb).pool === 'st' + st0.idx, `${st0.id} sub-tree uses its own pool`);

// unlock conditions (D-013, D-015): Oracle nodes dimmed + locked until The Unseen Path; anointment-only never on the tree
const o = new TreeModel(P, 'passive');
o.setClass('Druid'); o.setAsc('Druid1');
const byName = nm => [...o.nodes.values()].find(n => n.n === nm);
const vale = byName('Vale Dweller'), unseen = byName('The Unseen Path');
ok(o.dim(vale) && o.planAllocate(vale.id).reason === 'locked' && vale.hid === 'Oracle', 'Oracle node dimmed and locked before The Unseen Path');
ok(o.allocate(unseen.id).ok && !o.dim(vale), 'The Unseen Path unlocks the Oracle nodes');
const oracle = [...o.nodes.values()].find(n => n.hid && o.planAllocate(n.id).ok);
ok(oracle && o.allocate(oracle.id).ok, `Oracle node allocatable once unlocked (${oracle && oracle.n})`);
const ogone = o.planRemove(unseen.id);
ok(ogone && ogone.includes(oracle.id), 'removing The Unseen Path takes the Oracle nodes with it');
o.remove(unseen.id);
ok(!o.alloc.has(oracle.id) && o.dim(vale), 'Oracle nodes locked again');
o.allocate(unseen.id); o.allocate(oracle.id); o.setAsc('Druid2');
ok(!o.alloc.has(oracle.id), 'changing ascendancy drops Oracle nodes');
ok(o.planAllocate(byName('Paragon').id).reason === 'anoint' && o.dim(byName('Paragon')), 'anointment-only notable dimmed, not allocatable');
ok(/^Anoint with .+ and .+/.test(byName('Paragon').ah), 'anointment-only notable says how it is obtained');
// link geometry (D-015): same group + same orbit links are arcs around the group centre (official drawPathBetweenNodes)
const arcs = P.edges.filter(e => e.length === 5).length;
ok(arcs > 1142, `same-orbit links drawn as arcs (${arcs} curved)`);
ok(o.planAllocate(byName('Path of the Renegade').id).reason === 'locked', 'Path of the Renegade needs its three unlocks');

// a variant ascendancy with no passives of its own uses its base ascendancy's (Abyssal Lich -> Lich)
{
  const v = new TreeModel(P, 'passive');
  v.load({ cls: 'Witch', asc: 'Witch3b', alloc: [] });
  const lich = [...v.nodes.values()].find(n => n.a === 'Witch3' && v.nodes.get(v.ascStart.get('Witch3')).adj.includes(n.id));
  ok(v.asc === 'Witch3b' && v.ascNodes === 'Witch3' && v.alloc.has(v.ascStart.get('Witch3')), 'Abyssal Lich starts on the Lich passives');
  ok(lich && v.planAllocate(lich.id).ok, 'Abyssal Lich allocates a Lich passive');
}

// character sheet (STA-1, js/sheet.js): client formulas, worked examples from the extract
{
  const Sheet = require('../js/sheet.js');
  const w = Sheet.compute(1, [15, 7, 7], {}, null);
  ok(w.life === 58 && w.mana === 48, `level 1 Warrior: life 16 + 12 + 2 x 15 = ${w.life}, mana 30 + 4 + 2 x 7 = ${w.mana}`);
  ok(w.evasion === 7 && w.accuracy === 42 && w.ailment === 29, `base evasion 7 (${w.evasion}), accuracy 6 x Dex at level 1 (${w.accuracy}), ailment = life / 2 (${w.ailment})`);
  const r = Sheet.compute(90, [100, 50, 60], { 'maximum_life_+%': 20, base_maximum_life: 50, 'base_resist_all_elements_%': 90, 'additional_maximum_all_resistances_%': 20, 'base_chaos_damage_resistance_%': -10 }, null);
  ok(r.life === R20(16 + 50 + 90 * 12 + 200), `life x 1.2 = ${r.life}`);
  ok(r.res[0].v === 90 && r.res[0].max === 90 && r.res[3].v === -10, `resistances capped at 90 (fire ${r.res[0].v}), chaos not raised by elemental-only stats (${r.res[3].v})`);
  const pv = new TreeModel(P, 'passive'); pv.setClass('Warrior');
  ok(Object.keys(pv.statSums()).length === 0 && [...pv.nodes.values()].filter(n => n.sv && n.sv['maximum_life_+%']).length > 10, 'passives carry sheet stats; nothing summed before allocation');
}
function R20(x) { return Math.round(x * 1.2); }

// ---- skill gems (GEM-2..5, GEM-8; js/gems.js)
{
  const { GemModel, evalExpr } = require('../js/gems.js');
  const G = load('gems');
  const gm = new GemModel(G);
  const row = nm => [...gm.gems.values()].find(g => g.n === nm).row;
  ok(evalExpr([1, 2, 70], t => t === 1) === false && evalExpr([1, 2, 69], t => t === 1) === true &&
     evalExpr([1, 71], t => t === 1) === false && evalExpr([1, 2], t => t === 2) === true, 'type expressions: AND / OR / NOT / plain list');
  // the app's fit equals the extract's table (same client rule, tools/py/support_fit.py) for every shipped pair
  const fitPath = new URL('../../_poe2_extract/data/support_fit.json', import.meta.url);
  let same = true, pairs = 0;
  try {
    const F = JSON.parse(readFileSync(fitPath));
    const sups = [...gm.gems.values()].filter(g => g.k === 's');
    for (const [k, list] of Object.entries(F)) {
      if (!gm.gems.has(+k)) continue;
      const want = new Set(list);
      for (const p of sups) { pairs++; if (gm.fits(+k, p.row) !== want.has(p.row)) { same = false; break; } }
      if (!same) break;
    }
    ok(same, `support fit matches the extract table (${pairs} pairs)`);
  } catch (e) { console.log('skip support fit cross-check (no extract):', e.message); }
  const spark = row('Spark'), chain = row('Chain I'), contagion = row('Contagion'), cd = row('Controlled Destruction');
  ok(gm.fits(spark, chain) && !gm.fits(contagion, cd), 'Spark takes Chain I, Contagion does not take Controlled Destruction');
  const attrs = [20, 20, 200];
  const s0 = gm.add(spark, 90, attrs);
  ok(s0.lvl === 20 && s0.so === 5, `new Spark at level 90 with 200 Int: gem level ${s0.lvl}, 5 sockets`);
  ok(gm.add(spark, 30, [0, 0, 60]).lvl === 8, 'default level limited by character level and Int (level 30, 60 Int -> 8)');
  gm.removeSkill(1);
  ok(gm.socket(0, 0, chain) === null, 'Chain I socketed');
  ok(gm.socket(0, 1, chain) === 'Already socketed in this skill', 'same support twice on one skill refused');
  const chain2 = row('Chain II');
  ok(/Same category/.test(gm.socket(0, 1, chain2) || ''), 'second support of the same family refused');
  const ma = row('Magnified Area I');
  ok(gm.socket(0, 1, ma) === 'Cannot support this skill', 'non-fitting support refused');
  const lin = [...gm.gems.values()].find(g => g.lin && gm.fits(spark, g.row));
  gm.add(spark, 90, attrs);
  ok(gm.socket(0, 2, lin.row) === null && /Lineage/.test(gm.socket(1, 0, lin.row) || ''), `lineage support once across skills (${lin.n})`);
  ok(gm.socket(1, 0, chain) === null, 'same non-lineage support on another skill allowed (DQ-10)');
  const st1 = gm.status(90, [20, 20, 4]);
  const want = [0, 0, 0];
  for (const sk of gm.skills) for (const r of sk.sup) if (r != null && !gm.gem(r).kal) want[gm.colourIdx(gm.gem(r))]++;
  ok(st1.used.join() === want.join() && st1.cap.join() === '4,4,0' && st1.over.every((o, j) => o === (want[j] > st1.cap[j])),
    `capacity used ${st1.used} / cap ${st1.cap}, over ${st1.over}`);
  ok(gm.unmet(spark, 20, 50, [0, 0, 100]).join() === 'Level 90,157 Int', 'unmet requirements listed: Level 90, 157 Int');
  const kals = [...gm.gems.values()].filter(g => g.kal).map(g => g.n).sort();
  ok(kals.length === 8 && gm.kalLimit(1) === 1 && gm.kalLimit(80) === 6 && gm.kalLimit(44) === 3, `Kalguuran supports ${kals.length}, limits 1..6 by level`);
  gm.setSockets(0, 2);
  ok(gm.skills[0].sup[2] === null && gm.skills[0].so === 2, 'fewer sockets empties the dropped slots');
  // Spirit (D-040): total, reservation with a support multiplier and efficiency, refusal, disabled past the total
  {
    const sg = new GemModel(G), byN = n => [...sg.gems.values()].find(g => g.n === n).row;
    const herald = byN('Herald of Ice'), hulk = sg.gem(byN('Hulking Minions')), sniper = byN('Skeletal Sniper');
    ok(sg.gem(herald).rs[0] === 30 && hulk.rm === 130, 'Herald of Ice reserves 30 Spirit; Hulking Minions x130%');
    ok(sg.spiritTotal({ base_spirit: 100, base_spirit_from_equipment: 100, 'spirit_+%': 10 }) === 220 && sg.spiritTotal({ base_spirit: 100, keystone_darkness: 1 }) === 0,
      'Spirit total: (100 + 100) x 110% = 220; Darkness = 0');
    sg.add(herald, 1, [0, 0, 999]);
    const S = { base_spirit: 40, 'reservation_efficiency_+%_of_herald_skills': 20 };
    ok(sg.reserve(sg.skills[0], 1, S) === 25, 'Herald with 20% herald efficiency reserves round(30 x 100 / 120) = 25');
    const sn = { g: sniper, lvl: 1, so: 5, sup: [hulk.row, null, null, null, null], src: 'gem' };
    const base = sg.at(sg.gem(sniper), 1, sg.gem(sniper).rs);
    ok(sg.reserve(sn, 1, {}) === Math.trunc(base * 1.3), `Skeletal Sniper + Hulking Minions: trunc(${base} x 1.3)`);
    ok(sg.spiritRefuse(1, S, 0, 30) === 'Not enough Spirit (needs 30, 15 free)' && sg.spiritRefuse(1, S, 0, 15) === null, 'a buff past the free Spirit is refused, one that fits is not');
    sg.add(herald, 1, [0, 0, 999]);
    const sp = sg.spirit(1, S);
    ok(sp.used === 25 && sp.off.has(1) && !sp.off.has(0) && sp.want === 50, 'second herald past the total is marked disabled');
  }
  // granted skills follow the tree
  const t = new TreeModel(P, 'passive');
  const gasc = [...t.nodes.values()].find(n => n.gs != null).a;
  const gcls = P.classes.find(c => c.asc.some(a => a.id === gasc));
  t.setClass(gcls.name); t.setAsc(gasc);
  const gnode = [...t.nodes.values()].find(n => n.gs != null && n.a === gasc && t.planAllocate(n.id).ok);
  t.allocate(gnode.id); gm.sync(t);
  const gs = gm.skills.find(s => s.src === gnode.id);
  ok(gs && gs.g === gnode.gs, `allocating ${gnode.n} adds ${gm.gem(gnode.gs).n}`);
  const lvl = t.level, glv = gm.level(gs, lvl);
  ok(gm.sockets(gs, lvl) === gm.grantedSockets(glv), `granted skill level ${glv} at character level ${lvl}, ${gm.sockets(gs, lvl)} sockets`);
  const gm2 = new GemModel(G); gm2.load(JSON.parse(JSON.stringify(gm.toJSON())), t);
  ok(gm2.skills.length === gm.skills.length && gm2.skills[0].sup.join() === gm.skills[0].sup.join(), 'skills survive save / load');
  t.remove(gnode.id); gm.sync(t);
  ok(!gm.skills.some(s => s.src === gnode.id), 'removing the node removes its granted skill');
}

// ---- equipment (chunk 5, EQP-1..10)
{
  const { ItemModel, modText } = require('../js/items.js');
  const { GemModel } = require('../js/gems.js');
  const D = load('items');
  const im = new ItemModel(D);
  const base = n => +Object.keys(D.bases).find(k => D.bases[k].n === n);
  const modId = id => +Object.keys(D.mods).find(k => D.mods[k].id === id);
  ok(Object.keys(D.bases).length > 1500 && Object.keys(D.uniques).length > 450, `${Object.keys(D.bases).length} bases, ${Object.keys(D.uniques).length} uniques`);
  // slot fit + two hands
  const ring = base('Ruby Ring'), bow = base('Crude Bow'), quiver = Object.keys(D.bases).find(k => D.bases[k].c === 'Quiver');
  ok(im.fits('Helm1', ring) === 'Does not fit this slot' && im.fits('Ring2', ring) === null, 'a ring fits ring slots only');
  const shield = +Object.keys(D.bases).find(k => D.bases[k].c === 'TowerShield');
  im.equip('Offhand1', shield);
  ok(im.equip('Weapon1', bow) === null && !im.items.Offhand1, 'a bow empties the off-hand');
  ok(im.fits('Offhand1', shield) === 'Bows use both hands' && im.fits('Offhand1', +quiver) === null, 'beside a bow: shield refused, quiver allowed');
  const sword = +Object.keys(D.bases).find(k => D.bases[k].c === 'One Hand Sword');
  im.equip('Weapon1', sword);
  ok(im.fits('Offhand1', sword) === null && im.fits('Offhand1', +quiver) === 'Quivers go with a bow', 'one-hand sword: dual wield allowed, quiver refused');
  // affixes: pool, item level, family, caps
  im.equip('Ring1', ring);
  const life = modId('IncreasedLife1'), str1 = D.pools[D.bases[ring].p].find(r => D.mods[r].t[0][0] === 'additional_strength');
  ok(D.pools[D.bases[ring].p].includes(life), 'flat life rolls on rings');
  im.setLevel('Ring1', 1);
  const hi = D.pools[D.bases[ring].p].find(r => D.mods[r].lv > 1);
  ok(/Item level/.test(im.addMod('Ring1', hi) || ''), 'affix above the item level refused');
  im.setLevel('Ring1', 82);
  ok(im.addMod('Ring1', life) === null, 'life affix added');
  const life2 = D.pools[D.bases[ring].p].find(r => r !== life && D.mods[r].f.join() === D.mods[life].f.join());
  ok(/already/.test(im.addMod('Ring1', life2) || ''), 'second affix of the same family refused');
  const pre = D.pools[D.bases[ring].p].filter(r => D.mods[r].g === 1);
  const fams = new Set(D.mods[life].f);
  let added = 0;
  for (const r of pre) { if (D.mods[r].f.some(f => fams.has(f))) continue; if (im.addMod('Ring1', r) === null) { added++; D.mods[r].f.forEach(f => fams.add(f)); } if (added === 3) break; }
  ok(im.counts(im.items.Ring1)[0] === 3, `rare: 3 prefixes max, the next refused`);
  im.setRarity('Ring1', 'M');
  ok(im.counts(im.items.Ring1)[0] === 1, 'magic keeps 1 prefix');
  // attributes join the totals
  im.removeMod('Ring1', 0);
  im.addMod('Ring1', str1, 1);
  const solo = new ItemModel(D); solo.items.Ring1 = im.items.Ring1;
  const a = solo.attrStats();
  const want = D.mods[str1].t[0][2];
  ok(a.flat[0] === want, `+${want} Strength ring adds to Str`);
  const t = new TreeModel(P, 'passive'); t.setClass('Warrior');
  const before = t.attributes(null)[0], after = t.attributes(null, a)[0];
  ok(after === before + want, `attribute total ${before} -> ${after} with the ring`);
  // text at a roll
  ok(modText(D.mods[life], 1)[0] === D.mods[life].hi[0] && modText(D.mods[life], 0)[0] === D.mods[life].lo[0], `affix text at min / max roll (${D.mods[life].lo[0]} .. ${D.mods[life].hi[0]})`);
  // properties from the client formulas: physical damage, defences
  const sw = D.bases[sword];
  im.equip('Weapon1', sword); im.items.Weapon1.q = 20;
  const pd = im.props(im.items.Weapon1).phys;
  ok(pd[0] === Math.trunc(Math.fround(Math.fround(1.2) * sw.wp[0]) + 0.5) && pd[1] === Math.round(sw.wp[1] * 1.2), `${sw.n} at 20% quality: ${pd[0]}-${pd[1]} physical (base ${sw.wp[0]}-${sw.wp[1]})`);
  const body = +Object.keys(D.bases).find(k => D.bases[k].c === 'Body Armour' && D.bases[k].ar && D.bases[k].ar[0] > 100 && !D.bases[k].ar[1] && !D.bases[k].ar[2]);
  im.equip('BodyArmour1', body); im.items.BodyArmour1.q = 20;
  const arm = im.addMod('BodyArmour1', D.pools[D.bases[body].p].find(r => D.mods[r].t.length === 1 && D.mods[r].t[0][0] === 'local_physical_damage_reduction_rating_+%'), 1);
  const inc = im.sum(im.items.BodyArmour1)['local_physical_damage_reduction_rating_+%'];
  const pr = im.props(im.items.BodyArmour1);
  ok(arm === null && pr.armour === Math.trunc(Math.fround(Math.fround(Math.fround(1 + inc / 100) * 1.2) * D.bases[body].ar[0]) + 0.5), `${D.bases[body].n}: ${D.bases[body].ar[0]} armour x (1 + ${inc}%) x 1.2 quality = ${pr.armour}`);
  // level requirement: max(base level, 4/5 of each affix level)
  const lr = im.levelReq(im.items.BodyArmour1), m0 = D.mods[im.items.BodyArmour1.m[0].r].lv;
  ok(lr === Math.max(D.bases[body].lv, Math.trunc(m0 * 4 / 5)), `level requirement ${lr} (base ${D.bases[body].lv}, affix level ${m0})`);
  // uniques: fixed affixes, Tabula Rasa has no requirement or energy shield
  const tab = D.uniques['Tabula Rasa'];
  im.equip('BodyArmour1', tab.b, 'Tabula Rasa');
  ok(im.items.BodyArmour1.r === 'U' && im.attrReq(im.items.BodyArmour1).every(v => v === 0) && im.items.BodyArmour1.so === 0, 'Tabula Rasa: unique, no attribute requirement, no augment sockets');
  // augments: one per socket, effect by item class
  const rune = +Object.keys(D.augments).find(k => D.augments[k].n === 'Lesser Desert Rune');
  im.equip('Helm1', +Object.keys(D.bases).find(k => D.bases[k].c === 'Helmet'));
  ok(im.setAug('Helm1', 0, rune) === null && im.setAug('Helm1', 1, rune) === 'No socket', 'helmet: 1 augment socket');
  const fr = im.stats(im.items.Helm1).find(s => s[2] === 'aug');
  ok(fr && /fire_damage_resistance/.test(fr[0]), `Lesser Desert Rune in armour gives ${fr && fr[0]} ${fr && fr[1]}`);
  ok(im.charmSlots() === 0, 'no belt: no charm slots');
  im.equip('Belt1', +Object.keys(D.bases).find(k => D.bases[k].c === 'Belt'));
  ok(im.charmSlots() === 1, 'a belt without charm-slot affixes: 1 charm slot (client 0x142bb5450)');
  // granted skills + save / load
  const wand = +Object.keys(D.bases).find(k => D.bases[k].sk && D.bases[k].sk.length);
  im.equip('Weapon1', wand);
  const gr = im.granted();
  const gm = new GemModel(load('gems'));
  gm.sync(t, gr);
  ok(gr.length && gm.skills.some(s => s.src === `item:Weapon1:${gr[0].g}` && gm.level(s, 1) === gm.grantedLevel(gm.gem(gr[0].g), 82)), `${D.bases[wand].n} grants ${gm.gem(gr[0].g).n} at item level 82`);
  const im2 = new ItemModel(D); im2.load(JSON.parse(JSON.stringify(im.toJSON())));
  ok(JSON.stringify(im2.toJSON()) === JSON.stringify(im.toJSON()), 'equipment survives save / load');
  im.ws = 2;
  ok(!im.granted().length, 'weapon set II active: set I weapon skills gone');
}

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
