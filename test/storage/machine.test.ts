import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { gunzipSync } from 'node:zlib'
import type { Data } from '../../src/common.ts'
import { unzip } from '../../src/drive/rclone.ts'
import { until } from '../host-app.ts'
import { world } from '../system/world.ts'

/** An rclone whose Drive is a folder of this disk. OTG_TEST_RCLONE runs the same tests with the real one. */
const pretend = (drive: string) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), [verb, ...rest] = process.argv.slice(2)
const values = new Set(['--max-depth', '--retries', '--stats', '--stats-log-level', '--include', '--min-age', '--config']), flags = {}, args = []
for (let i = 0; i < rest.length; i++) if (values.has(rest[i])) flags[rest[i]] = rest[++i]; else if (rest[i].startsWith('--')) flags[rest[i]] = true; else args.push(rest[i])
const at = name => name.startsWith('otg:') ? path.join(${JSON.stringify(drive)}, name.slice(4)) : name, [a, b] = args.map(at), fail = text => { console.error(text); process.exit(3) }
if (verb === 'version') { console.log('rclone v1.76.0'); process.exit() }
if (fs.existsSync(${JSON.stringify(drive)} + '.fora')) fail('couldn\\'t fetch token: invalid_grant')
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true, dereference: true }) }
const md5 = file => crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex')
if (verb === 'copy' || verb === 'copyto') { copy(a, b); if (fs.existsSync(${JSON.stringify(drive)} + '.estraga')) fs.writeFileSync(fs.statSync(b).isDirectory() ? path.join(b, fs.readdirSync(b)[0]) : b, 'estragado') }
if (verb === 'check') {
  const only = flags['--include']?.slice(1).replace(/\\\\(.)/g, '$1')
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory() ? walk(path.join(dir, item.name)) : [path.join(dir, item.name)])
  const files = only ? [path.join(a, only)] : walk(a)
  if (!files.length) fail('nada')
  for (const file of files) { const other = path.join(b, path.relative(a, file)); if (!fs.existsSync(other) || md5(file) !== md5(other)) fail('differ') }
}
if (verb === 'lsf') { if (!fs.existsSync(a)) fail('directory not found'); console.log(fs.statSync(a).isDirectory() ? fs.readdirSync(a).join('\\n') : path.basename(a)) }
if (verb === 'rcat') { fs.mkdirSync(path.dirname(a), { recursive: true }); fs.writeFileSync(a, fs.readFileSync(0)) }
if (verb === 'cat') process.stdout.write(fs.readFileSync(a))
if (verb === 'md5sum') console.log(md5(a) + '  ' + path.basename(a))
`
function begin(t: TestContext) {
  const a = world(t), home = realpathSync(a.home), drive = join(home, '.nuvem'), before = { HOME: process.env.HOME, RCLONE_CONFIG: process.env.RCLONE_CONFIG }
  Object.assign(process.env, { HOME: home }); delete process.env.RCLONE_CONFIG
  t.after(() => { for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value })
  mkdirSync(drive)
  const program = join(home, '.local/bin/rclone')
  mkdirSync(dirname(program), { recursive: true })
  writeFileSync(program, process.env.OTG_TEST_RCLONE ? `#!/bin/sh\nexec ${process.env.OTG_TEST_RCLONE} "$@"\n` : pretend(drive), { mode: 0o755 })
  for (const name of ['tar', 'gzip', 'mkdir', 'rm']) if (!existsSync(join(a.bin, name))) symlinkSync(['/usr/bin/', '/bin/'].map(folder => folder + name).find(existsSync)!, join(a.bin, name))
  const conf = join(home, '.config/rclone/rclone.conf')
  const call = async (body: Data) => (await a.app.call('POST', 'storage', body, a.as()))
  const state = async () => (await a.app.call('GET', 'storage', {}, a.as())).body
  /** The Drive of the test is a folder, also for the real rclone. */
  const connect = async () => {
    if (process.env.OTG_TEST_RCLONE) { mkdirSync(dirname(conf), { recursive: true }); writeFileSync(conf, `[otg]\ntype = alias\nremote = ${drive}\n`); return }
    assert.equal((await call({ action: 'use', key: 'CHAVE-DESTA-MAQUINA' })).status, 202)
    await until(async () => (await state()).state === 'ready')
  }
  const file = (path: string, content: string, mode?: number) => { const to = join(home, path); mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, content, { mode }); return to }
  return { ...a, home, drive, conf, call, state, connect, file }
}
const real = Boolean(process.env.OTG_TEST_RCLONE)

test('a máquina guarda só a chave dela, e as outras contas do rclone ficam como estavam', { skip: real }, async t => {
  const a = begin(t)
  a.file('.config/rclone/rclone.conf', '[meu-drive]\ntype = drive\nclient_id = 123456789012-abc.apps.googleusercontent.com\nclient_secret = do-dono\ntoken = {"x":1}\n')
  assert.deepEqual(await a.state(), { state: 'off', apps: [{ name: 'meu-drive', tail: '123456789012' }] })
  await a.connect()
  const text = readFileSync(a.conf, 'utf8')
  assert.match(text, /^\[meu-drive\]\ntype = drive\nclient_id = 123456789012-abc[^]*token = \{"x":1\}/)
  assert.match(text, /\[otg\]\ntype = drive\n[^]*token_url = https:\/\/relay\.exemplo\.com\/drive\/token\n[^]*"refresh_token":"CHAVE-DESTA-MAQUINA"/)
  assert.equal(statSync(a.conf).mode & 0o777, 0o600)
  const tasks = JSON.stringify((await a.app.call('GET', 'tasks', {}, a.as())).body)
  assert.match(tasks, /Preparar o Google Drive/); assert.ok(!tasks.includes('CHAVE-DESTA'))
  assert.deepEqual((await a.call({ action: 'app', name: 'meu-drive' })).body, { id: '123456789012-abc.apps.googleusercontent.com', secret: 'do-dono' })
  assert.equal((await a.call({ action: 'app', name: 'otg' })).status, 404)
  await a.call({ action: 'forget' })
  assert.ok(!readFileSync(a.conf, 'utf8').includes('CHAVE') && readFileSync(a.conf, 'utf8').includes('do-dono'))
  assert.equal((await a.state()).state, 'off')
})

test('sem alcançar o Drive a máquina diz o motivo, e não fica com uma conta que não abre', { skip: real }, async t => {
  const a = begin(t)
  writeFileSync(a.drive + '.fora', '')
  await a.call({ action: 'use', key: 'CHAVE' })
  const { why } = await until(async () => { const found = await a.state(); return found.state === 'failed' && found })
  assert.match(why.params.why, /fetch token/)
  assert.ok(!readFileSync(a.conf, 'utf8').includes('[otg]'))
})

test('com systemd e FUSE, o Drive vira uma pasta que volta sozinha, e uma pasta com arquivos nunca é coberta', { skip: real }, async t => {
  const a = begin(t)
  a.put('dev/fuse', ''); a.put('run/systemd/system/x', '')
  a.tool('fusermount3', ''); a.tool('systemctl', 'case "$*" in *is-active*) echo active ;; esac')
  a.file('Drive/meu.txt', 'não cubra')
  await a.connect()
  const path = join(a.home, 'Drive do OTG'), unit = readFileSync(join(a.home, '.config/systemd/user/otg-drive.service'), 'utf8')
  assert.equal((await a.state()).path, path)
  assert.match(unit, /rclone" mount otg: ".*\/Drive do OTG" .*--vfs-cache-mode full --vfs-cache-max-size \d+M --vfs-cache-min-free-space 2G/)
  assert.ok(a.calls().some(({ name, args }: { name: string; args: string[] }) => name === 'systemctl' && args.join(' ') === '--user enable --now otg-drive.service'))
  // What leaves the disk stays in its place as a link into that folder.
  const iso = a.file('jogos/meu jogo.iso', 'dados do disco')
  assert.equal((await a.go('drive.offload', { path: iso })).state, 'done')
  assert.equal(readlinkSync(iso), join(path, 'Project OTG/Máquinas', String(a.app.host.context.config.id), 'jogos/meu jogo.iso'))
  assert.equal((await a.go('drive.recall', { path: iso })).state, 'done')
  assert.ok(lstatSync(iso).isFile()); assert.equal(readFileSync(iso, 'utf8'), 'dados do disco')
})

test('levar uma pasta de programas: vai em um arquivo só, volta igual, e a cópia continua no Drive', async t => {
  const a = begin(t)
  await a.connect()
  a.file('antigo/src/a.txt', 'um'); a.file('antigo/bin/roda.sh', '#!/bin/sh\n', 0o755); symlinkSync('src/a.txt', join(a.home, 'antigo/atalho'))
  const path = join(a.home, 'antigo'), id = String(a.app.host.context.config.id), done = await a.go('drive.offload', { path })
  assert.equal(done.state, 'done', done.output)
  assert.ok(!existsSync(path)); assert.match(readFileSync(path + '.no-drive.txt', 'utf8'), /Project OTG\/Máquinas\/.*\/antigo\.tar\.gz/)
  assert.deepEqual(readdirSync(join(a.drive, 'Project OTG/Máquinas', id)), ['antigo.tar.gz'])
  const { moved } = (await a.call({ action: 'space' })).body
  assert.deepEqual([moved[0].path, moved[0].packed?.length], [path, 32])
  const back = await a.go('drive.recall', { path })
  assert.equal(back.state, 'done', back.output)
  assert.deepEqual([readFileSync(join(path, 'src/a.txt'), 'utf8'), statSync(join(path, 'bin/roda.sh')).mode & 0o111 ? 'roda' : '', readlinkSync(join(path, 'atalho')), existsSync(path + '.no-drive.txt')], ['um', 'roda', 'src/a.txt', false])
  assert.ok(existsSync(join(a.drive, 'Project OTG/Máquinas', id, 'antigo.tar.gz')))
  // Again: the copy of before is not written over.
  writeFileSync(join(path, 'src/a.txt'), 'dois')
  assert.equal((await a.go('drive.offload', { path })).state, 'done')
  assert.equal(readdirSync(join(a.drive, 'Project OTG/Máquinas', id)).length, 2)
})

test('uma pasta só de arquivos vai como está, também com nomes difíceis', async t => {
  const a = begin(t)
  await a.connect()
  a.file('roms/Jogo [USA] {v1}*.iso', 'x'); a.file('roms/sub/ação.bin', 'y')
  const one = a.file('soltos/Jogo [USA] {v1}*.iso', 'z'), path = join(a.home, 'roms'), base = join(a.drive, 'Project OTG/Máquinas', String(a.app.host.context.config.id))
  for (const item of [path, one]) { const done = await a.go('drive.offload', { path: item }); assert.equal(done.state, 'done', done.output); assert.ok(!existsSync(item)) }
  assert.deepEqual([readFileSync(join(base, 'roms/sub/ação.bin'), 'utf8'), readFileSync(join(base, 'soltos/Jogo [USA] {v1}*.iso'), 'utf8')], ['y', 'z'])
  for (const item of [path, one]) assert.equal((await a.go('drive.recall', { path: item })).state, 'done')
  assert.deepEqual([readFileSync(join(path, 'Jogo [USA] {v1}*.iso'), 'utf8'), readFileSync(one, 'utf8')], ['x', 'z'])
})

test('cópia que não ficou igual: nada é apagado', { skip: real }, async t => {
  const a = begin(t)
  await a.connect()
  writeFileSync(a.drive + '.estraga', '')
  const path = a.file('fotos/a.jpg', 'original'), done = await a.go('drive.offload', { path })
  assert.equal(done.state, 'failed')
  assert.equal(readFileSync(path, 'utf8'), 'original')
})

test('o que não pode sair do disco é recusado antes, com o motivo', async t => {
  const a = begin(t)
  await a.connect()
  const project = a.app.host.context.projects()[0]!
  a.file('.ssh/id', 'x'); symlinkSync(join(a.home, '.ssh'), join(a.home, 'atalho'))
  for (const [path, why] of [[a.home, /pasta pessoal/], ['/etc', /pasta pessoal/], [join(a.home, '.ssh'), /começam com ponto/], [join(a.home, 'atalho'), /atalho/], [join(a.home, 'nada'), /não está mais/], [realpathSync(project.path), /projeto|pasta pessoal|OTG|ponto/]] as const) {
    const plan = await a.plan('drive.offload', { path })
    assert.match(plan.blocked?.text ?? '', why, path)
    assert.deepEqual(plan.commands, [])
  }
  for (const path of ['jogos', a.home + '/../x', '', 5]) assert.equal((await a.ask('drive.offload', { path })).status, 400)
})

test('a cópia diária leva as conversas e deixa as chaves de fora', { skip: real }, async t => {
  const a = begin(t)
  const { db } = a.app.host.context
  for (const [name, value] of [['githubToken', 'ghp_secreto1234567890'], ['claudeKey', 'sk-ant-secreto1234'], ['mend', 'on']]) db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(name!, value!)
  await a.connect()
  const folder = join(a.drive, 'Project OTG/Backups', String(a.app.host.context.config.id))
  const name = await until(() => existsSync(folder) && readdirSync(folder)[0])
  const bytes = await until(() => { const found = readFileSync(join(folder, name)); return found.length > 20 && found }), plain = join(a.home, 'copia.sqlite')
  writeFileSync(plain, gunzipSync(bytes))
  assert.ok(!readFileSync(plain).includes('ghp_secreto') && !readFileSync(plain).includes('sk-ant-secreto'))
  const copy = new DatabaseSync(plain)
  try { assert.equal((copy.prepare("SELECT value FROM settings WHERE name = 'mend'").get() as Data).value, 'on') } finally { copy.close(); rmSync(plain) }
})

test('o zip de quem publica o rclone é aberto sem outro programa', () => {
  // A zip of two stored files: LEIA e x/rclone.
  const zip = Buffer.from('UEsDBAoAAAAAAAAAIQCs4JNCAgAAAAIAAAAEAAAATEVJQW9pUEsDBAoAAAAAAAAAIQDzrvaXBAAAAAQAAAAIAAAAeC9yY2xvbmVFTEYhUEsBAhQACgAAAAAAAAAhAKzgk0ICAAAAAgAAAAQAAAAAAAAAAAAAAAAAAAAAAExFSUFQSwECFAAKAAAAAAAAACEA8672lwQAAAAEAAAACAAAAAAAAAAAAAAAAAAkAAAAeC9yY2xvbmVQSwUGAAAAAAIAAgBoAAAATgAAAAAA', 'base64')
  assert.equal(unzip(zip, /\/rclone$/)?.toString(), 'ELF!')
  assert.equal(unzip(zip, /\/outro$/), undefined)
})
