// Versioned, public-information-only observations for the optional neural controller.
import { createHash } from 'node:crypto';
import { buildTargets } from '../src/formation-rules.mjs';
import { specialistBuilds } from '../src/specialist-builds.mjs';
import { buildCoreCards } from '../src/guide-training.mjs';

const stages = [1, 2, 3, 4, 5, 6, 9, 10, 11, 12];
const builds = ['encore', 'morph-trio', 'dur-nar-courtyard', 'stalwart-victoria', 'raid-kazimierz'];
const methods = ['setReady', 'freeze', 'refresh', 'levelUp', 'buy', 'pickReward', 'sell'];
const norm = (n, max) => Math.min(1, Math.max(0, (n ?? 0) / max));

// Per episode, only count permanent gains beyond each target's highest observed total.
export function layerCounter(build) {
  const peaks = Object.fromEntries(Object.keys(buildTargets[build]).map(id => [id, 0]));
  return layers => {
    let total = 0;
    for (const id of Object.keys(peaks)) {
      peaks[id] = Math.max(peaks[id], layers[id] ?? 0);
      total += peaks[id];
    }
    return total;
  };
}

export function decisionEncoder(data, build, level) {
  const keys = [...Object.keys(data.chess), ...Object.keys(data.items)].sort();
  // 0 = padding/no unit, 1 = unknown (e.g. custom units). Never use an ordinal ID as a magnitude.
  const ids = new Map(keys.map((key, i) => [key, i + 2]));
  if (ids.size + 2 > 2048 || !builds.includes(build)) throw new Error('专项观测不支持该词表或阵容');
  const schema = 'prep-v1-' + createHash('sha256').update(JSON.stringify(keys)).digest('hex').slice(0, 16);
  const cores = new Set(specialistBuilds[build]?.core ?? buildCoreCards[build]);
  const targets = buildTargets[build];
  return function encode(match, player, remaining, actions) {
    const gd = player.gd, shop = player.shop;
    const owned = player.allChess(), counts = new Map();
    for (const piece of owned) {
      const base = gd.baseIdOf(piece.id);
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    const stage = Number(match.stageId.split('_m').at(-1));
    const global = [
      norm(match.round, 20), norm(player.lp, 40), norm(player.funds, 40), norm(shop.level, 6),
      +shop.frozen, norm(shop.freeRefreshes, 8), norm(owned.length, 32), norm(player.board.size, 16),
      norm(player.offers.length, 10), norm(shop.upgradePrice, 24), remaining / 8, level / 20,
      norm(player.deployCap, 16), norm(player.hand.filter(Boolean).length, 10), +!!match.wave,
      norm(player.round.spent, 40), norm(player.round.refreshes, 12),
      ...stages.map(s => +(s === stage)), ...builds.map(b => +(b === build)),
    ];
    const options = actions.map(a => {
      const piece = a.type === 6 ? owned[a.index] : null;
      const rec = a.id && gd.chess(a.id);
      const base = rec ? gd.baseIdOf(a.id) : a.id;
      const bonds = (rec?.bonds ?? []).filter(id => !match.disabledBonds.includes(id));
      const tile = piece && player.find(piece.uid)?.key;
      const [r, c] = tile ? tile.split(',').map(Number) : [];
      return [
        base ? (ids.get(base) ?? 1) : 0, ...methods.map((_, index) => +(index === a.type)),
        norm(a.price, 20), norm(a.index, 32), norm(rec?.tier, 6), +!!(a.id && !rec),
        +!!rec?.isGolden, norm(counts.get(base), 4), +!!(rec && !piece && player.completesChessMerge(a.id)),
        +cores.has(base), norm(bonds.filter(id => targets[id]).length, 3),
        norm(bonds.filter(id => player.bonds[id]?.active).length, 3),
        norm(Math.max(0, ...bonds.map(id => player.layers[id] ?? 0)), 300),
        norm(piece?.items?.length, 2), norm(r, 16), norm(c, 20), +!!tile, +!!rec?.canHitFly,
      ];
    });
    const observation = global.concat(...options);
    if (global.length !== 32 || options.some(x => x.length !== 24) || !observation.every(Number.isFinite)) {
      throw new Error('专项观测字段错误');
    }
    return { schema, round: match.round, lp: player.lp, observation, mask: Array.from({ length: 96 }, (_, i) => +(i < actions.length)) };
  };
}

// Observe the original rules in-place. Snapshot before mutation, keep only successful intents.
// The simulator continues normally after the eighth label in each round.
export function observeExpert(episode, player) {
  let round, remaining, busy = false;
  methods.forEach((method, type) => {
    const original = player[method];
    player[method] = function (...args) {
      if (busy || player._gate() || (!type && !args[0])) return original.apply(this, args);
      if (round !== episode.match.round) {
        round = episode.match.round;
        remaining = 8;
      }
      if (!remaining) return original.apply(this, args);
      const { actions } = episode.actions(player, remaining);
      const index = actions.findIndex(a => a.type === type &&
        (type < 4 || (type === 6 ? a.uid : a.index) === args[0]));
      const before = episode.encode(episode.match, player, remaining, actions);
      busy = true;
      try {
        const result = original.apply(this, args);
        if (result?.ok) {
          if (index < 0) throw new Error('成功的专家动作不在动作空间内 ' + method);
          episode.samples.push({ ...before, action: index, type });
          remaining = type ? remaining - 1 : 0;
        }
        return result;
      } finally { busy = false; }
    };
  });
}
