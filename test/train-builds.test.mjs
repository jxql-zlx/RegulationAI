import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { buildLanes, buildRoutes, initialModel, normalLane, openingFeatures, stackLanes, validModel } from '../src/dachou-model.mjs';
import { buildTargets, chooseLayerFirst, duplicateMechBonus, indomRedeployChance, isStraightAhead, leaderAttackPlacement, lineupBonus, mechCore, mechCoreLineupBonus, scopeDistance, skillfulCovers } from '../src/formation-rules.mjs';
import { supportLineupBonus, supportPositionValue } from '../src/formation-support.mjs';
import { amiya, archetto, bridge, holdMechAtTwo, mon3tr, sandal, shapeshifterShopLevel, silverash, transitionWaveScore, visionTraitLayers } from '../src/guide-training.mjs';
import { layerMilestoneBonus, layerRewardFor, promotionTrainingReward, rateLayers, stackTrainingReward } from '../src/layer-reward.mjs';
import { advanceLane, nextMechOpening, trainBuilds } from '../src/train-builds.mjs';

test('the plateau counts every consecutive match without a new clear', () => {
  const initial = { level: 11, best: 11, wins: 0, losses: 0, stale: 13, status: 'running' };
  const won = advanceLane(initial, { victory: true, hidden: true }, 15);
  assert.equal(won.stale, 14);
  assert.equal(won.status, 'running');
  const lost = advanceLane(won, { victory: false }, 15);
  assert.equal(lost.stale, 15);
  assert.equal(lost.status, 'stalled');
  assert.equal(lost.best, 11);
});

test('the adjacent-level plateau stops on the twentieth match within the same two levels', () => {
  let state = { level: 12, best: 12, wins: 0, losses: 0, stale: 100, status: 'running' };
  const advance = won => { state = advanceLane(state, { victory: won }, 20, 1, 'adjacent-levels'); };
  for (let match = 0; match < 19; match++) advance(state.level === 11);
  assert.equal(state.status, 'running');
  assert.equal(state.plateauLevels.length, 19);
  advance(state.level === 11);
  assert.equal(state.status, 'stalled');
  assert.deepEqual([...new Set(state.plateauLevels)].sort((a, b) => a - b), [11, 12]);
});

test('entering a third level retains only the compatible suffix of played levels', () => {
  const state = { level: 13, wins: 0, losses: 0, best: 12, stale: 19, plateauLevels: [12, 11, 12, 12] };
  const next = advanceLane(state, { victory: true }, 20, 1, 'adjacent-levels');
  assert.deepEqual(next.plateauLevels, [12, 12, 13]);
  assert.equal(next.status, 'running');
  const pinned = advanceLane({ ...state, level: 5, losses: 1, plateauLevels: Array(19).fill(5) },
    { victory: false }, 20, 5, 'adjacent-levels');
  assert.equal(pinned.level, 5);
  assert.equal(pinned.status, 'stalled');
});

test('opening screening keeps rejected seeds out of the curriculum', () => {
  const checked = [];
  const pick = nextMechOpening((level, seed) => {
    checked.push([level, seed]);
    return { seed, eligible: seed === 226 };
  }, 5, 224);
  assert.deepEqual(checked, [[5, 224], [5, 225], [5, 226]]);
  assert.equal(pick.seed, 226);
  assert.equal(advanceLane({ level: 5, best: 5, stale: 4, wins: 0, losses: 1 }, { victory: false }, 15, 5).level, 5);
});

test('duplicate gravel and cloud contribute only with their respective bond active', () => {
  const { iron, gravel, cloud } = mechCore;
  const board = [iron, gravel, gravel, cloud, cloud];
  const active = { skillfulShip: { active: true }, indomShip: { active: true, tier: 2 } };
  assert.equal(duplicateMechBonus(board, {}), 0);
  assert.equal(duplicateMechBonus(board, { skillfulShip: active.skillfulShip }), 38);
  assert.equal(duplicateMechBonus(board, active), 84);
  assert.equal(duplicateMechBonus([iron, gravel, cloud], active), 0);
});

test('Gravel must be on the facing axis rather than next to the Iron', () => {
  assert.equal(isStraightAhead([12, 7], [11, 8], 'RIGHT'), false);
  assert.equal(isStraightAhead([10, 7], [11, 7], 'RIGHT'), false);
  assert.equal(isStraightAhead([12, 7], [12, 9], 'RIGHT'), true);
  assert.equal(isStraightAhead([12, 7], [12, 6], 'RIGHT'), false);
  assert.equal(isStraightAhead([10, 7], [11, 7], 'UP'), true);
  assert.equal(isStraightAhead([11, 7], [10, 7], 'DOWN'), true);
  assert.equal(isStraightAhead([12, 7], [12, 6], 'LEFT'), true);
});

test('leader formation favors safe effective fire from snipers and casters', () => {
  const safe = leaderAttackPlacement(true, true, false, undefined, false, true);
  const exposed = leaderAttackPlacement(true, true, true, true, true, true);
  const outOfReach = leaderAttackPlacement(false, true, false, false, false, true);
  assert.ok(safe > outOfReach && safe > exposed);
  assert.ok(leaderAttackPlacement(true, false, true, true, false, false) > outOfReach);
});

test('a first clear resets the plateau and a level 20 clear finishes the lane', () => {
  const initial = { level: 12, best: 11, wins: 0, losses: 0, stale: 14, status: 'running' };
  assert.deepEqual(advanceLane(initial, { victory: true }, 15),
    { level: 12, best: 12, wins: 1, losses: 0, stale: 0, status: 'running' });
  assert.equal(advanceLane({ ...initial, level: 20 }, { victory: true }, 15).status, 'cleared');
});

test('each pace variant belongs to one independently trainable build', () => {
  const all = Object.values(buildLanes).flat();
  assert.deepEqual([...all].sort(), [...buildRoutes].sort());
  for (const profiles of Object.values(buildLanes)) assert.ok(validModel(initialModel(1, profiles.length), profiles.length));
  assert.equal(Object.keys(stackLanes).length, Object.keys(buildLanes).length);
  for (const [profile, variants] of Object.entries(stackLanes)) assert.deepEqual(variants, buildLanes[normalLane(profile)]);
});

test('fixed-level training continues from a higher clear through losses and wins', () => {
  let state = { level: 15, best: 20, wins: 0, losses: 0, stale: 19, status: 'running' };
  for (const victory of [false, false, true, true, true]) {
    state = advanceLane(state, { victory }, 20, 1, 'adjacent-levels', 15);
    assert.equal(state.level, 15);
    assert.equal(state.status, 'running');
  }
  assert.equal(state.best, 20);
});

test('training waits for the current batch before starting the remaining lanes', async t => {
  const results = mkdtempSync(join(tmpdir(), 'regulation-lanes-'));
  t.after(() => rmSync(results, { recursive: true, force: true }));
  let active = 0;
  let peak = 0;
  const events = [];
  const stageId = 'act3autochess_m02';
  const bossId = 'boss_2';
  const run = async ({ seed, level, profile, openingDir, jobs }) => {
    assert.equal(jobs, 1);
    peak = Math.max(peak, ++active);
    events.push('started');
    await setTimeout(5);
    active--;
    events.push('finished');
    const opening = { seed, level, stageId, bossId, route: profile, banned: [], possible: [], input: openingFeatures(level, stageId, bossId) };
    writeFileSync(join(openingDir, `${seed}.json`), JSON.stringify(opening));
    return [{ victory: false, stageId, bossId, bossRound: 14, roundsPassed: 4, players: [] }];
  };
  const lanes = await trainBuilds({ level: 15, seed: 1, games: 1, limit: 20, results, run, includeStacks: true, excludeArchived: true, jobs: 4 });
  assert.equal(lanes.length, 10);
  assert.equal(lanes.some(lane => /^(dachou|shapeshifter)-/.test(lane.profile)), false);
  assert.equal(peak, 4);
  assert.equal(active, 0);
  assert.deepEqual(events, [...Array.from({ length: 16 }, (_, i) => i % 8 < 4 ? 'started' : 'finished'), 'started', 'started', 'finished', 'finished']);
});

test('a real merge, an encore pick and a core reward receive independent credit', () => {
  const promotions = [{ kind: 'merge', id: 'xingji', copies: 2 },
    { kind: 'reward', id: 'other' }, { kind: 'reward', id: 'diy', charId: 'core', encore: true }];
  const result = { players: [{ pid: 'ai_0' }], roundLayers: [{ players: { ai_0: { promotions } } }], victory: true };
  const scored = promotionTrainingReward(result, ['core']);
  assert.equal(scored.merges, 1);
  assert.equal(scored.encorePicks, 1);
  assert.equal(scored.corePicks, 1);
  assert.equal(scored.raw, 0.165);
  assert.ok(scored.reward > promotionTrainingReward({ ...result, victory: false }, ['core']).reward);
});

test('successive hundred-layer bonuses grow and the total gives an independent bonus', () => {
  let earlier = 0;
  for (let layers = 100; layers <= 700; layers += 100) {
    const bonus = layerMilestoneBonus(layers) - layerMilestoneBonus(layers - 1);
    assert.ok(bonus > earlier);
    earlier = bonus;
  }
  const split = rateLayers({ a: 60, b: 45 });
  assert.equal(split.total, 105);
  assert.equal(split.individualBonus, 0);
  assert.equal(split.totalBonus, 0.14);
  assert.ok(rateLayers({ a: 100, b: 5 }).raw > split.raw);
});

test('the stack model only credits core permanent layers recorded before the leader or elimination', () => {
  const players = [{ pid: 'ai_0' }];
  const frame = (round, bank) => ({ round, players: { ai_0: {
    prepTotals: { core: bank, other: 5000 }, totals: { core: bank + 900 }, temporary: { core: 2000 },
  } } });
  const result = { players, bossRound: 14, roundLayers: [frame(13, 110), frame(14, 201), frame(15, 800)], victory: true };
  const won = stackTrainingReward(result, ['core']);
  assert.equal(won.round, 14);
  assert.deepEqual(won.counts, { core: 201 });
  assert.ok(won.reward > 0.12 && won.reward < 1.10);
  const lost = stackTrainingReward({ ...result, roundLayers: [frame(13, 5000)], victory: false }, ['core']);
  assert.equal(lost.round, 13);
  assert.ok(lost.reward < 0.16);
  assert.equal(stackTrainingReward({ ...result, roundLayers: [] }, ['core']).reward, 0);
});

test('winning with more layers earns extra reward in both training objectives', () => {
  const high = rateLayers({ arcaneShip: 300, preciShip: 250, skillfulShip: 200 }).raw;
  const low = rateLayers({ arcaneShip: 100, preciShip: 100, skillfulShip: 100 }).raw;
  assert.ok(layerRewardFor(high, true, false) > layerRewardFor(low, true, false));
  assert.equal(layerRewardFor(high, true, true), 2 * layerRewardFor(high, true, false));
  assert.ok(layerRewardFor(low, true, true) > 1.10 * low / (3 + low));
  assert.ok(layerRewardFor(high, false, true) < layerRewardFor(low, true, false));
});

test('hybrid uses more aggressive formations early when health permits', () => {
  assert.equal(chooseLayerFirst('layers', true, 13, 14, 1), true);
  assert.equal(chooseLayerFirst('hybrid', true, 10, 14, 16), true);
  assert.equal(chooseLayerFirst('hybrid', true, 11, 14, 16), false);
  assert.equal(chooseLayerFirst('hybrid', true, 9, 14, 15), false);
  assert.equal(chooseLayerFirst('hybrid', false, 14, 14, 30), false);
  assert.equal(chooseLayerFirst('', true, 9, 14, 30), false);
});

test('formation scoring follows the distinct 精准 slots and applies 灵巧 and scope distance at their bounds', () => {
  const lesser = { preciShip: { count: 2, active: true, tier: 1 } };
  const full = { preciShip: { count: 3, active: true, tier: 2 } };
  assert.equal(lineupBonus('encore', lesser, 3, false), lineupBonus('encore', lesser, 0, false));
  assert.equal(lineupBonus('encore', full, 3, false) - lineupBonus('encore', full, 0, false), 18);
  assert.equal(skillfulCovers([0, 0], [0, 1], 0), true);
  assert.equal(skillfulCovers([0, 0], [1, 1], 39), false);
  assert.equal(skillfulCovers([0, 0], [1, 1], 40), true);
  assert.equal(skillfulCovers([0, 0], [0, 2], 40), false);
  assert.equal(scopeDistance([0, 0], [1, 2]), false);
  assert.equal(scopeDistance([0, 0], [0, 3]), true);
  assert.equal(scopeDistance([0, 0], [1, 3]), true);
  assert.ok(indomRedeployChance(204) < 1);
  assert.equal(indomRedeployChance(205), 1);
  assert.equal(indomRedeployChance(400), 1);
});

test('空弦 values a relevant ally in front and 佩佩 values a relevant ally behind near the route', () => {
  const options = { layerBonds: new Set(['skillfulShip']), bonds: ['skillfulShip'] };
  const target = { ...options, uid: 1, base: 'chess_char_2_11_a', tile: '10,5', at: [10, 5] };
  const archetto = { ...options, uid: 2, base: 'chess_char_3_16_a', tile: '10,4', at: [10, 4] };
  const pepe = { ...options, uid: 3, base: 'chess_char_5_06_a', tile: '10,6', at: [10, 6] };
  const bonds = { skillfulShip: { active: true } };
  const poses = [target, archetto, pepe];
  const near = ['10,7', '11,7'];
  const right = { dirOf: () => 'RIGHT' };
  const left = { dirOf: () => 'LEFT' };
  assert.ok(supportPositionValue(poses, near, bonds, right) > supportPositionValue(poses, near, bonds, left));
  assert.ok(supportPositionValue(poses, near, bonds, right) > supportPositionValue(poses, ['12,9'], bonds, right));
});

test('华法琳 favors a quick skill on a relevant ally in front that reaches the wave', () => {
  const info = { layerBonds: new Set(['arcaneShip']), bonds: ['arcaneShip'] };
  const warfarin = { ...info, uid: 1, base: 'chess_char_4_26_a', tile: '10,4', at: [10, 4], rec: {} };
  const recipient = { ...info, uid: 2, base: 'chess_char_4_18_a', tile: '10,5', at: [10, 5],
    cadence: 6, cover: new Set(['10,7']) };
  const bonds = { arcaneShip: { active: true } };
  const facing = { dirOf: () => 'RIGHT' };
  const backwards = { dirOf: () => 'LEFT' };
  const score = supportPositionValue([warfarin, recipient], ['10,7'], bonds, facing);
  assert.ok(score > supportPositionValue([warfarin, recipient], ['10,7'], bonds, backwards));
  assert.ok(score > supportPositionValue([warfarin, { ...recipient, cadence: 0 }], ['10,7'], bonds, facing));
  assert.ok(score > supportPositionValue([warfarin, recipient], ['11,9'], bonds, facing));
});

test('stacking support only scores for eligible recipients and uses equipment-granted bonds', () => {
  const producer = 'producer';
  const pieces = [silverash, amiya, mon3tr, producer].map(id => ({ id }));
  const data = {
    baseIdOf: id => id,
    chess: id => ({ chessId: id, bonds: id === producer ? ['kjeragShip'] : [],
      garrisonIds: id === producer ? ['layers'] : [] }),
    garrison: () => ({ effectType: 'ADD_BOND', bbStr: { garrison_type: 'garrison_add_bond' }, bb: { bond_add_count: 1 } }),
  };
  const info = { develop: true, remaining: 4 };
  const active = { skillfulShip: { active: true } };
  const memberships = ({ id }) => id === producer ? ['kjeragShip', 'skillfulShip'] : [];
  assert.equal(supportLineupBonus(info, active, pieces, data, 'encore'), 0);
  assert.equal(supportLineupBonus(info, {}, pieces, data, 'encore', memberships), 0);
  assert.ok(supportLineupBonus(info, active, pieces, data, 'encore', memberships) > 8);
});

test('transition units fill first anti-air coverage and favor area damage into a large wave', () => {
  const sniper = { air: true, crowd: true };
  const meleeControl = { control: true, crowd: true };
  const heavy = { air: 3, ground: 12 };
  assert.equal(transitionWaveScore(meleeControl, heavy, false), 0);
  assert.ok(transitionWaveScore(meleeControl, heavy, true) > 0);
  assert.ok(transitionWaveScore(sniper, heavy, false) > transitionWaveScore(sniper, heavy, true));
  assert.ok(transitionWaveScore(sniper, heavy, true) > transitionWaveScore(sniper, { air: 3, ground: 3 }, true));
});

test('寒檀 adds two prep gains without a target tile and the economy can favor an elite 渡桥', () => {
  assert.equal(visionTraitLayers(sandal, false, false), 6);
  assert.equal(visionTraitLayers(sandal, false, true), 6);
  assert.equal(visionTraitLayers(sandal, true, false), 12);
  assert.equal(visionTraitLayers(bridge, true, true), 8);
  assert.equal(visionTraitLayers(archetto, false, true), 6);
});

test('guide upgrades protect low LP and keep the tier-four shop until a core is ready', () => {
  const mech = { release: 14, round: 7, lp: 22, elite: true, gravelCopies: 1, indomDistinct: 2 };
  assert.equal(holdMechAtTwo(mech), true);
  assert.equal(holdMechAtTwo({ ...mech, lp: 10 }), false);
  assert.equal(holdMechAtTwo({ ...mech, round: 9 }), false);
  const shape = { route: 7, round: 9, lp: 20, shop: 4, findsTierFour: true, hasHeyak: false, hasFinisher: true };
  assert.equal(shapeshifterShopLevel(shape), 4);
  assert.equal(shapeshifterShopLevel({ ...shape, hasHeyak: true }), 5);
  assert.equal(shapeshifterShopLevel({ ...shape, round: 6, shop: 3, findsTierFour: false }), 4);
  assert.equal(shapeshifterShopLevel({ ...shape, round: 6, shop: 3, findsTierFour: false, lp: 21 }), 3);
});

test('mech lineup values the three distinct core cards and only scores its two primary layer targets', () => {
  const { iron, greyy, cloud, gravel } = mechCore;
  const indom = { indomShip: { active: true } };
  assert.equal(mechCoreLineupBonus([greyy, cloud, gravel], indom), 0);
  assert.equal(mechCoreLineupBonus([iron, greyy, cloud, gravel, cloud], indom), mechCoreLineupBonus([iron, greyy, cloud, gravel], indom));
  assert.ok(mechCoreLineupBonus([iron, greyy, cloud, gravel], indom) > mechCoreLineupBonus([iron, greyy, gravel], indom));
  assert.deepEqual(Object.keys(buildTargets.mech).sort(), ['indomShip', 'skillfulShip']);
});
