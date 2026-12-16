import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configureSeat, guardPreview, carryLeakCost, newCoverScores, scoreCover } from '../src/coop-roles.mjs';
import { registerFixedDiy } from '../src/install.mjs';

const builds = ['dur-nar-courtyard', 'stalwart-victoria', 'quintus-egir', 'encore'];
function team() {
  return builds.map((build, index) => {
    const p = { playerId: 'seat_' + index, isBot: true, alive: true, lp: 15 };
    configureSeat({ isSolo: false, gd: {} }, p, build);
    return p;
  });
}

test('an explicit empty roster cannot be silently refilled', () => {
  const input = '  _diyChoice(ps) {\n    return defaultChoice(ps);\n  }';
  const output = registerFixedDiy(input);
  assert.match(output, /ps\.isBot && ps\._regulationFixedDiy/);
  assert.equal(registerFixedDiy(output), output);
  assert.throws(() => registerFixedDiy('unexpected host'), /Unsupported/);
  const player = { isBot: true, setDiy(choices) { this.diy = choices; return true; } };
  configureSeat({ isSolo: false, _diyBannedSlots: () => ['only'],
    gd: { diyBringLimits: { 5: 1 }, raw: { backups: { diy: { slots: { only: { tier: 5 } } } } } }
  }, player, 'stalwart-victoria');
  assert.equal(player._regulationFixedDiy, true);
  assert.deepEqual(player.diy, {});
  const human = { isBot: false };
  configureSeat({}, human, 'encore');
  assert.deepEqual(human, { isBot: false });
});

test('normal waves favor clean defense, the carry can take more risks with living guards', () => {
  const order = team();
  const [carry, victoria, egir, encore] = order;
  assert.equal(guardPreview(carry, {}), null);
  for (const player of [victoria, egir, encore]) {
    assert.equal(guardPreview(player, null), null);
    const preview = guardPreview(player, {});
    assert.equal(preview({ leaked: [{ counted: false }] }), player === encore ? 1 : 2);
    assert.ok(preview({ leaked: [{}], layerGains: { preciShip: 999 } }) < preview({ leaked: [] }));
  }
  assert.equal(carryLeakCost({ order }, carry, 3), 3);
  carry.lp = 3;
  assert.ok(carryLeakCost({ order }, carry, 3) > carryLeakCost({ order }, carry, 2));
  for (const guard of order.slice(1)) guard.alive = false;
  assert.equal(carryLeakCost({ order }, carry, 2), 16);
});

test('real defense needs a leaking ally with zero LP loss, and a carry save counts double', () => {
  const order = team();
  const scores = newCoverScores(order);
  const helpers = ['seat_1', 'seat_2', 'seat_3'];
  scoreCover(scores, order, null);
  scoreCover(scores, order, { helpers, leakers: ['seat_0'], losses: { seat_0: 7 } });
  assert.deepEqual(Object.values(scores).map(v => v.points), [0, 0, 0, 0]);
  scoreCover(scores, order, { helpers, leakers: ['seat_0'], losses: { seat_0: 0 } });
  assert.deepEqual(Object.values(scores).map(v => v.points), [0, 4, 4, 2]);
  scoreCover(scores, order, { helpers: ['seat_2'], leakers: ['seat_0', 'seat_1'], losses: { seat_0: 2, seat_1: 0 } });
  assert.deepEqual(scores.seat_2, { assists: 3, saves: 2, carrySaves: 1, points: 6 });
});

test('four static seats restrict actual custom stock and leave Encore on AlphaArk',
  { skip: process.env.REGULATION_TEST_ALPHA !== '1' }, async () => {
    const host = resolve(process.env.REGULATION_TEST_HOST || 'runtime/Stronghold-Protocol-0.4.2');
    const get = file => import(pathToFileURL(resolve(host, file)).href);
    const log = { info() {}, warn() {}, error() {}, debug() {} };
    const { getVersionData } = await get('server/data.js');
    const data = getVersionData('act3autochess@V3_1_1', { log });
    const { setGameData } = await get('server/sim/content/support/index.js');
    setGameData(data);
    const { Match } = await get('server/match/Match.js');
    const { VirtualScheduler } = await get('server/match/scheduler.js');
    const { getBotStrategy } = await get('server/match/botStrategies.js');
    const { applyFormationGoals } = await get('server/match/build-formations.mjs');
    const url = pathToFileURL(resolve(host, 'server/match/regulation-local.mjs'));
    url.searchParams.set('profile', 'encore');
    const { REGULATION_LOCAL_AI: encore } = await import(url.href);
    const bots = ['regulation-vision', 'regulation-victoria', 'regulation-egir'].map(id => getBotStrategy(id));
    bots.push(encore);
    const modeId = 'mode_multi_hard';
    const seats = bots.map((_, seat) => ({ seat, playerId: 'test_' + seat, isBot: true, name: 'AI ' + seat }));
    const m = new Match({ mode: 'coop', modeId, difficulty: data.config.modes[modeId].difficulty,
      roomCode: 'STATIC', seats, scheduler: new VirtualScheduler(), seed: 618771, data, log,
      botStrategySeats: Object.fromEntries(bots.entries()), send: () => true, broadcast() {}, onEnd() {} });
    for (const [i, p] of m.order.entries()) {
      p.bandId = bots[i].pickBand(m, p);
      m._applyDiyBring(p, m._diyChoice(p));
      assert.equal(p._regulationCoopBuild, builds[i]);
      assert.equal(p._regulationRole, i === 0 ? 'carry' : 'guard');
      assert.equal(p.diyStock.entries.size, i < 2 ? 1 : 0);
      assert.deepEqual(p.diyBring.map(id => p.diy[id].charId),
        [['char_1035_wisdel'], ['char_4152_morphs'], [], []][i]);
      assert.equal(Boolean(p._regulationAlpha), i === 3);
      p.lp = 15;
    }
    assert.equal(m.order[0]._regulationCoopVision, true);
    m.round = 11;
    m.wave = data.waves.act3autochess_01;
    for (const p of m.order.slice(1, 3)) {
      p._botSelf = { plan: { buy: [], keep: [], bonds: [], items: { buy: [], keep: [] } } };
      applyFormationGoals(m, p, p._regulationCoopBuild);
      assert.equal(p._regulationPreviewLayerValue({ leaked: [] }), 2);
    }
  });
