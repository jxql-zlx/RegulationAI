import { specialistBuilds } from './specialist-builds.mjs';

const specialistRoutes = Object.keys(specialistBuilds).filter(name => !specialistBuilds[name].coopOnly);
const stages = [2, 3, 4, 5, 6, 9, 10, 11, 12];
const bosses = [1, 2, 3, 4, 6, 7, 11, 12, 13, 17];
export const routeBonds = Object.freeze(['kazimierzShip', 'indomShip', 'ursusShip', 'skillfulShip', 'preciShip', 'miraShip',
  'arcaneShip', 'lethaniaShip', 'docShip']);
export const inputCount = stages.length + bosses.length + routeBonds.length + 1;
const hiddenCount = 16;
export const routes = Object.freeze(['dachou-early', 'dachou-hold', 'dachou-late', 'encore', 'shapeshifter']);
export const buildRoutes = Object.freeze([...routes, 'encore-accelerated', 'encore-reserve',
  'shapeshifter-accelerated', 'shapeshifter-reserve', 'morph-trio', 'morph-trio-accelerated', 'morph-trio-reserve',
  ...specialistRoutes.flatMap(name => [name, name + '-accelerated', name + '-reserve'])]);
// Co-op seats do not add training lanes or change existing checkpoint indices.
export const strategyRoutes = Object.freeze([...buildRoutes,
  ...Object.keys(specialistBuilds).filter(name => specialistBuilds[name].coopOnly)]);
export const buildLanes = Object.freeze({
  'dachou-lane': ['dachou-hold', 'dachou-early', 'dachou-late'],
  'encore-lane': ['encore', 'encore-accelerated', 'encore-reserve'],
  'shapeshifter-lane': ['shapeshifter', 'shapeshifter-accelerated', 'shapeshifter-reserve'],
  'morph-trio-lane': ['morph-trio', 'morph-trio-accelerated', 'morph-trio-reserve'],
  ...Object.fromEntries(specialistRoutes.map(name => [name + '-lane', [name, name + '-accelerated', name + '-reserve']])),
});
export const stackLanes = Object.freeze(Object.fromEntries(Object.entries(buildLanes)
  .map(([profile, variants]) => [profile.replace(/-lane$/, '-stack'), variants])));
export const normalLane = profile => profile.replace(/-stack$/, '-lane');
export const needsModel = profile => profile === 'dachou-model' || Object.hasOwn(buildLanes, profile) || Object.hasOwn(stackLanes, profile);
export const dachouProfiles = Object.freeze([...buildRoutes, 'dachou-model', ...Object.keys(buildLanes), ...Object.keys(stackLanes)]);
export const archivedProfile = profile => profile.startsWith('dachou-') || profile === 'shapeshifter' || profile.startsWith('shapeshifter-');
export const parameterCount = hiddenCount * (inputCount + 1) + routes.length * (hiddenCount + 1);

export function routeMask(disabled = []) {
  const allowed = (...bonds) => bonds.every(bond => !disabled.includes(bond));
  return [true, true, true, allowed('preciShip', 'skillfulShip', 'arcaneShip'),
    allowed('lethaniaShip', 'arcaneShip', 'preciShip', 'docShip')];
}

export function openingFeatures(level, stageId, bossId, disabled = []) {
  const stage = Number(stageId?.split('_m').at(-1));
  const boss = Number(bossId?.split('_').at(-1));
  return [level / 20, ...stages.map(id => Number(stage === id)), ...bosses.map(id => Number(boss === id)),
    ...routeBonds.map(id => Number(!disabled.includes(id)))];
}

export function initialModel(seed = 42, outputs = routes.length) {
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296 * 0.2 - 0.1;
  };
  return {
    format: 'dachou-mlp-v4',
    hidden: Array.from({ length: hiddenCount }, () => Array.from({ length: inputCount + 1 }, random)),
    output: Array.from({ length: outputs }, () => Array.from({ length: hiddenCount + 1 }, random)),
  };
}

export function validModel(model, outputs = routes.length) {
  const matrix = (weights, rows, cols) => Array.isArray(weights) && weights.length === rows &&
    weights.every(row => Array.isArray(row) && row.length === cols && row.every(Number.isFinite));
  return model?.format === 'dachou-mlp-v4' && matrix(model.hidden, hiddenCount, inputCount + 1) &&
    matrix(model.output, outputs, hiddenCount + 1);
}

const dot = (row, input) => input.reduce((sum, value, index) => sum + row[index] * value, row.at(-1));
const hiddenOf = (model, input) => model.hidden.map(row => Math.tanh(dot(row, input)));

export function scores(model, input) {
  const hidden = hiddenOf(model, input);
  return model.output.map(row => dot(row, hidden));
}

export function chooseRoute(model, input, allowed = model.output.map(() => true)) {
  const values = scores(model, input).map((value, i) => allowed[i] ? value : -Infinity);
  return values.indexOf(Math.max(...values));
}

export function advantage(rewards) {
  const mean = rewards.reduce((sum, value) => sum + value, 0) / rewards.length;
  return rewards.map(value => value - mean);
}

export function fit(model, input, target, rate = 0.025) {
  const hidden = hiddenOf(model, input);
  const error = model.output.map((row, i) => dot(row, hidden) - target[i]);
  const latentError = hidden.map((value, i) =>
    (1 - value * value) * error.reduce((sum, e, j) => sum + e * model.output[j][i], 0));
  model.output.forEach((row, i) => {
    hidden.forEach((value, j) => { row[j] -= rate * error[i] * value; });
    row[hiddenCount] -= rate * error[i];
  });
  model.hidden.forEach((row, i) => {
    input.forEach((value, j) => { row[j] -= rate * latentError[i] * value; });
    row[inputCount] -= rate * latentError[i];
  });
}

export function curriculum(state, won) {
  const wins = won ? state.wins + 1 : 0;
  const losses = won ? 0 : state.losses + 1;
  if (wins === 3) return { level: Math.min(20, state.level + 1), wins: 0, losses: 0 };
  if (losses === 2) return { level: Math.max(1, state.level - 1), wins: 0, losses: 0 };
  return { level: state.level, wins, losses };
}

export const hiddenBonus = match => match.hidden ? 0.35 : 0;

export function matchReward(match) {
  const progress = Math.min(match.roundsPassed, match.bossRound) / match.bossRound;
  return progress + (match.victory ? 1 + Math.min(match.lpLeft, 30) / 150 : 0) + hiddenBonus(match);
}
