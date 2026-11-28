export const guideEnabled = build => {
  const mode = process.env.REGULATION_GUIDE ?? 'encore,shapeshifter';
  return mode === 'all' || mode.split(',').includes(build);
};

export const archetto = 'chess_char_3_16_a';
export const bridge = 'chess_char_2_17_a';
export const sandal = 'chess_char_4_27_a';
export const blackKey = 'chess_char_4_01_a';
export const heyak = 'chess_char_4_18_a';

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
  if (round < four && !(findsTierFour && round >= 6)) return 3;
  if (shop >= 4 && ((hasHeyak && hasFinisher && round >= (route === 8 ? 11 : 9)) || round >= 12)) return 5;
  return 4;
}

export function visionTraitLayers(base, elite, facingPartner) {
  const count = base === sandal ? 6 : base === archetto ? 3 : base === bridge ? 2 : 0;
  return count * (elite ? 2 : 1) * (base !== sandal && facingPartner ? 2 : 1);
}
