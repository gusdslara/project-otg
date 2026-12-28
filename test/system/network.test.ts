import assert from 'node:assert/strict'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { Port, SecurityCheck } from '../../shared/contract.ts'
import { firewallFrom, listeners, publicPorts, published } from '../../src/system/ports.ts'
import { timing } from '../../src/system/places.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import { container, world } from './world.ts'

const sample = (name: string) => readFileSync(new URL('./samples/' + name + '.txt', import.meta.url), 'utf8')
const busy = (t: TestContext, options: Parameters<typeof world>[1] = {}) => {
  const a = world(t, { units: [container('caddy', { ports: [{ port: '443/tcp', address: '0.0.0.0', public: true }] }), container('loja-db', { project: 'otg' }), container('api', { id: 'pid:1200', kind: 'process', project: 'otg', ports: [{ port: '3000/tcp', address: '0.0.0.0', public: true }] })], ...options })
  a.say('ss', sample('ss')); a.say('docker-ps', sample('docker-ps'))
  return a
}

test('as regras do ufw: faixa, lista, primeira que casa, e a que vale só para uma origem não conta', () => {
  const { active, allows } = firewallFrom(['tool ufw', ...sample('ufw').split('\n')])
  assert.equal(active, true)
  const pass = (port: Port) => allows!(port)
  assert.deepEqual((['2222/tcp', '80/tcp', '443/tcp', '60500/udp'] as Port[]).map(pass), [true, true, true, true])
  assert.deepEqual((['443/udp', '3000/tcp', '8080/tcp', '5432/tcp', '60500/tcp', '61001/udp'] as Port[]).map(pass), [false, false, false, false, false, false])
  assert.equal(firewallFrom(['tool ufw', 'Status: inactive']).allows!('5432/tcp'), true)
  const other = firewallFrom(['tool firewalld', 'Status: active', 'allow 22/tcp', 'allow 1025-1030/udp'])
  assert.deepEqual([other.allows!('22/tcp'), other.allows!('1026/udp'), other.allows!('1026/tcp')], [true, true, false])
})

test('porta pública é só a que responde de fora, uma vez cada', () => {
  const ports = publicPorts({ listening: listeners(sample('ss')), docker: published(sample('docker-ps')), allowed: () => false })
  assert.deepEqual(ports.map(item => [item.port, item.process, item.docker ?? false]), [['80/tcp', 'caddy', true], ['443/tcp', 'caddy', true], ['443/udp', 'caddy', true], ['2222/tcp', 'sshd', false], ['3000/tcp', 'node', false], ['5432/tcp', 'loja-db', true], ['51820/udp', '', false]])
  assert.deepEqual(published('jogos\t203.0.113.10:8000-8002->8000-8002/udp').map(item => item.port), ['8000/udp', '8001/udp', '8002/udp'])
})

test('a prévia do firewall mostra cada porta pública, quais fecham, quais o Docker mantém, e a do ssh entra sempre', async t => {
  const a = busy(t), made = await a.plan('firewall.enable', { ports: ['443/tcp'] })
  assert.deepEqual(made.effects.ports!.map(item => [item.port, item.process, item.allowed, item.docker ?? false]), [
    ['80/tcp', 'caddy', false, true], ['443/tcp', 'caddy', true, true], ['443/udp', 'caddy', false, true], ['2222/tcp', 'sshd', true, false], ['3000/tcp', 'node', false, false], ['5432/tcp', 'loja-db', false, true], ['51820/udp', '', false, false]])
  assert.match(made.commands[0], /firewall on 443\/tcp 2222\/tcp$/)
  assert.equal(made.confirm, 'vps-dev')
  const note = (start: string) => made.effects.notes.find(item => item.text.startsWith(start))?.params?.ports
  assert.equal(note('Estas portas vão fechar'), '3000/tcp, 51820/udp')
  assert.equal(note('O Docker abre'), '80/tcp, 443/udp, 5432/tcp')
  // The project loses the port that closes; the one behind Docker goes on in the air.
  assert.deepEqual(made.effects.down, ['OTG'])
  assert.equal(made.effects.ports!.find(item => item.port === '3000/tcp')!.unit, 'pid:1200')
  // Who does not reach the whole machine sees the port, but not whose it is.
  const dev = person('dev', { can: [...person('dev').can, 'system.manage'] }), cut = await a.plan('firewall.enable', { ports: ['443/tcp'] }, dev)
  assert.deepEqual(cut.effects.ports!.map(item => item.process), ['Outros', 'Outros', 'Outros', 'Outros', 'node', 'loja-db', 'Outros'])
  assert.equal(cut.effects.ports![0].unit, undefined)
})

/** The files, and the rules that are really in use. */
const rules = (a: ReturnType<typeof world>) => [...['etc/ufw/ufw.conf', 'etc/ufw/user.rules', 'etc/default/ufw', 'etc/ssh/sshd_config.d/00-otg.conf'].map(a.get), a.told('ufw-em-uso')]
const waiting = (a: ReturnType<typeof world>, id: string) => until(async () => { const found = await a.task(id); if (found.endedAt) throw new Error(JSON.stringify(found)); return found.asks?.kind === 'keep' ? found : undefined })
const OPS = [['firewall.enable', { ports: ['443/tcp'] }, false, ['firewall', 'on', '443/tcp', '2222/tcp']], ['firewall.enable', { ports: ['443/tcp'] }, true, ['firewall', 'on', '443/tcp', '2222/tcp']], ['firewall.disable', {}, true, ['firewall', 'off']], ['ssh.harden', { passwords: false, root: false }, false, ['ssh-harden']]] as const

for (const systemd of [true, false]) for (const [op, params, walled, verb] of OPS) {
  const how = op + (walled ? ' com o firewall já ligado' : '') + (systemd ? ', com systemd' : ', sem systemd')
  const busyHere = (t: TestContext) => { const a = busy(t, { systemd }); if (walled) a.wall('2222/tcp', '3000/tcp'); return a }
  const asked = (a: ReturnType<typeof world>) => a.calls('sudo').map(call => call.args.slice(2)).filter(args => !['ready', 'read'].includes(args[0]))
  test(how + ': manter fica, desfazer volta, e sem resposta volta sozinho', async t => {
    const a = busyHere(t), before = rules(a)
    const made = await a.plan(op, params)
    assert.deepEqual([made.commands, made.confirm, asked(a), rules(a)], [['sudo -n ' + a.helper + ' ' + verb.join(' ')], 'vps-dev', [], before])
    const begin = async () => { const { status, body } = await a.start(await a.plan(op, params)); assert.equal(status, 202, JSON.stringify(body)); return waiting(a, body.id) }
    const first = await begin()
    assert.equal(first.state, 'waiting')
    assert.deepEqual(asked(a), [verb])
    const left = (first.asks as { until: number }).until - Date.now()
    assert.ok(left > 50_000 && left <= 58_000, 'o prazo da tela acaba antes do da máquina')
    assert.notDeepEqual(rules(a), before)
    assert.equal((await a.act(first.id, { action: 'answer', text: 'x' })).status, 409)
    assert.equal((await a.act(first.id, { action: 'undo' })).status, 200)
    const undone = await a.ended(first.id)
    assert.deepEqual([undone.state, undone.error!.text], ['failed', 'Desfeito a pedido. A máquina voltou como estava.'])
    assert.deepEqual(rules(a), before)

    // The clock runs out with the screen closed.
    timing.keepMs = 2150
    const lost = await begin()
    assert.match((await a.ended(lost.id)).error!.text, /Ninguém confirmou/)
    assert.deepEqual(rules(a), before)

    timing.keepMs = 60_000
    // The service falls in the middle: who undoes it is the timer that the helper left in the machine.
    const fallen = await begin()
    a.restart()
    assert.match((await a.task(fallen.id)).error!.text, /reiniciou no meio/)
    assert.notDeepEqual(rules(a), before)
    if (systemd) a.fire(); else a.say('passou')
    await until(() => readdirSync(join(a.root, 'var/lib/otg/undo')).length === 0)
    assert.deepEqual(rules(a), before)
  })
  test(how + ': confirmado, continua', async t => {
    const a = busyHere(t), before = rules(a), { body } = await a.start(await a.plan(op, params))
    const one = await waiting(a, body.id)
    assert.equal((await a.act(one.id, { action: 'keep' })).status, 200)
    assert.equal((await a.ended(one.id)).state, 'done')
    assert.notDeepEqual(rules(a), before)
    if (systemd) assert.equal(a.fire(), 1, 'a volta já não vale')
    assert.notDeepEqual(rules(a), before)
  })
}

test('desfazer que falha não é contado como feito', async t => {
  const a = busy(t)
  a.wall('2222/tcp', '3000/tcp')
  const { body } = await a.start(await a.plan('firewall.disable', {})), one = await waiting(a, body.id)
  a.say('ufw-falha')
  await a.act(one.id, { action: 'undo' })
  const ended = await a.ended(one.id)
  assert.deepEqual([ended.state, ended.error!.text], ['failed', 'A volta não terminou, e a máquina pode ter ficado com a mudança. Confira no terminal dela.'])
  assert.equal(readdirSync(join(a.root, 'var/lib/otg/undo')).length, 1)
})

test('se o relógio da máquina desfez antes do pedido, está desfeito', async t => {
  const b = busy(t), other = await waiting(b, (await b.start(await b.plan('firewall.enable', { ports: [] }))).body.id)
  assert.equal(b.fire(), 0)
  await b.act(other.id, { action: 'undo' })
  assert.match((await b.ended(other.id)).error!.text, /voltou como estava/)
})

test('fechar o ssh é recusado para quem não tem chave', async t => {
  const a = world(t)
  a.put(join(a.home, '.ssh/authorized_keys'), '')
  assert.match((await a.plan('ssh.harden', { passwords: false, root: false })).blocked!.text, /Sem senha, ninguém entraria/)
})

const checks = async (a: ReturnType<typeof world>, who?: Parameters<ReturnType<typeof world>['as']>[0]) => {
  const { status, body } = await a.app.call('GET', 'machine/security', {}, a.as(who))
  assert.equal(status, 200)
  return { body, of: Object.fromEntries((body.checks as SecurityCheck[]).map(check => [check.id, check])) }
}
test('segurança: cada item com o que está errado e o botão que resolve', async t => {
  const a = busy(t)
  a.tool('apt-get', 'case "$*" in *dist-upgrade*) printf "Inst libssl3 [3.0.1] (3.0.2 Ubuntu:24.04/noble-security [amd64])\\nInst curl [8.5] (8.6 Ubuntu:24.04/noble-updates [amd64])\\n" ;; esac')
  a.put('run/reboot-required', '')
  const { body, of } = await checks(a)
  assert.deepEqual(Object.keys(of), ['updates', 'reboot', 'auto-updates', 'ssh-password', 'ssh-root', 'ssh-keys', 'firewall', 'ports', 'swap', 'backup'])
  assert.deepEqual([of.updates.state, of.updates.what.params], ['warn', { security: 1, others: 1 }])
  assert.deepEqual([of.reboot.state, of['ssh-password'].state, of['ssh-root'].state, of['ssh-keys'].state, of.ports.state, of.swap.state, of.backup.state], ['warn', 'danger', 'danger', 'ok', 'danger', 'warn', 'unknown'])
  assert.equal(of.ports.what.params!.names, 'PostgreSQL')
  assert.equal((of['ssh-password'].fix as { op: string }).op, 'ssh.harden')
  // What is suggested closes the database and keeps the rest.
  assert.deepEqual((of.firewall.fix as unknown as { params: { ports: string[] } }).params.ports.sort(), ['2222/tcp', '3000/tcp', '443/tcp', '443/udp', '51820/udp', '80/tcp'])
  assert.equal(body.ports.length, 7)
  assert.doesNotMatch(JSON.stringify(body), /AAAAC3/)
})

test('banco fora da porta de costume e o controle do Docker também contam, e o firewall sugerido não os deixa abertos', async t => {
  const db = container('loja-db', { project: 'otg', image: 'registry.exemplo.com:5000/pgvector/pgvector:pg18' }), a = busy(t, { units: [db, container('metricas', { image: 'prometheuscommunity/postgres-exporter:v0.18' })] })
  a.say('ss', ''); a.say('docker-ps', 'loja-db\t0.0.0.0:5433->5432/tcp\nmetricas\t0.0.0.0:9187->9187/tcp\nmotor\t0.0.0.0:2375->2375/tcp\n')
  const { of } = await checks(a), kept = (one: SecurityCheck) => (one.fix as unknown as { params: { ports: string[] } }).params.ports
  assert.deepEqual([of.ports.state, of.ports.what.params], ['danger', { names: 'Docker, PostgreSQL' }])
  assert.deepEqual(kept(of.firewall).filter(port => ['5433/tcp', '2375/tcp', '9187/tcp'].includes(port)), ['9187/tcp'])
  // Somebody who does not reach the project does not read its name, and the suggestion for them closes the same doors.
  const other = await checks(a, person('dev', { can: [...person('dev').can, 'system.manage'], projects: ['outro'] }))
  assert.doesNotMatch(JSON.stringify(other.body), /loja-db/)
  assert.ok(!kept(other.of.firewall).includes('5433/tcp'))
})

test('o swap só se remove daqui quando foi o OTG que criou', async t => {
  const a = world(t), swap = async (line: string) => { a.put('proc/swaps', 'Filename Type Size Used Priority\n' + line); return (await checks(a)).of.swap }
  const other = await swap('/swap.img file 4194304 0 -2\n'), ours = await swap('/swapfile-otg file 1048576 0 -2\n')
  assert.deepEqual([other.state, other.fix, ours.state, ours.fix], ['ok', undefined, 'ok', { op: 'swap.remove', params: {} }])
})

test('o firewall ligado não fica certo enquanto o Docker abrir porta fora das permitidas', async t => {
  const a = busy(t), on = (open: string) => { a.put('etc/ufw/ufw.conf', 'ENABLED=yes\n'); a.put('etc/ufw/user.rules', open.split(' ').map(port => port.padEnd(26) + ' ALLOW IN    Anywhere\n').join('')) }
  on('2222/tcp 80/tcp 443/tcp 443/udp')
  const { of, body } = await checks(a)
  assert.equal(of.firewall.state, 'warn')
  assert.deepEqual(of.firewall.details!.map(item => item.params!.port), ['5432/tcp'])
  assert.deepEqual(body.ports.find((item: { port: string }) => item.port === '5432/tcp'), { port: '5432/tcp', process: 'loja-db', unit: 'docker:loja-db', docker: true, allowed: false })
  a.say('docker-ps', 'caddy\t0.0.0.0:443->443/tcp\n'); a.say('ss', '')
  assert.equal((await checks(a)).of.firewall.state, 'ok')
})

test('sem a leitura com root, o que não dá para ver é "não sei", e não "certo"', async t => {
  const a = busy(t, { level: 'none' })
  a.put('etc/ufw/ufw.conf', 'ENABLED=yes\n')
  assert.equal((await checks(a)).of.firewall.state, 'unknown')
  // What the Docker publishes passes around the firewall, so that database answers whatever the rules say.
  assert.equal((await checks(a)).of.ports.state, 'danger')
  a.say('docker-ps', ''); a.say('ss', sample('ss').split('\n').filter(line => !line.includes('docker-proxy')).join('\n'))
  const { ports } = (await checks(a)).of
  assert.deepEqual([ports.state, ports.what.params!.count], ['unknown', 3])
  assert.doesNotMatch(ports.what.text, /portas respondem de fora/)
  // Its files say the same as sshd would, with what comes first winning.
  assert.equal((await checks(a)).of['ssh-password'].state, 'danger')
  a.put('etc/ssh/sshd_config.d/10-nuvem.conf', 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n')
  assert.equal((await checks(a)).of['ssh-password'].state, 'ok')
})

test('a cópia que o Debian faz da lista de pacotes não conta como cópia de segurança', async t => {
  const a = busy(t), last = (Date.now() - 3_600_000) * 1000
  const timers = (...names: string[]) => a.tool('systemctl', 'case "$*" in *list-timers*) echo ' + "'" + JSON.stringify(names.map(unit => ({ unit, last }))) + "'" + ' ;; esac')
  timers('dpkg-db-backup.timer')
  assert.equal((await checks(a)).of.backup.state, 'unknown')
  timers('dpkg-db-backup.timer', 'restic-loja.timer')
  const { backup } = (await checks(a)).of
  assert.deepEqual([backup.state, backup.what.params!.name], ['ok', 'restic-loja'])
})

test('os nomes das chaves e dos processos são de quem tem a máquina inteira', async t => {
  const a = busy(t), dev = person('dev')
  assert.ok((await checks(a)).of['ssh-keys'].details)
  const cut = await checks(a, dev)
  assert.equal(cut.of['ssh-keys'].details, undefined)
  assert.doesNotMatch(JSON.stringify(cut.body), /caddy|sshd|ana@notebook/)
})

test('contar o espaço do Docker tem prazo próprio: as outras leituras seguem curtas', async t => {
  const { app, settled } = busy(t), helper = app.host.context.services.helper!
  await settled()
  timing.spaceMs = 1
  await assert.rejects(helper.read('space'))
  assert.equal(typeof await helper.read('stats'), 'string')
  timing.spaceMs = 60_000
  assert.equal(typeof await helper.read('space'), 'string')
})

/** A machine where nobody can list the ports: the program is not there, or it fails. */
const deaf = (a: ReturnType<typeof world>, how: 'missing' | 'broken') => how === 'missing' ? rmSync(join(a.bin, 'ss')) : a.tool('ss', 'exit 1')
for (const level of ['none', 'full'] as const) for (const how of ['missing', 'broken'] as const) test('sem conseguir listar as portas (' + how + ', leitura ' + level + '), a resposta é "não deu para conferir", e o firewall não é ligado às cegas', async t => {
  const a = busy(t, { level })
  a.say('docker-ps', '')
  deaf(a, how)
  const { body, of } = await checks(a)
  assert.deepEqual([body.unread, body.ports, of.ports.state], [true, [], 'unknown'])
  assert.match(of.ports.what.text, /^Não deu para conferir as portas/)
  assert.deepEqual([of.firewall.state, of.firewall.fix], ['warn', undefined])
  assert.ok((await a.plan('firewall.enable', { ports: ['443/tcp'] })).effects.notes.some(item => /^Não deu para conferir as portas/.test(item.text)))
  // What the Docker publishes is known without that program, and a database there is still a danger.
  a.say('docker-ps', 'loja-db\t0.0.0.0:5432->5432/tcp\n')
  const docker = await checks(a)
  assert.deepEqual([docker.body.unread, docker.body.ports.length, docker.of.ports.state], [true, 1, 'danger'])
})
test('com o programa no lugar e nenhuma porta aberta, a resposta continua sendo nenhuma', async t => {
  const a = busy(t)
  a.say('ss', ''); a.say('docker-ps', '')
  const { body, of } = await checks(a)
  assert.deepEqual([body.unread, body.ports, of.ports.state, of.ports.what.params], [undefined, [], 'ok', { count: 0 }])
})
