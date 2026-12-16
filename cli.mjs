import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chooseProfile, summarize } from './src/evaluate.mjs';
import { installLayerTrace, installStrategy, layerBench, upstream, upstreamFolder, verifyHost, writeAtomically } from './src/install.mjs';
import { summarizeRoundLayers } from './src/round-layers.mjs';
import { profiles } from './src/regulation-policy.mjs';
import { coopStrategies, encoreCoopStrategies } from './src/specialist-builds.mjs';
import { archivedProfile, dachouProfiles, needsModel } from './src/dachou-model.mjs';
import { trainBuilds } from './src/train-builds.mjs';

const project = fileURLToPath(new URL('.', import.meta.url));
const runtime = join(project, 'runtime');
const storedSelection = join(project, 'selected-profile.json');
const bot = 'regulation-local';
const commands = ['setup', 'play', 'tune', 'train-builds', 'serve'];
const profileNames = [...Object.keys(profiles), ...dachouProfiles.filter(name => !archivedProfile(name))];
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string' }, version: { type: 'string' }, results: { type: 'string' }, level: { type: 'string' }, seed: { type: 'string' }, games: { type: 'string' },
    jobs: { type: 'string' }, profile: { type: 'string' }, candidates: { type: 'string' },
    port: { type: 'string' }, trace: { type: 'boolean' }, resume: { type: 'boolean' }, model: { type: 'string' },
    'from-seed': { type: 'string' }, 'from-builds': { type: 'string' },
    stall: { type: 'string' }, 'stall-mode': { type: 'string' }, help: { type: 'boolean' },
    'stack-lanes': { type: 'boolean' }, 'stack-policy': { type: 'boolean' }, 'hybrid-policy': { type: 'boolean' },
    'fixed-level': { type: 'boolean' },
    'coop-lineup': { type: 'boolean' }, 'encore-coop': { type: 'boolean' }, 'only-build': { type: 'string' }, 'courtyard-core': { type: 'string' },
    'round-three-slot': { type: 'string' }, 'opening-bounty': { type: 'boolean' },
  },
});
const command = positionals[0];
const host = resolve(values.host ?? join(runtime, upstreamFolder));
const resultFolder = resolve(values.results ?? join(project, 'results'));
let regulationVersion;

function integer(key, fallback, min, max) {
  const n = Number(values[key] ?? fallback);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`--${key} 必须介于 ${min} 和 ${max}。`);
  return n;
}

function execute(program, args, { cwd = host, env = process.env, shell = false, quiet = false } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(program, args, { cwd, env, shell, stdio: quiet ? ['ignore', 'ignore', 'inherit'] : 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code, signal) => code === 0 ? resolveRun() : reject(new Error(`${program} 退出 ${code ?? signal}`)));
  });
}

function runNpm(args) {
  return execute(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { shell: process.platform === 'win32' });
}

async function setup() {
  if (!values.host && !existsSync(join(host, 'package.json'))) {
    mkdirSync(runtime, { recursive: true });
    const zip = join(runtime, 'upstream.zip');
    const response = await fetch(upstream, { signal: AbortSignal.timeout(240_000) });
    if (!response.ok || !response.body) throw new Error(`下载上游源码失败 HTTP ${response.status}`);
    await pipeline(response.body, createWriteStream(zip));
    await execute('tar', ['-xf', zip, '-C', runtime], { cwd: runtime });
  }
  installStrategy(host, values.version);
  if (existsSync(join(host, 'public', 'index.html'))) {
    await runNpm(['install', '--omit=dev', '--ignore-scripts', '--package-lock=false', '--no-audit', '--no-fund']);
    await runNpm(['run', 'vendor']);
  }
  console.log(`已部署 AI 到 ${host}`);
}

function getProfile() {
  const saved = existsSync(storedSelection) ? JSON.parse(readFileSync(storedSelection, 'utf8')).profile : 'draft';
  const profile = values.profile ?? saved;
  if (!profileNames.includes(profile)) throw new Error(`没有这个策略 ${profile}。可用 ${profileNames.join('、')}。`);
  return profile;
}

function modelPath(profile, explicit) {
  if (!needsModel(profile)) return '';
  const path = explicit ?? values.model;
  if (!path || !existsSync(resolve(path))) throw new Error('使用学习策略时请通过 --model 指定本地模型 JSON。');
  return resolve(path);
}

async function benchmark({ profile, seed, games, level, label, jobs, trace = false, returnRecords = false, openingDir = '',
  weightsPath, stacking = false, hybrid = false, roundThreeSlot, openingBounty = false }) {
  if (!existsSync(join(host, 'tools', 'botbench.mjs'))) throw new Error('模拟器缺少 tools/botbench.mjs，请使用源码包。');
  const config = `solo:mode_single_${level}`;
  mkdirSync(resultFolder, { recursive: true });
  const output = join(resultFolder, `${label}.json`);
  const temporary = `${output}.${process.pid}.tmp`;
  const traceOutput = join(resultFolder, `${label}.trace.jsonl`);
  const traceTemporary = `${traceOutput}.${process.pid}.tmp`;
  const strategy = profile === 'legacy' ? profile : bot;
  const env = { ...process.env, REGULATION_AI_PROFILE: profile === 'legacy' ? 'draft' : profile,
    REGULATION_AI_TRACE: trace ? traceTemporary : '', REGULATION_DACHOU_OPENINGS: openingDir,
    REGULATION_DACHOU_MODEL: modelPath(profile, weightsPath), REGULATION_STACK_POLICY: stacking ? 'layers' : hybrid ? 'hybrid' : '',
    REGULATION_OPENING_BOUNTY: openingBounty ? '1' : '', REGULATION_COURTYARD_CORE: values['courtyard-core'] ?? '' };
  if (roundThreeSlot !== undefined) env.REGULATION_ROUND_THREE_SLOT = String(roundThreeSlot);
  try {
    await execute(process.execPath, [layerBench, '--version', regulationVersion, '--configs', config,
      '--bot', strategy, '--seed', String(seed), '--seeds', String(games), '--jobs', String(jobs), '--json', temporary, '--quiet', '--layers'],
    { env, quiet: true });
    const records = JSON.parse(readFileSync(temporary, 'utf8'));
    const result = summarize(records, games);
    if (Object.keys(result).length !== 1 || !result[config] || records.some((record, index) =>
      record.version !== regulationVersion || record.seed !== seed + index || record.botStrategy !== strategy)) {
      throw new Error(`模拟结果未使用预期的规则、种子或策略 ${label}`);
    }
    for (const record of records) {
      record.roundLayers = summarizeRoundLayers(record);
      if (!trace) delete record.layerTrace;
    }
    writeAtomically(temporary, JSON.stringify(records));
    if (trace) renameSync(traceTemporary, traceOutput);
    renameSync(temporary, output);
    if (!returnRecords) console.log(JSON.stringify({ profile, seed, level, ...result[config] }));
    return returnRecords ? records : result;
  } finally {
    rmSync(temporary, { force: true });
    rmSync(traceTemporary, { force: true });
  }
}

async function tune(options) {
  const { seed, games, level } = options;
  const requested = values.candidates?.split(',') ?? Object.keys(profiles);
  if (new Set(requested).size !== requested.length || requested.some(name => !Object.hasOwn(profiles, name))) {
    throw new Error(`--candidates 请使用不重复的策略名 ${Object.keys(profiles).join('、')}。`);
  }
  const runId = `tune-${level}-${seed}-${games}`;
  const candidates = {};
  for (const profile of ['legacy', ...requested]) {
    candidates[profile] = await benchmark({ ...options, profile, label: `${runId}-train-${profile}` });
  }
  const profile = chooseProfile(Object.fromEntries(requested.map(name => [name, candidates[name]])), level);
  const holdoutSeed = seed + games + 1000;
  const holdout = {};
  for (const name of ['legacy', profile]) {
    holdout[name] = await benchmark({ ...options, profile: name, seed: holdoutSeed, label: `${runId}-holdout-${name}` });
  }
  const report = { version: regulationVersion, level, games, seed, holdoutSeed, profile, candidates, holdout };
  writeAtomically(storedSelection, JSON.stringify(report, null, 2) + '\n');
  console.log(`已保存策略 ${profile}，难度 ${level}，每组 ${games} 个种子。`);
}

async function main() {
  if (values.help || !command || !commands.includes(command) || positionals.length !== 1) {
    console.log(`node cli.mjs <${commands.join('|')}> [--host 模拟器源码目录] [--level 1–20] [--games N] [--seed N] [--jobs N] [--profile ${profileNames.join('|')}] [--model 文件] [--resume] [--from-seed N | --from-builds N] [--version 规则] [--results 目录] [--stall N] [--stall-mode best-clear|adjacent-levels] [--fixed-level] [--stack-lanes] [--only-build 打法] [--courtyard-core archetto|heyak] [--stack-policy | --hybrid-policy] [--opening-bounty] [--round-three-slot N] [--candidates 策略1,策略2] [--port 3000] [--coop-lineup] [--trace]`);
    if (command && !values.help) process.exitCode = 1;
    return;
  }
  if (values['encore-coop'] && (command !== 'serve' || values['coop-lineup'] || values.profile && values.profile !== 'encore')) {
    throw new Error('--encore-coop 只用于 serve，不能与 --coop-lineup 或其他打法混用');
  }
  if (values['coop-lineup'] && command !== 'serve') throw new Error('--coop-lineup 只支持 serve。');
  if (values['courtyard-core'] && !['archetto', 'heyak'].includes(values['courtyard-core'])) {
    throw new Error('--courtyard-core 必须为 archetto 或 heyak。');
  }
  if (values['courtyard-core'] && !['play', 'serve'].includes(command)) {
    throw new Error('--courtyard-core 只支持 play 和 serve。');
  }
  if (values['fixed-level'] && command !== 'train-builds') throw new Error('--fixed-level 只支持 train-builds。');
  if (command === 'setup') return setup();
  if (values['stack-policy'] && values['hybrid-policy']) throw new Error('请在叠层优先和混合打法中选择一种。');
  installStrategy(host, values.version);
  regulationVersion = verifyHost(host, values.version);
  if (command === 'serve') {
    if (!existsSync(join(host, 'public', 'index.html'))) throw new Error('网页需要完整的模拟器源码或整合包。');
    const port = integer('port', 3000, 1, 65535);
    const lineup = values['encore-coop'] ? encoreCoopStrategies : values['coop-lineup'] ? coopStrategies : null;
    const profile = values['encore-coop'] ? 'encore' : getProfile();
    if (values['courtyard-core'] && !profile.startsWith('dur-nar-courtyard')) {
      throw new Error('--courtyard-core 需要坚雷四合院策略。');
    }
    const env = { ...process.env, HOST: '127.0.0.1', PORT: String(port), SP_BOT_STRATEGY: bot,
      SP_BOT_STRATEGY_SEATS: lineup ? lineup.map((id, seat) => `${seat}:${id}`).join(',') : '',
      SP_VERSIONS: regulationVersion, SP_VERSION_DEFAULT: regulationVersion,
      REGULATION_AI_PROFILE: profile, REGULATION_AI_TRACE: '', REGULATION_DACHOU_OPENINGS: '', REGULATION_DACHOU_MODEL: modelPath(profile),
      REGULATION_COURTYARD_CORE: values['courtyard-core'] ?? '', REGULATION_STACK_POLICY: values['stack-policy'] ? 'layers' : values['hybrid-policy'] ? 'hybrid' : '' };
    return execute(process.execPath, ['server/index.js'], { env });
  }
  const level = integer('level', command === 'train-builds' ? 1 : 5, 1, 20);
  const seed = integer('seed', 7300, 1, 2 ** 31 - 100_000);
  const games = integer('games', values['fixed-level'] ? 20 : command === 'tune' ? 8 : 1, 1, 1000);
  const jobs = integer('jobs', 2, 1, 4);
  const options = { level, seed, games, jobs };
  const lastSeed = command === 'tune' ? seed + 2 * games + 999 : seed + games - 1;
  if ((command === 'tune' && seed <= 200019 && lastSeed >= 200000) ||
      (command === 'train-builds' && seed >= 200000 && seed <= 200019)) {
    throw new Error('200000–200019 保留给独立评估。');
  }
  if (values.trace && (command !== 'play' || games !== 1)) throw new Error('--trace 只支持 play --games 1。');
  installLayerTrace(host);
  if (command === 'train-builds') {
    const fromSeed = values['from-seed'] === undefined ? undefined : integer('from-seed', 0, 1, 2 ** 31 - 100_000);
    const fromBuilds = values['from-builds'] === undefined ? undefined : integer('from-builds', 0, 1, 2 ** 31 - 100_000);
    const stallMode = values['stall-mode'] ?? 'best-clear';
    if (!['best-clear', 'adjacent-levels'].includes(stallMode)) throw new Error('--stall-mode 必须是 best-clear 或 adjacent-levels。');
    const fixedLevel = values['fixed-level'] ? level : null;
    const training = await trainBuilds({ ...options, games: fixedLevel === null && values.games === undefined ? null : games,
      fixedLevel, excludeArchived: true,
      limit: integer('stall', stallMode === 'adjacent-levels' ? 20 : 15, 1, 1000), stallMode, fromSeed, fromBuilds,
      results: resultFolder, run: benchmark, resume: values.resume,
      includeStacks: values['stack-lanes'], onlyBuild: values['only-build'] });
    const { journal } = await import('./src/training-journal.mjs');
    const counts = training.map(x => x.profile + ' ' + x.matches + ' 局').join('，');
    await journal({ title: '开局模型训练，种子 ' + seed, details: counts + '。输出 ' + resultFolder,
      next: counts + '。在 ' + resultFolder + ' 核对权重后做独立评测。' });
    console.log(JSON.stringify(training));
    return;
  }
  if (command === 'tune') return tune(options);
  const profile = getProfile();
  if (values['courtyard-core'] && !profile.startsWith('dur-nar-courtyard')) {
    throw new Error('--courtyard-core 需要坚雷四合院策略。');
  }
  const stacking = Boolean(values['stack-policy']);
  const hybrid = Boolean(values['hybrid-policy']);
  const roundThreeSlot = values['round-three-slot'] === undefined ? undefined : integer('round-three-slot', undefined, 0, 15);
  const openingBounty = Boolean(values['opening-bounty']);
  const crossLabel = values['courtyard-core'] ? `-cross-${values['courtyard-core']}` : '';
  const draftLabel = (openingBounty ? '-opening-bounty' : '') + (roundThreeSlot === undefined ? '' : `-r3-${roundThreeSlot}`);
  await benchmark({ ...options, jobs: values.trace ? 1 : jobs, trace: values.trace, profile, stacking, hybrid, roundThreeSlot, openingBounty,
    label: `play-${level}-${seed}-${games}-${profile}${stacking ? '-stack-policy' : hybrid ? '-hybrid-policy' : ''}${draftLabel}${crossLabel}` });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
