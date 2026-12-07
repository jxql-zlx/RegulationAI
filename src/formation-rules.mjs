import { specialistBuilds } from './specialist-builds.mjs';

export function skillfulCovers(source, target, layers) {
  const rowDistance = Math.abs(source[0] - target[0]);
  const colDistance = Math.abs(source[1] - target[1]);
  return layers >= 40 ? Math.max(rowDistance, colDistance) <= 1 : rowDistance + colDistance <= 1;
}

export function isStraightAhead(from, to, direction) {
  const row = to[0] - from[0];
  const col = to[1] - from[1];
  if (direction === 'UP' || direction === 'DOWN') return col === 0 && (direction === 'UP' ? row > 0 : row < 0);
  return row === 0 && (direction === 'LEFT' ? col < 0 : col > 0);
}

export function leaderAttackPlacement(reaches, backline, onRoute, inStrike, adjacentStrike, careful) {
  const risk = Number(Boolean(onRoute)) * 11 + Number(Boolean(inStrike)) * 15 + Number(Boolean(adjacentStrike)) * 6;
  return Number(reaches) * (backline ? 36 : 30) - (backline ? risk * (careful ? 1.5 : 1) : 0);
}

export const indomRedeployChance = layers => Math.min(1, 0.18 + 0.004 * Math.max(0, layers));
export const scopeDistance = (from, to) => Math.hypot(from[0] - to[0], from[1] - to[1]) >= 3 - 1e-6;
export const chooseLayerFirst = (policy, hasWave, round, bossRound, lp) =>
  policy === 'layers' || (policy === 'hybrid' && hasWave && round < bossRound - 3 && lp > 15);

export const mechCore = Object.freeze({
  iron: 'chess_char_5_22_a', greyy: 'chess_char_2_14_a', cloud: 'chess_char_2_11_a', gravel: 'chess_char_2_06_a',
});
export const mechBonds = Object.freeze(['skillfulShip', 'indomShip', 'kazimierzShip']);

export function duplicateMechBonus(ids, bonds) {
  const { iron, gravel, cloud } = mechCore;
  const copies = id => Number(ids.filter(base => base === id).length >= 2);
  const skillful = bonds.skillfulShip?.active ? copies(cloud) * 38 : 0;
  const indom = ids.includes(iron) && bonds.indomShip?.active ? copies(gravel) * (bonds.indomShip.tier >= 2 ? 46 : 22) : 0;
  return skillful + indom;
}

export function mechCoreLineupBonus(ids, bonds) {
  if (!ids.includes(mechCore.iron)) return 0;
  return Number(ids.includes(mechCore.greyy)) * 24 + Number(ids.includes(mechCore.cloud)) * 38 +
    Number(ids.includes(mechCore.gravel)) * (bonds.indomShip?.active ? 34 : 18);
}

const trioTargets = { preciShip: [3, 104], skillfulShip: [2, 72], arcaneShip: [3, 99] };
export const isTrio = build => build === 'encore' || build === 'morph-trio';

export const buildTargets = Object.freeze({
  ...Object.fromEntries(Object.entries(specialistBuilds).map(([name, spec]) => [name, spec.bonds])),
  encore: trioTargets,
  'morph-trio': trioTargets,
  mech: { indomShip: [3, 130], skillfulShip: [2, 120] },
  shapeshifter: { lethaniaShip: [3, 155], preciShip: [3, 62], arcaneShip: [3, 68], docShip: [3, 53] },
});

export function lineupBonus(build, bonds, ranged, hasMech) {
  const objectives = buildTargets[build];
  let value = 0;
  for (const [id, [wanted, bonus]] of Object.entries(objectives)) {
    const bond = bonds[id];
    const members = Math.min(wanted, bond?.count ?? 0);
    value += bonus * (0.45 * members / wanted + (members === wanted && bond?.active ? 0.55 : 0));
  }
  if (isTrio(build) && bonds.preciShip?.tier >= 2) value += Math.min(ranged, 5) * 6;
  if (build === 'shapeshifter' && bonds.lethaniaShip?.active) {
    value += Math.max(0, Math.min(6, bonds.lethaniaShip.count) - 3) * 13;
  }
  if (build === 'mech' && hasMech) value += 82;
  return value;
}
