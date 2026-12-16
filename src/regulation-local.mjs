import { ADAPTIVE_BOT, adaptiveArrangeSteps } from './botAdaptive.js';
import { botBandWeights, botPickBand, botUseCommand, bountyKillChance, createBotPrepSteps, engineFor } from './bot.js';
import { defineBotStrategy, LEGACY_BOT } from './botStrategyContract.js';
import { profiles, shouldUpgrade, weightedBand } from './regulation-policy.mjs';
import { closeRoundTrace, openRoundTrace } from './regulation-trace.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildLanes, strategyRoutes, chooseRoute, dachouProfiles, needsModel, openingFeatures, routeMask, routes, stackLanes, validModel } from './dachou-model.mjs';
import { buildForRoute, endDachou, mechBand, openingBands, selectOpening, startDachou } from './dachou-strategy.mjs';
import { blockedRequirements, specialistBands, specialistBuilds } from './specialist-builds.mjs';
import { buildTargets } from './formation-rules.mjs';
import { buildCoreCards, mirrorwright, wisadel } from './guide-training.mjs';
import { cannotHitWithMech, mechOpening } from './mech-opening.mjs';
import { bountyDraftCards } from './choices.js';
import { createRng, deriveSeed } from '../sim/rng.js';

import { loadEncore, encoreSeat } from './alpha-encore.mjs'

function setTrioRoster(match, player, build) {
  const limits = match.gd.diyBringLimits;
  if (!player.isBot || !limits) return;
  if (!Object.keys(player.diy ?? {}).length) player.synthesizeBotRoster(match._diyOff(), limits);
  if (build === 'encore') {
    const picks = Object.entries(player.diy ?? {});
    if (picks.some(([, pick]) => pick.charId === wisadel)) {
      player.setDiy(Object.fromEntries(picks.filter(([, pick]) => pick.charId !== wisadel)), { allowBot: true });
    }
    return;
  }
  const slots = Object.keys(match.gd.raw.backups.diy.slots).filter(id => match.gd.raw.backups.diy.slots[id].tier === 5);
  const slot = slots.find(id => player.diy[id]?.charId === wisadel) ?? slots.find(id => player.diy[id]) ?? slots[0];
  if (slot) player.setDiy({ ...player.diy, [slot]: { charId: wisadel, skillIndex: 1 } }, { allowBot: true });
}

const supportedRules = new Set(['act3autochess@V3_1', 'act3autochess@V3_1_1']);
const archivedMech = process.env.REGULATION_ARCHIVED_MECH === '1';
const settings = new URL(import.meta.url).searchParams;

const profileName = (settings.get('profile') ?? process.env.REGULATION_AI_PROFILE) || 'draft';
const coopOnly = specialistBuilds[profileName]?.coopOnly === true;
const dachou = coopOnly || dachouProfiles.includes(profileName);
if (!dachou && !Object.hasOwn(profiles, profileName)) throw new Error(`Unknown REGULATION_AI_PROFILE: ${profileName}`);
const preset = dachou ? profiles.guide : profiles[profileName];
const tuning = settings.get('reserve') ?? process.env.REGULATION_SHOP_RESERVE;
const profile = preset.shopping && tuning != null && tuning !== '' ? { ...preset, reserve: Number(tuning) } : preset;
if (preset.shopping && (!Number.isInteger(profile.reserve) || profile.reserve < 0 || profile.reserve > 6)) {
  throw new Error('Invalid Regulation shop reserve');
}
const stackLane = stackLanes[profileName];
const lane = buildLanes[profileName] ?? stackLane;
const saved = needsModel(profileName) ? JSON.parse(readFileSync(settings.get('model') ?? process.env.REGULATION_DACHOU_MODEL, 'utf8')) : null;
const model = lane ? saved?.model : saved;
if (needsModel(profileName) && (!validModel(model, lane?.length) || (lane && saved.profile !== profileName))) {
  throw new Error('Invalid Regulation model checkpoint');
}
const routeByPlayer = new WeakMap()
const alpha = await loadEncore(profileName)
const alphaSeats = new WeakSet()
const usesAlpha = player => alphaSeats.has(player) && player.bandId === 'band_bonus';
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
const usesDachou = player => routeByPlayer.has(player) && openingBands(routeByPlayer.get(player)).includes(player.bandId);

function pickOtherBand(match, player) {
  const { forced, pairs } = botBandWeights(match, player);
  if (forced && forced !== mechBand) return botPickBand(match, player);
  const options = pairs.filter(([id, weight]) => weight > 0 && id !== mechBand && !match.bandTaken(id, player.playerId) &&
    (!player._regulationBlocked || (!specialistBands.has(id) && !match.gd.bandBondIds(id).some(b => match.disabledBonds.includes(b)))));
  return weightedBand(options, id => match.gd.bandBondIds(id), profile, () => match.rngBots()) ?? options[0]?.[0];
}

function openingBountyProbe(match, player) {
  if (process.env.REGULATION_OPENING_BOUNTY !== '1' || !match.isSolo || match.round !== 3 ||
      match.gd.spRounds().includes(3) || player._regulationOpeningBounty) return;
  const rng = createRng(deriveSeed(match.seed, 'regulation-opening-bounty'));
  const cards = bountyDraftCards(match.gd, rng, 3, { bountyDraft: 'initial' }, 3).map((card, idx) => ({ ...card, idx }));
  if (!cards.length) return;
  const index = REGULATION_LOCAL_AI.pickCard(match, player, cards, cards.map(card => card.idx));
  if (match.addBounty(player, cards[index])) player._regulationOpeningBounty = { index, offers: cards, practice: true };
}

export const REGULATION_LOCAL_AI = defineBotStrategy({
  id: settings.get('id') ?? 'regulation-local',
  base,
  pickBand(match, player) {
    const data = player.gd || match.gd;
    if (!supportedRules.has(data.config.version?.id)) return botPickBand(match, player);
    if (dachou) {
      player._regulationStack = (settings.get('stack') ?? process.env.REGULATION_STACK_POLICY) || (stackLane ? 'layers' : '');
      player._regulationCourtyardCore = settings.get('courtyard') ?? process.env.REGULATION_COURTYARD_CORE;
      player._regulationCoopVision = !match.isSolo && player._regulationCourtyardCore === 'archetto';
      const level = Number(match.modeId.match(/^mode_single_(\d+)$/)?.[1]) || 20;
      const disabled = [...(match.disabledBonds || [])].sort();
      const input = openingFeatures(level, match.stageId, match.bossId, disabled);
      const mech = archivedMech ? mechOpening(match, disabled) : { eligible: false };
      const mask = routeMask(disabled);
      if (!mech.eligible) mask.fill(false, 0, 3);
      const picked = lane ? lane[chooseRoute(model, input)] :
        model ? routes[mask.some(Boolean) ? chooseRoute(model, input, mask) : -1] : profileName;
      if (coopOnly && match.isSolo) return pickOtherBand(match, player);
      const route = strategyRoutes.indexOf(picked);
      const build = route >= 0 ? buildForRoute(route) : null;
      if (build && !match.isSolo) {
        const blocked = blockedRequirements(match, build, player._regulationCourtyardCore);
        if (blocked.length) {
          player._regulationBlocked = blocked;
          return pickOtherBand(match, player);
        }
      }
      const allowed = build && (build !== 'mech' || mech.eligible);
      if (allowed) routeByPlayer.set(player, route);
      if (openingDir) {
        const banned = disabled.map(id => ({ id, name: data.bond(id)?.name || id }));
        const possible = Object.keys(buildTargets[build] ?? {}).filter(id => match.bondPlayable(id));
        writeFileSync(join(openingDir, `${match.seed}.json`), JSON.stringify({ level, seed: match.seed,
          stageId: match.stageId, bossId: match.bossId, disabled, banned, possible, input, route: picked,
          coreCards: specialistBuilds[build]?.core ?? buildCoreCards[build], mech }));
      }
      if (!allowed) return pickOtherBand(match, player);
      const band = selectOpening(match, player, route, botPickBand);
      if (openingBands(route).includes(band)) {
        player._regulationDeployCap = 8;
        if (encoreSeat(alpha, match, player, build, band)) alphaSeats.add(player)
        else if (build === 'encore' || build === 'morph-trio') setTrioRoster(match, player, build);
      }
      return band;
    }
    const { forced, pairs } = botBandWeights(match, player);
    if (forced && (forced !== mechBand || archivedMech)) return botPickBand(match, player);
    const mech = archivedMech ? mechOpening(match) : { eligible: false };
    const eligible = pairs.filter(([id]) => !match.bandTaken(id, player.playerId) && (id !== mechBand || mech.eligible));
    return weightedBand(eligible, id => data.bandBondIds(id), profile, () => match.rngBots()) ??
      (mech.eligible ? botPickBand(match, player) : pickOtherBand(match, player));
  },
  pickCard(match, player, cards, available) {
    if (usesAlpha(player)) {
      try { return alpha.strategy.pickCard(match, player, cards, available) }
      catch (error) { console.error('[AlphaArk] Local card choice:', error.message) }
    }
    if (match.round !== 3 || !match.isSolo) return base.pickCard(match, player, cards, available);
    const bounties = available.filter(index => cards[index]?.kind === 'bounty');
    const override = Number(process.env.REGULATION_ROUND_THREE_SLOT || '-1');
    if (Number.isInteger(override) && bounties.includes(override)) return override;
    if (usesDachou(player) && player.lp >= 10 &&
        [...player.board.values()].some(piece => player.gd.baseIdOf(piece.id) === mirrorwright)) {
      const minimumChance = player.lp >= 18 ? 0.35 : 0.5;
      const rich = bounties.map(index => {
        const card = cards[index];
        const chance = bountyKillChance(match, player, card);
        const clear = card.payout === 'perfect' ? chance ** card.count : chance;
        const coins = card.coin * (card.payout === 'perfect' ? 1 : card.count) * card.rounds;
        return { index, coins, chance: clear };
      }).filter(card => card.chance >= minimumChance)
        .sort((a, b) => b.coins - a.coins || b.chance - a.chance);
      if (rich.length) return rich[0].index;
    }
    if (player.bandId === mechBand && usesDachou(player) && player.lp >= 10) {
      const candidates = bounties.filter(index => !cannotHitWithMech(match.gd, cards[index].enemyKey));
      const rich = candidates.map(index => ({ index, card: cards[index], chance: bountyKillChance(match, player, cards[index]) }))
        .filter(it => it.chance >= 0.38)
        .sort((a, b) => b.card.coin - a.card.coin || b.chance - a.chance);
      if (rich.length) return rich[0].index;
      if (candidates.length) return base.pickCard(match, player, cards, candidates);
    }
    return base.pickCard(match, player, cards, available);
  },
  *prepBegin(match, player, options) {
    openingBountyProbe(match, player);
    openRoundTrace(match, player)
    if (usesAlpha(player)) {
      try { return yield* alpha.strategy.prepBegin(match, player, options) }
      catch (error) {
        console.error('[AlphaArk] Prep interrupted:', error.message)
        // No second shopping pass after the net has already acted.
        if (alpha.stateOf(player).prep?.acts) return null
        alphaSeats.delete(player)
        delete player._regulationAlpha
      }
    };
    if (usesDachou(player)) return yield* startDachou(match, player, options, routeByPlayer.get(player));
    if (!supportedRules.has((player.gd || match.gd).config.version?.id) || !usesCustomShopping(match)) {
      return yield* base.prepBegin(match, player, options);
    }
    if (!player.alive || player.ready) return null;
    player.autoPickCommands();
    botUseCommand(match, player);
    return yield* prep.prepBegin(match, player, options);
  },
  *prepEnd(match, player, job) {
    const active = supportedRules.has((player.gd || match.gd).config.version?.id) && usesCustomShopping(match) ? prep : base;
    try {
      if (usesAlpha(player)) return yield* alpha.strategy.prepEnd(match, player, job)
      if (usesDachou(player)) return yield* endDachou(match, player, job);
      return yield* active.prepEnd(match, player, job);
    } finally {
      closeRoundTrace(match, player);
    }
  },
});
