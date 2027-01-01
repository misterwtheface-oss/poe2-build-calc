/* Character sheet (STA-1, D-048): the game's character panel values from class, level, attributes and summed stats,
   each formula as the client computes it (extract code/stat_formulas + procedural 34 / 35 / 38 / 39; SPEC section 7). */
(function (root) {
  'use strict';
  const R = f => (f >= 0 ? Math.trunc(f + 0.5) : Math.trunc(f - 0.5)); // round half away from zero
  const M = p => Math.max(0, (100 + p) / 100);                          // MaxF_Ptr 0x1401c2160: (100 + %) / 100, floor 0
  const T = Math.trunc;
  const CAP = 2147483647;
  // player constants: metadata/characters/character.ot Stats block; Characters.BaseMaxLife / BaseMaxMana
  const K = { lifePerLevel: 12, manaPerLevel: 4, accPerLevel: 6, evasion: 7, maxRes: 75, resCap: 90, resFloor: -200,
    maxBlock: 50, manaRegenPct: 240, baseLife: 16, baseMana: 30, ailmentLife: 0.5 };
  const EL = ['fire', 'cold', 'lightning'];

  // level, attrs [str, dex, int], S {stat: summed value} (passives + items), P ItemModel.sheetProps()
  function compute(level, attrs, S, P) {
    const g = k => S[k] || 0, on = k => !!S[k];
    const [str, dex, int] = attrs;
    const dbl = on('gemling_double_basic_attribute_bonuses') ? 2 : 1;
    P = P || { armour: 0, evasion: 0, es: 0, block: 0, move: 0, acc: 0 };

    // Maximum Life: Calc_MaximumLife 0x142658620 over total_base_maximum_life_before_conversion 0x142659810
    const strLife = on('strength_inherently_grants_accuracy_instead_of_life') ? 0 : R((on('keystone_giants_blood') ? 1 : 2) * str * dbl);
    const lifeBase = K.baseLife + g('base_maximum_life') + level * K.lifePerLevel + strLife + T(level * g('maximum_life_per_10_levels') / 10)
      + T(dex / 4) * g('X_life_per_4_dexterity') + T(dex / 10) * g('maximum_life_per_10_dexterity')
      + T(int / 2) * g('x_to_maximum_life_per_2_intelligence') + T(int / 10) * g('maximum_life_per_10_intelligence');
    const lifePct = g('maximum_life_+%') + g('maximum_life_mana_and_energy_shield_+%') + g('maximum_life_+%_and_fire_resistance_-%');
    const lifeMore = g('titan_maximum_life_+%_final') + g('maximum_life_+%_final_from_keystone_kulemaks_sovereignty')
      + g('oracle_maximum_life_+%_final') + g('vivisection_maximum_life_+%_final');
    const lifeThr = Math.max(0, R(lifeBase * M(lifePct) * M(lifeMore))); // post_intermediary_maximum_life_for_thresholds
    const life = on('maximum_life_is_one') ? 1 : Math.min(CAP, Math.max(1, R(lifeThr * M(g('only_maximum_life_+%_final_not_affecting_thresholds')))));

    // Maximum Mana: 0x14265c740 (base), inherent 0x1428324e0 (2 per Int)
    const intMana = (on('intelligence_inherently_grants_life_instead_of_mana') ? 0 : 2 * int * dbl)
      + (on('dexterity_inherently_grants_mana_instead_of_accuracy') ? 2 * dex * dbl : 0);
    const manaBase = Math.max(0, K.baseMana + g('base_maximum_mana') + level * K.manaPerLevel + intMana + T(str / 4) * g('X_mana_per_4_strength'));
    const manaPct = g('maximum_mana_+%') + g('maximum_life_mana_and_energy_shield_+%') + g('maximum_mana_+%_and_cold_resistance_-%');
    const mana = on('infernal_flame_instead_of_mana_at_%_ratio') ? 0 : Math.max(0, R(manaBase * M(manaPct)));

    // Energy Shield 0x14265d410: (character base + item pieces) x combined %, + flat total
    const aee = g('global_armour_evasion_energy_shield_+%');
    const esPct = g('maximum_energy_shield_+%') + g('maximum_life_mana_and_energy_shield_+%') + aee + g('maximum_energy_shield_+%_and_lightning_resistance_-%');
    const es = on('maximum_energy_shield_is_zero') ? 0
      : Math.min(CAP, Math.max(0, R(g('base_total_maximum_energy_shield_+') + (g('base_maximum_energy_shield') + P.es) * M(esPct))));

    // Evasion 0x14273bcc0, Armour 0x1427409a0 (no attribute bonus to either in 1.0)
    const aePct = aee + g('evasion_and_physical_damage_reduction_rating_+%');
    const evasion = on('evasion_rating_is_zero') ? 0 : Math.max(0, R(R((K.evasion + g('base_evasion_rating') + g('armour_and_evasion_rating_+') + P.evasion)
      * M(g('evasion_rating_+%') + aePct)) + g('base_total_evasion_+')));
    const armour = Math.max(0, R(R((g('base_physical_damage_reduction_rating') + g('armour_and_evasion_rating_+') + P.armour)
      * M(g('physical_damage_reduction_rating_+%') + aePct)) + g('base_total_armour_+')));

    // Resistances 0x142733f50 / 0x142733810 / 0x142732ad0; chaos 0x1427372c0
    const allMax = K.maxRes + g('additional_maximum_all_resistances_%');
    const minus = { fire: 'maximum_life_+%_and_fire_resistance_-%', cold: 'maximum_mana_+%_and_cold_resistance_-%', lightning: 'maximum_energy_shield_+%_and_lightning_resistance_-%' };
    const pair = e => ['fire_and_cold', 'fire_and_lightning', 'cold_and_lightning'].filter(p => p.includes(e)).reduce((a, p) => a + g(`${p}_damage_resistance_%`), 0);
    const res = EL.map(e => {
      const add = g(`base_${e}_damage_resistance_%`) + pair(e) + g(`${e}_and_chaos_damage_resistance_%`) + g('base_resist_all_elements_%') + g('resist_all_%');
      const unc = T(add * M(g('elemental_damage_resistance_+%') + g(`${e}_damage_resistance_+%`) - g(minus[e])));
      const max = Math.min(g(`base_maximum_${e}_damage_resistance_%`) + allMax + g('additional_maximum_all_elemental_resistances_%') - (on('keystone_prismatic_bulwark') ? 15 : 0), K.resCap);
      return { e, v: Math.min(Math.max(unc, K.resFloor), max), max, unc };
    });
    const chAdd = g('base_chaos_damage_resistance_%') + g('resist_all_%') + EL.reduce((a, e) => a + g(`${e}_and_chaos_damage_resistance_%`), 0);
    const chUnc = T(chAdd * M(g('chaos_damage_resistance_+%')));
    const chMax = Math.min(g('base_maximum_chaos_damage_resistance_%') + allMax + (on('keystone_divine_flesh') ? 5 : 0), K.resCap);
    res.push({ e: 'chaos', v: Math.min(Math.max(chUnc, K.resFloor), chMax), max: chMax, unc: chUnc });

    // Block 0x14264fa50: shield base + additional, x increases, capped at 50 + additional maximum
    const blockBase = P.block + g('additional_block_%') + (P.block ? g('shield_block_%') : 0);
    const blockMax = K.maxBlock + g('additional_maximum_block_%') - (on('keystone_versatile_combatant') ? 25 : 0);
    const block = blockBase > 0 ? Math.min(R(blockBase * M(g('block_chance_+%'))), blockMax) : 0;

    // Regeneration per minute 0x142665df0 / 0x1426696e0, shown per second
    const lifeRegen = R((g('base_life_regeneration_rate_per_minute') + R(life * g('life_regeneration_rate_per_minute_%') / 100))
      * M(g('life_regeneration_rate_+%') + g('life_and_mana_regeneration_rate_+%')));
    const manaRegen = R((g('base_mana_regeneration_rate_per_minute') + mana * (g('mana_regeneration_rate_per_minute_%') + K.manaRegenPct) / 100)
      * M(g('mana_regeneration_rate_+%') + g('life_and_mana_regeneration_rate_+%')) * (on('keystone_kurgals_ambition') ? 0.5 : 1));

    // Movement 0x142656230: base + body armour penalty; Accuracy 0x14271ec40 / 0x14271f2d0 (level - 1, 6 per Dex)
    const move = g('base_movement_velocity_+%') + P.move;
    const accFlat = g('accuracy_rating') + (level - 1) * K.accPerLevel
      + (on('dexterity_inherently_grants_mana_instead_of_accuracy') ? 0 : 6 * dex * dbl) + (on('strength_inherently_grants_accuracy_instead_of_life') ? 6 * str * dbl : 0);
    const accuracy = Math.max(0, R((P.acc + accFlat) * M(g('accuracy_rating_+%'))));
    // Ailment threshold 0x142657690: half of life before the threshold-exempt final
    const ailment = Math.min(CAP, Math.max(0, R((R(lifeThr * K.ailmentLife) + g('ailment_threshold_+')) * M(g('ailment_threshold_+%')))));

    return { life, mana, es, armour, evasion, res, block, blockMax, lifeRegen: lifeRegen / 60, manaRegen: manaRegen / 60, move, accuracy, ailment };
  }

  // summed increases shown as the stat's plain total (crit / speed chains not decoded: extract 32_crit_w2, 39_speed_w2)
  const SUMS = [
    ['Damage', ['damage_+%']], ['Spell damage', ['spell_damage_+%']], ['Attack damage', ['attack_damage_+%']],
    ['Physical damage', ['physical_damage_+%']], ['Elemental damage', ['elemental_damage_+%']], ['Fire damage', ['fire_damage_+%']],
    ['Cold damage', ['cold_damage_+%']], ['Lightning damage', ['lightning_damage_+%']], ['Chaos damage', ['chaos_damage_+%']],
    ['Melee damage', ['melee_damage_+%']], ['Projectile damage', ['projectile_damage_+%']], ['Area damage', ['area_damage_+%']],
    ['Damage over time', ['damage_over_time_+%']], ['Minion damage', ['minion_damage_+%']],
    ['Critical hit chance', ['critical_strike_chance_+%']], ['Spell critical hit chance', ['spell_critical_strike_chance_+%']],
    ['Attack critical hit chance', ['attack_critical_strike_chance_+%']], ['Critical damage bonus', ['base_critical_strike_multiplier_+']],
    ['Attack speed', ['attack_speed_+%', 'attack_and_cast_speed_+%']], ['Cast speed', ['base_cast_speed_+%', 'attack_and_cast_speed_+%']],
  ];
  function increases(S) {
    return SUMS.map(([t, ks]) => [t, ks.reduce((a, k) => a + (S[k] || 0), 0)]).filter(([, v]) => v);
  }

  root.Sheet = { compute, increases, K };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Sheet;
})(typeof window !== 'undefined' ? window : globalThis);
