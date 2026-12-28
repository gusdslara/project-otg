import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import type { Engine } from '../../src/engine/index.ts'
import { commandDeployer } from '../../src/engine/process.ts'
import { createPublisher, type Publication } from '../../src/engine/publication.ts'
import { systemdScope } from '../../src/engine/scope.ts'
import { parseCommand } from '../../src/kanban/command.ts'
import { carrying, identify, living, signalTo } from '../../src/processes.ts'
import { scene, soma } from '../kanban/scene.ts'
import { errors, remoteEnv, skip, startPostgres, stopCluster, temporary, until } from '../kanban/support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })
const linux = process.platform === 'linux' ? false : 'só onde os processos aparecem em /proc'

/** A systemd-run that only writes down what it was asked and becomes the command, as the real one does with --scope. */
export function fakeSystemd(folder: string) {
  const bin = join(folder, 'bin'), log = join(folder, 'systemd-run.log')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'systemd-run'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "' + log + '"\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n')
  chmodSync(join(bin, 'systemd-run'), 0o755)
  return { env: { ...remoteEnv, PATH: bin + ':' + process.env.PATH }, asked: () => existsSync(log) ? readFileSync(log, 'utf8') : '' }
}

/** A card whose publication has two steps, says how many times each one ran and only finishes the first when it is told to. */
async function publishing({ systemd = false, second = '', settings = {} as Data, publishMs = 60_000 } = {}) {
  const s = await scene(message => {
    if (message.role === 'coder') {
      const at = s.repo.folder
      writeFileSync(join(message.cwd, 'um.sh'), 'printf 1 >> ' + at + '/conta\nuntil [ -e ' + at + '/solta ]; do sleep 0.05; done\n')
      writeFileSync(join(message.cwd, 'dois.sh'), 'printf 2 >> ' + at + '/conta\n' + second)
    }
    return soma(message)
  }, { deployCommand: 'SEGREDO_DO_PASSO=muito-secreto-2 sh um.sh && sh dois.sh', autoPublish: true, ...settings })
  const fake = fakeSystemd(s.repo.folder), folder = join(s.repo.folder, 'publicacoes')
  const deployer = { ...commandDeployer({ parse: parseCommand, folder, env: { ...fake.env, DEPLOY_TOKEN: 'muito-secreto-1' }, pollMs: 15, scope: systemd ? systemdScope(fake.env) : undefined }), async healthy() { return true } }
  const start = () => s.start({ deployer, publishMs })
  const count = () => existsSync(join(s.repo.folder, 'conta')) ? readFileSync(join(s.repo.folder, 'conta'), 'utf8') : ''
  const { id } = await s.create(s.project.id)
  const note = (): Data => s.diary.notes('published:')[0]?.data ?? {}
  const engine = start()
  await until(async () => { await engine.tick(); return count() === '1' }, 'primeiro passo')
  return { ...s, id, engine, fake, folder, start, count, note, deployer, release: () => writeFileSync(join(s.repo.folder, 'solta'), ''),
    working: () => carrying('OTG_PUBLICATION', String(note().run?.id)),
    async close() { for (const who of carrying('OTG_PUBLICATION', String(note().run?.id))) signalTo(who, 'SIGKILL'); await s.close() } }
}
type Publishing = Awaited<ReturnType<typeof publishing>>
const published = async (s: Publishing) => (await s.events(s.id)).filter(item => /^Publicado o commit/.test(item.text)).length

for (const systemd of [false, true]) test('o OTG para no meio da publicação e volta: ela termina os dois passos uma vez, e o card segue sozinho' + (systemd ? ', em unidade própria' : ''), { skip: skip || linux }, async () => {
  const s = await publishing({ systemd })
  try {
    const run: Publication = s.note().run
    const all = s.working()
    assert.ok(all.length >= 2 && all.some(who => who.pid === run.pid), 'o executor e o passo')
    // Its own session: whoever ends the group of the OTG does not reach it.
    assert.equal(Number(readFileSync('/proc/' + run.pid + '/stat', 'utf8').split(') ').at(-1)!.split(' ')[3]), run.pid)
    const shown = all.map(who => { try { return readFileSync('/proc/' + who.pid + '/cmdline', 'utf8') } catch { return '' /* A step may end in between. */ } }).join('\n') + s.fake.asked()
    assert.ok(!/muito-secreto/.test(shown), 'nenhum segredo em argumento de processo nem de unidade')
    for (const name of readdirSync(join(s.folder, run.id))) assert.equal(statSync(join(s.folder, run.id, name)).mode & 0o77, 0, name)
    assert.equal(systemd, new RegExp('--unit=' + run.unit).test(s.fake.asked()))
    await s.engine.stop()
    assert.ok(living(run), 'parar o OTG não a encerra')
    const back = s.start()
    for (let i = 0; i < 5; i++) await back.tick()
    assert.equal((await s.act(s.id, 'retry')).status, 409, 'não dá para tentar de novo com ela viva')
    assert.equal(s.count(), '1')
    // The second fall finds it finished.
    await back.stop()
    s.release()
    await until(() => !s.working().length)
    const done = await s.drive(s.start(), s.id, s.settled)
    assert.deepEqual([done.column, done.flag, s.count(), await published(s), s.hub.state.merges], ['delivered', null, '12', 1, 1])
    assert.deepEqual(readdirSync(s.folder), [], 'lido o resultado, a pasta sai')
  } finally { await s.close() }
})

test('parada geral no meio da publicação: ela termina, e o card segue para a conferência quando a parada acaba', { skip: skip || linux }, async () => {
  const s = await publishing({ publishMs: 30 })
  try {
    await s.client('POST', '/controls', { paused: true })
    for (let i = 0; i < 10; i++) { await s.engine.tick(); await wait(5) }
    assert.deepEqual([s.engine.running().length, s.working().length > 0], [1, true])
    await until(async () => (await s.events(s.id)).some(item => /A publicação passou de/.test(item.text)))
    s.release()
    await until(async () => { await s.engine.tick(); return !s.engine.running().length })
    assert.deepEqual([s.count(), await published(s)], ['12', 1])
    await s.client('POST', '/controls', { paused: false })
    const done = await s.drive(s.engine, s.id, s.settled)
    assert.deepEqual([done.column, s.count(), await published(s)], ['delivered', '12', 1])
  } finally { await s.close() }
})

test('só uma pessoa encerra a publicação, avisada de que pode ficar pela metade', { skip: skip || linux }, async () => {
  const s = await publishing()
  try {
    const refused = await s.act(s.id, 'pause')
    assert.deepEqual([refused.status, refused.body.force], [409, true])
    assert.match(refused.body.error, /pela metade/)
    await s.engine.tick()
    assert.ok(s.working().length)
    assert.equal((await s.client('POST', '/cards/' + s.id + '/action', { action: 'pause', force: true })).status, 200)
    await until(async () => { await s.engine.tick(); return !s.working().length }, 'encerrada')
    const card = await s.card(s.id)
    assert.deepEqual([card.flag, card.stage, card.deployment.state, s.count()], ['paused', 'publishing', 'failed', '1'])
    assert.match(card.flagReason, /pode ter ficado pela metade. Retomar publica de novo/)
    s.release()
    await s.act(s.id, 'resume')
    const done = await s.drive(s.engine, s.id, s.settled)
    assert.deepEqual([done.column, s.count()], ['delivered', '112'])
  } finally { await s.close() }
})

test('a máquina caiu no meio: sem processo e sem resultado, o card pergunta em vez de repetir', { skip: skip || linux }, async () => {
  const s = await publishing(), boot = join(s.repo.folder, 'boot')
  try {
    await s.engine.stop()
    // The programs go with the machine. What was theirs may belong to anybody after it starts again.
    for (const who of s.working()) signalTo(who, 'SIGKILL')
    writeFileSync(boot, '11111111-2222-3333-4444-555555555555\n')
    process.env.OTG_BOOT_ID_FILE = boot
    const back = s.start(), card = await s.drive(back, s.id, s.settled)
    assert.deepEqual([card.hold, s.count()], ['publish_uncertain', '1'])
    s.release()
    await s.act(s.id, 'retry')
    const done = await s.drive(back, s.id, s.settled)
    assert.deepEqual([done.column, s.count()], ['delivered', '112'])
  } finally { delete process.env.OTG_BOOT_ID_FILE; await s.close() }
})

test('publicação que falhou com o OTG parado é contada como falha, e só a pessoa a repete', { skip: skip || linux }, async () => {
  const s = await publishing({ second: 'echo servidor recusou\nexit 3\n' })
  try {
    await s.engine.stop()
    s.release()
    await until(() => !s.working().length)
    const back = s.start(), card = await s.drive(back, s.id, s.settled)
    assert.deepEqual([card.flag, card.hold, card.deployment.state, s.count()], ['failed', 'deploy', 'failed', '12'])
    assert.ok((await s.events(s.id)).some(item => /servidor recusou/.test(item.text)))
    for (let i = 0; i < 3; i++) await back.tick()
    assert.equal(s.count(), '12')
    await s.act(s.id, 'retry')
    await until(async () => { await back.tick(); return s.count() === '1212' })
  } finally { await s.close() }
})

test('executor: nada roda antes da ordem; morto no meio, o passo ainda é esperado e o fim fica sem resposta', { skip: linux }, async () => {
  const folder = temporary('executor'), publisher = createPublisher({ folder: join(folder, 'publicacoes'), pollMs: 15 }), signal = new AbortController().signal
  writeFileSync(join(folder, 'passo.sh'), 'echo rodou > feito\nuntil [ -e solta ]; do sleep 0.05; done\n')
  const input = { cwd: folder, steps: parseCommand('sh passo.sh'), env: process.env }
  try {
    const first = await publisher.prepare(input)
    await wait(100)
    assert.ok(publisher.alive(first.run) && !existsSync(join(folder, 'feito')))
    first.cancel()
    assert.equal(await publisher.follow(first.run, signal), 'never')
    assert.ok(!existsSync(join(folder, 'feito')))
    const second = await publisher.prepare(input)
    second.go()
    await until(() => existsSync(join(folder, 'feito')))
    signalTo(second.run, 'SIGKILL')
    await until(() => !living(second.run))
    assert.ok(publisher.alive(second.run), 'o comando ainda trabalha')
    writeFileSync(join(folder, 'solta'), '')
    assert.equal(await publisher.follow(second.run, signal), 'lost')
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('um número de processo reaproveitado nunca é encerrado', { skip: linux }, async () => {
  const other = spawn('sleep', ['30'], { stdio: 'ignore' }), folder = temporary('outro')
  try {
    const who = identify(other.pid!)!
    assert.ok(living(who))
    for (const stranger of [{ ...who, start: '1' }, { ...who, boot: '11111111-2222-3333-4444-555555555555' }]) assert.deepEqual([living(stranger), signalTo(stranger, 'SIGKILL'), signalTo(stranger, 'SIGKILL', true)], [false, false, false])
    const publisher = createPublisher({ folder })
    await publisher.stop({ ...who, start: '1', id: '0123456789abcdef', unit: null }, 50)
    await wait(50)
    assert.equal(other.exitCode ?? other.signalCode, null)
  } finally { other.kill(); rmSync(folder, { recursive: true, force: true }) }
})

test('parada pela pessoa: o passo que fecha bem não conta como publicado, e o seguinte não começa', { skip: linux }, async () => {
  const folder = temporary('parada'), publisher = createPublisher({ folder: join(folder, 'publicacoes'), pollMs: 15 }), signal = new AbortController().signal
  writeFileSync(join(folder, 'um.sh'), 'trap "exit 0" TERM\ntouch comecou\nwhile :; do sleep 0.05; done\n')
  writeFileSync(join(folder, 'dois.sh'), 'touch segundo\n')
  try {
    for (const command of ['sh um.sh && sh dois.sh', 'sh um.sh']) {
      rmSync(join(folder, 'comecou'), { force: true })
      const { run, go } = await publisher.prepare({ cwd: folder, steps: parseCommand(command), env: process.env })
      go()
      await until(() => existsSync(join(folder, 'comecou')))
      await publisher.stop(run)
      const end = await publisher.follow(run, signal)
      assert.equal(typeof end === 'string' ? end : end.code, null, command)
      assert.ok(!existsSync(join(folder, 'segundo')))
    }
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
