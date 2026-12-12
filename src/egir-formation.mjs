// 晓剑《灵巧阿戈尔摆法一图流》 https://www.douyin.com/note/7715332232864705235
// Each row starts at a local board coordinate. The engine mirrors both tiles and directions on bossR.
const operators = {
  华: 'chess_char_4_26_a', 水: 'chess_char_4_11_a', 安: 'chess_char_2_23_a',
  夜: 'chess_char_4_22_a', 幽: 'chess_char_1_03_a', 归: 'chess_char_4_10_a',
  深: 'chess_char_3_10_a', 乌: 'chess_char_5_10_a', 斯: 'chess_char_3_11_a',
  浊: 'chess_char_6_03_a', 克: 'chess_char_6_04_a', 歌: 'chess_char_5_09_a',
};
const directions = { '→': 'RIGHT', '←': 'LEFT', '↑': 'UP', '↓': 'DOWN' };

function row(r, start, line) {
  return line.split(' ').map(([role, arrow], index) => ({
    id: operators[role], tile: `${r},${start + index}`, dir: directions[arrow],
  }));
}

export const egirMaps = {
  // 栏杆 3–7
  m02: {
    early: [...row(12, 6, '华→ 水↓ 安→'), ...row(11, 5, '夜→ 幽→ 归→ 深↑')],
    late: [...row(12, 5, '华→ 水→ 乌↓ 斯→'), ...row(11, 5, '浊→ 克→ 归→ 歌↑')],
    greed: [...row(12, 5, '华→ 水→ 克→ 浊↓'), ...row(11, 5, '斯↑ 歌← 乌← 归←')],
    large: [...row(12, 5, '斯↓ 歌← 水← 归←'), ...row(11, 5, '华→ 浊→ 克→ 乌↑')],
    small: [...row(12, 4, '斯↓ 歌← 水← 归←'), ...row(11, 4, '华→ 克→ 浊→ 乌↑')],
  },
  // 源石 8–11
  m04: {
    early: [...row(11, 5, '华→ 水↓ 安→'), ...row(10, 4, '夜→ 幽→ 归→ 深↑')],
    late: [...row(11, 5, '浊→ 水↓ 华← 斯←'), ...row(10, 5, '克→ 乌→ 归→ 歌↑')],
    large: [...row(11, 6, '浊→ 克→ 归↓'), ...row(10, 5, '斯↑ 歌← 乌← 水←'), ...row(9, 8, '华↑')],
    small: [...row(11, 4, '歌↓ 斯← 水← 归←'), ...row(10, 4, '华→ 克→ 浊→ 乌↑')],
  },
  // 装置 12–15
  m03: {
    early: [...row(10, 3, '夜→ 华→ 水↓ 安→'), ...row(9, 4, '幽→ 归→ 深↑')],
    late: [...row(10, 3, '浊↓ 华→ 水→ 歌↓'), ...row(9, 3, '克→ 乌→ 归↑ 斯→')],
    large: [...row(12, 7, '克→ 归↓'), ...row(11, 6, '华↓ 浊↑ 歌↓'), ...row(10, 6, '水↑ 斯← 乌←')],
    small: [...row(10, 4, '安↓ 歌← 水← 归←'), ...row(9, 4, '华→ 克→ 浊→ 乌↑')],
  },
  // 沼泽 16–19
  m06: {
    early: [...row(10, 5, '华→ 水↓'), ...row(9, 4, '夜→ 幽→ 归→ 深→ 安↑')],
    late: [...row(10, 4, '浊↓ 华↓ 斯→ 歌↓'), ...row(9, 3, '克→ 归→ 水→ 乌↑')],
    large: [...row(12, 7, '斯→ 归↓'), ...row(11, 6, '克→ 浊↑ 乌↓'), ...row(10, 6, '华→ 水← 歌←')],
    small: [...row(11, 5, '安↓ 归←'), ...row(10, 4, '华→ 水← 歌↑'), ...row(9, 4, '克→ 浊→ 乌↑')],
  },
  // 喷气 20–23
  m05: {
    early: [...row(12, 5, '幽→ 归→ 深↓'), ...row(11, 4, '夜→ 华→ 水↑ 安↓')],
    late: [...row(12, 4, '歌→ 克→ 浊→ 乌↓'), ...row(11, 5, '华→ 水↑ 归↓'), ...row(10, 7, '斯↓')],
    large: [...row(12, 7, '克→ 浊↓'), ...row(11, 6, '华→ 水↓ 归←'), ...row(10, 7, '乌→ 歌↓'), ...row(9, 8, '斯→')],
    small: [...row(12, 4, '歌↓ 斯← 浊→ 克↓'), ...row(11, 4, '华→ 归↑ 水← 乌←')],
  },
  // 雪原 24–28
  m11: {
    early: [...row(11, 5, '华→ 水↓ 夜↓'), ...row(10, 6, '归→ 深→ 安↑'), ...row(9, 6, '幽↑')],
    late: [...row(10, 3, '水↓ 华←'), ...row(10, 6, '归↑'), ...row(9, 3, '克→ 浊→ 乌→ 歌↑')],
    large: [...row(12, 6, '浊→ 克→ 归↓'), ...row(11, 6, '华→ 水← 歌↓'), ...row(10, 7, '斯↑ 乌←')],
    small: [...row(12, 6, '斯↓ 歌←'), ...row(11, 6, '华→ 水↑ 乌←'), ...row(10, 6, '克→ 浊→ 归↑')],
    gun: [...row(12, 5, '斯↓ 歌← 乌←'), ...row(11, 5, '华→ 浊↓ 水↑'), ...row(10, 6, '克→ 归↑')],
  },
  // 隐匿地板 29–33
  m09: {
    early: [...row(12, 5, '华→ 水↓ 安→'), ...row(11, 4, '夜→ 深→ 归→ 幽↑')],
    late: [...row(12, 4, '华→ 水→ 歌↓ 斯→'), ...row(11, 4, '克→ 浊↑ 乌→ 归↑')],
    large: [...row(12, 6, '克→ 浊↓'), ...row(11, 6, '华→ 水↓'), ...row(10, 7, '乌↓'), ...row(9, 7, '歌→ 归→ 斯↑')],
    small: [...row(12, 6, '浊→ 克↓'), ...row(11, 5, '乌→ 华→ 水↓'), ...row(10, 5, '斯↑ 歌← 归←')],
    gun: [...row(12, 3, '歌↓ 斯← 水← 归←'), ...row(11, 3, '华→ 克→ 浊→ 乌↑')],
  },
  // 传送炮 34–37
  m10: {
    early: [...row(10, 3, '华→ 水↓ 夜←'), ...row(9, 3, '幽→ 归→ 深→ 安↑')],
    late: [...row(10, 3, '华→ 水→ 乌↓ 斯↑'), ...row(9, 3, '克→ 浊↑ 归→ 歌↑')],
    large: [...row(12, 6, '浊→ 克→ 歌↓'), ...row(11, 6, '华→ 水↓ 归←'), ...row(10, 6, '乌↑ 斯←')],
    small: [...row(12, 5, '浊↓ 斯→ 歌↓'), ...row(11, 5, '克→ 乌↑ 归↓'), ...row(10, 6, '华→ 水←')],
  },
  // 加速地板 38–41
  m12: {
    early: [...row(12, 4, '华↓'), ...row(11, 4, '水↓ 安↑'), ...row(10, 3, '幽→ 归→ 深↑'), ...row(9, 4, '夜↑')],
    late: [...row(12, 4, '华↓'), ...row(11, 3, '浊↓ 水→ 乌↓'), ...row(10, 3, '克→ 归↑ 歌↓')],
    large: [...row(12, 6, '克→ 浊↓'), ...row(11, 7, '水↓ 华←'), ...row(10, 7, '归↓'), ...row(9, 7, '乌→ 歌→ 斯↑')],
    small: [...row(11, 3, '斯↓ 歌← 乌←'), ...row(10, 4, '华→ 水↑'), ...row(9, 3, '克→ 浊→ 归↑')],
  },
};

export const egirSubstitutes = new Map([
  [operators.夜, 'chess_char_6_11_a'], // 遥
  [operators.华, 'chess_char_6_20_a'], // 帕拉斯
]);

export function egirLayout(match, late, greedy = false) {
  const stage = match.stageId?.split('_').at(-1);
  const layouts = egirMaps[stage];
  if (!layouts) return [];
  if (match.wave) return late ? layouts.late : layouts.early;
  const boss = match.round > match.gd.bossRound ? match.hiddenBossId : match.bossId;
  const gun = boss === 'boss_2' || boss === 'boss_9';
  const small = gun || ['boss_13', 'boss_16', 'boss_17'].includes(boss);
  const layout = small ? (gun ? layouts.gun ?? layouts.small : layouts.small) :
    (greedy ? layouts.greed ?? layouts.large : layouts.large);
  if (match.round !== 15) return layout;
  // Guide pages 19, 26 and 36 swap the operators while keeping each tile's facing.
  const swap = small && stage === 'm06' ? operators.归 :
    !small && (stage === 'm10' || stage === 'm11') ? operators.乌 : null;
  if (!swap) return layout;
  return layout.map(slot => slot.id === operators.歌 ? { ...slot, id: swap } :
    slot.id === swap ? { ...slot, id: operators.歌 } : slot);
}
