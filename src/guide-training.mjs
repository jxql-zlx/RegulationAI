export const guideEnabled = build => {
  const mode = process.env.REGULATION_GUIDE ?? 'encore,shapeshifter';
  return mode === 'all' || mode.split(',').includes(build);
};

export const archetto = 'chess_char_3_16_a';
export const bridge = 'chess_char_2_17_a';
export const sandal = 'chess_char_4_27_a';
export const blackKey = 'chess_char_4_01_a';
export const heyak = 'chess_char_4_18_a';
export const logos = 'chess_char_6_08_a';
export const mirrorwright = 'chess_char_1_20_a';
export const pepe = 'chess_char_5_06_a';
export const silverash = 'chess_char_5_08_a';
export const mon3tr = 'chess_char_5_20_a';
export const amiya = 'chess_char_5_26_a';
export const czerny = 'chess_char_3_01_a';
export const muelsyse = 'chess_char_6_19_a';
export const trioMorphTargets = Object.freeze({ [heyak]: 'skillfulShip', [pepe]: 'preciShip' });
export const wisadel = 'char_1035_wisdel';
export const arcaneGear = Object.freeze(['chess_item_3_07_e_a', 'chess_item_3_07_e_b']);
export const earlyLethania = Object.freeze(['chess_char_1_19_a', 'chess_char_2_01_a', 'chess_char_2_07_a']);
export const letoEncore = earlyLethania[2];
export const transitionCards = Object.freeze({
  'chess_char_1_09_a': { skill: 1, control: true, air: true }, // 卡达
  'chess_char_1_17_a': { skill: 0, crowd: true, air: true }, // 陨星
  'chess_char_2_11_a': { skill: 1, crowd: true, air: true }, // 云迹
  'chess_char_2_13_a': { skill: 1, control: true, crowd: true, air: true }, // 波登可
  'chess_char_2_14_a': { skill: 1, control: true, crowd: true }, // 承曦格雷伊
  'chess_char_3_10_a': { skill: 1, control: true, crowd: true, air: true }, // 深巡
  'chess_char_3_13_a': { skill: 1, control: true, crowd: true }, // 忍冬
  'chess_char_3_15_a': { skill: 0, crowd: true, air: true }, // 水灯心
  'chess_char_3_17_a': { skill: 1, control: true, air: true }, // 吉星
});

export function transitionWaveScore(card, threats, airCovered) {
  const { control, crowd, air } = card;
  if (threats.air > 0 && !airCovered && !air) return 0;
  return Number(Boolean(control)) + Number(Boolean(crowd)) * (threats.ground >= 8 ? 3 : 1) +
    (threats.air > 0 && air ? (airCovered ? 1 : 4) : 0);
}

const trioCores = Object.freeze([pepe, silverash, heyak, mon3tr, amiya, 'chess_char_2_11_a', 'chess_char_2_14_a', blackKey]);
export const buildCoreCards = Object.freeze({
  mech: ['chess_char_5_22_a', 'chess_char_2_14_a', 'chess_char_2_11_a', 'chess_char_2_06_a'],
  encore: trioCores, 'morph-trio': [...trioCores, wisadel],
  shapeshifter: [heyak, blackKey, 'chess_char_5_01_a', 'chess_char_5_11_a', ...earlyLethania],
});

export function holdMechAtTwo({ round, release, lp, elite, gravelCopies, indomDistinct }) {
  if (round >= Math.min(release, 9) || lp <= 10) return false;
  if (round < 4) return true;
  return lp >= (round <= 6 ? 14 : 20) && (!elite || (gravelCopies < 2 && indomDistinct >= 2));
}

export function shapeshifterShopLevel({ round, route, lp, shop, hasHeyak, hasFinisher, findsTierFour }) {
  const three = route === 7 ? 4 : 5;
  const four = route === 7 ? 7 : 8;
  if (round < 3 && lp > 12) return 1;
  if (round < three) return 2;
  if (round < four && !(round >= 6 && (findsTierFour || lp <= 20))) return 3;
  if (shop >= 4 && ((hasHeyak && hasFinisher && round >= (route === 8 ? 11 : 9)) || round >= 12)) return 5;
  return 4;
}

export function visionTraitLayers(base, elite, facingPartner) {
  const count = base === sandal ? 6 : base === archetto ? 3 : base === bridge ? 2 : 0;
  return count * (elite ? 2 : 1) * (base !== sandal && facingPartner ? 2 : 1);
}
