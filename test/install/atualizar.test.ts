import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { machine, ownPort, panel, publishNext, release, REPO, VERSION, type Machine } from './world.ts'
import { freePort } from '../ports.ts'

const quick = { OTG_UPDATE_TRIES: '4' }, unit = 'home/.config/systemd/user/otg-host.service'
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=teste', '-c', 'user.email=teste@exemplo.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const database = (host: Machine) => join(host.home, '.local/share/project-otg/vps-dev.sqlite')
const step = (host: Machine) => { const db = new DatabaseSync(database(host), { readOnly: true }); try { return Number(db.prepare('PRAGMA user_version').get()!.user_version) } finally { db.close() } }
// The service is writing in it too.
const note = (host: Machine, id: string) => { const db = new DatabaseSync(database(host), { timeout: 30_000 }); try { db.prepare("INSERT INTO settings (name, value) VALUES (?, '1')").run('teste:' + id) } finally { db.close() } }
const notes = (host: Machine) => { const db = new DatabaseSync(database(host), { readOnly: true }); try { return db.prepare("SELECT name FROM settings WHERE name LIKE 'teste:%' ORDER BY name").all().map(row => String(row.name).slice(6)) } finally { db.close() } }
const connected = async (host: Machine) => { for (let left = 100; left-- && !/PC conectado/.test(host.read('estado/diario') ?? '');) await new Promise(done => setTimeout(done, 100)); assert.match(host.read('estado/diario')!, /PC conectado/) }

const old = (() => { try { return Boolean(execFileSync('git', ['-C', REPO, 'rev-parse', '-q', '--verify', 'v0.3.1^{commit}'], { stdio: 'pipe' })) } catch { return false } })()

/** An installation by git at 0.3.1, whose main already has this version. "change" is what the new version has of different. */
async function fromGit(change: (folder: string) => void, body: (host: Machine, code: string, update: (args?: string[]) => ReturnType<Machine['run']>) => Promise<void>) {
  const relay = await panel(), host = machine(), origin = join(host.base, 'origem'), code = join(host.home, 'project-otg')
  try {
    mkdirSync(origin)
    execFileSync('sh', ['-c', 'git -C "$1" archive v0.3.1 | tar -xf - -C "$2"', 'sh', REPO, origin])
    git(origin, 'init', '-q', '-b', 'main'); git(origin, 'add', '-A', '-f'); git(origin, 'commit', '-qm', 'a de antes'); git(origin, 'tag', 'v0.3.1')
    git(host.home, 'clone', '-q', origin, code)
    assert.equal((await host.run('/bin/sh', ['-c', 'cd project-otg && npm install'])).code, 0)
    const set = await host.run(join(host.bin, 'node'), [join(code, 'src/main.ts'), 'setup', '--id', 'vps-dev', '--relay', relay.url, '--port', String(await freePort()), '--dir', host.home], { more: { OTG_ENROLL_CODE: await relay.code() } })
    assert.equal(set.code, 0, set.out)
    await connected(host)
    for (const name of ['src', 'shared', 'scripts', 'package.json', 'bun.lock']) { rmSync(join(origin, name), { recursive: true, force: true }); cpSync(join(REPO, name), join(origin, name), { recursive: true }) }
    change(origin)
    git(origin, 'add', '-A', '-f'); git(origin, 'commit', '-qm', 'a nova'); git(origin, 'tag', 'v1.0.0')
    // The script is the one of the new version, as whoever updates by the address or by the panel runs it.
    await body(host, code, (args = []) => host.run('/bin/bash', [join(REPO, 'scripts/atualizar-pc.sh'), ...args], { more: quick }))
  } finally { await host.close(); await relay.close() }
}

test('da 0.3.1 para esta versão e de volta, com o banco: a 0.3.1 abre o banco restaurado', { skip: !old && 'falta a tag v0.3.1 neste git' }, () => fromGit(() => {}, async (host, code, update) => {
  const before = git(code, 'rev-parse', 'HEAD'), lines = () => host.read(unit)!.split('\n')
  // As 0.3.1 left the machines: without linger and with the unit of that time, plus a line of the owner.
  writeFileSync(join(host.base, unit), host.read(unit)!.replace('Restart=always', 'Environment=MINHA=1\nRestart=always')); rmSync(join(host.state, 'linger'), { force: true })
  assert.ok(lines().includes('After=network-online.target'))
  assert.equal(step(host), 4)
  note(host, 'antes')
  assert.match((await update(['--version', '9.9.9'])).out, /não achei a versão 9\.9\.9/)
  assert.equal(git(code, 'rev-parse', 'HEAD'), before)
  const done = await update(['--version', '1.0.0'])
  assert.equal(done.code, 0, done.out)
  assert.ok(step(host) >= 6)
  assert.deepEqual(notes(host), ['antes'])
  // Decision 51: the update already leaves the machine able to come back by itself.
  assert.ok(!lines().includes('After=network-online.target'))
  for (const line of ['OOMPolicy=continue', 'EnvironmentFile=-%h/.config/project-otg/voice.env', 'Environment=MINHA=1']) assert.ok(lines().includes(line), line)
  assert.equal(host.read('estado/linger')!.trim(), 'yes')
  assert.equal((await host.run(join(host.bin, 'node'), [join(code, 'src/main.ts'), 'doctor'])).out.match(/Unidade do serviço/), null)
  note(host, 'depois')
  assert.match((await update(['--version', '1.0.0'])).out, /já está nesta versão/)
  assert.match((await update(['--version', '0.3.1'])).out, /mais antiga/)

  const back = await update(['--voltar'])
  assert.equal(back.code, 0, back.out)
  assert.equal(git(code, 'rev-parse', 'HEAD'), before)
  assert.equal(step(host), 4)
  assert.deepEqual(notes(host), ['antes'])
  // What was written after the update is not lost: it stays apart.
  const later = readdirSync(host.home).find(name => name.startsWith('otg-depois-'))!
  assert.ok(readFileSync(join(host.home, later, 'dados/vps-dev.sqlite')).length > 0)
  // And it can be put back, with the version that wrote it.
  const again = await update(['--voltar', join(host.home, later)])
  assert.equal(again.code, 0, again.out)
  assert.deepEqual([git(code, 'rev-parse', 'HEAD'), step(host) >= 6, notes(host)], [git(code, 'rev-parse', 'v1.0.0'), true, ['antes', 'depois']])
}))

test('a versão nova que não se conecta volta sozinha, com o banco de antes', { skip: !old && 'falta a tag v0.3.1 neste git' }, () => fromGit(
  origin => mute(origin),
  async (host, code, update) => {
    const before = git(code, 'rev-parse', 'HEAD'), service = host.read(unit)
    note(host, 'antes')
    const failed = await update()
    assert.equal(failed.code, 1)
    assert.match(failed.out, /Voltando para a versão anterior, com o banco de antes/)
    assert.equal(git(code, 'rev-parse', 'HEAD'), before)
    assert.equal(step(host), 4)
    assert.deepEqual(notes(host), ['antes'])
    assert.equal(host.read(unit), service)
    await connected(host)
    assert.ok(!existsSync(join(code, 'node_modules.antes')) && existsSync(join(code, 'node_modules/pg')))
  }))

/** It opens the database, takes the steps, and never says that it connected. */
const mute = (folder: string) => { const file = join(folder, 'src/relay.ts'); writeFileSync(file, readFileSync(file, 'utf8').replace("console.log('PC conectado ao intermediador.')", '')) }
/** The updater that came with 0.3.1, as somebody who follows the clone would run it. Only the wait is shorter. */
const ofBefore = (host: Machine, code: string) => {
  const file = join(host.base, 'atualizar-0.3.1.sh')
  writeFileSync(file, readFileSync(join(code, 'scripts/atualizar-pc.sh'), 'utf8').replace('seq 1 45', 'seq 1 4'))
  return host.run('/bin/bash', [file])
}

test('quem atualizou com o roteiro da própria 0.3.1 volta com o novo, que lê a cópia do antigo', { skip: !old && 'falta a tag v0.3.1 neste git' }, () => fromGit(() => {}, async (host, code, update) => {
  const before = git(code, 'rev-parse', 'HEAD')
  note(host, 'antes')
  const done = await ofBefore(host, code)
  assert.equal(done.code, 0, done.out)
  assert.ok(step(host) >= 6)
  note(host, 'depois')
  const back = await update(['--voltar'])
  assert.equal(back.code, 0, back.out)
  assert.deepEqual([git(code, 'rev-parse', 'HEAD'), step(host), notes(host)], [before, 4, ['antes']])
  await connected(host)
}))

test('a volta do roteiro da 0.3.1 deixa o banco novo com o código antigo; o --voltar novo conserta', { skip: !old && 'falta a tag v0.3.1 neste git' }, () => fromGit(mute, async (host, code, update) => {
  const before = git(code, 'rev-parse', 'HEAD')
  note(host, 'antes')
  assert.equal((await ofBefore(host, code)).code, 1)
  assert.equal(git(code, 'rev-parse', 'HEAD'), before)
  assert.ok(step(host) >= 6, 'o roteiro antigo passou a devolver o banco: este teste não prova mais nada')
  const back = await update(['--voltar'])
  assert.equal(back.code, 0, back.out)
  assert.deepEqual([step(host), notes(host)], [4, ['antes']])
  await connected(host)
}))

test('atualizado com git pull, sem roteiro: volta para a versão dita, com a cópia que o próprio OTG fez', { skip: !old && 'falta a tag v0.3.1 neste git' }, () => fromGit(() => {}, async (host, code, update) => {
  const before = git(code, 'rev-parse', 'HEAD')
  note(host, 'antes')
  git(code, 'pull', '-q', '--ff-only', 'origin', 'main')
  assert.equal((await host.run(join(host.bin, 'systemctl'), ['--user', 'restart', 'otg-host'])).code, 0)
  await connected(host)
  assert.ok(step(host) >= 6)
  const told = await update(['--voltar'])
  assert.equal(told.code, 1)
  assert.match(told.out, /--voltar --version 0\.3\.1/)

  // To another v3, the copy made before a later step; to 0.3.1, the one it can open.
  const later = database(host) + '.antes-do-passo-7'
  const live = new DatabaseSync(database(host))
  live.prepare('VACUUM INTO ?').run(later)
  live.close()
  const kept = new DatabaseSync(later)
  kept.exec("DROP TABLE fronts; DROP TABLE teams; DROP INDEX sessions_by_run; ALTER TABLE sessions DROP COLUMN run; ALTER TABLE sessions DROP COLUMN front; ALTER TABLE sessions DROP COLUMN report; ALTER TABLE queue DROP COLUMN how; DROP INDEX sessions_by_parent; ALTER TABLE sessions DROP COLUMN parent; DROP TABLE asides; DROP TABLE dev_servers; DROP TABLE tunnels; DROP TABLE always_units; DROP TABLE boots; DROP TABLE open_asks; DROP TABLE turn_retries; ALTER TABLE devices DROP COLUMN alias; ALTER TABLE sessions DROP COLUMN compactAt; INSERT INTO settings (name, value) VALUES ('teste:passo-6', '1'); PRAGMA user_version = 6")
  kept.close()
  const near = await update(['--voltar', '--version', '1.0.0'])
  assert.equal(near.code, 0, near.out)
  assert.deepEqual([step(host) >= 7, notes(host)], [true, ['antes', 'passo-6']])
  const back = await update(['--voltar', '--version', '0.3.1'])
  assert.equal(back.code, 0, back.out)
  assert.deepEqual([git(code, 'rev-parse', 'HEAD'), step(host), notes(host)], [before, 4, ['antes']])
}))

test('o instalador num clone 0.3.1 já configurado: atualiza o clone com a cópia do banco, e dá para voltar', { skip: !old && 'falta a tag v0.3.1 neste git' }, async () => {
  const made = release()
  try {
    await fromGit(() => {}, async (host, code, update) => {
      publishNext(host, made, '1.0.0')
      const before = git(code, 'rev-parse', 'HEAD')
      note(host, 'antes')
      const done = await host.install(['--yes', '--version', '1.0.0'], { more: quick })
      assert.equal(done.code, 0, done.out)
      assert.match(done.out, /Tudo certo\./)
      assert.deepEqual([git(code, 'rev-parse', 'HEAD'), step(host) >= 6], [git(code, 'rev-parse', 'v1.0.0'), true])
      const back = await update(['--voltar'])
      assert.equal(back.code, 0, back.out)
      assert.deepEqual([git(code, 'rev-parse', 'HEAD'), step(host), notes(host)], [before, 4, ['antes']])
    })
  } finally { made.remove() }
})

/** Installed by the package, as the panel tells to. */
async function installed(body: (host: Machine, made: ReturnType<typeof release>, relay: Awaited<ReturnType<typeof panel>>, atual: () => string) => Promise<void>) {
  const relay = await panel(), host = machine(), made = release()
  try {
    host.publish(made.folder)
    const first = await host.install(['--relay', relay.url, '--host', 'vps-dev', '--code-stdin'], { input: await relay.code() + '\n' })
    assert.equal(first.code, 0, first.out)
    await ownPort(host)
    await body(host, made, relay, () => readlinkSync(join(host.home, '.local/share/otg/atual')))
  } finally { made.remove(); await host.close(); await relay.close() }
}
const voltar = (host: Machine) => host.run('/bin/bash', [join(REPO, 'scripts/atualizar-pc.sh'), '--voltar'], { more: quick })

test('o comando Atualizar é o instalador: guarda a cópia, volta sozinho quando a versão nova cai, e recusa a mais antiga', () => installed(async (host, made, relay, atual) => {
  note(host, 'antes')
  const pid = host.read('estado/pid')
  publishNext(host, made, '99.0.0', folder => { const file = join(folder, 'src/main.ts'); writeFileSync(file, readFileSync(file, 'utf8').replace('async function boot() {', "async function boot() {\n  if (mode === 'host') { new DatabaseSync(config().database).exec('PRAGMA user_version = 99'); throw new Error('defeito da versão nova') }").replace('import ', "import { DatabaseSync } from 'node:sqlite'\nimport ")) })
  const failed = await host.install(['--yes', '--version', '99.0.0'], { more: quick })
  assert.equal(failed.code, 1)
  assert.match(failed.out, /defeito da versão nova[^]*com o banco de antes/)
  assert.deepEqual([atual(), notes(host), step(host) < 99], ['versoes/' + VERSION, ['antes'], true])
  assert.notEqual(host.read('estado/pid'), pid)
  await connected(host)

  // Now one that works, with a new code at the same time: the credential is changed before, so that the new version can connect.
  publishNext(host, made, '99.0.1')
  const token = () => JSON.parse(host.read('home/.config/project-otg/host.json')!).relay.token as string, old = token()
  const done = await host.install(['--relay', relay.url, '--host', 'vps-dev', '--version', '99.0.1', '--code-stdin'], { input: await relay.code() + '\n', more: quick })
  assert.equal(done.code, 0, done.out)
  assert.match(done.out, /Tudo certo\./)
  assert.equal(atual(), 'versoes/99.0.1')
  assert.notEqual(token(), old)

  const running = host.read('estado/pid')
  const older = await host.install(['--yes', '--version', VERSION], { more: quick })
  assert.equal(older.code, 1)
  assert.match(older.out, /mais antiga que a daqui/)
  assert.deepEqual([atual(), host.read('estado/pid')], ['versoes/99.0.1', running])

  // The same version again, as whoever changes a permission does: the previous one stays, because the copy needs it.
  const again = await host.install(['--yes', '--helper', 'none', '--version', '99.0.1'], { more: quick })
  assert.equal(again.code, 0, again.out)
  const back = await voltar(host)
  assert.equal(back.code, 0, back.out)
  assert.deepEqual([atual(), notes(host)], ['versoes/' + VERSION, ['antes']])
}))

test('interrompido enquanto confere a versão nova: a de antes volta, com o banco', () => installed(async (host, made, _relay, atual) => {
  note(host, 'antes')
  publishNext(host, made, '99.0.0', mute)
  let group = 0
  const ran = host.run(join(host.bin, 'setsid'), ['/bin/sh', host.script, '--yes', '--version', '99.0.0'], { more: { OTG_UPDATE_TRIES: '30' }, started: pid => { group = pid } })
  for (let left = 600; left-- && atual() !== 'versoes/99.0.0';) await new Promise(done => setTimeout(done, 100))
  assert.equal(atual(), 'versoes/99.0.0')
  await new Promise(done => setTimeout(done, 1500))
  process.kill(-group, 'SIGTERM')
  const { code, out } = await ran
  assert.notEqual(code, 0)
  assert.match(out, /com o banco de antes/)
  assert.deepEqual([atual(), notes(host)], ['versoes/' + VERSION, ['antes']])
  await connected(host)
}))

test('instalado sem serviço: a cópia é guardada do mesmo jeito, e a versão de antes volta', async () => {
  const relay = await panel(), host = machine(), made = release()
  try {
    host.publish(made.folder)
    const first = await host.install(['--relay', relay.url, '--host', 'vps-dev', '--no-service', '--code-stdin'], { input: await relay.code() + '\n' })
    assert.equal(first.code, 0, first.out)
    await ownPort(host)
    new DatabaseSync(database(host)).close()
    publishNext(host, made, '99.0.0')
    const done = await host.install(['--yes', '--no-service', '--version', '99.0.0'], { more: quick })
    assert.equal(done.code, 0, done.out)
    assert.equal(readdirSync(host.home).filter(name => name.startsWith('otg-antes-')).length, 1)
    assert.equal((await voltar(host)).code, 0)
    assert.equal(readlinkSync(join(host.home, '.local/share/otg/atual')), 'versoes/' + VERSION)
  } finally { made.remove(); await host.close(); await relay.close() }
})

test('instalado por pacote: atualiza por versão, recusa a soma errada sem parar o serviço, e volta', async () => {
  const relay = await panel(), host = machine(), made = release(), next = '99.0.0'
  try {
    host.publish(made.folder)
    const first = await host.install(['--relay', relay.url, '--host', 'vps-dev', '--code-stdin'], { input: await relay.code() + '\n' })
    assert.equal(first.code, 0, first.out)
    await ownPort(host)
    // The next version: the same content with another number, published at its own address.
    execFileSync('sh', ['-c', `cd "$1" && tar -xzf "$2" && mv project-otg-${VERSION} project-otg-${next} && echo ${next} >project-otg-${next}/VERSAO && tar -czf "$3/project-otg-${next}.tar.gz" project-otg-${next} && cd "$3" && sha256sum project-otg-${next}.tar.gz >SHA256SUMS`, 'sh', host.base, made.file, host.files])
    const pid = host.read('estado/pid'), atual = join(host.home, '.local/share/otg/atual'), good = readFileSync(join(host.files, 'SHA256SUMS'), 'utf8')
    const update = (args: string[]) => host.run('/bin/bash', [join(REPO, 'scripts/atualizar-pc.sh'), ...args], { more: quick })
    host.mark('versoes-' + next)
    writeFileSync(join(host.files, 'SHA256SUMS'), good.replace(/^./, digit => digit === '0' ? '1' : '0'))
    const wrong = await update(['--version', next])
    assert.equal(wrong.code, 1)
    assert.match(wrong.out, /a soma não confere/)
    assert.deepEqual([host.read('estado/pid'), readlinkSync(atual)], [pid, 'versoes/' + VERSION])

    writeFileSync(join(host.files, 'SHA256SUMS'), good)
    note(host, 'antes')
    const done = await update(['--version', next])
    assert.equal(done.code, 0, done.out)
    assert.equal(readlinkSync(atual), 'versoes/' + next)
    assert.notEqual(host.read('estado/pid'), pid)
    note(host, 'depois')
    const back = await update(['--voltar'])
    assert.equal(back.code, 0, back.out)
    assert.equal(readlinkSync(atual), 'versoes/' + VERSION)
    assert.deepEqual(notes(host), ['antes'])
  } finally { made.remove(); await host.close(); await relay.close() }
})

// A pipe into "grep -q" ends the writer early, and with pipefail what was found counts as not found, now and then.
// The way back between two v3 took the older copy of the database because of that.
test('os roteiros com pipefail nunca ligam uma saída em "grep -q"', () => {
  for (const name of readdirSync(join(REPO, 'scripts')).filter(name => name.endsWith('.sh'))) {
    const text = readFileSync(join(REPO, 'scripts', name), 'utf8')
    if (!/^set -\S*o pipefail/m.test(text)) continue
    assert.deepEqual(text.split('\n').filter(line => !/^\s*#/.test(line) && /\|\s*grep -\w*q/.test(line)), [], name)
  }
})
