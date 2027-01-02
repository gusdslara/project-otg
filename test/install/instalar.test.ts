import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import { rootCheck } from '../../src/doctor.ts'
import { machine, ownPort, panel, publishNext, release, REPO, user, VERSION, withDocker, type Machine } from './world.ts'

let published: ReturnType<typeof release>
before(() => { published = release() })
after(() => published.remove())

const unit = 'home/.config/systemd/user/otg-host.service'
async function world(options: Parameters<typeof machine>[0], body: (host: Machine, relay: Awaited<ReturnType<typeof panel>>, args: string[]) => Promise<void>) {
  const relay = await panel(), host = machine(options)
  host.publish(published.folder)
  try { await body(host, relay, ['--relay', relay.url, '--host', 'vps-dev']) } finally { await host.close(); await relay.close() }
}
/** What the installation asked of the system. The host that opens at the end only looks at the machine of the test itself, which may have an OTG of its own. */
const asked = (host: Machine) => host.calls().split('\n').filter(line => !/^(sudo -n \/usr\/local\/lib\/otg\/otg-admin (ready|read check)|loginctl (list-sessions|show-session)\b.*)$/.test(line)).join('\n')
/** Nothing of the OTG in the home nor in the system. */
const untouched = (host: Machine) => { assert.deepEqual(readdirSync(host.home), []); assert.deepEqual(readdirSync(join(host.sys, 'etc/sudoers.d')), []) }

test('com systemd: instala, liga, conecta e termina com o doctor sem erro; o código não fica em lugar nenhum', () => world({}, async (host, relay, args) => {
  writeFileSync(join(host.files, 'install.sh'), 'mkdir -p "$HOME/.local/bin"; printf "#!/bin/sh\\necho 2.1.0\\n" >"$HOME/.local/bin/claude"; chmod 755 "$HOME/.local/bin/claude"\n')
  const code = await relay.code(), { code: exit, out } = await host.install([...args, '--name', 'VPS de desenvolvimento', '--agents', 'claude', '--code-stdin'], { input: code + '\n' })
  assert.equal(exit, 0, out)
  assert.match(out, /esta máquina está conectada ao painel/)
  assert.match(out, /Tudo certo\./)
  assert.match(out, /Começa com a máquina: sim/)
  assert.match(out, /Agentes: Claude Code 2\.1\.0/)
  assert.match(host.read('estado/enderecos')!, /^https:\/\/claude\.ai\/install\.sh$/m)
  assert.equal(readlinkSync(join(host.home, '.local/share/otg/atual')), 'versoes/' + VERSION)
  assert.match(host.read(unit)!, /\.local\/share\/otg\/atual\/src\/main\.ts host/)
  assert.match(host.read(unit)!, /^NoNewPrivileges=yes$/m)
  assert.equal(statSync(join(host.home, '.config/project-otg/host.json')).mode & 0o777, 0o600)
  const token = JSON.parse(host.read('home/.config/project-otg/host.json')!).relay.token
  for (const [file, content] of host.everything()) {
    assert.ok(!content.includes(code), 'o código de ativação ficou em ' + file)
    if (!/project-otg\/host\.json/.test(file)) assert.ok(!content.includes(token), 'a credencial ficou em ' + file)
  }
  assert.ok(!out.includes(code) && !out.includes(token))

  await ownPort(host)
  // Again, without a code: the machine is already registered, and the same installation goes on.
  const again = await host.install(['--yes'])
  assert.equal(again.code, 0, again.out)
  assert.equal(JSON.parse(host.read('home/.config/project-otg/host.json')!).relay.token, token)
}))

test('sem systemd e sem root: liga pelo otg-host, e o Node.js vem conferido para a pasta do OTG', () => world({ systemd: false, node: false }, async (host, relay, args) => {
  host.publishNode()
  const { code, out } = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(code, 0, out)
  assert.match(out, /ligado, por otg-host/)
  assert.match(out, /Tudo certo\./)
  assert.ok(lstatSync(join(host.home, '.local/share/otg/node')).isSymbolicLink())
  assert.doesNotMatch(asked(host), /^sudo /m)
}))

test('Termux: quando o servidor de pacotes dele recusa, o instalador para e diz como trocar de servidor', () => world({ termux: true, node: false }, async (host, relay, args) => {
  host.tool('pkg', 'echo "429  Too Many Requests" >&2; exit 100')
  const { code, out } = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.notEqual(code, 0); assert.match(out, /termux-change-repo/); assert.ok(!existsSync(join(host.home, '.config/project-otg/host.json')))
}))
test('Termux: os pacotes vêm do pkg, sem sudo nem pergunta de root', () => world({ termux: true, node: false }, async (host, relay, args) => {
  // Every Termux has this folder, even without the program that reads it: who keeps the OTG is otg-host, and the check has to see it there.
  mkdirSync(join(host.base, 'usr/var/service'), { recursive: true })
  const { code, out } = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(code, 0, out)
  assert.match(out, /Android com Termux/)
  assert.match(host.calls(), /^pkg install -y tmux nodejs$/m)
  assert.match(host.calls(), /^npm ci .*--omit=optional/m)
  assert.match(out, /Tudo certo\./)
  assert.doesNotMatch(asked(host), /^(sudo|loginctl) /m)
  assert.ok(existsSync(join(host.base, 'usr/bin/otg')))
}))

for (const [name, spoil, said] of [
  ['soma errada', (host: Machine) => writeFileSync(join(host.files, 'SHA256SUMS'), '0'.repeat(64) + `  project-otg-${VERSION}.tar.gz\n`), /a soma não confere/],
  ['lista de somas sem o arquivo', (host: Machine) => writeFileSync(join(host.files, 'SHA256SUMS'), 'nada\n'), /lista de somas não tem este arquivo/],
  ['download cortado', (host: Machine) => host.mark(`cortado-project-otg-${VERSION}.tar.gz`), /não baixou inteiro/],
] as const) test(name + ' para antes de mudar qualquer coisa', () => world({}, async (host, relay, args) => {
  spoil(host)
  const { code, out } = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(code, 1)
  assert.match(out, said)
  untouched(host)
  assert.doesNotMatch(host.calls(), /^(systemctl|loginctl|sudo|npm) /m)
}))

test('o roteiro publicado leva a soma do pacote: trocar o pacote e a lista juntos é recusado', () => world({}, async (host, relay, args) => {
  const made = readFileSync(join(host.files, 'instalar.sh'), 'utf8'), pinned = /^PACKAGE_SUM='([0-9a-f]{64})'$/m.exec(made)?.[1]
  assert.equal(pinned, published.sum(published.file))
  writeFileSync(host.script, readFileSync(host.script, 'utf8').replace(/^PACKAGE_SUM=.*$/m, () => `PACKAGE_SUM='${pinned}'`))
  const name = `project-otg-${VERSION}.tar.gz`, work = join(host.base, 'outro'), list = readFileSync(join(host.files, 'SHA256SUMS'), 'utf8')
  mkdirSync(work)
  execFileSync('tar', ['-xzf', published.file, '-C', work]); writeFileSync(join(work, 'project-otg-' + VERSION, 'src/main.ts'), '// outra coisa\n')
  execFileSync('tar', ['-czf', join(host.files, name), '-C', work, 'project-otg-' + VERSION])
  writeFileSync(join(host.files, 'SHA256SUMS'), published.sum(join(host.files, name)) + '  ' + name + '\n')
  const { code, out } = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(code, 1)
  assert.match(out, /a soma não confere/)
  untouched(host)
  // The right one goes in, and the script that stays, which a panel gives to the machines, carries the sum too.
  writeFileSync(join(host.files, 'SHA256SUMS'), list); writeFileSync(join(host.files, name), readFileSync(published.file))
  const right = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(right.code, 0, right.out)
  assert.ok(host.read('home/.local/share/otg/atual/scripts/instalar.sh')!.includes(`\nPACKAGE_SUM='${pinned}'\n`))
}))

test('a credencial da máquina só entra pela entrada, e não fica em argumento nem na saída', () => world({}, async (host, relay, args) => {
  const token = 'c'.repeat(43)
  for (const [more, env] of [[['--token', token], {}], [['--token=' + token], {}], [[], { OTG_HOST_TOKEN: token }]] as [string[], Record<string, string>][]) {
    const { code, out } = await host.install([...args, '--yes', ...more], { more: env })
    assert.equal(code, 1)
    assert.match(out, /--token-stdin/)
    assert.ok(!out.includes(token))
    untouched(host)
  }
  const { code, out } = await host.install([...args, '--no-service', '--token-stdin'], { input: token + '\n' })
  assert.equal(code, 0, out)
  assert.equal(JSON.parse(host.read('home/.config/project-otg/host.json')!).relay.token, token)
  assert.ok(!out.includes(token) && !host.calls().includes(token))
}))

test('o pacote leva os avisos de licença e tudo o que a imagem do painel copia dele', () => {
  const inside = execFileSync('tar', ['-tzf', published.file], { encoding: 'utf8' }).split('\n').map(name => name.replace(/^[^/]+\//, ''))
  const image = readFileSync(join(REPO, 'deploy/Dockerfile.relay'), 'utf8'), allowed = readFileSync(join(REPO, 'deploy/Dockerfile.relay.dockerignore'), 'utf8').split('\n').flatMap(line => line.startsWith('!') ? [line.slice(1)] : [])
  const copied = [...image.matchAll(/^COPY (?!.*--from)(?:--\S+ )*(.+) \S+$/gm)].flatMap(line => line[1]!.split(' '))
  assert.ok(copied.includes('LICENSE') && copied.includes('THIRD-PARTY-NOTICES.md'))
  for (const name of copied) {
    assert.ok(inside.some(file => file === name || file.startsWith(name + '/')), name + ' não está no pacote')
    assert.ok(allowed.some(item => name === item || name.startsWith(item + '/')), name + ' não chega ao build da imagem')
  }
})

test('versão que não existe, Node.js com soma errada e opção inválida param antes de mudar qualquer coisa', () => world({ node: false }, async (host, relay, args) => {
  host.publishNode()
  const input = await relay.code() + '\n'
  const missing = await host.install([...args, '--version', '99.0.0', '--code-stdin'], { input })
  assert.match(missing.out, /não achei a versão 99\.0\.0/)
  const file = readdirSync(host.files).find(name => name.startsWith('node-'))!
  writeFileSync(join(host.files, file), 'outra coisa')
  const node = await host.install([...args, '--code-stdin'], { input })
  assert.match(node.out, /a soma não confere/)
  for (const wrong of [['--relay', 'http://otg.exemplo.com', '--host', 'a'], ['--relay', relay.url, '--host', 'a b'], [...args, '--helper', 'root'], [...args, '--login', 'a;b'], [...args, '--agents', 'x'], ['--nada'], ['--relay']]) assert.equal((await host.install(wrong)).code, 1, wrong.join(' '))
  assert.deepEqual([missing.code, node.code], [1, 1])
  untouched(host)
}))

test('o script cortado no meio não faz nada', () => world({}, async (host, _relay, args) => {
  const whole = readFileSync(host.script, 'utf8')
  for (const part of [0.3, 0.7, 0.98]) { writeFileSync(host.script, whole.slice(0, Math.floor(whole.length * part))); await host.install(args) }
  untouched(host)
  assert.equal(host.calls(), '')
}))

test('código recusado ou dependência que não instala: a máquina volta ao que era', () => world({}, async (host, _relay, args) => {
  const wrong = await host.install([...args, '--code-stdin'], { input: 'codigo-que-nao-existe-123\n' })
  assert.equal(wrong.code, 1)
  assert.match(wrong.out, /a configuração não terminou/)
  assert.ok(!existsSync(join(host.home, '.local/share/otg/atual')) && !existsSync(join(host.home, '.local/bin/otg')) && !existsSync(join(host.home, '.config')))
  host.mark('npm-falha')
  const offline = await host.install([...args, '--code-stdin'], { input: 'codigo-que-nao-existe-123\n' })
  assert.match(offline.out, /as dependências não instalaram/)
  assert.deepEqual(readdirSync(join(host.home, '.local/share/otg/versoes')), [])
}))

test('o doctor avisa da permissão completa que sobrou com as operações travadas', () => {
  assert.deepEqual([rootCheck('full', { ops: false }), rootCheck('full', { ops: 'false' })].map(({ state, fix }) => [state, fix]), Array(2).fill(['warn', 'Rode o instalador de novo com --helper read.']))
  for (const [level, remote] of [['full', undefined], ['full', { terminal: false }], ['read', { ops: false }], ['none', false]] as const) assert.equal(rootCheck(level, remote).state, 'ok')
})

test('com as operações travadas no host.json, a permissão completa não é escrita, e a que sobrou é avisada', () => world({ answers: '' }, async (host, relay, args) => {
  host.mark('sudo-existe'); host.mark('sudo-livre')
  const first = await host.install([...args, '--helper', 'full', '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(first.code, 0, first.out)
  await ownPort(host)
  const config = join(host.home, '.config/project-otg/host.json'), rules = () => readdirSync(join(host.sys, 'etc/sudoers.d')).sort()
  const lock = (remote?: unknown) => writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), remote }, null, 2))
  const otg = (...asked: string[]) => host.run(join(host.home, '.local/bin/otg'), asked)
  assert.deepEqual(rules(), ['otg-admin', 'otg-read'])
  assert.equal((await otg('travas', 'ops')).out, 'aberta\n')

  // Locked after the permission was given: nothing changes by itself, and the check says so.
  lock({ ops: false })
  assert.equal((await otg('travas')).out, 'ops: fechada\nterminal: aberta\ndesktop: aberta\ndevices: fechada\n')
  const left = await host.install(['--yes'])
  assert.equal(left.code, 0, left.out)
  assert.match(left.out, /a permissão completa com root continua aqui.*--helper read/)
  assert.deepEqual(rules(), ['otg-admin', 'otg-read'])

  // Asked for by the option, or by the questions with what was there before as the answer: only the reading.
  const asked = await host.install(['--yes', '--helper', 'full'])
  assert.equal(asked.code, 0, asked.out)
  assert.match(asked.out, /Ficou só a de leitura/)
  assert.deepEqual(rules(), ['otg-read'])
  assert.doesNotMatch(asked.out, /continua aqui/)
  writeFileSync(join(host.base, 'tela'), 's\n\ns\ns\n')
  const answered = await host.install(args)
  assert.equal(answered.code, 0, answered.out)
  assert.match(answered.out, /2\. Mudar a máquina pelo painel: não perguntei/)
  assert.deepEqual(rules(), ['otg-read'])

  // Written wrong counts as closed, as in the service; unlocked, it is given again.
  lock({ ops: 'false' })
  assert.match((await host.install(['--yes', '--helper', 'full'])).out, /Ficou só a de leitura/)
  lock()
  const open = await host.install(['--yes', '--helper', 'full'])
  assert.equal(open.code, 0, open.out)
  assert.deepEqual(rules(), ['otg-admin', 'otg-read'])
}))

test('no terminal: o código e as permissões são perguntados, uma de cada vez, e o padrão é não', () => world({ answers: '' }, async (host, relay, args) => {
  host.mark('sudo-existe')
  const install = async (answers: string) => { writeFileSync(join(host.base, 'tela'), answers); return host.install(args) }
  const no = await install(`s\n${await relay.code()}\n\n`)
  assert.equal(no.code, 0, no.out)
  await ownPort(host)
  assert.match(no.out, /1\. Ver contêineres.*\[s\/N\]/)
  assert.doesNotMatch(no.out, /2\. Mudar a máquina/)
  assert.deepEqual(readdirSync(join(host.sys, 'etc/sudoers.d')), [])
  assert.match(host.read(unit)!, /NoNewPrivileges=yes/)

  // Only the reading: "read" passes and everything else is refused. The empty line keeps the credential that is already here.
  const read = await install('s\n\ns\nn\n')
  assert.equal(read.code, 0, read.out)
  assert.deepEqual(readdirSync(join(host.sys, 'etc/sudoers.d')), ['otg-read'])
  assert.equal(host.read('root/etc/sudoers.d/otg-read'), user + ' ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin read *\n')
  assert.equal(statSync(join(host.sys, 'etc/sudoers.d/otg-read')).mode & 0o777, 0o440)
  assert.equal(readFileSync(join(host.sys, 'usr/local/lib/otg/otg-admin'), 'utf8'), readFileSync(join(REPO, 'scripts/otg-admin'), 'utf8'))
  assert.doesNotMatch(host.read(unit)!, /NoNewPrivileges/)
  const helper = '/usr/local/lib/otg/otg-admin'
  assert.equal((await host.run(join(host.bin, 'sudo'), ['-n', helper, 'read', 'check'])).code, 0)
  assert.match((await host.run(join(host.bin, 'sudo'), ['-n', helper, 'ready'])).out, /a password is required/)

  // Again with nobody to answer, or with Enter: what was accepted before stays, in the rules and in the service.
  for (const again of [() => host.install(['--yes']), () => install('s\n\n\n\n')]) {
    const kept = await again()
    assert.equal(kept.code, 0, kept.out)
    assert.deepEqual(readdirSync(join(host.sys, 'etc/sudoers.d')), ['otg-read'])
    assert.doesNotMatch(host.read(unit)!, /NoNewPrivileges/)
  }

  const full = await install('s\n\ns\ns\n')
  assert.equal(full.code, 0, full.out)
  assert.equal(host.read('root/etc/sudoers.d/otg-admin'), user + ' ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin\n')
  // Taken back: the rules leave, and what another person of the machine had stays.
  writeFileSync(join(host.sys, 'etc/sudoers.d/otra'), ''); await host.run('/bin/chmod', ['u+w', join(host.sys, 'etc/sudoers.d/otg-read')])
  writeFileSync(join(host.sys, 'etc/sudoers.d/otg-read'), host.read('root/etc/sudoers.d/otg-read') + 'bia ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin read *\n')
  const none = await install('s\n\nn\n')
  assert.equal(none.code, 0, none.out)
  assert.equal(host.read('root/etc/sudoers.d/otg-read'), 'bia ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin read *\n')
  assert.ok(!existsSync(join(host.sys, 'etc/sudoers.d/otg-admin')))

  assert.match(host.read(unit)!, /NoNewPrivileges=yes/)

  // A code typed on the screen changes the credential of a machine that is already registered.
  const token = () => JSON.parse(host.read('home/.config/project-otg/host.json')!).relay.token as string, old = token()
  const changed = await install(`s\n${await relay.code()}\nn\n`)
  assert.equal(changed.code, 0, changed.out)
  assert.notEqual(token(), old)

  assert.match((await install('n\n')).out, /Nada foi alterado/)
}))

test('sem permissão para o enable-linger, diz o comando e continua', () => world({}, async (host, relay, args) => {
  host.mark('linger-recusa')
  const { code, out } = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(code, 0, out)
  assert.match(out, new RegExp('sudo loginctl enable-linger ' + user))
}))

test('como root: nunca instala o OTG do root; pede o usuário e cria um sem sudo nem docker', () => world({ root: true }, async (host, _relay) => {
  const args = ['--relay', 'https://otg.exemplo.com', '--host', 'vps-deploy', '--code-stdin'], input = 'codigo-de-teste-1234\n'
  const refused = await host.install(args, { input })
  assert.equal(refused.code, 1)
  assert.match(refused.out, /--login projectotg/)
  untouched(host)
  const home = join(host.base, 'home-projectotg')
  // The verb of the helper is tested with its own system; here only what it gets and the way it is called.
  host.tool('sh', `case "$2" in user) cat >"$STATE/entrada"; printf 'projectotg:x:1001:1001::${home}:/bin/bash\\n' >>"$SYS/etc/passwd"; mkdir -p "${home}/.config/project-otg"; : >"${home}/.config/project-otg/host.json"; exit 0 ;; esac; exec /bin/sh "$@"`)
  const done = await host.install([...args, '--login', 'projectotg'], { input })
  assert.equal(done.code, 0, done.out)
  assert.equal(host.read('estado/entrada'), 'https://otg.exemplo.com\nvps-deploy\ncodigo-de-teste-1234\n')
  assert.doesNotMatch(host.calls(), /codigo-de-teste/)
  assert.doesNotMatch(host.calls(), /docker/)
  assert.deepEqual(readdirSync(host.home), [])
}))

test('--login de um usuário que já tem o OTG: muda a permissão e atualiza, sem criar nada nem pedir código', () => world({}, async (host, relay, args) => {
  // The home of the test is the one of projectotg, and root comes with another one.
  const first = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(first.code, 0, first.out)
  await ownPort(host)
  const HOME = join(host.base, 'raiz'), as = (...options: string[]) => host.install(['--yes', '--login', 'projectotg', ...options], { more: { HOME, OTG_UPDATE_TRIES: '4' } })
  mkdirSync(HOME)
  host.tool('id', 'case $1 in -u) echo 0 ;; *) echo root ;; esac')
  writeFileSync(join(host.sys, 'etc/passwd'), `root:x:0:0:root:/root:/bin/bash\nprojectotg:x:1001:1001::${host.home}:/bin/bash\nana:x:1002:1002::${HOME}:/bin/bash\n`)
  const read = await as('--helper', 'read')
  assert.equal(read.code, 0, read.out)
  assert.equal(host.read('root/etc/sudoers.d/otg-read'), 'projectotg ALL=(root) NOPASSWD: /usr/local/lib/otg/otg-admin read *\n')
  assert.doesNotMatch(host.read(unit)!, /NoNewPrivileges/)

  publishNext(host, published, '99.0.0')
  const updated = await as('--version', '99.0.0')
  assert.equal(updated.code, 0, updated.out)
  assert.equal(readlinkSync(join(host.home, '.local/share/otg/atual')), 'versoes/99.0.0')
  assert.ok(existsSync(join(host.sys, 'etc/sudoers.d/otg-read')))
  assert.match((await as('--version', VERSION)).out, /mais antiga que a daqui/)

  // The lock that counts is the one of that user, not of who runs the installer.
  const config = join(host.home, '.config/project-otg/host.json'), data = JSON.parse(readFileSync(config, 'utf8'))
  assert.equal((await as('--helper', 'full', '--version', '99.0.0')).code, 0)
  assert.ok(existsSync(join(host.sys, 'etc/sudoers.d/otg-admin')))
  writeFileSync(config, JSON.stringify({ ...data, remote: { ops: false } }))
  assert.match((await as('--version', '99.0.0')).out, /a permissão completa com root continua aqui/)
  const closed = await as('--helper', 'full', '--version', '99.0.0')
  assert.equal(closed.code, 0, closed.out)
  assert.match(closed.out, /Ficou só a de leitura/)
  assert.deepEqual(readdirSync(join(host.sys, 'etc/sudoers.d')), ['otg-read'])

  const none = await as('--helper', 'none', '--version', '99.0.0')
  assert.equal(none.code, 0, none.out)
  assert.deepEqual(readdirSync(join(host.sys, 'etc/sudoers.d')), [])
  assert.match(host.read(unit)!, /NoNewPrivileges=yes/)
  assert.deepEqual(readdirSync(HOME), [])
  assert.doesNotMatch(host.calls(), /otg-admin user/)

  const without = await host.install(['--yes', '--login', 'ana', '--helper', 'read'], { more: { HOME } })
  assert.equal(without.code, 1)
  assert.match(without.out, /já existe e não tem o OTG/)
}))

test('painel e máquina no mesmo usuário: cada um na sua versão, e a cópia que falha não troca nenhuma', { skip: process.getuid?.() !== 1000 && 'o painel no Docker roda como 1000, e só ele pode ser dono do arquivo sem root' }, () => world({}, async (host, relay, args) => {
  withDocker(host)
  const first = await host.install([...args, '--code-stdin'], { input: await relay.code() + '\n' })
  assert.equal(first.code, 0, first.out)
  await ownPort(host)
  const link = (name: string) => readlinkSync(join(host.home, '.local/share/otg', name)), env = () => host.read('home/otg-painel/.env')!
  // The mode is already chosen, so that the ports of the real machine do not matter.
  mkdirSync(join(host.home, 'otg-painel')); writeFileSync(join(host.home, 'otg-painel/.env'), 'OTG_PROXY=caddy\n')
  const set = await host.install(['--setup-relay', 'otg.exemplo.invalid', '--yes'])
  assert.equal(set.code, 0, set.out)
  assert.match(set.out, /export PATH=/)
  assert.match(env(), /^OTG_SOURCE=.*\/otg\/painel$/m)

  publishNext(host, published, '99.0.0')
  host.mark('copia-falha')
  const pid = host.read('estado/pid'), saved = env()
  const refused = await host.install(['--setup-relay', 'outro.exemplo.invalid', '--yes', '--version', '99.0.0'])
  assert.equal(refused.code, 1)
  assert.match(refused.out, /Nada foi trocado/)
  assert.deepEqual([link('painel'), link('atual'), env()], ['versoes/' + VERSION, 'versoes/' + VERSION, saved])

  rmSync(join(host.state, 'copia-falha'))
  const done = await host.install(['--setup-relay', 'otg.exemplo.invalid', '--yes', '--version', '99.0.0'])
  assert.equal(done.code, 0, done.out)
  assert.deepEqual([link('painel'), link('atual'), host.read('estado/pid')], ['versoes/99.0.0', 'versoes/' + VERSION, pid])
  // The same command serves both: what is of the panel uses the version of the panel.
  const again = await host.run(join(host.home, '.local/bin/otg'), ['setup', 'relay'])
  assert.equal(again.code, 0, again.out)
  assert.match(env(), /^OTG_SOURCE=.*\/otg\/painel$/m)
  const doctor = await host.run(join(host.home, '.local/bin/otg'), ['doctor'])
  assert.equal(doctor.code, 0, doctor.out)
}))
