import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { configureSeat } from '../src/coop-roles.mjs';

const exe = process.env.REGULATION_TEST_RUST;
const host = resolve(process.env.REGULATION_TEST_HOST || 'runtime/Stronghold-Protocol-0.4.2');
const load = name => import(pathToFileURL(resolve(host, name)).href);
const log = { info() {}, warn() {}, error() {}, debug() {} };

function inspect(modeId, extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !/^(SH_|ECON_)/i.test(key)));
  return spawnSync(exe, ['--check-coop'], { encoding: 'utf8', windowsHide: true,
    env: { ...env, SP_REPO: host, REGULATION_GUARDS: '1', ECON_MODE: modeId, ...extra } });
}

// No match.start(), scheduler advancement, network or training process.
for (const modeId of ['mode_multi_hard', 'mode_multi_abyss']) {
  test('Rust agrees with the four-seat JS tables for ' + modeId, { skip: !exe }, async () => {
    const probe = inspect(modeId);
    assert.equal(probe.status, 0, probe.error?.message || probe.stderr);
    const rust = JSON.parse(probe.stdout);
    const { getVersionData } = await load('server/data.js');
    const data = getVersionData('act3autochess@V3_1_1', { log });
    const { setGameData } = await load('server/sim/content/support/index.js');
    setGameData(data);
    const { Match } = await load('server/match/Match.js');
    const { VirtualScheduler } = await load('server/match/scheduler.js');
    const { bossPoolHp } = await load('server/match/finalAssault.js');
    const { POTENTIAL_DEFAULT } = await load('shared/potential.js');
    const builds = ['dur-nar-courtyard', 'stalwart-victoria', 'quintus-egir', 'encore'];
    const seats = builds.map((_, seat) => ({ seat, playerId: 'ai_' + seat, isBot: true, name: 'AI ' + seat }));
    const m = new Match({ mode: 'coop', modeId, difficulty: data.config.modes[modeId].difficulty,
      roomCode: 'STATIC', seats, seed: 618771, scheduler: new VirtualScheduler(), data, log,
      send: () => true, broadcast() {}, onEnd() {} });
    try {
      const gd = m.gd;
      assert.equal(rust.modeId, modeId);
      assert.equal(rust.difficulty, gd.difficulty);
      assert.equal(rust.seats, m.order.length);
      assert.deepEqual(rust.draft, ['band_limit', 'band_jesica', 'band_mess', 'band_bonus']);
      assert.equal(rust.potential, POTENTIAL_DEFAULT);
      assert.equal(rust.potential, 6);
      const picks = [];
      for (const [i, p] of m.order.entries()) {
        configureSeat(m, p, builds[i]);
        m._applyDiyBring(p, m._diyChoice(p));
        for (const id of p.diyBring) {
          const pick = p.diy[id];
          picks.push([pick.charId, pick.skillIndex]);
          assert.equal(p.cultivationFor(p.gd.chess(id)).potential, rust.potential);
        }
        assert.equal(p.cultivationFor(p.gd.chess('chess_char_3_16_a')).potential, rust.potential);
      }
      for (const [form, scale] of [['a', 1.6], ['b', 1.85]]) {
        const ew = m.order[0].gd.chess('chess_char_6_diy1_' + form);
        assert.equal(ew.talents[0].bb['attack@bomb_atk_scale'], scale);
      }
      assert.deepEqual(rust.picks.map(p => p.slice(0, 2)).sort(), picks.sort());
      assert.equal(rust.lpCapPerRound, gd.lpCapPerRound);
      assert.equal(rust.bossRound, gd.bossRound);
      assert.equal(rust.hiddenRound, gd.hiddenRound);
      assert.deepEqual(rust.enemyScale, Array.from({ length: gd.hiddenRound }, (_, i) => gd.enemyScale(i + 1)));
      const br = rust.bossRules;
      assert.equal(br.modeId, modeId);
      assert.equal(br.difficulty, gd.difficulty);
      assert.deepEqual(br.hiddenCore, gd.hiddenCore);
      assert.equal(br.overtimeAfterReal, gd.bossOvertimeAfterReal);
      assert.equal(br.overtimeDrainReal, gd.bossOvertimeDrainReal);
      for (const round of [gd.bossRound, gd.hiddenRound]) {
        assert.deepEqual(br.enemyScale[round], gd.enemyScale(round));
        assert.equal(br.levelTime[round], gd.bossLevelTime(round));
      }
      assert.deepEqual(Object.keys(br.poolHpN).sort(), Object.keys(data.bosses).sort());
      for (const id of Object.keys(data.bosses)) {
        assert.deepEqual(br.poolHpN[id], [1, 2, 3, 4].map(n => bossPoolHp(gd, id, n)), id);
      }
    } finally { m.dispose(); }
  });
}

test('four-seat entry rejects stale one-potential settings and the wrong boss table',
  { skip: !exe }, () => {
    const hard = 'mode_multi_hard';
    const one = inspect(hard, { ECON_POTENTIAL: '1' });
    assert.equal(one.status, 2);
    assert.match(one.stderr, /ECON_POTENTIAL=6/);
    const engine = resolve(dirname(exe), '../..');
    const wrong = inspect(hard, { SH_BOSSRULES: resolve(engine, 'bossrules_mode_multi_abyss.json') });
    assert.equal(wrong.status, 2);
    assert.match(wrong.stderr, /SH_BOSSRULES must match mode_multi_hard/);
    const invalid = inspect('mode_multi_unknown');
    assert.equal(invalid.status, 2);
    assert.match(invalid.stderr, /not ported/);
    const defs = JSON.parse(readFileSync(resolve(engine, 'guards-sim.json'), 'utf8'));
    assert.equal(defs.potential, 6);
    assert.ok(Object.values(defs.cultivation).filter(Boolean).every(([p]) => p === 6));
    for (const group of [defs.diy, defs.diyTokens]) {
      const keys = Object.keys(group);
      assert.ok(keys.some(k => k.includes('char_1035_wisdel')));
      assert.ok(keys.every(k => k.endsWith('|p6')));
    }
  });
