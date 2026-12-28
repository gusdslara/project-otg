import { spawn } from 'node:child_process'
import { closeSync, existsSync, fsyncSync, ftruncateSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

// Runs a publication from beginning to end, whatever happens to the OTG that asked for it. It is a program of its own, with the folder
// of this publication as the only argument, and only uses Node: an update may replace every other file of the OTG while it works.

const MOST = 8 * 1024 * 1024, KEPT = 256 * 1024
const folder = process.argv[2]!
process.umask(0o077)
// Ending it halfway is for a person to decide, and then the command itself is ended; this one still writes how it finished.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => {})

/** Appears complete or does not appear, also when the machine loses power. */
async function put(name: string, data: unknown) {
  const path = join(folder, name)
  for (let attempt = 0; ; attempt++) {
    try {
      const file = openSync(path + '.novo', 'w', 0o600)
      try { writeSync(file, JSON.stringify(data)); fsyncSync(file) } finally { closeSync(file) }
      return renameSync(path + '.novo', path)
    // A full disk may be the very reason why the publication failed, and somebody may clean it.
    } catch (error) { if (attempt >= 60) throw error; await wait(5000) }
  }
}

/** The output goes straight to the file, which nobody watches for days; only its end matters. */
function trim() {
  const path = join(folder, 'saida')
  try {
    const { size } = statSync(path)
    if (size <= MOST) return
    const file = openSync(path, 'r+')
    try {
      const tail = Buffer.alloc(KEPT)
      const read = readSync(file, tail, 0, KEPT, size - KEPT)
      ftruncateSync(file, 0)
      writeSync(file, tail, 0, read, 0)
    } finally { closeSync(file) }
  } catch { /* The next time. */ }
}

const { cwd, steps } = JSON.parse(readFileSync(join(folder, 'plano'), 'utf8')) as { cwd: string; steps: { file: string; args: string[]; env?: Record<string, string> }[] }
await put('pronto', { pid: process.pid })
// Nothing runs before the OTG has written down that it will. If it dies first, the channel closes and nothing was done.
const go = await new Promise<boolean>(done => {
  let said = ''
  process.stdin.on('data', chunk => { said += chunk; if (said.includes('\n')) done(true) })
  process.stdin.on('end', () => done(said.includes('\n')))
  process.stdin.on('error', () => done(false))
})
process.stdin.destroy()
rmSync(join(folder, 'plano'), { force: true })
if (!go) {
  await put('fim', { never: true })
  process.exit(0)
}

const timer = setInterval(trim, 5000)
/** Written by the one who stops it, before the command is ended. */
const stopped = () => existsSync(join(folder, 'parar'))
let end: { code: number | null; signal?: string | null; stopped?: boolean } = { code: 0 }
for (const step of steps) {
  if (stopped()) break
  end = await new Promise(done => {
    const child = spawn(step.file, step.args, { cwd, env: { ...process.env, ...step.env }, stdio: ['ignore', 'inherit', 'inherit'] })
    child.on('error', error => { console.error('Não foi possível executar ' + step.file + ': ' + ((error as NodeJS.ErrnoException).code ?? 'erro')); done({ code: 127 }) })
    child.on('exit', (code, signal) => done({ code, signal }))
  })
  if (end.code !== 0) break
}
clearInterval(timer)
// Whatever the code was, nobody knows how far a stopped one got.
if (stopped()) end = { ...end, code: null, stopped: true }
await put('fim', { ...end, at: Date.now() })
process.exit(0)
