import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLanes, buildRoutes, initialModel, validModel } from '../src/dachou-model.mjs';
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
