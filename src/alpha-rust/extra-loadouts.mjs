// The four local bots can switch skills between preparations. Keep these
// variants next to the upstream bot's choices without changing the defaults.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [file, host, version] = process.argv.slice(2);
const load = name => import(pathToFileURL(resolve(host, name)).href);
const { getVersionData } = await load('server/data.js');
const { DataSource } = await load('server/sim/simdata.js');
const { officialKitKey, skillSpecSource } = await load('server/sim/content/index.js');
const { traitAttackSpeedRule } = await load('server/sim/content/traitMods.js');
const { setGameData } = await load('server/sim/content/support/index.js');
const data = getVersionData(version);
setGameData(data);
const ds = new DataSource(data, null);
const defs = JSON.parse(readFileSync(file, 'utf8'));
const encode = (_, v) => v instanceof Set ? [...v] : v instanceof Map ? Object.fromEntries(v) : v;
for (const chessId of Object.keys(defs.loadouts)) {
  const base = defs.chess[chessId + '|default'];
  if (!base || base.raw.isDiy) continue;
  for (const skill of data.chess[chessId]?.skills ?? []) {
    addVariant(chessId, skill.index, base.loadout.moduleId);
  }
}
function addVariant(chessId, skillIndex, moduleId) {
  const key = [chessId, skillIndex, moduleId ?? ''].join('|');
  if (defs.chess[key]) return;
  const op = ds.getChess(chessId, { skillIndex, moduleId, potential: defs.potential });
  if (!op || op.loadout.skillIndex !== skillIndex) return;
  const rule = traitAttackSpeedRule(op);
  const variantDef = { ...op, kitKey: officialKitKey(op) ?? null, skillSource: skillSpecSource(op),
    traitAspd: rule ? { value: rule.value, clause: rule.clause, reason: rule.reason, active: !!rule.condition } : null };
  for (const token of op.tokens ?? []) {
    const id = token.tokenId ?? token.id ?? token;
    const variant = ds.getToken(id, chessId, op.loadout);
    const original = defs.tokens[id + '|' + chessId + '|' + defs.loadouts[chessId]];
    // Native token lookup is indexed by owner. A different module or token
    // stat block needs its own mapping instead of silently using the default.
    if (!variant || !original || JSON.stringify(variant.stats, encode) !== JSON.stringify(original.stats)) {
      return;
    }
  }
  defs.chess[key] = variantDef;
}
if (defs.chess['chess_char_4_14_a|0|']?.skill?.id !== 'skchr_jesca2_1') {
  throw new Error('Missing Jessica S1 in the local skill table');
}
// The JS Victoria seat can request Morpheus without a module. Retain the
// upstream module variant as well, including the matching phantom.
for (const key of Object.keys(defs.diy)) {
  const [slot, , charId, skill, moduleId] = key.split('|');
  if (charId !== 'char_4152_morphs' || !moduleId) continue;
  const pick = { charId, skillIndex: Number(skill), uniEquipId: null };
  const op = ds.getDiy(slot, pick, defs.potential);
  if (!op) throw new Error('Missing unmodded Morpheus');
  defs.diy[key.replace('|' + moduleId + '|', '||')] = {
    ...op, kitKey: officialKitKey(op) ?? null, skillSource: skillSpecSource(op), traitAspd: null,
  };
  for (const token of op.tokens ?? []) {
    const id = token.tokenId ?? token.id ?? token;
    const summon = ds.getToken(id, op.id, op.loadout);
    if (!summon) throw new Error('Missing summon for ' + slot);
    const owner = op.loadout.diy;
    const tokenKey = [id, 'diy', op.tokenOwner, owner.skillIndex, owner.uniEquipId, 'p' + defs.potential];
    defs.diyTokens[tokenKey.join('|')] = summon;
  }
}
writeFileSync(file, JSON.stringify(defs, encode));
