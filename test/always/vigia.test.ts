import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { endingsIn } from '../../src/watchdog.ts'
import { home, linux } from '../continuity/world.ts'
import { temporary } from '../kanban/support.ts'
import { freePort } from '../ports.ts'

const module = resolve(import.meta.dirname, '../../src/watchdog.ts')
/** A process with a watchdog of half a second, whose loop gets stuck when it is told to. */
function process_(file: string, code: string) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { startWatchdog } from ${JSON.stringify(module)}
const stuck = ms => { const end = performance.now() + ms; while (performance.now() < end); }
startWatchdog({ file: ${JSON.stringify(file)}, name: 'O teste', rules: { looks: 5, everyMs: 100, endings: 3, windowMs: 60000 } })
setInterval(() => {}, 1000)
${code}`], { stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  child.stdout.on('data', part => { said += part }); child.stderr.on('data', part => { said += part })
  return { child, said: () => said, end: once(child, 'exit') as Promise<[number | null, string | null]> }
}

test('o laço travado encerra o processo e fica anotado; o que só demora um pouco não', async () => {
  const file = join(temporary('vigia'), 'vigia.json')
  const slow = process_(file, "setTimeout(() => { stuck(250); setTimeout(() => { console.log('inteiro'); process.exit(0) }, 700) }, 300)")
  assert.deepEqual(await slow.end, [0, null])
  assert.match(slow.said(), /inteiro/)
  assert.equal(existsSync(file), false)
  const stuck = process_(file, 'setTimeout(() => stuck(20000), 300)')
  assert.deepEqual(await stuck.end, [null, 'SIGKILL'])
  assert.match(stuck.said(), /O teste parou de responder/)
  assert.equal(endingsIn(file).length, 1)
})

test('segurar o processo por muito tempo e soltar não o derruba: o vigia conta batidas, não relógio', { skip: linux }, async () => {
  const { child, end, said } = process_(join(temporary('vigia'), 'vigia.json'), "setTimeout(() => {}, 100)")
  await wait(500)
  child.kill('SIGSTOP'); await wait(3000); child.kill('SIGCONT')
  await wait(1500)
  assert.equal(child.exitCode ?? child.signalCode, null, said())
  child.kill('SIGKILL'); await end
})

test('depois de três encerramentos em meia hora ele para de encerrar e avisa', async () => {
  const file = join(temporary('vigia'), 'vigia.json'), now = Date.now()
  writeFileSync(file, JSON.stringify({ endings: [now - 3000, now - 2000, now - 1000] }))
  const { child, end, said } = process_(file, "setTimeout(() => { stuck(2000); setTimeout(() => { console.log('inteiro'); process.exit(0) }, 100) }, 300)")
  assert.deepEqual(await end, [0, null], String(child.signalCode))
  assert.match(said(), /travou 3 vezes em pouco tempo/)
  assert.match(said(), /agora só avisa/)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).endings.length, 3)
  // The ones of long ago do not count.
  writeFileSync(file, JSON.stringify({ endings: [now - 9e6, now - 8e6, now - 7e6] }))
  assert.deepEqual(await process_(file, 'setTimeout(() => stuck(20000), 300)').end, [null, 'SIGKILL'])
})

test('sem conseguir anotar a conta de encerramentos, o vigia avisa e não encerra: senão seria para sempre', async () => {
  const { child, end, said } = process_(join(temporary('vigia'), 'nao-existe', 'vigia.json'), "setTimeout(() => { stuck(2000); setTimeout(() => { console.log('inteiro'); process.exit(0) }, 100) }, 300)")
  assert.deepEqual(await end, [0, null], String(child.signalCode))
  assert.equal(said().match(/não conseguiu anotar/g)?.length, 1)
})

/** Loaded before the service: holds its loop during the first step of the database, and again when a file appears. */
const FIXTURE = (folder: string) => `import { existsSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
const stuck = ms => { const end = performance.now() + ms; while (performance.now() < end); }, before = DatabaseSync.prototype.exec
DatabaseSync.prototype.exec = function (sql) { if (/CREATE TABLE/.test(sql)) { DatabaseSync.prototype.exec = before; stuck(Number(process.env.MIGRA_MS)) } return before.call(this, sql) }
setInterval(() => { if (existsSync(${JSON.stringify(join(folder, 'trava'))})) { rmSync(${JSON.stringify(join(folder, 'trava'))}); stuck(1e9) } }, 100).unref()
`
// The real limit takes over a minute. OTG_TEST_WATCHDOG_REAL=1 waits for it.
const REAL = process.env.OTG_TEST_WATCHDOG_REAL === '1', looks = REAL ? 60 : 4, migration = REAL ? 90_000 : 7_000

for (const mode of ['host', 'relay'] as const) test(`${mode}: a migration demorada não é interrompida; o laço travado encerra o serviço`, { skip: linux }, async () => {
  const w = home(), port = await freePort(), file = join(w.path, 'servico.json'), fixture = join(w.path, 'trava.mjs')
  try {
    writeFileSync(fixture, FIXTURE(w.path))
    writeFileSync(file, JSON.stringify(mode === 'host' ? { id: 'casa', name: 'Casa', bind: '127.0.0.1', port, web: false, usage: false, autoProjects: false, projects: [], database: join(w.path, 'db.sqlite') } : { bind: '127.0.0.1', port, hosts: {} }), { mode: 0o600 })
    const main = resolve(import.meta.dirname, '../../src/main.ts'), started = performance.now()
    const child = spawn(process.execPath, ['--import', fixture, main, mode, file], { cwd: w.path, stdio: ['ignore', 'pipe', 'pipe'],
      env: { HOME: w.path, PATH: w.bin + ':/usr/bin:/bin', TMPDIR: join(w.path, 'tmp'), OTG_BOOT_ID_FILE: join(w.path, 'boot'), OTG_STATE_DIR: join(w.path, 'estado'), MIGRA_MS: String(migration), ...(REAL ? {} : { OTG_WATCHDOG_LOOKS: String(looks) }) } })
    let said = ''
    child.stdout.on('data', part => { said += part }); child.stderr.on('data', part => { said += part })
    w.keep(child)
    while (!/disponível\./.test(said)) { assert.equal(child.exitCode ?? child.signalCode, null, said); await wait(50) }
    if (mode === 'host') assert.ok(performance.now() - started > migration)
    await wait(1500)
    assert.equal(child.exitCode ?? child.signalCode, null, said)
    writeFileSync(join(w.path, 'trava'), '')
    const at = performance.now()
    assert.deepEqual(await once(child, 'exit'), [null, 'SIGKILL'])
    const took = (performance.now() - at) / 1000
    assert.ok(took >= looks - 1 && took <= looks + 10, 'saiu em ' + took + ' s')
    assert.match(said, /parou de responder/)
    assert.equal(endingsIn(join(w.path, 'estado/watchdog.json')).length, 1)
  } finally { await w.close() }
})
