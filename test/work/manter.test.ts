import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import type { HostContext } from '../../src/modules.ts'
import { durationOf } from '../../src/power/cli.ts'
import { createWork } from '../../src/work/index.ts'
import { createHolds } from '../../src/work/holds.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'

const MAIN = join(import.meta.dirname, '../../src/main.ts')

/** The part of the host that holds the machine, alone, with its socket in a folder of its own. */
function world() {
  const dir = mkdtempSync('/tmp/otgm-'), db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT)')
  const context = { db, stateDir: dir, services: {}, save() {}, projects: () => [], config: {} } as unknown as HostContext
  let module = createWork(context, [])
  const open = () => { const holds = createHolds(context); holds.open(); module = createWork(context, [holds.signal]); return holds }
  const running = new Set<ReturnType<typeof spawn>>()
  const otg = (...args: string[]) => {
    const child = spawn(process.execPath, [MAIN, 'manter-ligada', ...args], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir, OTG_STATE_DIR: dir, TZ: 'UTC' } })
    let out = '', err = ''
    running.add(child)
    child.stdout.setEncoding('utf8').on('data', text => { out += text }); child.stderr.setEncoding('utf8').on('data', text => { err += text })
    return Object.assign(new Promise<{ code: number | null; out: string; err: string }>(done => { child.once('close', code => { running.delete(child); done({ code, out: out.trim(), err: err.trim() }) }) }), { child, err: () => err })
  }
  const held = async () => { const { ready, busy } = await context.services.work!.prepare({ id: 'p', reason: 'idle' }); await context.services.work!.cancel('p'); return ready ? [] : busy }
  return { dir, context, open, otg, held, get module() { return module }, /** What the command left behind ends by itself when it sees this file. */ async end() { writeFileSync(join(dir, 'pode'), ''); await wait(150); for (const child of running) child.kill('SIGKILL'); db.close(); rmSync(dir, { recursive: true, force: true }) } }
}

test('otg manter-ligada segura pelo tempo pedido, aparece como pelo terminal, e quem administra solta', { timeout: 60_000 }, async () => {
  const w = world()
  try {
    assert.match((await w.otg('3h')).err, /não está ligado/)
    let holds = w.open()
    await until(() => existsSync(join(w.dir, 'work.sock')) && (statSync(join(w.dir, 'work.sock')).mode & 0o777) === 0o600)
    assert.equal((await w.otg()).out, 'Ninguém pediu pelo terminal para esta máquina ficar ligada.')
    const before = Date.now(), said = await w.otg('1h30', 'cópia', 'grande')
    assert.deepEqual([said.code, said.err], [0, ''])
    assert.match(said.out, /^A máquina não para sozinha até /)
    const [item] = await w.held()
    assert.deepEqual([item!.kind, item!.what], ['hold', { text: 'Mantida ligada pelo terminal: {{note}}', params: { note: 'cópia grande' } }])
    assert.ok(Math.abs(item!.until! - before - 90 * 60_000) < 20_000)
    assert.match((await w.otg()).out, /pelo terminal até .*\(cópia grande\)/)
    // It survives another start of the service.
    holds.close(); holds = w.open()
    assert.equal((await w.held())[0]!.id, item!.id)
    // There is no way to stop, to turn on nor to let go by the command.
    for (const args of [['parar'], ['--cancelar', item!.id!], ['25h'], ['0m'], ['--'], ['3']]) { const { code, err } = await w.otg(...args); assert.deepEqual([code, err.length > 0], [1, true], args.join(' ')) }
    assert.equal((await w.held()).length, 1)
    holds.close()
    // By the route, only who takes care of the machine.
    const work = createWork(w.context), { cancel } = w.context.services.work!
    assert.equal((await cancel(item!.id!, person('dev', { can: ['machines.power'] }))).released, false)
    assert.equal((await cancel(item!.id!, person('admin'))).released, true)
    assert.equal((await cancel(item!.id!, person('admin'))).released, false)
    await work.close!()
  } finally { await w.end() }
})

test('otg manter-ligada -- comando segura só enquanto ele roda, também se o OTG reinicia ou se o comando é morto', { timeout: 60_000 }, async () => {
  const w = world()
  try {
    let holds = w.open()
    const run = () => w.otg('--', process.execPath, '-e', "const fs = require('fs'); setInterval(() => { if (fs.existsSync('pode')) process.exit(7) }, 20)")
    let first = run()
    await until(async () => (await w.held()).length)
    const [item] = await w.held()
    // Only the name: what comes with it may be a secret.
    assert.deepEqual([item!.what, item!.until], [{ text: 'Mantida ligada pelo terminal enquanto roda {{command}}', params: { command: 'node' } }, undefined])
    holds.close()
    holds = w.open()
    assert.deepEqual(await w.held(), [])
    await until(async () => (await w.held()).length, 10_000)
    writeFileSync(join(w.dir, 'pode'), '')
    assert.equal((await first).code, 7)
    await until(async () => !(await w.held()).length)
    rmSync(join(w.dir, 'pode'))
    first = run()
    await until(async () => (await w.held()).length)
    first.child.kill('SIGKILL')
    await until(async () => !(await w.held()).length)
    holds.close()
    // Without the OTG the command runs all the same, and says that nobody holds the machine.
    writeFileSync(join(w.dir, 'pode'), '')
    const alone = await w.otg('--', process.execPath, '-e', 'setTimeout(() => process.exit(3), 300)')
    assert.deepEqual([alone.code, /só é segurada quando ele voltar/.test(alone.err)], [3, true])
    assert.equal((await w.otg('--', 'nao-existe')).code, 127)
  } finally { await w.end() }
})

test('os tempos que uma pessoa escreve', () => {
  assert.deepEqual(['3h', '90m', '45 min', '1h30', '1h30m', '24H'].map(durationOf), [180, 90, 45, 90, 90, 1440].map(minutes => minutes * 60_000))
  for (const text of ['3', 'h', '3 dias', '-1h', '1h300', '']) assert.equal(durationOf(text), undefined, text)
})
