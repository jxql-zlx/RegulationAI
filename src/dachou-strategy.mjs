import { adaptiveCandidatePlansSteps, arrangeSteps, buyLoopSteps, botUseCommand, createBotPrepSteps, LayoutPlan, rangeRec, rangeTiles } from './bot.js';
import { canPlace, parseKey, placeClass } from './board.js';
import { applyFormationGoals, formationCandidates } from './build-formations.mjs';
import { amiya, archetto, arcaneGear, blackKey, bridge, earlyLethania, guideEnabled, heyak, holdMechAtTwo, letoEncore, mon3tr, pepe, sandal, shapeshifterShopLevel, silverash, trioMorphTargets, wisadel } from './guide-training.mjs';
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

function findUnit(data, player, base) {
  return player.allChess().filter(p => data.baseIdOf(p.id) === base)
    .sort((a, b) => Number(data.isGolden(b.id)) - Number(data.isGolden(a.id)))[0];
}

export const openingBand = route => route < 3 ? mechBand :
  [3, 5, 6].includes(route) ? 'band_bonus' : 'band_damaztic';
export const buildForRoute = route => route < 3 ? 'mech' : route >= 9 ? 'morph-trio' :
  openingBand(route) === 'band_bonus' ? 'encore' : 'shapeshifter';

export function selectOpening(match, player, route, fallback) {
  const data = player.gd || match.gd;
  const band = openingBand(route);
  if (data.bandIds().includes(band) && !match.bandTaken(band, player.playerId)) {
    match.rngBots();
    return band;
  }
  return fallback(match, player);
}

function updatePlan(match, player, route) {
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
  const hold = match.round < data.bossRound && (useGuide ?
    player._guideMechExit === undefined && holdMechAtTwo({ round: match.round, release, lp: player.lp, elite, gravelCopies, indomDistinct }) :
    match.round < release && (!elite || route === 2));
  const priorities = [['skillfulShip', 5], ['indomShip', 5], ['kazimierzShip', 4], ['preciShip', 2], ['ursusShip', 3], ['miraShip', 2]];
  const bonds = priorities.filter(([id]) => match.bondPlayable(id)).map(([id, priority]) => ({ id, priority }));
  if (useGuide && !hold && player._guideMechExit === undefined) player._guideMechExit = match.round;
  const openAt = player._guideMechExit ?? (elite ? Math.min(release, match.round) : release);
  const target = Math.min(6, Math.max(2, 3 + match.round - openAt));
  const buy = [greyy, cloud, gravel, 'chess_char_3_26_a', 'chess_char_4_13_a'];
  if (indomDistinct < 3 && match.bondPlayable('indomShip')) buy.push('chess_char_1_10_a');
  const keep = Object.values(mechCore).flatMap(id => [id, data.chess(id)?.goldenId].filter(Boolean));
  const plan = {
    bonds, buy, keep,
    economy: hold ? { level: useGuide && match.round === 1 ? 1 : 2, holdLevel: true, maxRefreshes: refreshes, why: '追简易通讯机和砾' } :
      { level: target, reserve: 1, maxRefreshes: refreshes },
    items: {
      buy: [...(hold ? phones : []), ...scopes, ...gravelGear, ...flags],
      equip: [...phones.map(id => ({ id, target: iron })), ...scopes.map(id => ({ id, target: iron })), ...gravelGear.map(id => ({ id, target: gravel })),
        ...flags.map(id => ({ id, target: iron }))],
    },
  };
  player._botSelf = { round: match.round, plan };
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
    ['chess_char_3_01_a', greyy, heyak, 'chess_char_6_08_a'];
  const tempo = morphTrio ? [3, 5, 6][route - 9] : route;
  const encoreSchedule = tempo === 5 ? [2, 4, 6, 8] : tempo === 6 ? [2, 6, 8, 11] : [2, 5, 7, 10];
  const shapeSchedule = route === 7 ? [1, 4, 6, 8] : route === 8 ? [1, 6, 9, 12] : [1, 5, 7, 9];
  const shop = player.shop.level;
  const owned = id => findUnit(data, player, id);
  const hasHeyak = !!owned(heyak);
  const ew = Object.keys(player.diy ?? {}).find(id => player.diy[id].charId === wisadel && player.diyBring?.includes(id));
  const level = !trio && useGuide ? shapeshifterShopLevel({ round: match.round, route, lp: player.lp, shop, hasHeyak,
    hasFinisher: !!(owned(vivianna) || owned(berry) || owned('chess_char_4_02_a')),
    findsTierFour: !!(owned(blackKey) || hasHeyak) }) :
    1 + (trio ? encoreSchedule : shapeSchedule).filter(round => match.round >= round).length;
  if (!trio && useGuide && match.bondPlayable('visiShip') && match.round <= 9 && player.lp >= 10) {
    buy.unshift(archetto, shop >= 4 ? sandal : bridge);
    if (shop >= 4 && !owned(sandal)) buy.push(bridge);
  }
  if (trio && match.round < data.bossRound && data.mergeCount('chess_char_2_19_a') === 2) {
    buy.push('chess_char_2_19_a');
  }
  if (trio && ew && match.bondPlayable('arcaneShip')) buy.unshift(ew);
  if (useGuide && shop >= 3 && (shop < 5 || !hasHeyak)) buy.push(blackKey);
  const earlyLethi = !trio && match.bondPlayable('lethaniaShip') && match.round <= 7;
  if (!trio && match.bondPlayable('lethaniaShip')) {
    buy.unshift(...(earlyLethi ? [...earlyLethania, blackKey, berry] : [blackKey, berry, letoEncore]));
  }
  const plan = {
    bonds, buy,
    economy: { level, maxRefreshes: [5, 7].includes(tempo) ? 6 : [6, 8].includes(tempo) ? 9 : 7,
      reserve: [6, 8].includes(tempo) ? 2 : 1 },
  };
  if (!trio && match.bondPlayable('lethaniaShip')) {
    const keep = earlyLethi ? earlyLethania : [letoEncore];
    plan.keep = keep.flatMap(id => [id, data.chess(id)?.goldenId].filter(Boolean));
  }
  if (!trio) plan.items = { buy: drums, keep: [morph], equip: drums.map(id => ({ id, target: heyak })) };
  if (trio) {
    const conversions = [...(morphTrio ? [[pepe, scopes], [heyak, gloves]] : []), ...(ew ? [[ew, arcaneGear]] : [])];
    const wanted = conversions.filter(([base, items]) =>
      match.bondPlayable(trioMorphTargets[base] ?? 'arcaneShip') && !(owned(base)?.items ?? []).some(it => items.includes(it.id)));
    plan.items = { buy: wanted.flatMap(([, items]) => items),
      keep: [morph, ...wanted.flatMap(([, items]) => items)] };
    if (morphTrio && owned(silverash) && owned(heyak)?.items?.some(item => item.id === morph) &&
        data.equipSlots(owned(heyak).id) > owned(heyak).items.length && !owned(heyak).items.some(item => ice.includes(item.id))) {
      plan.items.buy.push(...ice);
      plan.items.equip = ice.map(id => ({ id, target: heyak }));
    }
  }
  player._botSelf = { round: match.round, plan };
}

function equipGuidePair(match, player) {
  if (isTrio(player._regulationBuild)) {
    const data = player.gd || match.gd;
    const ew = Object.keys(player.diy ?? {}).find(id => player.diy[id].charId === wisadel);
    const pairs = player._regulationBuild === 'morph-trio' ? Object.entries(trioMorphTargets) : [];
    if (ew) pairs.push([ew, 'arcaneShip']);
    for (const [base, bond] of pairs) {
      if (!match.bondPlayable(bond)) continue;
      if (base === ew && player._regulationBuild === 'morph-trio' && match.round < 12 &&
          pairs.slice(0, -1).some(([id, targetBond]) => match.bondPlayable(targetBond) &&
            !(findUnit(data, player, id)?.items ?? []).some(item => item.id === morph))) continue;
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
  if (!guideEnabled('shapeshifter') || player.bandId !== 'band_damaztic') return;
  const data = player.gd || match.gd;
  const hero = findUnit(data, player, heyak);
  const archer = findUnit(data, player, archetto);
  const intact = piece => piece && !(piece.items ?? []).some(item => item.id === morph);
  const archerCanUse = (match.round < 9 || match.round >= 12 || hero) && intact(archer);
  const target = intact(hero) ? hero : archerCanUse ? archer : null;
  const sameDrum = target?.items?.some(item => drums.includes(item.id));
  const spare = target ? data.equipSlots(target.id) - (target.items?.length ?? 0) : 0;
  const held = player.itemCards();
  const charm = held.find(item => item.id === morph);
  const drum = held.find(item => drums.includes(item.id));
  if (!target || !charm || spare < (sameDrum ? 1 : 2) || (!sameDrum && !drum)) return;
  if (!player._regulationMorphAllowed?.(target, charm, sameDrum ? null : drum)) return;
  if (!sameDrum && !player.equip(drum.uid, target.uid)?.ok) return;
  const carrier = player.find(target.uid)?.piece;
  if (carrier?.items?.some(item => drums.includes(item.id))) player.equip(charm.uid, carrier.uid);
}

function buyTargetGear(match, player) {
  const data = player.gd || match.gd;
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
      const missing = [greyy, cloud, gravel].filter(id => !findUnit(data, player, id));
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

function* phoneLoop(match, player, options) {
  buyTargetGear(match, player);
  equipGuidePair(match, player);
  for (const step of buyLoopSteps(match, player, options)) {
    buyTargetGear(match, player);
    equipGuidePair(match, player);
    yield step;
  }
  buyTargetGear(match, player);
  equipGuidePair(match, player);
}

function* gravelCandidates(match, player, pieces, plans) {
  const normal = yield* adaptiveCandidatePlansSteps(match, player, pieces, plans);
  const data = player.gd || match.gd;
  const isBase = (piece, id) => piece.kind === 'chess' && data.baseIdOf(piece.id) === id;
  const mech = pieces.find(piece => isBase(piece, iron));
  const bait = pieces.find(piece => isBase(piece, gravel));
  if (revised || !mech || !bait || !player.bonds.indomShip?.active || !normal.length) return normal;
  const base = normal[0];
  if (!base.has(mech.uid) || !base.has(bait.uid)) return normal;
  const [r, c] = parseKey(base.get(mech.uid));
  const rec = rangeRec(player, data.chess(mech.id));
  const dir = base.dirOf(mech.uid);
  const grid = rangeTiles(rec, r, c, dir);
  if (grid.includes(base.get(bait.uid))) return normal;
  const occupied = new Set(base.values());
  const board = player.deployMap();
  const place = placeClass(player, data.chess(bait.id));
  const tile = grid.find(key => {
    const [row, col] = parseKey(key);
    return !occupied.has(key) && canPlace(board, place, row, col);
  });
  if (!tile) return normal;
  const variant = new LayoutPlan(base);
  variant.dirs = new Map(base.dirs);
  variant.set(bait.uid, tile);
  return [normal[0], variant, ...normal.slice(1, 7)];
}

const prep = createBotPrepSteps({
  buyLoopSteps: phoneLoop,
  arrangeSteps: (match, player, options) => arrangeSteps(match, player,
    { ...options, candidatePlans: gravelCandidates, finalCandidates: revised ? formationCandidates : null,
      adaptive: match.botRehearsal > 1 }),
});

export function* startDachou(match, player, options, route) {
  if (!player.alive || player.ready) return null;
  updatePlan(match, player, route);
  if (revised) applyFormationGoals(match, player, buildForRoute(route));
  player.autoPickCommands();
  botUseCommand(match, player);
  return yield* prep.prepBegin(match, player, options);
}

export const endDachou = prep.prepEnd;
