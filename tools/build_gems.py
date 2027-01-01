"""Skill gem data + art for the Skills screen (PRD GEM-1..8, SPEC section 5). Called by build_data.py.

Writes data/gems.json (picker, rules, art frames) and data/gem/<row>.json (tooltip text per gem level, fetched on
demand). Sources, all in ../_poe2_extract:
- gems: SkillGems / BaseItemTypes / GemEffects / GrantedEffects / ActiveSkills; live set and art paths from
  data/gem_art.json (tools/py/gem_art_coverage.py); requirements from data/gem_rules.json (client formula, DQ-11).
- support fit (D-024, D-027; decomp_r12 SupportGem_CanSupportSkill): type expressions shipped raw and evaluated in
  js/gems.js exactly as the client (postfix bool stack, type id = row + 1 is irrelevant here: rows are compared).
- support capacity / Kalguuran limits: ClientStrings SupportGemCountInfoPopup ("one Support Gem per 5 points"),
  KeywordPopups KalguuranSupportGemLimit ("Level 17+: 2" ...), SupportGems._c1_i32 == 0 = Kalguuran (D-025).
- granted skill sockets: GrantedSkillSocketNumbers. Attribute option rows: PassiveSkills generic_attribute_*.
- tooltip: GrantedEffectsPerLevel (cost, cooldown, reservation, multipliers), GrantedEffectStatSets(+PerLevel) stats
  rendered with the skill's own stat description files (includes followed), ClientStrings labels.
"""
import json
import os
import re

GEM_LEVELS = 20  # GEM-3: levels 1-20 on the card


def build(B, sh, passive):
    EX, table = B.EX, B.table
    SG, BIT, GE, GR, AS = (table(t) for t in ('SkillGems', 'BaseItemTypes', 'GemEffects', 'GrantedEffects', 'ActiveSkills'))
    SUP, FAM, TAGS, LBL = (table(t) for t in ('SupportGems', 'SupportGemFamily', 'GemTags', 'GrantedEffectLabels'))
    GEPL, GSS, GSSPL, COST = (table(t) for t in ('GrantedEffectsPerLevel', 'GrantedEffectStatSets',
                                                  'GrantedEffectStatSetsPerLevel', 'CostTypes'))
    AW, ST = table('ActiveSkillWeaponRequirement'), table('Stats')
    CS = {c['Id']: c['Text'] for c in table('ClientStrings')}
    KW = {k['Id']: k for k in table('KeywordPopups')}
    art_paths = json.load(open(os.path.join(EX, 'data', 'gem_art.json'), encoding='utf-8'))
    rules = json.load(open(os.path.join(EX, 'data', 'gem_rules.json'), encoding='utf-8'))['gems']
    clean = B.StatText.clean
    sup_of = {s['SkillGem']: s for s in SUP}

    # ---- rule constants from the game's text (provenance in the module docstring)
    m = re.search(r'one Support Gem per (\d+) points', CS['SupportGemCountInfoPopup'])
    per_support = int(m.group(1))
    kal = [[int(a), int(b)] for a, b in re.findall(r'Level (\d+)\+: (\d+)', KW['KalguuranSupportGemLimit']['Definition'])]
    assert kal and kal[0] == [1, 1], kal
    sockets_by_level = [[r['Level'], r['Sockets']] for r in table('GrantedSkillSocketNumbers')]
    attr_opt = {}
    for p in table('PassiveSkills'):
        mm = re.fullmatch(r'generic_attribute_(strength|dexterity|intelligence)_?', p['Id'])
        if mm:
            attr_opt[mm.group(1)[0]] = p['Stat1Value']
    assert sorted(attr_opt) == ['d', 'i', 's'], attr_opt

    # ---- stat description files (skill's own file + includes)
    sd_cache, file_cache = {}, {}

    def sd_file(path):
        fn = path.replace('Data/StatDescriptions/', '').replace('.csd', '').replace('/', '__') + '.json'
        if fn not in file_cache:
            p = os.path.join(EX, 'data', 'statdesc', fn)
            file_cache[fn] = json.load(open(p, encoding='utf-8')) if os.path.exists(p) else None
        return file_cache[fn]

    def renderer(paths):
        key = tuple(paths)
        if key not in sd_cache:
            by, seen = {}, set()

            def add(path):
                if path in seen:
                    return
                seen.add(path)
                d = sd_file(path)
                if not d:
                    return
                for x in d['descriptions']:
                    # 'table_only' variants show in the skill's stat table, not on the gem tooltip
                    x = dict(x, variants=[v for v in x['variants'] if 'table_only' not in v['ranges']])
                    for s in x['stats']:
                        by.setdefault(s, x)
                for inc in d.get('includes', []):
                    add(inc)
            for p in paths:
                add(p)
            r = B.StatText.__new__(B.StatText)
            import statdesc  # noqa: F401  (on sys.path via StatText)
            r.sd, r.by_stat = statdesc, by
            sd_cache[key] = r
        return sd_cache[key]

    # ---- per-level lookups
    gepl = {}
    for r in GEPL:
        gepl[(r['GrantedEffect'], r['Level'])] = r
    sspl = {}
    for r in GSSPL:
        sspl[(r['StatSet'], r['GemLevel'])] = r

    def set_stats(ss, lvl):
        s = GSS[ss]
        out = [(ST[i]['Id'], 1) for i in s['ImplicitStats']]
        out += [(ST[i]['Id'], v) for i, v in zip(s['ConstantStats'], s['ConstantStatsValues'])]
        r = sspl.get((ss, lvl))
        if r:
            out += [(ST[i]['Id'], v) for i, v in zip(r['FloatStats'], r['BaseResolvedValues'])]
            out += [(ST[i]['Id'], v) for i, v in zip(r['AdditionalStats'], r['AdditionalStatsValues'])]
        return out, r

    def num(v):
        return ('%.2f' % v).rstrip('0').rstrip('.')

    def tooltip(row, ge, kind, level_range):
        a = AS[ge['ActiveSkill']] if ge['ActiveSkill'] is not None else None
        base_sd = a['StatDescription'] if a else 'Data/StatDescriptions/gem_stat_descriptions.csd'
        sets = [ge['StatSet']] + list(ge['AdditionalStatSets'] or [])
        tip = {'lv': {}}
        if a and a['Description']:
            tip['d'] = clean(a['Description'])
        e = GE[SG[row]['GemEffects'][0]]
        if kind == 's' and e['SupportText']:
            tip['d'] = clean(e['SupportText'])
        for L in level_range:
            pl = gepl.get((ge['_index'], L)) or {}
            head = []
            if pl.get('CostAmounts'):
                costs = [COST[c]['FormatText'].replace('{0}', num(v / (COST[c]['Divisor'] or 1)))
                         for c, v in zip(ge['CostTypes'] or [], pl['CostAmounts']) if v]
                if costs:
                    head.append([CS['ItemDisplaySkillGemManaCost'], ', '.join(costs)])
            if pl.get('Reservation'):
                head.append([CS['ItemDisplaySkillGemManaReserved'], f"{pl['Reservation']} Spirit"])
            if kind == 's' and pl.get('CostMultiplier', 100) != 100:
                head.append([CS['ItemDisplaySkillGemCostMultiplier'], f"{pl['CostMultiplier']}%"])
            if kind == 's' and pl.get('ReservationMultiplier', 100) != 100:
                head.append([CS['ItemDisplaySkillGemReservationMultiplier'], f"{pl['ReservationMultiplier']}%"])
            if kind != 's':
                if pl.get('Cooldown'):
                    head.append([CS['ItemDisplaySkillGemCooldownTime'], num(pl['Cooldown'] / 1000) + ' sec'])
                if ge['CastTime'] and not (a and 'attack' in (a['Id'] or '')):
                    head.append([CS['ItemDisplaySkillGemCastTime'], num(ge['CastTime'] / 1000) + ' sec'])
                if pl.get('AttackSpeedMultiplier'):
                    head.append([CS['ItemDisplaySkillGemAttackSpeedMultiplier'], f"{100 + pl['AttackSpeedMultiplier']}%"])
            blocks = []
            for k, ss in enumerate(sets):
                path = base_sd.replace('statset_0', f'statset_{k}') if a else base_sd
                stats, r = set_stats(ss, L)
                lines = renderer([path, 'Data/StatDescriptions/skill_stat_descriptions.csd',
                                  'Data/StatDescriptions/gem_stat_descriptions.csd']).lines(stats)
                if r and r['SpellCritChance']:
                    lines.insert(0, f"Critical Hit Chance: {num(r['SpellCritChance'] / 100)}%")
                if r and r['BaseMultiplier'] and kind != 's':
                    head.append([CS['ItemDisplaySkillGemAttackDamageEffectiveness'], f"{num(100 + r['BaseMultiplier'] / 100)}%"])
                lab = LBL[GSS[ss]['Label']] if GSS[ss]['Label'] is not None else None
                if lab is not None and not lab['Show']:
                    continue
                if lines:
                    blocks.append([lab['Text'] if (lab and k) else '', lines])
            tip['lv'][L] = {'h': head, 'b': blocks}
        return tip

    # ---- gems
    gems, icons, items, tips = {}, {}, {}, {}
    for srow, info in art_paths.items():
        row = int(srow)
        if info['name'] in ('Coming Soon', 'Removed Skill'):  # placeholders (02 § Support fit + gem art)
            continue
        g = SG[row]
        e = GE[g['GemEffects'][0]] if g['GemEffects'] else None
        ge = GR[e['GrantedEffect']] if e and e['GrantedEffect'] is not None else None
        if ge is None:
            continue
        kind = ('a', 's', 'm')[g['GemType']]
        if kind != 's' and ge['ActiveSkill'] is None:
            continue
        art = info['art']
        x = {'n': BIT[g['BaseItemType']]['Name'], 'k': kind, 'c': g['GemColour'],
             'p': [g['StrengthRequirementPercent'], g['DexterityRequirementPercent'], g['IntelligenceRequirementPercent']]}
        if g['_c33_bool']:
            x['b'] = 1  # Buff Gems tab (02 § Skill panel art)
        tags = [re.sub(r'^\[(?:[^|\]]*\|)?([^\]]*)\]$', r'\1', TAGS[t]['Name']) for t in (e['GemTags'] or []) if TAGS[t]['Name']]
        if tags:
            x['t'] = tags
        if g['Tier']:
            x['tr'] = g['Tier']
        # requirements per level (client formula, data/gem_rules.json); supports: 5 of their colour unless Kalguuran
        r = rules.get(srow)
        if kind == 's':
            s = sup_of.get(row)
            x['fam'] = list(s['Family'] or []) if s else []
            if s and s['IsLineage']:
                x['lin'] = 1
            if s and s['_c1_i32'] == 0:
                x['kal'] = 1
            # supports do not level in 1.0 (no XP curve): one level; requirement = 5 of the colour (gem_rules 'req')
            x['cl'] = [g['MinLevelReq']]
            x['rq'] = [[r['req'][a_] for a_ in ('str', 'dex', 'int')]] if r else [[0, 0, 0]]
            x['al'], x['ex'] = ge['AllowedActiveSkillTypes'] or [], ge['ExcludedActiveSkillTypes'] or []
            if ge['AddedActiveSkillTypes']:
                x['ad'] = ge['AddedActiveSkillTypes']
            if ge['IgnoreMinionTypes']:
                x['im'] = 1
            if ge['SupportWeaponRestrictions']:
                x['wr'] = ge['SupportWeaponRestrictions']
        else:
            a = AS[ge['ActiveSkill']]
            x['ty'] = a['ActiveSkillTypes'] or []
            if a['MinionActiveSkillTypes']:
                x['mt'] = a['MinionActiveSkillTypes']
            if a['WeaponRequirements'] is not None:
                x['wq'] = AW[a['WeaponRequirements']]['WieldableClasses'] or []
            if ge['CannotBeSupported']:
                x['cbs'] = 1
            # gem levels = the gem's own curve rows up to 20; a few gems start above 1 (fixed-level meta gems such as
            # Cast on Melee Kill 8): 'l0' = first level, arrays indexed from it
            keys = sorted(int(k) for k in (r or {}).get('req_by_level', {}) if int(k) <= GEM_LEVELS)
            if keys:
                assert keys == list(range(keys[0], keys[-1] + 1)), (x['n'], keys)
                if keys[0] != 1:
                    x['l0'] = keys[0]
                x['rq'] = [[r['req_by_level'][str(L)].get(a_, 0) for a_ in ('str', 'dex', 'int')] for L in keys]
                x['cl'] = [r['char_level_by_level'][str(L)] for L in keys]
            else:
                x['rq'], x['cl'] = [[0, 0, 0]], [g['MinLevelReq']]
        # art (gem_art.json paths; every live gem checked there)
        ik = None
        if kind == 's' and art.get('lineage_item'):
            ik = 'lin.' + art['lineage_item'].split('/')[-1].lower()
            icons.setdefault(ik, ('sprite', art['lineage_item']))
        elif kind == 's' and art.get('support'):
            ik = 'su.' + art['support'].split('/')[-1].lower().replace('.dds', '')
            icons.setdefault(ik, ('art', art['support']))
        elif art.get('skill'):
            ik = 'sk.' + art['skill'].split('/')[-1].lower().replace('.dds', '')
            icons.setdefault(ik, ('art', art['skill']))
        if ik:
            x['i'] = ik
        if art.get('item'):
            it = 'it.' + art['item'].split('/')[-1].lower().replace('.dds', '')
            items.setdefault(it, art['item'])
            x['it'] = it
        gems[row] = x
        l0 = x.get('l0', 1)
        tips[row] = tooltip(row, ge, kind, range(l0, l0 + len(x['cl'])))

    # ---- art sheets: skill / support icons (4K 88 px) + gem item art, shipped on first Skills visit
    icon_items = []
    for k, (how, p) in sorted(icons.items()):
        try:
            # 1x art (64 px): drawn at about 40 css px on the card, 4K would double the sheet (measured 4.0 MB)
            icon_items.append((k, B.sprite(p, k4=False) if how == 'sprite' else B.art2d(p, k4=False)))
        except (KeyError, FileNotFoundError) as err:
            sh.errors.append(f'gem icon missing: {p} ({err})')
    item_items = []
    for k, p in sorted(items.items()):
        try:
            item_items.append((k, B.art2d(p, k4=False)))
        except FileNotFoundError:
            sh.errors.append(f'gem item art missing: {p}')
    ic_rel, ic_frames = sh.sheet(icon_items, 'gems', 'icons', quality=84)
    def fit64(im):  # gem item art is drawn at socket size (about 45 css px): 64 px cells, Lanczos
        from PIL import Image
        return im.resize((64, round(64 * im.height / im.width)), Image.LANCZOS) if im.width > 64 else im
    it_rel, it_frames = sh.sheet(item_items, 'gems', 'items', quality=82, prep=fit64)
    panel_keys = ['SkillPanelExpandGem', 'SkillPanelExpandGemFill', 'SkillPanelCollapseGem', 'SkillPanelCollapseGemFill',
                  'SkillPanelExpandAscendancy', 'SkillPanelExpandSockets', 'SkillPanelCollapseAscendancy',
                  'SkillPanelSocketActiveExpandWhite', 'SkillPanelSocketActiveExpandGold', 'SkillPanelSocketActiveCollapseWhite',
                  'SkillPanelSocketSupportRed', 'SkillPanelSocketSupportGreen', 'SkillPanelSocketSupportBlue',
                  'SkillPanelSocketSupportWhite', 'SkillPanelGemSupportCollapseRed', 'SkillPanelGemSupportCollapseGreen',
                  'SkillPanelGemSupportCollapseBlue', 'SkillPanelGemSupportCollapseWhite', 'SkillPanelAscendancyIcon',
                  'SkillPanelItemIcon', 'SkillPanelAmountBg', 'SkillPanelBasicAttack', 'InfoArrow', 'InfoArrowHover']
    pa = [(k, B.sprite('Art/2DArt/UIImages/InGame/SkillPanel/' + k, k4=False)) for k in panel_keys]
    pa += [(k, B.sprite('Art/2DArt/UIImages/InGame/InventoryPanel/' + k, k4=False))
           for k in ('TabInventoryActive', 'TabInventoryInactive')]
    pa += [(f'hdr.Gem.{p}', B.sprite(f'Art/2DArt/UIImages/InGame/ItemsHeaderGem{p}', k4=False)) for p in ('Left', 'Middle', 'Right')]
    pa_rel, pa_frames = sh.sheet(pa, 'gems', 'panel', quality=90)
    # the panel itself (GEM-10): frame (title plaque + border, open middle) over the parchment backdrop (top / fill /
    # bottom pieces for any height); separate files, drawn as CSS backgrounds
    pbg = {}
    for k, name in (('SkillPanelFrame', 'frame'), ('SkillGemPanelBGTop', 'bg_top'), ('SkillGemPanelBGFill', 'bg_fill'),
                    ('SkillGemPanelBGBottom', 'bg_bottom')):
        dds, box = B.sprite('Art/2DArt/UIImages/InGame/SkillPanel/' + k)
        pbg[name] = sh.ship(dds, 'gems', 'panel_' + name, quality=85, box=box)
        pbg[name + '_wh'] = list(B.sprite('Art/2DArt/UIImages/InGame/SkillPanel/' + k, k4=False)[1])

    # granted skills on passive / ascendancy nodes (node 'gs' set in build_tree) must be shipped gems
    for nid, n in passive['nodes'].items():
        if 'gs' in n and n['gs'] not in gems:
            sh.errors.append(f'node {nid} grants gem row {n["gs"]} that is not shipped')

    # GEM-7 skill-name links in rendered text: names the extract's skill_refs.json matched only confidently (every text
    # occurrence flagged confident, one gem); exact table links (passive GrantedSkill) use node 'gs' instead
    refs_src = json.load(open(os.path.join(EX, 'data', 'skill_refs.json'), encoding='utf-8'))['text']
    by_name = {}
    for e in refs_src:
        by_name.setdefault(e['name'], []).append(e)
    refs = {}
    for nm, es in by_name.items():
        rows_ = {g for e in es for g in e['gems']}
        if all(e['confident'] for e in es) and len(rows_) == 1 and next(iter(rows_)) in gems and len(nm) > 3:
            refs[nm] = next(iter(rows_))
    # panel wording (ClientStrings); 'Buff Gems' is not in ClientStrings: taken from the user's in-game shot (provisional)
    txt = {'title': CS['SkillGemPanelTitle'], 'cap': CS['SupportGemCountString'].splitlines()[0],
           'level': CS['SkillGemPanelSkillGemEntryLevelLabel'], 'req': CS['ItemRequirementsLabel'].strip(),
           'tabs': ['Buff Gems', CS['SkillCraftingWindow'], CS['SupportCraftingWindow']]}
    meta = {'gems': gems, 'refs': refs, 'txt': txt, 'perSupport': per_support, 'kal': kal, 'grantedSockets': sockets_by_level,
            'families': {i: f['Text'] for i, f in enumerate(FAM)}, 'attrOpt': attr_opt,
            'art': {'icons': {'src': sh.ver(ic_rel), 'f': ic_frames}, 'items': {'src': sh.ver(it_rel), 'f': it_frames},
                    'panel': {'src': sh.ver(pa_rel), 'f': pa_frames}},
            'pbg': {k: (sh.ver(v) if isinstance(v, str) else [v[2] - v[0], v[3] - v[1]]) for k, v in pbg.items()}}
    os.makedirs(os.path.join(B.APP, 'data', 'gem'), exist_ok=True)
    for row, t in tips.items():
        with open(os.path.join(B.APP, 'data', 'gem', f'{row}.json'), 'w', encoding='utf-8') as f:
            json.dump(t, f, separators=(',', ':'), ensure_ascii=False)
    with open(os.path.join(B.APP, 'data', 'gems.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, separators=(',', ':'), ensure_ascii=False)
    print(f'gems: {len(gems)} ({sum(g["k"] == "s" for g in gems.values())} supports), {len(refs)} link names, {len(icon_items)} icons, '
          f'{len(item_items)} item arts, {len(tips)} tooltips')
    return [ic_rel, it_rel, pa_rel, *(v for v in pbg.values() if isinstance(v, str))]
