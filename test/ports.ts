import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const folder = join(tmpdir(), 'otg-portas-' + (process.getuid?.() ?? 0)), mine: string[] = []
process.on('exit', () => { for (const mark of mine) rmSync(mark, { force: true }) })
const runs = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

/**
 * A port of 127.0.0.1 that is of this process until it ends, also while the service that uses it is down: the other test files, which run
 * beside it, choose another one. Below the range the system lends to any connection, which would take it at any moment.
 */
export async function freePort(): Promise<number> {
  mkdirSync(folder, { recursive: true })
  for (;;) {
    const port = 20_000 + randomInt(12_000), mark = join(folder, String(port))
    try { writeFileSync(mark, String(process.pid), { flag: 'wx' }) } catch {
      // Left by a process that was killed. Whoever takes it away tries another port, so two never end with the same one.
      try { if (!runs(Number(readFileSync(mark, 'utf8')))) rmSync(mark, { force: true }) } catch { /* It has just been given back. */ }
      continue
    }
    mine.push(mark)
    const probe = createServer().listen(port, '127.0.0.1')
    const free = await once(probe, 'listening').then(() => true, () => false)
    if (free) { await new Promise(done => probe.close(done)); return port }
  }
}
