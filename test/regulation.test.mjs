import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseProfile, summarize } from '../src/evaluate.mjs';
import { registerStrategy } from '../src/install.mjs';
import { profiles, shouldUpgrade, weightedBand } from '../src/regulation-policy.mjs';

test('a faction preference shifts the draft without enabling unavailable options', () => {
  const choices = [['ursus', 1], ['other', 1], ['disabled', 0]];
  const bonds = id => id === 'ursus' || id === 'disabled' ? ['ursusShip'] : [];
  assert.equal(weightedBand(choices, bonds, profiles.draft, () => 0.55), 'ursus');
  assert.equal(weightedBand(choices, bonds, profiles.draft, () => 0.95), 'other');
  assert.equal(weightedBand([choices.at(-1)], bonds, profiles.draft, () => 0), undefined);
});

test('paid early upgrades require a full board and the selected budget', () => {
  const state = { round: 3, bossRound: 14, level: 2, cap: 4, owned: 4, price: 3, funds: 6, maxLevel: 6 };
  assert.equal(shouldUpgrade(state, profiles.balanced), true);
  assert.equal(shouldUpgrade({ ...state, owned: 3 }, profiles.balanced), false);
  assert.equal(shouldUpgrade({ ...state, funds: 5 }, profiles.balanced), false);
  assert.equal(shouldUpgrade({ ...state, funds: 5 }, profiles.economy), true);
  assert.equal(shouldUpgrade({ ...state, round: 14 }, profiles.balanced), false);
  assert.equal(shouldUpgrade({ ...state, price: 0, funds: 0 }, profiles.balanced), true);
});

test('strategy registration is idempotent and accepts the pinned registry only', () => {
  const original = 'const registry = createBotRegistry([\r\n  IOLETA_BOT, ADAPTIVE_BOT, IOLETA_ADAPTIVE_BOT]);\r\n';
  const installed = registerStrategy(original);
  assert.match(installed, /import.*REGULATION_LOCAL_AI.*\r\n/);
  assert.match(installed, /IOLETA_ADAPTIVE_BOT, REGULATION_LOCAL_AI, REGULATION_VISION_AI, REGULATION_VICTORIA_AI, REGULATION_RAID_AI, REGULATION_EGIR_AI\]\)/);
  const trio = installed.replace(/^import .*REGULATION_EGIR_AI.*\r\n/m, '').replace(', REGULATION_EGIR_AI]);', ']);');
  assert.equal(registerStrategy(trio), installed);
  assert.equal(registerStrategy(installed), installed);
  assert.throws(() => registerStrategy('const changed = true;'), /受支持的上游版本/);
});

test('evaluation ranks wins first and rejects incomplete or failed simulations', () => {
  const config = 'solo:mode_single_20';
  const row = { config, seed: 1, victory: false, roundsPassed: 13, bossRound: 14, errors: 0 };
  const draft = summarize([row, { ...row, seed: 2, roundsPassed: 9 }], 2);
  const economy = summarize([{ ...row, victory: true, roundsPassed: 14 }, { ...row, seed: 2, roundsPassed: 4 }], 2);
  assert.deepEqual(draft[config], { games: 2, wins: 0, boss: 1, rounds: 22, meanRounds: 11 });
  assert.equal(chooseProfile({ draft, economy }, 20), 'economy');
  assert.throws(() => summarize([row], 2), /局数/);
  assert.throws(() => summarize([{ ...row, errors: 1 }], 1), /模拟失败/);
});
