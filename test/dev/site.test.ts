import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { get } from 'node:https'
import { join } from 'node:path'
import test from 'node:test'
import type { Text, Unit } from '../../shared/contract.ts'
import { free } from '../../src/dev/ports.ts'
import { globalFor, siteFor, siteTiming } from '../../src/dev/site.ts'
import type { HelperControl } from '../../src/system/helper.ts'
import type { OpHandle } from '../../src/system/operation.ts'
import { devSite } from '../../src/system/ops/dev.ts'
import { places } from '../../src/system/places.ts'
import { person } from '../people.ts'
import { fakeSystem } from '../system/fake.ts'
import { devWorld, until } from './world.ts'

const ZONE = 'dev.exemplo.test', HERE = spawnSync('caddy', ['version']).status === 0 && spawnSync('/bin/sh', ['-c', 'command -v caddy'], { encoding: 'utf8' }).stdout.trim()
const SKIP = { skip: !HERE && 'O Caddy não está instalado aqui.' }

test('o ajudante escreve o mesmo bloco que a tela mostra, confere antes e devolve o arquivo quando o Caddy não aceita', SKIP, t => {
  const fake = fakeSystem(), file = 'etc/caddy/Caddyfile', before = '# Sites\nloja.exemplo.test {\n\troot * /srv/loja\n\tfile_server\n}\n'
  t.after(fake.close)
  fake.tool('caddy', 'HOME="$STATE" XDG_DATA_HOME="$STATE" XDG_CONFIG_HOME="$STATE" exec ' + HERE + ' "$@"')
  const reloads = () => fake.calls('systemctl').filter(({ args }) => args[0] === 'reload').length, block = (zone: string) => { const text = fake.get(file)!; return text.slice(text.indexOf('*.' + zone + ' {')).split('\n# Endereços')[0] }
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 3, 'sem Caddyfile')
  fake.put(file, before)
  for (const args of [['on'], ['on', ZONE], ['on', 'exemplo', '18470'], ['on', '*.' + ZONE, '18470'], ['on', 'a b.c', '18470'], ['on', 'a.b{', '18470'], ['on', '-a.exemplo.test', '18470'], ['on', 'a..b', '18470'], ['on', ZONE, '8787'], ['on', ZONE, '5432'], ['on', ZONE, '18480'], ['off', ZONE], ['ligar'], []]) assert.equal(fake.admin(['dev-site', ...args]).code, 2, args.join(' '))
  assert.deepEqual([fake.get(file), reloads()], [before, 0])

  const done = fake.admin(['dev-site', 'on', ZONE, '18470'])
  assert.equal(done.code, 0, JSON.stringify(done))
  const written = fake.get(file)!
  assert.equal(block(ZONE), siteFor(ZONE, 18_470))
  assert.ok(written.includes('\n' + globalFor(18_470) + '\n') && written.includes(before) && written.indexOf('on_demand_tls') < written.indexOf('loja.exemplo.test'))
  assert.equal(reloads(), 1)
  // The same again changes nothing; another zone takes the place of the first.
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 0)
  assert.equal(reloads(), 1)
  assert.equal(fake.admin(['dev-site', 'on', 'teste.exemplo.test', '18471']).code, 0)
  assert.deepEqual([fake.get(file)!.includes(ZONE), block('teste.exemplo.test')], [false, siteFor('teste.exemplo.test', 18_471)])
  assert.equal(fake.admin(['dev-site', 'off']).code, 0)
  assert.equal(fake.get(file), before)

  // What Caddy does not accept, and what it accepts and does not manage to load.
  fake.put(file, before + '*.' + ZONE + ' {\n\trespond oi\n}\n')
  const same = fake.get(file)
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 1)
  assert.deepEqual([fake.get(file), existsSync(join(fake.root, file + '.otg-novo'))], [same, false])
  fake.put(file, before)
  fake.tool('systemctl', 'case "$1" in reload) [ -e "$STATE/recarregou" ] || { : >"$STATE/recarregou"; exit 1; } ;; esac')
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 1)
  assert.deepEqual([fake.get(file), reloads() >= 2], [before, true])
})

test('marcas mudadas à mão e um site que já tira certificado sob demanda: recusa sem mudar nada, e a cópia de antes fica', SKIP, t => {
  const fake = fakeSystem(), file = 'etc/caddy/Caddyfile', before = 'loja.exemplo.test {\n\trespond loja\n}\nblog.exemplo.test {\n\trespond blog\n}\n', END = '# Endereços de dev do Project OTG: fim.\n', BEGIN = '# Endereços de dev do Project OTG: início. Não edite aqui; mude pelo painel.\n'
  t.after(fake.close)
  fake.tool('caddy', 'HOME="$STATE" XDG_DATA_HOME="$STATE" XDG_CONFIG_HOME="$STATE" exec ' + HERE + ' "$@"')
  fake.put(file, before)
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 0)
  const written = fake.get(file)!
  assert.equal(fake.get(file + '.otg-antes'), before)
  const last = written.lastIndexOf(BEGIN)
  for (const [name, text] of [['sem o primeiro fim', written.replace(END, '')], ['sem o primeiro início', written.replace(BEGIN, '')], ['sem o último fim', written.slice(0, written.lastIndexOf(END))], ['um bloco só, com os sites no meio', (written.slice(0, last) + written.slice(last + BEGIN.length)).replace(END, '')], ['um site posto dentro', written.replace(END, 'novo.exemplo.test {\n\trespond novo\n}\n' + END)]] as const) {
    fake.put(file, text)
    for (const verb of [['on', ZONE, '18471'], ['off']]) { const said = fake.admin(['dev-site', ...verb]); assert.deepEqual([said.code, fake.get(file) === text], [1, true], name); assert.match(said.err, /Nada mudou/) }
  }

  // Also when it is in a file that this one brings in.
  const demand = 'https://clientes.exemplo.test {\n\ttls {\n\t\ton_demand\n\t}\n\trespond cliente\n}\n'
  fake.put('etc/caddy/clientes.caddy', demand)
  for (const text of [before + demand, before + 'import clientes.caddy\n']) {
    fake.put(file, text)
    const said = fake.admin(['dev-site', 'on', ZONE, '18470'])
    assert.deepEqual([said.code, fake.get(file) === text, existsSync(join(fake.root, file + '.otg-novo'))], [3, true, false], said.err)
    assert.match(said.err, /deixariam de ganhar certificado/)
  }
  // Whoever takes care of the machine already decided, and wrote the question there.
  fake.put(file, globalFor(18_470) + '\n' + demand)
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 0)
})

test('um bloco global que já existe não é alterado: só serve se já pergunta ao porteiro', SKIP, t => {
  const fake = fakeSystem(), file = 'etc/caddy/Caddyfile', mine = '{\n\temail ana@exemplo.test\n}\n:8099 {\n\trespond oi\n}\n'
  t.after(fake.close)
  fake.tool('caddy', 'HOME="$STATE" XDG_DATA_HOME="$STATE" XDG_CONFIG_HOME="$STATE" exec ' + HERE + ' "$@"')
  fake.put(file, mine)
  const refused = fake.admin(['dev-site', 'on', ZONE, '18470'])
  assert.deepEqual([refused.code, fake.get(file)], [3, mine])
  assert.match(refused.err, /on_demand_tls \{ ask http:\/\/127\.0\.0\.1:18470\/ask \}/)
  const ready = '{\n\temail ana@exemplo.test\n\ton_demand_tls {\n\t\task http://127.0.0.1:18470/ask\n\t}\n}\n:8099 {\n\trespond oi\n}\n'
  fake.put(file, ready)
  assert.equal(fake.admin(['dev-site', 'on', ZONE, '18470']).code, 0)
  assert.ok(fake.get(file)!.startsWith(ready) && fake.get(file)!.includes(siteFor(ZONE, 18_470)))
})

test('preparar pelo painel: com o ajudante, à mão e sem servidor web, e só vale quando o servidor web chega', SKIP, async t => {
  const world = devWorld(t), { site } = world.control, ran: string[][] = [], steps: string[] = [], kept = { ...siteTiming }
  let missing: Text | undefined, units: Unit[] = [{ id: 'system:caddy.service', name: 'caddy', state: 'running', ports: [{ port: '443/tcp' }] } as unknown as Unit]
  t.after(() => { Object.assign(siteTiming, kept) })
  world.program('ajudante', '#!/bin/sh\necho "$@" >>"' + world.root + '/ajudante"\n')
  world.context.services.helper = { missing: async () => missing, command: (...args: string[]) => { ran.push(args); return { file: join(world.bin, 'ajudante'), args } } } as unknown as HelperControl
  world.context.services.units = { list: async () => units, get: async () => undefined }
  const task = { id: 't', signal: new AbortController().signal, step: (index: number, state: string) => { steps.push(index + ' ' + state) }, output() {}, ask: async () => undefined, clean: (text: string) => text, firm: <T>(work: () => Promise<T>) => work(), turn: <T>(work: () => Promise<T>) => work(), others: () => [] } as unknown as OpHandle
  const plan = (on = true) => devSite.plan({ zone: ZONE, on }, world.context, person('admin')), run = (on = true) => devSite.run({ zone: ZONE, on }, {}, task, world.context, person('admin'))
  for (const params of [{}, { zone: ZONE }, { zone: 'exemplo', on: true }, { zone: 'a b.c', on: true }, { zone: ZONE, on: 1 }, { zone: ZONE, on: true, porta: 1 }]) assert.throws(() => devSite.validate(params), /inválido/)

  const shown = await plan()
  assert.deepEqual([shown.blocked, shown.commands, world.log('ajudante')], [undefined, [join(world.bin, 'ajudante') + ' dev-site on ' + ZONE + ' 18470'], ''])
  // A site of the owner that would lose its certificates is told in the preview.
  const root = places.root
  places.root = join(world.root, 'sistema')
  mkdirSync(join(places.root, 'etc/caddy'), { recursive: true })
  writeFileSync(join(places.root, 'etc/caddy/Caddyfile'), siteFor(ZONE, 18_470).replace(/^/, '# Endereços de dev do Project OTG: início. x\n') + '\n# Endereços de dev do Project OTG: fim.\n')
  const calm = await plan()
  writeFileSync(join(places.root, 'etc/caddy/Caddyfile'), 'a.exemplo.test {\n\ttls {\n\t\ton_demand\n\t}\n}\n')
  const shares = await plan()
  places.root = root
  assert.deepEqual([calm.blocked, /deixariam de ganhar certificado/.test(shares.blocked!.text)], [undefined, true])
  // Nobody answers yet: it is written, but it does not count as ready.
  Object.assign(siteTiming, { againMs: 20, port: 1 })
  await assert.rejects(run(), /não chegou ao OTG/)
  const { zone } = await world.list()
  assert.deepEqual([zone!.name, zone!.ready, world.log('ajudante').startsWith('dev-site on ' + ZONE)], [ZONE, false, true])

  // By hand, in a container or in Nginx: what to paste, and only the check runs.
  const gate = site.port()!
  units = [{ ...units[0]!, id: 'docker:caddy' }]
  const container = await plan()
  assert.deepEqual([container.blocked, container.commands.join('\n').includes(siteFor(ZONE, gate)), container.commands.join('\n').includes(globalFor(gate))], [undefined, true, true])
  units = [{ ...units[0]!, id: 'system:nginx.service', name: 'nginx' }]
  assert.match((await plan()).commands[0]!, /server_name \*\.dev\.exemplo\.test;/)
  units = [{ ...units[0]!, id: 'system:caddy.service', name: 'caddy' }]
  missing = { text: 'Falta o ajudante com root.' }
  assert.ok((await plan()).effects.notes.some(({ text }) => text === missing!.text))

  // The same block in a Caddy of this test, that signs by itself: the certificate on demand asks the door first.
  let web = 18_495
  while (!await free(web)) web++
  const folder = join(world.root, 'caddy')
  mkdirSync(folder)
  writeFileSync(join(folder, 'Caddyfile'), globalFor(gate).replace('{\n', '{\n\tadmin off\n\tdefault_bind 127.0.0.1\n\thttp_port ' + (web + 100) + '\n\thttps_port ' + web + '\n\tauto_https disable_redirects\n\tlocal_certs\n\tskip_install_trust\n\tstorage file_system ' + folder + '/dados\n') + '\n' + siteFor(ZONE, gate) + '\n')
  let log = ''
  const caddy = spawn(HERE as string, ['run', '--config', join(folder, 'Caddyfile')], { cwd: folder, env: { PATH: '/usr/bin:/bin', HOME: folder }, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [caddy.stdout, caddy.stderr]) stream.setEncoding('utf8').on('data', (text: string) => { log += text })
  t.after(() => { caddy.kill('SIGKILL') })
  siteTiming.port = web; siteTiming.againMs = 200
  await until(async () => { if (caddy.exitCode !== null) throw new Error(log); return !await free(web) })
  steps.length = 0
  await run()
  assert.deepEqual([(await world.list()).zone, steps], [{ name: ZONE, ready: true }, ['0 running', '0 done', '1 running', '1 done']])
  const visit = (name: string) => new Promise<number>(done => { get({ host: '127.0.0.1', port: web, servername: name, headers: { host: name }, rejectUnauthorized: false, agent: false }, reply => { reply.resume(); done(reply.statusCode!) }).once('error', () => done(0)) })
  const { id } = await world.make()
  await world.act({ action: 'share', id, access: 'public' }); await world.up(id); await world.reach(id, 'running')
  assert.deepEqual([await visit('loja.' + ZONE), await visit('outro.' + ZONE)], [200, 0])

  await run(false)
  assert.equal((await world.list()).zone, undefined)
  assert.equal((await world.one(id)).state, 'running')
})
