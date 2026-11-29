import { fieldModel, LayoutPlan, PLAN_DIRS, rangeRec, rangeTiles, regulationPositionValue } from './bot.js';
import { basePositionClass, canPlace, legalTiles, parseKey, placeClass, tileKey } from './board.js';
import { computeBonds, pieceBonds } from './bondsMeta.js';
import { checkLoadout } from '../../shared/protocol.js';
import { buildTargets, chooseLayerFirst, duplicateMechBonus, indomRedeployChance, isStraightAhead, isTrio, leaderAttackPlacement, lineupBonus, mechCore, mechCoreLineupBonus, scopeDistance, skillfulCovers } from './formation-rules.mjs';
import { economyBonds, positionSupport, shortSkill, supportGoals, supportLineupBonus, supportPositionValue } from './formation-support.mjs';
import { mechRangeRecord } from './gravel-formation.mjs';
import { amiya, blackKey, buildCoreCards, earlyLethania, guideEnabled, mon3tr, pepe, silverash, trioMorphTargets, wisadel } from './guide-training.mjs';

const { iron, cloud, gravel } = mechCore;
const scopeIds = new Set(['chess_item_3_02_e_a', 'chess_item_3_02_e_b']);
const tileDistance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const facingOffset = { UP: [1, 0], RIGHT: [0, 1], DOWN: [-1, 0], LEFT: [0, -1] };
const heyak = 'chess_char_4_18_a';
const summerEyja = 'chess_char_5_01_a';
const enemyDown = 'act1autochess_gar_event_enemykilled_inrange';
const skillStart = 'act1autochess_gar_event_useskill';
const supportEnabled = process.env.REGULATION_SUPPORT !== '0';

function layerTraits(data, unit, memberships) {
  return (unit.garrisonIds ?? []).map(id => data.garrison(id))
    .filter(trait => trait?.eventType === 'IN_BATTLE' && trait.bb?.max_add_count_per_battle > 0)
    .map(trait => ({
      key: trait.effectKey,
      bonds: trait.bbStr?.bond_type === 'bond_self' ? memberships : (trait.bbStr?.bond_id ?? '').split(','),
      limit: trait.bb.max_add_count_per_battle,
      amount: trait.bb.bond_add_count ?? 1,
    }));
}

export function chooseFormationSkills(match, player, build) {
  const data = player.gd || match.gd;
  const base = build === 'mech' ? gravel : heyak;
  const record = data.chess(base);
  const first = record?.skills?.find(skill => skill.index === 0);
  if (!player.isBot || !first) return;
  const setting = checkLoadout({ [base]: { skill: first.index, ...(build === 'mech' ? { module: 'none' } : {}) } }, id => data.chess(id));
  if (!setting?.ok) throw new Error(`${record.name}的一技能配置无法加载。`);
  const loadout = { ...player.loadout };
  delete loadout[base];
  player.loadout = Object.freeze({ ...loadout, ...setting.loadout });
}

export function applyFormationGoals(match, player, build) {
  const data = player.gd || match.gd;
  const plan = player._botSelf.plan;
  const trio = isTrio(build);
  const supportBuild = trio ? 'encore' : build;
  const available = Object.keys(buildTargets[build]).filter(id => match.bondPlayable(id));
  const developing = match.round < data.bossRound;
  const mechDeveloping = build === 'mech' && developing;
  function duplicateBonds(base) {
    const record = data.chess(base);
    if (!record || !buildCoreCards[build].includes(base)) return [];
    const bonds = layerTraits(data, record, record.bonds ?? []).flatMap(trait => trait.bonds);
    if (base === cloud || (trio && base === silverash)) bonds.push('skillfulShip');
    return [...new Set(bonds)].filter(id => available.includes(id));
  }
  player._regulationWantsCopy = id => {
    if (!developing) return false;
    const base = data.baseIdOf(id);
    const useful = build === 'mech' ? base === gravel || base === cloud : duplicateBonds(base).some(bond => player.bonds[bond]?.active);
    return useful && player.allChess().filter(piece => data.baseIdOf(piece.id) === base).length < 2;
  };
  player._regulationCorePriority = id => {
    const base = data.baseIdOf(id);
    if (player._regulationWantsCopy(id)) return mechDeveloping ? 5 : 3;
    if (trio && (base === pepe || base === silverash) && match.round < data.bossRound) {
      return available.includes('skillfulShip') ? 3 : 1;
    }
    const unit = data.chess(id);
    return buildCoreCards[build].includes(base) || buildCoreCards[build].includes(unit?.charId) ? 2 : 0;
  };
  const layerFirst = chooseLayerFirst(player._regulationStack, Boolean(match.wave), match.round, data.bossRound, player.lp);
  player._regulationPreviewLayerValue = layerFirst ?
    outcome => available.reduce((sum, id) => sum + (outcome.layerGains?.[id] ?? 0), 0) : null;
  player._regulationLayerBonds = new Set([...available,
    ...(!trio && supportEnabled && match.round + 3 < data.bossRound ? economyBonds.filter(id => match.bondPlayable(id)) : [])]);
  const support = supportEnabled ? supportGoals(match, player, data, plan, supportBuild) : null;
  player._regulationBuild = build;
  if (!player._regulationSkillsSet) {
    chooseFormationSkills(match, player, build);
    player._regulationSkillsSet = true;
  }
  if (trio) player._regulationFocus = available[0] ?? null;
  if (build === 'mech') player._regulationPreferFormation = (plans, pieces) =>
    layerFirst && match.wave ? plans : preferMechPosition(match, player, plans, pieces);
  if (build !== 'mech') player._regulationMorphAllowed = (piece, morph, other) => {
    const before = new Set(pieceBonds(data, piece, match.rules));
    const next = { ...piece, items: [...(piece.items ?? []), morph, ...(other ? [other] : [])] };
    const gain = pieceBonds(data, next, match.rules).filter(id => !before.has(id));
    if (trio) {
      const rec = data.chess(piece.id);
      const wanted = rec?.charId === wisadel ? 'arcaneShip' : build === 'morph-trio' ? trioMorphTargets[data.baseIdOf(piece.id)] : null;
      return available.includes(wanted) && gain.includes(wanted);
    }
    return build === 'shapeshifter' ? gain.includes('lethaniaShip') && available.includes('lethaniaShip') :
      gain.some(id => available.includes(id));
  };
  player._regulationLineupBonus = (bonds, units) => {
    const active = Object.fromEntries(available.map(id => [id, bonds[id]]));
    const ranged = units.filter(p => basePositionClass(data.chess(p.id)) === 'ranged').length;
    const developing = match.round < data.bossRound;
    const ids = units.map(piece => data.baseIdOf(piece.id));
    const producers = build === 'shapeshifter' && active.lethaniaShip?.active ?
      Number(ids.includes(blackKey)) * 19 + Number(ids.includes(summerEyja)) * 34 : 0;
    const earlyLethi = build === 'shapeshifter' && available.includes('lethaniaShip') && match.round <= 6 ?
      earlyLethania.filter(id => ids.includes(id)).length * 11 : 0;
    const repeaters = build !== 'mech' && developing ? [...new Set(ids)].filter(base =>
      ids.indexOf(base) !== ids.lastIndexOf(base) && duplicateBonds(base).some(id => active[id]?.active)).length : 0;
    const specialists = trio && developing && active.skillfulShip?.active ?
      Number(ids.includes(pepe)) * 30 + Number(ids.includes(amiya) && ids.includes(heyak)) * 20 +
      Number(ids.includes(mon3tr) && ids.some(id => id === heyak || id === pepe)) * 18 +
      Number(ids.includes(silverash) && units.some(piece =>
        data.baseIdOf(piece.id) !== silverash && pieceBonds(data, piece, match.rules).includes('kjeragShip') &&
        pieceBonds(data, piece, match.rules).includes('skillfulShip'))) * 24 : 0;
    const ewStrength = trio && active.arcaneShip?.active && units.some(piece =>
      data.chess(piece.id)?.charId === wisadel && pieceBonds(data, piece, match.rules).includes('arcaneShip')) ? 44 : 0;
    return lineupBonus(build, active, ranged, ids.includes(iron)) +
      producers + earlyLethi + repeaters * (layerFirst ? 25 : 13) + specialists + ewStrength +
      (build === 'mech' ? mechCoreLineupBonus(ids, active) : 0) +
      (mechDeveloping ? duplicateMechBonus(ids, active) : 0) +
      supportLineupBonus(support, bonds, units, data, supportBuild);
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
    const traits = layerTraits(data, unit, unit.bonds ?? []);
    const layers = traits.reduce((sum, trait) => sum +
      trait.bonds.filter(bond => available.includes(bond)).length * Math.min(3, trait.limit / 4), 0);
    return matches * 4 + layers;
  };
  const targets = candidates.filter(unit => weight(unit) > 0)
    .sort((a, b) => weight(b) - weight(a) || a.tier - b.tier).map(unit => unit.chessId);
  const gifts = build === 'mech' ? [] : Object.keys(data.raw.chess).filter(id => {
    const unit = data.chess(id);
    if (!unit || unit.isGolden || unit.isHidden || unit.tier > player.shop.level) return false;
    return (unit.garrisonIds ?? []).some(gid => {
      const trait = data.garrison(gid);
      if (trait?.effectKey !== 'SERVER_GAIN_EQUIP') return false;
      const item = data.item(trait.bbStr?.chess);
      return item?.giveBondId === 'preciShip' || (trio && (item?.canGiveBond || item?.giveBondId === 'arcaneShip' ||
        (build === 'morph-trio' && item?.giveBondId === 'skillfulShip'))) ||
        (build === 'shapeshifter' && (item?.giveBondId === 'lethaniaShip' || item?.canGiveBond));
    });
  });
  plan.buy = [...new Set([...plan.buy, ...gifts, ...(support?.extra ?? []), ...targets])].slice(0, 24);
  if (trio) {
    const covered = available.flatMap(id => player.allChess().filter(piece => (data.chess(piece.id)?.bonds ?? []).includes(id))
      .slice(0, buildTargets[build][id][0]).map(piece => piece.id));
    const engines = [pepe, silverash, heyak].flatMap(id => [id, data.chess(id)?.goldenId].filter(Boolean));
    plan.keep = [...new Set([...covered, ...engines])];
  }
  if (support?.keep.length) plan.keep = [...new Set([...(plan.keep ?? []), ...support.keep])];
}

function preferMechPosition(match, player, plans, pieces) {
  const data = player.gd || match.gd;
  const body = !match.wave ? fieldModel(match, player, true).lead : null;
  const scored = plans.map(plan => {
    const placed = pieces.filter(piece => plan.has(piece.uid));
    const mech = placed.find(piece => data.baseIdOf(piece.id) === iron);
    if (!mech) return { plan, aura: false, scope: false };
    const board = new Map(placed.map(piece => [plan.get(piece.uid), piece]));
    const hand = player.hand.filter(piece => piece && !plan.has(piece.uid));
    const skillful = computeBonds(data, { m: match, board, hand, layers: player.layers, bondCountBonus: player.bondCountBonus }).skillfulShip;
    const anchor = parseKey(plan.get(mech.uid));
    const aura = skillful?.active && placed.some(piece => pieceBonds(data, piece, match.rules).includes('skillfulShip') &&
      skillfulCovers(parseKey(plan.get(piece.uid)), anchor, skillful.layers));
    const scope = Boolean(body?.centers?.some(tile => scopeDistance(anchor, tile)) &&
      mech.items?.some(item => scopeIds.has(item.id)) &&
      rangeTiles(mechRangeRecord(player, data.chess(mech.id)), ...anchor, plan.dirOf(mech.uid)).some(tile => body.tiles.has(tile)));
    return { plan, aura, scope };
  });
  if (body) {
    const scoped = scored.filter(item => item.scope);
    const both = scoped.filter(item => item.aura);
    return (both.length ? both : scoped.length ? scoped : scored).map(item => item.plan);
  }
  const covered = scored.filter(item => item.aura);
  return covered.length ? covered.map(item => item.plan) : plans;
}

function clonePlan(base) {
  const plan = new LayoutPlan(base);
  plan.dirs = new Map(base.dirs);
  if (base.lineup) plan.lineup = base.lineup;
  if (base.swaps) plan.swaps = base.swaps;
  return plan;
}

function courtyardSeed(baseline, units, score) {
  const leader = units.find(unit => unit.base === pepe);
  const recipient = units.find(unit => unit.base === heyak);
  if (!leader || !recipient) return baseline;
  const movable = new Set(units.map(unit => unit.uid));
  const blocked = new Set([...baseline].filter(([id]) => !movable.has(id)).map(([, tile]) => tile));
  let winner = baseline;
  let best = score(winner);
  for (const tile of leader.tiles) {
    const [r, c] = parseKey(tile);
    for (const dir of PLAN_DIRS) {
      const [dr, dc] = facingOffset[dir];
      const behind = tileKey(r - dr, c - dc);
      if (!recipient.tiles.includes(behind) || blocked.has(tile) || blocked.has(behind)) continue;
      const plan = clonePlan(baseline);
      plan.set(leader.uid, tile);
      plan.set(recipient.uid, behind);
      plan.dirs.set(leader.uid, dir);
      const displaced = units.filter(unit => unit !== leader && unit !== recipient && [tile, behind].includes(plan.get(unit.uid)));
      for (const unit of displaced) plan.delete(unit.uid);
      const occupied = new Set(plan.values());
      for (const unit of displaced) {
        const open = unit.tiles.filter(key => !occupied.has(key))
          .sort((a, b) => tileDistance(parseKey(a), parseKey(tile)) - tileDistance(parseKey(b), parseKey(tile)))[0];
        if (!open) break;
        plan.set(unit.uid, open);
        occupied.add(open);
      }
      if (plan.size !== baseline.size) continue;
      const value = score(plan);
      if (value > best) {
        best = value;
        winner = plan;
      }
    }
  }
  return winner;
}

function placementScore(units, plan, paths, leader, body, mode, bonds, pressure, normal, build) {
  const poses = units.map(unit => {
    const tile = plan.get(unit.uid);
    return { ...unit, tile, at: parseKey(tile), cover: unit.ranges.get(tile)?.get(plan.dirOf(unit.uid)) };
  });
  const agile = poses.filter(unit => unit.bonds.includes('skillfulShip'));
  const doctors = bonds.docShip?.active ? poses.filter(unit => unit.bonds.includes('docShip')) : [];
  const mech = poses.find(unit => unit.base === iron);
  const skillful = bonds.skillfulShip;
  const indom = bonds.indomShip;
  let value = 0;
  for (const it of poses) {
    const covered = it.cover ?? new Set();
    const others = poses.filter(unit => unit.uid !== it.uid);
    const power = it === mech ? 2.4 : it.ranged ? 1.3 : 1;
    const touches = paths.reduce((n, tile) => n + (covered.has(tile) ? 1 : 0), 0);
    const medical = it.rec.profession === 'MEDIC';
    const healing = medical || (bonds.docShip?.active && it.bonds.includes('docShip'));
    if (healing) value += others.filter(unit => covered.has(unit.tile)).length * 5;
    if (!medical) {
      value += power * Math.min(8, touches) * 2;
      for (const tile of covered) value += (leader.get(tile) ?? 0) * power * (mode === 'leader' ? 2 : 1);
      if (!normal && it.rec.attackKind !== 'none') {
        const backline = it.rec.profession === 'SNIPER' || it.rec.profession === 'CASTER';
        const adjacentStrike = backline && others.some(other => body?.strike?.has(other.tile) && tileDistance(it.at, other.at) === 1);
        value += leaderAttackPlacement([...covered].some(tile => leader.has(tile)), backline,
          Boolean(pressure.get(it.tile)?.ground), body?.strike?.has(it.tile), adjacentStrike, mode === 'backline');
      }
      if (supportEnabled && normal) {
        value += power * Math.min(15, [...covered].reduce((sum, tile) => {
          const route = pressure.get(tile);
          return sum + (route ? route.ground + (it.air ? route.air : 0) : 0);
        }, 0)) * (mode === 'wave' ? 2.5 : 1.2);
        if (it.ground) {
          const lane = pressure.get(it.tile);
          const coverFromOthers = others.some(other => other.rec.profession !== 'MEDIC' && other.cover?.has(it.tile));
          if (lane?.ground && coverFromOthers) value += mode === 'wave' ? 8 : 3;
        }
      }
    }
    if (skillful?.active && agile.some(a => skillfulCovers(a.at, it.at, skillful.layers ?? 0))) value += it === mech ? 145 : power * (normal ? 9 : 15);
    if (doctors.some(unit => unit.cover?.has(it.tile))) value += normal ? 6 : 12;
    if (it.scopes) {
      const far = paths.filter(tile => covered.has(tile) && scopeDistance(it.at, parseKey(tile)));
      value += it.scopes * Math.min(5, far.length) * 5;
      if (body?.centers?.length) {
        const intersects = [...covered].some(tile => body.tiles.has(tile));
        const atDistance = body.centers.some(tile => scopeDistance(it.at, tile));
        if (intersects && atDistance) value += it.scopes * (mode === 'scope' ? 100 : 30);
      } else if (leader.size) {
        value += it.scopes * far.reduce((sum, tile) => sum + (leader.get(tile) ?? 0), 0) * (mode === 'scope' ? 3 : 1);
      }
    }
    if (bonds.arcaneShip?.tier >= 2 && it.bonds.includes('arcaneShip')) value += Math.min(6, touches) * 2;
    if (mode === 'spread') value -= others.filter(unit => unit.at[0] === it.at[0] || unit.at[1] === it.at[1]).length * 0.75;
    if (normal && (mode === 'traits' || mode === 'stack') && it.traits.length) {
      for (const trait of it.traits) {
        const active = trait.bonds.filter(id => bonds[id]?.active && it.layerBonds.has(id)).length;
        if (!active) continue;
        if (trait.key === enemyDown) {
          const kills = paths.reduce((n, tile) => {
            if (!covered.has(tile)) return n;
            const allies = others.filter(unit => unit.rec.profession !== 'MEDIC' && unit.cover?.has(tile));
            return n + (allies.length ? 1 + 0.5 * Math.min(2, allies.length) : 0.25);
          }, 0);
          const multiplier = build === 'shapeshifter' && trait.bonds.includes('lethaniaShip') ? 4 : 3;
          value += active * Math.min(trait.limit, kills * trait.amount) * multiplier * (mode === 'stack' ? 1.8 : 1);
        }
        if (trait.key === skillStart) value += active * Math.min(trait.limit, touches * 1.7) * 2.2;
      }
    }
    if (it === mech) {
      const inRange = others.filter(unit => covered.has(unit.tile));
      const chance = indomRedeployChance(indom?.layers ?? 0);
      const feed = inRange.filter(unit => unit.base === gravel ||
        (unit.ground && unit.bonds.includes('indomShip') && unit.rec.tier <= 2));
      if (indom?.active && normal) {
        value += Math.min(2, feed.length) * (12 + 22 * chance) + (feed.some(unit => unit.base === gravel) ? 12 : 0);
        const frontGravel = feed.filter(unit => unit.base === gravel && isStraightAhead(it.at, unit.at, plan.dirOf(it.uid)));
        if (paths.some(tile => covered.has(tile) && pressure.get(tile)?.ground)) value += frontGravel.length * 34;
        if (mode === 'feed' && frontGravel.length === 2) value += 85;
      }
      value -= inRange.filter(unit => !feed.includes(unit) || (indom?.tier ?? 0) < 2).length *
        (!normal && guideEnabled('mech') ? 13 : 8);
    }
  }
  if (supportEnabled && normal && (mode === 'traits' || mode === 'stack')) {
    value += supportPositionValue(poses, paths, bonds, plan, build) * (mode === 'stack' ? 1.5 : 1);
  }
  return value;
}

export function* formationCandidates(match, player, chosen, baseline) {
  const data = player.gd || match.gd;
  const map = player.deployMap();
  const model = fieldModel(match, player, !match.wave);
  const leader = new Map();
  if (!match.wave) {
    for (const route of model.routes.filter(route => route.lead)) for (const tile of route.tiles) leader.set(tile, 3);
    for (const tile of model.lead?.tiles ?? []) leader.set(tile, 8);
  }
  const paths = [...new Set([...leader.keys(), ...model.routes.flatMap(route => route.tiles)])];
  const pressure = new Map();
  for (const route of model.routes) {
    const channel = route.fly ? 'air' : 'ground';
    const intensity = Math.min(4, Math.sqrt(Math.max(1, route.n)) * Math.pow(Math.max(100, route.hp) / 2000, 0.22));
    for (const tile of new Set(route.tiles)) {
      if (!pressure.has(tile)) pressure.set(tile, { ground: 0, air: 0 });
      pressure.get(tile)[channel] += intensity;
    }
  }
  if (!paths.length) return [];
  const active = chosen.filter(p => p.kind === 'chess' && baseline.has(p.uid) && data.chess(p.id));
  const board = new Map(active.map(p => [baseline.get(p.uid), p]));
  const hand = player.hand.filter(p => p && !active.includes(p));
  const bonds = computeBonds(data, { m: match, board, hand, layers: player.layers, bondCountBonus: player.bondCountBonus });
  if (active.length < 2) return [];
  const units = active.map(piece => {
    const base = data.baseIdOf(piece.id);
    const record = data.chess(piece.id);
    const rec = base === iron ? mechRangeRecord(player, record) : rangeRec(player, record);
    const cls = placeClass(player, data.chess(piece.id));
    const tiles = legalTiles(map, cls).map(([r, c]) => tileKey(r, c));
    const ranges = new Map(tiles.map(key => [key, new Map(PLAN_DIRS.map(dir => [dir, new Set(rangeTiles(rec, ...parseKey(key), dir))]))]));
    const memberships = pieceBonds(data, piece, match.rules);
    const allTraits = layerTraits(data, rec, memberships);
    const traits = allTraits.filter(trait => [enemyDown, skillStart].includes(trait.key));
    return { uid: piece.uid, rec, cls, tiles, ranges, base, bonds: memberships,
      traits, layerBonds: player._regulationLayerBonds, air: !!rec.canHitFly,
      cadence: shortSkill(data, player, piece.id),
      capacity: Math.max(0, ...allTraits.filter(trait => trait.bonds.some(id => bonds[id]?.active)).map(trait => trait.limit)),
      scopes: (piece.items ?? []).filter(item => scopeIds.has(item.id)).length, ranged: basePositionClass(rec) === 'ranged',
      ground: basePositionClass(rec) === 'melee' };
  });
  const variants = [];
  const weight = id => player._regulationLayerBonds?.has(id) ? 1 : 0;
  const normal = !!match.wave;
  const modes = normal ? (supportEnabled ? ['traits', 'wave', 'spread'] : ['traits', 'spread']) : ['leader', 'backline', 'spread'];
  if (normal && player._regulationPreviewLayerValue) modes.unshift('stack');
  if (normal && player._regulationBuild === 'mech' && bonds.indomShip?.active &&
      units.filter(unit => unit.base === gravel).length >= 2) modes.unshift('feed');
  if (!normal && units.some(unit => unit.base === iron && unit.scopes)) modes.unshift('scope');
  for (const mode of modes) {
    const traitsMode = mode === 'traits' || mode === 'stack';
    const score = plan => placementScore(units, plan, paths, leader, model.lead, mode, bonds, pressure, normal, player._regulationBuild) +
      regulationPositionValue(match, player, plan, active, weight) * (mode === 'stack' ? 4 : traitsMode ? 2 : 1);
    let current = traitsMode && player._regulationBuild === 'morph-trio' ? courtyardSeed(baseline, units, score) : baseline;
    let best = score(current);
    const supporters = units.filter(unit => supportEnabled && traitsMode && positionSupport.has(unit.base));
    const order = supporters.length ?
      [...units.filter(unit => !supporters.includes(unit)).sort((a, b) => b.capacity - a.capacity), ...supporters, ...supporters] : units;
    for (const unit of order) {
      const from = current.get(unit.uid);
      const occupied = new Set(current.values());
      let winner = current;
      const moveToAura = player._regulationBuild === 'mech' && bonds.skillfulShip?.active &&
        (unit.base === iron || unit.bonds.includes('skillfulShip'));
      const moveFar = moveToAura || unit.base === gravel || supporters.includes(unit) || (traitsMode && unit.traits.some(t => t.key === enemyDown)) ||
        (!normal && (unit.scopes || unit.ranged));
      for (const key of unit.tiles) {
        if (!moveFar && tileDistance(parseKey(from), parseKey(key)) > 2) continue;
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
