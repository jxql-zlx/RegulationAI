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

test('a round keeps the bench, terrain, actual combat field and the source of garrison layers', () => {
  const pid = 'ai_0';
  const unit = 'chess_char_4_18_a';
  const battle = { round: 9, kind: 'normal', waveId: 'wave', players: [pid], enemies: { slug: 5 } };
  const record = { seed: 123, layerTrace: {
    snapshots: [
      { pid, round: 9, phase: 'SETTLE', layers: { arcaneShip: 12 } },
      { pid, round: 9, phase: 'afterEndPrep', layers: {}, terrain: { '10,5': 'ranged' },
        board: [{ tile: '10,5', id: unit, items: [], direction: 'RIGHT', skill: 'skchr_heyak_1' }],
        hand: [{ id: 'chess_char_2_07_a', kind: 'chess' }] },
    ],
    gains: [{ pid, round: 9, bond: 'visiShip', add: 3, sources: [
      { kind: 'garrison', id: 'chess_char_4_27_a', event: 'SERVER_PREP_FIN' },
    ] }], temporary: [], fields: [battle, { ...battle, kind: 'unite' }],
    traits: [{ pid, round: 9, unit, bond: 'arcaneShip', added: 4 },
      { pid, round: 9, unit, skill: 'skchr_heyak_1' }],
    ironAura: [{ pid, round: 9, attacks: 18, boosted: 15 }, { pid, round: 9, attacks: 8, boosted: 3 }],
    bossHits: [{ pid, round: 9, id: unit, damage: 128.8 }],
    equipmentGains: [{ pid, round: 9, item: 'chess_item_3_02_e_a', source: 'garrison' }],
  } };
  const round = summarizeRoundLayers(record)[0].players[pid];
  assert.equal(round.field.kind, 'normal');
  assert.equal(round.board[0].skill, 'skchr_heyak_1');
  assert.deepEqual(round.bench, ['chess_char_2_07_a']);
  assert.deepEqual(round.traits[unit], { layers: { arcaneShip: 4 }, casts: { skchr_heyak_1: 1 } });
  assert.deepEqual(round.prepTraits, { chess_char_4_27_a: { SERVER_PREP_FIN: { visiShip: 3 } } });
  assert.deepEqual(round.ironAura, { attacks: 26, boosted: 18 });
  assert.deepEqual(round.bossHits, [{ id: unit, damage: 129 }]);
  assert.deepEqual(round.equipmentGains, [{ item: 'chess_item_3_02_e_a', source: 'garrison' }]);
  assert.deepEqual(round.totals, { arcaneShip: 12 });
});
