"""Equipment data + art for the Equipment screen (PRD EQP-1..10, SPEC section 6). Called by build_data.py.

Writes data/items.json (slots, bases, affix pools, affixes, uniques, augments, panel art frames) and assets/items/*.webp
(one item picture each, fetched when shown). Sources, all in ../_poe2_extract:
- bases: BaseItemTypes of the classes Orb of Chance accepts (Chanceableitemclasses = the 1.0 equipment classes), slot =
  the template's Mods.inventory_type (data/ot/it_resolved.json), sockets = template Sockets.socket_info (largest count;
  a "0:.." list = no natural socket), quality cap = template Quality.max_quality; WeaponTypes / ArmourTypes /
  ShieldTypes / ItemSpirit / Flasks / AttributeRequirements / ItemInherentSkills 1:1 side tables.
- affix pool per base (extract 01 § Mods): Mods with the base's ModDomain, GenerationType 1 / 2, and the first
  SpawnWeight tag the base carries (BaseItemTypes.Tags + template Base.tag + "default") with a non-zero value.
- uniques: data/unique_mods.json (links from the wiki, values from Mods; D-030).
- augments: SoulCores + SoulCoreStats per SoulCoreStatCategories target (ItemClassFlag 8 = the class list, else the
  ItemClasses flag), SoulCoreLimits.
- text: the game's stat descriptions (sourcemap/statdesc.py renderer), each affix rendered at its minimum and maximum
  roll; js/items.js interpolates the numbers between the two (handlers are linear).
- item properties and level requirement follow the client code (SPEC section 6, extract 01 § Item properties).
"""
import json
import os
import re
import sys

ATTR_NAMES = {}  # filled from build_data.ATTR_FLAT / ATTR_PCT


def build(B, sh, gems_shipped):
    EX, table = B.EX, B.table
    BIT, IC, MODS, ST, TAGS = (table(t) for t in ('BaseItemTypes', 'ItemClasses', 'Mods', 'Stats', 'Tags'))
    IVI, WT, AT, SHT = (table(t) for t in ('ItemVisualIdentity', 'WeaponTypes', 'ArmourTypes', 'ShieldTypes'))
    SPI, FL, AR, IIS = (table(t) for t in ('ItemSpirit', 'Flasks', 'AttributeRequirements', 'ItemInherentSkills'))
    SC, SCT, SCL, SCC, SCS = (table(t) for t in ('SoulCores', 'SoulCoreTypes', 'SoulCoreLimits', 'SoulCoreStatCategories',
                                                 'SoulCoreStats'))
    MGS, RAR, FT, GC = table('ModGrantedSkills'), table('Rarity'), table('ItemFrameType'), table('GameConstants')
    it = json.load(open(os.path.join(EX, 'data', 'ot', 'it_resolved.json'), encoding='utf-8'))
    uniq = json.load(open(os.path.join(EX, 'data', 'unique_mods.json'), encoding='utf-8'))['uniques']
    CS = {c['Id']: c['Text'] for c in table('ClientStrings')}
    sys.path.insert(0, os.path.join(EX, 'sourcemap'))
    from statdesc import Renderer
    R = Renderer()
    clean = B.StatText.clean
    sid = lambda r: ST[r]['Id']

    def lines(stats):
        out = []
        for l in R.mod_lines(stats):
            out.extend(clean(x).strip() for x in l.split(' / ') if x.strip())
        return out

    def R_norm(t):
        return re.sub(r'\s+', ' ', re.sub(r'\([^)]*\)|[-+\d.%]+', '#', t)).strip().lower()

    live_cls = {r['ItemClass'] for r in table('Chanceableitemclasses')}
    live_cls.discard(next(i for i, c in enumerate(IC) if c['Id'] == 'TowerAugmentation'))

    def tmpl(b):
        return it.get((b['InheritsFrom'] or '').lower() + '.it', {}).get('blocks', {})

    # ---- bases
    by_base = lambda t: {r['BaseItemType']: r for r in t}
    wt, at, sht, spi, fl, ar = (by_base(t) for t in (WT, AT, SHT, SPI, FL, AR))
    iis = by_base(IIS)
    classes, bases, pools, pool_key, used_mods = {}, {}, {}, {}, set()
    prefsuf = [m for m in MODS if m['GenerationType'] in (1, 2) and m['Domain'] in (1, 2)]
    for row, b in enumerate(BIT):
        if b['ItemClass'] not in live_cls or not b.get('Name') or '[' in b['Name'] or b['ModDomain'] not in (1, 2):
            continue
        t = tmpl(b)
        inv = t.get('Mods', {}).get('inventory_type')
        if not inv:
            continue
        c = IC[b['ItemClass']]
        cid = c['Id']
        if cid not in classes:
            fl_ = c.get('ItemClassFlags') or []
            classes[cid] = {'n': c['Name'], 'inv': inv, 'f': fl_}
        si = t.get('Sockets', {}).get('socket_info', '')
        counts = [int(x.split(':')[0]) for x in si.split()] if si else []
        socks = 0 if not counts or counts[0] == 0 else max(counts)
        art = IVI[b['ItemVisualIdentity']]['DDSFile'] if b['ItemVisualIdentity'] is not None else None
        ttag = t.get('Base', {}).get('tag', [])
        tags = {TAGS[x]['Id'] for x in b['Tags']} | set(ttag if isinstance(ttag, list) else [ttag]) | {'default'}
        key = (b['ModDomain'], tuple(sorted(tags)))
        if key not in pool_key:
            ids = []
            for m in prefsuf:
                if m['Domain'] != b['ModDomain']:
                    continue
                for tg, w in zip(m['SpawnWeight_Tags'], m['SpawnWeight_Values']):
                    if TAGS[tg]['Id'] in tags:
                        if w:
                            ids.append(m['_index'])
                        break
            pool_key[key] = len(pools)
            pools[len(pools)] = ids
            used_mods.update(ids)
        x = {'n': b['Name'], 'c': cid, 'w': b['Width'], 'h': b['Height'], 'lv': b['DropLevel'], 'p': pool_key[key],
             'imp': b['Implicit_Mods'], 'so': socks, 'q': t.get('Quality', {}).get('max_quality', 0)}
        used_mods.update(b['Implicit_Mods'])
        if row in ar:
            r = ar[row]
            if r['ReqStr'] or r['ReqDex'] or r['ReqInt']:
                x['rq'] = [r['ReqStr'], r['ReqDex'], r['ReqInt']]
        if row in wt:
            r = wt[row]
            x['wp'] = [r['DamageMin'], r['DamageMax'], r['CritChance'], r['Speed'], r['RangeMax'], r['ReloadTime']]
        if row in at:
            r = at[row]
            if r['Armour'] or r['Evasion'] or r['EnergyShield'] or r['Ward'] or r['IncreasedMovementSpeed']:
                x['ar'] = [r['Armour'], r['Evasion'], r['EnergyShield'], r['Ward'], r['IncreasedMovementSpeed']]
        if row in sht:
            x['bl'] = sht[row]['Block']
        if row in spi:
            x['sp'] = spi[row]['SpiritGranted']
        if row in fl:
            r = fl[row]
            x['fl'] = [r['Type'], r['LifePerUse'], r['ManaPerUse'], r['RecoveryTime']]
        if row in iis:
            x['sk'] = [g for g in iis[row]['SkillsGranted'] if g in gems_shipped]
            for g in iis[row]['SkillsGranted']:
                if g not in gems_shipped:
                    sh.errors.append(f'base {b["Name"]} grants gem row {g} that is not shipped')
        if art:
            x['a'] = art
        bases[row] = x

    # ---- uniques (D-030): base + mods, values from Mods
    uniques = {}
    for name, u in uniq.items():
        if not u['in_game'] or u['removed'] or u['base'] not in bases:
            continue
        # the wiki lists the base's implicit among the unique's lines: it is already on the base (imp), skip it
        bimp = set(bases[u['base']]['imp'])
        imp_txt = {R_norm(l) for r in bimp for l in lines([(sid(MODS[r][f'Stat{i}']), *MODS[r][f'Stat{i}Value'])
                                                             for i in range(1, 9) if MODS[r].get(f'Stat{i}') is not None])}
        x = {'b': u['base'], 'm': [m['mod'] for m in u['mods'] if not (m['imp'] and m['mod'] in bimp)]}
        tx = [clean(t) for t in u['text_only'] if R_norm(clean(t)) not in imp_txt]
        if tx:
            x['tx'] = tx
        if u.get('sockets'):
            x['fs'] = [u['sockets']['count'], u['sockets']['kind']]
        if u.get('art'):
            x['a'] = u['art']
        uniques[name] = x
        used_mods.update(x['m'])

    # ---- affixes
    mgs = {}
    for r in MGS:
        mgs.setdefault(r['Mod'], []).append(r['Skill'])
    attr_flat, attr_pct = B.ATTR_FLAT, B.ATTR_PCT
    mods, no_text = {}, 0
    for row in sorted(used_mods):
        m = MODS[row]
        st = [(sid(m[f'Stat{i}']), m[f'Stat{i}Value'][0], m[f'Stat{i}Value'][1]) for i in range(1, 9)
              if m.get(f'Stat{i}') is not None and m.get(f'Stat{i}Value')]
        lo = lines([(s, a, a) for s, a, _ in st])
        hi = lines([(s, b_, b_) for s, _, b_ in st])
        rg = lines(st)
        if not rg and st:
            no_text += 1
        x = {'id': m['Id'], 'g': m['GenerationType'], 'lv': m['Level'], 'f': m['Families'], 't': [list(s) for s in st]}
        if m.get('Name'):
            x['n'] = m['Name']
        if rg:
            x['lo'], x['hi'] = lo, hi
            if rg != lo:
                x['rg'] = rg
        if row in mgs:
            x['sk'] = [g for g in mgs[row] if g in gems_shipped]
        mods[row] = x

    # ---- augments (runes, soul cores, idols ...)
    cats = {}
    for i, c in enumerate(SCC):
        cls = [IC[k]['Id'] for k in c['TargetItemClasses']] if c['ItemClassFlag'] == 8 else \
            [cid for cid, v in classes.items() if c['ItemClassFlag'] in v['f']]
        cats[i] = {'n': c['Display'] or c['Id'], 'c': cls}
    augments = {}
    for s in SCS:
        core = SC[s['SoulCore']]
        b = BIT[core['BaseItemType']]
        if not b.get('Name') or '[' in b['Name']:
            continue
        row = core['BaseItemType']
        a = augments.get(row)
        if a is None:
            art = IVI[b['ItemVisualIdentity']]['DDSFile'] if b['ItemVisualIdentity'] is not None else None
            a = augments[row] = {'n': b['Name'], 'k': clean(SCT[core['Type']]['Name']) if core['Type'] is not None else '',
                                 'lv': core['RequiredLevel'], 'u': core['CanSocketInUniqueItems'],
                                 'j': core['CanSocketInJewellery'], 'by': {}}
            if core['Limit'] is not None:
                lim = SCL[core['Limit']]
                a['lim'] = [core['Limit'], lim['Limit'], clean(lim['Text'].replace('{0}', '').strip())]
            if art:
                a['a'] = art
        st = [[sid(k), v] for k, v in zip(s['Stats'], s['StatsValues'])]
        bo = [[sid(k), v] for k, v in zip(s['BondedStats'], s['BondedStatsValues'])]
        e = {'t': st, 'tx': lines([(k, v, v) for k, v in st])}
        if bo:
            e['bt'], e['btx'] = bo, lines([(k, v, v) for k, v in bo])
        a['by'][s['StatCategory']] = e
    augments = {k: v for k, v in augments.items() if v['by']}

    # ---- slots: the game's paper doll (ItemBoxPaperDollInventoryLayout, 78 px cells) + flasks / charms below
    INV = table('Inventories')
    doll = {INV[r['Inventory']]['Id']: [r['X'], r['Y'], r['Width'], r['Height']] for r in table('ItemBoxPaperDollInventoryLayout')}
    slot_inv = {'Weapon1': 'Weapon', 'Offhand1': 'Offhand', 'Helm1': 'Helm', 'BodyArmour1': 'BodyArmour', 'Amulet1': 'Amulet',
                'Ring1': 'Ring', 'Ring2': 'Ring', 'Gloves1': 'Gloves', 'Boots1': 'Boots', 'Belt1': 'Belt'}
    for k in slot_inv:
        assert k in doll, k
    cell = table('ItemBoxPaperDollInventoryLayout')[0]['CellSize']

    # ---- rule constants from the game (provenance: SPEC section 6)
    rar = {r['Id']: [r['MaxPrefix'], r['MaxSuffix']] for r in RAR}
    frac = next(g for g in GC if g['Id'] == 'FracturedModLevelRequirementMultiplier')
    frames = {}
    for f in FT[:4]:
        frames[f['Id']] = {'col': f['Color'], 'hdr': f['HeaderDouble'], 'sep': f['Separator']}

    # ---- art: item pictures (one file each, 64 px per inventory cell), panel sprites in one sheet
    pics, missing = {}, []

    def pic(dds, key, w, h):
        if not dds:
            return None
        src = os.path.join('assets', 'png', dds.lower().replace('.dds', '.png'))
        if not os.path.isfile(os.path.join(EX, src)):
            missing.append(dds)
            return None
        if key not in pics:
            # flask art is a strip of three fill states (empty, half, full) side by side: ship the full one
            from PIL import Image
            with Image.open(os.path.join(EX, src)) as im:
                iw, ih = im.size
            box = (iw * 2 // 3, 0, iw, ih) if iw * h > 2 * ih * w else None
            pics[key] = sh.ship(src, 'items', key, size=64 * max(w, h), quality=82, box=box)
        return sh.ver(pics[key]) if pics[key] else None

    def art_key(dds):
        return re.sub(r'[^a-z0-9]+', '_', os.path.splitext(dds.lower().replace('art/2ditems/', ''))[0]).strip('_')

    for x in bases.values():
        a = x.pop('a', None)
        if a:
            x['i'] = pic(a, art_key(a), x['w'], x['h'])
    for name, x in uniques.items():
        a = x.pop('a', None)
        b = bases[x['b']]
        if a:
            x['i'] = pic(a, art_key(a), b['w'], b['h'])
    for x in augments.values():
        a = x.pop('a', None)
        if a:
            x['i'] = pic(a, art_key(a), 1, 1)
    for d in missing:
        sh.errors.append(f'item art missing: {d}')

    ui = 'Art/2DArt/UIImages/InGame/'
    panel = []
    for rid, f in frames.items():
        for part in ('Left', 'Middle', 'Right'):
            panel.append((f'hdr.{rid}.{part}', B.sprite(ui + f['hdr'] + part, k4=False)))
        panel.append((f'sep.{rid}', B.sprite(f['sep'], k4=False)))
    for k in ('InventoryPanel/InventoryPanelWeaponSwap1Active', 'InventoryPanel/InventoryPanelWeaponSwap1Inactive',
              'InventoryPanel/InventoryPanelWeaponSwap2Active', 'InventoryPanel/InventoryPanelWeaponSwap2Inactive',
              'InventoryPanel/TabInventoryActive', 'InventoryPanel/TabInventoryInactive'):
        panel.append((k.split('/')[-1], B.sprite(ui + k, k4=False)))
    # flask + charm frames of the inventory panel (4K art, drawn at their 1x size)
    for k in ('InventoryPanelPotionLifeLeft', 'InventoryPanelPotionManaRight', 'InventoryPanelCharmSlots3x1', 'InventoryPanelCharmBlocker'):
        panel.append((k, B.sprite(ui + 'InventoryPanel/' + k)))
    pa_rel, pa_frames = sh.sheet(panel, 'items', 'panel', quality=90)
    # the inventory panel backdrop (statues + the ten slot frames baked in), 4K; its 1x box is what the layout uses
    bg_dds, bg_box = B.sprite(ui + 'InventoryPanel/InventoryPanelUpperBackground')
    bg1 = B.sprite(ui + 'InventoryPanel/InventoryPanelUpperBackground', k4=False)[1]
    bg_rel = sh.ship(bg_dds, 'items', 'inventory_bg', quality=82, box=bg_box)

    lab = {'phys': 'ItemDisplayWeaponPhysicalDamage', 'fire': 'ItemDisplayWeaponFireDamage', 'cold': 'ItemDisplayWeaponColdDamage',
           'lightning': 'ItemDisplayWeaponLightningDamage', 'chaos': 'ItemDisplayWeaponChaosDamage',
           'crit': 'ItemDisplayWeaponCriticalStrikeChance', 'aps': 'ItemDisplayWeaponAttacksPerSecond',
           'reload': 'ItemDisplayWeaponReloadTime', 'range': 'ItemDisplayWeaponRange', 'block': 'ItemDisplayShieldBlockChance',
           'armour': 'ItemDisplayArmourArmour', 'evasion': 'ItemDisplayArmourEvasionRating', 'es': 'ItemDisplayArmourEnergyShield',
           'spirit': 'ItemDisplaySpiritValue', 'charms': 'ItemDisplayBeltCharmSlots', 'quality': 'SortMethodQuality',
           'ilvl': 'ItemDisplayStringItemLevel', 'sockets': 'ItemDisplayStringSockets', 'bonded': 'ItemDisplayShamanOnly',
           'grants': 'ItemDisplayGrantedSkill', 'req': 'ItemRequirementsLabel', 'Normal': 'ItemDisplayStringNormal',
           'Magic': 'ItemDisplayStringMagic', 'Rare': 'ItemDisplayStringRare', 'Unique': 'ItemDisplayStringUnique'}
    txt = {k: clean(CS[v]).strip() for k, v in lab.items()}
    meta = {'classes': classes, 'bases': bases, 'pools': pools, 'mods': mods, 'uniques': uniques, 'augments': augments,
            'cats': cats, 'slots': {k: {'inv': v, 'r': doll[k]} for k, v in slot_inv.items()}, 'cell': cell,
            'rarity': rar, 'frames': frames, 'fracLv': [frac['Value'], frac['Divisor']],
            'attr': {'flat': attr_flat, 'pct': attr_pct}, 'txt': txt,
            'art': {'panel': {'src': sh.ver(pa_rel), 'f': pa_frames},
                    'bg': {'src': sh.ver(bg_rel), 'w': bg1[2] - bg1[0], 'h': bg1[3] - bg1[1]}}}
    with open(os.path.join(B.APP, 'data', 'items.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, separators=(',', ':'), ensure_ascii=False)
    print(f'items: {len(bases)} bases in {len(classes)} classes, {len(pools)} affix pools, {len(mods)} affixes '
          f'({no_text} without text), {len(uniques)} uniques, {len(augments)} augments, {len(pics)} pictures')
    return [pa_rel, bg_rel, *pics.values()]
