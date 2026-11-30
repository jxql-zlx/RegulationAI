import { amiya, archetto, bridge, guideEnabled, heyak, mon3tr, pepe, sandal, silverash, visionTraitLayers } from './guide-training.mjs';

export const economyBonds = ['visiShip', 'miraShip'];
const economyCards = ['chess_char_3_16_a', 'chess_char_2_17_a', 'chess_char_2_07_a', 'chess_char_2_11_a',
  'chess_char_2_19_a', 'chess_char_3_08_a', 'chess_char_3_17_a'];
const benchTraits = ['chess_char_2_07_a', 'chess_char_1_11_a', 'chess_char_2_23_a'];
const closeSupport = [pepe, silverash, amiya, mon3tr];
const deputCards = ['chess_char_1_11_a', 'chess_char_2_23_a', 'chess_char_2_24_a', 'chess_char_3_19_a'];
const warfarin = 'chess_char_4_26_a';
const offsets = { UP: [1, 0], RIGHT: [0, 1], DOWN: [-1, 0], LEFT: [0, -1] };
export const positionSupport = new Set([...closeSupport, warfarin, 'chess_char_3_16_a', 'chess_char_2_17_a']);

export function shortSkill(data, player, id) {
  const record = data.chess(id);
  const index = record ? player.loadoutFor(record)?.skillIndex : null;
  const skill = record?.skills?.find(item => item.index === index) ?? record?.skill;
  if (!skill || skill.skillType === 'PASSIVE' || !(skill.spCost > 0)) return 0;
  return Math.max(0, 14 - skill.spCost - Math.max(0, skill.duration ?? 0) / 2);
}

function bondStackSource(piece, data) {
  const record = data.chess(piece.id);
  return (record?.garrisonIds ?? []).some(id => {
    const trait = data.garrison(id);
    return trait?.effectType === 'ADD_BOND' && trait.bbStr?.garrison_type === 'garrison_add_bond' &&
      (trait.bb?.bond_add_count ?? 0) > 0;
  });
}

function nativeBonds(data) {
  return piece => data.chess(piece.id)?.bonds ?? [];
}

function hasSilverashTarget(pieces, data, bonds, memberships) {
  return pieces.some(piece => {
    const ids = memberships(piece);
    return data.baseIdOf(piece.id) !== silverash &&
      ids.includes('kjeragShip') && ids.includes('skillfulShip') &&
      (bonds.kjeragShip?.active || bonds.skillfulShip?.active);
  });
}

function stackingTargets(pieces, data, bonds, memberships, excludeBase) {
  return pieces.some(piece => data.baseIdOf(piece.id) !== excludeBase &&
    bondStackSource(piece, data) && memberships(piece).some(id => bonds[id]?.active));
}

export function supportGoals(match, player, data, plan, build, memberships = nativeBonds(data)) {
  const remaining = Math.max(0, data.bossRound - match.round);
  if (remaining === 0) return null;
  const held = new Map(player.allChess().map(piece => [data.baseIdOf(piece.id), piece]));
  const live = id => match.bondPlayable(id);
  const eco = economyBonds.filter(live);
  const develop = remaining >= 3 && player.lp >= 5;
  const extra = [];
  const keep = [];
  if (develop) {
    for (const id of build === 'encore' ? [] : eco) {
      const cards = match.round <= 10 && guideEnabled(build) ? [...economyCards, sandal] : economyCards;
      const owned = cards.filter(base => data.chess(base)?.bonds?.includes(id));
      const current = new Set(owned.filter(base => held.has(base)));
      if (!player.bonds[id]?.active && current.size < 2) {
        extra.push(...owned.filter(base => !current.has(base) && data.chess(base).tier <= player.shop.level));
      }
    }
    if (build !== 'encore' && live('deputShip') && (build !== 'shapeshifter' || player.shop.level >= 3)) {
      const own = player.bonds.deputShip;
      if (!own?.active || (own.count === 2 && remaining >= 5)) extra.push(...deputCards);
    }
    if (remaining >= 3 && player.shop.level >= 4) {
      const pieces = player.allChess();
      extra.push(...closeSupport.filter(base => {
        if (base === silverash) return hasSilverashTarget(pieces, data, player.bonds, memberships);
        if (base === amiya || base === mon3tr) return stackingTargets(pieces, data, player.bonds, memberships, base);
        return build !== 'mech' || player.bonds.indomShip?.tier >= 2;
      }));
    }
    if (player.shop.level >= 4 && [...held.values()].some(piece =>
      shortSkill(data, player, piece.id) >= 4 && data.chess(piece.id)?.bonds.some(id => player.bonds[id]?.active))) {
      extra.push(warfarin);
    }
    for (const base of build === 'encore' ? [] : benchTraits) {
      if (held.has(base)) keep.push(held.get(base).id);
    }
    const priority = build === 'encore' ? [] : [...eco, ...(live('deputShip') ? ['deputShip'] : [])];
    for (const id of priority) if (!plan.bonds.some(bond => bond.id === id)) plan.bonds.push({ id, priority: 1 });
  }
  return { remaining, extra, keep, develop };
}

export function supportLineupBonus(info, bonds, pieces, data, build, memberships = nativeBonds(data)) {
  if (!info?.develop) return 0;
  const { remaining } = info;
  let value = 0;
  const active = Object.values(bonds).filter(bond => bond.active).length;
  const assist = bonds.deputShip;
  if (build !== 'encore' && assist?.active) value += Math.min(35, remaining * active * (assist.tier >= 2 ? 1.2 : 0.7));
  for (const id of build === 'encore' ? [] : economyBonds) {
    const bond = bonds[id];
    if (bond?.active) value += Math.min(11, remaining * (id === 'visiShip' ? 1.1 : 1.3));
  }
  const units = pieces.map(piece => data.chess(piece.id)).filter(Boolean);
  if (guideEnabled(build) && bonds.visiShip?.active) {
    const projected = units.reduce((sum, unit) =>
      sum + visionTraitLayers(data.baseIdOf(unit.chessId), unit.isGolden, false), 0);
    const weight = Math.max(0.4, 1 - (bonds.visiShip.layers ?? 0) / 160);
    value += Math.min(22, projected * Math.min(8, remaining) * weight * 0.45);
  }
  const bases = units.map(unit => data.baseIdOf(unit.chessId));
  if (bases.some(base => base === amiya || base === mon3tr)) {
    const sources = pieces.filter(piece => bondStackSource(piece, data));
    const targets = sources.filter(piece => memberships(piece).some(id => bonds[id]?.active));
    for (const base of bases.filter(id => id === amiya || id === mon3tr)) {
      const count = targets.filter(piece => data.baseIdOf(piece.id) !== base).length;
      value += Math.min(base === amiya ? 22 : 18, sources.length * Math.min(count, 2) * remaining * 0.7);
    }
  }
  if (bases.includes(silverash) && hasSilverashTarget(pieces, data, bonds, memberships)) {
    value += Math.min(12, remaining * 2) * bases.filter(base => base === silverash).length;
  }
  return value;
}

function neighbor(unit, direction, step) {
  const [dr, dc] = offsets[direction] ?? offsets.RIGHT;
  return [unit.at[0] + dr * step, unit.at[1] + dc * step].join(',');
}

function layersOn(unit, wanted, bonds) {
  return unit ? unit.bonds.filter(id => wanted.has(id) && bonds[id]?.active).length : 0;
}

export function supportPositionValue(poses, paths, bonds, plan, build = null) {
  const byTile = new Map(poses.map(unit => [unit.tile, unit]));
  let value = 0;
  for (const unit of poses) {
    const dir = plan.dirOf(unit.uid);
    const front = byTile.get(neighbor(unit, dir, 1));
    const behind = byTile.get(neighbor(unit, dir, -1));
    const cap = target => target?.capacity ?? 0;
    const relevant = target => layersOn(target, unit.layerBonds, bonds);
    const nearby = tile => {
      const [r, c] = tile.split(',').map(Number);
      return Math.max(Math.abs(r - unit.at[0]), Math.abs(c - unit.at[1])) <= 1;
    };
    if (unit.base === archetto || unit.base === bridge) {
      value += relevant(front) * (unit.base === archetto ? 7 : 4);
    }
    if (build && guideEnabled(build) && unit.base === archetto && front?.base === bridge &&
        bonds.visiShip?.active && unit.layerBonds.has('visiShip') &&
        neighbor(front, plan.dirOf(front.uid), 1) === unit.tile) {
      const counts = visionTraitLayers(archetto, unit.rec.isGolden, false) + visionTraitLayers(bridge, front.rec.isGolden, false);
      value += counts * Math.max(1.1, 2.6 - (bonds.visiShip.layers ?? 0) / 100);
    }
    if (build && guideEnabled(build) && unit.base === archetto && front?.base === sandal &&
        bonds.visiShip?.active && unit.layerBonds.has('visiShip')) {
      const extraVision = visionTraitLayers(archetto, unit.rec.isGolden, false);
      value += extraVision * Math.max(0, 2 - (bonds.visiShip.layers ?? 0) / 45);
    }
    if (unit.base === pepe) {
      const contact = Math.min(5, paths.filter(nearby).length);
      value += contact * (relevant(unit) + relevant(behind)) * 2;
      if (relevant(behind) && behind.base === heyak && build === 'morph-trio') {
        value += contact * 5 + relevant(behind) * 11;
      }
    }
    if (unit.base === amiya && front?.capacity > 0 && relevant(front)) {
      value += Math.min(24, (cap(front) + front.cadence) * 1.5);
    }
    if (unit.base === warfarin && relevant(front) && front.cadence > 0) {
      const contact = paths.some(tile => front.cover?.has(tile)) ? 1 : 0.3;
      value += contact * relevant(front) * front.cadence * (unit.rec.isGolden ? 3.2 : 2);
    }
    if (unit.base === silverash && ['skillfulShip', 'kjeragShip'].every(id => front?.bonds.includes(id))) {
      const eligibleLayers = ['skillfulShip', 'kjeragShip'].filter(id => unit.layerBonds.has(id) &&
        bonds[id]?.active && front.bonds.includes(id)).length;
      value += Math.min(19, cap(front)) * eligibleLayers;
    }
    if (unit.base === mon3tr) {
      value += Math.min(45, poses.filter(target => target !== unit && nearby(target.tile))
        .reduce((sum, target) => sum + (cap(target) > 0 ? Math.min(12, cap(target)) * relevant(target) : 0), 0) * 0.9);
    }
  }
  return value;
}
