export const profiles = Object.freeze({
  draft: Object.freeze({ shopping: false, ursus: 1.45, kjerag: 1.3, iberia: 1.16 }),
  balanced: Object.freeze({ shopping: true, ursus: 1.45, kjerag: 1.3, iberia: 1.16, bondBonus: 12, reserve: 3 }),
  economy: Object.freeze({ shopping: true, ursus: 1.2, kjerag: 1.15, iberia: 1.08, bondBonus: 8, reserve: 1 }),
  steady: Object.freeze({ shopping: true, shopThrough: 7, ursus: 1.25, kjerag: 1.15, iberia: 1.12, bondBonus: 10, reserve: 2 }),
  guide: Object.freeze({ shopping: false, legacyLayout: true, ursus: 1.15, kjerag: 1.1, iberia: 1.1 }),
});

const factionKeys = { ursusShip: 'ursus', kjeragShip: 'kjerag', iberiaShip: 'iberia' };
const levelByRound = [1, 2, 2, 3, 3, 4, 4, 5, 5, 5, 6, 6, 6, 6];

export function weightedBand(pairs, getBonds, profile, random) {
  const weighted = pairs.filter(([, weight]) => weight > 0).map(([id, weight]) => {
    const factor = Math.max(1, ...getBonds(id).map(bond => profile[factionKeys[bond]] ?? 1));
    return [id, weight * factor];
  });
  if (!weighted.length) return undefined;
  let remaining = random() * weighted.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [id, weight] of weighted) {
    remaining -= weight;
    if (remaining < 0) return id;
  }
  return weighted.at(-1)[0];
}

export function shouldUpgrade({ round, bossRound, level, cap, owned, price, funds, maxLevel }, profile) {
  if (level >= maxLevel || funds < price) return false;
  if (price === 0) return true;
  if (round >= bossRound || level >= levelByRound[Math.min(round, levelByRound.length - 1)]) return false;
  const required = Math.min(cap, round < 5 ? cap : 6);
  return owned >= required && funds >= price + profile.reserve;
}
