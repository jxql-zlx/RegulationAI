// Decisions specific to the local Stalwart Victoria seat. The simulator owns
// acquisition, skill triggers, equipment upgrades, legality and layer settlement.
const victoria = 'victoriaShip';
const jessica = 'chess_char_4_14_a';
const stainless = 'chess_char_4_15_a';
const saria = 'chess_char_5_17_a';
const catherine = 'chess_char_3_21_a';
const pager = 'chess_item_4_01_e_a';
const core = [jessica, stainless, saria];
const field = player => [...player.board.values()].filter(p => p.kind === 'chess');
const base = (player, p) => player.gd.baseIdOf(p.id);
const veteran = (player, p) => Number(player.gd.isGolden(p.id));

function priorityUnit(player, pieces, id) {
  return pieces.filter(p => base(player, p) === id).sort((a, b) => veteran(player, b) - veteran(player, a))[0];
}

export function seekHammer(player, id) {
  return player.gd.baseIdOf(id) === catherine &&
    player.bonds.victoriaShip?.count >= 6 && player.bonds.steadShip?.count >= 3;
}

export function victoriaPriority(player, id) {
  const key = player.gd.baseIdOf(id);
  if (core.includes(key) && !player.allChess().some(p => base(player, p) === key)) return 16 - core.indexOf(key);
  if (seekHammer(player, id)) return 12;
  return 0;
}

export function pagerTarget(player) {
  // This module reads the first printed bond. A secondary bond or a transfer
  // item alone cannot produce a Victoria offer.
  return player.allChess().find(p => player.gd.chess(p.id)?.bonds?.[0] === victoria) ?? null;
}

export function useVictoriaPager(player) {
  if (player.offers.length) return;
  const item = player.itemCards().find(p => p.id === pager);
  const target = item && pagerTarget(player);
  if (target) player.equip(item.uid, target.uid);
}

// null deliberately holds a managed item. undefined keeps the normal target
// policy, including consumables, conversions, magic and special equipment.
export function victoriaTarget(match, player, item) {
  if (item.id === pager) return player.offers.length ? null : pagerTarget(player);
  const gd = player.gd;
  const rec = gd.item(item.id);
  // Some passive equipment (e.g. the electric hammer) has no kind in 0.4.2.
  if (rec?.itemType !== 'EQUIP' || rec.canGiveBond || rec.kind?.startsWith('consume_on_equip')) return;
  const room = field(player).filter(p => (p.items?.length ?? 0) < gd.equipSlots(p.id));
  const canUpgrade = !rec.isGolden && (rec.upgradeChessId || rec.goldenId);
  if (canUpgrade && match.round < gd.bossRound) {
    const smith = priorityUnit(player, room, stainless);
    if (smith) return smith;
  }
  if (!rec.isGolden && !canUpgrade) return;
  // Jessica counts different carriers, including herself. Give the next
  // upgraded item to an empty slot on an unequipped ally first.
  const allies = room.filter(p => base(player, p) !== stainless);
  const score = p => (p.items?.length ? 0 : 100) + 2 * gd.tierOf(p.id) + veteran(player, p);
  return allies.sort((a, b) => score(b) - score(a))[0] ?? (rec.isGolden ? null : undefined);
}

export function distributeVictoriaGear(match, player) {
  for (const item of player.itemCards()) {
    if (item.id === pager) continue;
    const target = victoriaTarget(match, player, item);
    if (target) player.equip(item.uid, target.uid);
  }
}

// Prefer turning in place. Otherwise only move Saria to an unoccupied legal
// adjacent tile. The engine also checks map restrictions and locked tiles.
export function faceJessica(player) {
  const pieces = field(player);
  const target = priorityUnit(player, pieces, jessica);
  const copy = priorityUnit(player, pieces, saria);
  if (!target || !copy) return false;
  const [r, c] = player.find(target.uid).key.split(',').map(Number);
  const here = player.find(copy.uid).key;
  const options = [[r, c - 1, 'RIGHT'], [r, c + 1, 'LEFT'], [r - 1, c, 'UP'], [r + 1, c, 'DOWN']];
  const key = ([row, col]) => row + ',' + col;
  options.sort((a, b) => Number(key(b) === here) - Number(key(a) === here));
  for (const tile of options) {
    if (key(tile) !== here && player.board.has(key(tile))) continue;
    const [row, col, dir] = tile;
    if (player.move(copy.uid, { area: 'board', row, col }, dir)?.ok) return true;
  }
  return false;
}
