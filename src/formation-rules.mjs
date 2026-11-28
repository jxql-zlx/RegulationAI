export function skillfulCovers(source, target, layers) {
  const rowDistance = Math.abs(source[0] - target[0]);
  const colDistance = Math.abs(source[1] - target[1]);
  return layers >= 40 ? Math.max(rowDistance, colDistance) <= 1 : rowDistance + colDistance <= 1;
}

export const indomRedeployChance = layers => Math.min(1, 0.18 + 0.004 * Math.max(0, layers));
export const scopeDistance = (from, to) => Math.hypot(from[0] - to[0], from[1] - to[1]) > 3;

export const buildTargets = Object.freeze({
  encore: { preciShip: [3, 104], skillfulShip: [2, 72], arcaneShip: [3, 99] },
  mech: { indomShip: [3, 110], skillfulShip: [2, 76], preciShip: [3, 26] },
  shapeshifter: { lethaniaShip: [3, 46], preciShip: [3, 76], arcaneShip: [3, 80], docShip: [3, 55] },
});

export function lineupBonus(build, bonds, ranged, hasMech) {
  const objectives = buildTargets[build];
  let value = 0;
  for (const [id, [wanted, bonus]] of Object.entries(objectives)) {
    const bond = bonds[id];
    const members = Math.min(wanted, bond?.count ?? 0);
    value += bonus * (0.45 * members / wanted + (members === wanted && bond?.active ? 0.55 : 0));
  }
  if (build === 'encore' && bonds.preciShip?.tier >= 2) value += Math.min(ranged, 5) * 6;
  if (build === 'mech' && hasMech) value += 82;
  return value;
}
