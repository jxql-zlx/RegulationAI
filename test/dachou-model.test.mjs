import assert from 'node:assert/strict';
import test from 'node:test';
import { advantage, chooseRoute, curriculum, fit, hiddenBonus, initialModel, inputCount, matchReward, openingFeatures, parameterCount, routeMask, scores, validModel } from '../src/dachou-model.mjs';

test('three wins lift the difficulty and two losses lower it', () => {
  const initial = { level: 1, wins: 0, losses: 0 };
  const first = curriculum(initial, true);
  const second = curriculum(first, true);
  assert.deepEqual(curriculum(second, true), { level: 2, wins: 0, losses: 0 });
  assert.deepEqual(curriculum(curriculum(second, false), false), initial);
  assert.deepEqual(curriculum({ level: 20, wins: 2, losses: 0 }, true), { level: 20, wins: 0, losses: 0 });
  assert.deepEqual(curriculum({ level: 8, wins: 0, losses: 1 }, false), { level: 7, wins: 0, losses: 0 });
  assert.deepEqual(curriculum(curriculum(first, false), true), first);
});

test('reaching the hidden round adds a bonus without changing the underlying reward otherwise', () => {
  const result = { bossRound: 14, roundsPassed: 14, victory: true, lpLeft: 15 };
  assert.equal(hiddenBonus(result), 0);
  assert.equal(matchReward({ ...result, hidden: false }), matchReward(result));
  assert.equal(matchReward({ ...result, hidden: true }), matchReward(result) + 0.35);
  const win = lpLeft => matchReward({ ...result, victory: true, lpLeft });
  assert.ok(Math.abs(win(25) - win(10) - 0.05) < 1e-9);
});

test('the network updates its real weights and can learn to choose a route from local features', () => {
  const input = openingFeatures(1, 'act3autochess_m06', 'boss_7', ['skillfulShip']);
  assert.equal(input.length, inputCount);
  assert.notDeepEqual(input, openingFeatures(1, 'act3autochess_m06', 'boss_7'));
  const model = initialModel(54000);
  assert.ok(validModel(model));
  assert.equal([...model.hidden, ...model.output].flat().length, parameterCount);
  const target = [0.22, 1.5, 0.36, 0.44, 0.62];
  const loss = values => values.reduce((sum, value, i) => sum + (value - target[i]) ** 2, 0);
  const before = loss(scores(model, input));
  for (let i = 0; i < 100; i++) fit(model, input, target);
  assert.ok(loss(scores(model, input)) < before / 20);
  assert.equal(chooseRoute(model, input), 1);
});

test('known blocked builds cannot be selected even when the network rates them first', () => {
  const disabled = ['skillfulShip', 'lethaniaShip'];
  const allowed = routeMask(disabled);
  assert.deepEqual(allowed, [true, true, true, false, false]);
  const model = initialModel();
  model.output[4][16] = 100;
  assert.ok(chooseRoute(model, openingFeatures(1, '', '', disabled), allowed) < 3);
  assert.deepEqual(advantage([1, 2, 3]), [-1, 0, 1]);
});
