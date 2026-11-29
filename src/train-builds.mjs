import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildLanes, curriculum, fit, hiddenBonus, initialModel, matchReward, normalLane, scores, stackLanes, validModel } from './dachou-model.mjs';
import { writeAtomically } from './install.mjs';
import { promotionTrainingReward, stackTrainingReward } from './layer-reward.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));

export function advanceLane(state, result, limit) {
  const advanced = curriculum(state, result.victory);
  const improved = result.victory && state.level > state.best;
  const best = improved ? state.level : state.best;
  const stale = improved ? 0 : state.stale + 1;
  return { ...advanced, best, stale, status: best === 20 ? 'cleared' : stale >= limit ? 'stalled' : 'running' };
}

function trainOne(model, example, variants) {
  const selected = variants.indexOf(example.route);
  const target = scores(model, example.input);
  target[selected] = example.reward;
  fit(model, example.input, target);
}

function formationReward(result, bonds) {
  if (!bonds.length) return 0;
  const pid = result.players[0]?.pid;
  let points = 0;
  for (const { round, players } of result.roundLayers ?? []) {
    if (round > result.bossRound) continue;
    const row = players[pid];
    if (!row) continue;
    for (const id of bonds) {
      const tier = ['skillfulShip', 'lethaniaShip'].includes(id) ? 1 : 2;
      if ((row.activeTiers?.[id] ?? 0) < tier) continue;
      const targetLayers = id === 'skillfulShip' ? 40 : id === 'indomShip' ? 205 : 100;
      points += 0.5 + 0.5 * Math.min(1, ((row.totals?.[id] ?? 0) + (row.temporary?.[id] ?? 0)) / targetLayers);
    }
  }
  return 0.16 * points / (bonds.length * result.bossRound);
}

export async function trainBuilds({ level, seed, games, limit, results, run, resume, fromSeed, fromBuilds, includeStacks = false,
  onlyBuild }) {
  if (fromBuilds === seed || (fromSeed !== undefined && fromBuilds !== undefined)) {
    throw new Error('续训需使用新种子，并且只指定一个来源。');
  }
  const folder = join(results, `builds-${seed}`);
  mkdirSync(folder, { recursive: true });
  const prior = fromSeed === undefined ? null : read(join(results, `dachou-${fromSeed}`, 'training.json'));
  async function lane(profile, variants) {
    const stacking = Object.hasOwn(stackLanes, profile);
    const dir = join(folder, profile);
    mkdirSync(dir, { recursive: true });
    const checkpoint = join(dir, 'checkpoint.json');
    const modelFile = join(dir, 'model.json');
    const old = existsSync(checkpoint) ? read(checkpoint) : null;
    const parentDir = fromBuilds === undefined ? null : join(results, `builds-${fromBuilds}`);
    const parentFile = parentDir && join(parentDir, profile, 'checkpoint.json');
    const normalParent = parentDir && join(parentDir, normalLane(profile), 'checkpoint.json');
    const warmStart = !old && stacking && parentFile && !existsSync(parentFile) && existsSync(normalParent);
    const parentPath = warmStart ? normalParent : parentFile;
    const parent = !old && parentPath && existsSync(parentPath) ? read(parentPath) : null;
    if (!old && parentPath && !parent && profile !== 'morph-trio-lane' && profile !== 'morph-trio-stack') {
      throw new Error(`找不到 ${profile} 的来源检查点。`);
    }
    if (old && !resume) throw new Error(`${profile} 已有训练记录，请用 --resume。`);
    if (old && (old.limit !== limit || !validModel(old.model, variants.length))) throw new Error(`${profile} 检查点与本次设置不一致。`);
    if (parent && (parent.profile !== (warmStart ? normalLane(profile) : profile) || !validModel(parent.model, variants.length))) {
      throw new Error(`${profile} 的来源检查点与当前策略不一致。`);
    }
    const model = old?.model ?? parent?.model ?? initialModel(seed, variants.length);
    const history = old?.history ?? (warmStart ? [] : parent?.history.map(record => ({ ...record, inherited: true }))) ?? [];
    let state = old?.state ?? (parent ?
      warmStart ? { level: parent.state.level, wins: parent.state.wins, losses: parent.state.losses, best: 0, stale: 0, status: 'running' } :
        { ...parent.state, stale: 0, status: parent.state.best === 20 ? 'cleared' : 'running' } :
      { level: prior?.startLevel ?? level, wins: 0, losses: 0, best: 0, stale: 0, status: 'running' });
    if (!old && prior && !stacking) {
      for (const item of prior.steps) {
        const result = item.alternatives.find(x => x.profile === variants[0]);
        if (!result || item.level !== state.level || state.status !== 'running') break;
        state = advanceLane(state, result, limit);
        const record = { ...result, seed: item.seed, level: item.level, stageId: item.stageId, bossId: item.bossId,
          banned: item.banned, input: item.input, route: variants[0], inherited: true, next: state };
        history.push(record);
        trainOne(model, record, variants);
      }
    }
    const source = old?.fromBuilds ?? fromBuilds;
    const objective = stacking ? 'stack' : 'clear';
    const start = old?.start ?? state;
    const save = () => writeAtomically(checkpoint, JSON.stringify({ profile, objective, seed, limit, fromBuilds: source, start, state, model, history }));
    save();
    console.log(JSON.stringify({ profile, event: 'start', matches: history.length, ...state }));
    for (let i = 0; state.status === 'running' && (games == null || i < games); i++) {
      const attempt = history.filter(x => !x.inherited).length;
      const matchSeed = seed + attempt;
      const label = `builds-${seed}-${profile}-${matchSeed}`;
      const variant = attempt < variants.length ? variants[attempt] :
        attempt % 6 === 0 ? variants[Math.floor(attempt / 6) % variants.length] : profile;
      const openingDir = join(dir, 'openings');
      mkdirSync(openingDir, { recursive: true });
      writeAtomically(modelFile, JSON.stringify({ profile, model }));
      const options = { profile: variant, seed: matchSeed, games: 1, level: state.level, label, jobs: 1,
        openingDir, returnRecords: true, weightsPath: modelFile, stacking };
      let result;
      try {
        [result] = await run(options);
      } catch (error) {
        console.error(`${profile} ${matchSeed} 模拟重试: ${error.message}`);
        [result] = await run(options);
      }
      const opening = read(join(openingDir, `${matchSeed}.json`));
      if (!variants.includes(opening.route) || opening.seed !== matchSeed || opening.level !== state.level ||
          opening.stageId !== result.stageId || opening.bossId !== result.bossId) throw new Error(`${profile} 出现不一致的对局记录。`);
      const next = advanceLane(state, result, limit);
      const formationBonus = formationReward(result, opening.possible);
      const layerScore = stackTrainingReward(result, opening.possible);
      const promotions = promotionTrainingReward(result, opening.coreCards ?? []);
      const record = { seed: matchSeed, level: state.level, stageId: result.stageId, bossId: result.bossId, input: opening.input,
        banned: opening.banned, possible: opening.possible, route: opening.route, strategy: result.players[0]?.band,
        victory: result.victory, lp: result.lpLeft, rounds: result.roundsPassed, hidden: result.hidden, hiddenBonus: hiddenBonus(result),
        formationBonus, layerScore, promotions,
        reward: matchReward(result) + formationBonus + promotions.reward + (stacking ? layerScore.reward : 0),
        roundLayers: result.roundLayers, next };
      history.push(record);
      for (let epoch = 0; epoch < 4; epoch++) {
        for (const example of history.slice(-24)) trainOne(model, example, variants);
      }
      const changed = state.level !== next.level || state.best !== next.best || next.status !== 'running';
      state = next;
      save();
      if (changed || (attempt + 1) % 5 === 0) {
        console.log(JSON.stringify({ profile, event: 'progress', matches: history.length, matchSeed, route: record.route, won: record.victory, ...state }));
      }
    }
    writeAtomically(modelFile, JSON.stringify({ profile, model }, null, 2) + '\n');
    return { profile, ...state, matches: history.length };
  }
  const lanes = includeStacks ? { ...buildLanes, ...stackLanes } : buildLanes;
  const selected = Object.entries(lanes).filter(([profile]) => !onlyBuild || normalLane(profile) === onlyBuild + '-lane');
  if (!selected.length) throw new Error(`没有与 ${onlyBuild} 对应的训练打法。`);
  const all = await Promise.allSettled(selected.map(([profile, variants]) => lane(profile, variants)));
  const failures = all.filter(x => x.status === 'rejected');
  if (failures.length) throw new Error(failures.map(x => x.reason.message).join('\n'));
  return all.map(x => x.value);
}
