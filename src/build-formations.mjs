import { fieldModel, LayoutPlan, PLAN_DIRS, rangeRec, rangeTiles, regulationPositionValue } from './bot.js';
import { basePositionClass, canPlace, legalTiles, parseKey, placeClass, tileKey } from './board.js';
import { computeBonds, pieceBonds } from './bondsMeta.js';
import { buildTargets, indomRedeployChance, lineupBonus, scopeDistance, skillfulCovers } from './formation-rules.mjs';

const iron = 'chess_char_5_22_a';
const gravel = 'chess_char_2_06_a';
const scopeIds = new Set(['chess_item_3_02_e_a', 'chess_item_3_02_e_b']);
const tileDistance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);

export function applyFormationGoals(match, player, build) {
  const data = player.gd || match.gd;
  const plan = player._botSelf.plan;
  const available = Object.keys(buildTargets[build]).filter(id => match.bondPlayable(id));
  player._regulationLayerBonds = new Set(available);
  if (build === 'encore') player._regulationFocus = available[0] ?? null;
  player._regulationLineupBonus = (bonds, units) => {
    const active = Object.fromEntries(available.map(id => [id, bonds[id]]));
    const ranged = units.filter(p => basePositionClass(data.chess(p.id)) === 'ranged').length;
    return lineupBonus(build, active, ranged, units.some(p => data.baseIdOf(p.id) === iron));
  };
  const candidates = available.flatMap(id => (data.bond(id)?.members ?? []))
    .map(id => data.chess(data.baseIdOf(id))).filter(unit => unit && !unit.isHidden)
    .filter(unit => unit.tier <= player.shop.level + 1);
  const weight = unit => {
    let matches = 0;
    for (const id of available) {
      if (!(unit.bonds ?? []).includes(id)) continue;
      const threshold = buildTargets[build][id][0];
      if ((player.bonds[id]?.count ?? 0) < threshold) matches++;
    }
    const layers = (unit.garrisonIds ?? []).some(id => {
      const trait = data.garrison(id);
      const target = JSON.stringify(trait?.bbStr ?? {});
      return available.some(bond => target.includes(bond));
    });
    return matches * 4 + Number(layers) * 2;
  };
  const targets = candidates.filter(unit => weight(unit) > 0)
    .sort((a, b) => weight(b) - weight(a) || a.tier - b.tier).map(unit => unit.chessId);
  plan.buy = [...new Set([...plan.buy, ...targets])].slice(0, 21);
  if (build === 'encore') {
    const covered = available.flatMap(id => player.allChess().filter(piece => (data.chess(piece.id)?.bonds ?? []).includes(id))
      .slice(0, buildTargets[build][id][0]).map(piece => piece.id));
    plan.keep = [...new Set(covered)];
  }
}

function clonePlan(base) {
  const plan = new LayoutPlan(base);
  plan.dirs = new Map(base.dirs);
  if (base.lineup) plan.lineup = base.lineup;
  if (base.swaps) plan.swaps = base.swaps;
  return plan;
}

function placementScore(units, plan, paths, lengthAware, bonds, crowding) {
  const poses = units.map(unit => ({ ...unit, tile: plan.get(unit.uid), at: parseKey(plan.get(unit.uid)) }));
  const agile = poses.filter(unit => unit.bonds.includes('skillfulShip'));
  const mech = poses.find(unit => unit.base === iron);
  const skillful = bonds.skillfulShip;
  const indom = bonds.indomShip;
  let value = 0;
  for (const it of poses) {
    const dir = plan.dirOf(it.uid);
    const cover = it.ranges.get(it.tile)?.get(dir) ?? [];
    const covered = new Set(cover);
    const others = poses.filter(unit => unit.uid !== it.uid);
    const power = it === mech ? 2.4 : it.ranged ? 1.3 : 1;
    const touches = paths.reduce((n, tile) => n + (covered.has(tile) ? 1 : 0), 0);
    const healing = it.rec.profession === 'MEDIC' || (bonds.docShip?.active && it.bonds.includes('docShip'));
    if (healing) value += others.filter(unit => covered.has(unit.tile)).length * 5;
    else value += power * Math.min(8, touches) * (lengthAware ? 3 : 2);
    if (skillful?.active && agile.some(a => skillfulCovers(a.at, it.at, skillful.layers ?? 0))) value += power * 9;
    if (it.scopes) {
      const far = paths.filter(tile => covered.has(tile) && scopeDistance(it.at, parseKey(tile))).length;
      value += it.scopes * Math.min(5, far) * 5;
    }
    if (bonds.arcaneShip?.tier >= 2 && it.bonds.includes('arcaneShip')) value += Math.min(6, touches) * 2;
    if (crowding) value -= others.filter(unit => unit.at[0] === it.at[0] || unit.at[1] === it.at[1]).length * 0.35;
    if (it === mech) {
      const inRange = others.filter(unit => covered.has(unit.tile));
      const chance = indomRedeployChance(indom?.layers ?? 0);
      const feed = inRange.filter(unit => unit.base === gravel ||
        (unit.ground && unit.bonds.includes('indomShip') && unit.rec.tier <= 2));
      if (indom?.tier >= 2) {
        value += Math.min(2, feed.length) * (12 + 22 * chance) + (feed.some(unit => unit.base === gravel) ? 12 : 0);
      }
      value -= inRange.filter(unit => !feed.includes(unit) || indom?.tier < 2 || !indom?.tier).length * 8;
    }
  }
  return value;
}

export function* formationCandidates(match, player, chosen, baseline) {
  const data = player.gd || match.gd;
  const map = player.deployMap();
  const model = fieldModel(match, player, !match.wave);
  const paths = [...new Set([...(model.lead?.tiles ?? []), ...model.routes.flatMap(route => route.tiles)])];
  if (!paths.length) return [];
  const active = chosen.filter(p => p.kind === 'chess' && baseline.has(p.uid) && data.chess(p.id));
  const board = new Map(active.map(p => [baseline.get(p.uid), p]));
  const hand = player.hand.filter(p => p && !active.includes(p));
  const bonds = computeBonds(data, { board, hand, layers: player.layers, bondCountBonus: player.bondCountBonus });
  if (active.length < 2) return [];
  const units = active.map(piece => {
    const rec = rangeRec(player, data.chess(piece.id));
    const cls = placeClass(player, data.chess(piece.id));
    const tiles = legalTiles(map, cls).map(([r, c]) => tileKey(r, c));
    const ranges = new Map(tiles.map(key => [key, new Map(PLAN_DIRS.map(dir => [dir, rangeTiles(rec, ...parseKey(key), dir)]))]));
    return { uid: piece.uid, rec, cls, tiles, ranges, base: data.baseIdOf(piece.id), bonds: pieceBonds(data, piece, match.rules),
      scopes: (piece.items ?? []).filter(item => scopeIds.has(item.id)).length, ranged: basePositionClass(rec) === 'ranged',
      ground: basePositionClass(rec) === 'melee' };
  });
  const variants = [];
  const weight = id => player._regulationLayerBonds?.has(id) ? 1 : 0;
  for (const crowding of [false, true]) {
    const score = plan => placementScore(units, plan, paths, !match.wave, bonds, crowding) +
      regulationPositionValue(match, player, plan, active, weight) * (crowding ? 1 : 2);
    let current = baseline;
    let best = score(current);
    for (const unit of units) {
      const from = current.get(unit.uid);
      const occupied = new Set(current.values());
      let winner = current;
      for (const key of unit.tiles) {
        if (tileDistance(parseKey(from), parseKey(key)) > 2 && unit.base !== gravel) continue;
        const other = units.find(p => p.uid !== unit.uid && current.get(p.uid) === key);
        if (other && !canPlace(map, other.cls, ...parseKey(from))) continue;
        if (!other && key !== from && occupied.has(key)) continue;
        for (const dir of PLAN_DIRS) {
          const plan = clonePlan(current);
          plan.set(unit.uid, key);
          plan.dirs.set(unit.uid, dir);
          if (other) plan.set(other.uid, from);
          const value = score(plan);
          if (value > best + 0.1) {
            winner = plan;
            best = value;
          }
        }
      }
      current = winner;
      yield;
    }
    if (current !== baseline) variants.push(current);
  }
  return variants;
}
