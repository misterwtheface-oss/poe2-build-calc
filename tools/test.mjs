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
m.level = 1; m.quests = false;
ok(m.available('main') === 0, 'level 1, no quests = 0 points');
ok(!m.planAllocate(nb).ok && m.planAllocate(nb).reason === 'points', 'allocation refused when out of points');
m.level = 100; m.quests = true;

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

console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
