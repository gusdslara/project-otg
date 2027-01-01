import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Unit } from '../../shared/contract.ts'
import type { Busy, StopReply, WorkReport } from '../../shared/work.ts'
import type { Activity } from '../../src/modules.ts'
import { places } from '../../src/system/places.ts'
import { createWork, forPoll, STOPPING, workClock, workTiming } from '../../src/work/index.ts'
import { forget } from '../../src/work/programs.ts'
import type { Signal } from '../../src/work/signal.ts'
import { packages, ssh } from '../../src/work/signals/programs.ts'
import { processes } from '../../src/work/signals/processes.ts'
import { terminals } from '../../src/work/signals/terminals.ts'
import { hostApp, until } from '../host-app.ts'
import { person } from '../people.ts'

const TIMES = { ...workTiming }, { now } = workClock
afterEach(() => { Object.assign(workTiming, TIMES); workClock.now = now; Object.assign(places, { root: '' }); forget() })

const as = (who = person('admin')) => ({ principal: who, token: 'credencial-do-relay' })
/** The host with a system of pretend, where nobody is by ssh and nothing is being installed. */
function quietHost(options: Parameters<typeof hostApp>[0] = {}) {
  const root = mkdtempSync(join(tmpdir(), 'otg-trabalho-')), put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
  mkdirSync(join(root, 'bin')); put('proc/1/cmdline', '/sbin/init\0')
  // Without the programs of the real system there are no services nor containers to be seen.
  const saved = { PATH: process.env.PATH, DOCKER_HOST: process.env.DOCKER_HOST }
  for (const [name, path] of [['sh', '/bin/sh'], ['cat', '/bin/cat'], ['sleep', '/bin/sleep'], ['node', process.execPath]]) symlinkSync(path!, join(root, 'bin', name!))
  Object.assign(process.env, { PATH: join(root, 'bin'), DOCKER_HOST: 'unix://' + join(root, 'nada') })
  places.root = root
  const a = hostApp(options)
  const work = () => a.host.context.services.work!
  const ask = async (action: 'prepare-stop' | 'cancel-stop', more: object = {}) => { const { status, body } = await a.call('POST', 'machine', { action, id: 'a-1', ...more }, as()); return { status, ...body as unknown as StopReply & { error?: string } } }
  return Object.assign(a, { put, work, ask, report: async (who = person('admin')) => (await a.call('GET', 'machine/work', {}, as(who))).body as unknown as WorkReport, end() { a.close(); for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value; rmSync(root, { recursive: true, force: true }) } })
}
const talk = (more: Partial<Activity['talks'][number]>): Activity['talks'][number] => ({ id: 's', title: 'x', project: 'otg', owner: null, general: false, card: null, state: 'working', ...more })
const site = (name: string, project?: string): Unit => ({ id: 'docker:' + name, kind: 'container', name, ports: [], urls: ['https://' + name + '.exemplo.com/'], state: 'running', actions: [], ...(project ? { project } : {}) }) as Unit

test('a lista junta tudo o que roda, e cada pessoa vê só o que é dela', async () => {
  const a = quietHost()
  try {
    const { context } = a.host
    mkdirSync(join(a.path, 'segredo'))
    const other = context.addProject({ name: 'segredo', path: join(a.path, 'segredo') }), now = Date.now()
    context.activity = () => ({
      talks: [talk({ title: 'Trocar o rodapé' }), talk({ id: 's2', title: 'Plano sigiloso', project: other.id }), talk({ id: 's3', title: 'Assunto pessoal', project: null, owner: 'outra', general: true }), talk({ id: 's4', title: 'Escolher a cor', state: 'asking', until: now + 1000 }), talk({ id: 's5', title: 'Do card', card: 'c-7' })],
      servers: [{ name: 'OTG', project: 'otg', since: now }], tunnels: [{ port: 5173, since: now }],
    })
    context.services.cards = { running: () => [{ card: 'c-7', number: 7, stage: 'testing', publishing: false, project: 'otg' }, { card: 'c-8', number: 8, stage: 'publishing', publishing: true, project: other.id }] }
    context.services.units = { list: async () => [site('loja', 'otg'), site('oculto', other.id)], get: async () => undefined }
    const all = await a.report()
    // A general conversation is private also from an administrator: it counts, without saying of whom it is.
    assert.equal(all.others, 1)
    assert.doesNotMatch(JSON.stringify(all), /pessoal|outra/)
    const words = (list: Busy[]) => list.map(({ kind, what }) => kind + ' ' + what.text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(what.params?.[name])))
    assert.deepEqual(words(all.busy).sort(), ['dev Servidor de desenvolvimento de OTG', 'publishing Card #8, publicando', 'question Conversa “Escolher a cor”, esperando uma resposta', 'session Conversa “Plano sigiloso”', 'session Conversa “Trocar o rodapé”',
      'site loja, em loja.exemplo.com', 'site oculto, em oculto.exemplo.com', 'test Card #7, testando', 'tunnel Túnel da porta 5173'])
    // The conversation of a card in course is told by the card, once.
    assert.doesNotMatch(JSON.stringify(all), /Do card/)
    assert.equal(all.idleSince, null)
    const dev = await a.report(person('dev', { projects: ['otg'], folders: [a.project] }))
    assert.doesNotMatch(JSON.stringify(dev), /sigiloso|segredo|oculto|pessoal|#8|"number":8|5173/)
    assert.equal(dev.busy.length + dev.others, 10)
    assert.ok(dev.busy.some(({ what }) => what.params?.title === 'Trocar o rodapé'))
    // Whoever prepares the stop sees the same cut.
    const { body } = await a.call('POST', 'machine', { action: 'prepare-stop', id: 'corte' }, as(person('dev', { projects: ['otg'], folders: [a.project], can: [...person('dev').can, 'machines.power'] })))
    assert.doesNotMatch(JSON.stringify(body), /sigiloso|segredo|oculto|pessoal|"number":8/)
    assert.equal((body as unknown as StopReply).busy.length, 10)
  } finally { a.end() }
})

test('o que não pôde ser lido conta como ocupado, e o que só cai junto não segura', async () => {
  const a = quietHost()
  try {
    let broken = true
    const signals: Signal[] = [
      { everyMs: 1000, failed: { text: 'Não deu para conferir.' }, read() { if (broken) throw new Error('x'); return [] } },
      { failed: { text: 'x' }, read: () => [{ kind: 'site', what: { text: 'loja' }, project: null, holds: false }] },
    ]
    const module = createWork(a.host.context, signals), work = a.host.context.services.work!
    // Before the first look nobody knows, and that is not "stopped".
    assert.equal(work.now(), undefined)
    module.start!()
    await until(() => work.now())
    assert.deepEqual([work.now()!.busy.map(({ kind }) => kind), work.now()!.idleSince], [['site', 'unknown'], null])
    assert.equal((await work.prepare({ id: 'p', reason: 'idle' })).ready, false)
    assert.equal(work.quiet(), false)
    broken = false
    const answer = await work.prepare({ id: 'p', reason: 'idle' })
    assert.deepEqual([answer.ready, answer.busy.map(({ kind }) => kind)], [true, ['site']])
    assert.ok(work.now()!.idleSince! <= Date.now())
    await module.close!()
  } finally { a.end() }
})

test('uma leitura que não volta não segura a resposta e conta como ocupada', async () => {
  const a = quietHost()
  try {
    workTiming.readMs = 30
    const module = createWork(a.host.context, [{ everyMs: 1000, failed: { text: 'Demorou.' }, read: () => new Promise(() => {}) }]), work = a.host.context.services.work!
    module.start!()
    assert.deepEqual((await until(() => work.now())).busy, [{ kind: 'unknown', what: { text: 'Demorou.' }, project: null }])
    await module.close!()
  } finally { a.end() }
})

test('o preparo vence sozinho, repetir renova, outro id espera, e cancelar volta ao normal', { timeout: 120_000 }, async t => {
  // The hour only moves when the test says so: a loaded machine takes its time to measure, and that is not what is looked at here.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  let on = 1000
  workClock.now = () => on
  const pass = (ms: number) => { on += ms; t.mock.timers.setTime(Date.now() + ms) }
  const a = quietHost()
  try {
    Object.assign(workTiming, { preparedMs: 900, readyMs: 100, sentMs: 2400 })
    let calm = 0
    a.work().onCalm(() => { calm++ })
    const first = await a.ask('prepare-stop')
    assert.equal(first.ready, true)
    assert.ok(first.until! <= Date.now() + 100)
    const other = await a.ask('prepare-stop', { id: 'b-2' })
    assert.deepEqual([other.status, /já está sendo preparada/.test(other.error!), other.held], [409, true, 'a-1'])
    for (let i = 0; i < 4; i++) { pass(350); assert.equal((await a.ask('prepare-stop')).ready, true) }
    pass(850)
    assert.deepEqual([a.work().quiet(), calm], [true, 0])
    // Nobody renewed it.
    pass(50)
    await until(() => calm)
    assert.equal(a.work().quiet(), false)
    await a.ask('prepare-stop')
    // The cancelling of another stop changes nothing.
    const wrong = await a.ask('cancel-stop', { id: 'b-2' })
    assert.deepEqual([wrong.released, wrong.held, a.work().quiet()], [false, 'a-1', true])
    // Only who manages the machine is told which one it is, and with it ends what somebody else began.
    const dev = (await a.call('POST', 'machine', { action: 'cancel-stop', id: 'b-2' }, as(person('dev', { can: [...person('dev').can, 'machines.power'] })))).body
    assert.deepEqual([dev.released, 'held' in dev], [false, false])
    const right = await a.ask('cancel-stop', { id: wrong.held })
    assert.deepEqual([right.released, 'held' in right], [true, false])
    assert.deepEqual([a.work().quiet(), calm], [false, 2])
    // Once the provider was called the machine stays quiet for longer, and asking again without "sent" does not shorten it.
    await a.ask('prepare-stop', { sent: true })
    await a.ask('prepare-stop')
    pass(2350)
    assert.equal(a.work().quiet(), true)
    pass(50)
    assert.equal(a.work().quiet(), false)
    // The hour of the machine is corrected in the middle, to either side: the stop lasts the same.
    await a.ask('prepare-stop')
    t.mock.timers.setTime(Date.now() - 3_600_000); on += 850
    assert.equal(a.work().quiet(), true)
    on += 50
    assert.equal(a.work().quiet(), false)
    await a.ask('prepare-stop')
    t.mock.timers.setTime(Date.now() + 7_200_000)
    assert.equal(a.work().quiet(), true)
  } finally { a.end() }
})

test('o que vai no poll cabe no que o intermediador aceita, e continua dizendo se algo segura a máquina', async () => {
  const item = (kind: Busy['kind'], i: number, more: Partial<Busy> = {}): Busy => ({ kind, what: { text: 'Conversa “{{title}}”', params: { title: 'Trabalho em andamento ' + i } }, project: 'otg', ...more })
  const many = { busy: [...Array.from({ length: 1200 }, (_, i) => item('site', i, { holds: false })), item('session', 1)], idleSince: null }, sent = forPoll(many)
  assert.ok(JSON.stringify(many).length > 100_000 && JSON.stringify(sent).length < 61_000)
  // What holds the machine goes first, so nobody reads a list where nothing does.
  assert.deepEqual([sent.busy[0], sent.idleSince, sent.busy.length > 100], [many.busy.at(-1), null, true])
  const few = { busy: [item('site', 1, { holds: false })], idleSince: 5 }
  assert.deepEqual(forPoll(few), few)
  const a = quietHost()
  try {
    a.host.context.services.work = { ...a.work(), now: () => many }
    assert.deepEqual(a.host.pollInfo().work, sent)
  } finally { a.end() }
})

test('com "sent", o host que reinicia antes da máquina continua quieto; na partida seguinte ele trabalha', async () => {
  const saved = process.env.OTG_BOOT_ID_FILE, a = quietHost()
  try {
    const boot = join(a.path, 'boot')
    writeFileSync(boot, '11111111-1111-4111-8111-111111111111\n')
    process.env.OTG_BOOT_ID_FILE = boot
    await a.ask('prepare-stop')
    a.restart()
    assert.equal(a.work().quiet(), false)
    await a.ask('prepare-stop', { sent: true })
    a.restart()
    assert.equal(a.work().quiet(), true)
    a.restart(() => writeFileSync(boot, '22222222-2222-4222-8222-222222222222\n'))
    assert.equal(a.work().quiet(), false)
  } finally { if (saved === undefined) delete process.env.OTG_BOOT_ID_FILE; else process.env.OTG_BOOT_ID_FILE = saved; a.end() }
})

test('quieto, o host recusa turno novo, guarda o que a IA escreveu e segura a fila até voltar', async () => {
  const a = quietHost()
  try {
    const old = await a.start('primeira')
    await a.line(old.id, 'done')
    const session = await a.start('espera')
    await a.line(session.id, 'working')
    await until(() => (a.store as unknown as { page(id: string): unknown[] }).page(session.id).length)
    assert.equal((await a.ask('prepare-stop')).ready, true)
    for (const [route, body] of [['start', { project: 'otg', agent: 'antigravity', text: 'nova' }], ['message', { session: old.id, text: 'mais' }], ['resume', { session: old.id }]] as const) {
      const { status, body: said } = await a.call('POST', route, body)
      assert.deepEqual([route, status, said.error], [route, 409, STOPPING])
    }
    // Nothing was created by the refusal.
    assert.equal((await a.call('GET', 'inventory')).body.sessions.length, 2)
    assert.equal((await a.call('POST', 'message', { session: session.id, text: 'depois' })).body.queued, true)
    writeFileSync(join(a.path, 'pode'), '')
    await until(() => a.store.between().length)
    await wait(120)
    assert.equal(a.prompts().length, 2)
    assert.deepEqual((await a.report()).busy.filter(({ kind }) => kind !== 'person').map(({ kind }) => kind), ['queue'])
    await a.ask('cancel-stop')
    await a.line(session.id, 'done')
    assert.equal(a.prompts().at(-1), 'depois')
  } finally { a.end() }
})

test('o preparo grava o texto que ainda estava só na memória', async () => {
  const a = quietHost()
  try {
    const session = await a.start('metade espera')
    await a.line(session.id, 'working')
    a.host.context.save()
    await a.ask('prepare-stop', { sent: true })
    // A machine that is cut now finds the conversation again and goes on.
    a.restart(() => writeFileSync(join(a.path, 'pode'), ''))
    assert.equal(a.work().quiet(), true)
    await wait(200)
    assert.equal(a.prompts().length, 1)
    assert.equal((await a.report()).busy.find(({ kind }) => kind === 'queue')?.what.text, 'Conversa “{{title}}”, esperando para continuar')
    await a.ask('cancel-stop')
    await until(() => a.prompts().length === 2)
  } finally { a.end() }
})

test('publicação segura até quem clicou em parar; o resto, só a parada por falta de uso', async () => {
  const a = quietHost()
  try {
    let publishing = true
    a.host.context.services.cards = { running: () => [{ card: 'c', number: 3, stage: 'publishing', publishing, project: null }] }
    assert.deepEqual([(await a.ask('prepare-stop', { reason: 'person' })).ready, a.work().quiet()], [false, true])
    publishing = false
    assert.equal((await a.ask('prepare-stop', { reason: 'person' })).ready, true)
    await a.ask('cancel-stop')
    assert.deepEqual([(await a.ask('prepare-stop', { reason: 'idle' })).ready, a.work().quiet()], [false, false])
    a.host.context.services.cards = { running: () => { throw new Error('sem diário') } }
    // Without knowing whether something is being published, nobody cuts it.
    assert.equal((await a.ask('prepare-stop', { reason: 'person' })).ready, false)
  } finally { a.end() }
})

test('o poll leva o que roda, e uma conversa que terminou solta a máquina', async () => {
  const a = quietHost()
  try {
    await until(() => a.host.pollInfo().work)
    assert.equal(typeof a.host.pollInfo().work!.idleSince, 'number')
    const session = await a.start('espera')
    const { work } = a.host.pollInfo()
    // Whoever wrote is still there for a while.
    assert.deepEqual([work!.busy.map(({ kind, project }) => [kind, project]), work!.idleSince], [[['session', 'otg'], ['person', null]], null])
    writeFileSync(join(a.path, 'pode'), '')
    await a.line(session.id, 'done')
    assert.deepEqual(a.host.pollInfo().work!.busy.map(({ kind }) => kind), ['person'])
    const asking = await a.start('permissão')
    await a.line(asking.id, 'permission')
    const [question] = a.host.pollInfo().work!.busy
    assert.equal(question.kind, 'question')
    assert.ok(question.until! > Date.now() + 11 * 3_600_000)
  } finally { a.end() }
})

test('ssh, mosh e pacotes vêm do que roda na máquina; quem só espera a senha não conta', async () => {
  const a = quietHost()
  try {
    const run = (pid: number, ...args: string[]) => a.put('proc/' + pid + '/cmdline', args.join('\0') + '\0')
    a.put('proc/stat', 'cpu 1\nbtime 1700000000\n')
    run(1, '/sbin/init'); run(10, 'sshd: /usr/sbin/sshd -D [listener]'); run(11, 'sshd: ana [priv]'); run(12, 'sshd: ana@pts/0'); run(13, 'sshd-session: bia@notty'); run(14, 'mosh-server', 'new')
    run(20, '/usr/bin/python3', '/usr/share/unattended-upgrades/unattended-upgrade-shutdown', '--wait-for-signal'); run(21, 'apt-get', 'install', 'x')
    // What only asks, as the OTG does for its warnings, installs nothing. In doubt it is an installation.
    run(22, 'apt-get', '-s', '-o', 'Debug::NoLocking=true', 'dist-upgrade'); run(23, 'dpkg', '--print-foreign-architectures'); run(24, '/usr/bin/python3', '/usr/bin/dnf', '-q', 'check-upgrade'); run(25, 'zypper', '--quiet', 'list-updates')
    run(26, '/usr/bin/python3', '/usr/bin/dnf', '-q', 'install', 'info'); run(27, 'dpkg', '--configure', '-a')
    a.put('proc/12/stat', '12 (sshd: (ana)) S 1 1 1 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 6000 0')
    const words = async (signal: Signal) => (await signal.read(a.host.context)).map(({ what }) => Object.values(what.params ?? { mosh: 1 })[0])
    forget()
    assert.deepEqual(await words(ssh), ['ana', 'bia', 1])
    assert.equal((await ssh.read(a.host.context))[0].since, 1700000060_000)
    assert.deepEqual(await words(packages), ['apt-get', 'dnf', 'dpkg'])
    // A system that shows each person only what is theirs: nobody knows who is in, and that is not "nobody".
    rmSync(join(places.root, 'proc/1'), { recursive: true })
    forget()
    for (const signal of [ssh, packages]) await assert.rejects(async () => signal.read(a.host.context))
    rmSync(join(places.root, 'proc'), { recursive: true })
    forget()
    await assert.rejects(async () => ssh.read(a.host.context))
  } finally { a.end() }
})

test('programa pesado fora do painel conta; o parado, o de um serviço e o que terminou, não', async () => {
  const a = quietHost()
  try {
    a.put('proc/stat', 'btime 1700000000\n')
    const put = (pid: number, ticks: number, group = 'user.slice/user-1000.slice/session-3.scope', start = 100) => { a.put('proc/' + pid + '/cmdline', 'programa' + pid + '\0'); a.put('proc/' + pid + '/cgroup', '0::/' + group + '\n'); a.put('proc/' + pid + '/stat', pid + ' (x) R 1 1 1 0 -1 0 0 0 0 0 ' + ticks + ' 0 0 0 20 0 1 0 ' + start + ' 0') }
    let now = 0
    const signal = processes(() => now), names = async () => { forget(); return (await signal.read(a.host.context)).map(({ what }) => what.params!.name) }
    put(50, 0); put(51, 0); put(52, 0, 'system.slice/nginx.service'); put(53, 0, 'system.slice/docker-abc.scope')
    assert.deepEqual(await names(), [])
    now = 60_000
    put(50, 5000); put(51, 10); put(52, 5000, 'system.slice/nginx.service'); put(53, 5000, 'system.slice/docker-abc.scope')
    assert.deepEqual(await names(), ['programa50'])
    // The same number, taken by another program: its count starts over.
    now = 120_000
    put(50, 20_000, undefined, 999)
    assert.deepEqual(await names(), [])
  } finally { a.end() }
})

test('o que a IA deixou rodando no serviço do OTG conta; o agente e o servidor de desenvolvimento, não', async () => {
  const a = quietHost()
  try {
    a.put('proc/stat', 'btime 1700000000\n')
    const OTG = 'user.slice/user-1000.slice/user@1000.service/app.slice/otg-host.service'
    const put = (pid: number, ticks: number, args = ['programa' + pid], parent = 1, group = OTG) => { a.put('proc/' + pid + '/cmdline', args.join('\0') + '\0'); a.put('proc/' + pid + '/cgroup', '0::/' + group + '\n'); a.put('proc/' + pid + '/stat', pid + ' (x) R ' + parent + ' 1 1 0 -1 0 0 0 0 0 ' + ticks + ' 0 0 0 20 0 1 0 100 0') }
    let now = 0
    a.host.context.activity = () => ({ talks: [], servers: [{ name: 'otg', project: 'otg', since: 1, pid: 80 }], tunnels: [] })
    const signal = processes(() => now), names = async () => { forget(); return (await signal.read(a.host.context)).map(({ what }) => what.params!.name) }
    const all = (ticks: number) => { put(70, ticks, ['treino']); put(71, ticks, ['codex', 'app-server']); put(80, ticks, ['bun', 'run', 'dev']); put(81, ticks, ['vite'], 80); put(90, ticks, ['nginx'], 1, 'system.slice/nginx.service') }
    all(0); await names()
    now = 60_000; all(5000)
    assert.deepEqual(await names(), ['treino'])
  } finally { a.end() }
})

test('terminal: o shell que só espera não conta; com script, programa na frente ou deixado no fundo, conta', async () => {
  const a = quietHost()
  try {
    const put = (pid: number, args: string[], parent = 1, { group = pid, session = pid, front = pid }: { group?: number; session?: number; front?: number } = {}) => { a.put('proc/' + pid + '/cmdline', args.join('\0') + '\0'); a.put('proc/' + pid + '/stat', pid + ' (x (y)) S ' + parent + ' ' + group + ' ' + session + ' 34816 ' + front + ' 0 0') }
    let pid: number | undefined = 100
    a.host.context.services.terminals = { list: async () => [{ id: 'otg-1', name: null, created: 1, cwd: '/', command: 'bash', target: { project: 'otg' }, owner: null, ...(pid ? { pid } : {}) }], close: async () => {} }
    const said = async () => { forget(); return (await terminals.read(a.host.context)).map(({ what }) => what.params!.command) }
    put(100, ['-bash'])
    assert.deepEqual(await said(), [])
    // What draws the line of the shell is not work.
    put(101, ['/usr/bin/gitstatusd-linux-x86_64', '-G'], 100); put(102, ['-zsh'], 100)
    assert.deepEqual(await said(), [])
    put(100, ['-bash'], 1, { front: 110 }); put(110, ['bash', './migrar.sh'], 100, { session: 100 })
    assert.deepEqual(await said(), ['migrar.sh'])
    // Another shell inside, also waiting.
    put(110, ['bash'], 100, { session: 100 })
    assert.deepEqual(await said(), [])
    rmSync(join(places.root, 'proc/110'), { recursive: true })
    put(100, ['-bash']); put(120, ['python3', 'treinar.py'], 100, { session: 100 })
    assert.deepEqual(await said(), ['treinar'])
    rmSync(join(places.root, 'proc/120'), { recursive: true })
    put(100, ['bash', '/home/ana/noite.sh'])
    assert.deepEqual(await said(), ['noite.sh'])
    // Out of sight it is not known. One that waits for the person after a restart has no program at all.
    pid = 999
    await assert.rejects(said())
    pid = undefined
    assert.deepEqual(await said(), [])
  } finally { a.end() }
})

test('parando, a máquina recusa também envio, terminal, servidor e área de trabalho novos, e aparelho por adb', async () => {
  const a = quietHost({ config: { remote: { devices: true } } })
  try {
    const tries = [['uploads', { name: 'x.txt', size: 1 }], ['terminal', { action: 'open', target: { project: 'otg' } }], ['runtime', { action: 'start-dev', project: 'otg' }], ['runtime', { action: 'tunnel-open', localPort: 3000 }], ['desktop', { action: 'open' }], ['devices/adb', { action: 'resume', device: 'a' }]] as const
    const ask = async (route: string, body: object) => { const { status, body: said } = await a.call('POST', route, body, { elevated: true }); return [route, status, said.error === STOPPING] }
    for (const [route, body] of tries) assert.equal((await ask(route, body))[2], false, route)
    await a.ask('prepare-stop')
    for (const [route, body] of tries) assert.deepEqual(await ask(route, body), [route, 409, true])
    // What is already there goes on being seen and closed.
    assert.equal((await ask('terminal', { action: 'list' }))[2], false)
    await a.ask('cancel-stop')
    assert.equal((await ask(...tries[0]))[2], false)
  } finally { a.end() }
})
