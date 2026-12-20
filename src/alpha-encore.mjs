import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'

const version = 'act3autochess@V3_1_1'
const tag = 'v0.3.1'
const host = fileURLToPath(new URL('../../', import.meta.url))
// Existing checkouts keep working until the user runs the updated installer.
const releases = [
  [tag, '48cda56acf9d1679130f1b853212dd436e85515c'],
  ['v0.3.0', '832e8b46e581e0ad26911746934d6c0d6ba3df75'],
  ['v0.3.0', '393a6cae23bc9e83455260c50568ac8325348459', true],
].map(([version, source, legacy]) => ({
  version, source, root: resolve(host, '..', 'alpha-ark-' + version + (legacy ? '' : '-' + source.slice(0, 8))),
}))
const release = releases.find(r => existsSync(join(r.root, 'local.json'))) ?? releases[0]
const { root } = release
const marker = join(root, 'local.json')
let cached

// The simulator's prep hooks are synchronous generators. Only inference runs in
// the worker. A timeout never selects a plan from a previous request.
export function placementClient(config) {
  let worker, idle
  const stop = () => {
    clearTimeout(idle)
    worker?.terminate()
    worker = null
  }
  function place(body) {
    if (!worker) {
      worker = new Worker(new URL('./alpha-placement.mjs', import.meta.url), {
        workerData: config, execArgv: []
      })
      worker.on('error', err => console.error('[AlphaArk]', err.message))
      worker.unref()
    }
    const buffer = new SharedArrayBuffer(65536)
    const flag = new Int32Array(buffer, 0, 1)
    worker.postMessage({ body, buffer })
    Atomics.wait(flag, 0, 0, 30000)
    const size = Atomics.load(flag, 0)
    if (size <= 0) {
      stop()
      throw new Error('AlphaArk placement timed out or response too large')
    }
    clearTimeout(idle)
    idle = setTimeout(stop, 60000)
    idle.unref()
    const result = Buffer.from(buffer, 4, size).toString('utf8')
    if (JSON.parse(result).error) stop()
    return result
  }
  return { place, stop }
}

async function load() {
  const config = JSON.parse(readFileSync(marker, 'utf8'))
  if (config.source !== release.source || config.version !== release.version ||
      resolve(config.host) !== resolve(host) || !existsSync(config.python))
    throw new Error('Unexpected host, release or Python runtime')
  for (const [name, expected] of Object.entries(config.sha256)) {
    const bytes = readFileSync(join(root, 'models', name))
    if (createHash('sha256').update(bytes).digest('hex') !== expected)
      throw new Error('Invalid release file: ' + name)
  }
  const { makeAI } = await import(pathToFileURL(join(root, 'training/demo/upeval_ai.mjs')).href)
  const { getVersionData } = await import(pathToFileURL(join(host, 'server/data.js')).href)
  const data = getVersionData(version, { log: { info() {}, debug() {}, warn: console.warn, error: console.error } })
  const client = placementClient({ root, host, python: config.python, version: config.version })
  const ai = await makeAI({ REPO: host, data, cfg: {
    net: join(root, 'models/econ-' + config.version), genPorts: [1],
    ...(config.version === tag ? { genMode: 'b' } : { genMode: 'a', genK: 16 }),
    place: client.place, autosell: false
  } })
  return { ...ai, source: config.source, release: config.version, stop: client.stop }
}

export async function loadEncore(profile) {
  if (!/^encore(?:-|$)/.test(profile) || process.env.REGULATION_ALPHA_ENCORE !== '1' || !existsSync(marker))
    return null
  cached ??= load().catch(error => {
    console.error('[AlphaArk] Using local Encore:', error.message)
    return null
  })
  return cached
}

export function encoreSeat(ai, match, player, build, band) {
  if (!ai || !player.isBot || build !== 'encore' || band !== 'band_bonus' ||
      (player.gd ?? match.gd).config.version?.id !== version || player._regulationBlocked?.length)
    return false
  try {
    ai.setup(match, player)
    if (ai.stateOf(player).errs.length) throw new Error(ai.stateOf(player).errs[0])
    player._regulationBuild = build
    player._regulationAlpha = ai.release ?? tag
    return true
  } catch (error) {
    console.error('[AlphaArk] Using local Encore:', error.message)
    return false
  }
}
