import { archetto, heyak } from './guide-training.mjs';

export const coopStrategies = Object.freeze(['regulation-vision', 'regulation-victoria', 'regulation-raid', 'regulation-egir']);
export const encoreCoopStrategies = Object.freeze(['regulation-vision', 'regulation-victoria', 'regulation-egir', 'regulation-local']);

export const specialistBuilds = Object.freeze({
  'dur-nar-courtyard': {
    bands: ['band_limit'],
    bonds: { skillfulShip: [2, 60], preciShip: [3, 52], arcaneShip: [3, 36], visiShip: [2, 32] },
    early: ['chess_char_3_16_a', 'chess_char_2_17_a', 'chess_char_1_06_a'],
    core: ['chess_char_4_23_a', 'chess_char_4_26_a', 'chess_char_5_06_a', 'chess_char_5_08_a',
      'chess_char_5_20_a', 'chess_char_5_26_a'],
    skills: { chess_char_3_16_a: 0, chess_char_4_23_a: 0, chess_char_4_26_a: 1, chess_char_5_06_a: 0 },
    schedule: [2, 4, 6, 9, 13],
  },
  'stalwart-victoria': {
    bands: ['band_victoria', 'band_harold'],
    requiredBonds: ['victoriaShip', 'steadShip'],
    requiredUnits: ['chess_char_4_14_a'],
    bonds: { victoriaShip: [6, 130], steadShip: [3, 74], arcaneShip: [2, 29] },
    early: ['chess_char_1_05_a', 'chess_char_1_06_a', 'chess_char_2_09_a', 'chess_char_2_10_a',
      'chess_char_2_12_a', 'chess_char_3_15_a', 'chess_char_3_21_a'],
    core: ['chess_char_4_14_a', 'chess_char_4_15_a', 'chess_char_5_14_a', 'chess_char_6_02_a',
      'chess_char_5_17_a', 'chess_char_6_15_a'],
    skills: { chess_char_4_14_a: 0, chess_char_3_21_a: 0 },
    itemBonds: ['victoriaShip', 'steadShip'],
    schedule: [2, 4, 6, 9, 12],
  },
  'raid-kazimierz': {
    bands: ['band_mlynar', 'band_kazimier'],
    requiredBonds: ['kazimierzShip', 'raidShip'],
    requiredUnits: ['chess_char_6_05_a'],
    bonds: { kazimierzShip: [6, 132], raidShip: [2, 64], indomShip: [2, 29] },
    early: ['chess_char_1_04_a', 'chess_char_2_06_a', 'chess_char_2_21_a', 'chess_char_3_12_a',
      'chess_char_3_20_a'],
    core: ['chess_char_4_12_a', 'chess_char_4_13_a', 'chess_char_5_24_a', 'chess_char_6_05_a',
      'chess_char_6_13_a', 'chess_char_6_14_a'],
    skills: { chess_char_3_12_a: 2, chess_char_4_12_a: 1, chess_char_6_13_a: 0 },
    itemBonds: ['kazimierzShip', 'raidShip'],
    schedule: [2, 4, 6, 9, 12],
  },
  'quintus-egir': {
    coopOnly: true,
    bands: ['band_mess'],
    requiredBonds: ['egirShip'],
    bonds: { egirShip: [6, 150], skillfulShip: [2, 65] },
    early: ['chess_char_1_03_a', 'chess_char_2_23_a', 'chess_char_3_10_a', 'chess_char_3_11_a'],
    core: ['chess_char_4_10_a', 'chess_char_4_11_a', 'chess_char_5_09_a', 'chess_char_5_10_a',
      'chess_char_6_03_a', 'chess_char_6_04_a', 'chess_char_4_26_a', 'chess_char_6_20_a'],
    skills: { chess_char_6_04_a: 1, chess_char_5_10_a: 2, chess_char_5_09_a: 2, chess_char_4_11_a: 0,
      chess_char_3_11_a: 1, chess_char_4_26_a: 0, chess_char_6_03_a: 1, chess_char_4_10_a: 1,
      chess_char_6_11_a: 1, chess_char_6_20_a: 0, chess_char_5_01_a: 1 },
    itemBonds: ['egirShip'],
    schedule: [2, 4, 6, 9, 12],
  },
});

export const specialistBands = new Set(Object.values(specialistBuilds).flatMap(spec => spec.bands));

export function blockedRequirements(match, build, center) {
  const spec = specialistBuilds[build];
  let bonds = spec?.requiredBonds ?? [];
  let units = spec?.requiredUnits ?? [];
  if (build === 'dur-nar-courtyard') {
    // Amiya is optional. Warfarin must actually be obtainable even if one of her bonds is banned.
    const carry = { archetto, heyak }[center] ?? 'chess_char_4_23_a';
    units = [carry, 'chess_char_4_26_a'];
    bonds = ['skillfulShip'];
    if (center === 'archetto') bonds.push('preciShip', 'visiShip');
    if (center === 'heyak') bonds.push('preciShip', 'arcaneShip');
  } else if (build === 'encore' || build === 'morph-trio') {
    bonds = ['skillfulShip', 'preciShip', 'arcaneShip'];
  }
  return [
    ...bonds.filter(id => match.disabledBonds.includes(id) || !match.bondPlayable(id)),
    ...units.filter(id => !match.pool.entries.has(id)),
  ];
}
