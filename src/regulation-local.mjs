import { ADAPTIVE_BOT, adaptiveArrangeSteps } from './botAdaptive.js';
import { botBandWeights, botPickBand, botUseCommand, createBotPrepSteps, engineFor } from './bot.js';
import { defineBotStrategy, LEGACY_BOT } from './botStrategyContract.js';
import { profiles, shouldUpgrade, weightedBand } from './regulation-policy.mjs';
import { closeRoundTrace, openRoundTrace } from './regulation-trace.mjs';

const regulation = 'act3autochess@V3_1';
const profileName = process.env.REGULATION_AI_PROFILE || 'draft';
if (!Object.hasOwn(profiles, profileName)) throw new Error(`Unknown REGULATION_AI_PROFILE: ${profileName}`);
const profile = profiles[profileName];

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

export const REGULATION_LOCAL_AI = defineBotStrategy({
  id: 'regulation-local',
  base,
  pickBand(match, player) {
    const data = player.gd || match.gd;
    if (data.config.version?.id !== regulation) return botPickBand(match, player);
    const { forced, pairs } = botBandWeights(match, player);
    if (forced) return botPickBand(match, player);
    const eligible = pairs.filter(([id]) => !match.bandTaken(id, player.playerId));
    return weightedBand(eligible, id => data.bandBondIds(id), profile, () => match.rngBots()) ?? botPickBand(match, player);
  },
  *prepBegin(match, player, options) {
    openRoundTrace(match, player);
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
      return yield* active.prepEnd(match, player, job);
    } finally {
      closeRoundTrace(match, player);
    }
  },
});
