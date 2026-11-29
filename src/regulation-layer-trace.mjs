import { traceLayers as upstreamTrace } from './layer-trace.mjs';
import { basePositionClass } from '../../server/match/board.js';

const skillOperator = 'chess_char_4_18_a';

function traceTraits(battle, round, events, baseIdOf) {
  const addLayers = battle.addLayers;
  if (typeof addLayers !== 'function') return;
  battle.addLayers = function (pid, bond, n, reason, opts) {
    const added = addLayers.call(this, pid, bond, n, reason, opts);
    if (added > 0 && reason === 'garrison' && opts?.source?.defId) {
      events.push({ round, pid, unit: opts.source.defId, bond, added });
    }
    return added;
  };
  battle.on('skillStart', ({ unit, skill }) => {
    if (unit.kind === 'op' && baseIdOf(unit.defId) === skillOperator) {
      events.push({ round, pid: unit.ownerId, unit: unit.defId, skill: skill.id, time: battle.time });
    }
  });
}

function traceIron(match, battle, round, events, auraRows, scopeRows) {
  const irons = new Map();
  const aura = new Map();
  const pending = new WeakMap();
  const scoped = new WeakMap();
  const damage = new Map();
  const isIron = unit => unit?.kind === 'op' && match.gd.baseIdOf(unit.defId) === 'chess_char_5_22_a';
  battle._regulationScopeHit = (hit, multiplier) => scoped.set(hit, (scoped.get(hit) ?? 1) * multiplier);
  battle.on('hpChanged', ({ source, target, dmg, kind, delta }) => {
    if (!isIron(source) || target.side !== 'enemy' || kind !== 'damage' || dmg?.type !== 'phys' || delta >= 0) return;
    const pid = source.ownerId;
    if (!damage.has(pid)) {
      const row = { round, pid, hits: 0, boosted: 0, leaderHits: 0, leaderBoosted: 0,
        leaderDamage: 0, leaderScopedDamage: 0, maxMultiplier: 1 };
      damage.set(pid, row);
      scopeRows.push(row);
    }
    const row = damage.get(pid);
    const multiplier = scoped.get(dmg) ?? 1;
    const boosted = Number(multiplier > 1);
    row.hits++;
    row.boosted += boosted;
    row.maxMultiplier = Math.max(row.maxMultiplier, multiplier);
    if (target.bossPool) {
      row.leaderHits++;
      row.leaderBoosted += boosted;
      row.leaderDamage -= delta;
      row.leaderScopedDamage -= delta * boosted;
    }
  });
  battle.on('deploy', ({ unit }) => {
    if (isIron(unit)) {
      irons.set(unit.ownerId, unit);
      if (!aura.has(unit.ownerId)) {
        const detail = { round, pid: unit.ownerId, attacks: 0, boosted: 0 };
        aura.set(unit.ownerId, detail);
        auraRows.push(detail);
      }
    }
  });
  battle.on('beforeAttack', ({ attacker }) => {
    if (!isIron(attacker)) return;
    const detail = aura.get(attacker.ownerId);
    if (!detail) return;
    detail.attacks++;
    if (attacker.findBuff('bond:skillfulShip')) detail.boosted++;
  });
  battle.on('skillStart', ({ unit }) => {
    if (isIron(unit)) events.push({ round, pid: unit.ownerId, time: battle.time, kind: 'cast' });
  });
  battle.on('death', context => {
    const { unit, killer, reason } = context;
    const iron = irons.get(unit.ownerId);
    if (!iron || iron === unit || reason !== 'killed' || unit.kind !== 'op') return;
    const player = match.players.get(unit.ownerId);
    const ground = basePositionClass(match.gd.chess(unit.defId)) === 'melee';
    const indom = ground && player?.bonds.indomShip?.tier >= 2;
    const friendly = killer === iron;
    if (!friendly && !indom) return;
    pending.set(context, {
      round, pid: unit.ownerId, time: battle.time, kind: 'knockout', victim: unit.defId,
      friendly, indom, skillActive: !!iron.skill?.active, before: iron.skill?.spTotal ?? 0,
    });
  }, { priority: 11 });
  battle.on('death', context => {
    const event = pending.get(context);
    if (!event) return;
    const { before, ...record } = event;
    const iron = irons.get(event.pid);
    const sp = Math.max(0, (iron?.skill?.spTotal ?? 0) - before);
    events.push({ ...record, sp: Number(sp.toFixed(3)), redeployed: !!context.unit.alive });
  }, { priority: 9 });
}

export function traceLayers(match, record) {
  const snapshot = upstreamTrace(match, record);
  const applyCard = match._applyCard;
  match._applyCard = function (player, index) {
    const card = this.sp?.cards[index];
    if (this.isSolo && this.round === 3 && card?.kind === 'bounty') {
      record.roundThreeDraft = { index, offers: this.sp.cards.filter(item => item?.kind === 'bounty' && this.spCardAvailable(item))
        .map(({ idx, enemyKey, coin, count, payout, rounds, tier }) => ({ idx, enemyKey, coin, count, payout, rounds, tier })) };
    }
    return applyCard.call(this, player, index);
  };
  record.layerTrace.temporary = [];
  record.layerTrace.iron = [];
  record.layerTrace.ironAura = [];
  record.layerTrace.ironScope = [];
  record.layerTrace.traits = [];
  record.layerTrace.fields = [];
  record.layerTrace.outcomes = [];
  record.layerTrace.bossHits = [];
  const dispatch = match.dispatch;
  record.layerTrace.equipmentGains = [];
  record.layerTrace.promotions = [];
  const encoreOffers = new WeakSet();
  match.dispatch = function (player, hook, event, ...args) {
    if (hook === 'onGain' && event?.kind === 'item' && !event.preview) {
      record.layerTrace.equipmentGains.push({ round: this.round, pid: player.playerId, item: event.piece.id, source: event.source });
    }
    const merge = hook === 'onMerge' && event?.kind === 'chess' && !event.preview;
    const queued = merge && player.bandId === 'band_bonus' ? new Set(player.offers) : null;
    if (merge) record.layerTrace.promotions.push({ round: this.round, pid: player.playerId, kind: 'merge',
      id: event.baseId, copies: event.consumed?.length ?? 0, shopLevel: player.shop.level });
    const value = dispatch.call(this, player, hook, event, ...args);
    if (queued) {
      const extra = player.offers.find(offer => !queued.has(offer) && offer.slots.some(slot => slot.kind === 'chess'));
      if (extra) encoreOffers.add(extra);
    }
    return value;
  };
  for (const player of match.players.values()) {
    const pickReward = player.pickReward;
    player.pickReward = function (index) {
      const offer = this.offers[0];
      const slot = offer?.slots[index];
      const bonus = offer && encoreOffers.has(offer);
      const result = pickReward.call(this, index);
      if (result?.ok && slot?.kind === 'chess' && (bonus || offer.source === 'merge')) {
        const chess = this.gd.chess(slot.id);
        record.layerTrace.promotions.push({ round: match.round, pid: this.playerId, kind: 'reward',
          id: slot.id, charId: chess?.charId, tier: chess?.tier, offeredTier: offer.tier, encore: Boolean(bonus) });
      }
      return result;
    };
    const endPrep = player.endPrep;
    player.endPrep = function (...args) {
      if (match.round === 3 && this._regulationOpeningBounty) record.roundThreeDraft = this._regulationOpeningBounty;
      const from = record.layerTrace.snapshots.length;
      const placements = () => new Map([...this.board.values()].map(piece => {
        const chess = this.gd.chess(piece.id);
        const skillIndex = chess ? this.loadoutFor(chess).skillIndex : null;
        const skill = chess?.skills?.find(s => s.index === skillIndex) ?? chess?.skill;
        return [piece.uid, { direction: piece.dir, ...(skill?.skillId ? { skill: skill.skillId } : {}),
          ...(chess?.diyFor ? { name: chess.name, charId: chess.charId } : {}) }];
      }));
      const before = placements();
      const result = endPrep.apply(this, args);
      const after = placements();
      for (const frame of record.layerTrace.snapshots.slice(from)) {
        if (frame.pid !== this.playerId) continue;
        const pieces = frame.phase === 'beforeEndPrep' ? before : after;
        for (const unit of frame.board) Object.assign(unit, pieces.get(unit.uid));
        if (frame.phase === 'afterEndPrep') frame.terrain = Object.fromEntries(this.deployMap());
      }
      return result;
    };
  }
  const seen = new WeakSet();
  const observe = (battle, options, flags) => {
    if (flags?.preview || /^rb?:/.test(options?.fieldId ?? '') || typeof battle.on !== 'function' || seen.has(battle)) return battle;
    seen.add(battle);
    const field = { round: match.round, waveId: options?.waveId, kind: options?.kind,
      players: (options?.players ?? []).map(player => player.playerId ?? player.id),
      enemies: {} };
    for (const spawn of options?.spawns ?? []) {
      const id = spawn.enemyKey;
      if (id) field.enemies[id] = (field.enemies[id] ?? 0) + (spawn.count ?? 1);
    }
    record.layerTrace.fields.push(field);
    if (field.kind === 'boss' || field.kind === 'hidden') {
      const hitters = new Map();
      battle.on('hpChanged', ({ credit, delta, target }) => {
        if (!(delta < 0) || !target?.bossPool || credit?.kind !== 'op') return;
        if (!hitters.has(credit)) {
          const detail = { round: field.round, pid: credit.ownerId, id: credit.defId, damage: 0 };
          hitters.set(credit, detail);
          record.layerTrace.bossHits.push(detail);
        }
        hitters.get(credit).damage -= delta;
      }, { priority: -2000 });
    }
    traceTraits(battle, match.round, record.layerTrace.traits, id => match.gd.baseIdOf(id));
    if (match.order.some(player => [...player.board.values()].some(piece =>
      match.gd.baseIdOf(piece.id) === 'chess_char_5_22_a'))) {
      traceIron(match, battle, match.round, record.layerTrace.iron, record.layerTrace.ironAura, record.layerTrace.ironScope);
    }
    return battle;
  };
  for (const method of ['newBattle', '_specBattle']) {
    const original = match[method];
    match[method] = function (...args) {
      return observe(original.apply(this, args), ...args);
    };
  }
  const settle = match.settle;
  match.settle = function (...args) {
    for (const player of this.order) {
      const outcome = this.lastResults.get(player.playerId);
      const layers = outcome?.tempLayerGains;
      if (layers && Object.keys(layers).length) {
        record.layerTrace.temporary.push({ round: this.round, pid: player.playerId, layers: { ...layers } });
      }
      if (outcome) record.layerTrace.outcomes.push({ round: this.round, pid: player.playerId,
        killed: outcome.killed, total: outcome.total, bossDamage: outcome.bossDamage ?? 0,
        leaks: (outcome.leaked ?? []).filter(leak => leak && leak.counted !== false).length });
    }
    return settle.apply(this, args);
  };
  return snapshot;
}
