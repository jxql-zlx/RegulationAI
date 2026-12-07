import { appendFileSync } from 'node:fs';

const traceFile = process.env.REGULATION_AI_TRACE;
const active = new WeakMap();

function label(data, piece) {
  if (!piece) return null;
  const record = piece.kind === 'item' ? data.item(piece.id) : data.chess(piece.id);
  return { id: piece.id, name: record?.name ?? piece.id, kind: piece.kind, elite: !!record?.isGolden };
}

export function openRoundTrace(match, player) {
  if (!traceFile || !player.alive || player.ready) return;
  const data = player.gd || match.gd;
  const trace = { round: match.round, seat: player.playerId, fundsBefore: player.funds, actions: [], restore: [] };
  const methods = {
    buy: slot => label(data, player.shop.slots[slot]),
    sell: uid => label(data, player.find(uid)?.piece),
    refresh: () => null,
    levelUp: () => null,
    useCommand: (effect, target) => ({ effect, target: label(data, target?.uid == null ? null : player.find(target.uid)?.piece) }),
    equip: (item, carrier) => ({ item: label(data, player.find(item)?.piece), carrier: label(data, player.find(carrier)?.piece) }),
  };
  for (const [method, detail] of Object.entries(methods)) {
    const original = player[method];
    const own = Object.hasOwn(player, method);
    player[method] = function (...args) {
      const description = detail(...args);
      const fundsBefore = this.funds;
      const result = original.apply(this, args);
      if (result?.ok) trace.actions.push({ method, detail: description, fundsBefore, fundsAfter: this.funds });
      return result;
    };
    trace.restore.push(() => {
      if (own) player[method] = original;
      else delete player[method];
    });
  }
  active.set(player, trace);
}

export function closeRoundTrace(match, player) {
  const trace = active.get(player);
  if (!trace) return;
  active.delete(player);
  for (const restore of trace.restore) restore();
  const data = player.gd || match.gd;
  const board = [...player.board].map(([tile, piece]) => ({
    tile, direction: piece.dir, ...label(data, piece),
    equipment: (piece.items || []).map(item => label(data, { kind: 'item', id: item.id })),
  }));
  appendFileSync(traceFile, JSON.stringify({
    round: trace.round, seat: trace.seat, fundsBefore: trace.fundsBefore,
    fundsAfter: player.funds, level: player.shop.level, actions: trace.actions, board,
    ...(trace.round === 1 ? { banned: [...(match.disabledBonds ?? [])].sort().map(id => ({ id, name: data.bond(id)?.name ?? id })) } : {}),
    bonds: Object.entries(player.bonds).filter(([, bond]) => bond.active).map(([id, bond]) => ({
      id, name: data.bond(id)?.name ?? id, tier: bond.tier,
    })),
  }) + '\n');
}
