import { traceLayers as upstreamTrace } from './layer-trace.mjs';
import { basePositionClass } from '../../server/match/board.js';

function traceIron(match, battle, round, events) {
  const irons = new Map();
  const pending = new WeakMap();
  const isIron = unit => unit?.kind === 'op' && match.gd.baseIdOf(unit.defId) === 'chess_char_5_22_a';
  battle.on('deploy', ({ unit }) => {
    if (isIron(unit)) irons.set(unit.ownerId, unit);
  });
  battle.on('skillStart', ({ unit }) => {
    if (isIron(unit)) events.push({ round, pid: unit.ownerId, time: battle.time, kind: 'cast' });
  });
  battle.on('death', context => {
    const { unit, killer, reason } = context;
    const iron = irons.get(unit.ownerId);
    if (!iron || iron === unit || reason !== 'killed' || unit.kind !== 'op') return;
    const player = match.players.get(unit.ownerId);
    const ground = basePositionClass(match.gd.chess(unit.defId)) === 'melee';
    const indom = ground && player?.bonds.indomShip?.tier >= 2;
    const friendly = killer === iron;
    if (!friendly && !indom) return;
    pending.set(context, {
      round, pid: unit.ownerId, time: battle.time, kind: 'knockout', victim: unit.defId,
      friendly, indom, skillActive: !!iron.skill?.active, before: iron.skill?.spTotal ?? 0,
    });
  }, { priority: 11 });
  battle.on('death', context => {
    const event = pending.get(context);
    if (!event) return;
    const { before, ...record } = event;
    const iron = irons.get(event.pid);
    const sp = Math.max(0, (iron?.skill?.spTotal ?? 0) - before);
    events.push({ ...record, sp: Number(sp.toFixed(3)), redeployed: !!context.unit.alive });
  }, { priority: 9 });
}

export function traceLayers(match, record) {
  const snapshot = upstreamTrace(match, record);
  record.layerTrace.temporary = [];
  record.layerTrace.iron = [];
  for (const player of match.players.values()) {
    const endPrep = player.endPrep;
    player.endPrep = function (...args) {
      const from = record.layerTrace.snapshots.length;
      const directions = () => new Map([...this.board.values()].map(piece => [piece.uid, piece.dir]));
      const before = directions();
      const result = endPrep.apply(this, args);
      const after = directions();
      for (const frame of record.layerTrace.snapshots.slice(from)) {
        if (frame.pid !== this.playerId) continue;
        const dirs = frame.phase === 'beforeEndPrep' ? before : after;
        for (const unit of frame.board) unit.direction = dirs.get(unit.uid);
      }
      return result;
    };
  }
  const newBattle = match.newBattle;
  match.newBattle = function (options, flags) {
    const battle = newBattle.call(this, options, flags);
    if (!flags?.preview && !options?.fieldId?.startsWith('r:') && typeof battle.on === 'function' &&
        this.order.some(player => [...player.board.values()].some(piece =>
          this.gd.baseIdOf(piece.id) === 'chess_char_5_22_a'))) {
      traceIron(this, battle, this.round, record.layerTrace.iron);
    }
    return battle;
  };
  const settle = match.settle;
  match.settle = function (...args) {
    for (const player of this.order) {
      const layers = this.lastResults.get(player.playerId)?.tempLayerGains;
      if (layers && Object.keys(layers).length) {
        record.layerTrace.temporary.push({ round: this.round, pid: player.playerId, layers: { ...layers } });
      }
    }
    return settle.apply(this, args);
  };
  return snapshot;
}
