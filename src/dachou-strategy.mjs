import { adaptiveCandidatePlansSteps, arrangeSteps, buyLoopSteps, botUseCommand, createBotPrepSteps, equipItems } from './bot.js';
import { distributeVictoriaGear, faceJessica, useVictoriaPager } from './victoria.mjs';
import { applyFormationGoals, constrainCourtyardPlans, formationCandidates } from './build-formations.mjs';
import { adjustSearch, carryMode } from './coop-review.mjs';
import { constrainGravelPlans, readyWithGravelInFront } from './gravel-formation.mjs';
import { amiya, archetto, arcaneGear, blackKey, bridge, czerny, earlyLethania, guideEnabled, heyak, holdMechAtTwo, letoEncore, logos, mirrorwright, mon3tr, muelsyse, pepe, sandal, shapeshifterShopLevel, silverash, trioMorphTargets, wisadel } from './guide-training.mjs';
import { commandView } from './bandCommands.js';
import { strategyRoutes } from './dachou-model.mjs';
import { specialistBuilds } from './specialist-builds.mjs';
import { isTrio, mechCore } from './formation-rules.mjs';

export const mechBand = 'band_mech';
const revised = process.env.REGULATION_FORMATIONS !== '0';
const { iron, greyy, cloud, gravel } = mechCore;
const phones = ['chess_item_2_06_e_a', 'chess_item_2_06_e_b'];
const gravelGear = ['chess_item_1_05_e_a', 'chess_item_1_05_e_b', 'chess_item_2_01_e_a', 'chess_item_2_01_e_b'];
const flags = ['chess_item_4_04_e_a', 'chess_item_4_04_e_b'];
const scopes = ['chess_item_3_02_e_a', 'chess_item_3_02_e_b'];
const gloves = ['chess_item_2_10_e_a', 'chess_item_2_10_e_b'];
const ice = ['chess_item_4_10_e_a', 'chess_item_4_10_e_b'];
const drums = ['chess_item_4_09_e_a', 'chess_item_4_09_e_b'];
const morph = 'chess_item_6_03_e_a';
const vivianna = 'chess_char_5_11_a';
const berry = 'chess_char_5_01_a';
const schedules = [[7, 5], [9, 7], [14, 9]];

function findUnit(data, player, base, eligible) {
  return player.allChess().filter(p => data.baseIdOf(p.id) === base && (!eligible || eligible(p)))
    .sort((a, b) => Number(data.isGolden(b.id)) - Number(data.isGolden(a.id)))[0];
}

const hasMorph = piece => Boolean(piece?.items?.some(item => item.id === morph));
const hasGear = (piece, items) => Boolean(piece?.items?.some(item => items.includes(item.id)));

const specialistName = route => strategyRoutes[route]?.replace(/-(accelerated|reserve)$/, '');
export const openingBand = route => specialistBuilds[specialistName(route)]?.bands[0] ?? (route < 3 ? mechBand :
  [3, 5, 6].includes(route) ? 'band_bonus' : 'band_damaztic');
export const buildForRoute = route => specialistBuilds[specialistName(route)] ? specialistName(route) :
  route < 3 ? 'mech' : route >= 9 ? 'morph-trio' : openingBand(route) === 'band_bonus' ? 'encore' : 'shapeshifter';
export const openingBands = route => specialistBuilds[buildForRoute(route)]?.bands ?? [openingBand(route)];

export function selectOpening(match, player, route, fallback) {
  const data = player.gd || match.gd;
  const band = openingBands(route).find(id => data.bandIds().includes(id) && !match.bandTaken(id, player.playerId));
  if (band) {
    match.rngBots();
    return band;
  }
  return fallback(match, player);
}

function updatePlan(match, player, route) {
  if (specialistBuilds[buildForRoute(route)]) return updateSpecialist(match, player, route);
  if (route >= 3) return updateAlternative(match, player, route);
  const data = player.gd || match.gd;
  const [release, refreshes] = schedules[route];
  const mech = findUnit(data, player, iron);
  const elite = mech && data.isGolden(mech.id);
  const useGuide = guideEnabled('mech') || (player._regulationStack === 'layers' && route !== 0);
  const own = player.allChess();
  const gravelCopies = own.filter(piece => data.baseIdOf(piece.id) === gravel).length;
  const indomDistinct = new Set(own.filter(piece => data.chess(piece.id)?.bonds.includes('indomShip'))
    .map(piece => data.baseIdOf(piece.id))).size;
  const findCloud = match.round <= 6 && player.shop.level <= 2 && player.lp > 10 && !findUnit(data, player, cloud);
  const hold = match.round < data.bossRound && (findCloud || (useGuide ?
    player._guideMechExit === undefined && holdMechAtTwo({ round: match.round, release, lp: player.lp, elite, gravelCopies, indomDistinct }) :
    match.round < release && (!elite || route === 2)));
  const priorities = [['skillfulShip', 5], ['indomShip', 5], ['kazimierzShip', 4], ['preciShip', 2], ['ursusShip', 3], ['miraShip', 2]];
  const bonds = priorities.filter(([id]) => match.bondPlayable(id)).map(([id, priority]) => ({ id, priority }));
  if (useGuide && !hold && player._guideMechExit === undefined) player._guideMechExit = match.round;
  const openAt = player._guideMechExit ?? (elite ? Math.min(release, match.round) : release);
  const target = Math.min(6, Math.max(2, 3 + match.round - openAt));
  const buy = [cloud, greyy, gravel];
  if (match.round > 6) buy.push('chess_char_3_26_a', 'chess_char_4_13_a');
  if (indomDistinct < 3 && match.bondPlayable('indomShip')) buy.push('chess_char_1_10_a');
  const keep = Object.values(mechCore).flatMap(id => [id, data.chess(id)?.goldenId].filter(Boolean));
  const plan = {
    bonds, buy, keep,
    economy: hold ? { level: match.round === 1 ? 1 : 2, holdLevel: true, maxRefreshes: refreshes, why: '前期找云迹、简易通讯机和砾' } :
      { level: target, reserve: 1, maxRefreshes: refreshes },
    items: {
      buy: [...(hold ? phones : []), ...scopes, ...gravelGear, ...flags],
      equip: [...phones.map(id => ({ id, target: iron })), ...scopes.map(id => ({ id, target: iron })), ...gravelGear.map(id => ({ id, target: gravel })),
        ...flags.map(id => ({ id, target: iron }))],
    },
  };
  player._botSelf = { round: match.round, plan };
}

function switchCourtyardToHeyak(match, player, data) {
  if (player._regulationCourtyardSwitched || match.round < 11 || !findUnit(data, player, heyak)) return false;
  if (match.round < 13 && player.lp > 12 && findUnit(data, player, archetto) &&
      !(match.round === 12 && (player.bonds.preciShip?.active || !match.bondPlayable('preciShip')))) return false;
  player._regulationCourtyardSwitched = true;
  return true;
}

function updateSpecialist(match, player, route) {
  const build = buildForRoute(route);
  const spec = specialistBuilds[build];
  const data = player.gd || match.gd;
  const tempo = strategyRoutes[route].endsWith('-accelerated') ? -1 : strategyRoutes[route].endsWith('-reserve') ? 1 : 0;
  const variant = build === 'dur-nar-courtyard' && ({ archetto, heyak })[player._regulationCourtyardCore];
  const teamVision = player._regulationCoopVision && variant === archetto;
  const extraFunds = variant && player.funds >= data.income(match.round) + 2;
  const hardVision = teamVision && match.modeId === 'mode_multi_hard';
  const schedule = hardVision ? [2, 3, 5, 8, 11] : teamVision ? [2, 3, 6, 9, 13] :
    extraFunds ? [2, 3, 5, 8, 13] : spec.schedule;
  const level = 1 + schedule.filter(round => match.round >= Math.max(2, round + tempo)).length;
  const requested = match.wave && variant;
  const lead = Boolean(variant && !match.wave && match.round >= data.bossRound);
  player._regulationCourtyardFinal = lead;
  if (requested === heyak) switchCourtyardToHeyak(match, player, data);
  const bridgeWithArchetto = requested === heyak && !player._regulationCourtyardSwitched;
  const cross = bridgeWithArchetto ? archetto : requested;
  const precisionFirst = teamVision && (player.layers.visiShip >= 100 || player.bonds.visiShip?.active);
  const coopBonds = precisionFirst ? ['preciShip', 'visiShip', 'skillfulShip'] : ['visiShip', 'preciShip', 'skillfulShip'];
  const emphasis = requested === archetto ? (teamVision ? coopBonds :
    ['skillfulShip', 'visiShip', 'preciShip']) :
    bridgeWithArchetto ? ['preciShip', 'visiShip'] :
      requested === heyak || lead ? ['preciShip', 'arcaneShip'] : [];
  player._regulationCourtyardCenter = cross || null;
  player._regulationCourtyardBonds = emphasis.filter(id => match.bondPlayable(id));
  const priorities = [...new Set([...emphasis, ...Object.keys(spec.bonds)])].filter(id => match.bondPlayable(id));
  const supports = ['chess_char_4_26_a', amiya];
  const core = cross ? [cross, requested, ...supports, ...spec.core.filter(id => id !== 'chess_char_4_23_a')] : spec.core;
  const early = requested === archetto ? ['chess_char_1_09_a', 'chess_char_1_13_a', cloud, greyy] :
    requested === heyak ? ['chess_char_1_07_a', 'chess_char_2_01_a', greyy, 'chess_char_2_24_a',
      ...(bridgeWithArchetto ? [bridge, sandal] : [])] : [];
  const visionTargets = hardVision ? [bridge, 'chess_char_3_20_a', greyy] :
    [bridge, sandal, 'chess_char_3_20_a', 'chess_char_1_07_a',
    'chess_char_2_01_a', 'chess_char_2_24_a', 'chess_char_2_05_a', greyy, 'chess_char_1_06_a', mirrorwright];
  const ownArchetto = teamVision && findUnit(data, player, archetto);
  const ownWarfarin = teamVision && findUnit(data, player, supports[0]);
  const holdVisionShop = teamVision && !hardVision && requested && player.lp > 10 &&
    ((player.shop.level === 3 && !ownArchetto && match.round < 7) ||
     (player.shop.level === 4 && ownArchetto && !ownWarfarin && match.round < 10));
  const precisionTargets = [heyak, 'chess_char_5_15_a', 'chess_char_5_23_a', 'chess_char_3_05_a', 'chess_char_3_14_a'];
  const buy = teamVision && requested && match.round >= 3 ?
    [archetto, ...supports, ...precisionTargets, ...visionTargets, mon3tr] : [...core, ...early, ...spec.early];
  if (requested && match.round <= 8 && match.bondPlayable('visiShip') && findUnit(data, player, mirrorwright)) {
    early.push(bridge, 'chess_char_3_20_a');
  }
  const items = Object.values(data.raw.items).filter(item =>
    spec.itemBonds?.includes(item.giveBondId) && match.bondPlayable(item.giveBondId))
    .map(item => item.id);
  const guest = player._regulationFixedDiy && player.diyBring?.[0];
  if (guest && (build === 'stalwart-victoria' || (variant && match.round >= 12))) buy.unshift(guest);
  player._botSelf = { round: match.round, plan: {
    bonds: priorities.map((id, index) => ({ id, priority: Math.max(1, 5 - index) })),
    buy: [...new Set([...(variant && match.round >= 12 ? [logos] : []), ...buy])],
    ...(variant ? { keep: [logos, ...(guest ? [guest] : []), ...(cross ? [cross, ...supports] : [])] } : {}),
    economy: { level: lead ? data.maxShopLevel : level,
      holdLevel: Boolean(holdVisionShop),
      maxRefreshes: lead || teamVision || bridgeWithArchetto || tempo === 1 ? 8 : 6 },
    items: { buy: variant && match.round >= 9 ? [...items, ...scopes] : items, ...(variant && { keep: scopes }) },
  } };
}

function updateAlternative(match, player, route) {
  const build = buildForRoute(route);
  const trio = isTrio(build);
  const morphTrio = build === 'morph-trio';
  const data = player.gd || match.gd;
  const useGuide = guideEnabled(trio ? 'encore' : 'shapeshifter');
  const priorities = trio ? [['skillfulShip', 5], ['preciShip', 5], ['arcaneShip', 5]] :
    [['lethaniaShip', 5], ['arcaneShip', 5], ['preciShip', 4], ['docShip', 4]];
  const bonds = priorities.filter(([id]) => match.bondPlayable(id)).map(([id, priority]) => ({ id, priority }));
  const buy = trio ? [heyak, pepe, silverash, amiya, mon3tr, 'chess_char_1_07_a', 'chess_char_1_09_a', 'chess_char_1_13_a', greyy, cloud] :
    [czerny, greyy, heyak, 'chess_char_6_08_a'];
  const tempo = morphTrio ? [3, 5, 6][route - 9] : route;
  const encoreSchedule = tempo === 5 ? [2, 4, 6, 8] : tempo === 6 ? [2, 6, 8, 11] : [2, 5, 7, 10];
  const shapeSchedule = route === 7 ? [1, 4, 6, 8] : route === 8 ? [1, 6, 9, 12] : [1, 5, 7, 9];
  const shop = player.shop.level;
  const owned = id => findUnit(data, player, id);
  const hasHeyak = !!owned(heyak);
  const ew = morphTrio ? player.diyBring?.find(id => player.diy?.[id]?.charId === wisadel) : null;
  const canConvertEw = ew && match.bondPlayable('arcaneShip');
  const findsTierFour = !trio && Boolean(hasHeyak || owned(blackKey));
  const canHoldTransitionShop = !trio && useGuide && !player._regulationStack && shop === 3 && !findsTierFour;
  if (match.round === 7) {
    player._regulationHoldTransitionShop = canHoldTransitionShop && player.lp <= 15;
  }
  const holdTransitionShop = match.round <= 8 && player._regulationHoldTransitionShop === true && canHoldTransitionShop;
  const level = !trio && useGuide ? shapeshifterShopLevel({ round: match.round, route, lp: player.lp, shop, hasHeyak,
    hasFinisher: !!(owned(vivianna) || owned(berry) || owned('chess_char_4_02_a')),
    findsTierFour }) :
    1 + (trio ? encoreSchedule : shapeSchedule).filter(round => match.round >= round).length;
  if (!trio && useGuide && match.bondPlayable('visiShip') && match.round <= 9 && player.lp >= 10) {
    buy.unshift(archetto, shop >= 4 ? sandal : bridge);
    if (shop >= 4 && !owned(sandal)) buy.push(bridge);
  }
  if (trio && match.round < data.bossRound && data.mergeCount('chess_char_2_19_a') === 2) {
    buy.push('chess_char_2_19_a');
  }
  if (ew) buy.unshift(ew);
  if (useGuide && shop >= 3 && (shop < 5 || !hasHeyak)) buy.push(blackKey);
  const earlyLethi = !trio && match.bondPlayable('lethaniaShip') && match.round <= 7;
  if (!trio && match.bondPlayable('lethaniaShip')) {
    buy.unshift(...(earlyLethi ? [...earlyLethania, blackKey, berry] : [blackKey, berry, letoEncore]));
  }
  const plan = {
    bonds, buy,
    economy: { level: holdTransitionShop ? shop : level, holdLevel: holdTransitionShop, maxRefreshes: [5, 7].includes(tempo) ? 6 : [6, 8].includes(tempo) ? 9 : 7,
      reserve: [6, 8].includes(tempo) ? 2 : 1 },
  };
  if (!trio && match.bondPlayable('lethaniaShip')) {
    const keep = earlyLethi ? earlyLethania : [letoEncore];
    plan.keep = keep.flatMap(id => [id, data.chess(id)?.goldenId].filter(Boolean));
  }
  if (!trio) plan.items = { buy: drums, keep: [morph, ...drums] };
  if (trio) {
    const conversions = [...(morphTrio ? [[heyak, gloves], [pepe, scopes]] : []), ...(canConvertEw ? [[ew, arcaneGear]] : [])];
    const wanted = conversions.filter(([base, items]) =>
      match.bondPlayable(trioMorphTargets[base] ?? 'arcaneShip') && !(owned(base)?.items ?? []).some(it => items.includes(it.id)));
    plan.items = { buy: wanted.flatMap(([, items]) => items),
      keep: morphTrio ? [morph, ...wanted.flatMap(([, items]) => items)] : [] };
    if (canConvertEw && match.round >= data.bossRound - 2 && !hasMorph(owned(ew)) &&
        !player.itemCards().some(item => item.id === morph)) {
      buy.unshift(muelsyse);
      if (owned(ew) && Object.keys(trioMorphTargets).every(base => hasMorph(owned(base)))) {
        plan.economy.level = data.maxShopLevel;
      }
    }
    if (morphTrio && owned(silverash) && owned(heyak)?.items?.some(item => item.id === morph) &&
        data.equipSlots(owned(heyak).id) > owned(heyak).items.length && !owned(heyak).items.some(item => ice.includes(item.id))) {
      plan.items.buy.push(...ice);
      plan.items.equip = ice.map(id => ({ id, target: heyak }));
    }
  }
  player._botSelf = { round: match.round, plan };
}

function equipGuidePair(match, player) {
  const build = player._regulationBuild;
  if (build === 'encore') return;
  if (build === 'morph-trio') {
    const data = player.gd || match.gd;
    const pairs = Object.entries(trioMorphTargets);
    const ew = player.diyBring?.find(id => player.diy?.[id]?.charId === wisadel);
    if (ew && match.round >= data.bossRound) pairs.push([ew, 'arcaneShip']);
    for (const [base, bond] of pairs) {
      if (!match.bondPlayable(bond)) continue;
      const target = findUnit(data, player, base);
      if (!target) continue;
      const worn = target.items ?? [];
      const hasMorph = worn.some(item => item.id === morph);
      const hasGear = worn.some(item => data.item(item.id)?.giveBondId === bond);
      if (hasMorph && hasGear) continue;
      const equipment = player.itemCards();
      const gear = hasGear ? null : equipment.find(item => data.item(item.id)?.giveBondId === bond);
      const charm = hasMorph ? null : equipment.find(item => item.id === morph);
      if ((!hasGear && !gear) || (!hasMorph && !charm)) continue;
      const displaced = worn.filter(item => item.id !== morph && data.item(item.id)?.giveBondId !== bond);
      const spare = data.equipSlots(target.id) - worn.length;
      if (spare + displaced.length < Number(!hasGear) + Number(!hasMorph)) continue;
      for (const item of [gear, charm].filter(Boolean)) {
        const current = player.find(target.uid)?.piece;
        const replace = current.items.length >= data.equipSlots(current.id) ? displaced.shift()?.uid : null;
        if (!player.equip(item.uid, current.uid, replace)?.ok) break;
      }
    }
    return;
  }
  if (build !== 'shapeshifter' || !match.bondPlayable('lethaniaShip')) return;
  const data = player.gd || match.gd;
  const target = findUnit(data, player, heyak, piece => !hasMorph(piece));
  if (!target) return;
  const drum = player.itemCards().find(item => drums.includes(item.id));
  const charm = player.itemCards().find(item => item.id === morph);
  const worn = target.items ?? [];
  if (!hasGear(target, drums) && drum && (charm || worn.length < data.equipSlots(target.id))) {
    const replace = worn.length >= data.equipSlots(target.id) ? worn[0]?.uid : null;
    player.equip(drum.uid, target.uid, replace);
  }
  const carrier = player.find(target.uid)?.piece;
  if (charm && hasGear(carrier, drums) && player._regulationMorphAllowed?.(carrier, charm)) {
    const replace = carrier.items.length >= data.equipSlots(carrier.id) ? carrier.items.find(item => !drums.includes(item.id))?.uid : null;
    player.equip(charm.uid, carrier.uid, replace);
  }
}

function buyTargetGear(match, player) {
  const data = player.gd || match.gd;
  if (match.round <= 6 && !findUnit(data, player, cloud)) {
    const cloudSlot = player.shop.slots.findIndex(offer => offer && !offer.sold && offer.id === cloud);
    if (cloudSlot >= 0 && player.buy(cloudSlot)?.ok) return;
  }
  const mech = findUnit(data, player, iron);
  if (!mech) return;
  const upgrades = player.shop.level === 2 && !data.isGolden(mech.id) ? phones : [];
  const room = (mech.items?.length ?? 0) < data.equipSlots(mech.id);
  const replacement = mech.items?.find(piece => !scopes.includes(piece.id));
  let item = player.itemCards().find(piece => upgrades.includes(piece.id));
  if (!item && (room || replacement)) item = player.itemCards().find(piece => scopes.includes(piece.id));
  if (!item) {
    const slot = player.shop.slots.findIndex(offer => offer && !offer.sold &&
      (upgrades.includes(offer.id) || (scopes.includes(offer.id) && (room || replacement || player.completesItemMerge(offer.id)))));
    if (slot < 0) {
      const missing = [cloud, greyy, gravel].filter(id => !findUnit(data, player, id));
      const target = missing.find(id => player.shop.slots.some(offer => offer && !offer.sold && offer.id === id));
      const extra = match.round < data.bossRound && [cloud, gravel].find(id =>
        player._regulationWantsCopy?.(id) && player.shop.slots.some(offer => offer && !offer.sold && offer.id === id));
      const purchase = target ?? (extra || greyy);
      const owned = findUnit(data, player, purchase);
      if (!owned || !data.isGolden(owned.id) || extra === purchase) {
        const source = player.shop.slots.findIndex(offer => offer && !offer.sold && offer.id === purchase);
        if (source >= 0) player.buy(source);
      }
    } else {
      player.buy(slot);
    }
    item = player.itemCards().find(piece => upgrades.includes(piece.id));
    if (!item && (room || replacement)) item = player.itemCards().find(piece => scopes.includes(piece.id));
  }
  const current = findUnit(data, player, iron);
  if (item && current) player.equip(item.uid, current.uid, scopes.includes(item.id) && !room ? replacement?.uid : null);
}

function buyConversionSource(match, player) {
  const data = player.gd || match.gd;
  const build = player._regulationBuild;
  const hasItem = ids => player.itemCards().some(item => ids.includes(item.id)) ||
    player.allChess().some(piece => hasGear(piece, ids));
  let target;
  if (build === 'shapeshifter' && match.bondPlayable('lethaniaShip') && !hasItem(drums)) {
    target = czerny;
  }
  if (build === 'morph-trio' && player._botSelf.plan.buy.includes(muelsyse) &&
      !player.itemCards().some(item => item.id === morph)) {
    const ew = player.diyBring?.find(id => player.diy?.[id]?.charId === wisadel);
    if (ew && !hasMorph(findUnit(data, player, ew))) target = muelsyse;
  }
  if (!target) return;
  const slot = player.shop.slots.findIndex(offer => offer && !offer.sold && offer.id === target);
  if (slot >= 0) player.buy(slot);
}

function* phoneLoop(match, player, options) {
  const buyAndEquip = () => {
    if (player._regulationBuild === 'stalwart-victoria') useVictoriaPager(player);
    if (player.bandId === mechBand) buyTargetGear(match, player);
    else buyConversionSource(match, player);
    equipGuidePair(match, player);
  };
  buyAndEquip();
  for (const step of buyLoopSteps(match, player, options)) {
    buyAndEquip();
    yield step;
  }
  buyAndEquip();
}

function markCourtyardCarry(match, player) {
  if (player.bandId !== 'band_limit' || player._regulationBuild !== 'dur-nar-courtyard' || !match.wave) return;
  const view = commandView(player);
  if (!view?.usable) return;
  const data = player.gd || match.gd;
  const center = player._regulationCourtyardCenter;
  const priorities = center ? [center] : ['chess_char_4_23_a', pepe, cloud];
  const onBoard = new Set([...player.board.values()].map(piece => piece.uid));
  const targets = view.targets.filter(target => onBoard.has(target.uid));
  const base = target => data.baseIdOf(player.find(target.uid)?.piece.id);
  const pick = priorities.map(id => targets.find(target => base(target) === id)).find(Boolean);
  if (pick) player.useCommand(view.effectId, pick);
}

function equipCourtyardFinisher(match, player) {
  if (!player._regulationCourtyardFinal) return;
  const data = player.gd || match.gd;
  const target = findUnit(data, player, logos);
  if (!target || hasGear(target, scopes)) return;
  const item = player.itemCards().filter(it => scopes.includes(it.id))
    .sort((a, b) => Number(data.item(b.id)?.isGolden) - Number(data.item(a.id)?.isGolden))[0];
  if (!item) return;
  const worn = target.items ?? [];
  const replace = worn.length >= data.equipSlots(target.id) ? worn.at(-1)?.uid : null;
  player.equip(item.uid, target.uid, replace);
}

const prep = createBotPrepSteps({
  equipItems(match, player) {
    if (player._regulationBuild === 'stalwart-victoria') distributeVictoriaGear(match, player);
    equipCourtyardFinisher(match, player);
    equipItems(match, player);
    if (player._regulationBuild === 'dur-nar-courtyard') {
      if (match.wave && player._regulationCourtyardCore === 'heyak' &&
          switchCourtyardToHeyak(match, player, player.gd || match.gd)) {
        player._regulationCourtyardCenter = heyak;
        player._regulationCourtyardBonds = ['preciShip', 'arcaneShip'].filter(id => match.bondPlayable(id));
        applyFormationGoals(match, player, 'dur-nar-courtyard');
      }
      markCourtyardCarry(match, player);
    } else if (player.command) botUseCommand(match, player, true);
  },
  buyLoopSteps: phoneLoop,
  ready(player) {
    if (player._regulationBuild === 'stalwart-victoria') {
      distributeVictoriaGear(player.m, player);
      faceJessica(player);
    }
    equipCourtyardFinisher(player.m, player);
    if (player._regulationCourtyardCenter) markCourtyardCarry(player.m, player);
    return readyWithGravelInFront(player);
  },
  arrangeSteps: (match, player, options) => arrangeSteps(match, player,
    { ...options, candidatePlans: adaptiveCandidatePlansSteps, finalCandidates: revised ? formationCandidates : null,
      constrainPlans: (m, ps, pieces, plans) =>
        ps._regulationCourtyardCenter ? constrainCourtyardPlans(m, ps, pieces, plans) : constrainGravelPlans(m, ps, pieces, plans),
      adaptive: match.botRehearsal > 1 }),
});

function transformSpare(player, view) {
  if (!view.usable) return;
  const data = player.gd;
  const spare = view.targets.map(target => player.find(target.uid)).filter(loc => {
    if (loc?.area !== 'hand') return false;
    const piece = loc.piece;
    const unit = data.chess(piece.id);
    return unit && unit.tier < 6 && !data.isGolden(piece.id) && !piece.items?.length &&
      !unit.bonds.includes('egirShip') && !unit.bonds.includes('skillfulShip');
  }).sort((a, b) => data.tierOf(b.piece.id) - data.tierOf(a.piece.id))[0];
  if (spare) player.useCommand(view.effectId, { uid: spare.piece.uid });
}

export function* startDachou(match, player, options, route) {
  if (!player.alive || player.ready) return null;
  updatePlan(match, player, route);
  const build = buildForRoute(route);
  const data = player.gd || match.gd;
  const mirror = data.chess(mirrorwright);
  const plan = player._botSelf.plan;
  player._regulationMirrorTransition = Boolean(match.wave && match.round <= 8 && mirror && !match.chessExcluded(mirror));
  if (player._regulationMirrorTransition) {
    plan.buy = [mirrorwright, ...plan.buy];
    plan.keep = [mirrorwright, ...(plan.keep ?? [])];
  }
  if (revised) applyFormationGoals(match, player, build);
  if (plan.economy) adjustSearch(match, player, plan.economy);
  if (build === 'stalwart-victoria' && revised) useVictoriaPager(player);
  const earlyUpgrade = player._regulationCourtyardCenter && match.round >= 3 && match.round <= 8 &&
    player.shop.level < Math.min(4, player._botSelf.plan.economy.level) &&
    player.lp >= 13 && player.allChess().filter(piece => data.baseIdOf(piece.id) !== mirrorwright).length >=
      Math.min(3, player.shop.level);
  if (earlyUpgrade && carryMode(match, player) !== 'defend' && !player._botSelf.plan.economy.holdLevel &&
      player.funds >= Math.max(0, player.shop.upgradePrice)) player.levelUp();
  const seeksFinisher = build === 'dur-nar-courtyard' && player._regulationCourtyardCore &&
    player._botSelf.plan.buy.includes(logos) && !findUnit(data, player, logos) &&
    player.shop.level === data.maxShopLevel - 1;
  if (seeksFinisher && (player._regulationCourtyardFinal ||
      (match.round === data.bossRound - 1 && player.lp > 8))) {
    const reserve = player._regulationCourtyardFinal ? 2 : 3;
    if (player.funds >= Math.max(0, player.shop.upgradePrice) + reserve) player.levelUp();
  }
  const focusShop = (player._regulationCoopVision && carryMode(match, player) !== 'defend' && match.modeId !== 'mode_multi_hard' &&
    player._regulationCourtyardCenter && match.round >= 3 &&
    player.lp >= 12 && player.allChess().length >= Math.min(4, player.deployCap)) ||
    (build === 'mech' && match.round <= 6 && findUnit(data, player, iron));
  player._regulationShopChess = focusShop ? id => plan.buy.includes(data.baseIdOf(id)) : null;
  player.autoPickCommands();
  const command = build === 'quintus-egir' && commandView(player);
  if (command?.bandId === 'band_mess') transformSpare(player, command);
  else botUseCommand(match, player);
  return yield* prep.prepBegin(match, player, options);
}

export const endDachou = prep.prepEnd;
