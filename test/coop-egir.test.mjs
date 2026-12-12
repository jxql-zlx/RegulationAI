import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRoutes, strategyRoutes, dachouProfiles } from '../src/dachou-model.mjs';
import { egirMaps, egirLayout, egirSubstitutes } from '../src/egir-formation.mjs';
import { blockedRequirements, coopStrategies, specialistBuilds } from '../src/specialist-builds.mjs';
import { amiya, archetto } from '../src/guide-training.mjs';

test('the fourth co-op seat leaves the three existing seats and solo checkpoints unchanged', () => {
  assert.deepEqual(coopStrategies, ['regulation-vision', 'regulation-victoria', 'regulation-raid', 'regulation-egir']);
  assert.deepEqual(strategyRoutes, [...buildRoutes, 'quintus-egir']);
  assert.equal(dachouProfiles.some(profile => profile.startsWith('quintus-egir')), false);
  assert.deepEqual(specialistBuilds['quintus-egir'].bands, ['band_mess']);
});

test('draft bans and missing carries block a build, but missing Amiya alone does not', () => {
  const warfarin = 'chess_char_4_26_a';
  const entries = new Set([warfarin, archetto, 'chess_char_4_14_a', 'chess_char_6_05_a']);
  const match = { pool: { entries }, disabledBonds: [], bondPlayable: () => true };
  const vision = () => blockedRequirements(match, 'dur-nar-courtyard', 'archetto');
  assert.equal(entries.has(amiya), false);
  assert.deepEqual(vision(), []);
  for (const id of [archetto, warfarin]) {
    entries.delete(id);
    assert.deepEqual(vision(), [id]);
    entries.add(id);
  }
  for (const [build, bonds] of [
    ['dur-nar-courtyard', ['preciShip', 'visiShip', 'skillfulShip']],
    ['stalwart-victoria', ['victoriaShip', 'steadShip']],
    ['raid-kazimierz', ['kazimierzShip', 'raidShip']],
    ['quintus-egir', ['egirShip']],
  ]) {
    for (const id of bonds) {
      match.disabledBonds = [id];
      assert.deepEqual(blockedRequirements(match, build, 'archetto'), [id]);
    }
  }
  match.disabledBonds = ['skillfulShip'];
  assert.deepEqual(blockedRequirements(match, 'quintus-egir'), []);
  match.bondPlayable = id => id !== 'egirShip';
  assert.deepEqual(blockedRequirements(match, 'quintus-egir'), ['egirShip']);
});

test('each of the 39 guide layouts has distinct operators and local tiles', () => {
  assert.equal(Object.keys(egirMaps).length, 9);
  const layouts = Object.values(egirMaps).flatMap(Object.values);
  assert.equal(layouts.length, 39);
  for (const slots of layouts) {
    assert.ok([7, 8].includes(slots.length));
    assert.equal(new Set(slots.map(s => s.id)).size, slots.length);
    assert.equal(new Set(slots.map(s => s.tile)).size, slots.length);
    for (const { id, tile, dir } of slots) {
      assert.match(id, /^chess_char_\d_\d\d_a$/);
      assert.match(tile, /^(9|10|11|12),([2-9]|10)$/);
      assert.ok(['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(dir));
    }
  }
  assert.equal(egirSubstitutes.get('chess_char_4_26_a'), 'chess_char_6_20_a');
});

const battle = (stage, boss, round = 14) => ({
  stageId: 'act3autochess_' + stage, gd: { bossRound: 14 }, wave: round < 14, round,
  bossId: round === 15 ? 'boss_1' : boss, hiddenBossId: round === 15 ? boss : undefined,
});

test('guide follows the wave, boss size and gunner variants, with no preset on unknown maps', () => {
  const wave = battle('m12', 'boss_2', 8);
  assert.equal(egirLayout(wave, false), egirMaps.m12.early);
  assert.equal(egirLayout(wave, true), egirMaps.m12.late);
  assert.equal(egirLayout(battle('m12', 'boss_17')), egirMaps.m12.small);
  assert.deepEqual(egirMaps.m12.small[0], { id: 'chess_char_3_11_a', tile: '11,3', dir: 'DOWN' });
  assert.equal(egirLayout(battle('m12', 'boss_2')), egirMaps.m12.small);
  assert.equal(egirLayout(battle('m09', 'boss_2')), egirMaps.m09.gun);
  assert.equal(egirLayout(battle('m11', 'boss_9', 15)), egirMaps.m11.gun);
  assert.equal(egirLayout(battle('m02', 'boss_7'), true, true), egirMaps.m02.greed);
  assert.equal(egirLayout(battle('m02', 'boss_7')), egirMaps.m02.large);
  assert.deepEqual(egirLayout(battle('m01', 'boss_1')), []);
});

test('round 15 moves the substitute into Gladiia’s slot without mutating regular boss maps', () => {
  for (const [stage, boss, id] of [
    ['m06', 'boss_16', 'chess_char_4_10_a'],
    ['m10', 'boss_14', 'chess_char_5_10_a'],
    ['m11', 'boss_15', 'chess_char_5_10_a'],
  ]) {
    const regular = egirLayout(battle(stage, boss));
    const slot = regular.find(s => s.id === 'chess_char_5_09_a');
    const hidden = egirLayout(battle(stage, boss, 15));
    assert.deepEqual(hidden.find(s => s.id === id), { ...slot, id });
    assert.equal(new Set(hidden.map(s => s.id)).size, hidden.length);
    assert.equal(slot.id, 'chess_char_5_09_a');
  }
});
