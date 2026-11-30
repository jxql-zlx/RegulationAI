import { applyPlanSteps, fieldModel, freeHandSlot, LayoutPlan, PLAN_DIRS, rangeRec, rangeTiles } from './bot.js';
import { freeSlot, legalTiles, parseKey, pieceDir, placeClass, tileKey } from './board.js';
import { extendedGrid } from '../../shared/loadoutRecord.js';
import { isStraightAhead, mechCore, scopeDistance } from './formation-rules.mjs';

export function mechRangeRecord(player, chess) {
  const record = rangeRec(player, chess);
  const extend = record.talents?.[1]?.bb?.ability_range_forward_extend ?? 0;
  return { ...record, rangeGrid: extendedGrid(record.rangeGrid, extend) };
}

function gravelLayout(player, pieces, plan) {
  const data = player.gd || player.m.gd;
  const units = pieces.filter(piece => piece.kind === 'chess' && plan.has(piece.uid));
  const irons = units.filter(piece => data.baseIdOf(piece.id) === mechCore.iron);
  const gravel = units.filter(piece => data.baseIdOf(piece.id) === mechCore.gravel);
  const ranges = new Map(irons.map(piece => [piece.uid, mechRangeRecord(player, data.chess(piece.id))]));
  const fronts = (piece, tile, dir) => rangeTiles(ranges.get(piece.uid), ...parseKey(tile), dir)
    .filter(target => isStraightAhead(parseKey(tile), parseKey(target), dir));
  const active = irons.length > 0 && gravel.length > 0;
  const covered = new Set(irons.flatMap(piece => fronts(piece, plan.get(piece.uid), plan.dirOf(piece.uid))));
  const misplaced = active ? gravel.filter(piece => !covered.has(plan.get(piece.uid))) : [];
  return { data, units, irons, gravel, fronts, active, misplaced };
}

function seatGravel(player, base, layout, excluded = new Set(), leader = null) {
  const { data, units, irons, gravel, fronts } = layout;
  const movable = units.filter(piece => !irons.includes(piece) && !excluded.has(piece.uid));
  const feed = gravel.filter(piece => !excluded.has(piece.uid));
  function copyPlan() {
    const plan = new LayoutPlan([...base].filter(([uid]) => !excluded.has(uid)));
    plan.dirs = new Map(base.dirs);
    if (base.lineup || excluded.size) plan.lineup = new Set([...(base.lineup ?? base.keys())].filter(uid => !excluded.has(uid)));
    if (base.swaps) plan.swaps = base.swaps.filter(([, uid]) => !excluded.has(uid));
    return plan;
  }
  if (!feed.length) return copyPlan();
  const map = player.deployMap();
  const tiles = new Map([...irons, ...movable].map(piece => {
    const valid = legalTiles(map, placeClass(player, data.chess(piece.id)))
      .filter(([r, c]) => player._legal(piece, r, c)).map(([r, c]) => tileKey(r, c));
    const home = base.get(piece.uid);
    const [r, c] = parseKey(home);
    const distance = key => { const [a, b] = parseKey(key); return Math.abs(r - a) + Math.abs(c - b); };
    return [piece.uid, valid.sort((a, b) => distance(a) - distance(b))];
  }));
  const feedTiles = new Set(feed.flatMap(piece => tiles.get(piece.uid)));
  const options = irons.map(piece => {
    const record = leader ? mechRangeRecord(player, data.chess(piece.id)) : null;
    return tiles.get(piece.uid).flatMap(tile => {
      const anchor = parseKey(tile);
      const scope = Boolean(leader?.centers?.some(center => scopeDistance(anchor, center)));
      return [base.dirOf(piece.uid), ...PLAN_DIRS.filter(dir => dir !== base.dirOf(piece.uid))].map(dir => {
        const reachesLeader = leader && rangeTiles(record, ...anchor, dir).some(key => leader.tiles.has(key));
        return { tile, dir, front: fronts(piece, tile, dir).filter(key => feedTiles.has(key)),
          priority: reachesLeader ? 1 + Number(scope) : 0 };
      });
    }).sort((a, b) => b.priority - a.priority);
  });
  const capacity = options.map(list => Math.max(0, ...list.map(option => option.front.length)));
  const fixed = new Map();
  function place(index, covered) {
    if (covered.size + capacity.slice(index).reduce((sum, count) => sum + count, 0) < feed.length) return null;
    if (index < irons.length) {
      for (const option of options[index]) {
        if (fixed.has(option.tile)) continue;
        fixed.set(option.tile, option);
        const solution = place(index + 1, new Set([...covered, ...option.front]));
        if (solution) return solution;
        fixed.delete(option.tile);
      }
      return null;
    }
    const assigned = new Map();
    function assign(piece, visited) {
      for (const tile of tiles.get(piece.uid)) {
        if (fixed.has(tile) || visited.has(tile) || (feed.includes(piece) && !covered.has(tile))) continue;
        visited.add(tile);
        const before = assigned.get(tile);
        if (!before || assign(before, visited)) {
          assigned.set(tile, piece);
          return true;
        }
      }
      return false;
    }
    if (![...movable].sort((a, b) => Number(feed.includes(b)) - Number(feed.includes(a)))
      .every(piece => assign(piece, new Set()))) return null;
    const plan = copyPlan();
    [...fixed.values()].forEach(({ tile, dir }, i) => {
      plan.set(irons[i].uid, tile);
      plan.dirs.set(irons[i].uid, dir);
    });
    for (const [tile, piece] of assigned) plan.set(piece.uid, tile);
    return plan;
  }
  return place(0, new Set());
}

function benchGravel(match, player, uid) {
  if (player.find(uid)?.area !== 'board') return;
  if (freeSlot(player.hand) < 0) freeHandSlot(match, player);
  const idx = freeSlot(player.hand);
  if (idx >= 0 && player.move(uid, { area: 'hand', idx }).ok) return;
  if (!player.sell(uid).ok) throw new Error('砾无法从不合规的格子撤下。');
}

export function constrainGravelPlans(match, player, pieces, plans) {
  if (!plans.length) return plans;
  const base = gravelLayout(player, pieces, plans[0]);
  const compatible = plans.map(plan => ({ plan, layout: gravelLayout(player, pieces, plan) })).filter(({ layout }) =>
    !base.active || (layout.irons.length && layout.gravel.length >= base.gravel.length));
  const valid = compatible.filter(({ layout }) => !layout.misplaced.length).map(({ plan }) => plan);
  const leader = base.active && !match.wave ? fieldModel(match, player, true).lead : null;
  const aimed = leader ? compatible.slice(0, 3).map(({ plan, layout }) =>
    seatGravel(player, plan, layout, new Set(), leader)).filter(Boolean) : [];
  // Keep several existing tactical priorities in the rehearsal when their layouts can be repaired.
  const repairs = compatible.filter(({ layout }) => layout.misplaced.length).slice(0, 3)
    .map(({ plan, layout }) => seatGravel(player, plan, layout)).filter(Boolean);
  if (aimed.length || repairs.length) return [...aimed, ...valid.slice(0, 2), ...repairs, ...valid.slice(2)];
  if (valid.length) return valid;
  const excluded = new Set();
  const withdrawOrder = [...base.misplaced, ...base.gravel.filter(piece => !base.misplaced.includes(piece))];
  let repaired = seatGravel(player, plans[0], base, excluded, leader);
  for (const piece of withdrawOrder) {
    if (repaired) break;
    excluded.add(piece.uid);
    repaired = seatGravel(player, plans[0], base, excluded, leader);
  }
  for (const uid of excluded) benchGravel(match, player, uid);
  return [repaired];
}

export function readyWithGravelInFront(player) {
  const match = player.m;
  const actual = () => {
    const plan = new LayoutPlan([...player.board].map(([tile, piece]) => [piece.uid, tile]));
    plan.dirs = new Map([...player.board.values()].map(piece => [piece.uid, pieceDir(piece)]));
    return { plan, layout: gravelLayout(player, [...player.board.values()], plan) };
  };
  const { plan, layout } = actual();
  if (layout.misplaced.length) {
    const repaired = seatGravel(player, plan, layout);
    if (repaired) for (const _step of applyPlanSteps(match, player, layout.units, repaired)) { /* Apply before ready. */ }
    for (const piece of actual().layout.misplaced) benchGravel(match, player, piece.uid);
  }
  return player.setReady(true);
}
