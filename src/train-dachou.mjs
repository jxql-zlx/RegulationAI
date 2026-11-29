import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { advantage, chooseRoute, curriculum, fit, hiddenBonus, initialModel, matchReward, parameterCount, routeMask, routes, validModel } from './dachou-model.mjs';
import { writeAtomically } from './install.mjs';
import { nextMechOpening } from './train-builds.mjs';

export async function trainDachou({ level, seed, games, results, run, resume, screenMechSeed, mechMinimumLevel = 1 }) {
  const folder = join(results, `dachou-${seed}`);
  const weightsFile = join(folder, 'model.json');
  const reportFile = join(folder, 'training.json');
  const checkpoint = join(folder, 'checkpoint.json');
  mkdirSync(folder, { recursive: true });
  if (existsSync(checkpoint) && !resume) throw new Error('训练已存在。用 --resume 继续训练，或换一个 --seed。');
  const existing = resume && existsSync(checkpoint) ? JSON.parse(readFileSync(checkpoint, 'utf8')) : null;
  if (screenMechSeed && existing && !existing.filtered) throw new Error('旧权重含未筛选对局，请用新种子训练。');
  const model = existing?.model ?? initialModel(seed);
  if (!validModel(model)) throw new Error('检查点权重无效。');
  const steps = existing?.steps ?? [];
  const startLevel = existing?.startLevel ?? Math.max(mechMinimumLevel, level);
  let state = existing?.state ?? { level: startLevel, wins: 0, losses: 0 };
  let cursor = existing?.cursor ?? seed;
  for (let i = 0; i < games; i++) {
    const mechOpening = screenMechSeed ? nextMechOpening(screenMechSeed, state.level, cursor) : null;
    const matchSeed = mechOpening?.seed ?? cursor;
    cursor = matchSeed + 1;
    const alternatives = await Promise.all(routes.map(async profile => {
      const label = `dachou-${seed}-${matchSeed}-${profile}`;
      const dir = join(folder, label);
      mkdirSync(dir, { recursive: true });
      const [result] = await run({ profile, seed: matchSeed, games: 1, level: state.level, label, jobs: 1, openingDir: dir,
        returnRecords: true });
      const opening = JSON.parse(readFileSync(join(dir, `${matchSeed}.json`), 'utf8'));
      if (opening.route !== profile || opening.bossId !== result.bossId || opening.stageId !== result.stageId ||
          opening.level !== state.level || opening.seed !== matchSeed) throw new Error(`开局记录不一致 ${label}`);
      if (mechOpening && (!opening.mech?.eligible || (profile.startsWith('dachou-') && result.players[0]?.band !== 'band_mech'))) {
        throw new Error(`种子 ${matchSeed} 的大丑资格和正式模拟不一致。`);
      }
      const bossMetric = result.strategyMetrics?.[0]?.leaderDamage ?? null;
      const leaks = result.rounds.reduce((sum, round) => sum + (round.players.ai_0?.leaks ?? 0), 0);
      return { opening, case: { profile, strategy: result.players[0]?.band, victory: result.victory, hidden: result.hidden,
        rounds: result.roundsPassed, lp: result.lpLeft, leaks, reward: matchReward(result), hiddenBonus: hiddenBonus(result),
        bossDamage: bossMetric, roundLayers: result.roundLayers } };
    }));
    const opening = alternatives[0].opening;
    if (alternatives.some(x => JSON.stringify(x.opening.input) !== JSON.stringify(opening.input) ||
        JSON.stringify(x.opening.disabled) !== JSON.stringify(opening.disabled))) throw new Error('同种子候选的开局条件不一致。');
    const input = opening.input;
    const allowed = routeMask(opening.disabled);
    const warmup = steps.length < 3;
    const chosen = warmup ? routes.indexOf('dachou-hold') : chooseRoute(model, input, allowed);
    const outcomes = alternatives.map(x => x.case);
    const next = curriculum(state, outcomes[chosen].victory);
    next.level = Math.max(mechMinimumLevel, next.level);
    const target = advantage(outcomes.map(value => value.reward));
    steps.push({ seed: matchSeed, level: state.level, stageId: opening.stageId, bossId: opening.bossId, input, target,
      banned: opening.banned, mechOpening, eligible: routes.filter((_, i) => allowed[i]), route: routes[chosen], warmup,
      chosen: outcomes[chosen], alternatives: outcomes, next });
    for (let epoch = 0; epoch < 8; epoch++) {
      for (const example of steps.slice(-24)) fit(model, example.input, example.target);
    }
    state = next;
    const saved = { startLevel, seed, cursor, filtered: Boolean(screenMechSeed), parameters: parameterCount, state, steps, model };
    writeAtomically(checkpoint, JSON.stringify(saved));
    writeAtomically(weightsFile, JSON.stringify(model, null, 2) + '\n');
    writeAtomically(reportFile, JSON.stringify({ startLevel, seed, parameters: parameterCount, state, steps }, null, 2) + '\n');
    console.log(JSON.stringify({ step: steps.length, seed: matchSeed, level: opening.level, banned: opening.banned.map(x => x.name),
      route: routes[chosen], victory: outcomes[chosen].victory, hidden: outcomes[chosen].hidden, next: state }));
  }
  return { startLevel, state, steps: steps.length, weightsFile, reportFile };
}
