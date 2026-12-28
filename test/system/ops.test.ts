import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { OPERATIONS, type OpId } from '../../shared/contract.ts'
import type { Activity } from '../../src/modules.ts'
import { catalog } from '../../src/system/catalog.ts'
import { places, timing } from '../../src/system/places.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import type { Call } from './fake.ts'
import { NEVER, TAKEN } from './lists.ts'
import { container, world } from './world.ts'

const EVIL = ['a b', 'a;b', 'a$b', '-a', '', 'a\nb', '`a`', 7, null, ['a']]
/** What each operation refuses. The ones of tools are in test/tools. */
const REFUSED: Partial<Record<OpId, unknown[]>> = {
  'unit.start': [...EVIL, 'docker:', 'pid:1', 'static:/srv', 'docker:-x', 'docker:a b', 'system:a;b.service', 'user:$x.service'].map(unit => ({ unit })),
  'updates.install': [{}, { only: 'tudo' }, { only: 'all', force: true }, 'all'], 'updates.auto': [{}, { enabled: 'sim' }, { enabled: 1 }],
  'package.install': [...EVIL, 'nome-', '../x', 'A', 'x'.repeat(101)].map(name => ({ name })),
  'swap.create': [{}, { sizeMb: 255 }, { sizeMb: 65_537 }, { sizeMb: 1024.5 }, { sizeMb: '1024' }], 'swap.remove': [{ x: 1 }], 'space.free': [{}, { what: [] }, { what: ['volumes'] }, { what: 'docker-images' }],
  'firewall.enable': [{}, { ports: '443/tcp' }, ...['443', '0/tcp', '65536/tcp', '443/tcp;id', '-1/tcp', '443/icmp', 443].map(port => ({ ports: [port] }))], 'firewall.disable': [{ force: true }],
  'ssh.harden': [{}, { passwords: true, root: false }, { passwords: false, root: true }], 'machine.reboot': [{}, { when: 'amanhã' }],
  'machine.user': [...[...EVIL, 'Ana', 'root:x', 'a'.repeat(29)].map(login => ({ login, machine: 'vps-bia' })), { login: 'bia', machine: 'a b' }, { login: 'bia', machine: 'vps-bia', code: 'codigo-de-mentira' }],
  'otg.update': [...EVIL, 'main', '--help', '1.0;id', '1 0'].map(version => ({ version })),
}
REFUSED['unit.stop'] = REFUSED['unit.restart'] = REFUSED['unit.start']

test('toda operação do contrato está no catálogo', () => assert.deepEqual(Object.keys(catalog).sort(), Object.keys(OPERATIONS).sort()))

test('parâmetro fora da lista ou do formato é recusado, e nada roda', async t => {
  const a = world(t)
  a.forget()
  for (const [op, list] of Object.entries(REFUSED)) for (const params of list!) assert.equal((await a.ask(op as OpId, params)).status, 400, op + ' ' + JSON.stringify(params))
  // Knowing what the helper may do is asked now and then, and changes nothing.
  assert.deepEqual(a.calls('sudo').filter(call => !['ready', 'read'].includes(call.args[2])), [])
})

const web = () => container('web', { project: 'otg' })
const service = (id: string) => container('x', { id, kind: 'service', name: id.replace(/^\w+:|\.service$/g, '') })
const sudo = (...args: string[]): [string, string[]] => ['sudo', args]
/** Operation, parameters, what the plan shows, and what the system was asked for when it ran. */
const RUNS: [OpId, unknown, string[], [name: string, args: string[]][]][] = [
  ['unit.stop', { unit: 'docker:web' }, ['docker stop web'], [['docker', ['stop', 'web']]]],
  ['unit.start', { unit: 'docker:web' }, ['docker start web'], [['docker', ['start', 'web']]]],
  ['unit.restart', { unit: 'user:api.service' }, ['systemctl --user restart -- api.service'], [['systemctl', ['--user', 'restart', '--', 'api.service']]]],
  ['unit.restart', { unit: 'system:nginx.service' }, ['sudo -n H service restart nginx.service'], [sudo('service', 'restart', 'nginx.service'), ['systemctl', ['restart', '--', 'nginx.service']]]],
  ['updates.install', { only: 'security' }, ['sudo -n H updates security'], [sudo('updates', 'security'), ['unattended-upgrade', ['-v']]]],
  ['updates.install', { only: 'all' }, ['sudo -n H updates all'], [sudo('updates', 'all')]],
  ['updates.auto', { enabled: true }, ['sudo -n H auto-updates on'], [sudo('auto-updates', 'on')]],
  ['updates.auto', { enabled: false }, ['sudo -n H auto-updates off'], [sudo('auto-updates', 'off')]],
  ['package.install', { name: 'htop' }, ['sudo -n H package htop'], [sudo('package', 'htop')]],
  ['swap.create', { sizeMb: 1024 }, ['sudo -n H swap 1024'], [sudo('swap', '1024'), ['mkswap', ['ROOT/swapfile-otg']]]],
  ['space.free', { what: ['package-cache', 'docker-images', 'docker-cache'] }, ['docker image prune --all --force', 'docker builder prune --all --force', 'sudo -n H clean packages'],
    [['docker', ['image', 'prune', '--all', '--force']], ['docker', ['builder', 'prune', '--all', '--force']], sudo('clean', 'packages')]],
  ['machine.user', { login: 'bia', machine: 'vps-bia' }, ['sudo -n H user bia'], [sudo('user', 'bia')]],
]
test('a prévia não muda nada e mostra o comando exato; a execução faz só aquilo', async t => {
  for (const [op, params, commands, expected] of RUNS) await t.test(op + ' ' + JSON.stringify(params), async t => {
    const a = world(t, { units: [web(), service('user:api.service'), service('system:nginx.service')] })
    a.forget()
    const made = await a.plan(op, params), clean = (text: string) => text.replaceAll(a.helper, 'H').replaceAll(a.root, 'ROOT')
    assert.deepEqual(made.commands.map(clean), commands)
    assert.equal(made.blocked, undefined)
    const changes = ({ name, args }: Call) => (name === 'sudo' && !['ready', 'read'].includes(args[2])) || ['apt-get', 'unattended-upgrade', 'mkswap', 'useradd', 'systemd-run'].includes(name) && !args.includes('-s') || (name === 'docker' && ['stop', 'start', 'restart', 'image', 'builder'].includes(args[0]))
    assert.deepEqual(a.calls().filter(changes), [], 'a prévia não pode mudar a máquina')
    const { status, body } = await a.start(made, op === 'machine.user' ? { code: 'codigo-de-mentira-9876' } : {})
    assert.equal(status, 202, JSON.stringify(body))
    const ended = await a.ended(body.id)
    assert.equal(ended.state, 'done', JSON.stringify(ended))
    const calls = a.calls().map(({ name, args }) => name === 'sudo' ? { name, args: args.slice(2) } : { name, args: args.map(clean) })
    for (const [name, args] of expected) assert.ok(calls.some(call => call.name === name && JSON.stringify(call.args) === JSON.stringify(args)), name + ' ' + args.join(' ') + '\n' + JSON.stringify(calls.filter(call => call.name === name)))
    assert.equal(calls.filter(call => call.name === 'sudo' && !['ready', 'read'].includes(call.args[0])).length, expected.filter(([name]) => name === 'sudo').length)
  })
})

test('swap: cria e remove, e a prévia de remover pede o nome da máquina', async t => {
  const a = world(t)
  assert.match((await a.plan('swap.remove', {})).blocked!.text, /não criou swap/)
  assert.equal((await a.go('swap.create', { sizeMb: 1024 })).state, 'done')
  const made = await a.plan('swap.remove', {})
  assert.equal(made.confirm, 'vps-dev')
  assert.deepEqual(made.commands, ['sudo -n ' + a.helper + ' swap-off'])
  assert.ok(a.get('swapfile-otg'), 'a prévia não muda nada')
  a.forget()
  assert.equal((await a.go('swap.remove', {})).state, 'done')
  assert.deepEqual(a.calls('sudo').map(call => call.args.slice(2)).filter(args => !['ready', 'read'].includes(args[0])), [['swap-off']])
  assert.equal(a.get('swapfile-otg'), undefined)
})

test('prévia vencida, já usada, de outra pessoa ou com o nome errado não executa', async t => {
  const a = world(t, { units: [web()] })
  a.app.host.context.services.units!.list = async () => []
  const params = { when: 'now' }, made = await a.plan('machine.reboot', params)
  assert.equal(made.confirm, 'vps-dev')
  for (const confirm of ['vps', 'VPS-DEV', '', undefined, 7]) assert.equal((await a.start(made, { confirm })).status, 400)
  const other = person('admin', { id: 'outra' })
  assert.equal((await a.start(made, {}, other)).status, 409)
  assert.equal((await a.start({ id: 'p-inventada' })).status, 409)
  timing.planMs = -1
  assert.equal((await a.start(await a.plan('machine.reboot', params))).status, 409)
  timing.planMs = 300_000
  assert.equal(a.calls('sudo').filter(call => call.args.includes('reboot')).length, 0)

  const once = await a.plan('unit.stop', { unit: 'docker:web' })
  const answers = await Promise.all([a.start(once), a.start(once), a.start(once)])
  assert.deepEqual(answers.map(answer => answer.status).sort(), [202, 409, 409])
  await a.ended(answers.find(answer => answer.status === 202)!.body.id)
  assert.equal((await a.start(once)).status, 409)
  assert.equal(a.calls('docker').filter(call => call.args[0] === 'stop').length, 1)
  // Whoever lost the answer repeats the same request and gets the same task.
  const again = await a.plan('unit.stop', { unit: 'docker:web' }), first = await a.start(again, {}, undefined, { requestId: 'pedido-1' }), second = await a.start(again, {}, undefined, { requestId: 'pedido-1' })
  assert.equal(second.body.id, first.body.id)
})

test('se a máquina mudou depois da prévia, não roda o que a pessoa não viu', async t => {
  const a = world(t, { units: [web()] })
  const made = await a.plan('unit.stop', { unit: 'docker:web' })
  a.say('docker-fechado')
  assert.equal((await a.start(made)).status, 409)
  const lost = await a.plan('swap.create', { sizeMb: 1024 })
  a.rule('read'); await a.settled()
  assert.equal((await a.start(lost)).status, 422)
  a.units.length = 0
  assert.equal((await a.ask('unit.stop', { unit: 'docker:web' })).status, 404)
  assert.equal(a.calls('docker').filter(call => call.args[0] === 'stop').length, 0)
})

test('sem o ajudante, só com leitura, em sistema desconhecido ou com a trava: blocked, com o comando ou o motivo', async t => {
  const wanted: [OpId, unknown, RegExp][] = [
    ['updates.install', { only: 'all' }, /sudo apt-get update/], ['package.install', { name: 'htop' }, /sudo apt-get install --no-remove htop/], ['swap.create', { sizeMb: 1024 }, /sudo mkswap \/swapfile-otg/],
    ['firewall.enable', { ports: ['443/tcp'] }, /sudo ufw allow 443\/tcp/], ['ssh.harden', { passwords: false, root: false }, /sshd_config\.d/], ['machine.reboot', { when: 'now' }, /sudo reboot/], ['updates.auto', { enabled: true }, /unattended-upgrades/],
    ['machine.user', { login: 'bia', machine: 'vps-bia' }, /sudo useradd/], ['unit.stop', { unit: 'system:nginx.service' }, /sudo systemctl stop nginx\.service/], ['space.free', { what: ['package-cache'] }, /sudo apt-get clean/],
  ]
  for (const level of ['none', 'read'] as const) await t.test(level, async t => {
    const a = world(t, { level, units: [service('system:nginx.service')] })
    for (const [op, params, command] of wanted) {
      const made = await a.plan(op, params)
      assert.match(made.blocked!.text, level === 'none' ? /Falta o ajudante/ : /só pode ler/, op)
      assert.match(made.commands.join('\n'), command)
      assert.equal((await a.start(made)).status, 422)
    }
    assert.equal((await a.app.call('GET', 'tasks', {}, a.as())).body.items.length, 0)
  })
  await t.test('desconhecido', async t => {
    const a = world(t, { distro: 'plan9' })
    for (const [op, params] of [['updates.install', { only: 'all' }], ['package.install', { name: 'htop' }], ['updates.auto', { enabled: true }], ['space.free', { what: ['package-cache'] }]] as [OpId, unknown][]) {
      const { blocked } = await a.plan(op, params)
      assert.match(blocked!.text, /Ainda não sei administrar/, op)
      assert.equal(blocked!.params!.system, 'Sistema plan9')
    }
  })
  await t.test('trava', async t => {
    const a = world(t, { config: { remote: { ops: false } } })
    const made = await a.plan('swap.create', { sizeMb: 1024 })
    assert.equal(made.blocked!.text, 'Travado no host.json desta máquina.')
    assert.deepEqual([(await a.start(made)).status, (await a.start(made)).body.lock], [403, 'ops'])
  })
  await t.test('sem quem liste as unidades', async t => {
    const a = world(t)
    a.app.host.context.services.units = undefined
    assert.equal((await a.ask('unit.stop', { unit: 'docker:web' })).status, 503)
    assert.equal((await a.app.call('GET', 'machine/security', {}, a.as())).status, 200)
    assert.ok((await a.plan('firewall.enable', { ports: [] })).effects.ports)
  })
})

test('um ajudante que qualquer um pode escrever não é usado', async t => {
  const a = world(t)
  const { chmodSync } = await import('node:fs')
  chmodSync(a.helper, 0o777); await a.settled()
  // A reading of the machine that had already begun may still write down its call.
  await until(async () => { a.forget(); await new Promise(done => setTimeout(done, 100)); return a.calls('sudo').length === 0 })
  assert.match((await a.plan('swap.create', { sizeMb: 1024 })).blocked!.text, /Falta o ajudante/)
  assert.equal(a.calls('sudo').length, 0)
})

test('serviço sem projeto é de quem tem a máquina inteira, e o próprio OTG não para daqui', async t => {
  const a = world(t, { units: [web(), container('caddy'), service('user:otg-host.service'), service('system:ssh.service')] })
  const dev = person('dev', { can: [...person('dev').can, 'services.control'] })
  assert.equal((await a.ask('unit.stop', { unit: 'docker:web' }, dev)).status, 200)
  assert.equal((await a.ask('unit.stop', { unit: 'docker:caddy' }, dev)).status, 404)
  assert.equal((await a.ask('unit.stop', { unit: 'docker:web' }, person('dev'))).body.capability, 'services.control')
  assert.match((await a.plan('unit.stop', { unit: 'user:otg-host.service' })).blocked!.text, /próprio OTG/)
  assert.match((await a.plan('unit.stop', { unit: 'system:ssh.service' })).blocked!.text, /cortaria o acesso/)
})

test('o que o sistema precisa para viver não é tocado, com o motivo na prévia', async t => {
  const a = world(t)
  a.units.push(...[...new Set(Object.values(NEVER).flat())].map(name => service('system:' + name + '.service')))
  for (const [action, names] of Object.entries(NEVER)) for (const name of names) {
    const made = await a.plan(('unit.' + action) as OpId, { unit: 'system:' + name + '.service' })
    assert.match(made.blocked?.text ?? '', /próprio sistema|firewall tem operação|cortaria o acesso|próprio OTG/, action + ' ' + name)
  }
})

test('o cadeado de quem listou o serviço vale também com o ajudante, e o estado também', async t => {
  const locked = 'Este serviço é o próprio OTG. Use o terminal da máquina.'
  const a = world(t, { units: [{ ...service('system:painel.service'), actions: ['logs'], locked }, { ...service('system:nginx.service'), actions: ['logs', 'start'], state: 'stopped' }] })
  const made = await a.plan('unit.stop', { unit: 'system:painel.service' })
  assert.equal(made.blocked!.text, locked)
  assert.equal((await a.start(made)).status, 422)
  assert.equal((await a.plan('unit.stop', { unit: 'system:nginx.service' })).blocked!.text, 'Já está parado.')
  assert.equal((await a.plan('unit.start', { unit: 'system:nginx.service' })).blocked, undefined)
})

test('o painel não se derruba: nem o contêiner dele, nem o banco, nem quem o serve', async t => {
  const relay = 'https://relay.exemplo.com/'
  const cases: [string, ReturnType<typeof container>, string][] = [
    ['pela imagem', container('otg-relay-1', { image: 'otg-relay', group: 'otg', urls: ['https://painel.exemplo.com'] }), ''],
    ['pelo comando', container('painel', { image: 'registro.exemplo.com/x:1', group: 'painel', urls: ['https://painel.exemplo.com'] }), '"/painel" ["node","src/main.ts","relay","/run/otg/relay.json"]\n'],
    ['pelo endereço', container('qualquer', { group: 'x', urls: [relay] }), ''],
  ]
  for (const [how, one, commands] of cases) await t.test(how, async t => {
    const a = world(t, { units: [one, container('banco', { group: one.group }), container('caddy', { brand: 'caddy', urls: ['https://exemplo.com'] }), container('web', { project: 'otg', urls: ['https://loja.exemplo.com'] }), service('system:docker.service')] })
    a.say('docker-comandos', commands)
    for (const id of [one.id, 'docker:banco']) for (const op of ['unit.stop', 'unit.restart'] as const) assert.match((await a.plan(op, { unit: id })).blocked?.text ?? '', /faz parte do painel/, op + ' ' + id)
    for (const id of ['docker:caddy', 'system:docker.service']) {
      assert.match((await a.plan('unit.stop', { unit: id })).blocked?.text ?? '', /painel do OTG passa por ele/, id)
      const again = await a.plan('unit.restart', { unit: id })
      assert.equal(again.blocked, undefined)
      assert.ok(again.effects.notes.some(note => /cai junto e volta/.test(note.text)))
    }
    assert.equal((await a.plan('unit.stop', { unit: 'docker:web' })).blocked, undefined)
    assert.equal((await a.plan('unit.start', { unit: one.id })).blocked, undefined)
    // Out of the start of the machine it only falls later, with the panel gone and nobody to turn it on again.
    const off = async (unit: string, on = false) => (await a.plan('unit.always', { unit, on })).blocked?.text ?? ''
    for (const id of [one.id, 'docker:banco']) assert.match(await off(id), /faz parte do painel/, id)
    for (const id of ['docker:caddy', 'system:docker.service']) assert.match(await off(id), /painel do OTG passa por ele/, id)
    assert.equal((await a.start(await a.plan('unit.always', { unit: one.id, on: false }))).status, 422)
    assert.deepEqual([await off('docker:web'), await off(one.id, true), await off('system:docker.service', true)], ['', '', ''])
    // It is asked again when the turn of the task comes, because the plan may be of before the panel was here.
    const task = { step() {}, output() {}, signal: new AbortController().signal } as unknown as Parameters<typeof catalog['unit.always']['run']>[2]
    await assert.rejects(async () => catalog['unit.always'].run({ unit: 'docker:caddy', on: false }, {}, task, a.app.host.context, person('admin')), /painel do OTG passa por ele/)
    assert.deepEqual([a.calls('docker').filter(({ args }) => args[0] === 'update'), a.calls('systemctl').filter(({ args }) => args[0] === 'disable')], [[], []])
  })
})

test('parar o Docker ou o Caddy da frente mostra os projetos que caem, cortados pelo alcance', async t => {
  const a = world(t), { mkdirSync } = await import('node:fs')
  mkdirSync(join(a.home, 'segredo')); a.app.host.context.addProject({ path: join(a.home, 'segredo'), name: 'segredo' })
  const hidden = a.app.host.context.projects().find(project => project.name === 'segredo')!.id
  a.units.push(web(), container('oculto', { project: hidden }), container('parado', { project: hidden, state: 'stopped' }), service('system:docker.service'), service('system:containerd.service'),
    { ...service('user:site.service'), project: 'otg', urls: ['https://loja.exemplo.com'] }, { ...container('fotos', { project: hidden }), urls: ['https://fotos.exemplo.com'] }, { ...service('system:caddy.service'), brand: 'caddy' }, container('caddy-dev', { project: 'otg', image: 'caddy:2' }))
  for (const id of ['system:docker.service', 'system:containerd.service']) {
    const { effects, blocked } = await a.plan('unit.stop', { unit: id })
    assert.deepEqual([effects.down.sort(), effects.total.projects, blocked], [['OTG', 'segredo'], 2, undefined])
    assert.equal(effects.notes[0].params!.names, 'web, oculto, fotos, caddy-dev')
  }
  const { effects } = await a.plan('unit.restart', { unit: 'system:caddy.service' })
  assert.deepEqual([effects.down.sort(), effects.notes[0].params!.names], [['OTG', 'segredo'], 'loja.exemplo.com, fotos.exemplo.com'])
  // Whoever has only one project does not learn the addresses of the others.
  const dev = person('dev', { can: [...person('dev').can, 'services.control'] }), cut = await a.plan('unit.stop', { unit: 'docker:caddy-dev' }, dev)
  assert.deepEqual([cut.effects.down, cut.effects.total.projects, cut.effects.notes[0].params!.names], [['OTG', 'Outros'], 2, 'loja.exemplo.com, Outros'])
  assert.deepEqual((await a.plan('unit.start', { unit: 'system:docker.service' })).effects.down, [])
})

test('usuário novo não ganha nome de conta ou grupo do sistema', async t => {
  const a = world(t)
  for (const login of [...TAKEN, 'jogos']) {
    const made = await a.plan('machine.user', { login, machine: 'vps-x' })
    assert.match(made.blocked?.text ?? '', /já existe|reservado/, login)
  }
})

test('o que ainda não existe não devolve o que recebeu', async t => {
  const a = world(t)
  for (const op of ['remote.install', 'desktop.install'] as const) {
    const answer = await a.ask(op, { target: 's-1', code: 'CODIGO-SECRETO-1', key: 'CHAVE-SECRETA' })
    assert.doesNotMatch(JSON.stringify(answer), /SECRET/)
  }
})

test('os efeitos são cortados pelo alcance: o de fora vira "Outros" e o total conta todos', async t => {
  const a = world(t)
  const { mkdirSync } = await import('node:fs')
  for (const name of ['segredo', 'oculto']) { mkdirSync(join(a.home, name)); a.app.host.context.addProject({ path: join(a.home, name), name }) }
  const ids = a.app.host.context.projects().filter(project => project.name !== 'OTG').map(project => project.id)
  a.units.push(web(), ...ids.map(id => container('x-' + id, { project: id })))
  a.app.host.context.sessions = () => [
    { id: 's1', title: 'Minha', project: 'otg', running: true, owner: null }, { id: 's2', title: 'Título alheio', project: ids[0], running: true, owner: null }, { id: 's3', title: 'Conversa particular', project: 'geral', running: true, owner: 'outra' }, { id: 's4', title: 'Parada', project: 'otg', running: false, owner: null },
  ]
  const dev = person('dev', { can: [...person('dev').can, 'system.manage'] }), { effects } = await a.plan('machine.reboot', { when: 'now' }, dev)
  assert.deepEqual(effects.down, ['OTG', 'Outros'])
  assert.deepEqual(effects.sessions, [{ id: 's1', title: 'Minha' }, { id: '~', title: 'Outros' }])
  assert.deepEqual(effects.total, { projects: 3, sessions: 3 })
  assert.doesNotMatch(JSON.stringify(effects), /segredo|oculto|alheio|particular/)
  // A general conversation is private also from an administrator.
  const all = await a.plan('machine.reboot', { when: 'now' }, person('admin'))
  assert.equal(all.effects.down.length, 3)
  assert.deepEqual(all.effects.sessions.map(session => session.title), ['Minha', 'Título alheio', 'Outros'])
})

const working = (busy: boolean): Activity => ({ talks: busy ? [{ id: 's', title: 'x', project: 'otg', owner: null, general: false, card: null, state: 'working' }] : [], servers: [], tunnels: [] })

test('reiniciar quando terminarem espera as sessões, e quem volta depois é o host novo', async t => {
  const a = world(t)
  a.put('proc/sys/kernel/random/boot_id', 'antes\n')
  let busy = true
  const calm = () => { a.app.host.context.activity = () => working(busy) }
  calm()
  const { body } = await a.start(await a.plan('machine.reboot', { when: 'idle' }))
  const rebooted = () => a.calls('sudo').some(call => call.args.at(-1) === 'reboot')
  await new Promise(done => setTimeout(done, 150))
  assert.equal(rebooted(), false)
  // Waiting does not hold the queue of the system.
  assert.equal((await a.go('swap.create', { sizeMb: 1024 })).state, 'done')
  busy = false
  await until(rebooted)
  await until(async () => (await a.task(body.id)).steps[2].state === 'running')
  assert.equal((await a.act(body.id, { action: 'cancel' })).status, 409)
  a.restart(() => a.put('proc/sys/kernel/random/boot_id', 'depois\n'))
  const ended = await a.ended(body.id)
  assert.deepEqual([ended.state, ended.steps.map(step => step.state)], ['done', ['done', 'done', 'done']])
})

test('reiniciar quando terminarem confere de novo quando chega a vez: sessão nova e teste em andamento seguram', async t => {
  const a = world(t), gate = Promise.withResolvers<void>(), check = Promise.withResolvers<void>(), tasks = a.app.host.context.services.tasks!
  let busy = true
  a.app.host.context.activity = () => working(busy)
  const start = (work: () => Promise<void>, alone: boolean) => tasks.start({ op: 'project.test', title: { text: 'x' }, steps: [{ text: 'x' }], who: person('admin'), alone }, work)
  start(() => gate.promise, true)
  const { body } = await a.start(await a.plan('machine.reboot', { when: 'idle' })), rebooted = () => a.calls('sudo').some(call => call.args.at(-1) === 'reboot'), pause = () => new Promise(done => setTimeout(done, 200))
  // The task that holds the queue also counts: the restart waits for it before taking a place.
  busy = false; await pause()
  busy = true; gate.resolve(); await pause()
  assert.equal(rebooted(), false)
  // Another one takes the queue, the session ends, and a test begins outside of the queue.
  const other = start(() => check.promise, false)
  busy = false; await pause()
  assert.equal(rebooted(), false)
  assert.equal((await a.task(body.id)).steps[0].state, 'running')
  check.resolve(); await a.ended(other.id)
  await until(rebooted)
})

test('o que começa enquanto o reinício espera a vez também segura', async t => {
  const a = world(t), gate = Promise.withResolvers<void>(), tasks = a.app.host.context.services.tasks!
  let busy = false
  a.app.host.context.activity = () => working(busy)
  const rebooted = () => a.calls('sudo').filter(call => call.args.at(-1) === 'reboot').length, pause = () => new Promise(done => setTimeout(done, 200))
  // A restart holds the queue without being work, and the second one waits behind it.
  tasks.start({ op: 'machine.reboot', title: { text: 'x' }, steps: [{ text: 'x' }], who: person('admin'), alone: true }, () => gate.promise)
  const { body } = await a.start(await a.plan('machine.reboot', { when: 'idle' }))
  await until(async () => (await a.task(body.id)).state === 'waiting')
  busy = true; gate.resolve(); await pause()
  assert.equal(rebooted(), 0)
  busy = false
  await until(rebooted)
})

test('reiniciar agora espera a publicação terminar, e nada novo começa nesse tempo', async t => {
  const a = world(t), { context } = a.app.host
  let publishing = true
  context.services.cards = { running: () => publishing ? [{ card: 'c', number: 3, stage: 'publishing', publishing, project: 'otg' }] : [] }
  await until(() => context.services.work!.now())
  const made = await a.plan('machine.reboot', { when: 'now' })
  assert.match(JSON.stringify(made.effects.notes), /publicação em andamento/)
  const { body } = await a.start(made), rebooted = () => a.calls('sudo').some(call => call.args.at(-1) === 'reboot')
  await until(() => context.services.work!.quiet())
  await new Promise(done => setTimeout(done, 150))
  assert.equal(rebooted(), false)
  assert.equal((await a.app.call('POST', 'start', { project: 'otg', agent: 'antigravity', text: 'oi' })).status, 409)
  // Given up in time, the machine works again.
  await a.act(body.id, { action: 'cancel' })
  await until(() => !context.services.work!.quiet())
  assert.equal(rebooted(), false)
  const again = await a.start(await a.plan('machine.reboot', { when: 'now' }))
  publishing = false
  await until(rebooted)
  assert.equal(again.status, 202)
})

test('se o OTG reinicia no meio de um passo com root, o novo segura a fila, acompanha e fecha a tarefa', async t => {
  const a = world(t), order = () => a.told('ordem')
  a.tool('unattended-upgrade', 'echo inicio >>"$STATE/ordem"; echo baixando; while [ -d "$STATE" ] && [ ! -e "$STATE/pronto" ]; do espera-real 0.02; done; echo fim >>"$STATE/ordem"; echo tudo em dia')
  a.tool('mkswap', 'echo swap >>"$STATE/ordem"')
  const { body } = await a.start(await a.plan('updates.install', { only: 'security' }))
  await until(order)
  a.restart()
  const swap = await a.start(await a.plan('swap.create', { sizeMb: 1024 }))
  await until(async () => (await a.task(swap.body.id)).state === 'waiting')
  assert.equal((await a.task(body.id)).state, 'running')
  a.say('pronto')
  const [first, second] = [await a.ended(body.id), await a.ended(swap.body.id)]
  assert.deepEqual([first.state, second.state, order()], ['done', 'done', 'inicio\nfim\nswap\n'])
  assert.equal(first.output.match(/baixando/g)!.length, 1)
  assert.match(first.output, /tudo em dia/)
  assert.equal(existsSync(join(a.home, 'tarefas', body.id)), false)
})

test('passo com root que falha conta o motivo, e o que a máquina interrompeu ao reiniciar também', async t => {
  const a = world(t)
  a.put('proc/sys/kernel/random/boot_id', 'antes\n')
  a.tool('unattended-upgrade', 'echo "Erro: sem espaço no disco"; exit 1')
  assert.equal((await a.go('updates.install', { only: 'security' })).error!.params!.line, 'Erro: sem espaço no disco')
  a.tool('unattended-upgrade', 'echo comecou; while [ -d "$STATE" ]; do espera-real 0.05; done')
  const { body } = await a.start(await a.plan('updates.install', { only: 'security' }))
  await until(async () => /comecou/.test((await a.task(body.id)).output))
  a.restart(() => a.put('proc/sys/kernel/random/boot_id', 'depois\n'))
  assert.match((await a.ended(body.id)).error!.text, /máquina reiniciou no meio/)
})

test('o OTG que reiniciou sem a máquina reiniciar diz isso', async t => {
  const a = world(t)
  a.put('proc/sys/kernel/random/boot_id', 'antes\n')
  const { body } = await a.start(await a.plan('machine.reboot', { when: 'now' }))
  await until(async () => (await a.task(body.id)).steps[1].state === 'running')
  a.restart()
  assert.match((await a.ended(body.id)).error!.text, /mas a máquina não/)
})

test('atualizar o OTG roda fora do serviço, com a versão exata, e o host novo termina a tarefa', async t => {
  const a = world(t)
  a.tool('systemd-run', 'exit 1')
  // The script of the repository is not run: a pretend one takes the place of bash.
  a.tool('bash', 'while [ -d "$STATE" ] && [ ! -e "$STATE/pronto" ]; do espera-real 0.02; done; echo "versão nova no lugar"')
  a.put('atualizar-pc.sh', '#!/bin/sh\n# sem escolha de versão\n')
  places.updater = join(a.root, 'atualizar-pc.sh')
  assert.match((await a.plan('otg.update', { version: '3.0.1' })).blocked!.text, /ainda não aceita escolher a versão/)
  a.put('atualizar-pc.sh', '#!/bin/sh\n# --version X\n')
  const made = await a.plan('otg.update', { version: '3.0.1' })
  assert.match(made.commands[0], /^bash .*\/atualizar-pc\.sh --version 3\.0\.1$/)
  const { body } = await a.start(made)
  const call = await until(() => a.calls('bash')[0])
  assert.deepEqual(call.args.slice(1), ['--version', '3.0.1'])
  assert.ok(call.args[0].startsWith(a.home), 'roda de uma cópia')
  a.restart(() => a.say('pronto'))
  const ended = await a.ended(body.id)
  assert.equal(ended.state, 'done')
  assert.match(ended.output, /versão nova no lugar/)
  assert.equal(existsSync(join(a.home, 'tarefas', body.id)), false)
  a.tool('git', 'case "$*" in *status*) echo " M src/host.ts" ;; esac')
  assert.match((await a.plan('otg.update', { version: '3.0.1' })).blocked!.text, /mudados à mão/)
})

test('o código de ativação não aparece em prévia, tarefa, banco, evento, saída nem argumento', async t => {
  const a = world(t), code = 'codigo-de-mentira-9876'
  // Even a program that repeats what it received does not give it away.
  a.tool('runuser', 'echo "usando $OTG_CODE agora"; echo "usando $OTG_CODE" >&2')
  const made = await a.plan('machine.user', { login: 'bia', machine: 'vps-bia' })
  assert.equal(made.confirm, 'bia')
  for (const wrong of [undefined, 'curto', 'com espaço no meio', '--opcao;id']) { const { status, body } = await a.start(made, { code: wrong }); assert.equal(status, 400); assert.ok(!wrong || !JSON.stringify(body).includes(wrong)) }
  const { status, body } = await a.start(made, { code })
  assert.equal(status, 202)
  const ended = await a.ended(body.id)
  assert.equal(ended.state, 'done', JSON.stringify(ended))
  assert.match(ended.output, /usando \[segredo\] agora/)
  const rows = JSON.stringify(a.app.store.db.prepare('SELECT * FROM tasks').all())
  for (const place of [JSON.stringify(made), JSON.stringify(ended), rows, JSON.stringify(a.app.items), JSON.stringify(a.calls())]) assert.ok(!place.includes(code))
  assert.ok(!readFileSync(join(a.app.path, 'db.sqlite')).includes(code))
})

test('serviço que sobe e morre em seguida não vira tarefa feita, e o erro traz o motivo que ele deu', async t => {
  const unit = { ...service('user:agente.service'), state: 'stopped' as 'stopped' | 'failed' | 'running' }
  const a = world(t, { units: [unit] })
  a.tool('systemctl', ''); a.tool('journalctl', 'echo "cannot bind to path agent.sock: Address already in use"')
  const made = await a.plan('unit.start', { unit: unit.id })
  unit.state = 'failed'
  const { body } = await a.start(made), ended = await a.ended(body.id)
  assert.equal(ended.state, 'failed')
  assert.match(JSON.stringify(ended.error), /subiu e caiu em seguida.*Address already in use/)
  assert.ok(a.calls('journalctl').some(({ args }) => args.includes('_SYSTEMD_USER_UNIT=agente.service')))
  unit.state = 'running'
  assert.equal((await a.go('unit.restart', { unit: unit.id })).state, 'done')
})
