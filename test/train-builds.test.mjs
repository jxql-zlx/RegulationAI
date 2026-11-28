import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLanes, buildRoutes, initialModel, validModel } from '../src/dachou-model.mjs';
import { buildTargets, indomRedeployChance, lineupBonus, mechCore, mechCoreLineupBonus, scopeDistance, skillfulCovers } from '../src/formation-rules.mjs';
import { supportPositionValue } from '../src/formation-support.mjs';
import { archetto, bridge, holdMechAtTwo, sandal, shapeshifterShopLevel, visionTraitLayers } from '../src/guide-training.mjs';
import { advanceLane } from '../src/train-builds.mjs';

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

test('a first clear resets the plateau and a level 20 clear finishes the lane', () => {
  const initial = { level: 12, best: 11, wins: 0, losses: 0, stale: 14, status: 'running' };
  assert.deepEqual(advanceLane(initial, { victory: true }, 15),
    { level: 12, best: 12, wins: 1, losses: 0, stale: 0, status: 'running' });
  assert.equal(advanceLane({ ...initial, level: 20 }, { victory: true }, 15).status, 'cleared');
});

test('all nine pace variants belong to one independently trainable lane', () => {
  const all = Object.values(buildLanes).flat();
  assert.deepEqual([...all].sort(), [...buildRoutes].sort());
  for (const profiles of Object.values(buildLanes)) assert.ok(validModel(initialModel(1, profiles.length), profiles.length));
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
  assert.equal(scopeDistance([0, 0], [0, 3]), false);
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
});

test('mech lineup values the three distinct core cards and only scores its two primary layer targets', () => {
  const { iron, greyy, cloud, gravel } = mechCore;
  const indom = { indomShip: { active: true } };
  assert.equal(mechCoreLineupBonus([greyy, cloud, gravel], indom), 0);
  assert.equal(mechCoreLineupBonus([iron, greyy, cloud, gravel, cloud], indom), mechCoreLineupBonus([iron, greyy, cloud, gravel], indom));
  assert.ok(mechCoreLineupBonus([iron, greyy, cloud, gravel], indom) > mechCoreLineupBonus([iron, greyy, gravel], indom));
  assert.deepEqual(Object.keys(buildTargets.mech).sort(), ['indomShip', 'skillfulShip']);
});
