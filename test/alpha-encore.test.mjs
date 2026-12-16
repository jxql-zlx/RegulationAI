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
  assert.equal(bot._regulationAlpha, 'v0.3.0')
})

function drain(steps) {
  for (let i = 0; i < 1500; i++) {
    const step = steps.next()
    if (step.done) return step.value
  }
  assert.fail('Prep exceeded the step budget')
}

// Optional integration test. No start(), running scheduler, battles or training.
test('static four-seat prep exercises the downloaded economy, placement and scorer',
  { skip: process.env.REGULATION_TEST_ALPHA !== '1' }, async () => {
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
      assert.equal(ps._regulationAlpha, 'v0.3.0')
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
      assert.equal(pick[3], 'a')
      assert.ok(Number.isFinite(pick[2]))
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
    } finally {
      ai.stop()
    }
  })
