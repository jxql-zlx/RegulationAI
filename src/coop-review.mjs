import { appendFileSync } from 'node:fs';

// Only completed round data and the common pre-shop position inform decisions.
// The action log below is deliberately separate from the policy inputs.
const focus = ['chess_char_3_16_a', 'chess_char_4_26_a', 'chess_char_5_26_a',
  'chess_char_4_18_a', 'chess_char_4_14_a', 'chess_char_3_21_a'];
const keyStock = m => Object.fromEntries(focus.map(id => [id, m.pool.left(id)]));
const pieceInfo = piece => ({
  id: piece.id, items: (piece.items ?? []).map(item => item.id),
});

function snapshot(p, previous) {
  const board = [...p.board].filter(([, unit]) => unit.kind === 'chess')
    .map(([tile, unit]) => ({ ...pieceInfo(unit), tile, dir: unit.dir ?? 'RIGHT' }));
  const bench = p.hand.filter(unit => unit?.kind === 'chess').map(pieceInfo);
  const bonds = Object.fromEntries(Object.entries(p.bonds ?? {})
    .filter(([, b]) => b.active || b.layers || b.count)
    .map(([id, b]) => [id, { count: b.count, active: b.active, layers: b.layers }]));
  return { pid: p.playerId, seat: p.seat, build: p._regulationCoopBuild ?? null,
    role: p._regulationRole ?? null, band: p.bandId, alive: p.alive, lp: p.lp, level: p.shop.level,
    board, bench, bonds, lastLeaks: previous?.leaks ?? null, lastEligible: previous?.eligible ?? null };
}

export function supportOutlook(seats, round) {
  // Do not assume an ally is available just because they still have LP.
  const guards = seats.filter(s => s.role === 'guard' && s.alive && s.lp > 0);
  const steady = guards.filter(s => s.lastLeaks === 0 && s.lastEligible !== false && s.board.length >= Math.min(round, 4) &&
    (s.lp > 3 || s.board.some(unit => unit.items.length) || Object.values(s.bonds).some(b => b.active)));
  const unknown = guards.some(s => s.lastLeaks == null);
  const mode = round < 3 || (unknown && steady.length < 2) ? 'balanced'
    : steady.length >= 2 ? 'search' : steady.length ? 'balanced' : 'defend';
  return { mode, guards: guards.map(s => s.pid), steady: steady.map(s => s.pid) };
}

export function carryMode(match, player) {
  const current = match._regulationTeam?.current;
  if (!current || current.round !== match.round || !match.wave ||
      !player._regulationCoopVision || player._regulationRole !== 'carry') return 'balanced';
  if (player.lp <= 3) return 'defend';
  return current.outlook.mode;
}

export function adjustSearch(match, player, economy) {
  const mode = carryMode(match, player);
  if (mode === 'defend') {
    economy.maxRefreshes = Math.min(economy.maxRefreshes, 2);
    economy.refreshAbove = Math.max(economy.refreshAbove ?? 0, 3);
  } else if (mode === 'search') {
    economy.maxRefreshes = Math.max(economy.maxRefreshes, 9);
  }
}

function supply(m, p, card) {
  if (!card) return null;
  const { kind, id } = card;
  if (kind === 'item') {
    const left = m.itemPool?.left(id);
    return { id, kind, pool: 'item', left: Number.isFinite(left) ? left : null };
  }
  const base = p.gd.baseIdOf(id);
  const personal = p.diyStock?.entries?.get(base);
  const left = personal ? Math.max(0, personal.left) : m.pool.left(base);
  return { id, kind, base, pool: personal ? 'personal' : 'shared', left };
}

function inventory(m) {
  return Object.fromEntries([...m.pool.entries.keys()].map(id => [id, m.pool.left(id)]));
}

// One ordered ledger for all seats, including actions taken before the bot
// generator runs. Rejects, nested callbacks and non-prep actions are excluded.
function watchShop(m, p, team) {
  for (const method of ['buy', 'sell', 'refresh']) {
    const original = p[method];
    if (typeof original !== 'function') continue;
    Object.defineProperty(p, method, { configurable: true, writable: true, value: function (...args) {
      const round = team.current;
      if (!round || round.round !== m.round || m.phase !== 'PREP' || team.busy)
        return original.apply(this, args);
      const card = method === 'buy' ? this.shop.slots[args[0]]
        : method === 'sell' ? this.find(args[0])?.piece : null;
      const before = supply(m, this, card);
      const funds = this.funds;
      const prior = inventory(m);
      let result;
      team.busy = true;
      try { result = original.apply(this, args); }
      finally { team.busy = false; }
      if (result?.ok) {
        const changes = {};
        for (const [id, count] of Object.entries(prior)) {
          const left = m.pool.left(id);
          if (left !== count) changes[id] = [count, left];
        }
        round.actions.push({ seq: ++team.sequence, round: round.round, pid: this.playerId, seat: this.seat,
          method, fundsBefore: funds, fundsAfter: this.funds, before, after: supply(m, this, card), changes,
          stock: keyStock(m),
          ...(method === 'refresh' && { offers: this.shop.slots.map(s => s && !s.sold ? supply(m, this, s) : null) }) });
      }
      return result;
    } });
  }
}

export function defenseReview(m, seats, plan, survivors) {
  const leakers = new Set(plan?.leakers.map(p => p.playerId));
  const planned = plan?.helpers.map(p => p.playerId) ?? [];
  const helpers = survivors ? planned : [];
  const lanes = seats.filter(s => s.alive).map(s => {
    const p = m.order.find(player => player.playerId === s.pid);
    const result = m.lastResults.get(s.pid);
    const leaks = result ? (result.leaked ?? []).filter(x => x && x.counted !== false).length : null;
    const remaining = survivors && leakers.has(s.pid) ? survivors.get(s.pid) ?? 0 : leaks;
    const loss = remaining == null ? null : m.uniteResultView?.losses?.[s.pid] ?? Math.min(m.gd.lpCapPerRound, remaining);
    return { seat: s.seat, pid: s.pid, leaks, remaining, loss, lpBefore: s.lp, lpAfter: p.lp,
      eligible: leaks === 0 && result?.perfect !== false, helped: helpers.includes(s.pid) };
  });
  const eligible = lanes.filter(l => l.eligible).map(l => l.pid);
  for (const row of lanes) {
    row.outcome = row.leaks == null ? 'missing' : !row.leaks ? 'clean' :
      !eligible.length ? 'noHelper' : !survivors || !leakers.has(row.pid) ? 'notRun' :
      row.remaining > 0 ? 'breakthrough' : 'saved';
  }
  return { eligible, planned, helpers, lanes };
}

export function observeTeam(m) {
  if (m.isSolo || !Array.isArray(m.order) || m.order.length < 2) return;
  if (m._regulationTeam) return m._regulationTeam;
  const team = {
    rounds: [], current: null, sequence: 0, busy: false,
    prepare() {
      if (this.current?.round === m.round) return;
      const last = this.current?.round === m.round - 1 ? this.current.defense?.lanes : null;
      const seats = m.order.map(p => snapshot(p, last?.find(row => row.pid === p.playerId)));
      this.current = { round: m.round, seats, outlook: supportOutlook(seats, m.round),
        stock: keyStock(m), actions: [] };
      this.rounds.push(this.current);
    },
    endPrep() {
      const row = this.current;
      if (!row || row.round !== m.round || row.finalStock) return;
      row.finalStock = keyStock(m);
      if (m.round >= m.gd.bossRound) this.write(row);
    },
    settle(plan, survivors) {
      const row = this.current;
      if (!row || row.round !== m.round || row.defense || m.round >= m.gd.bossRound) return;
      row.defense = defenseReview(m, row.seats, plan, survivors);
      this.write(row);
    },
    write(row) {
      const path = process.env.REGULATION_COOP_TRACE;
      if (!path) return;
      try {
        appendFileSync(path, JSON.stringify({ seed: m.seed, mode: m.modeId, stage: m.stageId, ...row }) + '\n');
      } catch (error) { m.log?.warn?.('REGULATION_COOP_TRACE', error.message); }
    },
  };
  Object.defineProperty(m, '_regulationTeam', { value: team });
  for (const p of m.order) watchShop(m, p, team);
  return team;
}
