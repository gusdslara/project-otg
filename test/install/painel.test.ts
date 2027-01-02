import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { digest, type Data } from '../../src/common.ts'
import { until } from '../host-app.ts'
import { database, skip, startPostgres, stopCluster } from '../kanban/support.ts'
import { REPO } from './world.ts'
import { freePort } from '../ports.ts'

await startPostgres()
after(stopCluster)
const main = join(REPO, 'src/main.ts'), PASSWORD = 'um cavalo correto grampeia'
const account = { organization: 'Estúdio Exemplo', name: 'Ana', email: 'ana', password: PASSWORD }

function program(args: string[], env: NodeJS.ProcessEnv, { file = process.execPath, input }: { file?: string; input?: string } = {}) {
  const child = spawn(file, args, { env: { PATH: process.env.PATH, HOME: env.HOME ?? tmpdir(), ...env }, stdio: 'pipe' })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', text => { output += text })
  if (input !== undefined) child.stdin.end(input)
  const ended = once(child, 'close').then(([code]) => code as number)
  return { child, output: () => output, ended, async stop() { if (child.exitCode === null) child.kill(); await ended } }
}
const admin = (url: string, args: string[], input = '') => { const ran = program([main, 'setup', 'admin', ...args], { OTG_KANBAN_DATABASE_URL: url }, { input }); return ran.ended.then(code => ({ code, out: ran.output() })) }

test('0.3.1 com aparelhos e sem senha: o instalador ativa a conta com o painel no ar, e os mesmos aparelhos voltam', { skip }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-ativar-')), file = join(folder, 'relay.json'), url = await database()
  const port = await freePort(), base = 'http://127.0.0.1:' + port
  writeFileSync(file, JSON.stringify({ bind: '127.0.0.1', port, web: false, hosts: { notebook: digest('maquina') } }), { mode: 0o600 })
  writeFileSync(join(folder, 'devices.json'), JSON.stringify({ notebook: [digest('fone')] }))
  const ask = async (path: string, token = '', body?: Data) => { const answer = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Connection: 'close', 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) }); return { status: answer.status, body: await answer.json() as Data } }
  const service = program([main, 'relay', file], { OTG_STATE_DIR: folder, OTG_KANBAN_DATABASE_URL: url })
  try {
    await until(() => { assert.equal(service.child.exitCode, null, service.output()); return service.output().includes('Intermediador OTG disponível.') }, 20_000)
    assert.match(service.output(), /setup admin/)
    assert.equal((await ask('/v1/me', 'fone')).status, 503)
    assert.equal((await admin(url, ['--state'])).out.trim(), 'pending')
    const weak = await admin(url, ['--stdin'], JSON.stringify({ ...account, password: '123' }))
    assert.equal(weak.code, 1)
    assert.match(weak.out, /12/)
    const done = await admin(url, ['--stdin'], JSON.stringify(account))
    assert.equal(done.code, 0, done.out)
    assert.ok(!done.out.includes(PASSWORD))
    let me = await ask('/v1/me', 'fone')
    for (let left = 60; me.status !== 200 && left--;) { await new Promise(end => setTimeout(end, 100)); me = await ask('/v1/me', 'fone') }
    assert.deepEqual([me.status, me.body.user?.name, me.body.user?.role], [200, 'Ana', 'admin'])
    assert.equal((await ask('/v1/login', '', { email: 'ana', password: PASSWORD })).status, 200)
    assert.match((await admin(url, ['--stdin'], JSON.stringify(account))).out, /já está ativa/)
  } finally { await service.stop(); rmSync(folder, { recursive: true, force: true }) }
})

/** Docker of pretend: writes down what it was asked, and "exec relay" runs the same command here against the database of the test. */
function docker(url: string) {
  const base = mkdtempSync(join(tmpdir(), 'otg-painel-')), home = join(base, 'home'), log = join(base, 'chamadas')
  writeFileSync(join(base, 'docker'), `#!/bin/sh
printf '%s\\n' "$*" >>'${log}'
case "$*" in
  'compose ps -q db') cat '${base}/ligado' 2>/dev/null; exit 0 ;;
  'network inspect'*) [ -e '${base}/rede' ] ;;
  'network create'*) : >'${base}/rede' ;;
  'compose ps -q relay') cat '${base}/ligado' 2>/dev/null; exit 0 ;;
  inspect*) echo sha256:de-antes ;;
  'compose build'*) [ ! -e '${base}/build-falha' ] || { echo 'erro de build' >&2; exit 17; } ;;
  'compose up'*) [ ! -e '${base}/up-falha-uma' ] || { rm '${base}/up-falha-uma'; grep ^OTG_SOURCE= .env >'${base}/tentou'; exit 17; }
    [ ! -e '${base}/up-falha' ] || { echo 'erro de build' >&2; exit 17; }; grep -q ^COMPOSE_FILE= .env && echo db >'${base}/ligado' ;;
  'compose run --rm -T --no-deps --entrypoint tar relay'*) cat >'${base}/pasta-de-volta' ;;
  'compose cp relay:/var/lib/otg '*) mkdir -p "$4" && cp '${base}/estado/'* "$4/" ;;
  'compose exec -T relay sh -c '*) cd '${base}/estado' && exec sh -c "\${7#cd /var/lib/otg && }" ;;
  *'pg_dump'*) [ ! -e '${base}/copia-falha' ] ;;
  'compose exec -T relay node src/main.ts '*) shift 5; cd '${REPO}' && OTG_KANBAN_DATABASE_URL='${url}' exec '${process.execPath}' "$@" ;;
esac
`, { mode: 0o755 })
  mkdirSync(join(base, 'estado')); writeFileSync(join(base, 'estado/devices.json'), 'aparelhos'); writeFileSync(join(base, 'estado/secret.key'), 'chave-do-cofre-inventada')
  const env = { HOME: home, PATH: base + ':' + process.env.PATH }
  return { base, home, env, calls: () => readFileSync(log, 'utf8'), panel: join(home, 'otg-painel'), remove: () => rmSync(base, { recursive: true, force: true }) }
}
const same = process.getuid?.() === 1000 ? skip : 'o painel no Docker roda como 1000, e só ele pode ser dono do arquivo sem root'
const relayArgs = [main, 'setup', 'relay', '--domain', 'otg.exemplo.invalid', '--proxy', 'caddy']

test('painel no Docker, sem terminal: configuração fechada, sem senha padrão, e um código de uso único', { skip: same }, async () => {
  const url = await database(), place = docker(url)
  try {
    const first = program(relayArgs, place.env, { input: '' })
    assert.equal(await first.ended, 0, first.output())
    const code = /\n {2}([A-Z0-9-]{20,})\n/.exec(first.output())?.[1]
    assert.ok(code, first.output())
    const env = readFileSync(join(place.panel, '.env'), 'utf8'), secretOf = /^OTG_DB_PASSWORD=([0-9a-f]{64})$/m.exec(env)![1]
    assert.deepEqual([place.panel, join(place.panel, '.env'), join(place.panel, 'relay.json')].map(path => statSync(path).mode & 0o777), [0o700, 0o600, 0o600])
    assert.match(env, /^COMPOSE_FILE=.*compose\.yaml:.*compose\.caddy\.yaml$/m)
    assert.ok(!place.calls().includes(secretOf) && !first.output().includes(secretOf))
    assert.equal(JSON.parse(readFileSync(join(place.panel, 'relay.json'), 'utf8')).wearphone.enabled, false)

    // Once more, as an update: the same password, and a copy before anything is replaced. Without the copy, nothing is.
    writeFileSync(join(place.base, 'copia-falha'), '')
    const ups = () => place.calls().split('\n').filter(line => line.startsWith('compose up')).length, before = ups()
    const refused = program([main, 'setup', 'relay'], place.env, { input: '' })
    assert.equal(await refused.ended, 1)
    assert.match(refused.output(), /cópia do banco falhou/)
    assert.equal(ups(), before)
    rmSync(join(place.base, 'copia-falha'))
    const again = program([main, 'setup', 'relay'], place.env, { input: '' })
    assert.equal(await again.ended, 0, again.output())
    assert.equal(readFileSync(join(place.panel, '.env'), 'utf8'), env)
    // The key of the vault is never written beside the copy of the database, and the rest of the folder is.
    const backups = join(place.panel, 'backups'), copies = readdirSync(backups, { recursive: true, encoding: 'utf8' }).filter(name => name.includes('-estado')).map(name => join(backups, name))
    assert.deepEqual(copies.map(path => [path.endsWith('-estado.tar'), statSync(path).mode & 0o777]), [[true, 0o600]])
    const copied = readFileSync(copies[0]!, 'latin1')
    assert.deepEqual([copied.includes('aparelhos'), copied.includes('secret.key'), copied.includes('chave-do-cofre-inventada')], [true, false, false])
    assert.doesNotMatch(place.calls(), /^compose cp/m)
    assert.match(again.output(), /chave do cofre não vai/)
    assert.ok(place.calls().lastIndexOf('pg_dump') < place.calls().lastIndexOf('compose up'))
    // Twice in the same second: each run has its own copy.
    writeFileSync(join(place.base, 'segundo.mjs'), 'const real = Date.prototype.toISOString\nDate.prototype.toISOString = function () { return real.call(this).replace(/:\\d\\d:\\d\\d\\./, ":00:00.") }\n')
    for (const turn of [1, 2]) {
      const quick = program([main, 'setup', 'relay'], { ...place.env, NODE_OPTIONS: '--import ' + join(place.base, 'segundo.mjs') }, { input: '' })
      assert.equal(await quick.ended, 0, turn + ' ' + quick.output())
    }
    // A version that does not build or start is not told as applied.
    writeFileSync(join(place.base, 'up-falha'), '')
    const broken = program([main, 'setup', 'relay'], place.env, { input: '' })
    assert.equal(await broken.ended, 1)
    assert.match(broken.output(), /O painel não ligou na versão nova/)
    assert.doesNotMatch(broken.output(), /está ligado neste servidor|Pronto:/)
    for (const wrong of [['--domain', 'x y'], ['--domain'], ['--proxy', 'nginx'], ['--nada', '1']]) assert.equal(await program([main, 'setup', 'relay', ...wrong], place.env, { input: '' }).ended, 1, wrong.join(' '))
  } finally { place.remove() }
})

test('painel no Docker: a versão que não sobe dá lugar à de antes, com o banco e a pasta de antes, e o instalador fica sabendo', { skip: same }, async () => {
  const place = docker(await database()), switched = join(place.base, 'trocado')
  const update = async () => { const from = place.calls().length, ran = program([main, 'setup', 'relay'], { ...place.env, OTG_SWITCHED_FILE: switched }, { input: '' }); return { code: await ran.ended, out: ran.output(), calls: place.calls().slice(from).trim().split('\n') } }
  try {
    assert.equal(await program(relayArgs, place.env, { input: '' }).ended, 0)
    const envFile = join(place.panel, '.env')
    // As an older version would have left it.
    writeFileSync(envFile, readFileSync(envFile, 'utf8').replace(/^OTG_SOURCE=.*$/m, 'OTG_SOURCE=/versao/de/antes'))
    const env = readFileSync(envFile, 'utf8')
    // Not even built: the containers were not touched, and neither is the database.
    writeFileSync(join(place.base, 'build-falha'), '')
    const unbuilt = await update()
    assert.equal(unbuilt.code, 1); assert.match(unbuilt.out, /Nada foi trocado/)
    assert.deepEqual([unbuilt.calls.some(call => /^compose (up|stop)/.test(call)), existsSync(switched), readFileSync(envFile, 'utf8')], [false, false, env])
    rmSync(join(place.base, 'build-falha'))

    writeFileSync(join(place.base, 'up-falha-uma'), '')
    const back = await update()
    assert.equal(back.code, 1, back.out); assert.match(back.out, /A versão de antes voltou ao ar, com o banco de antes/)
    assert.doesNotMatch(readFileSync(join(place.base, 'tentou'), 'utf8'), /de\/antes/)
    assert.deepEqual([readFileSync(envFile, 'utf8'), existsSync(switched)], [env, false])
    const order = ['compose stop relay', 'pg_restore', 'compose run', 'tag otg-painel-relay:antes otg-painel-relay', 'compose up -d --no-build --wait'].map(text => back.calls.findLastIndex(call => call.includes(text)))
    assert.deepEqual(order, order.toSorted((a, b) => a - b)); assert.ok(order[0]! > 0)
    // Named before the new one is built: without a name, Docker may have dropped it.
    const named = back.calls.indexOf('tag sha256:de-antes otg-painel-relay:antes')
    assert.ok(named >= 0 && named < back.calls.indexOf('compose build'))
    // The same dump that was taken a moment before.
    const dump = /pg_dump -Fc -f (\S+)/.exec(back.calls.join('\n'))![1]!
    assert.ok(back.calls.some(call => call.includes('pg_restore') && call.includes(dump)))
    assert.match(readFileSync(join(place.base, 'pasta-de-volta'), 'latin1'), /aparelhos/)

    // When going back does not work either, it says where it stopped, and the installer does not pretend that it went back.
    writeFileSync(join(place.base, 'up-falha'), '')
    const stuck = await update()
    assert.match(stuck.out, /A volta também parou: ligar o banco/); assert.equal(existsSync(switched), true)
  } finally { place.remove() }
})

test('a rede do proxy: vale o que foi pedido agora, e trocar de modo não herda a rede do modo anterior', { skip: same }, async () => {
  const place = docker(await database())
  try {
    const run = async (args: string[], more: Record<string, string> = {}) => {
      const ran = program([main, 'setup', 'relay', '--domain', 'otg.exemplo.invalid', ...args], { ...place.env, ...more }, { input: '' })
      assert.equal(await ran.ended, 0, ran.output())
      return /^OTG_PROXY_NETWORK=(.*)$/m.exec(readFileSync(join(place.panel, '.env'), 'utf8'))![1]
    }
    assert.equal(await run(['--proxy', 'caddy']), 'otg-painel')
    assert.equal(await run(['--proxy', 'network']), 'caddy-net')
    assert.equal(await run(['--proxy', 'network'], { OTG_PROXY_NETWORK: 'rede-do-proxy' }), 'rede-do-proxy')
    assert.match(place.calls(), /^network inspect rede-do-proxy$/m)
    assert.equal(await run([]), 'rede-do-proxy')
    assert.equal(await run(['--network', 'outra-rede'], { OTG_PROXY_NETWORK: 'rede-do-proxy' }), 'outra-rede')
    assert.equal(await run(['--proxy', 'caddy']), 'otg-painel')
  } finally { place.remove() }
})

test('painel no Docker, no terminal: pergunta organização, nome, usuário e senha, e a senha não aparece em lugar nenhum', { skip: same || (!existsSync('/usr/bin/script') && 'falta o programa script') }, async () => {
  const url = await database(), place = docker(url)
  try {
    const wrapper = join(place.base, 'rodar.sh')
    writeFileSync(wrapper, `#!/bin/sh\nexec '${process.execPath}' ${relayArgs.map(arg => `'${arg}'`).join(' ')}\n`); chmodSync(wrapper, 0o755)
    const ran = program(['-qec', wrapper, '/dev/null'], { ...place.env, TERM: 'xterm' }, { file: '/usr/bin/script' })
    let from = 0
    for (const [question, answer] of [['organização:', 'Estúdio Exemplo'], ['Seu nome:', 'Ana'], ['para entrar:', 'ana'], ['não aparece aqui):', 'curta'], ['Repita a senha:', 'curta'], ['não aparece aqui):', PASSWORD], ['Repita a senha:', PASSWORD]]) {
      await until(() => { assert.equal(ran.child.exitCode, null, ran.output()); return ran.output().indexOf(question, from) >= 0 }, 30_000)
      from = ran.output().indexOf(question, from) + question.length
      await new Promise(done => setTimeout(done, 150))
      ran.child.stdin.write(answer + '\r')
    }
    assert.equal(await ran.ended, 0, ran.output())
    assert.match(ran.output(), /Conta do administrador ativada/)
    assert.ok(!ran.output().includes(PASSWORD) && !place.calls().includes(PASSWORD) && !place.calls().includes('Estúdio'))
    assert.equal((await admin(url, ['--state'])).out.trim(), 'active')
  } finally { place.remove() }
})
