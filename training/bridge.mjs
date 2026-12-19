import { newCoverScores, scoreCover } from '../src/coop-roles.mjs';
import { observeTeam } from '../src/coop-review.mjs';
import { createInterface } from 'node:readline';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installLayerTrace, installStrategy, upstreamFolder, verifyHost } from '../src/install.mjs';
import { profiles } from '../src/regulation-policy.mjs';
import { decisionEncoder, layerCounter, observeExpert } from './decisions.mjs';
import { coopStrategies, encoreCoopStrategies } from '../src/specialist-builds.mjs';
import { summarizeRoundLayers } from '../src/round-layers.mjs';
import { archivedProfile, dachouProfiles, needsModel } from '../src/dachou-model.mjs';

const host = resolve(process.argv[2] || fileURLToPath(new URL(`../runtime/${upstreamFolder}/`, import.meta.url)));
const rules = verifyHost(host, process.argv[3] || undefined);
installStrategy(host, rules);
const fromHost = name => pathToFileURL(join(host, name)).href;
const { getBotStrategy } = await import(fromHost('server/match/botStrategies.js'));
const { Match } = await import(fromHost('server/match/Match.js'));
const { VirtualScheduler } = await import(fromHost('server/match/scheduler.js'));
const { getVersionData } = await import(fromHost('server/data.js'));
const { setGameData } = await import(fromHost('server/sim/content/support/index.js'));
const { officialModeId } = await import(fromHost('shared/versions.js'));

const actionCount = 96;
const featureCount = 12;
const decisionsPerSeat = 8;
const validProfiles = new Set([...Object.keys(profiles), ...dachouProfiles.filter(p => !archivedProfile(p))]);
const quiet = { info() {}, debug() {}, warn() {}, error() {} };
const data = getVersionData(rules, { log: quiet });
if (!data) throw new Error(`无法加载 ${rules}`);
setGameData(data);
const small = n => Math.max(0, Math.min(1, n));
const code = id => {
  let hash = 0;
  for (const c of String(id ?? '')) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  return hash / 0xffffffff;
};

async function strategy({ profile, model, reserve }) {
  if (!validProfiles.has(profile)) throw new Error(`无效的训练策略 ${profile}`);
  if (needsModel(profile) && !model) throw new Error(`${profile} 需要模型文件`);
  const url = new URL(fromHost('server/match/regulation-local.mjs'));
  url.searchParams.set('profile', profile);
  if (model) url.searchParams.set('model', resolve(model));
  if (reserve != null) url.searchParams.set('reserve', String(reserve));
  return (await import(url)).REGULATION_LOCAL_AI;
}

class Episode {
  static async create({ seed, level = 1, difficulty = 'FUNNY', seats, controlled = true, lineup, seatCount = lineup === 'encore-coop' ? 4 : 3, neural, scoreLayers = false }) {
    if (!Number.isSafeInteger(seed) || seed <= 0 || seed > 0x7fffffff || (seed >= 200000 && seed <= 200019)) {
      throw new Error('无效种子，200000–200019 保留给最终独立评估');
    }
    if (neural && (seats?.length !== 1 || lineup || !['collect', 'play', 'baseline'].includes(neural))) {
      throw new Error('专项训练需要单人模式及有效的运行方式');
    }
    if (lineup === 'encore-coop' && seatCount !== 4) throw new Error('encore-coop 需要四席');
    if (lineup === 'vision-coop' || lineup === 'encore-coop') {
      if (![3, 4].includes(seatCount)) throw new Error('预设联机支持三席或四席');
      const bots = lineup === 'encore-coop'
        ? [...encoreCoopStrategies.slice(0, 3).map(id => getBotStrategy(id)), await strategy({ profile: 'encore' })]
        : coopStrategies.slice(0, seatCount).map(id => getBotStrategy(id));
      const modeId = officialModeId(data.config, 'coop', difficulty);
      if (!modeId) throw new Error('该版本没有请求的合作难度');
      installLayerTrace(host);
      const { traceLayers } = await import(fromHost('tools/ai/regulation-layer-trace.mjs'));
      return new Episode(seed, 'coop', modeId, bots, false, traceLayers);
    }
    if (lineup) throw new Error('未知的合作阵容');
    const protect = seats?.length === 4 && seats[2]?.profile === 'quintus-egir' && seats[3]?.profile === 'encore';
    if (!protect && ![1, 3].includes(seats?.length)) throw new Error('支持单席、三席或阿戈尔与复奏收尾的四席阵容');
    const mode = seats.length === 1 ? 'solo' : 'coop';
    const modeId = officialModeId(data.config, mode, mode === 'solo' ? `mode_single_${level}` : difficulty);
    if (!modeId) throw new Error('该版本没有请求的难度');

    const bots = await Promise.all(seats.map((seat, index) => protect && index === 2
      ? getBotStrategy('regulation-egir') : strategy(seat)));
    const options = neural && { mode: neural, level, scoreLayers, build: seats[0].profile.replace(/-(lane|stack)$/, '') };
    return new Episode(seed, mode, modeId, bots, neural ? neural === 'play' : controlled, null, options, protect);
  }

  constructor(seed, mode, modeId, bots, controlled, traceLayers, neural, protect = false) {
    this.waiting = new Map();
    this.summary = null;
    this.scheduler = new VirtualScheduler();
    const players = bots.map((_, i) => ({ seat: i, playerId: `seat_${i}`, name: `AI ${i + 1}`, isBot: true, connected: true }));
    const log = { ...quiet, error: (...args) => this.errors.push(args.map(String).join(' ')) };
    this.errors = [];
    this.match = new Match({
      roomCode: 'LOCAL-RL', mode, modeId, difficulty: data.config.modes[modeId].difficulty, seats: players, seed, data, log,
      scheduler: this.scheduler, botStrategySeats: Object.fromEntries(bots.entries()),
      send: () => true, broadcast: () => {}, onEnd: summary => { this.summary = summary; },
    });
    if (mode === 'coop') {
      this.cover = newCoverScores(this.match.order);
      this.team = observeTeam(this.match);
    }
    this.schedule = this.match.scheduleBotPrep.bind(this.match);
    if (neural) {
      this.encode = decisionEncoder(data, neural.build, neural.level);
      if (neural.scoreLayers) this.countLayers = layerCounter(neural.build);
      if (neural.mode === 'collect') {
        this.samples = [];
        observeExpert(this, this.match.order[0]);
      }
    }
    if (controlled) {
      this.match.scheduleBotPrep = (player, offset) => {
        if (protect && player.seat === 3) return this.schedule(player, offset);
        this.waiting.set(player.seat, { player, offset, remaining: decisionsPerSeat });
      };
    }
    if (traceLayers) {
      this.report = { seed, version: rules, modeId, stageId: this.match.stageId, bossId: this.match.bossId,
        strategies: bots.map(bot => bot.id), bossRound: this.match.gd.bossRound };
      this.snapshot = traceLayers(this.match, this.report);
    }
    this.match.start();
  }

  advance() {
    for (let i = 0; i < 5_000_000; i++) {
      if (this.errors.length || this.match.errorCount) throw new Error(this.errors[0] ?? '模拟器内部错误');
      if ((this.snapshot || this.cover) && ['SETTLE', 'RESULT'].includes(this.match.phase)) {
        const key = `${this.match.round}:${this.match.phase}`;
        if (key !== this.lastSnapshot) {
          this.lastSnapshot = key;
          this.snapshot?.();
          const m = this.match;
          if (this.cover && m.uniteResultView && this.coverRound !== m.round && m.round < m.gd.bossRound) {
            this.coverRound = m.round;
            scoreCover(this.cover, m.order, m.uniteResultView);
          }
        }
      }
      if (this.summary) {
        const { victory, roundsPassed, reason } = this.summary;
        const report = this.report && {
          seed: this.report.seed, version: rules, modeId: this.report.modeId, stageId: this.report.stageId,
          bossId: this.report.bossId, bossRound: this.report.bossRound, strategies: this.report.strategies,
          players: this.match.order.map(p => ({ seat: p.seat, pid: p.playerId, band: p.bandId, lp: p.lp,
            bandName: this.match.gd.band(p.bandId)?.name, build: p._regulationBuild ?? null,
            blocked: p._regulationBlocked ?? [],
            role: p._regulationRole ?? null, cover: this.cover?.[p.playerId],
            brought: (p.diyBring ?? []).map(id => p.diy[id]?.charId).filter(Boolean),
            layers: { ...p.layers } })),
          disabled: [...this.match.disabledBonds], roundLayers: summarizeRoundLayers(this.report),
        };
        const p = this.match.order[0];
        const metrics = this.encode && { version: rules, stage: this.match.stageId, lp: p.lp, spent: p.stats.gold,
          funds: p.funds, layers: { ...p.layers }, build: p._regulationBuild, samples: this.samples };
        if (this.countLayers) metrics.targetLayers = this.countLayers(p.layers);
        this.match.dispose();
        if (report && this.team) report.teamRounds = this.team.rounds;
        return { done: true, victory, roundsPassed, reason, ...metrics, ...(this.cover && { cover: this.cover }),
          ...(report ? { report } : this.team ? { teamRounds: this.team.rounds } : {}) };
      }
      if (this.waiting.size) return this.view();
      if (!this.scheduler.runNext()) break;
    }
    throw new Error('模拟器未到达下个决策点');
  }

  actions(player, remaining) {
    const actions = [{ type: 0 }, { type: 1, run: () => player.freeze() }];
    const refresh = player.shop.freeRefreshes > 0 ? 0 : player.gd.refreshPrice;
    const upgrade = Math.max(0, player.shop.upgradePrice);
    if (refresh <= player.funds) actions.push({ type: 2, price: refresh, run: () => player.refresh() });
    if (upgrade <= player.funds && player.shop.level < player.gd.maxShopLevel) {
      actions.push({ type: 3, price: upgrade, run: () => player.levelUp() });
    }
    const canAcquire = slot => {
      if (!slot || slot.sold || player.handSlot(slot.kind) < 0) return false;
      if (slot.kind === 'item') return Boolean(player.gd.item(slot.id));
      const rec = slot.kind === 'chess' ? player.gd.chess(slot.id) : null;
      return Boolean(rec && (!rec.isDiy || rec.diyFor) && !this.match.chessExcluded(rec));
    };
    player.shop.slots.forEach((slot, index) => {
      if (!canAcquire(slot)) return;
      const price = player.priceOf(slot);
      if (price <= player.funds) actions.push({ type: 4, id: slot.id, price, index, run: () => player.buy(index) });
    });
    player.offers[0]?.slots.forEach((slot, index) => {
      if (!canAcquire(slot)) return;
      const price = Number.isFinite(slot.price) ? Math.max(0, Math.trunc(slot.price)) : 0;
      if (price <= player.funds) actions.push({ type: 5, id: slot.id, price, index, run: () => player.pickReward(index) });
    });
    player.allChess().forEach((piece, index) => {
      actions.push({ type: 6, id: piece.id, price: player.sellPriceOf(piece), index, uid: piece.uid, run: () => player.sell(piece.uid) });
    });
    if (actions.length > actionCount) throw new Error('模拟器动作数量超过训练空间');
    const features = [
      small(this.match.round / 20), small(player.lp / 100), small(player.funds / 40), small(player.shop.level / 6),
      +player.shop.frozen, small(player.shop.freeRefreshes / 8), small(player.allChess().length / 32),
      small(player.board.size / 16), small(player.offers.length / 10), small(this.match.alivePlayers().length / 3),
      remaining / decisionsPerSeat, code(player.bandId),
    ];
    if (features.length !== featureCount) throw new Error('训练观测尺寸不匹配');
    return { actions, features };
  }

  view() {
    const [seat, entry] = this.waiting.entries().next().value;
    const { actions, features } = this.actions(entry.player, entry.remaining);
    this.available = actions;
    if (this.encode) {
      const state = this.encode(this.match, entry.player, entry.remaining, actions);
      if (this.countLayers) state.targetLayers = this.countLayers(entry.player.layers);
      return { done: false, seat, ...state };
    }
    const observation = [...features];
    const mask = [];
    for (let i = 0; i < actionCount; i++) {
      const a = actions[i];
      observation.push(a ? (a.type + 1) / 7 : 0, code(a?.id), small((a?.price ?? 0) / 20), small((a?.index ?? 0) / 32));
      mask.push(a ? 1 : 0);
    }
    const current = this.team?.current;
    const team = current && { round: current.round, outlook: current.outlook,
      allies: current.seats.filter(s => s.seat !== seat) };
    return { done: false, seat, observation, mask, team };
  }

  step(index) {
    const action = this.available?.[index];
    if (!Number.isInteger(index) || !action) throw new Error('动作不在当前合法动作列表内');
    const [seat, entry] = this.waiting.entries().next().value;
    const result = action.run?.();
    const rejected = action.run && !result?.ok;
    if (rejected && !this.encode) throw new Error(`模拟器拒绝候选动作 ${action.type}`);
    if (rejected || !action.run || --entry.remaining === 0) {
      this.waiting.delete(seat);
      this.schedule(entry.player, entry.offset);
    }
    this.available = null;
    const state = this.advance();
    if (rejected) state.rejected = { type: action.type, reason: result?.error ?? 'unknown' };
    return state;
  }
}

let episode;
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    const request = JSON.parse(line);
    if (request.op === 'reset') {
      episode?.match.dispose();
      episode = await Episode.create(request);
    } else if (request.op === 'handoff' && episode?.encode && episode.available) {
      request.index = 0;
    } else if (request.op !== 'step' || !episode) {
      throw new Error('请先开始对局');
    }
    const state = request.op === 'reset' ? episode.advance() : episode.step(request.index);
    process.stdout.write(JSON.stringify(state) + '\n');
  } catch (error) {
    episode?.match.dispose();
    episode = null;
    process.stdout.write(JSON.stringify({ error: error.message }) + '\n');
  }
}
episode?.match.dispose();
