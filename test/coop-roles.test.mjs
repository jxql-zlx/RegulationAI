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

test('four static seats restrict custom stock and use local Encore by default',
  { skip: process.env.REGULATION_TEST_HOST == null && process.env.REGULATION_TEST_ALPHA !== '1' }, async () => {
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
      assert.deepEqual(p.diyBring.map(id => p.diy[id].skillIndex), [[1], [2], [], []][i]);
      if (i === 0) {
        assert.equal(p.diy[p.diyBring[0]].uniEquipId, 'uniequip_002_wisdel');
        for (const [form, extra] of [['a', 0], ['b', 1]]) {
          const unit = p.gd.chess('chess_char_6_diy1_' + form);
          assert.equal(unit.skill.skillId, 'skchr_wisdel_2');
          assert.equal(unit.trait.bb['attack@enable_third_attack'], extra);
        }
      }
      if (i === 1) assert.equal(p.bandId, 'band_jesica');
      assert.equal(Boolean(p._regulationAlpha), i === 3 && process.env.REGULATION_ALPHA_ENCORE === '1');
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

    // Idle fixtures only. No timer, start(), combat or policy rollout.
    const { syncCommand } = await get('server/match/bandCommands.js');
    const { itemTarget, buyLoopSteps } = await get('server/match/bot.js');
    const { planBuyTarget } = await get('server/match/aiPlan.js');
    const v = await get('server/match/victoria.mjs');
    function fixture() {
      const game = new Match({ mode: 'coop', modeId, difficulty: data.config.modes[modeId].difficulty,
        roomCode: 'VICTORIA', seats, scheduler: new VirtualScheduler(), seed: 618771, data, log,
        botStrategySeats: Object.fromEntries(bots.entries()), send: () => true, broadcast() {}, onEnd() {} });
      const player = game.order[1];
      player.bandId = bots[1].pickBand(game, player);
      game._applyDiyBring(player, game._diyChoice(player));
      player.lp = 15;
      player.shop.level = 5;
      game.phase = 'PREP';
      game.round = 8;
      game.wave = data.waves.act3autochess_01;
      player._botSelf = { round: 8, plan: { buy: ['chess_char_3_21_a'], keep: [],
        bonds: [{ id: 'victoriaShip', priority: 5 }], economy: { level: 5 }, items: { buy: [] } } };
      applyFormationGoals(game, player, 'stalwart-victoria');
      syncCommand(player);
      function place(id, tile, dir = 'RIGHT') {
        const unit = player.newPiece('chess', 'chess_char_' + id, { dir });
        player.board.set(tile, unit);
        return unit;
      }
      return { game, player, place };
    }
    {
      const { game, player, place } = fixture();
      const grants = [];
      for (let round = 1; round <= 13; round++) {
        game.round = round;
        game.dispatch(player, 'onPrepStart', { round });
        if (player.itemCards().length > grants.length) grants.push(round);
      }
      assert.deepEqual(grants, [4, 7, 10, 13]);
      assert.ok(player.itemCards().every(it => it.id === 'chess_item_4_01_e_a'));
      place('5_17_a', '10,5');
      assert.equal(itemTarget(game, player, player.itemCards()[0], {}), null);
      v.useVictoriaPager(player);
      assert.equal(player.itemCards().length, 4);
      const target = place('4_14_a', '10,6');
      player.recompute();
      assert.equal(itemTarget(game, player, player.itemCards()[0], {}), target);
      v.useVictoriaPager(player);
      assert.equal(player.itemCards().length, 3);
      assert.ok(player.offers[0].slots.length > 0);
      assert.ok(player.offers[0].slots.every(s => player.gd.chess(s.id).bonds.includes('victoriaShip')));
      v.useVictoriaPager(player);
      assert.equal(player.itemCards().length, 3);
    }
    {
      const { player, place } = fixture();
      place('4_14_a', '10,6');
      const copy = place('5_17_a', '9,3');
      const blockers = ['10,5', '10,7', '9,6', '11,6'];
      for (const tile of blockers) place('1_06_a', tile);
      assert.equal(v.faceJessica(player), false);
      assert.equal(player.find(copy.uid).key, '9,3');
      player.board.delete('9,6');
      assert.equal(v.faceJessica(player), true);
      assert.equal(player.find(copy.uid).key, '9,6');
      assert.equal(copy.dir, 'UP');
    }
    function settled(turn, reuseSmith, elite) {
      const { game, player, place } = fixture();
      place(elite ? '4_14_b' : '4_14_a', '10,6');
      const copy = place('5_17_a', '10,5', 'DOWN');
      const smith = place('4_15_a', '10,7');
      place('1_06_a', '9,3');
      place('1_05_a', '9,4');
      place('3_21_b', '9,5');
      place('5_14_a', '9,6');
      const id = 'chess_char_3_21_a';
      player.recompute();
      assert.equal(player._regulationWantsCopy(id), false);
      place('6_07_a', '9,7');
      player.recompute();
      assert.equal(player._regulationWantsCopy(id), true);
      assert.equal(planBuyTarget(game, player, id), true);
      assert.equal(player._regulationCorePriority(id), 12);
      const price = player.gd.chessPrice(id);
      player.funds = 6;
      player.shop.slots = [{ id, kind: 'chess', basePrice: price, frozen: false, sold: false }];
      Array.from(buyLoopSteps(game, player, { fillOnly: false, maxRefreshes: 0 }));
      assert.equal(player.shop.slots[0].sold, true);
      assert.equal(player.funds, 6 - price);
      assert.equal(v.victoriaTarget(game, player, { id: 'chess_item_5_07_e_a' }), smith);
      const hammer = player.itemCards().find(it => player.gd.item(it.id).name.includes('维式重锤'));
      assert.ok(hammer);
      assert.equal(itemTarget(game, player, hammer, {}), smith);
      v.distributeVictoriaGear(game, player);
      assert.equal(smith.items[0].uid, hammer.uid);
      game.round = 9;
      game.dispatch(player, 'onPrepStart', { round: 9 });
      assert.equal(smith.items.length, 0);
      const upgraded = player.itemCards().find(it => it.uid === hammer.uid);
      assert.ok(player.gd.item(upgraded.id).isGolden);
      // This fixture also grants a new ordinary item at the start of prep.
      const recipient = itemTarget(game, player, upgraded, {});
      assert.notEqual(recipient.uid, smith.uid);
      assert.equal(player.equip(upgraded.uid, recipient.uid).ok, true);
      if (reuseSmith) v.distributeVictoriaGear(game, player);
      assert.equal(smith.items.length, reuseSmith ? 1 : 0);
      assert.equal([...player.board.values()].filter(u => u.items.length).length, reuseSmith ? 2 : 1);
      if (turn) {
        assert.equal(v.faceJessica(player), true);
        assert.equal(copy.dir, 'RIGHT');
      }
      game.dispatch(player, 'onPrepEnd', { round: 9 });
      player.recompute();
      return [player.bonds.victoriaShip.layers, player.bonds.steadShip.layers];
    }
    for (const [elite, reuseSmith, extra] of [
      [false, false, 2], [false, true, 4], [true, false, 4], [true, true, 8],
    ]) {
      const control = settled(false, reuseSmith, elite);
      const facing = settled(true, reuseSmith, elite);
      assert.deepEqual(facing.map((n, i) => n - control[i]), [extra, extra]);
    }
    // Keep both hammers, all units and the facing identical. Only change
    // whether the same operator wears both or the local policy distributes them.
    function twoHammers(spread, elite) {
      const { game, player, place } = fixture();
      place(elite ? '4_14_b' : '4_14_a', '10,6');
      place('5_17_a', '10,5');
      place('1_06_a', '9,3');
      place('4_15_a', '10,7');
      place('1_05_a', '9,4');
      player.recompute();
      assert.equal(v.faceJessica(player), true);
      let first;
      for (const id of ['chess_item_1_01_e_b', 'chess_item_2_03_e_b']) {
        const item = player.newPiece('item', id);
        player.stow(item);
        const target = first && !spread ? first : itemTarget(game, player, item, {});
        first ??= target;
        assert.equal(player.equip(item.uid, target.uid).ok, true);
      }
      const equipped = [...player.board.values()].filter(u => u.items.length);
      assert.equal(equipped.length, spread ? 2 : 1);
      game.dispatch(player, 'onPrepEnd', { round: 8 });
      player.recompute();
      return [player.bonds.victoriaShip.layers, player.bonds.steadShip.layers];
    }
    for (const [elite, extra] of [[false, 4], [true, 8]]) {
      const stacked = twoHammers(false, elite);
      const spread = twoHammers(true, elite);
      assert.deepEqual(spread.map((n, i) => n - stacked[i]), [extra, extra]);
    }
  });
