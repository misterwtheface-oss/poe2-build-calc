"""Build the app's runtime data + art from the PoE2 extract (never ships the extract itself: G-extract-not-in-app).

    python tools/build_data.py [--force]

Reads  ../_poe2_extract (psg tree graphs, PassiveSkills + art tables, stat descriptions, UI sprites, 2D art).
Writes data/passive.json, data/atlas.json, assets/tree/*.webp, data/provenance.json, assets/app/* + manifest.webmanifest
(install icons), then stamps ?v= (stamp_cache.py).

Ground truth (SPEC.md section 3):
- node position = group xy + orbit radius at angle 2*pi*orbitIndex/skillsPerOrbit[orbit], 0 = up, clockwise.
  Orbit radii from the client: float[9] at PathOfExileSteam.exe file offset 0x3b6c020 (82,164,334,488,657,839,250,1076,
  1320), directly before the skillsPerOrbit int[10] at 0x3b6c048 that matches the psg header. Checked here: every
  curved link's chord fits its orbit's diameter.
- frames per node kind: PassiveSkillTreeUIArt row (tree / ascendancy UIArt) -> PassiveSkillTreeNodeFrameArt
  Normal / CanAllocate / Active; PassiveSkills.NodeFrameArt overrides.
- ascendancy hub placement: Ascendancy.TreeRegionVector / TreeRegionAngle (polar, 0 = up, clockwise).
"""
import json
import math
import os
import re
import subprocess
import sys

from PIL import Image

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WS = os.path.dirname(APP)
EX = os.path.join(WS, '_poe2_extract')
sys.path.insert(0, os.path.join(WS, 'tools', 'app'))
from assets import Shipper  # noqa: E402

RAW = os.path.join(EX, 'assets', 'raw')
ORBIT_RADII = [0, 82, 164, 334, 488, 657, 839, 250, 1076, 1320]
EXE_RADII_OFFSET = 0x3b6c020
SPECIAL_ARC = 2147483647
FORCE = '--force' in sys.argv
# Stats shipped as numbers on passive nodes ('sv'), summed by TreeModel.statSums: Spirit total / reservation (extract
# 35_life_mana_es_w2 spirit, spirit_reservation; js/gems.js spirit()) and the character sheet (STA-1, js/sheet.js)
SPIRIT_STATS = {'base_spirit', 'spirit_+%', 'base_spirit_reservation_efficiency_+%', 'keystone_lord_of_the_wilds',
                'keystone_darkness', 'tactician_spirit_reservation_+%_final_for_permanent_buffs',
                *(f'reservation_efficiency_+%_of_{k}_skills' for k in ('herald', 'minion', 'meta', 'companion', 'non_minion'))}


_E = ('fire', 'cold', 'lightning')
SHEET_STATS = {
    # life / mana / energy shield (extract 35_life_mana_es_w2; Calc_MaximumLife 0x142658620, 0x142659810, 0x14265c740, 0x14265d410)
    'base_maximum_life', 'maximum_life_+%', 'maximum_life_mana_and_energy_shield_+%', 'maximum_life_+%_and_fire_resistance_-%',
    'keystone_giants_blood', 'strength_inherently_grants_accuracy_instead_of_life', 'gemling_double_basic_attribute_bonuses',
    'maximum_life_per_10_levels', 'X_life_per_4_dexterity', 'maximum_life_per_10_dexterity', 'x_to_maximum_life_per_2_intelligence',
    'maximum_life_per_10_intelligence', 'maximum_life_is_one', 'titan_maximum_life_+%_final',
    'maximum_life_+%_final_from_keystone_kulemaks_sovereignty', 'oracle_maximum_life_+%_final', 'vivisection_maximum_life_+%_final',
    'only_maximum_life_+%_final_not_affecting_thresholds',
    'base_maximum_mana', 'maximum_mana_+%', 'maximum_mana_+%_and_cold_resistance_-%', 'X_mana_per_4_strength',
    'dexterity_inherently_grants_mana_instead_of_accuracy', 'intelligence_inherently_grants_life_instead_of_mana',
    'infernal_flame_instead_of_mana_at_%_ratio',
    'base_maximum_energy_shield', 'maximum_energy_shield_+%', 'global_armour_evasion_energy_shield_+%',
    'maximum_energy_shield_+%_and_lightning_resistance_-%', 'base_total_maximum_energy_shield_+', 'maximum_energy_shield_is_zero',
    # armour / evasion (0x14273bcc0, 0x1427409a0)
    'base_evasion_rating', 'evasion_rating_+%', 'evasion_and_physical_damage_reduction_rating_+%', 'armour_and_evasion_rating_+',
    'base_total_evasion_+', 'evasion_rating_is_zero', 'base_physical_damage_reduction_rating', 'physical_damage_reduction_rating_+%',
    'base_total_armour_+',
    # resistances (extract 34_resist_mitigation_w2; 0x142733f50, 0x142733810, 0x142732ad0, 0x1427372c0)
    'elemental_damage_resistance_+%', 'base_resist_all_elements_%', 'resist_all_%', 'additional_maximum_all_resistances_%',
    'additional_maximum_all_elemental_resistances_%', 'keystone_prismatic_bulwark', 'keystone_divine_flesh',
    'base_chaos_damage_resistance_%', 'chaos_damage_resistance_+%', 'base_maximum_chaos_damage_resistance_%',
    'fire_and_cold_damage_resistance_%', 'fire_and_lightning_damage_resistance_%', 'cold_and_lightning_damage_resistance_%',
    'fire_and_chaos_damage_resistance_%', 'cold_and_chaos_damage_resistance_%', 'lightning_and_chaos_damage_resistance_%',
    *(f'base_{e}_damage_resistance_%' for e in _E), *(f'{e}_damage_resistance_+%' for e in _E),
    *(f'base_maximum_{e}_damage_resistance_%' for e in _E),
    # block (0x14264fa50), regeneration (0x142665df0, 0x1426696e0), movement (0x142656230), accuracy (0x14271ec40), ailment (0x142657690)
    'additional_block_%', 'shield_block_%', 'block_chance_+%', 'additional_maximum_block_%', 'keystone_versatile_combatant',
    'base_life_regeneration_rate_per_minute', 'life_regeneration_rate_per_minute_%', 'life_regeneration_rate_+%',
    'life_and_mana_regeneration_rate_+%', 'base_mana_regeneration_rate_per_minute', 'mana_regeneration_rate_per_minute_%',
    'mana_regeneration_rate_+%', 'keystone_kurgals_ambition', 'base_movement_velocity_+%', 'accuracy_rating', 'accuracy_rating_+%',
    'ailment_threshold_+', 'ailment_threshold_+%',
    # summed increases shown as they are (crit / speed chains not decoded; extract 32_crit_w2, 39_speed_w2)
    'damage_+%', 'spell_damage_+%', 'attack_damage_+%', 'physical_damage_+%', 'elemental_damage_+%', 'fire_damage_+%',
    'cold_damage_+%', 'lightning_damage_+%', 'chaos_damage_+%', 'melee_damage_+%', 'projectile_damage_+%', 'area_damage_+%',
    'minion_damage_+%', 'damage_over_time_+%', 'critical_strike_chance_+%', 'spell_critical_strike_chance_+%',
    'attack_critical_strike_chance_+%', 'base_critical_strike_multiplier_+', 'attack_speed_+%', 'base_cast_speed_+%',
    'attack_and_cast_speed_+%',
}
NODE_STATS = SPIRIT_STATS | SHEET_STATS


def table(name):
    with open(os.path.join(EX, 'data', 'tables', name + '.json'), encoding='utf-8') as f:
        d = json.load(f)
    return d['rows'] if isinstance(d, dict) else d


def check_exe_constants(spo):
    exe = os.path.join(EX, 'code', 'PathOfExileSteam.exe')
    if not os.path.exists(exe):
        return
    import struct
    with open(exe, 'rb') as f:
        f.seek(EXE_RADII_OFFSET)
        b = f.read(80)
    radii = struct.unpack('<9f', b[:36])
    counts = struct.unpack('<10i', b[40:80])
    assert [int(r) for r in radii] == ORBIT_RADII[1:], radii
    assert list(counts) == spo, counts


# ---------------------------------------------------------------- stat text
KEYWORDS = None


def keywords():
    """KeywordPopups rows with a definition: the terms the game underlines in tooltips and explains on hover"""
    global KEYWORDS
    if KEYWORDS is None:
        KEYWORDS = {r['Id']: r for r in table('KeywordPopups') if (r['Definition'] or '').strip() and r['Id'] != 'Test'}
    return KEYWORDS


def statdesc_module():
    """the extract's stat renderer, its line cleaner swapped for StatText.keep so keyword terms survive"""
    sys.path.insert(0, os.path.join(EX, 'sourcemap'))
    import statdesc
    statdesc.clean = lambda t: StatText.keep(t).replace('\\n', ' / ')  # the extract's line break -> ' / ' split
    return statdesc


def write_keywords():
    """data/keywords.json: every keyword term the shipped text marks, plus the terms their definitions mark in turn"""
    mark = re.compile(r'\[([A-Za-z][\w-]*)(?:\|[^\]"]+)?\]')
    gdir = os.path.join(APP, 'data', 'gem')
    files = [os.path.join(APP, 'data', k + '.json') for k in ('passive', 'atlas', 'gems', 'items')]
    files += [os.path.join(gdir, f) for f in os.listdir(gdir)]
    todo = set()
    for fn in files:
        todo.update(mark.findall(open(fn, encoding='utf-8').read()))
    kw, out = keywords(), {}
    items = set(mark.findall(open(files[3], encoding='utf-8').read())) & kw.keys()
    assert not [k for k in items if re.search(r'\d', k)], 'a digit in a marked id breaks modText roll interpolation'
    todo &= kw.keys()  # keep() marks only these; other brackets are names like '[DNT] ...'
    while todo:
        k = todo.pop()
        if k in out:
            continue
        d = kw[k]['Definition']
        for _ in range(4):  # nested <italic>{<rgb(..)>{text}} styling
            d = re.sub(r'<[^<>{}]*>\{([^{}]*)\}', r'\1', d)
        d = re.sub(r'<[^<>]*>|[{}]', '', d).replace('\r\n', '\n').strip()
        out[k] = [StatText.clean(kw[k]['Term']), StatText.keep(d)]
        todo.update(mark.findall(out[k][1]))
    with open(os.path.join(APP, 'data', 'keywords.json'), 'w', encoding='utf-8') as f:
        json.dump(dict(sorted(out.items())), f, separators=(',', ':'), ensure_ascii=False)
    print(f'keywords: {len(out)} terms')


class StatText:
    """passive / atlas stat lines from the decoded stat descriptions (reuses the extract's renderer logic)."""

    @staticmethod
    def clean(t):
        t = re.sub(r'<\w+>\{([^{}]*)\}', r'\1', t or '')  # game markup <i>{text} / <underline>{text}
        t = re.sub(r'\[([^\]|]+)\|([^\]]+)\]', r'\2', t)
        return re.sub(r'\[([^\]]+)\]', r'\1', t)

    @staticmethod
    def keep(t):
        """clean, but a [Id|text] term the game defines in KeywordPopups stays marked: the in-game hover term (KWD-1)"""
        kw = keywords()
        t = re.sub(r'<\w+>\{([^{}]*)\}', r'\1', t or '')
        return re.sub(r'\[([^\]|]+)(?:\|([^\]]+))?\]',
                      lambda m: (f'[{m[1]}|{m[2]}]' if m[2] and m[2] != m[1] else f'[{m[1]}]') if m[1] in kw else (m[2] or m[1]), t)

    def __init__(self, files):
        self.sd = statdesc_module()
        self.by_stat = {}
        for fn in files:
            with open(os.path.join(EX, 'data', 'statdesc', fn), encoding='utf-8') as f:
                for d in json.load(f)['descriptions']:
                    for s in d['stats']:
                        self.by_stat.setdefault(s, d)

    def lines(self, stats):
        r = self.sd.Renderer.__new__(self.sd.Renderer)
        r.by_stat = self.by_stat
        out = []
        for line in r.mod_lines([(s, v, v) for s, v in stats]):
            out.extend(x.strip() for x in line.split(' / ') if x.strip())
        return out


# ---------------------------------------------------------------- sprites
SPRITES = None


def sprite(key, k4=True):
    """UI sprite key ('Art/2DArt/UIImages/...') -> (dds path, box); the 4K variant when present."""
    global SPRITES
    if SPRITES is None:
        with open(os.path.join(EX, 'data', 'ui_sprites.json'), encoding='utf-8') as f:
            SPRITES = {k.lower(): v for k, v in json.load(f).items()}
    k = key.lower()
    if k4:
        parts = k.rsplit('/', 1)
        for cand in (parts[0] + '/4k/' + parts[1],):
            if cand in SPRITES:
                k = cand
                break
    s = SPRITES.get(k)
    if not s:
        raise KeyError('sprite missing: ' + key)
    return os.path.join(RAW, s['dds'].lower().replace('/', os.sep)), (s['x1'], s['y1'], s['x2'], s['y2'])


def art2d(path, k4=True):
    """'Art/2DArt/SkillIcons/passives/x.dds' -> raw dds path (4k variant when present)."""
    p = path.lower()
    if k4:
        d, f = p.rsplit('/', 1)
        q = os.path.join(RAW, (d + '/4k/' + f).replace('/', os.sep))
        if os.path.exists(q):
            return q
    q = os.path.join(RAW, p.replace('/', os.sep))
    if not os.path.exists(q):
        raise FileNotFoundError(path)
    return q


def circle_mask(im):
    """icons sit in round frames: anti-aliased circular alpha (4x supersampled mask, no filtering of the art)"""
    from PIL import ImageDraw
    w, h = im.size
    m = Image.new('L', (w * 4, h * 4), 0)
    ImageDraw.Draw(m).ellipse((0, 0, w * 4 - 1, h * 4 - 1), fill=255)
    m = m.resize((w, h), Image.LANCZOS)
    a = im.getchannel('A')
    from PIL import ImageChops
    im.putalpha(ImageChops.multiply(a, m))
    return im


# attribute stats -> [str, dex, int] positions (the inputs of Stat_Strength / Dexterity / Intelligence, extract 17)
_S, _D, _I = [0], [1], [2]
ATTR_FLAT = {'base_strength': _S, 'base_dexterity': _D, 'base_intelligence': _I, 'base_all_attributes': [0, 1, 2],
             'base_strength_and_dexterity': [0, 1], 'base_strength_and_intelligence': [0, 2],
             'base_dexterity_and_intelligence': [1, 2], 'additional_strength': _S, 'additional_dexterity': _D,
             'additional_intelligence': _I, 'additional_all_attributes': [0, 1, 2],
             'additional_strength_and_dexterity': [0, 1], 'additional_strength_and_intelligence': [0, 2],
             'additional_dexterity_and_intelligence': [1, 2]}
ATTR_PCT = {'strength_+%': _S, 'dexterity_+%': _D, 'intelligence_+%': _I, 'all_attributes_+%': [0, 1, 2],
            'strength_and_dexterity_+%': [0, 1], 'strength_and_intelligence_+%': [0, 2],
            'dexterity_and_intelligence_+%': [1, 2]}


# ---------------------------------------------------------------- tree build
def node_positions(psg):
    spo = psg['skillsPerOrbit']
    pos, info = {}, {}
    for gi, g in enumerate(psg['groups']):
        for n in g['nodes']:
            a = 2 * math.pi * n['orbitIndex'] / spo[n['orbit']]
            r = ORBIT_RADII[n['orbit']]
            pos[n['id']] = (g['x'] + r * math.sin(a), g['y'] - r * math.cos(a))
            info[n['id']] = (n, gi)
    return pos, info


def arc_sign_check(psg, pos, info):
    """curved links: the arc centre is on the side given by the sign; derive which side from same-orbit links."""
    votes = {1: 0, -1: 0}
    for nid, (n, gi) in info.items():
        g = psg['groups'][gi]
        for t, arc in n['connections']:
            if arc in (0, SPECIAL_ARC) or t not in info:
                continue
            tn, tg = info[t]
            if tg != gi or tn['orbit'] != n['orbit'] or abs(arc) != n['orbit']:
                continue
            (ax, ay), (bx, by) = pos[nid], pos[t]
            # cross of (b - a) x (centre - a): > 0 = centre to the left of a->b
            c = (bx - ax) * (g['y'] - ay) - (by - ay) * (g['x'] - ax)
            votes[1 if (c > 0) == (arc > 0) else -1] += 1
    return votes


def build_tree(kind, psg, P, stat_text, sh, icons, frames_needed):
    pos, info = node_positions(psg)
    byId = {r['Id']: r for r in P}
    A = table('Ascendancy')
    C = table('Characters')
    UI = table('PassiveSkillTreeUIArt')
    FR = table('PassiveSkillTreeNodeFrameArt')
    S = table('Stats')
    # granted skills: PassiveSkills.GrantedSkill -> SkillGems.BaseItemType -> BaseItemTypes.Name, worded as the game's
    # ClientStrings.ItemDisplayGrantedSkillNoScaling ('Grants Skill: {0}'), first line of the card (99 rows, 65 shipped)
    SG, BI = table('SkillGems'), table('BaseItemTypes')
    grant_fmt = next(c['Text'] for c in table('ClientStrings') if c['Id'] == 'ItemDisplayGrantedSkillNoScaling')
    grant_fmt = re.sub(r'<\w+>\{\{\{0\}\}\}', '{0}', grant_fmt)
    MG, MA = table('PassiveSkillMasteryGroups'), table('PassiveSkillTreeMasteryArt')
    nodes, edges, masteries, unlock_groups = {}, [], [], set()
    roots = set(psg['roots'])
    clean = StatText.clean
    # how an anointment-only node is obtained (D-014): BlightCraftingResults.PassiveSkill <- BlightCraftingRecipes
    # (three BlightCraftingItems -> BaseItemTypes.Name); Sinister sockets (PassiveJewelSlots.SinisterJewelSocket) come
    # from the unique jewel mod unique_jewel_grants_x_voices_jewel_sockets (Mods value range, stat description text)
    BI, BCI = table('BaseItemTypes'), table('BlightCraftingItems')
    res_recipe = {r['BlightCraftingResult']: r['BlightCraftingItems'] for r in table('BlightCraftingRecipes')}
    anoint_by = {}
    for r in table('BlightCraftingResults'):
        if r['PassiveSkill'] is not None and r['_index'] in res_recipe:
            seq = [BI[BCI[i]['BaseItemType']]['Name'] for i in res_recipe[r['_index']]]
            names = [(f'2 {x}' if seq.count(x) == 2 else f'3 {x}' if seq.count(x) == 3 else x) for x in dict.fromkeys(seq)]
            if len(names) == 1:
                names = ['', names[0]]
            anoint_by[r['PassiveSkill']] = 'Anoint with ' + (', '.join(names[:-1]) + ' and ' if names[0] else '') + names[-1]
    sinister = {s['Slot'] for s in table('PassiveJewelSlots') if s['SinisterJewelSocket']}
    vs = next(i for i, x in enumerate(S) if x['Id'] == 'unique_jewel_grants_x_voices_jewel_sockets')
    vals = [v for m in table('Mods') for k in range(1, 7) if m.get(f'Stat{k}') == vs for v in m[f'Stat{k}Value']]
    lo, hi = min(vals), max(vals)
    sinister_by = 'Granted by a unique jewel: ' + stat_text.lines([(S[vs]['Id'], hi)])[0].replace(str(hi), f'{lo} to {hi}', 1)
    quest = {}
    for q in table('PassiveSkillQuestStaticRewards'):
        quest.setdefault(q['PassiveSkill1'], []).append(q)

    def frame_set(row):
        if row is None:
            return None
        fr = FR[row]
        key = fr['Id']
        frames_needed[key] = (fr['Normal'], fr['CanAllocate'], fr['Active'])
        return key

    for nid, (n, gi) in info.items():
        r = byId.get(n['passive'])
        if r is None:
            raise KeyError(f'{kind}: node {nid} passive {n["passive"]} not in PassiveSkills')
        name = clean(r['Name'])
        asc = r['Ascendancy']
        hidden = 'DNT' in name or 'DNT' in r['FlavourText'] or (asc is not None and (A[asc]['Disabled'] or 'DNT' in A[asc]['Name']))
        # IsJustIcon rows ("<X> Mastery", no stats) are not nodes: the game draws no icon, no link, nothing to click
        # (D-010). Each one marks where its mastery's glow sits behind the group: MasteryGroup -> PassiveSkillMasteryGroups
        # .Art -> PassiveSkillTreeMasteryArt.ActiveEffectImage (D-011; official web tree renderMastery)
        if r['IsJustIcon']:
            if not hidden and r['MasteryGroup'] is not None:
                masteries.append((nid, gi, MA[MG[r['MasteryGroup']]['Art']]))
            continue
        if hidden:
            continue
        ui = UI[A[asc]['UIArt']] if asc is not None else UI[0 if kind == 'passive' else 4]
        if nid in roots:
            k = 'root'
        elif r['IsAscendancyStartingNode']:
            k = 'ascStart'
        elif r['IsKeystone']:
            k = 'keystone'
        elif r['IsJewelSocket']:
            k = 'jewel'
        elif r['IsNotable']:
            k = 'notable'
        else:
            k = 'small'
        frow = r['NodeFrameArt']
        if frow is None:
            frow = {'small': ui['PassiveFrame'], 'notable': ui['NotableFrame'], 'keystone': ui['KeystoneFrame'],
                    'jewel': ui['JewelFrame'], 'ascStart': ui['AscendancyStart']}.get(k)
            if r['IsMultipleChoice'] and ui['MultipleChoiceFrame'] is not None:
                frow = ui['MultipleChoiceFrame']
        stats = [(S[s]['Id'], r[f'Stat{i + 1}Value']) for i, s in enumerate(r['Stats'][:7])]
        lines = stat_text.lines(stats)
        if r['GrantedSkill'] is not None:
            lines.insert(0, grant_fmt.replace('{0}', BI[SG[r['GrantedSkill']]['BaseItemType']]['Name']))
        # attribute totals (TRE-11, D-027): flat / % attribute stats as numbers [str, dex, int] (extract 17, Stat_Strength)
        at, ap = [0, 0, 0], [0, 0, 0]
        for sid, v in stats:
            for key, idx in ATTR_FLAT.items():
                if sid == key:
                    for j in idx:
                        at[j] += v
            for key, idx in ATTR_PCT.items():
                if sid == key:
                    for j in idx:
                        ap[j] += v
        sv = {}
        for sid, v in stats:
            if sid in NODE_STATS:
                sv[sid] = sv.get(sid, 0) + v
        icon = r['Icon_DDSFile']
        ik = None
        qs = quest.get(r['_index'])
        if qs and qs[0]['_c6_string']:  # campaign bonus passives: icon from their quest reward row (BonusIcons)
            ik = 'bonus.' + qs[0]['_c6_string'].split('/')[-1].lower()
            if ik not in icons:
                icons[ik] = sprite(qs[0]['_c6_string'])
            icon = None
        if icon and k not in ('root',):
            ik = re.sub(r'\.dds$', '', icon.split('/')[-1].lower())
            if k == 'jewel':
                ik = None
            elif ik not in icons:
                try:
                    icons[ik] = art2d(icon)
                except FileNotFoundError:
                    sh.errors.append(f'icon missing: {icon} ({n["passive"]})')
                    ik = None
        e = {'x': round(pos[nid][0], 1), 'y': round(pos[nid][1], 1), 'k': k, 'n': name}
        if ik:
            e['i'] = ik
        f = frame_set(frow)
        if f:
            e['f'] = f
        if lines:
            e['s'] = lines
        if r['FlavourText']:
            e['ft'] = clean(r['FlavourText'])
        if qs:
            e['q'] = [clean(f"{q['_c2_string']}: {q['_c4_string']}") for q in qs]
        if asc is not None:
            e['a'] = A[asc]['Id']
        if r['IsAttribute']:
            e['attr'] = 1
        if any(at):
            e['at'] = at
        if any(ap):
            e['ap'] = ap
        if sv:
            e['sv'] = sv
        if r['GrantedSkill'] is not None and kind == 'passive':
            e['gs'] = r['GrantedSkill']
        if r['IsMultipleChoiceOption']:
            e['mco'] = 1
        if r['IsMultipleChoice']:
            e['mc'] = 1
        if r['SkillPointsGranted']:
            e['sp'] = r['SkillPointsGranted']
        if r['WeaponPointsGranted']:
            e['wp'] = r['WeaponPointsGranted']
        if r['IsFree']:
            e['free'] = 1
        if r['Characters'] and nid in roots:
            e['cls'] = [C[c]['Name'] for c in r['Characters']]
        if kind == 'atlas' and r['AtlasSubTree'] is not None:
            e['st'] = r['AtlasSubTree']
        if r['IsRootOfAtlasTree']:
            e['atlasRoot'] = 1
        # UnlockedBy = PassiveSkills rows that must ALL be allocated first (official web tree unlockConstraint.nodes.every);
        # VisibleForAscendancy (Oracle) = hidden until then (The Unseen Path); D-013
        if r['UnlockedBy']:
            e['ul'] = [P[u]['PassiveSkillGraphId'] for u in r['UnlockedBy']]
            e['uln'] = [clean(P[u]['Name']) for u in r['UnlockedBy']]
            unlock_groups.add(gi)
        if r['VisibleForAscendancy'] is not None:  # official tree hides these until unlocked; we dim them (D-015)
            e['hid'] = A[r['VisibleForAscendancy']]['Name']
        if r['IsAnointmentOnly']:
            e['anoint'] = 1
            how = anoint_by.get(r['_index']) or (sinister_by if r['_index'] in sinister else None)
            if how:
                e['ah'] = how
        nodes[nid] = e

    # link geometry = official web tree drawPathBetweenNodes, checked link by link against its tree data (D-016):
    # a designer arc value (radius index |arc|, sign -> centre side) is drawn as given, 1 (official orbit 0) and
    # SPECIAL_ARC are straight; only links with no value (0) on the same orbit of one group arc round the group centre.
    # Edge = [a, b] or [a, b, orbit, dcx, dcy] with the arc centre relative to a (ascendancy offsets move both ends)
    for nid, (n, gi) in info.items():
        for t, arc in n['connections']:
            if nid not in nodes or t not in nodes:
                continue
            tn, tg = info[t]
            (ax, ay), (bx, by) = pos[nid], pos[t]
            if arc == SPECIAL_ARC or abs(arc) == 1:
                edges.append([nid, t])
            elif arc == 0 and tg == gi and tn['orbit'] == n['orbit'] and n['orbit']:
                g = psg['groups'][gi]
                edges.append([nid, t, n['orbit'], round(g['x'] - ax, 2), round(g['y'] - ay, 2)])
            elif arc:
                r = ORBIT_RADII[abs(arc)]
                dx, dy = bx - ax, by - ay
                L = math.hypot(dx, dy)
                h = math.sqrt(max(0, r * r - L * L / 4)) * (1 if arc > 0 else -1)
                edges.append([nid, t, abs(arc), round(dx / 2 + h * dy / L, 2), round(dy / 2 - h * dx / L, 2)])
            else:
                edges.append([nid, t])
    # glow lights up when a notable / keystone of its group is allocated (official web tree recalculateMasteryAlpha)
    glows = []
    for nid, gi, art in masteries:
        if gi in unlock_groups:  # official render(): no mastery glow in a group holding locked nodes
            continue
        ids = [m for m, (_, g2) in info.items() if g2 == gi and m in nodes and nodes[m]['k'] in ('notable', 'keystone')]
        x, y = pos[nid]
        glows.append({'x': round(x, 1), 'y': round(y, 1), 'm': art['Id'], 'src': art['ActiveEffectImage'], 'ids': ids})
    return nodes, edges, pos, info, glows


def build_install():
    """Installability (PWA tier 2): home-screen icons from the game's own launcher icon (the 256 px PNG in the exe's
    RT_ICON resources, saved to the extract as assets/png/app/client_icon_256.png) on the app's dark field, plus the
    manifest. ../tools/app/pwa.py writes assets/app/*.png + manifest.webmanifest."""
    import io
    import pefile
    from pwa import write_install
    src = os.path.join(EX, 'assets', 'png', 'app', 'client_icon_256.png')
    if FORCE or not os.path.exists(src):
        pe = pefile.PE(os.path.join(EX, 'code', 'PathOfExileSteam.exe'), fast_load=True)
        pe.parse_data_directories(directories=[pefile.DIRECTORY_ENTRY['IMAGE_DIRECTORY_ENTRY_RESOURCE']])
        rt_icon = next(t for t in pe.DIRECTORY_ENTRY_RESOURCE.entries if t.id == 3)
        blobs = [pe.get_data(l.data.struct.OffsetToData, l.data.struct.Size)
                 for e in rt_icon.directory.entries for l in e.directory.entries]
        png = max((b for b in blobs if b[1:4] == b'PNG'), key=lambda b: Image.open(io.BytesIO(b)).width)
        os.makedirs(os.path.dirname(src), exist_ok=True)
        Image.open(io.BytesIO(png)).save(src)
    write_install(APP, src, {
        "name": "PoE2 Build Calc", "short_name": "PoE2 Calc",
        "description": "Plan Path of Exile 2 builds: passive and atlas trees, skill gems and items.",
        "background_color": "#0a0a0a", "theme_color": "#000000"}, field=(11, 9, 7))


def main():
    sh = Shipper(APP, EX, force=FORCE)
    P = table('PassiveSkills')
    A = table('Ascendancy')
    C = table('Characters')
    icons, frames_needed = {}, {}

    with open(os.path.join(EX, 'data', 'passive_tree.json'), encoding='utf-8') as f:
        psg = json.load(f)
    with open(os.path.join(EX, 'data', 'tree_atlasskillgraph.json'), encoding='utf-8') as f:
        apsg = json.load(f)
    check_exe_constants(psg['skillsPerOrbit'])

    out, glow_art, glow_size = {}, {}, {}
    for kind, g, sd in (('passive', psg, ['passive_skill_stat_descriptions.json', 'stat_descriptions.json']),
                        ('atlas', apsg, ['atlas_stat_descriptions.json', 'map_stat_descriptions.json',
                                         'stat_descriptions.json'])):
        nodes, edges, pos, info, glows = build_tree(kind, g, P, StatText(sd), sh, icons, frames_needed)
        votes = arc_sign_check(g, pos, info)
        bad = 0
        for a, b, *arc in edges:
            if arc:
                L = math.dist(pos[a], pos[b])
                if L > 2 * ORBIT_RADII[arc[0]] + 1:
                    bad += 1
        print(f'{kind}: {len(nodes)} nodes, {len(edges)} links, arc side votes {votes}, chord overflow {bad}')
        assert bad == 0
        # arcs are designer-set (any radius, either side); sign -> centre = mid + sign*h*(dy,-dx)/len, the side the
        # same-group same-orbit links agree with in the large majority (votes[-1]); DQ-2 checks it in game
        for gl in glows:
            key, src = 'm.' + gl['m'], gl.pop('src')
            if key not in glow_art:
                path, box = sprite(src, k4=False)
                glow_size[key] = [box[2] - box[0], box[3] - box[1]]
                # soft glow drawn at 20 % alpha until lit: half-size art (Lanczos), drawn at full size (D-011)
                glow_art[key] = sh.ship(path, 'tree', 'mastery_' + gl['m'].lower(), box=box, size=max(glow_size[key]) // 2, quality=80)
            gl['w'], gl['h'] = glow_size[key]
        out[kind] = {'nodes': nodes, 'edges': edges, 'glows': glows,
                     'radii': ORBIT_RADII, 'roots': [r for r in g['roots'] if r in nodes]}

    # classes + ascendancies that 1.0 ships (a class with no live ascendancy is not playable)
    asc_live = [a for a in A if not a['Disabled'] and 'DNT' not in a['Name']]
    classes = []
    for c in C:
        mine = [a for a in asc_live if a['Character'] == c['_index']]
        if not mine:
            continue
        root = next(int(k) for k, v in out['passive']['nodes'].items() if c['Name'] in v.get('cls', []))
        classes.append({'name': c['Name'], 'root': root, 'str': c['BaseStrength'], 'dex': c['BaseDexterity'],
                        'int': c['BaseIntelligence'], 'art': c['PassiveTreeImage'], 'startBg': c['SkillTreeBackground'],
                        'asc': [{'id': a['Id'], 'name': a['Name'], 'r': a['TreeRegionVector'], 'ang': a['TreeRegionAngle'],
                                 'art': a['PassiveTreeImage'], 'flavour': a['FlavourText'],
                                 # a variant ascendancy (Abyssal Lich) has no passives of its own: it uses its
                                 # BaseAscendancy's (Ascendancy.BaseAscendancy; PassiveSkills rows point at the base)
                                 **({'nodes': A[a['BaseAscendancy']]['Id']} if a['BaseAscendancy'] is not None else {})}
                                for a in mine]})
    out['passive']['classes'] = classes
    stat_ids = {r['Id'] for r in table('Stats')}
    for sid in sorted(NODE_STATS - stat_ids):
        sh.errors.append(f'node stat id not in Stats: {sid}')
    # quest point rewards (DQ-1: column meanings from the community schema, provisional)
    QSR, QF = table('QuestStaticRewards'), table('QuestFlags')
    live = [q for q in QSR if 'Test' not in QF[q['QuestFlag']]['Id']]
    out['passive']['questPassive'] = sum(q['_c7_i32'] for q in live)
    out['passive']['questWeapon'] = sum(q['WeaponPassives'] for q in live)
    out['passive']['ascPoints'] = 8

    # atlas subtrees
    ST = table('AtlasPassiveSkillSubTrees')
    out['atlas']['subtrees'] = [{'id': s['Id'], 'idx': s['_index'], 'root': next(
        (int(k) for k, v in out['atlas']['nodes'].items() if v.get('st') == s['_index'] and v['k'] == 'root'), None)}
        for s in ST]

    # ---- art: icons sheet, frames sheet, line profiles, backgrounds
    # icons: round-masked, one 4K sheet + a half-size first-view sheet sharing the frame table (kit Shipper.sheet)
    icon_items = sorted(icons.items())
    icon_rel, icon_frames = sh.sheet(icon_items, 'tree', 'icons', quality=88, prep=circle_mask)
    icon_lo_rel, _lo = sh.sheet(icon_items, 'tree', 'icons_lo', quality=88, prep=circle_mask, scale=0.5)
    fa = []
    frame_keys = {}
    for fid, (nrm, can, act) in sorted(frames_needed.items()):
        for state, key in (('n', nrm), ('c', can), ('a', act)):
            src, box = sprite(key)
            fa.append((f'{fid}.{state}', (src, box)))
            frame_keys[f'{fid}.{state}'] = key
    # class start backgrounds + glows
    for c in classes:
        src, box = sprite(c['startBg'])
        fa.append(('start.' + c['name'], (src, box)))
    for key in ('PassiveSkillScreenStartNodeBackgroundInactive', 'PassiveSkillScreenAllocatedGlow',
                'PassiveSkillScreenCanAllocateGlow', 'PassiveSkillScreenJewelSocketActive'):
        src, box = sprite('Art/2DArt/UIImages/InGame/' + key)
        fa.append((key, (src, box)))
    for h in ('Normal', 'Notable', 'Keystone', 'Ascendancy', 'Jewel'):
        for part in ('Left', 'Middle', 'Right'):
            src, box = sprite(f'Art/2DArt/UIImages/InGame/{h}PassiveHeader{part}', k4=False)
            fa.append((f'hdr.{h}.{part}', (src, box)))
    frame_rel, frame_frames = sh.sheet(fa, 'tree', 'frames', quality=92)

    # no passivetree_grid backdrop: the official web tree draws a plain background (user 2026-12-30, D-012)
    abg_src, abg_box = sprite('Art/2DArt/UIImages/InGame/AtlasScreen/AtlasPassiveBackground', k4=False)
    abg_rel = sh.ship(abg_src, 'tree', 'atlas_bg', box=abg_box, quality=80)
    art = dict(glow_art)
    src, box = sprite('Art/2DArt/UIImages/InGame/AtlasScreen/PrecursorTheme/AtlasMainTreeBG', k4=False)
    art['atlasMain'] = sh.ship(src, 'tree', 'atlas_main', box=box, quality=85)
    for st in ST:
        src, box = sprite(st['UI_Background'], k4=False)
        art['st.' + st['Id']] = sh.ship(src, 'tree', 'atlas_st_' + st['Id'].lower(), box=box, quality=85)
    for c in classes:
        art[c['name']] = sh.ship(art2d(c['art'], k4=False), 'tree', 'class_' + c['name'].lower(), quality=85)
        for a in c['asc']:
            art[a['id']] = sh.ship(art2d(a['art'], k4=False), 'tree', 'asc_' + a['id'].lower(), quality=85)

    # line colour profiles across the width of the game's line textures (normal / intermediate / active)
    lines = {}
    for tree, prefix in (('passive', 'PassiveSkillScreenLine'), ('atlas', 'PassiveSkillScreenLine')):
        prof = {}
        for state, suffix in (('n', 'Normal'), ('i', 'Intermediate'), ('a', 'Active')):
            src, box = sprite('Art/2DArt/UIImages/InGame/' + prefix + suffix, k4=False)
            im = Image.open(src).convert('RGBA').crop(box)
            cx = im.width // 2
            col = [im.getpixel((cx, y)) for y in range(im.height)]
            prof[state] = {'h': im.height, 'px': [list(p) for p in col]}
        lines[tree] = prof

    meta = {'icons': {'src': sh.ver(icon_rel), 'lo': sh.ver(icon_lo_rel), 'f': icon_frames},
            'frames': {'src': sh.ver(frame_rel), 'f': frame_frames, 'keys': frame_keys},
            'bg': {'atlas': sh.ver(abg_rel)},
            'art': {k: sh.ver(v) for k, v in art.items()}, 'lines': lines}
    os.makedirs(os.path.join(APP, 'data'), exist_ok=True)
    for kind in ('passive', 'atlas'):
        with open(os.path.join(APP, 'data', kind + '.json'), 'w', encoding='utf-8') as f:
            json.dump(out[kind], f, separators=(',', ':'), ensure_ascii=False)
    with open(os.path.join(APP, 'data', 'art.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, separators=(',', ':'), ensure_ascii=False)
    import build_gems
    gem_rels = build_gems.build(sys.modules[__name__], sh, out['passive'])
    import build_items
    with open(os.path.join(APP, 'data', 'gems.json'), encoding='utf-8') as f:
        shipped = {int(k) for k in json.load(f)['gems']}
    item_rels = build_items.build(sys.modules[__name__], sh, shipped)
    import build_gem_index
    build_gem_index.build(sys.modules[__name__])
    write_keywords()
    sh.check([icon_rel, icon_lo_rel, frame_rel, abg_rel, *art.values(), *gem_rels, *[r for r in item_rels if r]])
    sh.write_provenance()
    if sh.errors:
        print('\n'.join(sh.errors))
        sys.exit(1)
    # data fetches carry one ?v= over the three data files (index.html data-v), scripts / styles via stamp_cache.py
    import hashlib
    h = hashlib.md5(b''.join(open(os.path.join(APP, 'data', k + '.json'), 'rb').read() for k in ('passive', 'atlas', 'art', 'gems', 'items', 'gem_index', 'keywords'))).hexdigest()[:8]
    idx = os.path.join(APP, 'index.html')
    html = open(idx, encoding='utf-8', newline='').read()
    html = re.sub(r'data-v="[^"]*"', f'data-v="?v={h}"', html, count=1)
    open(idx, 'w', encoding='utf-8', newline='').write(html)
    build_install()
    subprocess.run([sys.executable, os.path.join(WS, 'tools', 'app', 'stamp_cache.py'), APP], check=True)
    print('ok:', {k: len(out[k]['nodes']) for k in out}, f'{len(icons)} icons, {len(frame_frames)} frames')


if __name__ == '__main__':
    main()
