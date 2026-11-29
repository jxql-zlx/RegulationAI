import { ADAPTIVE_BOT, adaptiveArrangeSteps } from './botAdaptive.js';
import { botBandWeights, botPickBand, botUseCommand, createBotPrepSteps, engineFor } from './bot.js';
import { defineBotStrategy, LEGACY_BOT } from './botStrategyContract.js';
import { profiles, shouldUpgrade, weightedBand } from './regulation-policy.mjs';
import { closeRoundTrace, openRoundTrace } from './regulation-trace.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildLanes, buildRoutes, chooseRoute, dachouProfiles, needsModel, openingFeatures, routeMask, routes, stackLanes, validModel } from './dachou-model.mjs';
import { buildForRoute, endDachou, openingBand, selectOpening, startDachou } from './dachou-strategy.mjs';
import { buildTargets } from './formation-rules.mjs';
import { buildCoreCards, wisadel } from './guide-training.mjs';

function bringWisadel(match, player) {
  const limits = match.gd.diyBringLimits;
  if (!player.isBot || !limits) return;
  const off = match._diyOff();
  if (!Object.keys(player.diy ?? {}).length) player.synthesizeBotRoster(off, limits);
  const slots = Object.keys(match.gd.raw.backups.diy.slots).filter(id => match.gd.raw.backups.diy.slots[id].tier === 5);
  const slot = slots.find(id => player.diy[id]?.charId === wisadel) ?? slots.find(id => player.diy[id]) ?? slots[0];
  if (slot) player.setDiy({ ...player.diy, [slot]: { charId: wisadel, skillIndex: 1 } }, { allowBot: true });
}

const regulation = 'act3autochess@V3_1';
const profileName = process.env.REGULATION_AI_PROFILE || 'draft';
const dachou = dachouProfiles.includes(profileName);
if (!dachou && !Object.hasOwn(profiles, profileName)) throw new Error(`Unknown REGULATION_AI_PROFILE: ${profileName}`);
const profile = dachou ? profiles.guide : profiles[profileName];
const stackLane = stackLanes[profileName];
const lane = buildLanes[profileName] ?? stackLane;
const saved = needsModel(profileName) ? JSON.parse(readFileSync(process.env.REGULATION_DACHOU_MODEL, 'utf8')) : null;
const model = lane ? saved?.model : saved;
if (needsModel(profileName) && (!validModel(model, lane?.length) || (lane && saved.profile !== profileName))) {
  throw new Error('Invalid Regulation model checkpoint');
}
const routeByPlayer = new WeakMap();
const openingDir = process.env.REGULATION_DACHOU_OPENINGS;

function mainBond(data, player) {
  return data.bandBondIds(player.bandId).find(id => data.bond(id)?.isCore);
}

const policy = {
  core(match, player, id) {
    const data = player.gd || match.gd;
    const bond = mainBond(data, player);
    return !!bond && (data.chess(id)?.bonds || []).includes(bond);
  },
  buyBonus(match, player, id, context) {
    const data = player.gd || match.gd;
    const unit = data.chess(id);
    const focus = mainBond(data, player) || context.focus;
    if (!unit || !focus || !(unit.bonds || []).includes(focus)) return 0;
    const firstCopy = !context.owned.bases.has(data.baseIdOf(id));
    const developsBond = match.round < match.gd.bossRound && engineFor(match, unit, focus);
    return (firstCopy ? profile.bondBonus : 0) + (developsBond ? profile.bondBonus / 2 : 0);
  },
  canLevel(match, player) {
    return shouldUpgrade({
      round: match.round, bossRound: match.gd.bossRound, level: player.shop.level,
      cap: player.deployCap, owned: player.allChess().length, price: Math.max(0, player.shop.upgradePrice),
      funds: player.funds, maxLevel: (player.gd || match.gd).maxShopLevel,
    }, profile);
  },
  target() { return null; },
  searchTargets(match, player) {
    const data = player.gd || match.gd;
    const ids = player.allChess().map(piece => data.baseIdOf(piece.id));
    return [...new Set(ids)].filter(id => policy.core(match, player, id) && player.completesChessMerge(id))
      .map(base => ({ base }));
  },
};

const base = profile.legacyLayout ? LEGACY_BOT : ADAPTIVE_BOT;
const prep = profile.shopping ? createBotPrepSteps({ arrangeSteps: adaptiveArrangeSteps }, policy) : base;
const usesCustomShopping = match => profile.shopping && match.round <= (profile.shopThrough ?? Infinity);
const usesDachou = player => routeByPlayer.has(player) && player.bandId === openingBand(routeByPlayer.get(player));

export const REGULATION_LOCAL_AI = defineBotStrategy({
  id: 'regulation-local',
  base,
  pickBand(match, player) {
    const data = player.gd || match.gd;
    if (data.config.version?.id !== regulation) return botPickBand(match, player);
    if (dachou) {
      player._regulationStack = process.env.REGULATION_STACK_POLICY || (stackLane ? 'layers' : '');
      const level = Number(match.modeId.match(/^mode_single_(\d+)$/)?.[1]) || 20;
      const disabled = [...(match.disabledBonds || [])].sort();
      const input = openingFeatures(level, match.stageId, match.bossId, disabled);
      const picked = lane ? lane[chooseRoute(model, input)] : model ? routes[chooseRoute(model, input, routeMask(disabled))] : profileName;
      const route = buildRoutes.indexOf(picked);
      routeByPlayer.set(player, route);
      if (openingDir) {
        const banned = disabled.map(id => ({ id, name: data.bond(id)?.name || id }));
        const possible = Object.keys(buildTargets[buildForRoute(route)]).filter(id => match.bondPlayable(id));
        writeFileSync(join(openingDir, `${match.seed}.json`), JSON.stringify({ level, seed: match.seed,
          stageId: match.stageId, bossId: match.bossId, disabled, banned, possible, input, route: picked,
          coreCards: buildCoreCards[buildForRoute(route)] }));
      }
      const band = selectOpening(match, player, route, botPickBand);
      if (band === openingBand(route)) {
        player._regulationDeployCap = 8;
        if (['encore', 'morph-trio'].includes(buildForRoute(route))) bringWisadel(match, player);
      }
      return band;
    }
    const { forced, pairs } = botBandWeights(match, player);
    if (forced) return botPickBand(match, player);
    const eligible = pairs.filter(([id]) => !match.bandTaken(id, player.playerId));
    return weightedBand(eligible, id => data.bandBondIds(id), profile, () => match.rngBots()) ?? botPickBand(match, player);
  },
  *prepBegin(match, player, options) {
    openRoundTrace(match, player);
    if (usesDachou(player)) return yield* startDachou(match, player, options, routeByPlayer.get(player));
    if ((player.gd || match.gd).config.version?.id !== regulation || !usesCustomShopping(match)) {
      return yield* base.prepBegin(match, player, options);
    }
    if (!player.alive || player.ready) return null;
    player.autoPickCommands();
    botUseCommand(match, player);
    return yield* prep.prepBegin(match, player, options);
  },
  *prepEnd(match, player, job) {
    const active = (player.gd || match.gd).config.version?.id === regulation && usesCustomShopping(match) ? prep : base;
    try {
      if (usesDachou(player)) return yield* endDachou(match, player, job);
      return yield* active.prepEnd(match, player, job);
    } finally {
      closeRoundTrace(match, player);
    }
  },
});
