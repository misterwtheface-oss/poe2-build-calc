"""Gem list index (PRD GEM-11): where each gem comes from, which weapons it goes with, and its stat lines as templates.

Writes data/gem_index.json, fetched when the gem list opens (not at start):
  wield {WieldableClasses row: item class id}  -> wq / wr of gems.json name these rows (ActiveSkillWeaponRequirement,
                                                 SupportWeaponRestrictions)
  wpn   [[item class id, display name]]        -> weapon classes that appear in wq / wr or grant a skill from their base
  src   {gem row: [[kind, label, item class id?]]}
        kind cut   = cuttable from an uncut gem (SkillGems.CraftingTypes not empty; the gem-cutting categories)
             lin   = lineage support (SupportGems.IsLineage; dropped, not cut)
             wpn   = a weapon base grants it (ItemInherentSkills, via items.json bases[].sk); label = base, 3rd = class
             base  = another base grants it (e.g. a talisman or armour base)
             uniq  = a unique item's affix grants it (ModGrantedSkills on a unique's mods, items.json uniques)
             affix = a craftable affix grants it (ModGrantedSkills)
             asc   = an ascendancy passive grants it (PassiveSkills.GrantedSkill on an ascendancy node); label = ascendancy
             tree  = a main-tree passive grants it
  st    [template]                             -> stat lines at the gem's top level with every number as '#'
  gs    {gem row: [template index]}
  need  {gem row: requirement row}             -> the weapon a skill needs equipped; reqs {row: the game's label}
  tabs  [tab name], tab {gem row: [uncut level, tab index...]}  -> the gem-cutting window's weapon tabs
Inputs are the app's own built data (gems.json, data/gem/<row>.json, items.json, passive.json), so the index covers
exactly the live 1.0 content the app ships.
"""
import json
import os
import re

NUM = re.compile(r'[+-]?\d+(?:\.\d+)?')


def build(B):
    app, table = B.APP, B.table

    def load(rel):
        with open(os.path.join(app, 'data', rel), encoding='utf-8') as f:
            return json.load(f)

    gems, items, passive = load('gems.json')['gems'], load('items.json'), load('passive.json')
    SG, WC, IC = table('SkillGems'), table('WieldableClasses'), table('ItemClasses')
    wield = {i: IC[w['ItemClass']]['Id'] for i, w in enumerate(WC)}

    src = {}

    def add(row, *e):
        row = str(row)
        if row in gems and list(e) not in src.setdefault(row, []):
            src[row].append(list(e))

    for row, g in gems.items():
        if SG[int(row)]['CraftingTypes']:
            add(row, 'cut', 'Uncut gem')
        if g.get('lin'):
            add(row, 'lin', 'Lineage support')
    weapon_ids = set(wield.values())
    for b in items['bases'].values():
        for r in b.get('sk') or []:
            if b['c'] in weapon_ids:
                add(r, 'wpn', b['n'], b['c'])
            else:
                add(r, 'base', b['n'], b['c'])
    umods = {}
    for name, u in items['uniques'].items():
        for m in u['m']:
            umods.setdefault(str(m), []).append(name)
    for mr, m in items['mods'].items():
        for r in m.get('sk') or []:
            if mr in umods:
                for name in umods[mr]:
                    add(r, 'uniq', name)
            else:
                add(r, 'affix', m.get('n') or m['id'])
    asc_name = {a['id']: a['name'] for c in passive['classes'] for a in c['asc']}
    for n in passive['nodes'].values():
        if n.get('gs') is not None:
            if n.get('a'):
                add(n['gs'], 'asc', f"{asc_name.get(n['a'], n['a'])}: {n['n']}")
            else:
                add(n['gs'], 'tree', n['n'])

    # weapon classes the list can filter on: named by the app's item classes (1.0 classes only)
    used = {c for g in gems.values() for w in (g.get('wq') or []) + (g.get('wr') or []) for c in [wield.get(w)] if c}
    used |= {e[2] for es in src.values() for e in es if e[0] == 'wpn'}
    wpn = sorted(([c, items['classes'][c]['n']] for c in used if c in items['classes']), key=lambda x: x[1])

    # stat line templates at the top level
    tix, st, gs = {}, [], {}
    for row in gems:
        t = load(f'gem/{row}.json')
        d = t['lv'][max(t['lv'], key=int)]
        ids = []
        for _lab, lines, *_ in d['b']:
            for line in lines:
                k = NUM.sub('#', B.StatText.clean(line))  # search text: keyword marks dropped
                if k not in tix:
                    tix[k] = len(st)
                    st.append(k)
                if tix[k] not in ids:
                    ids.append(tix[k])
        if ids:
            gs[row] = ids

    # weapon requirement by name (ActiveSkillWeaponRequirement: its String = the game's label, e.g. "Dual Swords", else
    # the row Id such as "Any Sword"); the classes stay on gems.json wq
    AS, GE, GR, AW = table('ActiveSkills'), table('GemEffects'), table('GrantedEffects'), table('ActiveSkillWeaponRequirement')
    CSL = table('ClientStrings')
    need, reqs = {}, {}
    for row, g in gems.items():
        if g.get('k') == 's' or not g.get('wq'):
            continue
        ge = GR[GE[SG[int(row)]['GemEffects'][0]]['GrantedEffect']]
        w = AS[ge['ActiveSkill']]['WeaponRequirements']
        need[row] = w
        reqs[w] = CSL[AW[w]['String']]['Text'] if AW[w]['String'] is not None else AW[w]['Id']

    # gem-cutting tabs (SkillCraftingData, the game's uncut gem window) and each gem's tabs + uncut level
    # (SkillGems.CraftingTypes / CraftingLevel); order inside a tab = uncut level, then name (DQ-22: not stored in data)
    SC = table('SkillCraftingData')
    tabs = [r['Name'] for r in SC]
    tab = {row: [SG[int(row)]['CraftingLevel'], *SG[int(row)]['CraftingTypes']] for row in gems if SG[int(row)]['CraftingTypes']}

    out = {'wield': wield, 'wpn': wpn, 'src': src, 'st': st, 'gs': gs, 'need': need, 'reqs': reqs, 'tabs': tabs, 'tab': tab}
    with open(os.path.join(app, 'data', 'gem_index.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
    kinds = {}
    for es in src.values():
        for e in es:
            kinds[e[0]] = kinds.get(e[0], 0) + 1
    print(f'gem index: {len(src)} gems with a source {kinds}, {len(gems) - len(src)} without, {len(wpn)} weapon classes, '
          f'{len(st)} stat templates')
