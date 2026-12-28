import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { until } from '../host-app.ts'
import { refusal } from '../../src/system/units.ts'
import { fakeSystem, HELPER } from './fake.ts'
import { NEVER, TAKEN } from './lists.ts'

const has = (name: string) => spawnSync('/bin/sh', ['-c', 'command -v "$1"', 'sh', name]).status === 0
const system = (t: TestContext, options?: Parameters<typeof fakeSystem>[0]) => { const fake = fakeSystem(options); t.after(fake.close); return fake }

test('o ajudante é válido em cada shell que existe aqui', () => {
  for (const [file, ...args] of [['sh'], ['dash'], ['bash', '--posix'], ['busybox', 'sh']]) if (has(file)) execFileSync(file, [...args, '-n', HELPER])
  if (has('shellcheck')) execFileSync('shellcheck', ['-s', 'sh', '--severity=error', HELPER])
})

for (const shell of ['sh', 'bash']) test('recusa de novo o que o host já recusou (' + shell + ')', t => {
  const fake = system(t, { shell })
  const evil = ['a b', 'a;b', 'a$b', '-a', '', 'a\nb', '`a`', '../a', 'a|b', '--purge']
  for (const one of evil) {
    for (const args of [['package', one], ['service', 'start', one + '.service'], ['service', 'restart', one], ['container', 'stop', one], ['user', one], ['swap', one], ['firewall', 'on', one], ['firewall', 'on', one + '/tcp'], ['read', 'logs', 'docker:' + one, '10'], ['read', 'logs', 'system:' + one, '10'], ['read', 'logs', 'docker:web', one], ['keep', one], ['undo', one], ['clean', one], ['updates', one], ['auto-updates', one], ['desktop', one], ['service', one, 'web.service'], ['container', one, 'web'], ['autostart', one, 'on'], ['autostart', one + '.service', 'on'], ['autostart', 'web.service', one], ['container-always', one, 'on'], ['container-always', 'web', one], ['suspend', one], ['linger', one], ['read', one], [one]]) {
      assert.equal(fake.admin(args).code, 2, JSON.stringify(args))
    }
  }
  for (const args of [['package', 'nome-'], ['package', 'nao-existe'], ['package'], ['package', 'a', 'b'], ['swap', '255'], ['swap', '65537'], ['swap', '0300'], ['swap-off', 'x'], ['reboot', 'x'], ['ready', 'x'], ['ssh-harden', 'x'], ['firewall', 'on', '0/tcp'], ['firewall', 'on', '65536/udp'], ['firewall', 'on', '80'], ['firewall', 'off', '80/tcp'], ['firewall'], ['read'], ['service', 'enable', 'web.service'], ['service', 'start', 'sumido.service'], ['container', 'rm', 'web'], ['sh', '-c', 'id'], []]) {
    assert.equal(fake.admin(args).code, 2, JSON.stringify(args))
  }
  const changed = fake.calls().filter(({ name, args }) => ['apt-get', 'ufw', 'useradd', 'mkswap', 'reboot', 'systemd-run'].includes(name) || (name === 'systemctl' && !['show', 'is-active'].includes(args[0])) || (name === 'docker' && args[0] !== 'ps'))
  assert.deepEqual(changed, [])
})

test('voltar com a máquina: cada verbo faz só aquilo, e o que cortaria o acesso é recusado', t => {
  const fake = system(t), ran = (name: string) => fake.calls(name).map(({ args }) => args.join(' ')).filter(line => !/^(show|ps|inspect)/.test(line))
  for (const [args, name, expected] of [
    [['autostart', 'docker.service', 'on'], 'systemctl', 'enable -- docker.service'], [['autostart', 'web.service', 'off'], 'systemctl', 'disable -- web.service'],
    [['container-always', 'web', 'on'], 'docker', 'update --restart unless-stopped web'], [['container-always', 'web', 'off'], 'docker', 'update --restart no web'],
    [['linger'], 'loginctl', 'enable-linger ana'],
    [['suspend', 'off'], 'systemctl', 'mask -- sleep.target suspend.target hibernate.target hybrid-sleep.target suspend-then-hibernate.target'],
  ] as [string[], string, string][]) { fake.forget(); assert.equal(fake.admin(args).code, 0, args.join(' ')); assert.deepEqual(ran(name), [expected]) }
  assert.match(fake.get('etc/systemd/logind.conf.d/60-otg.conf')!, /^HandleLidSwitch=ignore$/m)
  fake.forget()
  assert.equal(fake.admin(['suspend', 'on']).code, 0)
  assert.deepEqual(ran('systemctl'), ['unmask -- sleep.target suspend.target hibernate.target hybrid-sleep.target suspend-then-hibernate.target'])
  assert.equal(fake.get('etc/systemd/logind.conf.d/60-otg.conf'), undefined)
  fake.forget()
  for (const name of ['ssh', 'NetworkManager', 'otg-host', 'ufw']) assert.equal(fake.admin(['autostart', name + '.service', 'off']).code, 2, name)
  for (const user of ['', 'root', '-x', 'a b']) assert.equal(fake.admin(['linger'], { user }).code, 2, user)
  assert.deepEqual([ran('systemctl'), ran('loginctl')], [[], []])
})

test('sem root não faz nada', t => {
  const fake = system(t)
  fake.tool('id', 'echo 1000')
  for (const args of [['ready'], ['read', 'check'], ['reboot']]) assert.equal(fake.admin(args).code, 1)
  assert.equal(fake.calls('ss').length + fake.calls('reboot').length, 0)
})

test('só com a regra de leitura, os verbos read passam e o resto não', t => {
  const fake = system(t)
  fake.rule('read')
  const sudo = (...args: string[]) => spawnSync(join(fake.bin, 'sudo'), ['-n', fake.helper, ...args], { encoding: 'utf8', env: {} })
  for (const args of [['read', 'units'], ['read', 'stats'], ['read', 'space'], ['read', 'sites'], ['read', 'check'], ['read', 'logs', 'docker:web', '5'], ['read', 'logs', 'system:web.service', '5']]) assert.equal(sudo(...args).status, 0, args.join(' '))
  for (const args of [['ready'], ['updates', 'all'], ['package', 'htop'], ['reboot'], ['firewall', 'off'], ['service', 'stop', 'web.service'], ['container', 'stop', 'web'], ['keep', 'aaaaaaaaaaaa']]) assert.equal(sudo(...args).status, 1, args.join(' '))
  // The wildcard of sudoers accepts any text after "read", so the helper is the one that refuses it.
  for (const args of [['read', 'units', 'x'], ['read', 'stats', '--all'], ['read', 'space', '-v'], ['read', 'sites', 'x'], ['read', 'check', 'x'], ['read', 'logs', 'docker:web', '5', '--follow'], ['read', 'package', 'htop'], ['read', 'logs', 'docker:outro', '5']]) assert.equal(sudo(...args).status, 2, args.join(' '))
  assert.equal(fake.calls('apt-get').length, 0)
})

test('nenhuma leitura traz variável de ambiente nem segredo do Caddy', t => {
  const fake = system(t), secret = 'segredo-de-mentira-123'
  fake.say('servicos', `Id=web.service\nDescription=Site "novo"\nLoadState=loaded\nActiveState=active\nSubState=running\nWorkingDirectory=/srv/web\nMainPID=42\nActiveEnterTimestamp=@1766700000\nMemoryCurrent=1048576\nCPUUsageNSec=[not set]\nEnvironment=SENHA=${secret}\nExecStart=/srv/web --token ${secret}\n\nId=sumido.service\nLoadState=not-found\n`)
  fake.say('caddy', JSON.stringify({ apps: { http: { servers: { a: { listen: [':443'], routes: [
    { match: [{ host: ['loja.exemplo.com', 'www.exemplo.com'] }], handle: [{ handler: 'subroute', routes: [{ handle: [{ handler: 'reverse_proxy', headers: { request: { set: { Authorization: ['Bearer ' + secret] } } }, upstreams: [{ dial: 'web:3000' }] }] }] }] },
    { match: [{ host: ['fotos.exemplo.com'] }], handle: [{ handler: 'authentication', providers: { http_basic: { accounts: [{ username: 'ana', password: secret }] } } }, { handler: 'file_server', root: '/srv/fotos' }] },
  ] } } }, tls: { automation: { policies: [{ issuers: [{ challenges: { dns: { provider: { name: 'cloudflare', api_token: secret } } } }] }] } } } }))
  fake.say('docker-inspect', '{"kind":"container","id":"aaa","name":"/web"}\n')
  const read = (...args: string[]) => { const { code, out } = fake.admin(['read', ...args]); assert.equal(code, 0); assert.ok(!out.includes(secret), args.join(' ')); return out }
  const units = read('units').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(units.map(item => [item.kind, item.name]), [['container', '/web'], ['service', 'web.service']])
  assert.deepEqual(units[1], { kind: 'service', name: 'web.service', title: 'Site "novo"', active: 'active', sub: 'running', folder: '/srv/web', pid: 42, since: 1766700000, memory: 1048576, cpuNs: null })
  const sites = read('sites').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(sites.find(site => site.hosts.includes('loja.exemplo.com')), { kind: 'site', hosts: ['loja.exemplo.com', 'www.exemplo.com'], proxy: ['web:3000'], root: null })
  assert.equal(sites.find(site => site.hosts.includes('fotos.exemplo.com')).root, '/srv/fotos')
  read('stats'); read('space'); read('check')
  // Docker is only asked for each field by name: the whole inspect carries the environment.
  for (const { args } of fake.calls('docker')) {
    const format = args[args.indexOf('--format') + 1] ?? ''
    assert.ok(!/Env|\{\{json \.\}\}|\.Config\}|\.Labels\}|\.Args|\.Cmd|\.Command/.test(format), format)
    // ".Id" only exists in the raw JSON, where a container without a health check breaks the whole line.
    if (args[0] === 'inspect') assert.ok(format.startsWith('{"kind":"container","id":{{json .ID}}'))
  }
  for (const { args } of fake.calls('systemctl')) assert.ok(!args.some(item => /Environment|Exec/.test(item)))
})

test('o espaço do Docker sai à parte do consumo: um não espera o outro', t => {
  const fake = system(t), asked = (what: string) => { fake.forget(); assert.equal(fake.admin(['read', what]).code, 0); return fake.calls('docker').map(({ args }) => args.slice(0, 2).join(' ')) }
  assert.deepEqual(asked('stats'), ['stats --no-stream'])
  assert.deepEqual(asked('space'), ['system df', 'system df'])
})

test('cada mudança chama o programa do sistema com os argumentos exatos', t => {
  const apt = ['-y', '-o', 'DPkg::Lock::Timeout=120', '-o', 'Dpkg::Options::=--force-confdef', '-o', 'Dpkg::Options::=--force-confold']
  const cases: [string, string[], string, string[][]][] = [
    ['debian', ['package', 'htop'], 'apt-get', [[...apt, '--no-remove', '--no-install-recommends', 'install', 'htop']]],
    ['debian', ['updates', 'all'], 'apt-get', [[...apt, 'update'], [...apt, '--with-new-pkgs', 'upgrade']]],
    ['debian', ['updates', 'security'], 'unattended-upgrade', [['-v']]],
    ['debian', ['clean', 'packages'], 'apt-get', [[...apt, 'clean']]],
    ['fedora', ['updates', 'security'], 'dnf', [['-y', 'upgrade', '--security']]],
    ['suse', ['updates', 'security'], 'zypper', [['--non-interactive', 'patch', '--category', 'security']]],
    ['arch', ['updates', 'security'], 'pacman', [['-Syu', '--noconfirm']]],
    ['alpine', ['updates', 'all'], 'apk', [['upgrade', '--update-cache']]],
    ['debian', ['container', 'restart', 'web'], 'docker', [['ps', '-a', '--format', '{{.Names}}'], ['inspect', '--type', 'container', '--format', '{{json .Name}} {{json .Config.Cmd}}', 'web'], ['restart', 'web']]],
    ['debian', ['clean', 'images'], 'docker', [['image', 'prune', '--all', '--force']]],
    ['debian', ['clean', 'cache'], 'docker', [['builder', 'prune', '--all', '--force']]],
  ]
  for (const [distro, args, name, expected] of cases) {
    const fake = system(t, { distro }), { code, err } = fake.admin(args)
    assert.equal(code, 0, args.join(' ') + ': ' + err)
    assert.deepEqual(fake.calls(name).map(call => call.args), expected, distro + ' ' + args.join(' '))
  }
  const fake = system(t)
  assert.equal(fake.admin(['service', 'restart', 'web.service']).code, 0)
  assert.deepEqual(fake.calls('systemctl').at(-1)?.args, ['restart', '--', 'web.service'])
  assert.equal(fake.admin(['auto-updates', 'on']).code, 0)
  assert.match(fake.get('etc/apt/apt.conf.d/20auto-upgrades')!, /Unattended-Upgrade "1"/)
  assert.equal(fake.admin(['auto-updates', 'off']).code, 0)
  assert.match(fake.get('etc/apt/apt.conf.d/20auto-upgrades')!, /Unattended-Upgrade "0"/)
  assert.equal(fake.admin(['reboot']).code, 0)
  assert.deepEqual(fake.calls('systemd-run').at(-1)?.args, ['--quiet', '--collect', '--on-active=3', 'systemctl', 'reboot'])
  assert.equal(fake.calls('reboot').length, 0)
})

test('sistema desconhecido responde que não sabe, sem tentar', t => {
  const fake = system(t, { distro: 'plan9' })
  for (const args of [['updates', 'all'], ['auto-updates', 'on'], ['package', 'htop'], ['clean', 'packages'], ['desktop', 'install']]) assert.equal(fake.admin(args).code, 3, args.join(' '))
})

test('serviço que é a porta de entrada, ou o próprio OTG, não para; nem por outro nome', t => {
  const fake = system(t)
  for (const [action, names] of Object.entries(NEVER)) for (const name of names) {
    assert.equal(fake.admin(['service', action, name + '.service']).code, 2, action + ' ' + name)
    assert.ok(refusal(action as 'start', name + '.service'), 'o host também recusa: ' + action + ' ' + name)
  }
  for (const [action, name] of [['start', 'ssh'], ['restart', 'ssh'], ['restart', 'NetworkManager'], ['start', 'otg-host'], ['stop', 'nginx'], ['stop', 'docker']] as const) assert.equal(refusal(action, name + '.service'), undefined, action + ' ' + name)
  fake.say('apelido', 'ssh.service\n')
  assert.equal(fake.admin(['service', 'stop', 'porta.service']).code, 2)
  fake.say('apelido', 'systemd-poweroff.service\n')
  assert.equal(fake.admin(['service', 'start', 'porta.service']).code, 2)
  assert.ok(!fake.calls('systemctl').some(call => call.args[0] !== 'show'))
})

test('o contêiner do painel não para nem reinicia pelo ajudante', t => {
  const fake = system(t)
  fake.say('docker-comandos', '"/web" ["node","src/main.ts","relay","/run/otg/relay.json"]\n')
  for (const action of ['stop', 'restart']) assert.equal(fake.admin(['container', action, 'web']).code, 2)
  assert.equal(fake.admin(['container', 'start', 'web']).code, 0)
  assert.deepEqual(fake.calls('docker').filter(call => !['ps', 'inspect'].includes(call.args[0])).map(call => call.args), [['start', 'web']])
})

test('o painel e o Docker por onde ele passa não saem da partida da máquina, nem o Docker para', t => {
  const fake = system(t), changed = () => [...fake.calls('docker').filter(({ args }) => args[0] === 'update'), ...fake.calls('systemctl').filter(({ args }) => args[0] !== 'show')].map(({ args }) => args.join(' '))
  fake.say('docker-comandos', '"/web" ["node","src/main.ts","relay","/run/otg/relay.json"]\n')
  for (const args of [['container-always', 'web', 'off'], ['autostart', 'docker.service', 'off'], ['autostart', 'containerd.service', 'off'], ['service', 'stop', 'docker.service']]) {
    const { code, err } = fake.admin(args)
    assert.deepEqual([code, /painel do OTG/.test(err)], [2, true], args.join(' '))
  }
  assert.deepEqual(changed(), [])
  for (const args of [['container-always', 'web', 'on'], ['autostart', 'docker.service', 'on'], ['service', 'restart', 'docker.service']]) assert.equal(fake.admin(args).code, 0, args.join(' '))
  assert.equal(changed().length, 3)
  // Where the panel does not run, the Docker is as any other.
  fake.say('docker-comandos', '"/web" ["node","servidor.js"]\n')
  assert.equal(fake.admin(['autostart', 'docker.service', 'off']).code, 0)
})

for (const shell of ['sh', 'bash']) test('uma mudança por vez na máquina: a segunda espera a primeira, e a volta não espera ninguém (' + shell + ')', { skip: !has('flock') }, async t => {
  const fake = system(t, { shell, systemd: false }), order = () => fake.told('ordem')
  fake.tool('unattended-upgrade', 'echo inicio >>"$STATE/ordem"; while [ -d "$STATE" ] && [ ! -e "$STATE/pronto" ]; do espera-real 0.02; done; echo fim >>"$STATE/ordem"')
  fake.tool('mkswap', 'echo swap >>"$STATE/ordem"')
  const { out } = fake.admin(['firewall', 'on', '443/tcp'])
  // The timer of 60 s goes on behind, and does not keep the turn with it.
  const run = (...args: string[]) => { const child = spawn(fake.helper, args, { env: { SUDO_USER: 'ana' }, stdio: 'ignore' }); return new Promise<number | null>(done => child.once('close', done)) }
  const first = run('updates', 'security')
  await until(() => order())
  const second = run('swap', '1024')
  assert.equal(fake.admin(['undo', idOf(out)]).code, 0)
  assert.equal(fake.admin(['read', 'check']).code, 0)
  await new Promise(done => setTimeout(done, 200))
  assert.equal(order(), 'inicio\n')
  fake.say('pronto')
  assert.deepEqual([await first, await second], [0, 0])
  assert.equal(order(), 'inicio\nfim\nswap\n')
})

test('swap: cria, guarda no fstab, remove, e não deixa resto quando falha', t => {
  const fake = system(t), before = fake.get('etc/fstab')
  fake.say('swapon-falha')
  assert.equal(fake.admin(['swap', '1024']).code, 1)
  assert.equal(fake.get('swapfile-otg'), undefined)
  assert.equal(fake.get('etc/fstab'), before)
  const good = system(t)
  assert.equal(good.admin(['swap', '1024']).code, 0)
  assert.equal(good.get('etc/fstab'), before + '/swapfile-otg none swap sw 0 0\n')
  assert.equal(good.admin(['swap', '1024']).code, 1)
  assert.equal(good.admin(['swap-off']).code, 0)
  assert.equal(good.get('etc/fstab'), before)
  assert.equal(good.get('swapfile-otg'), undefined)
  assert.equal(good.admin(['swap-off']).code, 1)
})

/** What the files say and what is really in use. */
const firewall = (fake: ReturnType<typeof fakeSystem>) => [...['etc/ufw/ufw.conf', 'etc/ufw/user.rules', 'etc/default/ufw'].map(fake.get), fake.told('ufw-em-uso')]
const idOf = (out: string) => /^id=([a-f0-9]{12})$/m.exec(out)![1]

test('firewall: a porta do ssh entra sempre, sai o que estava aberto para todos, e a regra de uma origem só fica', t => {
  const fake = system(t)
  fake.put('etc/ufw/user.rules', '5432/tcp                   ALLOW IN    Anywhere\n443/tcp                    ALLOW IN    Anywhere\n8000/tcp                   ALLOW IN    203.0.113.7\n')
  const { code, out, err } = fake.admin(['firewall', 'on', '443/tcp'])
  assert.equal(code, 0, err)
  assert.match(fake.get('etc/ufw/ufw.conf')!, /yes/)
  assert.deepEqual(fake.get('etc/ufw/user.rules')!.trim().split('\n').map(line => line.replace(/ +/g, ' ')), ['443/tcp ALLOW IN Anywhere', '8000/tcp ALLOW IN 203.0.113.7', '2222/tcp ALLOW IN Anywhere'])
  assert.equal(Math.abs(Number(/^until=(\d+)$/m.exec(out)![1]) - Date.now() / 1000 - 60) < 5, true)
  // The way back is set before the first change.
  const order = fake.calls().map(call => call.name === 'ufw' ? 'ufw ' + call.args[0] : call.name)
  assert.ok(order.indexOf('systemd-run') < order.indexOf('ufw allow'))
})

for (const systemd of [true, false]) {
  const pass = async (fake: ReturnType<typeof fakeSystem>) => {
    if (systemd) assert.equal(fake.fire(), 0)
    else { assert.ok(await until(() => fake.calls('sleep').some(call => call.args[0] === '60'))); fake.say('passou') }
    await until(() => readdirSync(join(fake.root, 'var/lib/otg/undo')).length === 0)
  }
  const how = systemd ? ' (com systemd)' : ' (sem systemd)'

  test('firewall sem confirmação volta em 60 s' + how, async t => {
    const fake = system(t, { systemd }), before = firewall(fake)
    assert.equal(fake.admin(['firewall', 'on', '443/tcp']).code, 0)
    assert.notDeepEqual(firewall(fake), before)
    assert.equal(fake.admin(['firewall', 'on', '80/tcp']).code, 1, 'uma mudança de cada vez')
    await pass(fake)
    assert.deepEqual(firewall(fake), before)
  })

  test('com o firewall já ligado, a volta também troca as regras que estão em uso' + how, async t => {
    const fake = system(t, { systemd })
    fake.wall('2222/tcp', '3000/tcp')
    const before = firewall(fake)
    assert.equal(fake.admin(['firewall', 'on', '443/tcp']).code, 0)
    assert.doesNotMatch(fake.told('ufw-em-uso')!, /3000/)
    await pass(fake)
    assert.deepEqual(firewall(fake), before)
    assert.equal(fake.admin(['firewall', 'off']).code, 0)
    assert.equal(fake.told('ufw-em-uso'), undefined)
    if (!systemd) await until(() => readdirSync(join(fake.root, 'var/lib/otg/undo')).length === 0); else fake.fire()
    assert.deepEqual(firewall(fake), before)
  })

  test('ssh sem confirmação volta em 60 s' + how, async t => {
    const fake = system(t, { systemd }), file = 'etc/ssh/sshd_config.d/00-otg.conf'
    fake.put(file, '# do dono\n')
    if (!systemd) fake.without('rc-service')
    const { code, err } = fake.admin(['ssh-harden'])
    assert.equal(code, 0, err)
    assert.match(fake.get(file)!, /PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no/)
    await pass(fake)
    assert.equal(fake.get(file), '# do dono\n')
    if (systemd) assert.equal(fake.calls('systemctl').filter(call => call.args.join(' ') === 'reload ssh.service').length, 2)
  })

  test('confirmada, a mudança fica, e a volta que chegar depois não a desfaz' + how, async t => {
    const fake = system(t, { systemd })
    const { out } = fake.admin(['firewall', 'on', '443/tcp']), after = firewall(fake)
    assert.equal(fake.admin(['keep', idOf(out)]).code, 0)
    if (systemd) assert.equal(fake.fire(), 1)
    else { fake.say('passou'); await new Promise(done => setTimeout(done, 200)) }
    assert.deepEqual(firewall(fake), after)
    assert.equal(fake.admin(['undo', idOf(out)]).code, 1)
  })
}

test('desligar o firewall e desfazer na hora traz o firewall de volta', t => {
  const fake = system(t)
  fake.put('etc/ufw/ufw.conf', 'ENABLED=yes\n')
  const { out } = fake.admin(['firewall', 'off'])
  assert.match(fake.get('etc/ufw/ufw.conf')!, /no/)
  assert.equal(fake.admin(['undo', idOf(out)]).code, 0)
  assert.match(fake.get('etc/ufw/ufw.conf')!, /yes/)
})

test('a volta que falha diz que falhou, guarda o estado e deixa o relógio tentar de novo', t => {
  const fake = system(t)
  fake.wall('2222/tcp', '3000/tcp')
  const before = firewall(fake), { out } = fake.admin(['firewall', 'on', '443/tcp']), id = idOf(out)
  fake.say('ufw-falha')
  const { code, err } = fake.admin(['undo', id])
  assert.equal(code, 1); assert.match(err, /não terminou por completo/)
  assert.deepEqual(readdirSync(join(fake.root, 'var/lib/otg/undo')), [id])
  assert.ok(!fake.calls('systemctl').some(call => call.args[0] === 'stop'), 'o relógio continua')
  fake.tool('systemctl'); execFileSync(join(fake.bin, 'rm'), [join(fake.base, 'estado/ufw-falha')])
  assert.equal(fake.fire(), 0)
  assert.deepEqual(firewall(fake), before)
})

test('o que o sistema recusa volta na hora; sem como agendar a volta, nada muda', t => {
  const fake = system(t), before = firewall(fake)
  fake.say('ufw-falha')
  assert.equal(fake.admin(['firewall', 'on', '443/tcp']).code, 1)
  assert.deepEqual(firewall(fake), before)
  const ssh = system(t)
  ssh.say('ssh-recusa')
  assert.equal(ssh.admin(['ssh-harden']).code, 1)
  assert.equal(ssh.get('etc/ssh/sshd_config.d/00-otg.conf'), undefined)
  const alone = system(t)
  alone.say('systemd-run-falha')
  alone.without('setsid', 'nohup')
  assert.equal(alone.admin(['firewall', 'on', '443/tcp']).code, 1)
  assert.deepEqual(firewall(alone), before)
  assert.deepEqual(readdirSync(join(alone.root, 'var/lib/otg/undo')), [])
})

test('ssh: sem chave autorizada, ou pedido pelo root, não fecha a senha', t => {
  const fake = system(t)
  assert.equal(fake.admin(['ssh-harden'], { user: 'root' }).code, 1)
  assert.equal(fake.admin(['ssh-harden'], { user: '' }).code, 1)
  fake.put('home/ana/.ssh/authorized_keys', '# ssh-ed25519 AAAA comentada\n')
  assert.equal(fake.admin(['ssh-harden']).code, 1)
  assert.equal(existsSync(join(fake.root, 'etc/ssh/sshd_config.d/00-otg.conf')), false)
})

test('usuário novo: o código entra pela entrada e nunca vira argumento; se a instalação falha, a conta sai', t => {
  const fake = system(t), code = 'codigo-de-mentira-9876', input = 'https://relay.exemplo.com\nvps-ana\n' + code + '\n'
  const { code: ended, out, err } = fake.admin(['user', 'bia'], { input })
  assert.equal(ended, 0, err)
  assert.equal(fake.told('instalado'), code + '|https://relay.exemplo.com|vps-ana|1')
  assert.ok(!fake.calls().some(call => call.args.some(arg => arg.includes(code))))
  assert.ok(!(out + err).includes(code))
  assert.equal(fake.admin(['user', 'ana'], { input }).code, 2)
  // Its group has a name that no package uses.
  assert.deepEqual(fake.calls('useradd')[0].args.slice(0, 4), ['--create-home', '--no-user-group', '--gid', 'otg-bia'])
  assert.match(fake.get('etc/group')!, /^otg-bia:/m)
  const bad = system(t)
  bad.say('instalar-falha')
  assert.equal(bad.admin(['user', 'bia'], { input }).code, 1)
  assert.deepEqual(bad.calls('userdel')[0].args, ['--force', '--remove', 'bia'])
  for (const wrong of ['http://relay.exemplo.com\nm\ncodigo123\n', 'https://relay.exemplo.com/$(id)\nm\ncodigo123\n', 'https://relay.exemplo.com\nm;id\ncodigo123\n', 'https://relay.exemplo.com\nm\ncod igo\n', '']) assert.equal(bad.admin(['user', 'caio'], { input: wrong }).code, 2)
  assert.equal(bad.calls('useradd').length, 1)
  assert.doesNotMatch(bad.get('etc/group')!, /otg-bia/)
})

test('nome que é grupo ou conta de pacote não vira usuário, nem antes de o pacote existir', t => {
  const fake = system(t)
  for (const name of [...TAKEN, 'jogos', 'a'.repeat(29)]) assert.equal(fake.admin(['user', name], { input: 'https://relay.exemplo.com\nvps\ncodigo-1234\n' }).code, 2, name)
  assert.equal(fake.calls('useradd').length + fake.calls('groupadd').length, 0)
})

test('área de trabalho: só remove o que o OTG instalou', t => {
  const fake = system(t)
  assert.equal(fake.admin(['desktop', 'remove']).code, 1)
  assert.equal(fake.admin(['desktop', 'install', 'vnc']).code, 0)
  assert.deepEqual(fake.get('var/lib/otg/desktop-packages')!.trim().split('\n'), ['tigervnc-standalone-server', 'tigervnc-common'])
  assert.equal(fake.admin(['desktop', 'install']).code, 0)
  const list = fake.get('var/lib/otg/desktop-packages')!
  assert.ok(list.includes('xfce4\n') && !list.includes('dbus-x11'), 'o que já existia não entra na lista')
})

test('a leitura do firewall e do ssh sai em seções', t => {
  const fake = system(t)
  fake.say('ss', readFileSync(new URL('./samples/ss.txt', import.meta.url), 'utf8'))
  const { out } = fake.admin(['read', 'check'])
  assert.deepEqual([...out.matchAll(/^\[(\w+)\]$/gm)].map(match => match[1]), ['helper', 'sshd', 'firewall', 'ports', 'docker'])
  assert.match(out, /^version 1$/m); assert.match(out, /^port 2222$/m); assert.match(out, /^tool ufw$/m)
})
