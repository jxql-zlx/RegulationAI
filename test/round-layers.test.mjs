import assert from 'node:assert/strict';
import test from 'node:test';
import { registerLayerTrace } from '../src/install.mjs';
import { summarizeRoundLayers } from '../src/round-layers.mjs';

test('per-round layers preserve permanent gains, temporary gains, and bank totals independently', () => {
  const pid = 'ai_0';
  const record = { seed: 45, layerTrace: {
    snapshots: [
      { round: 2, pid, phase: 'SETTLE', layers: { ursusShip: 7, indomShip: 3 } },
      { round: 1, pid, phase: 'SETTLE', layers: { ursusShip: 3 } },
      { round: 2, pid, phase: 'afterEndPrep', layers: { ursusShip: 4 } },
      { round: 3, pid, phase: 'RESULT', layers: { ursusShip: 7, indomShip: 3 } },
    ],
    gains: [
      { round: 1, pid, bond: 'ursusShip', add: 3 },
      { round: 2, pid, bond: 'ursusShip', add: 1 },
      { round: 2, pid, bond: 'ursusShip', add: 3 },
      { round: 2, pid, bond: 'indomShip', add: 3 },
    ],
    temporary: [{ round: 2, pid, layers: { ursusShip: 22 } }],
  } };
  const layers = summarizeRoundLayers(record);
  assert.deepEqual(layers.map(x => x.round), [1, 2, 3]);
  assert.deepEqual(layers[1].players[pid], { phase: 'SETTLE', totals: { ursusShip: 7, indomShip: 3 },
    permanent: { ursusShip: 4, indomShip: 3 }, temporary: { ursusShip: 22 } });
  assert.deepEqual(layers[2].players[pid].permanent, {});
  assert.deepEqual(layers[2].players[pid].temporary, {});
});

test('the benchmark tracing import is installed once on the supported entry point', () => {
  const original = "import { traceLayers } from './ai/layer-trace.mjs';";
  const patched = registerLayerTrace(original);
  assert.match(patched, /regulation-layer-trace\.mjs/);
  assert.equal(registerLayerTrace(patched), patched);
  assert.throws(() => registerLayerTrace('unrecognized'), /叠层接口/);
});
