import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { bootId } from '../../src/always/boot.ts'
import type { WorkService } from '../../src/modules.ts'
import { createRelay } from '../../src/relay.ts'
import { hostApp } from '../host-app.ts'
import { person } from '../people.ts'

const main = new URL('../../src/main.ts', import.meta.url).pathname
const folder = () => { const path = mkdtempSync(join(tmpdir(), 'otg-sempre-')); return { path, remove: () => rmSync(path, { recursive: true, force: true }) } }

test('otg dev, otg manter-ligada e otg doctor têm cada um o arquivo dele, e os dois primeiros não fingem que fizeram', () => {
  const { path, remove } = folder()
  try {
    const run = (...args: string[]) => { const { status, stdout, stderr } = spawnSync(process.execPath, [main, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path }, timeout: 20_000 }); return { status, out: stdout + stderr } }
    for (const [command, order] of [['dev', 'up'], ['manter-ligada', '3h']] as const) {
      const { status, out } = run(command, order)
      assert.deepEqual([status, out], [1, 'Não achei o OTG desta máquina.\n'], command)
      assert.match(run(command, '--help').out, new RegExp('^Uso: otg ' + command))
    }
    assert.match(run('doctor', '--help').out, /^Uso: otg doctor/)
    assert.match(run().out, /doctor\|dev\|manter-ligada\|/)
  } finally { remove() }
})

test('a partida da máquina vai no poll, e só ela: sem saber o que roda, a máquina não diz que está parada', async () => {
  const { path, remove } = folder(), file = join(path, 'boot_id'), kept = process.env.OTG_BOOT_ID_FILE
  const a = hostApp()
  try {
    writeFileSync(file, '1b4e28ba-2fa1-41d2-883f-0016d3cca427\n')
    process.env.OTG_BOOT_ID_FILE = file
    const info = a.host.pollInfo()
    assert.deepEqual([info.bootId, 'work' in info, 'cloud' in info], ['1b4e28ba-2fa1-41d2-883f-0016d3cca427', false, false])
    assert.doesNotMatch(JSON.stringify([(await a.call('GET', 'machine')).body, (await a.call('GET', 'inventory')).body]), /1b4e28ba/)
    for (const text of ['', 'uma frase qualquer', '../etc/passwd']) { writeFileSync(file, text); assert.equal(bootId(), undefined, text) }
    process.env.OTG_BOOT_ID_FILE = join(path, 'nada')
    assert.equal('bootId' in a.host.pollInfo(), false)
  } finally { if (kept === undefined) delete process.env.OTG_BOOT_ID_FILE; else process.env.OTG_BOOT_ID_FILE = kept; a.close(); remove() }
})

test('o preparo para parar chega a quem sabe o que roda, com o id da ação, e o que ela sabe entra no poll', async () => {
  const a = hostApp(), asked: unknown[] = [], work: WorkService = {
    now: () => ({ busy: [], idleSince: 5 }),
    prepare: async (stop, who) => { asked.push([stop, who?.id]); return { ready: true, until: 9, busy: [] } },
    cancel: async id => { asked.push(id); return { ready: false, busy: [] } },
    quiet: () => false, leaving: () => false, onCalm: () => () => {},
  }
  try {
    a.host.context.services.work = work
    assert.deepEqual(a.host.pollInfo().work, { busy: [], idleSince: 5 })
    const as = { principal: person('admin'), token: 'credencial-do-relay' }, call = (body: object) => a.call('POST', 'machine', body, as)
    assert.deepEqual((await call({ action: 'prepare-stop', id: 'a-1', sent: true, reason: 'idle', outro: 'x' })).body, { ready: true, until: 9, busy: [] })
    await call({ action: 'prepare-stop', id: 'a-1', sent: 'sim', reason: 'qualquer' })
    assert.deepEqual((await call({ action: 'cancel-stop', id: 'a-1' })).body, { ready: false, busy: [] })
    assert.deepEqual(asked, [[{ id: 'a-1', sent: true, reason: 'idle' }, 'admin-1'], [{ id: 'a-1' }, 'admin-1'], 'a-1'])
  } finally { a.close() }
})

test('o que um módulo do intermediador abre vem antes da porta, e quem não abre nada não espera', async () => {
  const opened: string[] = []
  // The modules of the product open things of their own; what counts is what these two add.
  const plain = createRelay({}), own = plain.opening.length
  await plain.close()
  const relay = createRelay({}, undefined, undefined, undefined, undefined, { modules: [() => ({ open: async () => { opened.push('nuvem') } }), () => ({})] })
  try {
    assert.equal(relay.opening.length, own + 1)
    for (const open of relay.opening) await open()
    assert.deepEqual(opened, ['nuvem'])
  } finally { await relay.close() }
})
