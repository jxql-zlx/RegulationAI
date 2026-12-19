import { wisadel } from './guide-training.mjs';
import { carryMode, observeTeam } from './coop-review.mjs';

const carry = 'dur-nar-courtyard';
const guards = new Map([['stalwart-victoria', 2], ['quintus-egir', 2], ['encore', 1]]);
const bring = new Map([
  [carry, { tier: 6, charId: wisadel, skillIndex: 1, uniEquipId: 'uniequip_002_wisdel' }],
  ['stalwart-victoria', { tier: 5, charId: 'char_4152_morphs', skillIndex: 2 }],
]);

// The host normally generates a roster for bots with no picks. Empty here
// means explicitly empty, including when the requested operator is banned.
export function configureSeat(match, player, build) {
  if (!player.isBot) return;
  if (!match.isSolo) {
    observeTeam(match);
    player._regulationCoopBuild = build;
    player._regulationRole = build === carry ? 'carry' : guards.has(build) ? 'guard' : null;
  }
  if (!match.gd.diyBringLimits || (!bring.has(build) && match.isSolo && build !== 'encore')) return;
  const target = bring.get(build);
  const slots = match.gd.raw.backups?.diy?.slots ?? {};
  const slot = target && Object.keys(slots).find(id => slots[id].tier === target.tier);
  player._regulationFixedDiy = true;
  if (slot && match.gd.diyBringLimits[target.tier] > 0 &&
      player.setDiy({ [slot]: { charId: target.charId, skillIndex: target.skillIndex,
        uniEquipId: target.uniEquipId ?? null } }, { allowBot: true }) &&
      player.diy[slot]?.skillIndex === target.skillIndex &&
      player.diy[slot]?.charId === target.charId && !match._diyBannedSlots(player).includes(slot)) return;
  player.setDiy({}, { allowBot: true });
}

export function guardPreview(player, wave) {
  if (!wave || player._regulationRole !== 'guard') return null;
  const weight = guards.get(player._regulationCoopBuild);
  if (!weight) return null;
  return outcome => {
    const leaks = outcome.leaked?.filter(l => l && l.counted !== false).length ?? 0;
    // Only a clean lane can cover another seat. Keep the host's kill tie-breaker.
    return weight * (leaks === 0 ? 1 : -leaks);
  };
}

export function carryLeakCost(match, player, leaks) {
  const mode = carryMode(match, player);
  if (mode === 'defend') return leaks * (player.lp <= 10 ? 8 : 3) + (leaks >= player.lp ? 80 : 0);
  if (mode === 'search') return leaks * 0.5 + (player.lp <= 10 && leaks >= player.lp ? 80 : 0);
  const backup = match.order.some(p => p.alive && p.lp > 0 && p._regulationRole === 'guard');
  if (!backup) return leaks * (player.lp <= 10 ? 8 : 3);
  return leaks + (player.lp <= 10 && leaks >= player.lp ? 80 : 0);
}

export function newCoverScores(players) {
  return Object.fromEntries(players.map(p => [p.playerId, {
    assists: 0, saves: 0, carrySaves: 0, points: 0,
  }]));
}

// Credit only real shared-defense outcomes. Multiple helpers share the result.
// A zero final loss for a leaking lane counts, even if another lane lost LP.
export function scoreCover(scores, players, result) {
  if (!result?.helpers?.length || !result.leakers?.length) return;
  const saved = result.leakers.filter(id => result.losses?.[id] === 0);
  const savedCarry = players.some(p => p._regulationRole === 'carry' && saved.includes(p.playerId));
  for (const p of players) {
    const weight = guards.get(p._regulationCoopBuild);
    if (!weight || !result.helpers.includes(p.playerId)) continue;
    const s = scores[p.playerId];
    s.assists++;
    if (!saved.length) continue;
    s.saves++;
    if (savedCarry) s.carrySaves++;
    s.points += weight * (savedCarry ? 2 : 1);
  }
}
