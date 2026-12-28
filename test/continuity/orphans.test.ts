import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { runSteps } from '../../src/engine/process.ts'
import { systemdScope, testMemory } from '../../src/engine/scope.ts'
import { endOrphans, endTests, HOST_MARK, TEST_MARK } from '../../src/orphans.ts'
import { identify } from '../../src/processes.ts'
import { scene, soma } from '../kanban/scene.ts'
import { errors, skip, startPostgres, stopCluster, temporary, until } from '../kanban/support.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })
const linux = process.platform === 'linux' ? false : 'só onde os processos aparecem em /proc'
const gone = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null
const sleeper = (env: NodeJS.ProcessEnv) => spawn('sleep', ['60'], { env: { PATH: process.env.PATH, ...env }, stdio: 'ignore', detached: true })
const ready = (child: ChildProcess, name: string) => until(() => { try { return name === '' ? identify(child.pid!) && /^sleep/.test(readFileSync('/proc/' + child.pid + '/cmdline', 'utf8')) : readFileSync('/proc/' + child.pid + '/environ', 'utf8').includes(name) } catch { return false } })

test('na volta, os testes que ficaram são encerrados pelo número e pela hora de início; o resto fica', { skip: linux }, async () => {
  const mine = sleeper({ [TEST_MARK]: 'casa' }), other = sleeper({ [TEST_MARK]: 'outra' }), agent = sleeper({ [HOST_MARK]: 'casa' }), known = sleeper({}), stranger = sleeper({}), all = [mine, other, agent, known, stranger]
  try {
    await Promise.all([ready(mine, TEST_MARK), ready(other, TEST_MARK), ready(agent, HOST_MARK), ready(known, ''), ready(stranger, '')])
    const who = identify(known.pid!)!
    // The number of a test that is long gone now belongs to somebody else.
    assert.equal(await endTests('casa', [who, { ...identify(stranger.pid!)!, start: '1' }]), 2)
    await until(() => gone(mine) && gone(known))
    // Something that an agent left on purpose, such as a server, has the mark of the host and is not a test.
    assert.equal(await endOrphans('casa'), 0)
    assert.deepEqual([other, agent, stranger].map(gone), [false, false, false])
  } finally { for (const child of all) child.kill('SIGKILL') }
})

test('teste órfão de um card: o motor o encerra na volta e roda de novo do começo', { skip: skip || linux }, async () => {
  const s = await scene(message => {
    // Leaves its group, as a server started by a test does, and so survives the end of the one who asked for it.
    if (message.role === 'coder') writeFileSync(join(message.cwd, 'teste.sh'), 'printf x >> ' + s.repo.folder + '/rodou\nif [ ! -e ' + s.repo.folder + '/rapido ]; then setsid sleep 60 & echo $! > ' + s.repo.folder + '/pid; wait; fi\n')
    return soma(message)
  })
  try {
    const engine = s.start({ mark: 'marca-do-host' }), { id } = await s.create(s.project.id), file = join(s.repo.folder, 'pid')
    await until(async () => { await engine.tick(); return existsSync(file) && readFileSync(file, 'utf8').trim() })
    const lead = s.diary.run(id)!.testing
    assert.deepEqual(identify(lead.pid), lead, 'o diário sabe quem é')
    await engine.stop()
    const left = Number(readFileSync(file, 'utf8'))
    assert.ok(identify(left), 'ainda vivo')
    writeFileSync(join(s.repo.folder, 'rapido'), '')
    const done = await s.drive(s.start({ mark: 'marca-do-host' }), id, s.settled)
    assert.equal(identify(left), undefined)
    assert.deepEqual([done.column, done.flag, readFileSync(join(s.repo.folder, 'rodou'), 'utf8'), s.diary.run(id)!.testing ?? null], ['delivered', null, 'xx', null])
  } finally { await s.close() }
})

test('teste em unidade própria com limite de memória; sem systemd, roda do mesmo jeito', async () => {
  const folder = temporary('escopo'), log = join(folder, 'pedido')
  const tool = (body: string) => { writeFileSync(join(folder, 'systemd-run'), '#!/bin/sh\n' + body); chmodSync(join(folder, 'systemd-run'), 0o755) }
  const env = { PATH: folder + ':' + process.env.PATH, XDG_RUNTIME_DIR: '/run/de-mentira' }
  const run = () => runSteps([{ file: 'sh', args: ['-c', 'echo [$VALOR] [$XDG_RUNTIME_DIR] $OTG_TEST_OF'], env: { VALOR: 'secreto-do-passo' } }], { cwd: folder, env: { PATH: env.PATH, [TEST_MARK]: 'casa' }, timeoutMs: 10_000, scope: systemdScope(env) })
  try {
    tool('printf "%s\\n" "$*" >> "' + log + '"\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n')
    assert.deepEqual(await run(), { code: 0, output: '[secreto-do-passo] [] casa\n', timedOut: false })
    const asked = readFileSync(log, 'utf8')
    assert.match(asked, new RegExp('--user --scope --quiet --collect --unit=otg-teste-[0-9a-f]{8}\\.scope --property=MemoryMax=' + testMemory() + ' -- '))
    assert.ok(!asked.includes('secreto-do-passo'))
    // A session without the manager of the user: asked, refused, and the tests run anyway.
    tool('exit 1\n')
    assert.equal((await run()).output, '[secreto-do-passo] [] casa\n')
    tool('[ "$1" = --user ] || exit 1\nfor last; do :; done\n[ "$last" = true ] && exit 0\nkill -9 $$\n')
    assert.match((await run()).output, /encerrou os testes à força\. Cada card pode usar até [\d,]+ GB/)
    assert.equal(testMemory(8 * 1024 ** 3), Math.floor(8 * 1024 ** 3 * 0.6))
    assert.equal(testMemory(1024 ** 3), 1024 ** 3)
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
