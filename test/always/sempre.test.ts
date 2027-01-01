import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, test, type TestContext } from 'node:test'
import type { AlwaysCheck, AlwaysFix, AlwaysReport } from '../../shared/always.ts'
import type { MachineAlert, Principal, Unit } from '../../shared/contract.ts'
import { alwaysTiming } from '../../src/always/index.ts'
import { WENT_ON } from '../../src/retries.ts'
import { cronLine, launcherIn, renderNodeLauncher, renderSystemdUnit, repairUnit, runnerIn, termuxBootIn, unitFileIn } from '../../src/setup.ts'
import { until } from '../host-app.ts'
import { person } from '../people.ts'
import { container, world } from '../system/world.ts'

const me = userInfo().username, LINGER = 'var/lib/systemd/linger/' + me, TIMES = { ...alwaysTiming }
afterEach(() => { Object.assign(alwaysTiming, TIMES); delete process.env.OTG_BOOT_ID_FILE })

/** The systemd of this user, which answers with the files that the test and the operations write. */
const SYSTEMCTL = `unit="$HOME/.config/systemd/user/otg-host.service"
case "$*" in
  *--version) echo "systemd $(cat "$STATE/versao" 2>/dev/null || echo 257) (x)" ;;
  '--user show otg-host.service'*) [ -f "$unit" ] || { echo LoadState=not-found; exit 0; }; echo LoadState=loaded; echo "UnitFileState=$(cat "$STATE/unidade" 2>/dev/null || echo enabled)"; extra=''; [ ! -f "$unit.d/override.conf" ] || { extra="$unit.d/override.conf"; echo "DropInPaths=$extra"; }
    last() { cat "$unit" $extra | sed -n "s/^$1=//p" | tail -n 1; }; echo "OOMPolicy=$(last OOMPolicy | grep . || echo stop)"; echo "Restart=$(last Restart)"; echo "Environment=$(last Environment)"; echo "ExecStart={ path=x ; argv[]=$(last ExecStart) ; ignore_errors=no ; pid=0 }" ;;
  '--user enable otg-host.service') echo enabled >"$STATE/unidade" ;;
  'show docker.service'*) echo "UnitFileState=$(cat "$STATE/docker-partida" 2>/dev/null || echo enabled)" ;;
  '--user show docker.service'*) echo UnitFileState= ;;
  'enable -- docker.service') echo enabled >"$STATE/docker-partida" ;;
  'show suspend.target'*) echo "LoadState=$(cat "$STATE/suspensao" 2>/dev/null || echo loaded)" ;;
  'mask -- '*) echo masked >"$STATE/suspensao" ;;
  *show*Id,UnitFileState*) cat "$STATE/politicas" 2>/dev/null ;;
  *LoadState*--value*) echo loaded ;;
  *Id*--value*) for one in "$@"; do :; done; echo "$one" ;;
esac`
function always(t: TestContext, options: Parameters<typeof world>[1] = {}) {
  const a = world(t, options), report = async (who?: Principal) => (await a.app.call('GET', 'machine/always', {}, a.as(who))).body as unknown as AlwaysReport
  a.tool('systemctl', SYSTEMCTL)
  a.tool('loginctl', `case $1 in enable-linger) [ ! -e "$STATE/linger-recusa" ] || [ -n "\${SUDO_USER-}" ] || exit 1; mkdir -p "$ROOT/var/lib/systemd/linger"; : >"$ROOT/var/lib/systemd/linger/${me}" ;; show-user) [ -e "$ROOT/${LINGER}" ] && echo yes || echo no ;; list-sessions) cat "$STATE/sessoes" 2>/dev/null || : ;; show-session) echo Class=user ;; esac`)
  a.tool('agy', 'exit 1'); a.tool('claude', 'exit 1')
  const write = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text) }
  return Object.assign(a, { report, write, checks: async () => { a.app.host.context.services.always!.changed(); return Object.fromEntries((await report()).checks.map(check => [check.id, check])) as Record<string, AlwaysCheck> },
    /** The machine as the installer leaves it. */
    installed() {
      write(launcherIn(a.home), renderNodeLauncher(process.execPath))
      write(unitFileIn(a.home), renderSystemdUnit({ hostId: 'casa', repoDir: '/r', nodeBin: launcherIn(a.home), configPath: '/c.json', pathEnv: '/bin', systemd: 257 }))
      a.put(LINGER, '')
    } })
}
/** Without the line of the AIs, which has its own test. */
const states = (checks: Record<string, AlwaysCheck>) => Object.fromEntries(Object.entries(checks).filter(([id]) => id !== 'agents').map(([id, { state }]) => [id, state]))

test('com systemd: tirar o linger, a unidade ou o Node deixa o item vermelho, e o conserto dele resolve', async t => {
  const a = always(t, { units: [container('web')] })
  a.installed()
  assert.deepEqual(states(await a.checks()), { linger: 'ok', unit: 'ok', memory: 'ok', systemd: 'ok', node: 'ok', docker: 'ok' })
  async function broken(id: AlwaysFix, state: AlwaysCheck['state'], damage: () => void, commands: string[]) {
    damage()
    const found = (await a.checks())[id]
    assert.equal(found.state, state, id)
    assert.deepEqual(found.fix, { op: 'always.fix', params: { items: [id] } })
    assert.deepEqual((await a.plan('always.fix', { items: [id] })).commands.map(line => line.replaceAll(a.helper, 'H')), commands)
    const task = await a.go('always.fix', { items: [id] })
    assert.equal(task.state, 'done', JSON.stringify(task.error))
    assert.equal((await a.checks())[id].state, 'ok', id + ' depois do conserto')
  }
  const service = ['otg setup --only-service', 'systemctl --user enable otg-host.service'], unit = unitFileIn(a.home)
  await broken('linger', 'danger', () => rmSync(join(a.root, LINGER)), ['loginctl enable-linger ' + me])
  await broken('unit', 'danger', () => a.say('unidade', 'disabled'), service)
  // As 0.3.1 left it.
  await broken('unit', 'warn', () => writeFileSync(unit, readFileSync(unit, 'utf8').replace('[Unit]\n', '[Unit]\nAfter=network-online.target\n').replace(/EnvironmentFile.*\n/, '')), service)
  await broken('memory', 'warn', () => writeFileSync(unit, readFileSync(unit, 'utf8').replace('OOMPolicy=continue\n', '')), service)
  await broken('node', 'danger', () => writeFileSync(unit, readFileSync(unit, 'utf8').replace(launcherIn(a.home), join(a.home, '.nvm/versions/node/v24.0.0/bin/node'))), service)
  a.write(join(a.home, '.nvm/versions/node/v24.0.0/bin/node'), '')
  await broken('node', 'warn', () => writeFileSync(unit, readFileSync(unit, 'utf8').replace(launcherIn(a.home), join(a.home, '.nvm/versions/node/v24.0.0/bin/node'))), service)
  await broken('docker', 'danger', () => a.say('docker-partida', 'disabled'), ['sudo -n H autostart docker.service on'])
  // Nothing here starts or stops the OTG.
  assert.deepEqual(a.calls('systemctl').filter(({ args }) => args.some(arg => /^(start|stop|restart)$/.test(arg))), [])
  assert.equal(repairUnit(readFileSync(unit, 'utf8'), { systemd: 257, launcher: launcherIn(a.home) }), readFileSync(unit, 'utf8'))
  a.say('versao', '252')
  assert.match(JSON.stringify((await a.checks()).systemd), /Da 254 em diante/)
})

test('o que vale é o serviço depois dos arquivos ao lado dele, e o conserto que não muda nada não é dado como feito', async t => {
  const a = always(t), unit = unitFileIn(a.home), beside = unit + '.d/override.conf'
  a.installed()
  for (const [value, state] of [['no', 'danger'], ['on-failure', 'warn']] as const) {
    a.write(beside, '[Service]\nRestart=' + value + '\n')
    const { systemd, unit: service } = await a.checks()
    assert.deepEqual([systemd.state, service.state], [state, 'ok'])
    assert.match(JSON.stringify(systemd.details), new RegExp('override\\.conf'))
  }
  a.write(beside, '[Service]\nExecStart=\nExecStart=/nao/existe/node /r/src/main.ts host /c.json\n')
  assert.equal((await a.checks()).node.state, 'danger')
  const refused = await a.go('always.fix', { items: ['node'] })
  assert.equal(refused.state, 'failed')
  assert.match(JSON.stringify(refused.error), /override\.conf/)
  rmSync(beside)
  // As the example of the folder deploy: the Node.js is looked for in the path of the service.
  const bin = join(a.home, 'bin-do-servico'), written = readFileSync(unit, 'utf8')
  writeFileSync(unit, written.replace(/^Environment=.*$/m, 'Environment=PATH=' + bin).replace(/^ExecStart=.*$/m, 'ExecStart=/usr/bin/env node src/main.ts host /c.json'))
  assert.equal((await a.checks()).node.state, 'danger')
  a.write(join(bin, 'node'), '')
  const { node } = await a.checks()
  assert.deepEqual([node.state, node.details![0].text], ['ok', join(bin, 'node')])
  rmSync(join(bin, 'node'))
  assert.equal((await a.go('always.fix', { items: ['node'] })).state, 'done')
  assert.match(readFileSync(unit, 'utf8'), /^ExecStart=\/usr\/bin\/env \S+\/otg-node src\/main\.ts host/m)
  // With options of the Node.js.
  const nvm = join(a.home, '.nvm/versions/node/v24.0.0/bin/node')
  a.write(nvm, ''); writeFileSync(unit, written.replace(launcherIn(a.home), nvm + ' --max-old-space-size=512'))
  assert.equal((await a.checks()).node.state, 'warn')
  assert.equal((await a.go('always.fix', { items: ['node'] })).state, 'done')
  assert.equal((await a.checks()).node.state, 'ok')
  // A program of the person: nothing is said that could not be seen.
  writeFileSync(unit, written.replace(/^ExecStart=.*$/m, 'ExecStart=/home/ana/abre.sh'))
  assert.equal((await a.checks()).node.state, 'unknown')
})

test('um conserto recusado não impede os outros, e a tarefa diz qual faltou', async t => {
  const a = always(t, { level: 'none', units: [container('web')] }), unit = unitFileIn(a.home)
  a.installed()
  rmSync(join(a.root, LINGER)); a.say('linger-recusa'); a.say('unidade', 'disabled')
  writeFileSync(unit, readFileSync(unit, 'utf8').replace('OOMPolicy=continue\n', ''))
  const task = await a.go('always.fix', { items: ['linger', 'unit', 'memory'] })
  assert.deepEqual([task.state, task.steps.map(({ state }) => state)], ['failed', ['failed', 'done', 'done']])
  assert.match(JSON.stringify(task.error), /enable-linger/)
  const found = await a.checks()
  assert.deepEqual([found.linger.state, found.unit.state, found.memory.state], ['danger', 'ok', 'ok'])
  a.write(unit + '.d/override.conf', '[Service]\nOOMPolicy=stop\n')
  const two = await a.go('always.fix', { items: ['linger', 'unit', 'memory'] })
  assert.deepEqual([two.steps.map(({ state }) => state), two.error!.params], [['failed', 'done', 'failed'], { n: 2, total: 3 }])
  assert.match(JSON.stringify(two), /enable-linger[\s\S]*override\.conf/)
})

test('o que pede root sem ajudante mostra o comando; o linger recusado usa o ajudante, ou diz o comando', async t => {
  const a = always(t, { level: 'none', units: [container('web')] })
  a.installed()
  a.say('docker-partida', 'disabled'); a.say('linger-recusa')
  const plan = await a.plan('always.fix', { items: ['docker'] })
  assert.deepEqual([plan.commands, Boolean(plan.blocked)], [['sudo systemctl enable docker.service'], true])
  rmSync(join(a.root, LINGER))
  const refused = await a.go('always.fix', { items: ['linger'] })
  assert.equal(refused.state, 'failed')
  assert.match(JSON.stringify(refused.error), new RegExp('sudo loginctl enable-linger ' + me))
  a.rule('full')
  await a.settled()
  const helped = await a.go('always.fix', { items: ['linger'] })
  assert.equal(helped.state, 'done', JSON.stringify(helped))
  assert.equal((await a.checks()).linger.state, 'ok')
  for (const items of [[], ['linger', 'linger'], ['rm -rf'], 'linger', undefined]) assert.equal((await a.ask('always.fix', { items })).status, 400)
})

test('computador de alguém: suspensão, Wi-Fi e volta da energia; servidor e máquina virtual não têm nada disso', async t => {
  const a = always(t)
  a.installed()
  a.put('sys/class/dmi/id/chassis_type', '10\n'); a.put('proc/net/route', 'Iface\tDestination\tGateway\nwlan0\t00000000\t0100000A\n'); a.put('sys/class/net/wlan0/wireless/x', '')
  a.tool('nmcli', 'case "$*" in *GENERAL.CON-UUID*) echo 11111111-2222-3333-4444-555555555555 ;; *) cat "$STATE/wifi" ;; esac')
  a.say('wifi', 'connection.permissions:user:ana\nconnection.autoconnect:yes\n802-11-wireless-security.psk-flags:0\n')
  let found = await a.checks()
  assert.deepEqual([found.suspend.state, found.wifi.state, found['power-back']], ['warn', 'warn', undefined])
  assert.equal(found.wifi.fix, undefined)
  a.say('wifi', 'connection.permissions:\nconnection.autoconnect:yes\n802-11-wireless-security.psk-flags:1 (agent-owned)\n')
  assert.equal((await a.checks()).wifi.state, 'warn')
  a.say('wifi', 'connection.permissions:\nconnection.autoconnect:yes\n802-11-wireless-security.psk-flags:2 (not-saved)\n')
  assert.equal((await a.checks()).wifi.state, 'warn')
  // With a user and a password of a company, what is missing may be a certificate.
  a.say('wifi', 'connection.permissions:\nconnection.autoconnect:yes\n802-11-wireless-security.key-mgmt:wpa-eap\n802-1x.password-flags:0 (none)\n')
  assert.equal((await a.checks()).wifi.state, 'unknown')
  a.say('wifi', 'connection.permissions:\nconnection.autoconnect:yes\n802-11-wireless-security.psk-flags:0 (none)\n')
  assert.equal((await a.go('always.fix', { items: ['suspend'] })).state, 'done')
  found = await a.checks()
  assert.deepEqual([found.suspend.state, found.wifi.state], ['ok', 'ok'])
  a.without('nmcli')
  assert.equal((await a.checks()).wifi.state, 'unknown')
  a.put('sys/class/dmi/id/chassis_type', '3\n')
  assert.equal((await a.checks())['power-back'].state, 'ask')
  a.put('proc/cpuinfo', 'flags\t\t: fpu hypervisor lahf_lm\n')
  assert.deepEqual(Object.keys(await a.checks()).filter(id => ['suspend', 'wifi', 'power-back'].includes(id)), [])
})

test('sem systemd: o otg-host antigo, o cron que falta e o que foi aberto à mão ficam vermelhos', async t => {
  // Before the folder goes away, and with it the runner that knows how to stop.
  let end = () => {}
  t.after(() => end())
  const a = always(t, { systemd: false })
  a.without('systemctl', 'loginctl')
  assert.deepEqual([(await a.checks()).restarter.state, (await a.checks()).restarter.fix], ['danger', undefined])
  assert.ok((await a.plan('always.fix', { items: ['restarter'] })).blocked)
  a.tool('crontab', 'case $1 in -l) cat "$STATE/crontab" 2>/dev/null || exit 1 ;; -) cat >"$STATE/crontab" ;; esac'); a.tool('pgrep', '[ ! -e "$STATE/sem-cron" ]')
  const runner = runnerIn(a.home)
  // The one of before opens the OTG and goes away: nobody looks after it.
  const repo = join(a.home, 'app'), config = join(a.home, 'x/host.json'), started = join(a.home, 'ligou')
  a.write(join(repo, 'src/main.ts'), "import { appendFileSync } from 'node:fs'\nappendFileSync('" + started + "', process.pid + '\\n')\nsetInterval(() => {}, 1000)\n")
  a.write(runner, '#!/usr/bin/env bash\nexport PATH="/bin:$PATH"\nREPO_DIR="' + repo + '"\nNODE_BIN="' + process.execPath + '"\nCONFIG_PATH="' + config + '"\n')
  const first = spawn(process.execPath, [join(repo, 'src/main.ts'), 'host', config], { stdio: 'ignore' }), pids = () => { try { return readFileSync(started, 'utf8').trim().split('\n').map(Number) } catch { return [] } }
  end = () => { spawnSync('bash', [runner, 'stop'], { env: { ...process.env, OTG_HOST_PATIENCE: '5' } }); first.kill('SIGKILL') }
  await until(() => pids().length === 1)
  const old = await a.checks()
  assert.deepEqual([old.restarter.state, old.restarter.fix, old.node.state], ['danger', { op: 'always.fix', params: { items: ['restarter'] } }, /\.nvm|mise|fnm/.test(process.execPath) ? 'warn' : 'ok'])
  assert.equal((await a.go('always.fix', { items: ['restarter'] })).state, 'done')
  assert.ok(readFileSync(runner, 'utf8').split('\n').includes('CONFIG_PATH="' + config + '"'))
  assert.equal(a.told('crontab'), cronLine(runner) + '\n')
  assert.deepEqual([(await a.checks()).restarter.state, (await a.checks()).node.state], ['ok', 'ok'])
  // It was not stopped, and now it comes back when it falls.
  assert.deepEqual([pids(), first.exitCode], [[first.pid], null])
  first.kill('SIGKILL')
  await until(() => pids().length === 2, 15_000)
  assert.equal((await a.checks()).restarter.state, 'ok')
  a.say('sem-cron')
  assert.equal((await a.checks()).restarter.state, 'warn')
  a.without('pgrep')
  assert.equal((await a.checks()).restarter.state, 'unknown')
  // Who looked after it was ended, and the file is still right.
  a.tool('pgrep', '')
  process.kill(Number(readFileSync(join(a.home, '.local/share/project-otg/' + a.app.host.context.machine().id + '.pid'), 'utf8')), 'SIGKILL')
  await until(async () => (await a.checks()).restarter.state === 'warn')
  assert.match(JSON.stringify((await a.checks()).restarter), /cair agora/)
  assert.equal((await a.go('always.fix', { items: ['restarter'] })).state, 'done')
  assert.deepEqual([(await a.checks()).restarter.state, pids().length], ['ok', 2])
})

test('Termux: script e wake lock têm conserto; o que o Android não conta vira "confira no celular"', async t => {
  const a = always(t, { systemd: false }), prefix = join(a.home, 'usr')
  a.without('systemctl', 'loginctl')
  Object.assign(process.env, { TERMUX_VERSION: '0.118', PREFIX: prefix })
  a.tool('getprop', 'echo 34')
  a.write(join(prefix, 'bin/otg-host'), 'REPO_DIR="/r"\nNODE_BIN="' + process.execPath + '"\nCONFIG_PATH="/c"\n')
  assert.deepEqual(states(await a.checks()), { restarter: 'danger', node: (await a.checks()).node.state, 'boot-script': 'danger', 'wake-lock': 'warn', battery: 'ask', phantoms: 'ask' })
  assert.equal((await a.go('always.fix', { items: ['boot-script', 'wake-lock'] })).state, 'done')
  assert.match(readFileSync(termuxBootIn(a.home), 'utf8'), /termux-wake-lock/)
  const found = await a.checks()
  assert.deepEqual([found['boot-script'].state, found['wake-lock'].state], ['ask', 'ok'])
  assert.match(JSON.stringify(found['boot-script'].details), /Termux:Boot/)
  // Opened by hand after a restart it is not proven; opened by the script of the start, it is.
  Object.assign(alwaysTiming, FAST)
  const machine = reboots(a)
  machine.again(); machine.again(5 * 60_000)
  await until(async () => (await a.report()).boot?.checkedAt)
  assert.deepEqual([(await a.checks())['boot-script'].state, (await a.report()).boot!.alone], ['ask', undefined])
  machine.again(40_000, () => { process.env.OTG_PARTIDA = '1' })
  await until(async () => (await a.report()).boot?.alone)
  assert.deepEqual([(await a.checks())['boot-script'].state, process.env.OTG_PARTIDA], ['ok', undefined])
  assert.match(JSON.stringify(found.phantoms), /processos filhos/)
  a.tool('getprop', 'echo 30')
  assert.equal((await a.checks()).phantoms, undefined)
  a.write(join(prefix, 'var/service/sshd/run'), ''); a.tool('sv')
  a.units.push(container('sshd', { id: 'user:sshd.service', kind: 'service', state: 'stopped', actions: ['start'] }))
  assert.deepEqual((await a.plan('unit.start', { unit: 'user:sshd.service' })).commands, ['sv up ' + join(prefix, 'var/service/sshd')])
  a.write(join(prefix, 'var/service/sshd/down'), '')
  assert.deepEqual((await a.plan('unit.always', { unit: 'user:sshd.service', on: true })).commands, ['sv-enable sshd'])
})

/** "docker-tem" are the containers that Docker knows and the list of the machine does not; with "docker-mudo" it answers nothing. */
const INSPECT = (rows: string) => `[ ! -e "$STATE/docker-mudo" ] || { echo 'Cannot connect to the Docker daemon' >&2; exit 1; }
case "$*" in *'{{.Id}}'*) for one in "$@"; do :; done; grep -qx "$one" "$STATE/docker-tem" 2>/dev/null && exit 0; echo "Error: No such container: $one" >&2; exit 1 ;; esac
case "$1" in version) echo 29 ;; inspect) cat "$STATE/docker-politicas" ;; update) echo "$*" | sed 's/update --restart \\([a-z-]*\\) \\(.*\\)/"\\/\\2" "\\1" false/' >"$STATE/docker-politicas" ;; esac` + rows
test('unit.always: contêiner, serviço do sistema e do usuário; o que não dá diz por quê, com quem marcou', async t => {
  const service = (id: string, more: Partial<Unit> = {}) => container('x', { id, kind: 'service', name: id.replace(/^\w+:|\.service$/g, ''), ...more })
  const a = always(t, { units: [container('web', { project: 'otg', group: 'loja' }), container('passa'), service('system:nginx.service'), service('user:api.service'), service('system:gerado.service'), container('solto', { id: 'pid:42', kind: 'process' }), container('site', { id: 'static:/srv/site', kind: 'static' }), service('user:otg-host.service')] })
  a.tool('docker', INSPECT(''))
  a.say('docker-politicas', '"/web" "no" false\n"/passa" "no" true\n')
  a.say('politicas', 'Id=nginx.service\nUnitFileState=disabled\n\nId=api.service\nUnitFileState=disabled\n\nId=gerado.service\nUnitFileState=static\n\nId=otg-host.service\nUnitFileState=enabled\n')
  const plan = async (unit: string, on = true) => { const { commands, blocked } = await a.plan('unit.always', { unit, on }); return [commands.map(line => line.replaceAll(a.helper, 'H')).join(), blocked?.text.slice(0, 30)] }
  assert.deepEqual(await plan('docker:web'), ['docker update --restart unless-stopped web', undefined])
  assert.deepEqual(await plan('system:nginx.service'), ['sudo -n H autostart nginx.service on', undefined])
  assert.deepEqual(await plan('user:api.service'), ['systemctl --user enable -- api.service', undefined])
  for (const [unit, why] of [['docker:passa', /--rm/], ['pid:42', /aberto à mão/], ['static:/srv/site', /arquivos/], ['system:gerado.service', /partida própria/], ['user:otg-host.service', /próprio OTG/]] as const) assert.match((await a.plan('unit.always', { unit, on: true })).blocked!.text, why)
  assert.equal((await a.ask('unit.always', { unit: 'docker:web', on: 'sim' })).status, 400)
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: true })).state, 'done')
  assert.deepEqual((await a.report()).units.map(({ unit, on, stopped }) => [unit, on.by, stopped]), [['docker:web', 'Dono', undefined]])
  // Nothing to run when the system already brings it back.
  assert.deepEqual(await plan('docker:web'), ['', undefined])
  // Who stopped it is told, and it is not a failure.
  assert.equal((await a.go('unit.stop', { unit: 'docker:web' })).state, 'done')
  assert.equal((await a.report()).units[0].stopped!.by, 'Dono')
  assert.equal((await a.go('unit.start', { unit: 'docker:web' })).state, 'done')
  assert.equal((await a.report()).units[0].stopped, undefined)
  // Whoever does not reach the project does not even know of it.
  assert.deepEqual((await a.report(person('dev', { projects: [] }))).units, [])
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: false })).state, 'done')
  assert.deepEqual([(await a.report()).units, await plan('docker:web', true)], [[], ['docker update --restart unless-stopped web', undefined]])
  // A container that was deleted: only the mark is left, and only who reaches its project takes it out.
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: true })).state, 'done')
  const web = a.units.shift()!
  assert.equal((await a.ask('unit.always', { unit: 'docker:web', on: true })).status, 404)
  assert.equal((await a.report()).units[0].absent, 'gone')
  // With Docker out, nobody says that it is gone, and the mark stays.
  a.say('docker-mudo')
  assert.equal((await a.report()).units[0].absent, 'unknown')
  assert.match((await a.plan('unit.always', { unit: 'docker:web', on: false })).blocked!.text, /não respondeu/)
  rmSync(join(a.base, 'estado/docker-mudo'))
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: false })).state, 'done')
  assert.deepEqual((await a.report()).units, [])
  assert.equal((await a.ask('unit.always', { unit: 'docker:web', on: false })).status, 404)
  a.units.unshift(web)
  a.rule('none'); await a.settled(); a.say('docker-politicas', '"/web" "no" false\n')
  assert.deepEqual(await plan('system:nginx.service'), ['sudo systemctl enable nginx.service', 'Falta o ajudante com root. Rod'])
})

test('unit.always: quando o sistema não diz como o serviço está, o pedido é feito mesmo assim, e não dado como pronto', async t => {
  const a = always(t, { units: [container('web'), container('x', { id: 'system:nginx.service', kind: 'service', name: 'nginx' })] })
  a.tool('docker', INSPECT('')); a.say('docker-politicas', '')
  for (const on of [false, true]) {
    a.forget()
    assert.equal((await a.go('unit.always', { unit: 'system:nginx.service', on })).state, 'done')
    assert.deepEqual(a.calls('systemctl').map(({ args }) => args.join(' ')).filter(line => /^(enable|disable)/.test(line)), [(on ? 'enable' : 'disable') + ' -- nginx.service'])
  }
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: false })).state, 'done')
  assert.deepEqual(a.calls('docker').map(({ args }) => args.join(' ')).filter(line => /^update/.test(line)), ['update --restart no web'])
  // Known and already as asked: nothing to run.
  a.say('politicas', 'Id=nginx.service\nUnitFileState=disabled\n')
  assert.deepEqual((await a.plan('unit.always', { unit: 'system:nginx.service', on: false })).commands, [])
})

/** Turns the machine off and on: everything of the system is new, and only the folders of the person stay. */
function reboots(a: ReturnType<typeof always>) {
  let count = 0
  const file = join(a.base, 'partida'), start = (ago = 40_000) => { count++; writeFileSync(file, `00000000-0000-0000-0000-${String(count).padStart(12, '0')}\n`); a.put('proc/stat', 'cpu 1\nbtime ' + Math.floor((Date.now() - ago) / 1000) + '\n') }
  process.env.OTG_BOOT_ID_FILE = file
  return { again(ago?: number, between: () => void = () => {}) { start(ago); a.restart(between) } }
}
const FAST = { firstMs: 20, stepMs: 20, tryMs: 100, restMs: 60, endMs: 600, lookMs: 40, freshMs: 0 }
const alertsOf = (a: ReturnType<typeof always>): MachineAlert[] => a.app.host.context.services.always!.alerts()

test('só fica comprovado depois de uma partida em que o OTG subiu', async t => {
  const a = always(t), machine = reboots(a)
  Object.assign(alwaysTiming, FAST)
  a.installed()
  // The start in which it was installed, even right after the machine came up.
  a.app.host.context.db.exec('UPDATE boots SET machineAt = otgAt - 30000')
  // Told here, so the time since the real machine came up does not count.
  a.put('proc/stat', 'cpu 1\nbtime ' + Math.floor((Date.now() - 30_000) / 1000) + '\n')
  a.restart()
  assert.equal((await a.report()).boot, null)
  // The next one: here it came back by itself, with nobody in the machine.
  machine.again(40_000)
  const boot = await until(async () => { const { boot } = await a.report(); return boot?.checkedAt ? boot : undefined })
  assert.ok(boot.otgAt - boot.machineAt >= 39_000 && boot.otgAt - boot.machineAt < 45_000)
  assert.equal(boot.alone, true)
  assert.equal(boot.units, undefined)
  // The service restarting is not another start of the machine.
  a.restart()
  assert.equal((await a.report()).boot!.otgAt, boot.otgAt)
  // Somebody opened it three hours after the machine came up: it did not come back by itself.
  machine.again(3 * 3_600_000)
  assert.equal((await a.report()).boot, null)
  a.say('sessoes', ' 1 1000 ana seat0 tty2\n')
  machine.again()
  await until(async () => (await a.report()).boot?.checkedAt)
  assert.equal((await a.report()).boot!.alone, undefined)
  // Somebody is already in, but it was systemd that opened it, with the permission that was there before the start.
  const manager = 'proc/' + process.ppid + '/comm', since = (ago: number) => { const at = new Date(Date.now() - ago); utimesSync(join(a.root, LINGER), at, at) }, alone = async () => { machine.again(); await until(async () => (await a.report()).boot?.checkedAt); return (await a.report()).boot!.alone }
  a.put(manager, 'systemd\n'); since(86_400_000)
  assert.equal(await alone(), true)
  a.say('unidade', 'disabled')
  assert.equal(await alone(), undefined)
  a.say('unidade', 'enabled'); since(1000)
  assert.equal(await alone(), undefined, 'a permissão veio depois da partida')
  since(86_400_000); a.put(manager, 'bash\n')
  assert.equal(await alone(), undefined, 'aberto num terminal')
  // Without who tells the sessions, the empty list of "who" proves nothing.
  a.without('loginctl'); a.tool('who', '')
  assert.equal(await alone(), undefined)
})

test('o marcado que não volta gera uma tentativa e um aviso; o que uma pessoa parou, nenhum', async t => {
  const port = createServer().listen(0, '127.0.0.1')
  await once(port, 'listening')
  t.after(() => port.close())
  const door = { port: (port.address() as { port: number }).port + '/tcp', address: '127.0.0.1', public: false } as Unit['ports'][number]
  const a = always(t, { units: [container('web', { project: 'otg', ports: [door] }), container('banco', { project: 'oculto' }), container('parado'), container('mudo', { ports: [{ ...door, port: '9/tcp' }] })] }), machine = reboots(a)
  a.tool('docker', INSPECT(''))
  a.say('docker-politicas', '"/web" "always" false\n"/banco" "always" false\n"/parado" "always" false\n"/mudo" "always" false\n')
  machine.again()
  for (const unit of a.units) assert.equal((await a.go('unit.always', { unit: unit.id, on: true })).state, 'done')
  assert.equal((await a.go('unit.stop', { unit: 'docker:parado' })).state, 'done')
  Object.assign(alwaysTiming, FAST)
  machine.again(40_000, () => { a.forget(); for (const unit of a.units) if (['banco', 'parado'].includes(unit.name)) Object.assign(unit, { state: 'stopped', actions: ['start'] }) })
  const boot = await until(async () => { const { boot } = await a.report(); return boot?.checkedAt ? boot : undefined })
  assert.deepEqual([boot.units!.total, boot.units!.back, boot.units!.missing.map(({ name }) => name).sort()], [3, 1, ['banco', 'mudo']])
  assert.match(JSON.stringify(boot.units!.missing), /a porta dele não responde/)
  const starts = () => a.calls('docker').filter(({ args }) => ['start', 'restart'].includes(args[0])).map(({ args }) => args.join(' '))
  assert.deepEqual(starts(), ['start banco'])
  assert.deepEqual(alertsOf(a).map(({ id, level, fix }) => [id, level, fix && 'op' in fix && fix.op]).sort(), [['always:docker:banco', 'danger', 'unit.start'], ['always:docker:mudo', 'danger', undefined]])
  // Another start of the service in the same start of the machine neither tries again nor forgets.
  a.restart()
  await until(async () => (await a.report()).boot?.checkedAt)
  await new Promise(done => setTimeout(done, 200))
  assert.deepEqual(starts(), ['start banco'])
  assert.deepEqual(alertsOf(a).map(({ id }) => id).sort(), ['always:docker:banco', 'always:docker:mudo'])
  // Cut by what the person reaches, with an account that still adds up.
  const dev = (await a.report(person('dev'))).boot!
  assert.deepEqual([dev.units!.total, dev.units!.back, dev.units!.missing], [1, 1, []])
})

test('Docker que demora a abrir: nada é dado como sumido, e quando ele responde o marcado é ligado uma vez', async t => {
  const a = always(t, { units: [container('banco'), container('web'), container('velho')] }), machine = reboots(a)
  a.tool('docker', INSPECT(''))
  a.say('docker-politicas', '"/banco" "always" false\n"/web" "always" false\n"/velho" "always" false\n')
  machine.again()
  for (const unit of a.units) assert.equal((await a.go('unit.always', { unit: unit.id, on: true })).state, 'done')
  Object.assign(alwaysTiming, FAST)
  const [banco, web] = a.units
  machine.again(40_000, () => { a.forget(); a.units.length = 0; a.say('docker-mudo') })
  const boot = await until(async () => { const { boot } = await a.report(); return boot?.checkedAt ? boot : undefined })
  assert.deepEqual(boot.units!.missing.map(({ unsure }) => unsure), [true, true, true])
  assert.match(JSON.stringify(boot.units!.missing), /o Docker não respondeu/)
  assert.deepEqual(alertsOf(a).map(({ level }) => level), ['warn', 'warn', 'warn'])
  const starts = () => a.calls('docker').filter(({ args }) => args[0] === 'start').map(({ args }) => args.join(' '))
  assert.deepEqual(starts(), [])
  // It opened: one came with it, one is stopped and one was deleted.
  Object.assign(banco, { state: 'stopped', actions: ['start'] })
  a.units.push(banco, web); rmSync(join(a.base, 'estado/docker-mudo'))
  const late = await until(async () => { const { units } = (await a.report()).boot!; return units!.missing.every(({ unsure }) => !unsure) ? units : undefined })
  assert.deepEqual([late.back, late.missing.map(({ name, why }) => [name, why!.text])], [1, [['banco', 'O OTG tentou ligá-lo uma vez, e ele não ficou no ar.'], ['velho', 'Não está mais nesta máquina.']]])
  await new Promise(done => setTimeout(done, 200))
  assert.deepEqual(starts(), ['start banco'])
  assert.deepEqual(alertsOf(a).map(({ id, level }) => [id, level]).sort(), [['always:docker:banco', 'danger'], ['always:docker:velho', 'danger']])
})

test('parado por fora continua parado mesmo que o OTG reinicie antes de reparar, e não é religado na partida seguinte', async t => {
  const a = always(t, { units: [container('web')] }), machine = reboots(a)
  a.tool('docker', INSPECT('')); a.say('docker-politicas', '"/web" "unless-stopped" false\n')
  machine.again()
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: true })).state, 'done')
  Object.assign(alwaysTiming, FAST)
  machine.again()
  await until(async () => (await a.report()).boot?.checkedAt)
  a.restart(() => Object.assign(a.units[0], { state: 'stopped', actions: ['start'] }))
  await until(async () => (await a.report()).units[0].stopped)
  machine.again(40_000, () => a.forget())
  await until(async () => (await a.report()).boot?.checkedAt)
  assert.deepEqual([a.calls('docker').filter(({ args }) => args[0] === 'start'), alertsOf(a)], [[], []])
})

test('o que voltou depois do reinício só conta para quem alcança: projeto de outros e conversa geral ficam de fora', async t => {
  const a = always(t), machine = reboots(a)
  Object.assign(alwaysTiming, FAST)
  machine.again(40_000)
  const { host: { context }, store } = a.app, went = (project: string, more: Parameters<typeof store.create>[5] = {}) => store.append(store.create(project, 'claude', 'x', null, null, more).id, 'system', WENT_ON.restart)
  went('otg'); went('segredo'); went('geral', { kind: 'general', owner: 'dev-1' }); went('geral', { kind: 'general', owner: 'outra' })
  context.services.cards = { running: () => [{ card: 'a', number: 1, stage: 'testing', publishing: false, project: 'segredo' }, { card: 'b', number: 2, stage: 'testing', publishing: false, project: 'otg' }] }
  context.activity = () => ({ talks: [{ id: 's', title: 'x', project: 'segredo', owner: null, general: false, card: 'a', state: 'asking' }], servers: [], tunnels: [] })
  await until(async () => (await a.report()).boot?.checkedAt)
  const seen = async (who?: Principal) => { const { sessions, cards } = (await a.report(who)).boot!; return [sessions, cards] }
  assert.deepEqual(await seen(), [4, { back: 2, asking: 1 }])
  assert.deepEqual(await seen(person('dev')), [2, { back: 1, asking: 0 }])
  assert.deepEqual(await seen(person('dev', { id: 'dev-2', projects: [] })), [undefined, undefined])
  // A general conversation is only of who opened it, also for an administrator.
  assert.deepEqual(await seen(person('admin')), [2, { back: 2, asking: 1 }])
  assert.doesNotMatch(JSON.stringify(await a.report()), /segredo|went/)
})

test('no dia a dia: parado por fora fica como parado, e a marca que o Compose apagou é avisada com o conserto', async t => {
  const a = always(t, { units: [container('web')] })
  a.tool('docker', INSPECT('')); a.say('docker-politicas', '"/web" "no" false\n')
  Object.assign(alwaysTiming, FAST)
  a.restart()
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: true })).state, 'done')
  await new Promise(done => setTimeout(done, 200))
  assert.deepEqual([alertsOf(a), (await a.report()).units[0].stopped], [[], undefined])
  a.units[0].state = 'stopped'
  const stopped = await until(async () => (await a.report()).units[0].stopped)
  assert.equal(stopped.by, null)
  assert.deepEqual(alertsOf(a), [])
  a.units[0].state = 'running'
  await until(async () => !(await a.report()).units[0].stopped)
  a.say('docker-politicas', '"/web" "" false\n')
  await until(async () => (await a.report()).units[0].lost)
  assert.deepEqual(alertsOf(a).map(({ id, fix }) => [id, fix]), [['mark:docker:web', { op: 'unit.always', params: { unit: 'docker:web', on: true } }]])
  assert.equal((await a.go('unit.always', { unit: 'docker:web', on: true })).state, 'done')
  await until(() => !alertsOf(a).length)
})

test('o vigia aparece na tela quando travou, e vira aviso depois de três vezes', async t => {
  const a = always(t), file = join(a.home, 'watchdog.json'), now = Date.now()
  assert.equal((await a.checks()).watchdog, undefined)
  writeFileSync(file, JSON.stringify({ endings: [now - 3_600_000] }))
  assert.deepEqual([(await a.checks()).watchdog.state, alertsOf(a)], ['warn', []])
  writeFileSync(file, JSON.stringify({ endings: [now - 3000, now - 2000, now - 1000] }))
  assert.deepEqual([(await a.checks()).watchdog.state, alertsOf(a).map(({ id }) => id)], ['danger', ['watchdog']])
})

test('o login que só o cofre da área de trabalho guarda é avisado, com o nome da IA', async t => {
  const a = always(t)
  a.installed()
  // The Antigravity of the test says that it is signed in, and there is no file with its login.
  const shut = (await a.checks()).agents
  assert.deepEqual([shut.state, shut.what.params, shut.fix], ['warn', { names: 'Antigravity' }, undefined])
  for (const name of ['antigravity-oauth-token', 'antigravity-oauth-token-unified']) {
    const file = join(a.home, '.gemini/antigravity-cli', name)
    a.write(file, '{}')
    assert.equal((await a.checks()).agents.state, 'ok', name)
    rmSync(file)
  }
})
