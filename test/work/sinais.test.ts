import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
import { BUSY_KINDS, type Busy, type BusyKind } from '../../shared/work.ts'
import type { Activity, HostContext } from '../../src/modules.ts'
import { places } from '../../src/system/places.ts'
import { askHold, createHolds, holdDoor } from '../../src/work/holds.ts'
import { createWork, refuseLeaving, signalsOf, workTiming } from '../../src/work/index.ts'
import { agents } from '../../src/work/signals/agents.ts'
import { processes } from '../../src/work/signals/processes.ts'
import { acts } from '../../src/work/signals/person.ts'
import { terminals } from '../../src/work/signals/terminals.ts'
import { hostApp, until } from '../host-app.ts'
import { forget } from '../../src/work/programs.ts'
import type { Signal } from '../../src/work/signal.ts'

const { root: before } = places, { PATH, DOCKER_HOST } = process.env, TIMES = { ...workTiming }
afterEach(() => { places.root = before; process.env.PATH = PATH; if (DOCKER_HOST === undefined) delete process.env.DOCKER_HOST; else process.env.DOCKER_HOST = DOCKER_HOST; Object.assign(workTiming, TIMES); forget() })

/** A host in a system of pretend, where nothing runs and every program that could be asked is a script of the test. */
function machine() {
  const root = mkdtempSync('/tmp/otgs-'), put = (path: string, text: string) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text) }
  mkdirSync(join(root, 'bin'))
  for (const [name, path] of [['sh', '/bin/sh'], ['cat', '/bin/cat'], ['node', process.execPath]]) symlinkSync(path!, join(root, 'bin', name!))
  const program = (name: string, text: string) => { put('bin/' + name, '#!/bin/sh\n' + text + '\n'); chmodSync(join(root, 'bin', name), 0o755) }
  Object.assign(process.env, { PATH: join(root, 'bin'), DOCKER_HOST: 'unix://' + join(root, 'nada') })
  places.root = root
  const a = hostApp(), { context } = a.host, { terminals: tmux } = context.services
  put('proc/stat', 'cpu 1\nbtime 1700000000\n')
  const run = (pid: number, args: string[], { ticks = 0, parent = 1, group = 'user.slice/user-1000.slice/session-3.scope', io, all = 1, start = 100 }: { ticks?: number; parent?: number; group?: string; io?: number; all?: number; start?: number } = {}) => {
    put('proc/' + pid + '/cmdline', args.join('\0') + '\0'); put('proc/' + pid + '/cgroup', '0::/' + group + '\n')
    put('proc/' + pid + '/stat', pid + ' (x) S ' + parent + ' 1 1 0 -1 0 0 0 0 0 ' + ticks + ' 0 0 0 20 0 1 0 ' + start + ' 0')
    if (io !== undefined) put('proc/' + pid + '/io', 'rchar: ' + all + '\nwchar: 0\nread_bytes: 0\nwrite_bytes: ' + io + '\n')
    forget()
  }
  run(1, ['/sbin/init'], { group: 'init.scope' })
  const idle = (): Activity => ({ talks: [], servers: [], tunnels: [] })
  context.activity = idle
  Object.assign(context.services, { terminals: { list: async () => [], close: async () => {} }, units: { list: async () => [], get: async () => undefined }, tasks: { list: () => [], start: () => { throw new Error('x') } }, cards: { running: () => [] }, dev: { list: () => [] }, employees: { running: () => [] } })
  /** Who is in, as loginctl tells it. */
  const logged = (...items: { id: string; user?: string; remote?: boolean; type?: string; state: string; idle?: boolean; class?: string }[]) => {
    mkdirSync(join(root, 'run/systemd/sessions'), { recursive: true })
    const blocks = items.map(({ id, user = 'ana', remote = true, type = 'tty', state, idle: rests = false, class: kind = 'user' }) => ['Id=' + id, 'Name=' + user, 'Remote=' + (remote ? 'yes' : 'no'), 'Service=' + (remote ? 'sshd' : 'gdm-password'), 'Type=' + type, 'Class=' + kind, 'State=' + state, 'IdleHint=' + (rests ? 'yes' : 'no')].join('\n')).join('\n\n')
    put('lista', items.map(({ id, user = 'ana', state }) => id + ' 1000 ' + user + ' - pts/1 ' + state).join('\n') + '\n'); put('sessoes', blocks + '\n')
    program('loginctl', 'case "$1" in list-sessions) cat ' + join(root, 'lista') + ';; *) cat ' + join(root, 'sessoes') + ';; esac')
  }
  return { ...a, root, put, run, logged, program, context, tmux: tmux!, talk: (more: Partial<Activity['talks'][number]>) => { context.activity = () => ({ ...idle(), talks: [{ id: 's', title: 'Rodapé', project: 'otg', owner: null, general: false, card: null, state: 'working', ...more }] }) }, idle, end() { a.close(); rmSync(root, { recursive: true, force: true }) } }
}
type Machine = ReturnType<typeof machine>

/** What makes each kind appear, alone. A kind that enters the list and is not here does not compile, and one that nothing makes appear fails. */
const ALONE: Record<BusyKind, (a: Machine) => void | (() => void)> = {
  session: a => a.talk({}),
  question: a => a.talk({ state: 'asking', until: Date.now() + 3_600_000 }),
  queue: a => a.talk({ state: 'queued', until: Date.now() + 3_600_000 }),
  card: a => { a.context.services.cards = { running: () => [{ card: 'c', number: 7, stage: 'coding', publishing: false, project: 'otg' }] } },
  publishing: a => { a.context.services.cards = { running: () => [{ card: 'c', number: 7, stage: 'publishing', publishing: true, project: 'otg' }] } },
  test: a => { a.context.services.cards = { running: () => [{ card: 'c', number: 7, stage: 'testing', publishing: false, project: 'otg' }] } },
  task: a => { a.context.services.tasks!.list = () => [{ id: 't', op: 'system.update', title: { text: 'Atualizar' }, state: 'running', owner: null, steps: [], startedAt: 1 }] as never },
  upload: a => { a.context.db.prepare("INSERT INTO uploads(id, name, mime, size, kind, state, received, sha256, file, updated, owner) VALUES ('u', 'a', 'b', 1, 'file', 'open', '[]', NULL, 'x', ?, NULL)").run(Date.now()) },
  terminal: a => { a.context.services.terminals!.list = async () => [{ id: 'otg-1', name: null, created: 1, cwd: '/', command: 'htop', target: { project: 'otg' }, owner: null }] },
  ssh: a => { a.run(12, ['sshd: ana@pts/0'], { group: 'user.slice/user-1000.slice/session-7.scope' }); a.logged({ id: '7', state: 'active' }) },
  desktop: a => a.logged({ id: '2', remote: false, type: 'wayland', state: 'active' }),
  dev: a => { a.context.services.dev!.list = () => [{ id: 'd', project: 'otg', name: 'web', policy: 'manual', wanted: true, state: 'running', port: 5173, access: 'team', usedAt: Date.now() - 60_000 }] as never },
  agent: a => a.run(60, ['/home/ana/.local/bin/claude']),
  // Its first look only learns: the second one, a while later, finds it heavy.
  process: a => { a.run(50, ['python3', 'treinar.py']) },
  system: a => a.run(21, ['/usr/bin/restic', 'backup', '/srv']),
  site: a => { a.context.services.units!.list = async () => [{ id: 'docker:loja', kind: 'container', name: 'loja', ports: [], urls: ['https://loja.exemplo.com/'], state: 'running', actions: [] }] },
  tunnel: a => { a.context.activity = () => ({ ...a.idle(), tunnels: [{ port: 5173, since: 1 }] }) },
  hold: a => a.program('systemd-inhibit', `echo '[{"who":"cópia","what":"shutdown","mode":"block"},{"who":"atualizações","what":"shutdown","mode":"delay"}]'`),
  person: a => refuseLeaving('POST message', {}, a.context.services),
  unknown: a => { a.context.services.units!.list = async () => { throw new Error('sem resposta') } },
}
const FREE: BusyKind[] = ['site', 'tunnel']

test('cada tipo de trabalho, sozinho, segura a máquina; site e túnel só entram na lista', { timeout: 60_000 }, async () => {
  assert.deepEqual(Object.keys(ALONE).sort(), [...BUSY_KINDS].sort())
  for (const kind of BUSY_KINDS) {
    const a = machine()
    try {
      let now = 0
      const all = signalsOf(createHolds(a.context)).map((signal): Signal => /programas em execução/.test(signal.failed.text) ? processes(() => now) : signal), module = createWork(a.context, all), work = a.context.services.work!
      // With nothing going on it may stop, so what holds it below is only the kind that is being looked at.
      const calm = await work.prepare({ id: 'antes', reason: 'idle' })
      assert.deepEqual([calm.ready, calm.busy], [true, []], kind)
      await work.cancel('antes')
      ALONE[kind](a)
      if (kind === 'process') { await work.prepare({ id: 'olha', reason: 'idle' }); await work.cancel('olha'); now = 60_000; a.run(50, ['python3', 'treinar.py'], { ticks: 5000 }) }
      const answer = await work.prepare({ id: 'p', reason: 'idle' })
      assert.deepEqual([kind, answer.ready, answer.busy.map(item => item.kind)], [kind, FREE.includes(kind), [kind]])
      assert.equal(work.quiet(), FREE.includes(kind), kind)
      await module.close!()
    } finally { a.end() }
  }
})

test('cada leitura com erro também segura, e diz o que não deu para conferir', { timeout: 60_000 }, async () => {
  const a = machine()
  try {
    const signals = signalsOf(createHolds(a.context)), said = new Set<string>()
    for (const broken of signals) {
      const module = createWork(a.context, signals.map(signal => signal === broken ? { ...signal, read() { throw new Error('sem resposta') } } : { ...signal, read: () => [] })), answer = await a.context.services.work!.prepare({ id: 'p', reason: 'idle' })
      assert.deepEqual([answer.ready, answer.busy], [false, [{ kind: 'unknown', what: broken.failed, project: null }]], broken.failed.text)
      said.add(broken.failed.text)
      await module.close!()
    }
    // One phrase for each, or nobody knows which one it was.
    assert.equal(said.size, signals.length)
  } finally { a.end() }
})

test('SSH: só quem ainda está dentro; a sessão que a pessoa encerrou, o túnel sozinho e quem digita a senha, não', async () => {
  const a = machine()
  try {
    const [ssh] = signalsOf(createHolds(a.context)).filter(({ failed }) => /por ssh/.test(failed.text)), users = async () => (await ssh!.read(a.context)).map(({ what }) => what.params?.user)
    const inside = (id: string) => ({ group: 'user.slice/user-1000.slice/session-' + id + '.scope' })
    a.run(10, ['sshd: /usr/sbin/sshd -D [listener]'], { group: 'system.slice/ssh.service' }); a.run(11, ['sshd: ana [priv]'], inside('7')); a.run(12, ['sshd: ana@pts/0'], inside('7')); a.run(13, ['sshd: bia@notty'], inside('8')); a.run(14, ['sshd: caio'], inside('9'))
    a.logged({ id: '7', state: 'active' }, { id: '8', user: 'bia', state: 'closing' }, { id: '9', user: 'caio', state: 'closing' }, { id: '4', user: 'duda', state: 'online' }, { id: '5', user: 'eva', state: 'closing' }, { id: '1', user: 'gil', remote: false, state: 'active' })
    // The one that the system tells about and whose process cannot be seen is inside too.
    assert.deepEqual(await users(), ['ana', 'duda'])
    rmSync(join(a.root, 'proc/1'), { recursive: true }); rmSync(join(a.root, 'proc/12'), { recursive: true }); forget()
    assert.deepEqual(await users(), ['ana', 'duda'])
    a.program('loginctl', 'exit 1')
    await assert.rejects(users())
  } finally { a.end() }
})

test('tela da máquina: quem está nela segura, até o sistema dizer que ninguém mexe', async () => {
  const a = machine()
  try {
    const [screens] = signalsOf(createHolds(a.context)).filter(({ failed }) => /na tela/.test(failed.text)), seen = async () => (await screens!.read(a.context)).length
    assert.equal(await seen(), 0)
    a.logged({ id: '2', remote: false, type: 'x11', state: 'active' })
    assert.equal(await seen(), 1)
    for (const other of [{ idle: true }, { state: 'closing' }, { class: 'greeter' }, { type: 'tty' }]) { a.logged({ id: '2', remote: false, type: 'x11', state: 'active', ...other }); assert.equal(await seen(), 0, JSON.stringify(other)) }
  } finally { a.end() }
})

test('agente aberto fora do painel conta enquanto trabalha, e o que ficou aberto parado deixa de contar', async () => {
  const a = machine()
  try {
    let now = 0
    const OTG = 'user.slice/user-1000.slice/user@1000.service/app.slice/otg-host.service', signal = agents(() => now), read = async (): Promise<Busy[]> => { forget(); return signal.read(a.context) }, names = async () => (await read()).map(({ what }) => what.params!.name)
    const put = (ticks: number, child = 0) => { a.run(60, ['/home/ana/.local/bin/claude'], { ticks }); a.run(61, ['node', '/srv/mcp.js'], { ticks: child, parent: 60 }); a.run(70, ['codex', 'app-server'], { group: OTG, ticks: 9999 }) }
    put(0)
    // Nobody knows yet what it was doing. The one that serves a conversation of the panel is told by the conversation.
    assert.deepEqual(await names(), ['Claude'])
    // It only blinks.
    for (let turn = 1; turn <= 30; turn++) { now += 15_000; put(turn * 4); await read() }
    assert.deepEqual(await names(), [])
    // What it opened works, and it is the same.
    now += 15_000; put(130, 400)
    assert.deepEqual(await names(), ['Claude'])
    now += 6 * 60_000; put(140, 400)
    assert.deepEqual(await names(), [])
    // An editor of somebody else talks to it in the same way as the OTG does, and it is not the one of the OTG.
    a.run(80, ['node', '/x/claude-code/cli.js', '--output-format', 'stream-json'])
    assert.deepEqual(await names(), ['Claude'])
    a.context.services.employees = { running: () => [{ name: 'Atendente', project: 'otg', owner: null, since: 1 }] }
    const [hired] = await read()
    assert.deepEqual(hired, { kind: 'agent', what: { text: '{{name}} trabalhando', params: { name: 'Atendente' } }, project: 'otg', owner: null, since: 1 })
  } finally { a.end() }
})

test('programa que só usa o disco ou a rede também conta; o que fala só com a própria máquina, não', async () => {
  const a = machine()
  try {
    let now = 0
    const signal = processes(() => now), names = async () => { forget(); return (await signal.read(a.context)).map(({ what }) => what.text + ' ' + what.params!.name) }
    const wires = (bytes: number) => a.program('ss', "cat <<'FIM'\n" + ['203.0.113.9:443 users:(("curl",pid=51,fd=3))', '127.0.0.1:5432 users:(("api",pid=52,fd=4))'].map(line => '0      0      192.0.2.4:50000   ' + line + '\n\t cubic bytes_sent:' + bytes + ' bytes_received:' + bytes).join('\n') + '\nFIM')
    const all = (bytes: number) => { a.run(50, ['cp', 'a', 'b'], { io: bytes }); a.run(51, ['curl', 'x'], { io: 0 }); a.run(52, ['api'], { io: 0 }); wires(bytes) }
    all(500 * 1024 * 1024)
    assert.deepEqual(await names(), [])
    now = 60_000; all(700 * 1024 * 1024)
    assert.deepEqual(await names(), ['Programa lendo ou gravando no disco: {{name}} cp', 'Programa usando a rede: {{name}} curl'])
    a.program('ss', 'exit 1')
    await assert.rejects(names())
  } finally { a.end() }
})

test('servidor de dev aberto há pouco segura; esquecido, não. Cópia que só espera, também não', async () => {
  const a = machine()
  try {
    const signals = signalsOf(createHolds(a.context)), dev = signals.find(({ failed }) => /servidores de desenvolvimento/.test(failed.text))!, backups = signals.find(({ failed }) => /cópia de segurança/.test(failed.text))!
    const used = async (minutes: number) => { a.context.services.dev!.list = () => [{ id: 'd', project: 'otg', name: 'web', state: 'running', usedAt: Date.now() - minutes * 60_000 }] as never; return (await dev.read(a.context)).map(({ holds }) => holds) }
    assert.deepEqual([await used(14), await used(16)], [[undefined], [false]])
    a.run(30, ['rsync', '--daemon']); a.run(31, ['rclone', 'mount', 'x:', '/y']); a.run(32, ['pg_dump', 'loja'])
    assert.deepEqual((await backups.read(a.context)).map(({ what }) => what.params!.name), ['pg_dump'])
  } finally { a.end() }
})

test('aba aberta não é pessoa: só o que alguém pede conta como ação', () => {
  for (const [route, body] of [['GET inventory'], ['POST github', { action: 'issues' }], ['POST files', { action: 'read' }], ['POST terminal', { action: 'list' }], ['POST machine', { action: 'prepare-stop' }], ['POST runtime', { action: 'logs' }], ['POST devices/adb', { action: 'resume' }]] as const) assert.equal(acts(route, body), false, route)
  for (const [route, body] of [['POST message'], ['POST files', { action: 'write' }], ['POST terminal', { action: 'input' }], ['POST machine', { action: 'configure' }], ['POST runtime', { action: 'start-dev' }], ['POST devices/adb', { action: 'open' }]] as const) assert.equal(acts(route, body), true, route)
})

test('por falta de uso, o que uma pessoa pede durante o preparo é atendido e cancela a parada, até a última conferência', async () => {
  const a = machine()
  try {
    const signals = signalsOf(createHolds(a.context)), module = createWork(a.context, signals.filter(({ failed }) => !/processos|programas/.test(failed.text))), work = a.context.services.work!
    const ask = (route: string, body = {}) => refuseLeaving(route, body, a.context.services)
    assert.equal((await work.prepare({ id: 'p', reason: 'idle' })).ready, true)
    assert.equal(work.quiet(), true)
    // An open page goes on reading, and that is nobody.
    ask('GET inventory'); ask('POST github', { action: 'issues' })
    assert.equal(work.quiet(), true)
    ask('POST uploads')
    assert.equal(work.quiet(), false)
    // And the stop does not find it calm again.
    assert.equal((await work.prepare({ id: 'p', reason: 'idle' })).ready, false)
    await module.close!()
    const other = createWork(a.context, signals.filter(({ failed }) => /conversas/.test(failed.text))), late = a.context.services.work!
    assert.equal((await late.prepare({ id: 'p', reason: 'idle' })).ready, true)
    // What began between the last answer and the call to the provider.
    a.talk({})
    assert.equal((await late.prepare({ id: 'p', reason: 'idle', sent: true })).ready, false)
    assert.equal(late.quiet(), false)
    a.context.activity = a.idle
    assert.equal((await late.prepare({ id: 'p', reason: 'idle', sent: true })).ready, true)
    // From here on there is no way back, so it is refused: whoever asked keeps the text.
    assert.throws(() => ask('POST uploads'), /está parando/)
    a.talk({})
    assert.equal((await late.prepare({ id: 'p', reason: 'idle', sent: true })).ready, true)
    await late.cancel('p')
    await other.close!()
    // A stop that somebody asked for is not given up because of the others.
    const third = createWork(a.context, []), asked = a.context.services.work!
    await asked.prepare({ id: 'q', reason: 'person' })
    assert.throws(() => ask('POST uploads'), /está parando/)
    await third.close!()
  } finally { a.end() }
})

const words = (list: Busy[]) => list.map(({ kind, what }) => kind + ': ' + what.text.replace(/\{\{(\w+)\}\}/g, (_, name) => String(what.params?.[name])))
const USER = 'user.slice/user-1000.slice/user@' + process.getuid!() + '.service/app.slice/'

test('o que a máquina faz sozinha também a segura: cron, timer, systemd-run, contêiner que alguém espera e cópia de outro usuário', { timeout: 60_000 }, async () => {
  const heavy = (args: string[], group: string) => (a: Machine, ticks: number) => a.run(50, args, { ticks, group, io: 0 })
  const cases: [string, (a: Machine, ticks: number) => void, string[]][] = [
    ['script pelo cron', heavy(['python3', '/home/ana/importar.py'], 'system.slice/cron.service'), ['process: Programa em uso: python3']],
    ['crond', heavy(['tar', 'czf', '/copia/srv.tgz', '/srv'], 'system.slice/crond.service'), ['process: Programa em uso: tar']],
    ['at', heavy(['make'], 'system.slice/atd.service'), ['process: Programa em uso: make']],
    ['systemd-run --user', heavy(['python3', 'treinar.py'], USER + 'run-u5.service'), ['process: Programa em uso: python3']],
    ['systemd-run --user --unit=treino', heavy(['python3', 'treinar.py'], USER + 'treino.service'), ['process: Programa em uso: python3']],
    ['serviço de uma vez', heavy(['gzip', '/srv/tudo'], 'system.slice/limpeza.service'), ['process: Programa em uso: gzip']],
    ['serviço de um timer', heavy(['bash', '/opt/copia.sh'], 'system.slice/copia.service'), ['process: Programa em uso: bash']],
    ['serviço de outra pessoa, que ninguém aqui pode perguntar', heavy(['treino'], 'user.slice/user-4321.slice/user@4321.service/app.slice/treino.service'), ['process: Programa em uso: treino']],
    // What it reads and writes is not told, and it spends almost no processor. The scheduler and the shell that wait for it are not the work.
    ['cópia do root pelo cron', a => { const group = 'system.slice/cron.service'; a.run(50, ['/usr/sbin/CRON', '-f'], { group }); a.run(51, ['/bin/sh', '-c', 'cp -a /srv /mnt'], { group, parent: 50 }); a.run(52, ['cp', '-a', '/srv', '/mnt'], { group, parent: 51 }); a.run(53, ['/usr/sbin/cron', '-f'], { group }) }, ['process: Programa em uso: cp']],
    ['outro usuário numa sessão', heavy(['tar', 'czf', '/copia/srv.tgz', '/srv'], 'user.slice/user-0.slice/session-9.scope'), ['process: Programa em uso: tar']],
    ['docker run', (a, ticks) => { a.run(50, ['docker', 'run', '--rm', 'img', 'make', 'test'], { io: 0 }); a.run(51, ['make', 'test'], { ticks, group: 'system.slice/docker-abc.scope' }) }, ['process: Programa em uso: docker run']],
    ['docker compose run', a => a.run(50, ['docker', '--context', 'casa', 'compose', '-f', 'x.yml', 'run', 'web', 'migrar'], { io: 0 }), ['process: Programa em uso: docker run']],
    ['podman build', a => a.run(50, ['/usr/bin/podman', 'build', '.'], { io: 0 }), ['process: Programa em uso: podman build']],
    // What is always on does not hold it, whoever it is of.
    ['serviço', heavy(['nginx'], 'system.slice/nginx.service'), []],
    ['serviço do usuário', heavy(['syncthing'], USER + 'syncthing.service'), []],
    ['site num contêiner', heavy(['node', 'server.js'], 'system.slice/docker-abc.scope'), []],
    ['contêiner que é um serviço', a => a.run(50, ['/usr/bin/docker', 'run', '--name', 'loja', 'loja'], { group: 'system.slice/loja.service' }), []],
    ['o cron que só espera', a => a.run(50, ['/usr/sbin/cron', '-f'], { group: 'system.slice/cron.service' }), []],
    ['docker logs', a => a.run(50, ['docker', 'logs', '-f', 'run'], { io: 0 }), []],
    ['servidor de desenvolvimento do OTG', heavy(['vite'], USER + 'otg-dev-abc123.service'), []],
  ]
  for (const [name, put, expected] of cases) {
    const a = machine()
    try {
      let now = 0
      a.program('systemctl', `for one in "$@"; do case "$one" in
        treino.service) printf 'Id=treino.service\\nType=simple\\nTransient=yes\\nTriggeredBy=\\n\\n';;
        limpeza.service) printf 'Id=limpeza.service\\nType=oneshot\\nTransient=no\\nTriggeredBy=\\n\\n';;
        copia.service) printf 'Id=copia.service\\nType=simple\\nTransient=no\\nTriggeredBy=copia.timer\\n\\n';;
        otg-dev-*) echo não deveria perguntar >&2; exit 1;;
        *.service) printf "Id=$one\\nType=simple\\nTransient=no\\nTriggeredBy=\\n\\n";; esac; done`)
      const all = signalsOf(createHolds(a.context)).map((signal): Signal => /programas em execução/.test(signal.failed.text) ? processes(() => now) : signal), module = createWork(a.context, all), work = a.context.services.work!
      put(a, 0); await work.prepare({ id: 'olha', reason: 'idle' }); await work.cancel('olha')
      now = 60_000; put(a, 6000)
      const { ready, busy } = await work.prepare({ id: 'p', reason: 'idle' })
      assert.deepEqual([name, ready, words(busy)], [name, !expected.length, expected])
      await module.close!()
    } finally { a.end() }
  }
  // The system that does not say what a service is does not turn work into nothing.
  const a = machine()
  try {
    let now = 0
    const signal = processes(() => now)
    a.program('systemctl', 'exit 1')
    for (const ticks of [0, 6000]) { a.run(50, ['gzip'], { ticks, group: 'system.slice/limpeza.service', io: 0 }); now += 60_000; if (!ticks) assert.deepEqual(await signal.read(a.context), []) }
    await assert.rejects(async () => signal.read(a.context))
  } finally { a.end() }
})

test('programa pesado: muitas leituras seguidas não o escondem, e o que acabou de começar já conta', async () => {
  const a = machine()
  try {
    let now = 0, ticks = 0
    const signal = processes(() => now), read = async (ms: number, cpu: number) => { now += ms; ticks += cpu * ms / 10; a.run(50, ['treino'], { ticks: Math.round(ticks) }); return (await signal.read(a.context)).length }
    await read(0, 0)
    for (let turn = 0; turn < 10; turn++) assert.equal(await read(60_000, 0.4), 1)
    // A stop asks many times in a row, and between two of them the processor barely moves.
    for (let turn = 0; turn < 12; turn++) assert.equal(await read(50, 0), 1, String(turn))
    // It ended its work, and ten minutes later that is all that is known of it.
    for (let turn = 0; turn < 10; turn++) await read(60_000, 0)
    assert.equal(await read(60_000, 0), 0)
    rmSync(join(a.root, 'proc/50'), { recursive: true })
    a.put('proc/stat', 'btime ' + Math.floor(Date.now() / 1000 - 40) + '\n')
    a.run(51, ['compila'], { ticks: 2000, start: 0 }); a.run(52, ['editor'], { ticks: 100, start: 0 })
    assert.deepEqual(words(await signal.read(a.context)), ['process: Programa em uso: compila'])
  } finally { a.end() }
})

test('o que um agente parado deixou baixando segura; sem o ss, o que passa pelo programa vale pela rede', async () => {
  const a = machine()
  try {
    let now = 0, bytes = 0
    const waiting = agents(() => now), signal = processes(() => now)
    const step = async () => {
      now += 60_000; bytes += 60 * 600 * 1024
      a.run(60, ['claude', '-p', 'baixe os dados'], { io: 0 }); a.run(61, ['curl', '-O', 'https://exemplo.com/dados'], { parent: 60, io: 0, all: bytes }); a.run(62, ['editor'], { io: 0, all: now / 1000 * 1024 })
      return [words(await waiting.read(a.context)), words(await signal.read(a.context))]
    }
    for (let turn = 0; turn < 12; turn++) await step()
    assert.deepEqual(await step(), [[], ['process: Programa lendo ou gravando dados: curl']])
    const wire = () => a.program('ss', "cat <<'FIM'\n0      0      192.0.2.4:50000   203.0.113.9:443 users:((\"curl\",pid=61,fd=3))\n\t cubic bytes_sent:1 bytes_received:" + bytes + '\nFIM')
    for (let turn = 0; turn < 3; turn++) { wire(); await step() }
    wire()
    assert.deepEqual((await step())[1], ['process: Programa usando a rede: curl'])
  } finally { a.end() }
})

test('tmux que não responde não é "nenhum terminal"; sem servidor aberto, é', { timeout: 60_000 }, async () => {
  const a = machine()
  try {
    a.context.services.terminals = a.tmux
    const id = 'otg-0123456789ab', read = async () => words(await terminals.read(a.context))
    a.program('tmux', 'echo "server exited unexpectedly" >&2; exit 1')
    // Without any terminal of this panel there is nothing to lose sight of.
    assert.deepEqual(await read(), [])
    a.context.db.prepare('INSERT INTO terminals(id, owner, name, target, created) VALUES (?, NULL, NULL, ?, ?)').run(id, JSON.stringify({ machine: true }), Date.now() - 60_000)
    await assert.rejects(read(), /não respondeu/)
    a.put('linha', [id, String(Math.floor(Date.now() / 1000) - 60), '/', 'python3', '/', '4242'].join('\t') + '\n')
    a.program('tmux', 'case "$*" in *" -L "*) echo "no server running on x" >&2; exit 1;; *) cat ' + join(a.root, 'linha') + ';; esac')
    assert.deepEqual(await read(), ['terminal: Terminal com python3'])
    a.program('tmux', 'echo "no server running on x" >&2; exit 1')
    assert.deepEqual(await read(), [])
  } finally { a.end() }
})

test('terminal com um agente parado na frente: o que ficou rodando atrás dele segura', async () => {
  const a = machine()
  try {
    const put = (pid: number, args: string[], parent: number, front = 130) => { a.put('proc/' + pid + '/cmdline', args.join('\0') + '\0'); a.put('proc/' + pid + '/cgroup', '0::/x.scope\n'); a.put('proc/' + pid + '/stat', pid + ' (x) S ' + parent + ' ' + pid + ' 100 34816 ' + front + ' 0 0 0 0 0 0 0 0 0 20 0 1 0 100 0'); forget() }
    let command = 'claude', pid = 100
    a.context.services.terminals = { list: async () => [{ id: 'otg-1', name: null, created: 1, cwd: '/', command, target: { project: 'otg' }, owner: null, pid }], close: async () => {} }
    const said = async () => words(await terminals.read(a.context))
    put(100, ['-bash'], 1); put(130, ['claude'], 100); put(131, ['node', '/srv/mcp.js'], 130)
    assert.deepEqual(await said(), [])
    put(120, ['bash', './migrar.sh'], 100)
    assert.deepEqual(await said(), ['terminal: Terminal com migrar.sh'])
    rmSync(join(a.root, 'proc/120'), { recursive: true }); forget()
    // The agent opened as the terminal itself, and what it keeps for itself, are not beside it.
    pid = 130
    assert.deepEqual(await said(), [])
    command = 'htop'; pid = 100; put(130, ['htop'], 100)
    assert.deepEqual(await said(), ['terminal: Terminal com htop'])
  } finally { a.end() }
})

test('otg manter-ligada durante o preparo por falta de uso cancela a parada; depois de enviada, ou pedida por uma pessoa, é recusado', async () => {
  const a = machine()
  try {
    // The one of the host itself, that has the socket.
    const work = a.context.services.work!, path = holdDoor(a.context.stateDir)!
    await until(() => askHold(path, { action: 'list' }))
    assert.equal((await work.prepare({ id: 'p', reason: 'idle' })).ready, true)
    // What is refused by itself does not end anything.
    assert.match((await askHold(path, { action: 'hold', ms: 5 }))!.error!, /de 1 minuto/)
    assert.equal(work.quiet(), true)
    const held = await askHold(path, { action: 'hold', ms: 3_600_000 })
    assert.deepEqual([held!.error, typeof held!.id, work.quiet()], [undefined, 'string', false])
    assert.equal((await work.prepare({ id: 'p', reason: 'idle', sent: true })).ready, false)
    await work.cancel(held!.id!)
    assert.equal((await work.prepare({ id: 'p', reason: 'idle', sent: true })).ready, true)
    assert.equal((await askHold(path, { action: 'hold', ms: 3_600_000 }))!.error, 'A máquina está parando.')
    await work.cancel('p')
    await work.prepare({ id: 'q', reason: 'person' })
    assert.equal((await askHold(path, { action: 'hold', ms: 3_600_000 }))!.error, 'A máquina está parando.')
    await work.cancel('q')
  } finally { a.end() }
})
