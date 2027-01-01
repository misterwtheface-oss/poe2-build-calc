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

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
