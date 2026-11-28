import { traceLayers as upstreamTrace } from './layer-trace.mjs';

export function traceLayers(match, record) {
  const snapshot = upstreamTrace(match, record);
  record.layerTrace.temporary = [];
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
