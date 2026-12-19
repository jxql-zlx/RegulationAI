// Score legal placements only. The host's deploy map already applies crates,
// platforms, placement overrides and board bounds. Terrain comes from the
// matching stage coordinates, including the mirrored half of a boss field.
const opposite = { LEFT: 'RIGHT', RIGHT: 'LEFT', UP: 'DOWN', DOWN: 'UP' };
const horizontal = dir => dir === 'LEFT' || dir === 'RIGHT';
const key = (r, c) => r + ',' + c;

export function terrainCells(stage, map, field, fieldTile, overrides, routes) {
  const wind = new Map();
  for (const device of stage?.devices ?? []) {
    if (device.role !== 'blower') continue;
    const active = device.alias != null && Object.hasOwn(overrides ?? {}, device.alias)
      ? overrides[device.alias] : device.active ?? !device.hidden;
    if (!active) continue;
    const bb = device.skill?.bb ?? stage.special?.blower?.bb;
    const dir = field === 'bossR' && horizontal(device.dir) ? opposite[device.dir] : device.dir;
    for (const [r, c] of device.rangeTiles ?? []) wind.set(key(r, c), { dir, bb });
  }
  // Count distinct approaches at each ground tile, ignoring repeated spawns
  // on an identical path and all airborne paths.
  const approaches = new Map();
  for (const route of routes) {
    if (route.fly) continue;
    let previous;
    for (const tile of route.tiles) {
      if (previous && previous !== tile) {
        if (!approaches.has(tile)) approaches.set(tile, new Set());
        approaches.get(tile).add(previous);
      }
      previous = tile;
    }
  }
  const cells = new Map();
  for (const [tile, cls] of map) {
    const [r, c] = fieldTile(field, ...tile.split(',').map(Number));
    const info = stage?.tiles?.[stage.rows?.[r]?.[c]];
    const special = info?.special ?? null;
    cells.set(tile, { high: cls === 'ranged', approaches: approaches.get(tile)?.size ?? 0,
      special, bb: info?.bb, wind: wind.get(key(r, c)) });
  }
  return cells;
}

export function windAttack(cell, dir) {
  if (!cell?.wind || !dir) return 0;
  const wind = cell.wind;
  const relation = dir === wind.dir ? 'equal' : dir === opposite[wind.dir] ? 'opposite' : 'vertical';
  return wind.bb?.['blower_s_character[' + relation + '].atk'] ?? 0;
}

// These are small ranking preferences, not predicted damage or new game rules.
export function terrainValue(cell, unit, dir, early, coveredByMedic) {
  if (!cell) return 0;
  const tank = unit.rec.profession === 'TANK';
  let value = windAttack(cell, dir) * 20;
  if (early && unit.ranged) value += cell.high ? 6 : cell.approaches ? -4 : 0;
  if (tank && !cell.high && cell.approaches > 1) value += early ? 10 : 5;
  switch (cell.special) {
    case 'mire': value -= 3; break;
    case 'duelGrass': if (unit.ranged) value += 3; break;
    case 'speedup': value += (cell.bb?.attack_speed ?? 0) / 5; break;
    case 'infection': value += coveredByMedic ? 4 : -6; break;
  }
  return value;
}
