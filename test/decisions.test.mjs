import assert from 'node:assert/strict';
import test from 'node:test';
import { decisionEncoder, layerCounter, observeExpert } from '../training/decisions.mjs';

test('layer credit tracks distinct target peaks within one match only', () => {
  const count = layerCounter('dur-nar-courtyard');
  assert.equal(count({ preciShip: 10, kjeragShip: 500 }), 10);
  assert.equal(count({ preciShip: 43, skillfulShip: 6 }), 49);
  assert.equal(count({ preciShip: 10, visiShip: 4 }), 53);
  assert.equal(count({ preciShip: 43, visiShip: 4 }), 53);
  assert.equal(layerCounter('dur-nar-courtyard')({}), 0);
});

test('the recorder matches the exact sale UID and only labels accepted intents before mutation', () => {
  const player = {
    _gate: () => null, funds: 2, sell() { this.funds++; return { ok: true }; },
    buy() { return { error: 'NO_FUNDS' }; },
    setReady() { return { ok: true }; },
  };
  const ep = {
    match: { round: 1 }, samples: [],
    actions: () => ({ actions: [{ type: 0 }, { type: 6, uid: 1 }, { type: 6, uid: 2 }] }),
    encode: (m, p, n) => ({ funds: p.funds, remaining: n }),
  };
  observeExpert(ep, player);
  player.buy(0);
  player.sell(2);
  assert.deepEqual(ep.samples, [{ action: 2, type: 6, remaining: 8, funds: 2 }]);
  for (let i = 0; i < 10; i++) player.sell(1);
  assert.equal(ep.samples.length, 8);
  ep.match.round++;
  player.setReady(true);
  assert.equal(ep.samples[8].remaining, 8);
  assert.equal(ep.samples[8].action, 0);
  assert.equal(player.funds, 13);
});

test('the neural encoder only sees the visible shop, board and public game state', () => {
  const encode = decisionEncoder({ chess: { unit: {} }, items: {} }, 'encore', 5);
  const match = { stageId: 'act3autochess_m12', round: 1, wave: {}, disabledBonds: [] };
  const player = {
    gd: { chess: () => ({ bonds: ['preciShip'], tier: 4 }), baseIdOf: x => x },
    shop: { frozen: false }, board: new Map(), allChess: () => [], hand: [], offers: [], round: {},
    completesChessMerge: () => false, bonds: {}, layers: {}, lp: 20, funds: 6,
  };
  const actions = [{ type: 0 }, { type: 4, id: 'unit', index: 1, price: 3 }];
  const a = encode(match, player, 8, actions);
  const b = encode({ ...match, seed: 9, hiddenBossId: 'boss_15', wave: { future: 1 } }, player, 8, actions);
  assert.deepEqual(a, b);
  assert.equal(a.observation.length, 32 + 2 * 24);
  assert.equal(a.observation[56], 2);
  assert.equal(a.observation[61], 1);
  assert.deepEqual(a.mask, [1, 1, ...Array(94).fill(0)]);
});
