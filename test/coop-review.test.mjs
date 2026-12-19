import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { adjustSearch, defenseReview, supportOutlook } from '../src/coop-review.mjs';
import { carryLeakCost } from '../src/coop-roles.mjs';
import { registerCoopReview } from '../src/install.mjs';
import { terrainCells, terrainValue, windAttack } from '../src/terrain.mjs';

test('same shop, stronger allies unlock search, fragile carry still protects LP', () => {
  const carry = { playerId: 'me', _regulationRole: 'carry', _regulationCoopVision: true, lp: 12 };
  const ally = pid => ({ pid, role: 'guard', alive: true, lp: 15, lastLeaks: 0, bonds: {},
    board: Array.from({ length: 5 }, () => ({ items: [] })) });
  const guards = [ally('a'), ally('b'), ally('c')];
  function plan() {
    const outlook = supportOutlook(guards, 12);
    const match = { round: 12, wave: {}, order: [], _regulationTeam: { current: { round: 12, outlook } } };
    const economy = { maxRefreshes: 8 };
    adjustSearch(match, carry, economy);
    return [economy.maxRefreshes, economy.refreshAbove, carryLeakCost(match, carry, 2)];
  }
  assert.deepEqual(plan(), [9, undefined, 1]);
  carry.lp = 2;
  assert.deepEqual(plan(), [2, 3, 96]);
  carry.lp = 12;
  guards[0].lastLeaks = 4;
  guards[1].alive = false;
  guards[2].board = [];
  assert.deepEqual(plan(), [2, 3, 6]);
  const solo = { maxRefreshes: 8 };
  adjustSearch({ round: 12, wave: {} }, carry, solo);
  assert.deepEqual(solo, { maxRefreshes: 8 });
});

test('defense distinguishes an unavailable team, no battle, rescue and capped loss', () => {
  const seats = ['a', 'b', 'c', 'd'].map((pid, seat) => ({ pid, seat, alive: true, lp: 11 }));
  const order = seats.map(s => ({ ...s, playerId: s.pid }));
  const leak = n => ({ leaked: [...Array.from({ length: n }, () => ({})), { counted: false }] });
  const m = { order, gd: { lpCapPerRound: 10 }, lastResults: new Map(order.map(p => [p.pid, leak(2)])) };
  assert.equal(defenseReview(m, seats).lanes[0].outcome, 'noHelper');
  m.lastResults.set('c', leak(0));
  m.lastResults.set('d', leak(0));
  m.lastResults.set('b', leak(16));
  const plan = { helpers: order.slice(2), leakers: order.slice(0, 2) };
  const skipped = defenseReview(m, seats, plan, null);
  assert.equal(skipped.lanes[0].outcome, 'notRun');
  assert.deepEqual(skipped.helpers, []);
  assert.deepEqual(skipped.planned, ['c', 'd']);
  order[1].lp = 1;
  const result = defenseReview(m, seats, plan, new Map([['b', 12]]));
  assert.deepEqual(result.lanes.map(l => l.outcome), ['saved', 'breakthrough', 'clean', 'clean']);
  assert.deepEqual(result.eligible, ['c', 'd']);
  assert.deepEqual(result.helpers, ['c', 'd']);
  const { leaks, remaining, loss, lpBefore, lpAfter } = result.lanes[1];
  assert.deepEqual([leaks, remaining, loss, lpBefore, lpAfter], [16, 12, 10, 11, 1]);
});

test('wind, high ground, healing and distinct ground routes affect legal tile ranking', () => {
  const shooter = { ranged: true, rec: { profession: 'SNIPER' } };
  const tank = { ranged: false, rec: { profession: 'TANK' } };
  const map = new Map([['9,4', 'ranged'], ['9,5', 'melee']]);
  const device = { alias: 'fan', role: 'blower', dir: 'RIGHT', rangeTiles: [[2,16]],
    skill: { bb: { 'blower_s_character[equal].atk': .3, 'blower_s_character[opposite].atk': -.3 } } };
  const stage = { devices: [device], rows: { 2: { 16: 'x' } }, tiles: { x: { special: 'infection' } } };
  const routes = ['9,6', '9,6', '10,5'].map(tile => ({ tiles: [tile, '9,5'] }));
  routes.push({ fly: true, tiles: ['9,5', '9,4'] });
  const mirrored = (_, r, c) => [r - 7, 20 - c];
  const cells = terrainCells(stage, map, 'bossR', mirrored, {}, routes);
  const high = cells.get('9,4'), fork = cells.get('9,5');
  assert.equal(fork.approaches, 2);
  assert.equal(high.approaches, 0);
  assert.equal(windAttack(high, 'LEFT'), .3);
  assert.equal(windAttack(high, 'RIGHT'), -.3);
  assert.equal(windAttack(high, 'UP'), 0);
  assert.equal(windAttack(terrainCells(stage, map, 'bossR', mirrored, { fan: false }, []).get('9,4'), 'LEFT'), 0);
  assert.ok(terrainValue(high, shooter, 'LEFT', true, true) > terrainValue(high, shooter, 'LEFT', true, false));
  assert.ok(terrainValue(high, shooter, 'LEFT', true, true) > terrainValue(fork, shooter, 'LEFT', true, true));
  assert.ok(terrainValue(fork, tank, 'UP', true, false) > terrainValue(high, tank, 'UP', true, false));
  assert.equal(cells.has('9,6'), false);
});

test('a host change cannot silently skip the common start or settlement hooks', () => {
  for (const phase of ['prep', 'settle']) assert.throws(() => registerCoopReview('unknown', phase), /Unsupported/);
});

test('installed host orders actual transactions across seats and records uncapped defense without a game',
  { skip: !process.env.REGULATION_TEST_HOST }, async () => {
    const get = name => import(pathToFileURL(resolve(process.env.REGULATION_TEST_HOST, 'server', name)).href);
    const log = { info() {}, warn() {}, error() {}, debug() {} };
    const data = (await get('data.js')).getVersionData('act3autochess@V3_1_1', { log });
    (await get('sim/content/support/index.js')).setGameData(data);
    const { Match } = await get('match/Match.js');
    const { VirtualScheduler } = await get('match/scheduler.js');
    const { fieldTile } = await get('match/board.js');
    const { getBotStrategy } = await get('match/botStrategies.js');
    const seats = Array.from({ length: 4 }, (_, seat) => ({ seat, playerId: 'seat_' + seat, isBot: true, name: 'AI' + seat }));
    const modeId = 'mode_multi_hard';
    const m = new Match({ mode: 'coop', modeId, difficulty: data.config.modes[modeId].difficulty, seats,
      roomCode: 'STATIC', scheduler: new VirtualScheduler(), seed: 618771, data, log, send: () => true,
      broadcast() {}, onEnd() {} });
    // No start, timer advancement, bot scheduling, battle or model inference.
    const [carry, victoria, egir, encore] = m.order;
    const bot = getBotStrategy('regulation-victoria');
    assert.equal(bot.pickBand(m, victoria), 'band_jesica');
    const team = m._regulationTeam;
    const bands = ['band_limit', 'band_jesica', 'band_mess', 'band_bonus'];
    for (const p of m.order) {
      p.bandId = bands[p.seat];
      p._regulationRole = p === carry ? 'carry' : 'guard';
      p.lp = 16;
      p.funds = 8;
      p.shop.level = 5;
    }
    m.round = 11;
    m.wave = data.waves.act3autochess_01;
    m.scheduleBotPrep = () => assert.equal(team.current?.round, m.round);
    m.setDeadline = () => {};
    m.enterPrep();
    const row = team.current;
    assert.equal(row.seats.length, 4);
    const id = 'chess_char_4_26_a';
    const count = m.pool.left(id);
    for (const p of m.order) p.shop.slots = [{ kind: 'chess', id, basePrice: p.gd.chessPrice(id), sold: false }];
    assert.equal(victoria.buy(0).ok, true);
    assert.equal(encore.buy(0).ok, true);
    assert.ok(victoria.buy(0).error);
    assert.equal(victoria.sell(victoria.allChess().find(u => u.id === id).uid).ok, true);
    assert.equal(egir.refresh().ok, true);
    assert.equal(carry.buy(0).ok, true);
    assert.deepEqual(row.actions.map(a => [a.seq, a.seat, a.method]), [
      [1, 1, 'buy'], [2, 3, 'buy'], [3, 1, 'sell'], [4, 2, 'refresh'], [5, 0, 'buy']]);
    assert.deepEqual(row.actions.map(a => a.stock[id]), [count - 1, count - 2, count - 1, count - 1, count - 2]);
    assert.deepEqual(row.actions[0].changes[id], [count, count - 1]);
    assert.ok(row.actions[3].offers.length);
    assert.equal(row.seats[3].bench.length, 0);
    assert.equal(row.stock[id], count);
    team.endPrep();
    assert.equal(row.finalStock[id], count - 2);
    m.lastResults = new Map(m.order.map(p => [p.playerId, { perfect: p !== carry, killed: 0, coins: 0,
      leaked: p === carry ? [{}, {}, {}] : [], layerGains: {}, damageDealt: 0, unitsEnd: [] }]));
    m.settle({ helpers: [victoria, egir], leakers: [carry], notReentered: new Map() },
      { perPlayer: {}, unspawned: [{ sourcePlayerId: carry.playerId }] });
    assert.deepEqual(row.defense.helpers, ['seat_1','seat_2']);
    assert.deepEqual(row.defense.eligible, ['seat_1','seat_2','seat_3']);
    assert.equal(row.defense.lanes[0].remaining, 1);
    assert.equal(row.defense.lanes[0].lpAfter, 15);
    m.round++;
    m.enterPrep();
    assert.equal(team.current.seats[0].lastLeaks, 3);
    assert.equal(team.current.seats[3].bench[0].id, id);
    assert.equal(team.rounds.length, 2);
    assert.equal(team.current.actions.length, 0);
    const fan = data.stages.act3autochess_m05;
    const cells = terrainCells(fan, new Map([['10,5', 'melee']]), 'normal', fieldTile, {}, []);
    assert.equal(windAttack(cells.get('10,5'), 'DOWN'), .3);
    const { LayoutPlan } = await get('match/bot.js');
    const { applyFormationGoals, formationCandidates } = await get('match/build-formations.mjs');
    m.stage = fan;
    m.stageId = fan.id;
    const tank = victoria.newPiece('chess', 'chess_char_1_06_a');
    const sniper = victoria.newPiece('chess', 'chess_char_3_16_a');
    victoria.board.set('10,5', tank);
    victoria.board.set('11,5', sniper);
    victoria._botSelf = { plan: { buy: [], keep: [], bonds: [], items: { buy: [], keep: [] } } };
    applyFormationGoals(m, victoria, 'stalwart-victoria');
    function facing(on) {
      victoria.deviceOverrides = Object.fromEntries(fan.devices.filter(d => d.role === 'blower').map(d => [d.alias, on]));
      victoria.invalidateDeployMap();
      const baseline = new LayoutPlan([[tank.uid, '10,5'], [sniper.uid, '11,5']]);
      const plans = formationCandidates(m, victoria, [tank, sniper], baseline);
      let step;
      do { step = plans.next(); } while (!step.done);
      const best = step.value[0];
      assert.ok(victoria.deployMap().has(best.get(tank.uid)));
      return best.dirOf(tank.uid);
    }
    assert.equal(facing(true), 'DOWN');
    assert.notEqual(facing(false), 'DOWN');
    m.dispose();
  });
