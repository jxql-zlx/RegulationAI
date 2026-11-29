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
    }
    if (snapshot.board && snapshot.phase === 'afterEndPrep') {
      row.board = snapshot.board.map(({ tile, id, items, direction, skill, name, charId }) => ({
        tile, id, items, direction, skill, ...(name ? { name, charId } : {}),
      }));
      row.bench = snapshot.hand?.filter(piece => piece.kind === 'chess').map(piece => piece.id) ?? [];
      row.terrain = snapshot.terrain;
      row.prepTotals = snapshot.layers;
      if (snapshot.bonds) row.prepTiers = Object.fromEntries(Object.entries(snapshot.bonds)
        .filter(([, bond]) => bond.active).map(([id, bond]) => [id, bond.tier]));
    }
  }
  for (const gain of trace.gains) {
    const row = entry(gain.round, gain.pid);
    const bucket = row.permanent;
    if (gain.add > 0) bucket[gain.bond] = (bucket[gain.bond] || 0) + gain.add;
    const source = gain.sources?.findLast(it => it.kind === 'garrison' && it.id?.startsWith('chess_char_') &&
      (it.event === 'SERVER_PREP_START' || it.event === 'SERVER_PREP_FIN'));
    if (source && gain.add > 0) {
      const phase = ((row.prepTraits ??= {})[source.id] ??= {})[source.event] ??= {};
      phase[gain.bond] = (phase[gain.bond] ?? 0) + gain.add;
    }
  }
  for (const snapshot of trace.temporary) entry(snapshot.round, snapshot.pid).temporary = snapshot.layers;
  for (const event of trace.iron ?? []) {
    const { round, pid, ...detail } = event;
    const row = entry(round, pid);
    (row.iron ??= []).push(detail);
  }
  for (const { round, pid, attacks, boosted } of trace.ironAura ?? []) {
    const detail = (entry(round, pid).ironAura ??= { attacks: 0, boosted: 0 });
    detail.attacks += attacks;
    detail.boosted += boosted;
  }
  for (const { round, pid, maxMultiplier, ...counts } of trace.ironScope ?? []) {
    const detail = (entry(round, pid).ironScope ??= { maxMultiplier: 1 });
    for (const [key, value] of Object.entries(counts)) detail[key] = (detail[key] ?? 0) + value;
    detail.maxMultiplier = Math.max(detail.maxMultiplier, maxMultiplier);
  }
  for (const { round, pid, unit, added, bond, skill } of trace.traits ?? []) {
    const row = entry(round, pid);
    const detail = ((row.traits ??= {})[unit] ??= { layers: {}, casts: {} });
    if (bond) detail.layers[bond] = (detail.layers[bond] ?? 0) + added;
    if (skill) detail.casts[skill] = (detail.casts[skill] ?? 0) + 1;
  }
  for (const field of trace.fields ?? []) {
    if (field.kind === 'unite') continue;
    for (const pid of field.players) {
      if (pid) entry(field.round, pid).field = { waveId: field.waveId, kind: field.kind, enemies: field.enemies };
    }
  }
  for (const { round, pid, ...outcome } of trace.outcomes ?? []) entry(round, pid).outcome = outcome;
  for (const { round, pid, id, damage } of trace.bossHits ?? []) {
    (entry(round, pid).bossHits ??= []).push({ id, damage: Math.round(damage) });
  }
  for (const { round, pid, item, source } of trace.equipmentGains ?? []) {
    (entry(round, pid).equipmentGains ??= []).push({ item, source });
  }
  for (const { round, pid, ...promotion } of trace.promotions ?? []) {
    (entry(round, pid).promotions ??= []).push(promotion);
  }
  return [...rounds].sort(([a], [b]) => a - b).map(([round, seats]) => ({ round, players: Object.fromEntries(seats) }));
}
