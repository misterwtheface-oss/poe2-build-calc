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
            r.sd, r.by_stat = B.statdesc_module(), by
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

    # Command gems (Djinn, Squire) grant the generic ActiveSkill command_minion: their stat set's constant
    # command_minion_skill_index_offset = N picks the commanded skill, MonsterVarieties[minion].GrantedEffects[N]. No column
    # links the minion type to its monster row: the row whose effect N is named like the gem is the one (Djinn); the Squire's
    # monster row lists no skills, its effects follow the gem's effect id (CommandSquireLeapSlamPlayer -> LeapSlamSquire).
    MV = table('MonsterVarieties')
    ge_by_id = {g_['Id']: g_ for g_ in GR}

    # A summon gem's own command (GemEffects.AdditionalGrantedEffects, name=None: Navira's CommandWaterDjinnBubblePlayer) has no
    # offset stat: index 0 (stat default; the passive-granted commands of one Djinn take 1..3), on the monster whose effect
    # ids end with the command id's minion part (CommandWaterDjinnBubblePlayer -> WaterBubbleWaterDjinn).
    def command_target(ge, name):
        if ge['ActiveSkill'] is None or not (AS[ge['ActiveSkill']]['Id'] or '').startswith('command_minion'):
            return None
        s = GSS[ge['StatSet']]
        off = dict(zip((ST[i]['Id'] for i in s['ConstantStats']), s['ConstantStatsValues'])).get('command_minion_skill_index_offset')
        if name is None:
            mm = re.fullmatch(r'Command(\w+)Player', ge['Id'])
            if not mm:
                return None
            x, off, best = mm.group(1), off or 0, None
            keys = [x[:k] for k in range(6, len(x)) if x[k].isupper()]
            for mv in MV:
                ges = mv['GrantedEffects'] or []
                if off < len(ges) and GR[ges[off]]['ActiveSkill'] is not None:
                    k = max((k for k in keys if GR[ges[off]]['Id'].endswith(k)), key=len, default=None)
                    if k and (best is None or len(k) > best[0]):
                        best = (len(k), GR[ges[off]])
            return best and best[1]
        if off is None:
            return None
        for mv in MV:
            ges = mv['GrantedEffects'] or []
            if off < len(ges):
                t = GR[ges[off]]
                if t['ActiveSkill'] is not None and AS[t['ActiveSkill']]['DisplayedName'] == name:
                    return t
        mm = re.fullmatch(r'Command([A-Z][a-z]+)(\w+)Player', ge['Id'])
        return ge_by_id.get(mm.group(2) + mm.group(1)) if mm else None

    def effect_lines(ge, L, a=None):
        # stat lines per stat set of one granted effect at level L (no row at L: level 1, as the commanded minion skills)
        a = a or (AS[ge['ActiveSkill']] if ge['ActiveSkill'] is not None else None)
        base_sd = a['StatDescription'] if a else 'Data/StatDescriptions/gem_stat_descriptions.csd'
        out = []
        for k, ss in enumerate([ge['StatSet']] + list(ge['AdditionalStatSets'] or [])):
            path = base_sd.replace('statset_0', f'statset_{k}') if a else base_sd
            stats, r = set_stats(ss, L)
            if r is None and L != 1:
                stats, r = set_stats(ss, 1)
            lines = renderer([path, 'Data/StatDescriptions/skill_stat_descriptions.csd',
                              'Data/StatDescriptions/gem_stat_descriptions.csd']).lines(stats)
            if r and r['SpellCritChance']:
                lines.insert(0, f"Critical Hit Chance: {num(r['SpellCritChance'] / 100)}%")
            lab = LBL[GSS[ss]['Label']] if GSS[ss]['Label'] is not None else None
            out.append((k, r, lab, lines))
        return out

    # another skill shown inside a gem's tooltip: [label, stat lines, description] (description on its first block only)
    def sub_blocks(t, L, label):
        out, d = [], AS[t['ActiveSkill']]['Description']
        for k, r, lab, lines in effect_lines(t, L):
            if lab is not None and not lab['Show']:
                continue
            if lines or (not out and d):
                out.append([lab['Text'] if (lab and k) else label, lines])
        if out and d:
            out[0].append(B.StatText.keep(d))
        return out

    # minion skills a gem's text names (MonsterVarieties.GrantedEffects, no gem of their own): after "Trigger(s)" or as a
    # possessive name ("Ruzhan's Zealotry"); a player skill named there stays out (Poison Spores' text names Toxic Pustule,
    # its granted effect is Poison Pustule), as do bare names (Dash, Slam)
    gem_names = {BIT[g_['BaseItemType']]['Name'] for g_ in SG if g_['BaseItemType'] is not None}
    trig_ge = {}
    for mv in MV:
        for i in mv['GrantedEffects'] or []:
            a_ = GR[i]['ActiveSkill']
            n_ = AS[a_]['DisplayedName'] if a_ is not None else None
            if n_ and n_ not in gem_names:
                trig_ge.setdefault(n_, GR[i])

    def triggered(text):
        text = re.sub(r'\[(?:[^|\]]*\|)?([^\]]*)\]', r'\1', text)
        out = [m.group(1) for m in re.finditer(r"[Tt]rigger(?:s|ed)? ([A-Z][\w']*(?: (?:of |the )?[A-Z][\w']*)*)", text)]
        return out + [n_ for n_ in trig_ge if "'" in n_ and re.search(r'\b' + re.escape(n_) + r'\b', text)]

    def tooltip(row, ge, kind, level_range):
        name = BIT[SG[row]['BaseItemType']]['Name']
        sge = command_target(ge, name) or ge  # the effect whose description and stat lines the tooltip shows
        a = AS[sge['ActiveSkill']] if sge['ActiveSkill'] is not None else None
        tip = {'lv': {}}
        if a and a['Description']:
            tip['d'] = B.StatText.keep(a['Description'])
        e = GE[SG[row]['GemEffects'][0]]
        if kind == 's' and e['SupportText']:
            tip['d'] = B.StatText.keep(e['SupportText'])
        # extra effects the gem grants (the trap a trap skill throws, a banner's aura, a triggered support's skill): their
        # stat lines follow as blocks under their own name; their description fills an empty one
        extra = [GR[i] for i in (e['AdditionalGrantedEffects'] or []) if GR[i]['ActiveSkill'] is not None]
        # a summon gem's own command, shown as the commanded skill ("Command: Navira's Embrace")
        extra = [(x_, command_target(x_, None)) for x_ in extra]
        if 'd' not in tip:
            for x_, t_ in extra:
                if t_ is None and AS[x_['ActiveSkill']]['Description']:
                    tip['d'] = B.StatText.keep(AS[x_['ActiveSkill']]['Description'])
                    break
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
            for k, r, lab, lines in effect_lines(sge, L, a):
                if r and r['BaseMultiplier'] and kind != 's':
                    head.append([CS['ItemDisplaySkillGemAttackDamageEffectiveness'], f"{num(100 + r['BaseMultiplier'] / 100)}%"])
                if lab is not None and not lab['Show']:
                    continue
                if lines:
                    blocks.append([lab['Text'] if (lab and k) else '', lines])
            for x_, t_ in extra:
                xn = AS[x_['ActiveSkill']]['DisplayedName']
                if t_ is not None:
                    blocks += sub_blocks(t_, L, xn.replace('{0}', AS[t_['ActiveSkill']]['DisplayedName']).strip())
                    continue
                for k, r, lab, lines in effect_lines(x_, L):
                    if lines and not (lab is not None and not lab['Show']):
                        blocks.append([lab['Text'] if (lab and k) else (xn if xn != name else ''), lines])
            # a skill the gem's text says it triggers ("Triggers Navira's Calming when ..."), when it is no gem of its own
            # and not shown yet: that ActiveSkill's effect (one a monster lists first: the minion's own copy)
            shown = {b[0] for b in blocks} | {name}
            for n_ in triggered(' '.join(l for b in blocks for l in b[1])):
                if n_ not in shown and n_ in trig_ge:
                    shown.add(n_)
                    blocks += sub_blocks(trig_ge[n_], L, n_)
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
            pl1 = gepl.get((ge['_index'], 1)) or {}
            if pl1.get('ReservationMultiplier', 100) != 100:
                x['rm'] = pl1['ReservationMultiplier']  # Spirit reservation multiplier % (35_life_mana_es_w2 spirit_reservation)
            if pl1.get('Reservation'):
                x['rs'] = [pl1['Reservation']]  # a support that reserves Spirit itself (Precision, Clarity, ...)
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
            # flat Spirit reserved per level (GrantedEffectsPerLevel.Reservation), arrays indexed from l0 like rq
            rs = [(gepl.get((ge['_index'], L)) or {}).get('Reservation') or 0 for L in (keys or [1])]
            if any(rs):
                x['rs'] = rs
        # art (gem_art.json paths; every live gem checked there)
        ik = None
        if kind == 's' and art.get('lineage_item'):
            ik = 'lin.' + art['lineage_item'].split('/')[-1].lower()
            icons.setdefault(ik, ('sprite', art['lineage_item']))
        elif kind == 's' and art.get('support'):
            ik = 'su.' + art['support'].split('/')[-1].lower().replace('.dds', '')
            icons.setdefault(ik, ('art', art['support']))
        elif art.get('skill'):
            real = command_target(ge, x['n'])  # command gems: the commanded skill's icon (gem_art has the generic one)
            path = AS[real['ActiveSkill']]['Icon_DDSFile'] if real and AS[real['ActiveSkill']]['Icon_DDSFile'] else art['skill']
            ik = 'sk.' + path.split('/')[-1].lower().replace('.dds', '')
            icons.setdefault(ik, ('art', path))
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
                  'SkillPanelItemIcon', 'InfoArrow', 'InfoArrowHover']
    pa = [(k, B.sprite('Art/2DArt/UIImages/InGame/SkillPanel/' + k, k4=False)) for k in panel_keys]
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
    # panel wording (ClientStrings)
    txt = {'title': CS['SkillGemPanelTitle'], 'cap': CS['SupportGemCountString'].splitlines()[0],
           'level': CS['SkillGemPanelSkillGemEntryLevelLabel'], 'req': CS['ItemRequirementsLabel'].strip()}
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
