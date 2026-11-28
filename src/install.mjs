import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const revision = 'v0.4.0';
const packageVersion = revision.slice(1);
export const upstream = `https://codeload.github.com/sganggs/Stronghold-Protocol/zip/refs/tags/${revision}`;
export const upstreamFolder = `Stronghold-Protocol-${packageVersion}`;
export const regulationVersion = 'act3autochess@V3_1';
const importLine = "import { REGULATION_LOCAL_AI } from './regulation-local.mjs';";
const registryTail = 'IOLETA_BOT, ADAPTIVE_BOT, IOLETA_ADAPTIVE_BOT]);';
const installedTail = 'IOLETA_BOT, ADAPTIVE_BOT, IOLETA_ADAPTIVE_BOT, REGULATION_LOCAL_AI]);';
const originalTrace = "'./ai/layer-trace.mjs'";
const installedTrace = "'./ai/regulation-layer-trace.mjs'";
export const layerBench = 'tools/regulation-botbench.mjs';

export function verifyHost(host) {
  const manifest = join(host, 'package.json');
  if (!existsSync(manifest)) throw new Error(`找不到模拟器源码 ${host}。请先执行 node cli.mjs setup。`);
  const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (name !== 'stronghold-protocol-alliance' || version !== packageVersion) {
    throw new Error(`需要 Stronghold-Protocol ${revision}，实际检测到 ${name} ${version}。`);
  }
  const dataFile = join(host, 'data', 'versions', 'act3autochess-v3_1', 'config.json');
  const config = JSON.parse(readFileSync(dataFile, 'utf8'));
  if (config.version?.id !== regulationVersion || !config.modes?.mode_single_20) {
    throw new Error('模拟器缺少规程·序列Ⅰ或规程 20 数据。');
  }
}

export function registerStrategy(source) {
  if (source.includes(importLine) && source.includes(installedTail)) return source;
  if (source.includes(importLine) || source.includes(installedTail) || source.split(registryTail).length !== 2) {
    throw new Error('策略注册文件与 v0.4.0 不匹配。请使用原始版本源码。');
  }
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  return importLine + newline + source.replace(registryTail, installedTail);
}

export function installStrategy(host) {
  verifyHost(host);
  const match = join(host, 'server', 'match');
  const registry = join(match, 'botStrategies.js');
  const original = readFileSync(registry, 'utf8');
  const registered = registerStrategy(original);
  for (const name of ['regulation-local.mjs', 'regulation-policy.mjs', 'regulation-trace.mjs', 'dachou-model.mjs',
    'dachou-strategy.mjs', 'build-formations.mjs', 'formation-rules.mjs', 'formation-support.mjs', 'guide-training.mjs']) {
    const content = readFileSync(new URL(name, import.meta.url));
    installFile(join(match, name), content);
  }
  const bot = join(match, 'bot.js');
  installFile(bot, Buffer.from(registerFormation(readFileSync(bot, 'utf8'))));
  if (registered !== original) writeAtomically(registry, registered);
}

export function registerFormation(source) {
  const patches = [
    ['const main = planMain(m, ps) ?? bandMain(m, ps);',
      'const main = ps._regulationFocus ?? planMain(m, ps) ?? bandMain(m, ps);'],
    [/  let v = 0;(?=\r?\n  for \(const p of set\) v \+= unitBase\(m, p, ctx\);)/,
      '  let v = ps._regulationLineupBonus?.(bonds, set) ?? 0;'],
    ['candidatePlans = null, adaptive = false } = {}) {',
      'candidatePlans = null, adaptive = false, finalCandidates = null } = {}) {'],
    ['function positionValue(m, ps, view, W, final, dm = null) {', [
      'export function regulationPositionValue(m, ps, plan, pieces, weight) {',
      '  return positionValue(m, ps, planView(plan, pieces), weight, !m.wave);',
      '}',
      'function positionValue(m, ps, view, W, final, dm = null) {',
    ].join(source.includes('\r\n') ? '\r\n' : '\n')],
    ['  if ((defer || adaptive) && plans.length > 1) {', [
      '  if (final && finalCandidates && m.botRehearsal > 0 && plans.length) {',
      '    const proposed = yield* finalCandidates(m, ps, chosen, plans[0]);',
      '    plans = distinctPlans([plans[0], ...proposed, ...plans.slice(1)]);',
      '  }',
      '  if ((defer || adaptive) && plans.length > 1) {',
    ].join(source.includes('\r\n') ? '\r\n' : '\n')],
    ['    const limits = adaptive ? { stage: 3, tickBudget: 6 *', [
      '    const preferred = final ? ps._regulationPreferFormation?.(plans, rehChosen) : null;',
      '    if (preferred?.length === 1) {',
      '      yield* applyPlanSteps(m, ps, rehChosen, preferred[0]);',
      '      return null;',
      '    }',
      '    plans = preferred ?? plans;',
      '    const limits = adaptive ? { stage: 3, tickBudget: 6 *',
    ].join(source.includes('\r\n') ? '\r\n' : '\n')],
    ['    for (const X of options) {', [
      '    for (const X of options) {',
      '      if (ps._regulationMorphAllowed && !ps._regulationMorphAllowed(P, morph, X)) continue;',
    ].join(source.includes('\r\n') ? '\r\n' : '\n')],
  ];
  for (const [anchor, replacement] of patches) {
    if (source.includes(replacement)) continue;
    if (source.split(anchor).length !== 2) throw new Error('模拟器站位接口与 v0.4.0 不匹配。');
    source = source.replace(anchor, replacement);
  }
  return source;
}

export function installLayerTrace(host) {
  const bench = join(host, 'tools', 'botbench.mjs');
  const original = readFileSync(bench, 'utf8');
  const patched = registerLayerTrace(original);
  const adapter = join(host, 'tools', 'ai', 'regulation-layer-trace.mjs');
  const content = readFileSync(new URL('./regulation-layer-trace.mjs', import.meta.url));
  installFile(adapter, content);
  installFile(join(host, layerBench), Buffer.from(patched));
}

function installFile(path, content) {
  const isCurrent = () => existsSync(path) && content.equals(readFileSync(path));
  if (isCurrent()) return;
  try {
    writeAtomically(path, content);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EEXIST'].includes(error.code) || !isCurrent()) throw error;
  }
}

export function registerLayerTrace(source) {
  if (source.includes(installedTrace) && !source.includes(originalTrace)) return source;
  if (source.split(originalTrace).length !== 2 || source.includes(installedTrace)) {
    throw new Error('模拟器基准工具的叠层接口与 v0.4.0 不匹配。');
  }
  return source.replace(originalTrace, installedTrace);
}

export function writeAtomically(destination, content) {
  const temporary = `${destination}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, content);
    renameSync(temporary, destination);
  } finally {
    rmSync(temporary, { force: true });
  }
}
