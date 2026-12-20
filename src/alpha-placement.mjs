// A private, single-threaded inference process. No listening port or external service.
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { parentPort, workerData } from 'node:worker_threads'

const { python, root, host, version } = workerData
const placement = version === 'v0.3.1'
  ? [join(root, 'models/placement-v0.2.0.pt'), '--mode', 'b', '--rate-b', '0']
  : [join(root, 'models/placement-v0.1.0.pt'), '--mode', 'a', '--K', '16',
    '--gate', '0', '--a-leader', 'greedy', '--scorer', join(root, 'models/placement-scorer-v0.1.0.pt')]
const child = spawn(python, [
  '-B', '-u', join(root, 'training/train/gen/local_infer.py'),
  ...placement, '--threads', '1'
], {
  windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], cwd: root,
  env: { ...process.env, SP_REPO: host, SH_TABLES: join(root, 'engine/tables_v3_1_1.json'),
    ECON_VERSION: 'act3autochess@V3_1_1', PYTHONUTF8: '1', OMP_NUM_THREADS: '1',
    OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1', TORCH_FORCE_WEIGHTS_ONLY_LOAD: '1' }
})

let pending
let stopped = false
function reply(line) {
  if (!pending) return
  const bytes = Buffer.from(line)
  const flag = new Int32Array(pending, 0, 1)
  if (bytes.length <= pending.byteLength - 4) new Uint8Array(pending, 4).set(bytes)
  Atomics.store(flag, 0, bytes.length <= pending.byteLength - 4 ? bytes.length : -1)
  Atomics.notify(flag, 0)
  pending = null
}
function fail() {
  stopped = true
  reply('{"error":"placement process stopped"}')
}
child.on('error', fail)
child.on('exit', fail)
child.stdin.on('error', fail)
createInterface({ input: child.stdout }).on('line', line => {
  if (line.startsWith('{')) reply(line)
})
parentPort.on('message', ({ body, buffer }) => {
  pending = buffer
  if (stopped) fail()
  else child.stdin.write(body + '\n')
})
parentPort.on('close', () => child.stdin.end())
