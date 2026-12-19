import { carryLeakCost, guardPreview } from './coop-roles.mjs';
import { carryMode } from './coop-review.mjs';
import { terrainCells, terrainValue } from './terrain.mjs';
import { pagerTarget, seekHammer, victoriaPriority, victoriaTarget } from './victoria.mjs';
import { specialistBuilds } from './specialist-builds.mjs';
import { egirLayout, egirSubstitutes } from './egir-formation.mjs';
import { fieldModel, LayoutPlan, PLAN_DIRS, rangeRec, rangeTiles, regulationPositionValue } from './bot.js';
import { basePositionClass, canPlace, fieldTile, legalTiles, parseKey, placeClass, tileKey } from './board.js';
import { computeBonds, pieceBonds } from './bondsMeta.js';
import { checkLoadout } from '../../shared/protocol.js';
import { buildTargets, chooseLayerFirst, duplicateMechBonus, indomRedeployChance, isStraightAhead, isTrio, leaderAttackPlacement, lineupBonus, mechCore, mechCoreLineupBonus, scopeDistance, skillfulCovers } from './formation-rules.mjs';
import { economyBonds, positionSupport, shortSkill, supportGoals, supportLineupBonus, supportPositionValue } from './formation-support.mjs';
import { mechRangeRecord } from './gravel-formation.mjs';
import { amiya, archetto, bridge, sandal, blackKey, buildCoreCards, czerny, earlyLethania, guideEnabled, heyak, logos, mirrorwright, mon3tr, pepe, silverash, transitionCards, transitionWaveScore, trioMorphTargets, wisadel } from './guide-training.mjs';

const { iron, cloud, gravel } = mechCore;
const scopeIds = new Set(['chess_item_3_02_e_a', 'chess_item_3_02_e_b']);
const tileDistance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const facingOffset = { UP: [1, 0], RIGHT: [0, 1], DOWN: [-1, 0], LEFT: [0, -1] };
const warfarin = 'chess_char_4_26_a';
const summerEyja = 'chess_char_5_01_a';
const enemyDown = 'act1autochess_gar_event_enemykilled_inrange';
const skillStart = 'act1autochess_gar_event_useskill';
const supportEnabled = process.env.REGULATION_SUPPORT !== '0';

function layerTraits(data, unit, memberships) {
  return (unit.garrisonIds ?? []).map(id => data.garrison(id))
    .filter(trait => trait?.eventType === 'IN_BATTLE' && trait.bb?.max_add_count_per_battle > 0)
    .map(trait => ({
      key: trait.effectKey,
      bonds: trait.bbStr?.bond_type === 'bond_self' ? memberships : (trait.bbStr?.bond_id ?? '').split(','),
      limit: trait.bb.max_add_count_per_battle,
      amount: trait.bb.bond_add_count ?? 1,
    }));
}

export function chooseFormationSkills(match, player, build, useTransitionSkills = false) {
  const data = player.gd || match.gd;
  if (!player.isBot) return;
  const base = build === 'mech' ? gravel : heyak;
  const preferences = build === 'mech' ? { [base]: { skill: 0, module: 'none' } } :
    { [base]: { skill: 0 } };
  if (useTransitionSkills) {
    for (const [id, card] of Object.entries(transitionCards)) preferences[id] = { skill: card.skill };
  }
  for (const [id, skill] of Object.entries(specialistBuilds[build]?.skills ?? {})) preferences[id] = { skill };
  const applicable = Object.fromEntries(Object.entries(preferences).filter(([id, option]) =>
    data.chess(id)?.skills?.some(skill => skill.index === option.skill)));
  const setting = checkLoadout(applicable, id => data.chess(id));
  if (!setting?.ok) throw new Error('规程干员的预设技能配置无法加载。');
  const loadout = { ...player.loadout };
  for (const id of Object.keys(applicable)) delete loadout[id];
  player.loadout = Object.freeze({ ...loadout, ...setting.loadout });
}

export function applyFormationGoals(match, player, build) {
  const data = player.gd || match.gd;
  const plan = player._botSelf.plan;
  const trio = isTrio(build);
  const supportBuild = build === 'morph-trio' ? 'encore' : build;
  const available = Object.keys(buildTargets[build]).filter(id => match.bondPlayable(id));
  const developing = match.round < data.bossRound;
  const mechDeveloping = build === 'mech' && developing;
  const spec = specialistBuilds[build];
  const cross = player._regulationCourtyardCenter;
  const crossBonds = player._regulationCourtyardBonds ?? [];
  const egir = build === 'quintus-egir';
  const egirTargets = egir && new Set(egirLayout(match, match.round >= 9).map(slot => slot.id));
  player._regulationLineupPool = cross ? pieces => {
    const taken = new Set();
    return [...pieces].sort((a, b) => (b.items?.length ?? 0) - (a.items?.length ?? 0)).filter(piece => {
      const base = data.baseIdOf(piece.id);
      if (![warfarin, amiya].includes(base)) return true;
      const grade = base + ':' + data.isGolden(piece.id);
      if (taken.has(grade)) return false;
      taken.add(grade);
      return true;
    });
  } : null;
  const coreCards = spec?.core ?? buildCoreCards[build];
  const memberships = piece => pieceBonds(data, piece, match.rules);
  const layerSupport = [amiya, mon3tr, silverash];
  const mechOpening = build === 'mech' && match.round <= 6;
  const airReady = pieces => pieces.some(piece => {
    const record = data.chess(piece.id);
    return record?.canHitFly && record.attackKind !== 'none' && record.dmgType !== 'heal';
  });
  const wave = build !== 'mech' && match.wave && match.round <= 8 ? fieldModel(match, player) : null;
  const boardNeedsAir = wave && wave.flyTotal > 0 && !airReady([...player.board.values()]);
  const shapeHasPrecision = build === 'shapeshifter' && player.bonds.preciShip?.tier >= 2;
  const transition = wave && !shapeHasPrecision && (player.lp <= (build === 'morph-trio' ? 17 : 18) ||
    (build === 'morph-trio' && boardNeedsAir));
  const threats = transition && { air: wave.flyTotal,
    ground: wave.routes.filter(route => !route.fly).reduce((sum, route) => sum + route.n, 0) };
  const transitionValue = (base, pieces) => {
    const card = transitionCards[base];
    return threats && card ? transitionWaveScore(card, threats, airReady(pieces)) : 0;
  };
  function duplicateBonds(base, memberships) {
    const record = data.chess(base);
    if (!record || !coreCards.includes(base)) return [];
    const bonds = layerTraits(data, record, memberships ?? record.bonds ?? []).flatMap(trait => trait.bonds);
    if (base === cloud || (trio && base === silverash)) bonds.push('skillfulShip');
    return [...new Set(bonds)].filter(id => available.includes(id));
  }
  const victoria = build === 'stalwart-victoria';
  const defendCarry = carryMode(match, player) === 'defend';
  const blockers = defendCarry ? ['chess_char_1_06_a', 'chess_char_2_03_a', 'chess_char_2_12_a']
    .filter(id => data.chess(id) && !match.chessExcluded(data.chess(id))) : [];
  const lacksTank = units => !units.some(p => data.chess(p.id)?.profession === 'TANK');
  player._regulationPager = victoria ? () => pagerTarget(player) : null;
  player._regulationItemTarget = victoria ? item => victoriaTarget(match, player, item) : null;
  player._regulationWantsCopy = id => {
    if (victoria && seekHammer(player, id)) return true;
    if (!developing) return false;
    const base = data.baseIdOf(id);
    const copies = player.allChess().filter(piece => data.baseIdOf(piece.id) === base);
    if (cross && [warfarin, amiya].includes(base)) {
      return copies.some(piece => data.isGolden(piece.id)) && !copies.some(piece => !data.isGolden(piece.id));
    }
    const useful = build === 'mech' ? base === gravel || base === cloud : copies.some(piece =>
      duplicateBonds(base, pieceBonds(data, piece, match.rules)).some(bond => player.bonds[bond]?.active));
    return useful && copies.length < 2;
  };
  player._regulationCorePriority = id => {
    if (defendCarry && blockers.includes(data.baseIdOf(id)) && lacksTank(player.allChess())) return 8;
    const prefer = victoria && victoriaPriority(player, id);
    if (prefer) return prefer;
    const base = data.baseIdOf(id);
    if (mechOpening && base === cloud && !player.allChess().some(piece => data.baseIdOf(piece.id) === cloud)) return 9;
    if (build === 'shapeshifter' && base === czerny && available.includes('lethaniaShip') &&
        !player.itemCards().some(item => data.item(item.id)?.giveBondId === 'lethaniaShip') &&
        !player.allChess().some(piece => piece.items?.some(item => data.item(item.id)?.giveBondId === 'lethaniaShip'))) return 7;
    const owned = player.allChess();
    if (egir && egirTargets.has(base) && !owned.some(piece => data.baseIdOf(piece.id) === base)) return 9;
    if (player._regulationMirrorTransition && base === mirrorwright &&
        !owned.some(piece => data.baseIdOf(piece.id) === base && data.isGolden(piece.id))) return 9;
    if (base === logos && plan.buy.includes(logos) && (cross || player._regulationCourtyardFinal) &&
        !owned.some(piece => data.baseIdOf(piece.id) === logos)) return player._regulationCourtyardFinal ? 15 : 9;
    if (cross && base === cross && !owned.some(piece => data.baseIdOf(piece.id) === base)) return 10;
    if (cross && player._regulationCoopVision && [archetto, warfarin].includes(base) &&
        (!owned.some(piece => data.baseIdOf(piece.id) === base && data.isGolden(piece.id)) ||
         player._regulationWantsCopy(id))) return base === archetto ? 15 : 13;
    if (cross && player._regulationCoopVision && [heyak, 'chess_char_5_15_a', 'chess_char_5_23_a'].includes(base) &&
        !owned.some(piece => data.baseIdOf(piece.id) === base)) return 9;
    if (cross && player._botSelf.plan.buy.includes(heyak) && base === heyak &&
        !owned.some(piece => data.baseIdOf(piece.id) === base)) return 10;
    if (crossBonds[0] && !player.bonds[crossBonds[0]]?.active &&
        data.chess(id)?.bonds?.includes(crossBonds[0]) &&
        !owned.some(piece => data.baseIdOf(piece.id) === base)) return 6;
    if (cross && [warfarin, amiya].includes(base)) {
      const copies = owned.filter(piece => data.baseIdOf(piece.id) === base);
      if (!copies.some(piece => data.isGolden(piece.id)) || player._regulationWantsCopy(id)) return 9;
    }
    if (build === 'dur-nar-courtyard' && coreCards.includes(base) && !owned.some(piece => data.baseIdOf(piece.id) === base)) {
      return [pepe, 'chess_char_4_23_a', 'chess_char_4_26_a', amiya].includes(base) ? 8 : 4;
    }
    if (transition && transitionCards[base] && !owned.some(piece => data.baseIdOf(piece.id) === base) &&
        owned.filter(piece => transitionCards[data.baseIdOf(piece.id)]).length < 2) {
      const waveValue = transitionValue(base, owned);
      if (waveValue > 0) return Math.min(5, waveValue + 1);
    }
    if (layerSupport.includes(base) && support?.extra.includes(base)) return 5;
    if (player._regulationWantsCopy(id)) return mechDeveloping ? 5 : 3;
    if (trio && (base === pepe || base === silverash) && match.round < data.bossRound) {
      return available.includes('skillfulShip') ? 3 : 1;
    }
    const unit = data.chess(id);
    return coreCards.includes(base) || coreCards.includes(unit?.charId) ? 2 : 0;
  };
  const defend = guardPreview(player, match.wave);
  const layerFirst = !defend && ((player._regulationCoopVision && cross && match.wave) || chooseLayerFirst(player._regulationStack, Boolean(match.wave), match.round, data.bossRound, player.lp));
  const centerBonds = cross ? data.chess(cross)?.bonds ?? [] : [];
  const previewBonds = cross ? crossBonds.filter(id => centerBonds.includes(id)) : available;
  player._regulationPreviewLayerValue = defend ?? (layerFirst ? outcome => {
    if (player._regulationCoopVision && cross) {
      const gains = outcome.layerGains ?? {};
      const leaks = (outcome.leaked ?? []).filter(leak => leak && leak.counted !== false).length;
      const vision = Math.min(gains.visiShip ?? 0, Math.max(0, 100 - (player.layers.visiShip ?? 0)));
      return (gains.preciShip ?? 0) * 3 + vision - carryLeakCost(match, player, leaks);
    }
    return previewBonds.reduce((sum, id) => sum + (outcome.layerGains?.[id] ?? 0), 0);
  } : null);
  player._regulationLayerBonds = new Set([...available,
    ...(!trio && !mechOpening && supportEnabled && match.round + 3 < data.bossRound ? economyBonds.filter(id => match.bondPlayable(id)) : [])]);
  const support = supportEnabled && !mechOpening && !spec ? supportGoals(match, player, data, plan, supportBuild, memberships) : null;
  player._regulationBuild = build;
  const setTransitionSkills = transition && !player._regulationTransitionSkillsSet;
  if (!player._regulationSkillsSet || setTransitionSkills) {
    chooseFormationSkills(match, player, build, setTransitionSkills);
    player._regulationSkillsSet = true;
    if (setTransitionSkills) player._regulationTransitionSkillsSet = true;
  }
  if (trio || spec) player._regulationFocus = crossBonds[0] ?? available[0] ?? null;
  if (build === 'mech') player._regulationPreferFormation = (plans, pieces) =>
    layerFirst && match.wave ? plans : preferMechPosition(match, player, plans, pieces);
  if (egir) player._regulationPreferFormation = (plans, pieces) => preferEgirPosition(match, player, plans, pieces);
  if (build !== 'mech') player._regulationMorphAllowed = (piece, morph, other) => {
    const before = new Set(pieceBonds(data, piece, match.rules));
    const next = { ...piece, items: [...(piece.items ?? []), morph, ...(other ? [other] : [])] };
    const gain = pieceBonds(data, next, match.rules).filter(id => !before.has(id));
    if (build === 'morph-trio') {
      const rec = data.chess(piece.id);
      const wanted = rec?.charId === wisadel ? (developing ? null : 'arcaneShip') : trioMorphTargets[data.baseIdOf(piece.id)];
      return available.includes(wanted) && gain.includes(wanted);
    }
    return build === 'shapeshifter' && data.baseIdOf(piece.id) === heyak &&
      gain.includes('lethaniaShip') && available.includes('lethaniaShip');
  };
  player._regulationLineupBonus = (bonds, units) => {
    const active = Object.fromEntries(available.map(id => [id, bonds[id]]));
    const ranged = units.filter(p => basePositionClass(data.chess(p.id)) === 'ranged').length;
    const developing = match.round < data.bossRound;
    const ids = units.map(piece => data.baseIdOf(piece.id));
    const egirBonus = egir ? [...new Set(ids)].filter(id => egirTargets.has(id)).length * 21 : 0;
    const precisionBonus = cross && player._regulationCoopVision && active.preciShip?.active ?
      [heyak, 'chess_char_5_15_a', 'chess_char_5_23_a'].filter(id => ids.includes(id)).length * 24 : 0;
    const producers = build === 'shapeshifter' && active.lethaniaShip?.active ?
      Number(ids.includes(blackKey)) * 19 + Number(ids.includes(summerEyja)) * 34 : 0;
    const earlyLethi = build === 'shapeshifter' && available.includes('lethaniaShip') && match.round <= 6 ?
      earlyLethania.filter(id => ids.includes(id)).length * 11 : 0;
    const repeaters = build !== 'mech' && developing ? [...new Set(ids)].filter(base =>
      ids.indexOf(base) !== ids.lastIndexOf(base) && units.some(piece => data.baseIdOf(piece.id) === base &&
        duplicateBonds(base, pieceBonds(data, piece, match.rules)).some(id => active[id]?.active))).length : 0;
    const lethiCopies = build === 'shapeshifter' && developing && active.lethaniaShip?.active ? [blackKey, heyak].filter(base =>
      units.filter(piece => data.baseIdOf(piece.id) === base && pieceBonds(data, piece, match.rules).includes('lethaniaShip')).length >= 2).length : 0;
    const crossBonus = cross ? Number(ids.includes(cross)) * 60 + [warfarin, amiya].reduce((sum, base) => {
      const copies = units.filter(piece => data.baseIdOf(piece.id) === base);
      const grades = new Set(copies.map(piece => data.isGolden(piece.id)));
      return sum + grades.size * 28;
    }, 0) + crossBonds.reduce((sum, id, index) => {
      const bond = active[id];
      const target = buildTargets[build][id]?.[0] ?? 3;
      return sum + Math.min(target, bond?.count ?? 0) * (index === 0 ? 16 : 7) +
        (bond?.active ? (index === 0 ? 42 : 17) : 0);
    }, 0) : 0;
    const courtyardCore = build === 'dur-nar-courtyard' && !cross ? (
      [pepe, 'chess_char_4_23_a', 'chess_char_4_26_a'].filter(id => ids.includes(id)).length * (developing ? 27 : 17) +
      [amiya, mon3tr, silverash].filter(id => ids.includes(id)).length * (developing ? 9 : 5) +
      (developing && active.skillfulShip?.active && ids.includes(amiya) &&
        ids.some(id => [pepe, 'chess_char_4_23_a', cloud].includes(id)) ? 24 : 0)
    ) : 0;
    const specialists = trio && developing && active.skillfulShip?.active && ids.includes(pepe) ? 30 : 0;
    const ewStrength = build === 'morph-trio' && !developing && active.arcaneShip?.active && units.some(piece =>
      data.chess(piece.id)?.charId === wisadel && pieceBonds(data, piece, match.rules).includes('arcaneShip')) ? 44 : 0;
    const completedTrio = build === 'morph-trio' && !developing ?
      ['preciShip', 'arcaneShip'].filter(id => active[id]?.tier >= 2).length * 36 : 0;
    const tempo = transition ? [...new Set(ids)].map(base => transitionValue(base, units))
      .sort((a, b) => b - a).slice(0, 2).reduce((sum, value) => sum + value, 0) * 3 : 0;
    const mirrorTransition = player._regulationMirrorTransition ?
      Math.min(1, units.filter(piece => data.baseIdOf(piece.id) === mirrorwright && !data.isGolden(piece.id)).length) *
        (bonds.visiShip?.active ? 18 : 10) : 0;
    const finisher = player._regulationCourtyardFinal && ids.includes(logos) ? 150 : 0;
    const defense = defendCarry && !lacksTank(units) ? 18 : 0;
    return defense + lineupBonus(build, active, ranged, ids.includes(iron)) + egirBonus + precisionBonus +
      finisher + mirrorTransition + crossBonus + courtyardCore + producers + earlyLethi + repeaters * (layerFirst ? 25 : 13) + lethiCopies * 38 + specialists + ewStrength + completedTrio + tempo +
      (build === 'mech' ? mechCoreLineupBonus(ids, active) : 0) +
      (mechDeveloping ? duplicateMechBonus(ids, active) : 0) +
      supportLineupBonus(support, bonds, units, data, supportBuild, memberships);
  };
  const candidates = available.flatMap(id => (data.bond(id)?.members ?? []))
    .map(id => data.chess(data.baseIdOf(id))).filter(unit => unit && !unit.isHidden)
    .filter(unit => unit.tier <= player.shop.level + 1);
  const weight = unit => {
    let matches = 0;
    for (const id of available) {
      if (!(unit.bonds ?? []).includes(id)) continue;
      const threshold = buildTargets[build][id][0];
      if ((player.bonds[id]?.count ?? 0) < threshold) matches++;
    }
    const traits = layerTraits(data, unit, unit.bonds ?? []);
    const layers = traits.reduce((sum, trait) => sum +
      trait.bonds.filter(bond => available.includes(bond)).length * Math.min(3, trait.limit / 4), 0);
    return matches * 4 + layers;
  };
  const targets = (mechOpening ? [] : candidates).filter(unit => weight(unit) > 0)
    .sort((a, b) => weight(b) - weight(a) || a.tier - b.tier).map(unit => unit.chessId);
  const gifts = build === 'mech' ? [] : Object.keys(data.raw.chess).filter(id => {
    const unit = data.chess(id);
    if (!unit || unit.isGolden || unit.isHidden || unit.tier > player.shop.level) return false;
    return (unit.garrisonIds ?? []).some(gid => {
      const trait = data.garrison(gid);
      if (trait?.effectKey !== 'SERVER_GAIN_EQUIP') return false;
      const item = data.item(trait.bbStr?.chess);
      return item?.giveBondId === 'preciShip' || (trio && (item?.canGiveBond || item?.giveBondId === 'arcaneShip' ||
        (build === 'morph-trio' && item?.giveBondId === 'skillfulShip'))) ||
        (build === 'shapeshifter' && (item?.giveBondId === 'lethaniaShip' || item?.canGiveBond));
    });
  });
  const owned = player.allChess();
  const bridges = transition && owned.filter(piece => transitionCards[data.baseIdOf(piece.id)]).length < 2 ?
    Object.keys(transitionCards).filter(id => data.chess(id)?.tier <= player.shop.level &&
      !owned.some(piece => data.baseIdOf(piece.id) === id) && transitionValue(id, owned) > 0)
      .sort((a, b) => transitionValue(b, owned) - transitionValue(a, owned)).slice(0, 4) : [];
  if (defendCarry && lacksTank(owned)) plan.buy = [...new Set([...plan.buy, ...blockers])];
  if (!player._regulationCoopVision || !cross || player.lp < 12 || defendCarry) {
    plan.buy = [...new Set([...plan.buy, ...bridges, ...gifts, ...(support?.extra ?? []), ...targets])].slice(0, 24);
  } else if (match.modeId === 'mode_multi_hard') {
    plan.buy = [...new Set([...plan.buy, ...bridges, ...gifts])];
  }
  if (trio) {
    const covered = match.round <= 6 ? available.flatMap(id => player.allChess().filter(piece => (data.chess(piece.id)?.bonds ?? []).includes(id))
      .slice(0, buildTargets[build][id][0]).map(piece => piece.id)) : [];
    const engines = [pepe, heyak, ...(developing ? layerSupport : [])].flatMap(id => [id, data.chess(id)?.goldenId].filter(Boolean));
    plan.keep = [...new Set([...covered, ...engines])];
  }
  if (support?.keep.length) plan.keep = [...new Set([...(plan.keep ?? []), ...support.keep])];
  if (match.round >= 8) {
    const roster = player.allChess();
    const highTiers = new Set(roster.filter(piece => data.chess(piece.id)?.tier >= 4).map(piece => data.baseIdOf(piece.id)));
    if (highTiers.size >= 3) plan.sell = roster.filter(piece => {
      const record = data.chess(piece.id);
      const base = data.baseIdOf(piece.id);
      if (!record || (record.tier > 2 && !(build !== 'mech' && transitionCards[base])) ||
          plan.keep?.includes(piece.id) || player.completesChessMerge(piece.id)) return false;
      if (coreCards.includes(base) && !earlyLethania.includes(base)) return false;
      return !developing || !layerTraits(data, record, pieceBonds(data, piece, match.rules)).some(trait =>
        trait.limit >= 3 && trait.bonds.some(bond => available.includes(bond)));
    }).map(piece => piece.id);
  }
}

function preferMechPosition(match, player, plans, pieces) {
  const data = player.gd || match.gd;
  const body = !match.wave ? fieldModel(match, player, true).lead : null;
  const scored = plans.map(plan => {
    const placed = pieces.filter(piece => plan.has(piece.uid));
    const mech = placed.find(piece => data.baseIdOf(piece.id) === iron);
    if (!mech) return { plan, aura: false, scope: false };
    const board = new Map(placed.map(piece => [plan.get(piece.uid), piece]));
    const hand = player.hand.filter(piece => piece && !plan.has(piece.uid));
    const skillful = computeBonds(data, { m: match, board, hand, layers: player.layers, bondCountBonus: player.bondCountBonus }).skillfulShip;
    const anchor = parseKey(plan.get(mech.uid));
    const aura = skillful?.active && placed.some(piece => pieceBonds(data, piece, match.rules).includes('skillfulShip') &&
      skillfulCovers(parseKey(plan.get(piece.uid)), anchor, skillful.layers));
    const scope = Boolean(body?.centers?.some(tile => scopeDistance(anchor, tile)) &&
      mech.items?.some(item => scopeIds.has(item.id)) &&
      rangeTiles(mechRangeRecord(player, data.chess(mech.id)), ...anchor, plan.dirOf(mech.uid)).some(tile => body.tiles.has(tile)));
    return { plan, aura, scope };
  });
  if (body) {
    const scoped = scored.filter(item => item.scope);
    const both = scoped.filter(item => item.aura);
    return (both.length ? both : scoped.length ? scoped : scored).map(item => item.plan);
  }
  const covered = scored.filter(item => item.aura);
  return covered.length ? covered.map(item => item.plan) : plans;
}

function clonePlan(base) {
  const plan = new LayoutPlan(base);
  plan.dirs = new Map(base.dirs);
  if (base.lineup) plan.lineup = base.lineup;
  if (base.swaps) plan.swaps = base.swaps;
  return plan;
}

function preferEgirPosition(match, player, plans, pieces) {
  const data = player.gd || match.gd;
  const baseline = plans[0];
  const units = pieces.filter(piece => piece.kind === 'chess' && baseline.has(piece.uid))
    .sort((a, b) => Number(data.isGolden(b.id)) - Number(data.isGolden(a.id)));
  const owned = new Map();
  for (const piece of units) {
    const base = data.baseIdOf(piece.id);
    if (!owned.has(base)) owned.set(base, piece);
  }
  const late = owned.has('chess_char_6_04_a') || owned.has('chess_char_5_10_a') || match.round >= 9;
  const map = player.deployMap();
  const variants = [];
  const layouts = [egirLayout(match, late)];
  if (!match.wave && match.stageId === 'act3autochess_m02') layouts.push(egirLayout(match, late, true));
  for (const layout of new Set(layouts)) {
    const plan = clonePlan(baseline);
    const byTile = new Map(units.map(piece => [plan.get(piece.uid), piece]));
    const fits = (piece, tile) => canPlace(map, placeClass(player, data.chess(piece.id)), ...parseKey(tile));
    let matched = 0;
    for (const { id, tile, dir } of layout) {
      const piece = owned.get(id) ?? owned.get(egirSubstitutes.get(id));
      if (!piece || !fits(piece, tile)) continue;
      const from = plan.get(piece.uid);
      const other = byTile.get(tile);
      let displacedTo = from;
      if (other && !fits(other, from)) {
        const occupied = new Set(plan.values());
        displacedTo = legalTiles(map, placeClass(player, data.chess(other.id)))
          .map(([r, c]) => tileKey(r, c)).filter(key => !occupied.has(key))
          .sort((a, b) => tileDistance(parseKey(a), parseKey(tile)) - tileDistance(parseKey(b), parseKey(tile)))[0];
        if (!displacedTo) continue;
      }
      if (!other && [...plan.values()].includes(tile)) continue;
      byTile.delete(from);
      if (other && other !== piece) {
        plan.set(other.uid, displacedTo);
        byTile.set(displacedTo, other);
      }
      plan.set(piece.uid, tile);
      plan.dirs.set(piece.uid, dir);
      byTile.set(tile, piece);
      matched++;
    }
    if (matched >= 3) variants.push({ plan, complete: matched === layout.length });
  }
  if (!variants.length) return plans;
  const fitted = variants.map(v => v.plan);
  // With missing operators, let the engine rehearse the incomplete formation against its usual plans.
  return variants[0].complete ? fitted : [...fitted, ...plans];
}

function courtyardSeed(baseline, units, score, recipientId) {
  const leader = units.find(unit => unit.base === pepe);
  const recipient = units.find(unit => unit.base === recipientId);
  if (!leader || !recipient) return baseline;
  const movable = new Set(units.map(unit => unit.uid));
  const blocked = new Set([...baseline].filter(([id]) => !movable.has(id)).map(([, tile]) => tile));
  let winner = baseline;
  let best = score(winner);
  for (const tile of leader.tiles) {
    const [r, c] = parseKey(tile);
    for (const dir of PLAN_DIRS) {
      const [dr, dc] = facingOffset[dir];
      const behind = tileKey(r - dr, c - dc);
      if (!recipient.tiles.includes(behind) || blocked.has(tile) || blocked.has(behind)) continue;
      const plan = clonePlan(baseline);
      plan.set(leader.uid, tile);
      plan.set(recipient.uid, behind);
      plan.dirs.set(leader.uid, dir);
      const displaced = units.filter(unit => unit !== leader && unit !== recipient && [tile, behind].includes(plan.get(unit.uid)));
      for (const unit of displaced) plan.delete(unit.uid);
      const occupied = new Set(plan.values());
      for (const unit of displaced) {
        const open = unit.tiles.filter(key => !occupied.has(key))
          .sort((a, b) => tileDistance(parseKey(a), parseKey(tile)) - tileDistance(parseKey(b), parseKey(tile)))[0];
        if (!open) break;
        plan.set(unit.uid, open);
        occupied.add(open);
      }
      if (plan.size !== baseline.size) continue;
      const value = score(plan);
      if (value > best) {
        best = value;
        winner = plan;
      }
    }
  }
  return winner;
}

const crossSpots = [
  { base: warfarin, offset: [0, -1], dir: 'RIGHT' },
  { base: warfarin, offset: [0, 1], dir: 'LEFT' },
  { base: amiya, offset: [1, 0], dir: 'DOWN' },
  { base: amiya, offset: [-1, 0], dir: 'UP' },
];

export function constrainCourtyardPlans(match, player, pieces, plans) {
  const centerId = player._regulationCourtyardCenter;
  if (!centerId || !match.wave) return plans;
  const data = player.gd || match.gd;
  const center = pieces.find(piece => data.baseIdOf(piece.id) === centerId);
  if (!center) return plans;
  const complete = plans.filter(plan => {
    const tile = plan.get(center.uid);
    if (!tile) return false;
    const [row, col] = parseKey(tile);
    const supports = crossSpots.map(({ base, offset: [dr, dc], dir }) =>
      pieces.find(piece => data.baseIdOf(piece.id) === base &&
        plan.get(piece.uid) === tileKey(row + dr, col + dc) && plan.dirOf(piece.uid) === dir));
    return supports.every(Boolean) &&
      data.isGolden(supports[0].id) !== data.isGolden(supports[1].id) &&
      data.isGolden(supports[2].id) !== data.isGolden(supports[3].id);
  });
  return complete.length ? complete : plans;
}

function crossPlans(baseline, units, centerId, score) {
  const center = units.find(unit => unit.base === centerId);
  if (!center) return [];
  const groups = [warfarin, amiya].map(base => {
    const matches = units.filter(unit => unit.base === base);
    return [matches.find(unit => !unit.elite), matches.find(unit => unit.elite)];
  });
  if (!groups.flat().every(Boolean)) return [];
  const quartet = new Set([center.uid, ...groups.flat().map(unit => unit.uid)]);
  const others = units.filter(unit => !quartet.has(unit.uid));
  const movable = new Set(units.map(unit => unit.uid));
  const fixed = new Set([...baseline].filter(([uid]) => !movable.has(uid)).map(([, tile]) => tile));
  const variants = [];
  for (const middle of center.tiles) {
    if (fixed.has(middle)) continue;
    const [row, col] = parseKey(middle);
    const spots = crossSpots.map(({ offset: [dr, dc] }) => tileKey(row + dr, col + dc));
    if (spots.some(tile => fixed.has(tile))) continue;
    for (const flipWarfarin of [0, 1]) for (const flipAmiya of [0, 1]) {
      const pairings = [groups[0][flipWarfarin], groups[0][1 - flipWarfarin],
        groups[1][flipAmiya], groups[1][1 - flipAmiya]];
      if (pairings.some((unit, index) => !unit.tiles.includes(spots[index]))) continue;
      const plan = clonePlan(baseline);
      plan.set(center.uid, middle);
      pairings.forEach((unit, index) => {
        plan.set(unit.uid, spots[index]);
        plan.dirs.set(unit.uid, crossSpots[index].dir);
      });
      const occupied = new Set([...fixed, middle, ...spots]);
      const displaced = others.filter(unit => occupied.has(plan.get(unit.uid)));
      for (const unit of others) if (!displaced.includes(unit)) occupied.add(plan.get(unit.uid));
      for (const unit of displaced) {
        const tile = unit.tiles.find(key => !occupied.has(key));
        if (!tile) { plan.delete(unit.uid); continue; }
        plan.set(unit.uid, tile);
        occupied.add(tile);
      }
      if (plan.size === baseline.size) variants.push({ plan, score: score(plan) });
    }
  }
  return variants.sort((a, b) => b.score - a.score).slice(0, 4).map(row => row.plan);
}

function visionCourtyardValue(units, plan, centerId) {
  const center = units.find(unit => unit.base === centerId);
  if (!center) return 0;
  const at = unit => parseKey(plan.get(unit.uid));
  const faces = (from, to) => tileDistance(at(from), at(to)) === 1 &&
    isStraightAhead(at(from), at(to), plan.dirOf(from.uid));
  return units.reduce((score, unit) => {
    if (unit === center) return score;
    if ([amiya, warfarin].includes(unit.base) && faces(unit, center)) return score + (unit.elite ? 95 : 65);
    if ([bridge, sandal].includes(unit.base) && faces(unit, center)) return score + (faces(center, unit) ? 80 : 32);
    return score;
  }, 0);
}

function placementScore(units, plan, paths, leader, body, mode, bonds, pressure, normal, build) {
  const poses = units.map(unit => {
    const tile = plan.get(unit.uid);
    return { ...unit, tile, at: parseKey(tile), cover: unit.ranges.get(tile)?.get(plan.dirOf(unit.uid)) };
  });
  if (normal && build === 'dur-nar-courtyard' && ['traits', 'stack'].includes(mode)) {
    const carry = poses.find(unit => unit.base === pepe);
    const front = (source, target) => source && target &&
      isStraightAhead(source.at, target.at, plan.dirOf(source.uid)) && tileDistance(source.at, target.at) === 1;
    const qiubai = poses.find(unit => unit.base === 'chess_char_4_23_a');
    const warfarin = poses.find(unit => unit.base === 'chess_char_4_26_a');
    const relative = 40 * Number(Boolean(front(qiubai, carry))) +
      30 * Number(Boolean(front(warfarin, qiubai))) +
      36 * poses.filter(unit => unit.base === amiya && front(unit, carry ?? qiubai)).length +
      25 * poses.filter(unit => unit.base === silverash && front(unit, carry) &&
        ['kjeragShip', 'skillfulShip'].every(id => carry.bonds.includes(id))).length;
    return relative + placementScore(units, plan, paths, leader, body, 'wave', bonds, pressure, normal, build);
  }
  const agile = poses.filter(unit => unit.bonds.includes('skillfulShip'));
  const doctors = bonds.docShip?.active ? poses.filter(unit => unit.bonds.includes('docShip')) : [];
  const mech = poses.find(unit => unit.base === iron);
  const skillful = bonds.skillfulShip;
  const indom = bonds.indomShip;
  let value = 0;
  for (const it of poses) {
    const covered = it.cover ?? new Set();
    const others = poses.filter(unit => unit.uid !== it.uid);
    const power = it === mech ? 2.4 : it.ranged ? 1.3 : 1;
    const touches = paths.reduce((n, tile) => n + (covered.has(tile) ? 1 : 0), 0);
    const medical = it.rec.profession === 'MEDIC';
    if (it.terrain) value += terrainValue(it.terrain.get(it.tile), it, plan.dirOf(it.uid), it.early,
      others.some(unit => unit.rec.profession === 'MEDIC' && unit.cover?.has(it.tile)));
    const healing = medical || (bonds.docShip?.active && it.bonds.includes('docShip'));
    if (healing) value += others.filter(unit => covered.has(unit.tile)).length * 5;
    if (!medical) {
      value += power * Math.min(8, touches) * 2;
      for (const tile of covered) value += (leader.get(tile) ?? 0) * power * (mode === 'leader' ? 2 : 1);
      if (!normal && it.rec.attackKind !== 'none') {
        const backline = it.rec.profession === 'SNIPER' || it.rec.profession === 'CASTER';
        const adjacentStrike = backline && others.some(other => body?.strike?.has(other.tile) && tileDistance(it.at, other.at) === 1);
        value += leaderAttackPlacement([...covered].some(tile => leader.has(tile)), backline,
          Boolean(pressure.get(it.tile)?.ground), body?.strike?.has(it.tile), adjacentStrike, mode === 'backline');
      }
      if (supportEnabled && normal) {
        value += power * Math.min(15, [...covered].reduce((sum, tile) => {
          const route = pressure.get(tile);
          return sum + (route ? route.ground + (it.air ? route.air : 0) : 0);
        }, 0)) * (mode === 'wave' ? 2.5 : 1.2);
        if (it.ground) {
          const lane = pressure.get(it.tile);
          const coverFromOthers = others.some(other => other.rec.profession !== 'MEDIC' && other.cover?.has(it.tile));
          if (lane?.ground && coverFromOthers) value += mode === 'wave' ? 8 : 3;
        }
      }
    }
    if (skillful?.active && agile.some(a => skillfulCovers(a.at, it.at, skillful.layers ?? 0))) value += it === mech ? 145 : power * (normal ? 9 : 15);
    if (doctors.some(unit => unit.cover?.has(it.tile))) value += normal ? 6 : 12;
    if (it.scopes) {
      const far = paths.filter(tile => covered.has(tile) && scopeDistance(it.at, parseKey(tile)));
      value += it.scopes * Math.min(5, far.length) * 5;
      if (body?.centers?.length) {
        const intersects = [...covered].some(tile => body.tiles.has(tile));
        const atDistance = body.centers.some(tile => scopeDistance(it.at, tile));
        if (intersects && atDistance) value += it.scopes * (mode === 'scope' ? 100 : 30);
      } else if (leader.size) {
        value += it.scopes * far.reduce((sum, tile) => sum + (leader.get(tile) ?? 0), 0) * (mode === 'scope' ? 3 : 1);
      }
    }
    if (bonds.arcaneShip?.tier >= 2 && it.bonds.includes('arcaneShip')) value += Math.min(6, touches) * 2;
    if (mode === 'spread') value -= others.filter(unit => unit.at[0] === it.at[0] || unit.at[1] === it.at[1]).length * 0.75;
    if (normal && (mode === 'traits' || mode === 'stack') && it.traits.length) {
      for (const trait of it.traits) {
        const active = trait.bonds.filter(id => bonds[id]?.active && it.layerBonds.has(id)).length;
        if (!active) continue;
        if (trait.key === enemyDown) {
          const kills = paths.reduce((n, tile) => {
            if (!covered.has(tile)) return n;
            const allies = others.filter(unit => unit.rec.profession !== 'MEDIC' && unit.cover?.has(tile));
            return n + (allies.length ? 1 + 0.5 * Math.min(2, allies.length) : 0.25);
          }, 0);
          const multiplier = build === 'shapeshifter' && trait.bonds.includes('lethaniaShip') ? 4 : 3;
          value += active * Math.min(trait.limit, kills * trait.amount) * multiplier * (mode === 'stack' ? 1.8 : 1);
        }
        if (trait.key === skillStart) value += active * Math.min(trait.limit, touches * 1.7) * 2.2;
      }
    }
    if (it === mech) {
      const inRange = others.filter(unit => covered.has(unit.tile));
      const chance = indomRedeployChance(indom?.layers ?? 0);
      const feed = inRange.filter(unit => unit.base === gravel ||
        (unit.ground && unit.bonds.includes('indomShip') && unit.rec.tier <= 2));
      if (indom?.active && normal) {
        value += Math.min(2, feed.length) * (12 + 22 * chance) + (feed.some(unit => unit.base === gravel) ? 12 : 0);
        const frontGravel = feed.filter(unit => unit.base === gravel && isStraightAhead(it.at, unit.at, plan.dirOf(it.uid)));
        if (paths.some(tile => covered.has(tile) && pressure.get(tile)?.ground)) value += frontGravel.length * 34;
        if (mode === 'feed' && frontGravel.length === 2) value += 85;
      }
      value -= inRange.filter(unit => !feed.includes(unit) || (indom?.tier ?? 0) < 2).length *
        (!normal && guideEnabled('mech') ? 13 : 8);
    }
  }
  if (supportEnabled && normal && (mode === 'traits' || mode === 'stack')) {
    value += supportPositionValue(poses, paths, bonds, plan, build) * (mode === 'stack' ? 1.5 : 1);
  }
  return value;
}

export function* formationCandidates(match, player, chosen, baseline) {
  const data = player.gd || match.gd;
  const map = player.deployMap();
  const model = fieldModel(match, player, !match.wave);
  const leader = new Map();
  if (!match.wave) {
    for (const route of model.routes.filter(route => route.lead)) for (const tile of route.tiles) leader.set(tile, 3);
    for (const tile of model.lead?.tiles ?? []) leader.set(tile, 8);
  }
  const paths = [...new Set([...leader.keys(), ...model.routes.flatMap(route => route.tiles)])];
  const pressure = new Map();
  for (const route of model.routes) {
    const channel = route.fly ? 'air' : 'ground';
    const intensity = Math.min(4, Math.sqrt(Math.max(1, route.n)) * Math.pow(Math.max(100, route.hp) / 2000, 0.22));
    for (const tile of new Set(route.tiles)) {
      if (!pressure.has(tile)) pressure.set(tile, { ground: 0, air: 0 });
      pressure.get(tile)[channel] += intensity;
    }
  }
  if (!paths.length) return [];
  const active = chosen.filter(p => p.kind === 'chess' && baseline.has(p.uid) && data.chess(p.id));
  const board = new Map(active.map(p => [baseline.get(p.uid), p]));
  const hand = player.hand.filter(p => p && !active.includes(p));
  const bonds = computeBonds(data, { m: match, board, hand, layers: player.layers, bondCountBonus: player.bondCountBonus });
  if (active.length < 2) return [];
  const terrain = !match.isSolo && player._regulationRole
    ? terrainCells(match.stage, map, match.deployFieldOf(player), fieldTile, player.deviceOverrides, model.routes)
    : null;
  const units = active.map(piece => {
    const base = data.baseIdOf(piece.id);
    const record = data.chess(piece.id);
    const rec = base === iron ? mechRangeRecord(player, record) : rangeRec(player, record);
    const cls = placeClass(player, data.chess(piece.id));
    const tiles = legalTiles(map, cls).map(([r, c]) => tileKey(r, c));
    const ranges = new Map(tiles.map(key => [key, new Map(PLAN_DIRS.map(dir => [dir, new Set(rangeTiles(rec, ...parseKey(key), dir))]))]));
    const memberships = pieceBonds(data, piece, match.rules);
    const allTraits = layerTraits(data, rec, memberships);
    const traits = allTraits.filter(trait => [enemyDown, skillStart].includes(trait.key));
    return { uid: piece.uid, rec, cls, tiles, ranges, base, bonds: memberships, terrain, early: match.round <= 8,
      traits, layerBonds: player._regulationLayerBonds, air: !!rec.canHitFly,
      cadence: shortSkill(data, player, piece.id),
      elite: data.isGolden(piece.id),
      capacity: Math.max(0, ...allTraits.filter(trait => trait.bonds.some(id => bonds[id]?.active)).map(trait => trait.limit)),
      scopes: (piece.items ?? []).filter(item => scopeIds.has(item.id)).length, ranged: basePositionClass(rec) === 'ranged',
      ground: basePositionClass(rec) === 'melee' };
  });
  const variants = [];
  const cross = player._regulationCourtyardCenter;
  const weight = id => player._regulationLayerBonds?.has(id) ? 1 : 0;
  const normal = !!match.wave;
  const modes = normal ? (supportEnabled ? ['traits', 'wave', 'spread'] : ['traits', 'spread']) : ['leader', 'backline', 'spread'];
  if (normal && player._regulationRole !== 'guard' && player._regulationPreviewLayerValue) modes.unshift('stack');
  if (normal && player._regulationBuild === 'mech' && bonds.indomShip?.active &&
      units.filter(unit => unit.base === gravel).length >= 2) modes.unshift('feed');
  if (!normal && units.some(unit => unit.scopes &&
      (unit.base === iron || (player._regulationCourtyardFinal && unit.base === logos)))) modes.unshift('scope');
  if (normal && cross) {
    const fitted = crossPlans(baseline, units, cross, plan =>
      placementScore(units, plan, paths, leader, model.lead, 'wave', bonds, pressure, normal, player._regulationBuild));
    if (fitted.length) return fitted;
  }
  for (const mode of modes) {
    const traitsMode = mode === 'traits' || mode === 'stack';
    const score = plan => placementScore(units, plan, paths, leader, model.lead, mode, bonds, pressure, normal, player._regulationBuild) +
      regulationPositionValue(match, player, plan, active, weight) * (mode === 'stack' ? 4 : traitsMode ? 2 : 1) +
      (traitsMode && player._regulationCoopVision ? visionCourtyardValue(units, plan, cross) : 0);
    const build = player._regulationBuild;
    const recipient = build === 'dur-nar-courtyard' ? 'chess_char_4_23_a' : build === 'morph-trio' ? heyak : null;
    let current = traitsMode && recipient ? courtyardSeed(baseline, units, score, recipient) : baseline;
    let best = score(current);
    const supporters = units.filter(unit => supportEnabled && traitsMode && positionSupport.has(unit.base));
    const order = supporters.length ?
      [...units.filter(unit => !supporters.includes(unit)).sort((a, b) => b.capacity - a.capacity), ...supporters, ...supporters] : units;
    for (const unit of order) {
      const from = current.get(unit.uid);
      const occupied = new Set(current.values());
      let winner = current;
      const moveToAura = player._regulationBuild === 'mech' && bonds.skillfulShip?.active &&
        (unit.base === iron || unit.bonds.includes('skillfulShip'));
      const moveFar = moveToAura || unit.base === gravel || supporters.includes(unit) || (traitsMode && unit.traits.some(t => t.key === enemyDown)) ||
        (!normal && (unit.scopes || unit.ranged));
      for (const key of unit.tiles) {
        if (!moveFar && tileDistance(parseKey(from), parseKey(key)) > 2) continue;
        const other = units.find(p => p.uid !== unit.uid && current.get(p.uid) === key);
        if (other && !canPlace(map, other.cls, ...parseKey(from))) continue;
        if (!other && key !== from && occupied.has(key)) continue;
        for (const dir of PLAN_DIRS) {
          const plan = clonePlan(current);
          plan.set(unit.uid, key);
          plan.dirs.set(unit.uid, dir);
          if (other) plan.set(other.uid, from);
          const value = score(plan);
          if (value > best + 0.1) {
            winner = plan;
            best = value;
          }
        }
      }
      current = winner;
      yield;
    }
    if (current !== baseline) variants.push(current);
  }
  return variants;
}
