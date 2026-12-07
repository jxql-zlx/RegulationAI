import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { archivedProfile, buildLanes, curriculum, fit, hiddenBonus, initialModel, matchReward, normalLane, scores, stackLanes, validModel } from './dachou-model.mjs';
import { writeAtomically } from './install.mjs';
import { layerRewardFor, promotionTrainingReward, rateLayers, stackTrainingReward } from './layer-reward.mjs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));

export function nextMechOpening(screen, level, startSeed) {
  for (let seed = startSeed; seed < startSeed + 4096; seed++) {
    const opening = screen(level, seed);
    if (opening.eligible) return opening;
  }
  throw new Error(`从种子 ${startSeed} 起检查了 4096 个规程 ${level} 开局，没有符合大丑条件的对局。`);
}

function adjacentLevels(previous, level, limit) {
  let low = level;
  let high = level;
  let start = previous.length;
  while (start > 0 && previous.length - start + 1 < limit) {
    const earlier = previous[start - 1];
    low = Math.min(low, earlier);
    high = Math.max(high, earlier);
    if (high - low > 1) break;
    start--;
  }
  return [...previous.slice(start), level];
}

export function advanceLane(state, result, limit, minLevel = 1, stallMode = 'best-clear', fixedLevel = null) {
  const advanced = curriculum(state, result.victory);
  const improved = result.victory && state.level > state.best;
  const best = improved ? state.level : state.best;
  const stale = improved ? 0 : state.stale + 1;
  if (fixedLevel !== null) return { ...advanced, level: fixedLevel, best, stale, status: 'running' };
  const plateauLevels = stallMode === 'adjacent-levels' ? adjacentLevels(state.plateauLevels ?? [], state.level, limit) : null;
  const stalled = (plateauLevels?.length ?? stale) >= limit;
  return { ...advanced, level: Math.max(minLevel, advanced.level), best, stale,
    ...(plateauLevels && { plateauLevels }), status: best === 20 ? 'cleared' : stalled ? 'stalled' : 'running' };
}

function trainOne(model, example, variants, stacking) {
  const selected = variants.indexOf(example.route);
  const target = scores(model, example.input);
  const oldLayers = example.layerReward ?? (stacking ? example.layerScore?.reward : 0) ?? 0;
  const newLayers = example.layerScore ? layerRewardFor(rateLayers(example.layerScore.counts).raw, example.victory, stacking) : 0;
  target[selected] = example.reward - oldLayers + newLayers;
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

export async function trainBuilds({ level, seed, games, limit, results, run, resume, fromSeed, fromBuilds, fromDachouBuilds,
  stallMode = 'best-clear', includeStacks = false, onlyBuild, excludeArchived = false, screenMechSeed, mechMinimumLevel = 1, fixedLevel = null, jobs = 2 }) {
  if ([fromBuilds, fromDachouBuilds].includes(seed) || (fromSeed !== undefined && (fromBuilds ?? fromDachouBuilds) !== undefined)) {
    throw new Error('续训需使用新种子，并且只指定一个来源。');
  }
  const folder = join(results, `builds-${seed}`);
  mkdirSync(folder, { recursive: true });
  const prior = fromSeed === undefined ? null : read(join(results, `dachou-${fromSeed}`, 'training.json'));
  async function lane(profile, variants) {
    const stacking = Object.hasOwn(stackLanes, profile);
    const filtered = normalLane(profile) === 'dachou-lane' && Boolean(screenMechSeed);
    const minLevel = filtered ? mechMinimumLevel : 1;
    if (fixedLevel !== null && fixedLevel < minLevel) throw new Error(`${profile} 需要规程 ${minLevel} 或以上。`);
    const dir = join(folder, profile);
    mkdirSync(dir, { recursive: true });
    const checkpoint = join(dir, 'checkpoint.json');
    const modelFile = join(dir, 'model.json');
    const old = existsSync(checkpoint) ? read(checkpoint) : null;
    const parentSeed = normalLane(profile) === 'dachou-lane' ? fromDachouBuilds ?? fromBuilds : fromBuilds;
    const parentDir = parentSeed === undefined ? null : join(results, `builds-${parentSeed}`);
    const parentFile = parentDir && join(parentDir, profile, 'checkpoint.json');
    const normalParent = parentDir && join(parentDir, normalLane(profile), 'checkpoint.json');
    const warmStart = !old && stacking && parentFile && !existsSync(parentFile) && existsSync(normalParent);
    const parentPath = warmStart ? normalParent : parentFile;
    const parent = !old && parentPath && existsSync(parentPath) ? read(parentPath) : null;
    if (filtered && (old || parent) && !(old ?? parent).filtered) {
      throw new Error(`${profile} 的旧权重含未筛选对局，请用新种子从合格对局单独训练。`);
    }
    const newLane = ['morph-trio', 'dur-nar-courtyard', 'stalwart-victoria', 'raid-kazimierz']
      .includes(normalLane(profile).replace(/-lane$/, ''));
    if (!old && parentPath && !parent && !newLane) {
      throw new Error(`找不到 ${profile} 的来源检查点。`);
    }
    if (old && !resume) throw new Error(`${profile} 已有训练记录，请用 --resume。`);
    if (old && (old.limit !== limit || (old.stallMode ?? 'best-clear') !== stallMode ||
        (old.fixedLevel ?? null) !== fixedLevel || !validModel(old.model, variants.length))) {
      throw new Error(`${profile} 检查点与本次设置不一致。`);
    }
    if (parent && (parent.profile !== (warmStart ? normalLane(profile) : profile) || !validModel(parent.model, variants.length))) {
      throw new Error(`${profile} 的来源检查点与当前策略不一致。`);
    }
    const model = old?.model ?? parent?.model ?? initialModel(seed, variants.length);
    const history = old?.history ?? (warmStart ? [] : parent?.history.map(record => ({ ...record, inherited: true }))) ?? [];
    let state = old?.state ?? (parent ?
      warmStart ? { level: parent.state.level, wins: parent.state.wins, losses: parent.state.losses, best: 0, stale: 0, status: 'running' } :
        { ...parent.state, stale: 0, plateauLevels: undefined, status: parent.state.best === 20 ? 'cleared' : 'running' } :
      { level: Math.max(minLevel, prior?.startLevel ?? level), wins: 0, losses: 0, best: 0, stale: 0, status: 'running' });
    if (!old && fixedLevel !== null) {
      state = { level: fixedLevel, best: state.best, wins: 0, losses: 0, stale: 0, status: 'running' };
    }
    if (!old && prior && !stacking && !filtered) {
      for (const item of prior.steps) {
        if (fixedLevel !== null && item.level !== fixedLevel) continue;
        const result = item.alternatives.find(x => x.profile === variants[0]);
        if (!result || item.level !== state.level || state.status !== 'running') break;
        state = advanceLane(state, result, limit, minLevel, stallMode, fixedLevel);
        const record = { ...result, seed: item.seed, level: item.level, stageId: item.stageId, bossId: item.bossId,
          banned: item.banned, input: item.input, route: variants[0], inherited: true, next: state };
        history.push(record);
        trainOne(model, record, variants, stacking);
      }
    }
    const source = old?.fromBuilds ?? parentSeed;
    const objective = stacking ? 'stack' : 'clear';
    const start = old?.start ?? state;
    let seedCursor = old?.seedCursor ?? seed;
    const save = () => writeAtomically(checkpoint, JSON.stringify({ profile, objective, seed, limit, stallMode,
      ...(fixedLevel !== null && { fixedLevel }), fromBuilds: source,
      filtered, seedCursor, start, state, model, history }));
    save();
    console.log(JSON.stringify({ profile, event: 'start', matches: history.length, ...state }));
    for (let i = 0; state.status === 'running' && (games == null || i < games); i++) {
      const attempt = history.filter(x => !x.inherited).length;
      let startSeed = filtered ? seedCursor : seed + attempt;
      if (excludeArchived && seed < 200000 && startSeed >= 200000) startSeed += 20;
      const admitted = filtered ? nextMechOpening(screenMechSeed, state.level, startSeed) : null;
      const matchSeed = admitted?.seed ?? startSeed;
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
      if (admitted && (!opening.mech?.eligible || result.players[0]?.band !== 'band_mech' ||
          JSON.stringify(admitted) !== JSON.stringify({ seed: matchSeed, level: state.level,
            stageId: opening.stageId, bossId: opening.bossId, ...opening.mech }))) {
        throw new Error(`种子 ${matchSeed} 的大丑资格和正式模拟不一致。`);
      }
      const next = advanceLane(state, result, limit, minLevel, stallMode, fixedLevel);
      const formationBonus = formationReward(result, opening.possible);
      const layerScore = stackTrainingReward(result, opening.possible);
      const layerReward = layerRewardFor(layerScore.raw, result.victory, stacking);
      const promotions = promotionTrainingReward(result, opening.coreCards ?? []);
      const record = { seed: matchSeed, level: state.level, stageId: result.stageId, bossId: result.bossId, input: opening.input,
        banned: opening.banned, possible: opening.possible, route: opening.route, strategy: result.players[0]?.band,
        victory: result.victory, lp: result.lpLeft, rounds: result.roundsPassed, hidden: result.hidden, hiddenBonus: hiddenBonus(result),
        formationBonus, layerScore, layerReward, promotions,
        reward: matchReward(result) + formationBonus + promotions.reward + layerReward,
        roundLayers: result.roundLayers, roundThree: result.roundThreeDraft,
        mechOpening: admitted, skippedOpenings: matchSeed - startSeed, next };
      history.push(record);
      for (let epoch = 0; epoch < 4; epoch++) {
        for (const example of history.slice(-24)) trainOne(model, example, variants, stacking);
      }
      const changed = state.level !== next.level || state.best !== next.best || next.status !== 'running';
      state = next;
      seedCursor = matchSeed + 1;
      save();
      if (changed || (attempt + 1) % 5 === 0) {
        console.log(JSON.stringify({ profile, event: 'progress', matches: history.length, matchSeed, route: record.route, won: record.victory, ...state }));
      }
    }
    writeAtomically(modelFile, JSON.stringify({ profile, model }, null, 2) + '\n');
    return { profile, ...state, matches: history.length };
  }
  const lanes = includeStacks ? { ...buildLanes, ...stackLanes } : buildLanes;
  const selected = Object.entries(lanes).filter(([profile]) =>
    (!excludeArchived || !archivedProfile(profile)) &&
    (!onlyBuild || normalLane(profile) === onlyBuild + '-lane'));
  if (!selected.length) throw new Error(`没有与 ${onlyBuild} 对应的训练打法。`);
  const all = [];
  for (let start = 0; start < selected.length; start += jobs) {
    const batch = selected.slice(start, start + jobs);
    all.push(...await Promise.allSettled(batch.map(([profile, variants]) => lane(profile, variants))));
  }
  const failures = all.filter(x => x.status === 'rejected');
  if (failures.length) throw new Error(failures.map(x => x.reason.message).join('\n'));
  return all.map(x => x.value);
}
