import { getVersionData } from '../../server/data.js';
import { Match } from '../../server/match/Match.js';
import { botPickBondGroup } from '../../server/match/botBondGroups.js';
import { mechOpening } from '../../server/match/mech-opening.mjs';
import { mechBonds } from '../../server/match/formation-rules.mjs';
import { VirtualScheduler } from '../../server/match/scheduler.js';

const log = { info() {}, warn() {}, debug() {}, error() {} };
const data = getVersionData('act3autochess@V3_1', { log });
const seats = [{ seat: 0, playerId: 'ai_0', name: 'AI-1', isBot: true, connected: true }];
export const mechMinimumLevel = Array.from({ length: 20 }, (_, i) => i + 1).find(level =>
  mechBonds.every(id => !(data.config.modes[`mode_single_${level}`].inactiveBondIds ?? []).includes(id)));

export function screenMechSeed(level, seed) {
  const modeId = `mode_single_${level}`;
  const match = new Match({ roomCode: 'MECH-SCOUT', mode: 'solo', modeId, difficulty: data.config.modes[modeId].difficulty,
    seats, seed, data, log, scheduler: new VirtualScheduler(), send: () => true, broadcast: () => {}, onEnd: () => {} });
  const disabled = match.bondChoice?.picked === null ?
    [...match.disabledBonds, ...match.bondChoice.groups[1 - botPickBondGroup(match, match.order[0])]] : match.disabledBonds;
  return { seed, level, stageId: match.stageId, bossId: match.bossId, ...mechOpening(match, disabled) };
}
