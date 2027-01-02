import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { arch, platform } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { POSTGRES, reasonOf, startPostgres } from '../../src/local/postgres.ts'
import { machine, publishNext, release, REPO, VERSION, type Machine } from '../install/world.ts'
import { freePort } from '../ports.ts'
import { temporaryFolder } from '../temporary.ts'

/** The Postgres of the tests, in the place where the installer leaves the one it downloads. */
const NATIVE = join(REPO, 'node_modules/@embedded-postgres', platform() + '-' + arch(), 'native'), skip = !existsSync(join(NATIVE, 'bin/postgres')) && 'sem o Postgres embutido'
const PASSWORD = 'um cavalo correto grampeia'

async function here(body: (host: Machine, url: string, made: ReturnType<typeof release>) => Promise<void>) {
  const made = release(), host = machine(), port = await freePort()
  try {
    host.publish(made.folder)
    mkdirSync(join(host.home, '.local/share/otg/postgres'), { recursive: true })
    symlinkSync(NATIVE, join(host.home, '.local/share/otg/postgres', POSTGRES))
    // The port of the panel belongs to this test; the installer itself has no option for it.
    writeFileSync(host.script, readFileSync(host.script, 'utf8').replace('setup local --app-dir', `setup local --no-open --port ${port} --app-dir`))
    await body(host, 'http://127.0.0.1:' + port, made)
  } finally { await host.close(); made.remove() }
}
const post = async (url: string, body: unknown, token = '') => { const answer = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }); return { status: answer.status, body: await answer.json() as any } }
const until = async (check: () => Promise<boolean>, ms = 30_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await check().catch(() => false)) return; await new Promise(done => setTimeout(done, 200)) } assert.fail('não aconteceu a tempo') }
const signIn = (url: string) => post(url + '/v1/login', { email: 'ana', password: PASSWORD })

test('tudo na mesma máquina: um comando põe painel, banco e máquina, a conta nasce pelo endereço mostrado, e a atualização leva o banco do painel e o traz de volta', { skip, timeout: 240_000 }, () => here(async (host, url, made) => {
  const done = await host.install(['--local', '--yes'])
  assert.equal(done.code, 0, done.out)
  const config = JSON.parse(host.read('home/.config/project-otg/host.json')!)
  assert.equal(config.relay.url, url)
  assert.ok(config.painel.startsWith(host.home))
  const code = /#\/ativar\/([A-Z0-9-]+)/.exec(done.out)?.[1]
  assert.ok(code, done.out)
  // Neither the password of the database nor the credential of the machine is shown.
  for (const secret of [config.relay.token, JSON.parse(readFileSync(join(config.painel, 'banco.json'), 'utf8')).password]) assert.ok(!done.out.includes(secret) && !host.calls().includes(secret))

  const made1 = await post(url + '/v1/setup', { code, organization: 'Casa', name: 'Ana', email: 'ana', password: PASSWORD, language: 'pt-BR' })
  assert.equal(made1.status, 200, JSON.stringify(made1.body))
  const { token } = (await signIn(url)).body
  await until(async () => { const answer = await fetch(url + '/v1/machines', { headers: { Authorization: 'Bearer ' + token, Connection: 'close' } }); return (await answer.json() as any).items.some((item: any) => item.id === config.id && item.state === 'online') })

  // Twice is the same as once, and the account goes on.
  const again = await host.install(['--local', '--yes'])
  assert.equal(again.code, 0, again.out)
  assert.ok(!again.out.includes('/#/ativar/'), 'a conta já existe')
  assert.equal(JSON.parse(host.read('home/.config/project-otg/host.json')!).relay.token, config.relay.token)
  await until(async () => (await signIn(url)).status === 200)

  // A new version that breaks the panel: everything goes back, with the accounts.
  publishNext(host, made, '90.0.0', folder => writeFileSync(join(folder, 'src/local/index.ts'), readFileSync(join(folder, 'src/local/index.ts'), 'utf8').replace('export async function openPanel(folder: string)', "export async function openPanel(folder: string) { (await import('node:fs')).rmSync(join(folder, 'banco'), { recursive: true }); throw new Error('quebrou') }\nasync function antes(folder: string)")))
  const updater = join(host.home, '.local/share/otg/atual/scripts/atualizar-pc.sh')
  const broken = await host.run('/bin/bash', [updater, '--version', '90.0.0'], { more: { OTG_UPDATE_TRIES: '4' } })
  assert.equal(broken.code, 1, broken.out)
  assert.equal(host.read('home/.local/share/otg/atual/VERSAO')!.trim(), VERSION)
  await until(async () => (await signIn(url)).status === 200)

  // And a good one stays, with the same accounts.
  publishNext(host, made, '91.0.0')
  const good = await host.run('/bin/bash', [updater, '--version', '91.0.0'], { more: { OTG_UPDATE_TRIES: '30' } })
  assert.equal(good.code, 0, good.out)
  await until(async () => (await signIn(url)).status === 200)
}))

test('quem já está em outro painel não vira painel sem querer, e root é recusado antes de qualquer mudança', { skip }, () => here(async host => {
  const root = machine({ root: true })
  try { const said = await root.install(['--local', '--yes']); assert.equal(said.code, 1); assert.match(said.out, /não rodam como root/); assert.equal(root.read('home/.local/share/otg'), undefined) } finally { await root.close() }
  mkdirSync(join(host.home, '.config/project-otg'), { recursive: true })
  const config = JSON.stringify({ id: 'vps', relay: { url: 'https://otg.exemplo.com', token: 'x' } })
  writeFileSync(join(host.home, '.config/project-otg/host.json'), config, { mode: 0o600 })
  const said = await host.run(join(host.bin, 'node'), [join(REPO, 'src/main.ts'), 'setup', 'local', '--no-open'])
  assert.equal(said.code, 1)
  assert.match(said.out, /já está ligada ao painel https:\/\/otg\.exemplo\.com/)
  assert.equal(host.read('home/.config/project-otg/host.json'), config)
}))

test('o Postgres volta depois de morrer de repente, mesmo com o número dele já em outro programa', { skip, timeout: 60_000 }, async t => {
  const folder = temporaryFolder('otg-banco-'), bin = join(NATIVE, 'bin'), lock = join(folder, 'banco/postmaster.pid')
  const first = await startPostgres(folder, bin)
  const pid = Number(readFileSync(lock, 'utf8').split('\n')[0])
  // The panel was killed and Postgres was not: who comes next goes on with it.
  const second = await startPostgres(folder, bin)
  assert.equal(Number(readFileSync(lock, 'utf8').split('\n')[0]), pid)
  assert.equal(second.url, first.url)
  await second.stop()
  assert.equal(existsSync(lock), false, 'fechou inteiro')
  writeFileSync(lock, process.ppid + '\n')
  const third = await startPostgres(folder, bin)
  t.after(() => third.stop())
  assert.notEqual(Number(readFileSync(lock, 'utf8').split('\n')[0]), process.ppid)
})

test('sem a senha do banco, os dados não são apagados para começar de novo', { skip }, async () => {
  const folder = temporaryFolder('otg-banco-'), bin = join(NATIVE, 'bin')
  await (await startPostgres(folder, bin)).stop()
  execFileSync('rm', [join(folder, 'banco.json')])
  await assert.rejects(startPostgres(folder, bin), /falta .*banco\.json/)
  assert.ok(existsSync(join(folder, 'banco/PG_VERSION')))
})
test('quando o Postgres desiste, a mensagem traz o motivo, e não a limpeza que ele faz depois', () => {
  assert.equal(reasonOf('creating configuration files ... ok\nrunning bootstrap script ... 2027-01-01 23:59:08.958 UTC [2270] FATAL:  could not create shared memory segment: No such file or directory\n2027-01-01 23:59:08.958 UTC [2270] DETAIL:  Failed system call was shmget.\nchild process exited with exit code 1\ninitdb: removing data directory "/a/banco"\n'), 'FATAL:  could not create shared memory segment: No such file or directory')
  assert.equal(reasonOf('initdb: error: invalid locale name "xx"\n'), 'initdb: error: invalid locale name "xx"')
  assert.equal(reasonOf(''), '')
})
