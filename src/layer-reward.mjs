export const milestoneBonuses = Object.freeze([0.28, 0.60, 1.05, 1.55, 2.20]);

export function layerMilestoneBonus(layers) {
  const reached = Math.floor(layers / 100);
  let bonus = 0;
  for (let index = 0; index < reached; index++) {
    bonus += milestoneBonuses[index] ?? milestoneBonuses.at(-1) + 0.75 * (index - 4);
  }
  return bonus;
}

export function rateLayers(counts) {
  const values = Object.values(counts);
  const total = values.reduce((sum, value) => sum + value, 0);
  const individualBonus = values.reduce((sum, value) => sum + layerMilestoneBonus(value), 0);
  const totalBonus = 0.5 * layerMilestoneBonus(total);
  return { counts, total, individualBonus, totalBonus, raw: total * 0.008 + individualBonus + totalBonus };
}

export function layerRewardFor(raw, victory, stacking) {
  const cap = victory ? 1.10 : 0.16;
  // Raise the initial incentive by 20% while keeping the same win and loss caps.
  return cap * raw / (2.5 + raw) * (stacking ? 1 : 0.5);
}

export function stackTrainingReward(result, bonds) {
  const pid = result.players[0]?.pid;
  const eligibleRows = (result.roundLayers ?? []).filter(({ round, players }) =>
    round <= result.bossRound && players[pid]?.prepTotals);
  const last = eligibleRows.at(-1);
  const counts = Object.fromEntries(bonds.map(id => [id, last?.players[pid].prepTotals[id] ?? 0]));
  const rating = rateLayers(counts);
  return { ...rating, round: last?.round ?? null, reward: layerRewardFor(rating.raw, result.victory, true) };
}

export function promotionTrainingReward(result, coreCards) {
  const pid = result.players[0]?.pid;
  const promotion = { merges: 0, picks: 0, encorePicks: 0, corePicks: 0 };
  for (const { players } of result.roundLayers ?? []) {
    for (const event of players[pid]?.promotions ?? []) {
      if (event.kind === 'merge') promotion.merges++;
      if (event.kind === 'reward') {
        promotion.picks++;
        if (event.encore) promotion.encorePicks++;
        if (coreCards.includes(event.id) || coreCards.includes(event.charId)) promotion.corePicks++;
      }
    }
  }
  const raw = promotion.merges * 0.035 + promotion.encorePicks * 0.05 + promotion.corePicks * 0.08;
  return { ...promotion, raw, reward: (result.victory ? 0.30 : 0.08) * raw / (0.45 + raw) };
}
