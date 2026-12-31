"""Compare every passive-tree link we ship (data/passive.json) with the official web tree's data: straight vs arc and
the arc centre. Run after build_data.py when link geometry changes: python tools/check_links.py [--refresh]
The official data is fetched into .shots/ (never shipped)."""
import json, math, os, sys, urllib.request
from collections import Counter
OFF = '.shots/otree.json'
if '--refresh' in sys.argv or not os.path.exists(OFF):
    os.makedirs('.shots', exist_ok=True)
    req = urllib.request.Request('https://pathofexile2.com/internal-api/content/game-passive-skill-tree', headers={'User-Agent': 'Mozilla/5.0'})
    open(OFF, 'wb').write(urllib.request.urlopen(req).read())
d = json.load(open(OFF, encoding='utf-8'))['context']['data']
on, og = d['nodes'], d['groups']
ours = json.load(open('data/passive.json', encoding='utf-8'))
ns = ours['nodes']; ns = ns if isinstance(ns, dict) else {n['id']: n for n in ns}
get = lambda i: ns.get(i) or ns.get(str(i))
res = Counter(); bad = []
for e in ours['edges']:
    a, b = str(e[0]), str(e[1])
    if a not in on or b not in on: res['not in official'] += 1; continue
    na, nb = on[a], on[b]
    c = next((c for c in na.get('connections', []) if c['to'] == b), None)
    cr = next((c for c in nb.get('connections', []) if c['to'] == a), None)
    want = None  # None straight, else (cx, cy)
    if c is not None:
        want = None if c['orbit'] == 0 else (c['orbitX'], c['orbitY'])
    elif cr is not None:   # official draws from b's side too
        want = None if cr['orbit'] == 0 else (cr['orbitX'], cr['orbitY'])
    elif na.get('group') == nb.get('group') and na.get('orbit') == nb.get('orbit'):
        g = og[str(na['group'])] if isinstance(og, dict) else og[na['group']]
        want = (g['x'], g['y']) if na.get('orbit') else None
    A = get(e[0])
    have = None if len(e) < 5 else (A['x'] + e[3], A['y'] + e[4])
    if want is None and have is None: res['straight ok'] += 1
    elif want and have and math.dist(want, have) < 3: res['arc ok'] += 1
    else: res['MISMATCH'] += 1; bad.append((e, want, have))
print(res)
for x in bad[:10]: print(x)
sys.exit(1 if bad else 0)
