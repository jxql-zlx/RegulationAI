import { buildBossWave, isFlyKey } from './waves.js';
import { SELF_BOUND } from '../sim/content/bosses.js';
import { HOVER_KEYS } from '../sim/content/enemies.js';
import { mechBonds } from './formation-rules.mjs';

export const cannotHitWithMech = (data, enemyKey) => isFlyKey(data, enemyKey) || HOVER_KEYS.includes(enemyKey);

export function mechOpening(match, disabled = match.disabledBonds ?? []) {
  const data = match.gd;
  const banned = mechBonds.filter(id => disabled.includes(id) || data.modeInactiveBonds.has(id));
  const round = data.bossRound;
  // The setup already contains the real round picks. An opening probe never consumes the match's wave RNG.
  const wave = match.factions?.schedule?.picks && buildBossWave(data, () => 0, match.factions, round,
    { bossId: match.bossId, solo: match.isSolo });
  const leader = wave && wave.spawns.find(spawn => spawn.tag === 'boss');
  const stationary = Boolean(leader && SELF_BOUND.includes(leader.enemyKey));
  const flying = wave ? [...new Set(wave.spawns.filter(spawn =>
    cannotHitWithMech(data, spawn.enemyKey) || wave.routes[spawn.routeIndex]?.motion === 'FLY')
    .map(spawn => spawn.enemyKey))] : [];
  return { eligible: !banned.length && stationary && !flying.length, banned, stationary, flying, wave: wave?.templateId ?? null };
}
