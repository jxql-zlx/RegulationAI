import assert from 'node:assert/strict'
import test from 'node:test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadEncore, encoreSeat } from '../src/alpha-encore.mjs'
import { coopStrategies, encoreCoopStrategies } from '../src/specialist-builds.mjs'

test('Encore is seat four only in the separate preset', () => {
  assert.deepEqual(encoreCoopStrategies, [
    'regulation-vision', 'regulation-victoria', 'regulation-egir', 'regulation-local'
  ])
  assert.equal(coopStrategies[2], 'regulation-raid')
  assert.equal(coopStrategies[3], 'regulation-egir')
})

test('only eligible Encore bots use the optional net', async () => {
  const match = { gd: { config: { version: { id: 'act3autochess@V3_1_1' } } } }
  const bot = { isBot: true }
  let calls = 0
  const ai = { setup() { calls++ }, stateOf: () => ({ errs: [] }) }
  const eligible = (player, name = 'encore', band = 'band_bonus') => encoreSeat(ai, match, player, name, band)
  assert.equal(eligible({ isBot: false }), false)
  assert.equal(eligible({ ...bot, _regulationBlocked: ['skillfulShip'] }), false)
  assert.equal(eligible(bot, 'dur-nar-courtyard'), false)
  assert.equal(eligible(bot, 'encore', 'band_limit'), false)
  assert.equal(eligible({ ...bot, gd: { config: { version: { id: 'act3autochess@V3_1' } } } }), false)
  assert.equal(encoreSeat(null, match, bot, 'encore', 'band_bonus'), false)
  assert.equal(await loadEncore('quintus-egir'), null)
  assert.equal(calls, 0)
  assert.equal(eligible(bot), true)
  assert.equal(calls, 1)
  assert.equal(bot._regulationAlpha, 'v0.3.1')
  const older = { isBot: true }
  assert.equal(encoreSeat({ ...ai, release: 'v0.3.0' }, match, older, 'encore', 'band_bonus'), true)
  assert.equal(older._regulationAlpha, 'v0.3.0')
})

function drain(steps) {
  for (let i = 0; i < 1500; i++) {
    const step = steps.next()
    if (step.done) return step.value
  }
  assert.fail('Prep exceeded the step budget')
}

// Use the other empty seats after checking isolation. Exercise candidate
// legality without advancing the match or applying any proposed actions.
async function checkCandidates(ai, match, data) {
  const candidates = await import(new URL('../training/econ/full/cands.mjs', pathToFileURL(ai.net)))
  const actions = p => candidates.enumerate(match, p, candidates.context(match, p), 'econ', {
    frozeThisPrep: false, fielded: new Set(), benched: new Set(), linked: new Set()
  }).map(c => c.act)
  const [full, equipment] = match.order.slice(1, 3)
  for (const p of [full, equipment]) {
    p.bandId = 'band_bonus'
    p.lp = 21
    p.funds = 31
    p.shop.level = 4
    p.rollShop()
  }
  const gd = match.gd
  const pair = full.shop.slots.find(s => s?.kind === 'chess' && !gd.isGolden(s.id)).id
  full.acquireChess(pair, { silent: true })
  full.acquireChess(pair, { silent: true })
  for (const id of Object.keys(data.chess)) {
    if (full.handSlot('chess') < 0) break
    if (gd.isGolden(id) || gd.chess(id)?.isDiy || gd.baseIdOf(id) === gd.baseIdOf(pair)) continue
    full.acquireChess(id, { silent: true })
  }
  assert.ok(full.handSlot('chess') < 0 && full.completesChessMerge(pair))
  assert.ok(!actions(full).some(a => a.kind === 'buy' && full.shop.slots[a.idx]?.kind === 'chess'))

  const normal = equipment.acquireChess(pair, { silent: true })
  const elite = equipment.acquireChess(gd.goldenIdOf(pair), { silent: true })
  for (const id of ['chess_item_5_04_e_a', 'chess_item_5_04_e_b']) {
    const item = equipment.acquireItem(id, { silent: true, requirePool: false })
    const choices = actions(equipment).filter(a => a.kind === 'equip' && a.item === item.uid)
    assert.ok(choices.some(a => a.target === normal.uid))
    assert.ok(!choices.some(a => a.target === elite.uid))
  }
}

// Optional integration test. No start(), running scheduler, battles or training.
test('static four-seat prep exercises the optional economy and greedy placement',
  { skip: process.env.REGULATION_TEST_ALPHA !== '1' || process.env.REGULATION_ALPHA_ENCORE !== '1' }, async () => {
    const host = resolve(process.env.REGULATION_TEST_HOST || 'runtime/Stronghold-Protocol-0.4.2')
    const get = name => import(pathToFileURL(resolve(host, name)).href)
    const { getVersionData } = await get('server/data.js')
    const log = { info() {}, debug() {}, warn() {}, error() {} }
    const data = getVersionData('act3autochess@V3_1_1', { log })
    const { setGameData } = await get('server/sim/content/support/index.js')
    setGameData(data)
    const { Match } = await get('server/match/Match.js')
    const { VirtualScheduler } = await get('server/match/scheduler.js')
    const { createRng } = await get('server/sim/rng.js')
    const { bountyDraftCards } = await get('server/match/choices.js')
    const installed = await get('server/match/alpha-encore.mjs')
    const ai = await installed.loadEncore('encore')
    assert.ok(ai, 'Install AlphaArk and deploy the local strategy first')
    const url = pathToFileURL(resolve(host, 'server/match/regulation-local.mjs'))
    url.searchParams.set('profile', 'encore')
    const { REGULATION_LOCAL_AI: bot } = await import(url.href)
    const seats = Array.from({ length: 4 }, (_, seat) => ({
      seat, playerId: 'static_' + seat, name: 'AI ' + seat, isBot: true
    }))
    const modeId = 'mode_multi_hard'
    const match = new Match({
      roomCode: 'OFFLINE', mode: 'coop', modeId, difficulty: data.config.modes[modeId].difficulty,
      seats, seed: 1702168, data, scheduler: new VirtualScheduler(), botStrategySeats: { 3: bot },
      send: () => true, broadcast() {}, onEnd() {}, log
    })
    const ps = match.order[3]
    const hooks = [match.botRehearsal, match.pickBotBondGroup, match._diyChoice]
    try {
      ps.bandId = bot.pickBand(match, ps)
      assert.equal(ps._regulationAlpha, 'v0.3.1')
      match.phase = 'PREP'
      match.round = 6
      ps.lp = 21
      ps.funds = 18
      ps.shop.level = 4
      const wave = data.waves.act3autochess_01
      match.wave = { ...wave, templateId: wave.id }
      ps.rollShop()
      const cards = bountyDraftCards(match.gd, createRng(417), 3, { bountyDraft: 'initial' }, 3)
        .map((card, idx) => ({ ...card, idx }))
      const allowed = cards.map(c => c.idx)
      assert.ok(allowed.includes(bot.pickCard(match, ps, cards, allowed)))
      assert.equal(ai.stateOf(ps).rounds.at(-1).t, 'card')
      const job = drain(bot.prepBegin(match, ps, {}))
      assert.ok(ai.stateOf(ps).prep.acts > 0 && ps.board.size > 0)
      drain(bot.prepEnd(match, ps, job))
      const { rounds, errs } = ai.stateOf(ps)
      assert.deepEqual(errs, [])
      const pick = rounds.at(-1).pick
      assert.equal(pick[3], 'b')
      assert.equal(pick[2], null) // Greedy placement runs without the previous scorer.
      assert.equal(pick[5], null)
      if (pick[0]) assert.equal(pick[1], 1)
      assert.equal(ps.ready, true)
      assert.deepEqual([match.botRehearsal, match.pickBotBondGroup, match._diyChoice], hooks)
      assert.ok(match.order.slice(0, 3).every(p => !p._regulationAlpha && !p._up))
      const banned = Object.create(match)
      banned.disabledBonds = [...match.disabledBonds, 'skillfulShip']
      bot.pickBand(banned, match.order[0])
      assert.ok(match.order[0]._regulationBlocked.includes('skillfulShip'))
      assert.equal(match.order[0]._regulationAlpha, undefined)
      assert.equal(ai.source, '48cda56acf9d1679130f1b853212dd436e85515c')
      await checkCandidates(ai, match, data)
    } finally {
      ai.stop()
      match.dispose()
    }
  })
