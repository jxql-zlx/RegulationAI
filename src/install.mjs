import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const revision = 'v0.4.2';
const packageVersion = revision.slice(1);
export const upstream = `https://codeload.github.com/sganggs/Stronghold-Protocol/zip/refs/tags/${revision}`;
export const upstreamFolder = `Stronghold-Protocol-${packageVersion}`;
export const regulationVersion = 'act3autochess@V3_1_1';
const oldRules = 'act3autochess@V3_1';
const importLine = "import { REGULATION_LOCAL_AI } from './regulation-local.mjs';";
const registryTail = 'IOLETA_BOT, ADAPTIVE_BOT, IOLETA_ADAPTIVE_BOT]);';
const previousTail = 'IOLETA_BOT, ADAPTIVE_BOT, IOLETA_ADAPTIVE_BOT, REGULATION_LOCAL_AI]);';
const trioTail = 'IOLETA_BOT, ADAPTIVE_BOT, IOLETA_ADAPTIVE_BOT, REGULATION_LOCAL_AI, REGULATION_VISION_AI, REGULATION_VICTORIA_AI, REGULATION_RAID_AI]);';
const installedTail = trioTail.replace(']);', ', REGULATION_EGIR_AI]);');
const coopImports = [
  "import { REGULATION_LOCAL_AI as REGULATION_VISION_AI } from './regulation-local.mjs?id=regulation-vision&profile=dur-nar-courtyard&courtyard=archetto&stack=layers';",
  "import { REGULATION_LOCAL_AI as REGULATION_VICTORIA_AI } from './regulation-local.mjs?id=regulation-victoria&profile=stalwart-victoria';",
  "import { REGULATION_LOCAL_AI as REGULATION_RAID_AI } from './regulation-local.mjs?id=regulation-raid&profile=raid-kazimierz';",
  "import { REGULATION_LOCAL_AI as REGULATION_EGIR_AI } from './regulation-local.mjs?id=regulation-egir&profile=quintus-egir';",
];
const originalTrace = "'./ai/layer-trace.mjs'";
const installedTrace = "'./ai/regulation-layer-trace.mjs'";
export const layerBench = 'tools/regulation-botbench.mjs';

export function verifyHost(host, requested) {
  const manifest = join(host, 'package.json');
  if (!existsSync(manifest)) throw new Error(`找不到模拟器源码 ${host}。请先执行 node cli.mjs setup。`);
  const { name, version } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (name !== 'stronghold-protocol-alliance' || ![packageVersion, '0.4.0'].includes(version)) {
    throw new Error(`需要 Stronghold-Protocol ${revision}，实际检测到 ${name} ${version}。`);
  }
  const rules = requested ?? (version === '0.4.0' ? oldRules : regulationVersion);
  if (![oldRules, regulationVersion].includes(rules)) throw new Error(`不支持的规程版本 ${rules}。`);
  const folder = rules === oldRules ? 'act3autochess-v3_1' : 'act3autochess-v3_1_1';
  const dataFile = join(host, 'data', 'versions', folder, 'config.json');
  if (!existsSync(dataFile)) throw new Error(`模拟器缺少 ${rules} 数据。`);
  const config = JSON.parse(readFileSync(dataFile, 'utf8'));
  if (config.version?.id !== rules || !config.modes?.mode_single_20) {
    throw new Error('模拟器缺少规程·序列Ⅰ或规程 20 数据。');
  }
  return rules;
}

export function registerStrategy(source) {
  if (source.includes(importLine) && source.includes(installedTail) && coopImports.every(line => source.includes(line))) return source;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  if (source.includes(importLine) && source.split(trioTail).length === 2 &&
      coopImports.slice(0, 3).every(line => source.includes(line)) && !source.includes(coopImports[3])) {
    return source.replace(coopImports[2], coopImports.slice(2).join(newline)).replace(trioTail, installedTail);
  }
  if (source.includes(importLine) && source.split(previousTail).length === 2 && !coopImports.some(line => source.includes(line))) {
    return source.replace(importLine, [importLine, ...coopImports].join(newline)).replace(previousTail, installedTail);
  }
  if (source.includes(importLine) || source.includes(installedTail) || source.split(registryTail).length !== 2) {
    throw new Error('策略注册文件与受支持的上游版本不匹配。请使用原始版本源码。');
  }
  return [importLine, ...coopImports, source.replace(registryTail, installedTail)].join(newline);
}

// Skip the host's random roster fill only for explicitly empty bot selections.
export function registerFixedDiy(source) {
  const anchor = '  _diyChoice(ps) {';
  const guard = '    if (ps.isBot && ps._regulationFixedDiy && !Object.keys(ps.diy).length) return [];';
  if (source.includes(guard)) return source;
  if (source.split(anchor).length !== 2) throw new Error('Unsupported host DIY selection');
  return source.replace(anchor, anchor + (source.includes('\r\n') ? '\r\n' : '\n') + guard);
}

// Capture one common snapshot after all prep grants and before the first
// scheduled action. Settlement already knows the uncapped survivor counts.
export function registerCoopReview(source, phase) {
  const hooks = phase === 'prep' ? [
    ['    const secs = this.soloUntimed ? null : this.gd.prepTime(this.round);', '    this._regulationTeam?.prepare();'],
    ['    for (const ps of alive) ps.endPrep();', '    this._regulationTeam?.endPrep();'],
  ] : [['    this.fields = [];', '    this._regulationTeam?.settle(plan, survivors);']];
  for (const [anchor, hook] of hooks) {
    const installed = hook + (source.includes('\r\n') ? '\r\n' : '\n') + anchor;
    if (source.includes(installed)) continue;
    if (source.split(anchor).length !== 2) throw new Error('Unsupported coop hook in ' + phase);
    source = source.replace(anchor, installed);
  }
  return source;
}

export function installStrategy(host, rules) {
  verifyHost(host, rules);
  const match = join(host, 'server', 'match');
  const registry = join(match, 'botStrategies.js');
  const original = readFileSync(registry, 'utf8');
  const registered = registerStrategy(original);
  const reviews = ['prep', 'settle'].map(phase => {
    const path = join(match, 'match', phase + '.js');
    return [path, Buffer.from(registerCoopReview(readFileSync(path, 'utf8'), phase))];
  });
  for (const name of ['regulation-local.mjs', 'alpha-encore.mjs', 'alpha-placement.mjs', 'coop-roles.mjs', 'regulation-policy.mjs', 'regulation-trace.mjs', 'dachou-model.mjs',
    'coop-review.mjs', 'terrain.mjs', 'dachou-strategy.mjs', 'build-formations.mjs', 'formation-rules.mjs', 'formation-support.mjs', 'gravel-formation.mjs',
    'guide-training.mjs', 'mech-opening.mjs', 'specialist-builds.mjs', 'egir-formation.mjs', 'victoria.mjs']) {
    const content = readFileSync(new URL(name, import.meta.url));
    installFile(join(match, name), content);
  }
  const phases = join(match, 'match', 'phases.js');
  for (const [path, content] of reviews) installFile(path, content);
  installFile(phases, Buffer.from(registerFixedDiy(readFileSync(phases, 'utf8'))));
  const bot = join(match, 'bot.js');
  installFile(bot, Buffer.from(registerFormation(readFileSync(bot, 'utf8'))));
  const scout = join(host, 'tools', 'ai', 'mech-scout.mjs');
  if (existsSync(join(host, 'tools', 'ai'))) {
    installFile(scout, readFileSync(new URL('./mech-scout.mjs', import.meta.url)));
  }
  const choices = join(match, 'choices.js');
  const draft = readFileSync(choices, 'utf8');
  const draftAnchor = '\nfunction bountyDraftCards(';
  const draftExport = '\nexport function bountyDraftCards(';
  if (!draft.includes(draftExport) && draft.split(draftAnchor).length !== 2) throw new Error('模拟器悬赏接口与受支持的上游版本不匹配。');
  installFile(choices, Buffer.from(draft.replace(draftAnchor, draftExport)));
  const advisor = join(match, 'aiPlan.js');
  const anchor = '  if (!gd.chess(id) || gd.isGolden(id) || ownsElite(m, ps, id)) return false;';
  const copy = '  if (!gd.chess(id) || gd.isGolden(id) || (ownsElite(m, ps, id) && !ps._regulationWantsCopy?.(id))) return false;';
  const advice = readFileSync(advisor, 'utf8');
  if (!advice.includes(copy) && advice.split(anchor).length !== 2) throw new Error('模拟器抓同名牌接口与受支持的上游版本不匹配。');
  installFile(advisor, Buffer.from(advice.replace(anchor, copy)));
  const rehearsal = join(host, 'server', 'sim', 'rehearsal.js');
  installFile(rehearsal, Buffer.from(registerStackRehearsal(readFileSync(rehearsal, 'utf8'))));
  const basics = join(match, 'player', 'basics.js');
  const limit = 'return Math.min(this._regulationDeployCap ?? Infinity, Math.max(1, this.gd.deployCap + this.deployCapBonus, this.deployCapMin));';
  const originalCap = 'return Math.max(1, this.gd.deployCap + this.deployCapBonus, this.deployCapMin);';
  const caps = readFileSync(basics, 'utf8');
  if (!caps.includes(limit) && caps.split(originalCap).length !== 2) throw new Error('模拟器人数上限接口与受支持的上游版本不匹配。');
  installFile(basics, Buffer.from(caps.replace(originalCap, limit)));
  if (registered !== original) writeAtomically(registry, registered);
}

export function registerFormation(source) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const arrangeOptions = 'candidatePlans = null, adaptive = false, finalCandidates = null } = {}) {';
  const rehearsal = '  if ((defer || adaptive) && plans.length > 1) {';
  const proposals = [
    '  if (final && finalCandidates && m.botRehearsal > 0 && plans.length) {',
    '    const proposed = yield* finalCandidates(m, ps, chosen, plans[0]);',
    '    plans = distinctPlans([plans[0], ...proposed, ...plans.slice(1)]);',
    '  }',
  ];
  const previousPlans = [...proposals, rehearsal].join(newline);
  const patches = [
    ['export function itemTarget(m, ps, item, ctx = context(m, ps), usePlan = true) {', [
      'export function itemTarget(m, ps, item, ctx = context(m, ps), usePlan = true) {',
      '  const regulationTarget = ps._regulationItemTarget?.(item);',
      '  if (regulationTarget !== undefined) return regulationTarget;',
    ].join(newline)],
    ['function pagerCarrier(m, ps, h) {', [
      'function pagerCarrier(m, ps, h) {',
      '  if (ps._regulationPager) return ps._regulationPager();',
    ].join(newline)],
    [/  const all = ps\.allChess\(\);(?=\r?\n  const cap = Math\.min\(ps\.deployCap, all\.length\);)/,
      '  const all = ps._regulationLineupPool?.(ps.allChess()) ?? ps.allChess();'],
    ['const main = planMain(m, ps) ?? bandMain(m, ps);',
      'const main = ps._regulationFocus ?? planMain(m, ps) ?? bandMain(m, ps);'],
    [/  let v = 0;(?=\r?\n  for \(const p of set\) v \+= unitBase\(m, p, ctx\);)/,
      '  let v = ps._regulationLineupBonus?.(bonds, set) ?? 0;'],
    [source.includes(arrangeOptions) ? arrangeOptions : 'candidatePlans = null, adaptive = false } = {}) {',
      'candidatePlans = null, adaptive = false, finalCandidates = null, constrainPlans = null } = {}) {'],
    ['\nfunction* applyPlanSteps(m, ps, chosen, target) {',
      '\nexport function* applyPlanSteps(m, ps, chosen, target) {'],
    ['function positionValue(m, ps, view, W, final, dm = null) {', [
      'export function regulationPositionValue(m, ps, plan, pieces, weight) {',
      '  return positionValue(m, ps, planView(plan, pieces), weight, !m.wave);',
      '}',
      'function positionValue(m, ps, view, W, final, dm = null) {',
    ].join(source.includes('\r\n') ? '\r\n' : '\n')],
    [source.includes(previousPlans) ? previousPlans : rehearsal, [...proposals,
      '  if (final && constrainPlans) plans = distinctPlans(constrainPlans(m, ps, rehChosen, plans));', rehearsal].join(newline)],
    ['    yield* applyPlanSteps(m, ps, !defer && job ? rehChosen : chosen, !defer && job ? job.best : plans[0]);',
      '    yield* applyPlanSteps(m, ps, rehChosen, !defer && job ? job.best : plans[0]);'],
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
    ['  const leadTiles = new Set();', '  const leadTiles = new Set(), leadCenters = [];'],
    ['      if (body && a.selfBound) {', [
      '      if (body && a.selfBound) {',
      '        leadCenters.push(toBoard(rt.start));',
    ].join(source.includes('\r\n') ? '\r\n' : '\n')],
    ['{ tiles: leadTiles, strike: strikeTiles.size ? strikeTiles : null }',
      '{ tiles: leadTiles, centers: leadCenters, strike: strikeTiles.size ? strikeTiles : null }'],
    [['  const job = {', '    chosen, plans, inputs, cap: ticks'].join(newline), [
      '  const stackFactories = ps._regulationPreviewLayerValue ? factories.map(factory => () => {',
      '    const battle = factory();',
      '    if (battle) battle._regulationPreviewLayerValue = ps._regulationPreviewLayerValue;',
      '    return battle;',
      '  }) : factories;',
      '  const job = {',
      '    chosen, plans, inputs, cap: ticks',
    ].join(newline)],
    ['new RehearsalRun(factories, ps.playerId, ticks, limits || {})',
      'new RehearsalRun(stackFactories, ps.playerId, ticks, limits || {})'],
    ['        const merges = ps.completesChessMerge(s.id);', [
      '        if (ps._regulationShopChess && !ps._regulationShopChess(s.id)) return;',
      '        const merges = ps.completesChessMerge(s.id);',
    ].join(newline)],
    ['        sc = buyScore(m, ps, s.id, ctx) - price;',
      "        sc = buyScore(m, ps, s.id, ctx) - price + (ps._regulationCorePriority?.(s.id) ?? 0) * 4 + (ps._regulationCorePriority && merges && ps.bandId === 'band_bonus' ? 5 : 0);"],
    ["      if (s.kind === 'chess' && !policy) {", [
      "      if (s.kind === 'chess' && ps._regulationCorePriority && (offer.source === 'merge' || offer.source === 'command')) {",
      '        sc += ps._regulationCorePriority(s.id) * 12;',
      '      }',
      "      if (s.kind === 'chess' && !policy) {",
    ].join(newline)],
    ['{ delegate, pooled, limits, candidateLimit: (adaptive ? 8 : m.botRehearsal) + extra + more, maxCandidates: Math.min(REHEARSAL_MAX_CANDIDATES, 8 + more) }',
      '{ delegate: delegate && !ps._regulationPreviewLayerValue, pooled: pooled && !ps._regulationPreviewLayerValue, limits: ps._regulationPreviewLayerValue ? { stage: 6 } : limits, candidateLimit: ps._regulationPreviewLayerValue ? 6 : (adaptive ? 8 : m.botRehearsal) + extra + more, maxCandidates: Math.min(REHEARSAL_MAX_CANDIDATES, 8 + more) }'],
  ];
  for (const [anchor, replacement] of patches) {
    if (source.includes(replacement)) continue;
    if (source.split(anchor).length !== 2) throw new Error('模拟器站位接口与受支持的上游版本不匹配。');
    source = source.replace(anchor, replacement);
  }
  return source;
}

export function registerStackRehearsal(source) {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const patches = [
    ['if (bossField(battle)) return true;', 'if (battle?._regulationPreviewLayerValue || bossField(battle)) return true;'],
    ['    if (bossField(battle) && this.leaks < Infinity && (boss > 0 || this.boss > 0)) {', [
      '    if (battle._regulationPreviewLayerValue) {',
      '      const layers = battle._regulationPreviewLayerValue(pp);',
      '      if (layers < this.gain || (layers === this.gain && (boss < this.boss || (boss === this.boss && score <= this.score)))) return false;',
      '      Object.assign(this, { gain: layers, boss, leaks, score, index: candidateIndex });',
      '      return true;',
      '    }',
      '    if (bossField(battle) && this.leaks < Infinity && (boss > 0 || this.boss > 0)) {',
    ].join(newline)],
  ];
  for (const [anchor, replacement] of patches) {
    if (source.includes(replacement)) continue;
    if (source.split(anchor).length !== 2) throw new Error('模拟器预演评分接口与受支持的上游版本不匹配。');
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
  const items = join(host, 'server', 'sim', 'content', 'items', 'battle.js');
  installFile(items, Buffer.from(registerScopeTrace(readFileSync(items, 'utf8'))));
}

export function registerScopeTrace(source) {
  const anchor = '      if (hypot(c.target.x - u.x, c.target.y - u.y) >= r - 1e-6) c.dmg.mul *= sc;';
  const replacement = [
    '      if (hypot(c.target.x - u.x, c.target.y - u.y) >= r - 1e-6) {',
    '        c.dmg.mul *= sc;',
    '        battle._regulationScopeHit?.(c.dmg, sc);',
    '      }',
  ].join(source.includes('\r\n') ? '\r\n' : '\n');
  if (source.includes(replacement)) return source;
  if (source.split(anchor).length !== 2) throw new Error('模拟器狙击镜接口与受支持的上游版本不匹配。');
  return source.replace(anchor, replacement);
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
    throw new Error('模拟器基准工具的叠层接口与受支持的上游版本不匹配。');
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
