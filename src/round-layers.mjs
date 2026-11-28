const phaseOrder = { beforeEndPrep: 1, afterEndPrep: 2, SETTLE: 3, RESULT: 4 };

export function summarizeRoundLayers(record) {
  const trace = record.layerTrace;
  if (!trace || !Array.isArray(trace.gains) || !Array.isArray(trace.snapshots) || !Array.isArray(trace.temporary)) {
    throw new Error(`种子 ${record.seed} 缺少叠层记录。`);
  }
  const rounds = new Map();
  function entry(round, pid) {
    if (!rounds.has(round)) rounds.set(round, new Map());
    const seats = rounds.get(round);
    if (!seats.has(pid)) seats.set(pid, { permanent: {}, temporary: {}, totals: null, phase: null });
    return seats.get(pid);
  }
  for (const snapshot of trace.snapshots) {
    const row = entry(snapshot.round, snapshot.pid);
    if (!row.phase || phaseOrder[snapshot.phase] >= phaseOrder[row.phase]) {
      row.phase = snapshot.phase;
      row.totals = snapshot.layers;
      if (snapshot.bonds) row.activeTiers = Object.fromEntries(Object.entries(snapshot.bonds)
        .filter(([, bond]) => bond.active).map(([id, bond]) => [id, bond.tier]));
      if (snapshot.board && snapshot.phase === 'afterEndPrep') {
        row.board = snapshot.board.map(({ tile, id, items, direction }) => ({ tile, id, items, direction }));
      }
    }
  }
  for (const gain of trace.gains) {
    const bucket = entry(gain.round, gain.pid).permanent;
    if (gain.add > 0) bucket[gain.bond] = (bucket[gain.bond] || 0) + gain.add;
  }
  for (const snapshot of trace.temporary) entry(snapshot.round, snapshot.pid).temporary = snapshot.layers;
  for (const event of trace.iron ?? []) {
    const { round, pid, ...detail } = event;
    const row = entry(round, pid);
    (row.iron ??= []).push(detail);
  }
  return [...rounds].sort(([a], [b]) => a - b).map(([round, seats]) => ({ round, players: Object.fromEntries(seats) }));
}
