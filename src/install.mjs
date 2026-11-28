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
  for (const name of ['regulation-local.mjs', 'regulation-policy.mjs', 'regulation-trace.mjs', 'dachou-model.mjs', 'dachou-strategy.mjs']) {
    const content = readFileSync(new URL(name, import.meta.url));
    const destination = join(match, name);
    if (!existsSync(destination) || !content.equals(readFileSync(destination))) {
      writeAtomically(destination, content);
    }
  }
  if (registered !== original) writeAtomically(registry, registered);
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
