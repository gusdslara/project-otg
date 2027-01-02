import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { cronLine, launcherIn, renderHostRunnerScript, renderNodeLauncher, renderSystemdUnit, repairUnit, termuxBootIn, withCron } from '../../src/setup.ts'
import { until } from '../host-app.ts'
import { machine, REPO } from '../install/world.ts'

const OLD = (home: string, node: string, extra = '') => `[Unit]
Description=Project OTG Host (vps-dev)
After=network-online.target
# Nota da pessoa.
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory=${home}/project-otg
Environment=PATH=${home}/.nvm/versions/node/v24.0.0/bin:/usr/bin:/bin
${extra}ExecStart=${node} ${home}/project-otg/src/main.ts host ${home}/.config/project-otg/host.json
Restart=always
RestartSec=3
RestartSteps=6
RestartMaxDelaySec=300

[Install]
WantedBy=default.target
`

test('a unidade da 0.3.1 ganha o que falta e o resto fica como a pessoa deixou', () => {
  const before = OLD('/home/ana', '/home/ana/.nvm/versions/node/v24.0.0/bin/node', 'Environment=MINHA=1\nMemoryMax=2G\n'), launcher = '/home/ana/otg-node', after = repairUnit(before, { systemd: 255, launcher })
  assert.doesNotMatch(after, /network-online/)
  for (const line of ['EnvironmentFile=-%h/.config/project-otg/voice.env', 'OOMPolicy=continue', 'RestartSteps=6', 'Environment=MINHA=1', 'MemoryMax=2G', '# Nota da pessoa.', 'ExecStart=/home/ana/otg-node /home/ana/project-otg/src/main.ts host /home/ana/.config/project-otg/host.json', 'WantedBy=default.target']) assert.ok(after.split('\n').includes(line), line)
  assert.doesNotMatch(after, /NoNewPrivileges/)
  // Doing it again changes nothing, which is also how an update knows that there is nothing to do.
  assert.equal(repairUnit(after, { systemd: 255, launcher }), after)
  const debian12 = repairUnit(before, { systemd: 252, launcher })
  assert.doesNotMatch(debian12, /RestartSteps|RestartMaxDelaySec/)
  assert.match(debian12, /^OOMPolicy=continue$/m)
  assert.doesNotMatch(renderSystemdUnit({ hostId: 'a', repoDir: '/r', nodeBin: '/n', configPath: '/c', pathEnv: '/p', systemd: 252 }), /RestartSteps|network-online/)
  const fresh = renderSystemdUnit({ hostId: 'a', repoDir: '/r', nodeBin: launcher, configPath: '/c', pathEnv: '/p' })
  assert.equal(repairUnit(fresh, { systemd: 255, launcher }), fresh)
})

test('a unidade escrita de outro jeito também ganha o Node.js que não some, e o que não é do OTG fica', () => {
  const launcher = '/home/ana/otg-node', exec = (line: string) => /^ExecStart=.*$/m.exec(repairUnit('[Unit]\n\n[Service]\nExecStart=' + line + '\n', { systemd: 255, launcher }))![0].slice('ExecStart='.length)
  for (const [before, after] of [
    ['/usr/bin/env node src/main.ts host /c.json', '/usr/bin/env ' + launcher + ' src/main.ts host /c.json'],
    ['/opt/node/bin/node --max-old-space-size=512 /r/src/main.ts host /c.json', launcher + ' --max-old-space-size=512 /r/src/main.ts host /c.json'],
    ['/opt/meu-node /r/src/main.ts host /c.json', launcher + ' /r/src/main.ts host /c.json'],
    ['/usr/bin/bash /home/ana/abre.sh', '/usr/bin/bash /home/ana/abre.sh'],
  ]) assert.equal(exec(before), after)
})

test('a linha do cron entra uma vez, e a tabela da pessoa fica', () => {
  const table = '0 3 * * * backup\n@reboot outra-coisa\n', once = withCron(table, '/a/otg-host')
  assert.equal(once, table + cronLine('/a/otg-host') + '\n')
  assert.equal(withCron(once, '/b/otg-host'), table + cronLine('/b/otg-host') + '\n')
})

/** The setup of this folder on a machine of pretend, up to the service answering. */
async function installed(options: Parameters<typeof machine>[0], prepare: (host: ReturnType<typeof machine>) => void = () => {}) {
  const host = machine(options)
  prepare(host)
  const { code, out } = await host.run(process.execPath, [join(REPO, 'src/main.ts'), 'setup', '--id', 'vps-dev', '--relay', 'http://127.0.0.1:9', '--token-stdin', '--dir', host.home], { input: 'x'.repeat(43) + '\n' })
  assert.equal(code, 0, out)
  const port = JSON.parse(readFileSync(join(host.home, '.config/project-otg/host.json'), 'utf8')).port
  const answers = () => fetch('http://127.0.0.1:' + port + '/health').then(({ ok }) => ok, () => false)
  await until(answers, 20_000)
  return { host, out, answers, gone: () => until(async () => !await answers(), 15_000), back: () => until(answers, 20_000) }
}
const pidOf = (home: string) => Number(readFileSync(join(home, '.local/share/project-otg/vps-dev.pid'), 'utf8'))
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const childrenOf = (pid: number) => readFileSync('/proc/' + pid + '/task/' + pid + '/children', 'utf8').trim().split(' ').filter(Boolean).map(Number)

test('com systemd: linger ligado, unidade habilitada, e o OTG volta mesmo sem o Node do dia da instalação', async () => {
  const { host, gone, back, out } = await installed({})
  const ctl = (...args: string[]) => host.run(join(host.bin, 'systemctl'), ['--user', ...args])
  try {
    assert.doesNotMatch(out, /Aviso: o sistema não deixou/)
    assert.equal(readFileSync(join(host.state, 'linger'), 'utf8').trim(), 'yes')
    assert.match(readFileSync(join(host.state, 'chamadas'), 'utf8'), /systemctl --user enable otg-host\.service/)
    await ctl('stop'); await gone()
    // The version of that day is gone; another one, of the nvm, is there.
    const launcher = launcherIn(host.home), nvm = join(host.home, '.nvm/versions/node/v26.1.0/bin')
    writeFileSync(launcher, renderNodeLauncher(join(host.home, 'node-que-saiu')))
    rmSync(join(host.bin, 'node'))
    mkdirSync(nvm, { recursive: true }); symlinkSync(process.execPath, join(nvm, 'node'))
    await ctl('start')
    await back()
  } finally { await ctl('stop'); host.close() }
})

test('linger recusado é dito com o comando, e o serviço fica ligado', async () => {
  const { host, out } = await installed({}, host => host.mark('linger-recusa'))
  try { assert.match(out, /Aviso: o sistema não deixou o OTG começar com a máquina[^\n]*sudo loginctl enable-linger/) } finally { await host.run(join(host.bin, 'systemctl'), ['--user', 'stop']); host.close() }
})

const withCrontab = (host: ReturnType<typeof machine>) => host.tool('crontab', 'case $1 in -l) cat "$STATE/crontab" 2>/dev/null || exit 1 ;; -) cat >"$STATE/crontab" ;; esac')

test('sem systemd: o laço reergue, o cron liga na partida, e um PID que virou de outro programa não é tocado', async () => {
  const { host, answers, gone, back } = await installed({ systemd: false }, withCrontab), runner = join(host.home, '.local/bin/otg-host')
  const otg = (word: string) => host.run('/bin/bash', [runner, word])
  const other = spawn(join(host.bin, 'sleep'), ['600'])
  try {
    const loop = pidOf(host.home), [first] = childrenOf(loop)
    process.kill(first, 'SIGKILL')
    await until(() => { const [next] = childrenOf(loop); return next !== undefined && next !== first && answers() }, 20_000)
    assert.match((await otg('status')).out, /ativo/)
    assert.match((await otg('start')).out, /já está rodando/)
    // The machine is turned off: nothing gets to say goodbye, and the number is given to somebody else.
    const [second] = childrenOf(loop)
    process.kill(loop, 'SIGKILL'); process.kill(second, 'SIGKILL'); await gone()
    writeFileSync(join(host.home, '.local/share/project-otg/vps-dev.pid'), other.pid + '\n')
    assert.equal((await otg('status')).code, 1)
    assert.match((await otg('stop')).out, /não estava rodando/)
    assert.ok(alive(other.pid!))
    writeFileSync(join(host.home, '.local/share/project-otg/vps-dev.pid'), other.pid + '\n')
    // What cron does at the start, with almost nothing in the environment.
    const line = readFileSync(join(host.state, 'crontab'), 'utf8').split('\n').find(row => row.startsWith('@reboot'))!
    assert.equal((await host.run('/bin/sh', ['-c', line.slice('@reboot '.length)])).code, 0)
    await back()
    assert.ok(alive(other.pid!))
    const last = pidOf(host.home), [node] = childrenOf(last)
    assert.match((await otg('stop')).out, /parado/)
    await until(() => !alive(last) && !alive(node))
    assert.equal(await answers(), false)
  } finally { other.kill(); await otg('stop'); host.close() }
})

/** The runner of the OTG, with a small script in the place of the OTG: it writes down that it started and takes "slow" seconds to leave. */
function loose(t: TestContext, { slow = 0, env = {} }: { slow?: number; env?: Record<string, string> } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'otg-laco-')), runner = join(base, 'otg-host'), started = join(base, 'ligou')
  mkdirSync(join(base, 'repo/src'), { recursive: true }); writeFileSync(join(base, 'repo/src/main.ts'), '')
  writeFileSync(join(base, 'node.sh'), `echo "$$ \${OTG_PARTIDA-}" >>"${started}"\ntrap '${slow < 0 ? ':' : 'sleep ' + slow + '; exit 0'}' TERM\nwhile :; do sleep 0.1; done\n`)
  writeFileSync(runner, renderHostRunnerScript({ repoDir: join(base, 'repo'), nodeBin: join(base, 'node.sh'), configPath: join(base, 'host.json'), logFile: join(base, 'log'), pidFile: join(base, 'pid'), pathEnv: '/usr/bin:/bin', isTermux: false, runner }), { mode: 0o755 })
  const rows = () => existsSync(started) ? readFileSync(started, 'utf8').trim().split('\n').map(row => row.split(' ')) : []
  const living = () => rows().map(([pid]) => Number(pid)).filter(pid => { try { return !/^\d+ \(.*\) Z/.test(readFileSync('/proc/' + pid + '/stat', 'utf8')) } catch { return false } })
  const otg = (word: string) => { const { status, stdout, stderr } = spawnSync('bash', [runner, word], { encoding: 'utf8', env: { ...process.env, ...env } }); return { code: status, out: stdout + stderr } }
  t.after(() => { spawnSync('bash', [runner, 'stop'], { env: { ...process.env, OTG_HOST_PATIENCE: '0' } }); rmSync(base, { recursive: true, force: true }) })
  return { otg, rows, living, loop: () => Number(readFileSync(join(base, 'pid'), 'utf8')) }
}

test('otg-host restart espera o OTG que demora a sair, e deixa um só no ar', async t => {
  const a = loose(t, { slow: 18 })
  a.otg('start'); await until(() => a.rows().length === 1)
  const { code, out } = a.otg('restart')
  assert.equal(code, 0, out)
  await until(() => a.rows().length === 2)
  assert.deepEqual([a.living().length, a.otg('status').code], [1, 0])
})

test('otg-host stop encerra à força o que não sai no prazo, e restart não fica no meio', async t => {
  const a = loose(t, { slow: -1, env: { OTG_HOST_PATIENCE: '1' } })
  a.otg('start'); await until(() => a.rows().length === 1)
  const { code, out } = a.otg('restart')
  assert.equal(code, 0, out)
  assert.match(out, /à força/)
  await until(() => a.rows().length === 2)
  assert.equal(a.living().length, 1)
  assert.equal(a.otg('stop').code, 0)
  assert.equal(a.living().length, 0)
})

test('otg-host: se só o laço morre, o OTG continua sendo o dele; start põe outro laço sem abrir um segundo OTG', async t => {
  const a = loose(t)
  a.otg('start'); await until(() => a.rows().length === 1)
  const [first] = a.living()
  process.kill(a.loop(), 'SIGKILL')
  await until(() => a.otg('vigiado').code !== 0)
  assert.match(a.otg('status').out, new RegExp(first + '\\).*nada o liga de novo'))
  assert.match(a.otg('start').out, /já estava rodando/)
  await new Promise(done => setTimeout(done, 1500))
  assert.deepEqual([a.living(), a.otg('vigiado').code], [[first], 0])
  // The new loop does for it what the old one did.
  process.kill(first, 'SIGKILL')
  // The one that was ended may still be in the list for an instant: one reading decides, or it could leave between two of them.
  await until(() => { const now = a.living(); return now.length === 1 && now[0] !== first }, 15_000)
  // And without a loop, stop still ends the one that is left.
  process.kill(a.loop(), 'SIGKILL')
  await until(() => a.otg('vigiado').code !== 0)
  assert.match(a.otg('stop').out, /parado/)
  assert.equal(a.living().length, 0)
  assert.equal(a.otg('cuidar').code, 1, 'sem OTG no ar, cuidar não liga nada')
  assert.equal(a.rows().length, 2)
})

test('otg-host: quem foi ligado pela partida da máquina leva a marca, e quem foi ligado por uma pessoa não', async t => {
  const a = loose(t, { env: { OTG_PARTIDA: '1' } })
  a.otg('start'); await until(() => a.rows().length === 1)
  a.otg('stop'); a.otg('partida'); await until(() => a.rows().length === 2)
  assert.deepEqual(a.rows().map(([, mark]) => mark ?? ''), ['', '1'])
})

test('otg-host: fechar o terminal em que ele foi ligado não derruba o OTG', async t => {
  const a = loose(t), group = (pid: number | 'self') => readFileSync('/proc/' + pid + '/stat', 'utf8').replace(/^.*\) /, '').split(' ')[2]
  a.otg('start'); await until(() => a.rows().length === 1)
  // A terminal that closes sends SIGHUP to the whole group of what runs in front, which is the one of this test.
  for (const pid of [a.loop(), a.living()[0]!]) assert.notEqual(group(pid), group('self'))
})

test('systemctl sem systemd rodando não engana o setup: o otg-host liga o OTG', async () => {
  const { host, out } = await installed({ systemd: false }, host => { withCrontab(host); host.tool('systemctl', 'case "$*" in *--version*) echo "systemd 257 (x)" ;; *) echo "Failed to connect to bus: No medium found" >&2; exit 1 ;; esac') })
  try { assert.match(out, /Iniciado via/); assert.match(readFileSync(join(host.state, 'crontab'), 'utf8'), /@reboot/) } finally { await host.run('/bin/bash', [join(host.home, '.local/bin/otg-host'), 'stop']); host.close() }
})

test('serviço que não liga não é dado como instalado', async () => {
  const host = machine({})
  try {
    host.mark('nao-liga')
    const { code, out } = await host.run(process.execPath, [join(REPO, 'src/main.ts'), 'setup', '--id', 'vps-dev', '--relay', 'http://127.0.0.1:9', '--token-stdin', '--dir', host.home], { input: 'x'.repeat(43) + '\n' })
    assert.equal(code, 1, out)
    assert.match(out, /o OTG não ligou[\s\S]*systemctl --user enable --now otg-host\.service/)
  } finally { await host.close() }
})

test('sem systemd e sem cron, o setup diz que ninguém liga o OTG na partida', async () => {
  const { host, out } = await installed({ systemd: false })
  try { assert.match(out, /Aviso: nada liga o OTG quando a máquina volta[^\n]*otg-host partida/) } finally { await host.run('/bin/bash', [join(host.home, '.local/bin/otg-host'), 'stop']); host.close() }
})

test('Termux: o script da partida existe sempre, segura o celular acordado e liga o OTG sem nada do terminal pronto', async () => {
  const { host, gone, back, out } = await installed({ termux: true }, host => { host.tool('termux-wake-lock', ':'); mkdirSync(join(host.env.PREFIX!, 'var/service'), { recursive: true }) }), prefix = host.env.PREFIX!, runner = join(prefix, 'bin/otg-host')
  try {
    assert.match(out, /Termux:Boot/)
    const boot = termuxBootIn(host.home)
    assert.match(readFileSync(boot, 'utf8'), /termux-wake-lock/)
    await host.run('/bin/bash', [runner, 'stop']); await gone()
    writeFileSync(join(host.state, 'chamadas'), '')
    // Termux:Boot gives neither PREFIX nor the path of the programs.
    for (const name of ['sh', 'bash']) if (!existsSync(join(prefix, 'bin', name))) symlinkSync('/bin/' + name, join(prefix, 'bin', name))
    assert.equal((await host.run('/bin/sh', [boot], { more: { PREFIX: '', TERMUX_VERSION: '' } })).code, 0)
    await back()
    assert.match(readFileSync(join(host.state, 'chamadas'), 'utf8'), /^termux-wake-lock/m)
  } finally { await host.run('/bin/bash', [runner, 'stop']); host.close() }
})

test('Termux com termux-services: o serviço é habilitado, com wake lock, e a partida sobe quem cuida dos serviços', async () => {
  const host = machine({ termux: true }), prefix = host.env.PREFIX!
  try {
    mkdirSync(join(prefix, 'var/service'), { recursive: true }); mkdirSync(join(prefix, 'etc/profile.d'), { recursive: true })
    writeFileSync(join(prefix, 'etc/profile.d/start-services.sh'), 'echo servicos >"' + join(host.state, 'servicos') + '"\n')
    host.tool('sv-enable', ':'); host.tool('sv', ':')
    const { code, out } = await host.run(process.execPath, [join(REPO, 'src/main.ts'), 'setup', '--id', 'celular', '--relay', 'http://127.0.0.1:9', '--token-stdin', '--dir', host.home], { input: 'x'.repeat(43) + '\n' })
    assert.equal(code, 0, out)
    const run = readFileSync(join(prefix, 'var/service/otg-host/run'), 'utf8')
    assert.match(run, /termux-wake-lock[\s\S]*exec sh /)
    assert.match(readFileSync(join(host.state, 'chamadas'), 'utf8'), /^sv-enable otg-host/m)
    await host.run('/bin/sh', [termuxBootIn(host.home)])
    assert.ok(existsSync(join(host.state, 'servicos')))
  } finally { host.close() }
})

test('setup --only-service põe em ordem o serviço da 0.3.1 sem parar nada, e repetir não muda mais', async () => {
  const host = machine({})
  try {
    const unit = join(host.home, '.config/systemd/user/otg-host.service'), config = join(host.home, '.config/project-otg/host.json')
    mkdirSync(join(host.home, '.config/systemd/user'), { recursive: true }); mkdirSync(join(host.home, '.config/project-otg'), { recursive: true })
    writeFileSync(unit, OLD(host.home, join(host.bin, 'node')))
    writeFileSync(config, JSON.stringify({ id: 'vps-dev', database: join(host.home, 'x.sqlite') })); chmodSync(config, 0o600)
    const refresh = () => host.run(process.execPath, [join(REPO, 'src/main.ts'), 'setup', '--only-service'])
    const first = await refresh()
    assert.equal(first.code, 0, first.out)
    assert.match(first.out, /atualizado para voltar sozinho/)
    assert.match(readFileSync(unit, 'utf8'), /^OOMPolicy=continue$/m)
    assert.equal(readFileSync(join(host.state, 'linger'), 'utf8').trim(), 'yes')
    const calls = readFileSync(join(host.state, 'chamadas'), 'utf8')
    assert.match(calls, /daemon-reload/)
    assert.doesNotMatch(calls, /--user (stop|start|restart)/)
    assert.equal((await refresh()).out.trim(), '')
  } finally { host.close() }
})
