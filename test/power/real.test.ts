import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { behind, fakeCloud, KEYS } from '../cloud/fake.ts'
import { cards, linux } from '../continuity/world.ts'
import { database, kanban, skip, startPostgres, stopCluster, temporary, until } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'

await startPostgres()
after(async () => { await stopCluster() })
const MIN = 60_000, ZONE = 'exemplo.com', IP = '203.0.113.10'
const module = (path: string) => JSON.stringify(new URL('../../src/' + path, import.meta.url).href)

/** The clock of the rule, in the relay, which goes ahead when the test says so. The rounds are of the real one, and quick. */
const RELAY = (file: string) => 'import { readFileSync } from "node:fs"\nimport { performance } from "node:perf_hooks"\nimport { ruleClock, ruleTiming } from ' + module('power/cycle.ts') + '\nimport { wakeTiming } from ' + module('power/wake.ts') + '\n'
  + 'const passed = () => Number(readFileSync(' + JSON.stringify(file) + ', "utf8")) || 0\nObject.assign(ruleClock, { now: () => Date.now() + passed(), steady: () => performance.now() + passed() })\nObject.assign(ruleTiming, { tickMs: 300, watchMs: 50, actedMs: 1000 })\nwakeTiming.tickMs = 300\n'
/** The host has the same clock, so that who used the panel a moment ago is far away too, and this computer has only the programs of this world: here other people work. */
const HOST = (file: string, home: string) => '\nimport fs from "node:fs"\nimport { unitPlaces } from ' + module('dev/units.ts') + '\nimport { performance } from "node:perf_hooks"\nimport { syncBuiltinESMExports } from "node:module"\n'
  + 'if (process.argv.includes("host")) {\n  unitPlaces.system = "/nao-ha"\n  process.env.DOCKER_HOST = "unix:///nao-ha"\n  const now = Date.now, list = fs.readdirSync, read = fs.readFileSync\n  let seen = -Infinity, passed = 0\n'
  + '  Date.now = () => { if (performance.now() - seen > 100) { seen = performance.now(); try { passed = Number(read(' + JSON.stringify(file) + ', "utf8")) || 0 } catch {} } return now() + passed }\n'
  + '  const ours = pid => { try { return read("/proc/" + pid + "/environ", "utf8").split("\\0").includes(' + JSON.stringify('HOME=' + home) + ') } catch { return false } }\n'
  + '  fs.readdirSync = (path, ...rest) => path === "/proc" ? list(path, ...rest).filter(name => !/^\\d+$/.test(name) || ours(name)) : list(path, ...rest)\n  syncBuiltinESMExports()\n}\n'
const SITE = 'import { createServer } from "node:http"\nimport { appendFileSync } from "node:fs"\nappendFileSync(process.env.HOME + "/partidas", "1\\n")\ncreateServer((_, reply) => reply.end("oi")).listen(Number(process.env.PORT), "127.0.0.1")\n'

// The relay, the host and the database are the real ones, each in its process. The provider, the DNS, the programs of the AIs and the clock pretend.
test('dois agentes terminam, passa o tempo, vem o aviso, a máquina para; alguém pede uma conversa, ela liga e a conversa começa uma vez só', { skip: skip || linux, timeout: 400_000 }, async () => {
  const cloud = await fakeCloud(), folder = temporary('parada'), databaseUrl = await database(), board = await kanban({ databaseUrl }), time = join(folder, 'passou')
  writeFileSync(join(folder, 'inicio'), randomUUID() + '\n'); writeFileSync(time, '0'); writeFileSync(join(folder, 'relogio.mjs'), RELAY(time))
  const w = await cards(board, databaseUrl, { relay: { config: { webPassword }, env: { OTG_BOOT_ID_FILE: join(folder, 'inicio'), NODE_OPTIONS: '--import ' + cloud.preload(join(folder, 'nuvem.mjs')) + ' --import ' + join(folder, 'relogio.mjs') } } })
  try {
    const sdk = join(w.path, 'sdk.mjs')
    writeFileSync(sdk, readFileSync(sdk, 'utf8') + HOST(time, w.path))
    // Nobody is inside, and nothing asks for the machine to stay on.
    writeFileSync(join(w.bin, 'loginctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 }); writeFileSync(join(w.bin, 'systemd-inhibit'), '#!/bin/sh\necho "[]"\n', { mode: 0o755 })
    for (const name of ['crontab', 'podman']) writeFileSync(join(w.bin, name), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    writeFileSync(join(w.project, 'site.mjs'), SITE)
    let token = '', passed = 0
    async function send(method: string, path: string, body?: Data): Promise<Data> {
      const answer = await fetch('http://127.0.0.1:' + w.relayPort + '/' + path, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: answer.status, ...await answer.json() as Data }
    }
    const must = async (method: string, path: string, body?: Data) => { const answer = await send(method, path, body); if (answer.status >= 400) throw new Error(path + ': ' + JSON.stringify(answer)); return answer }
    const host = (method: string, path: string, body?: Data) => must(method, 'pc/casa/v1/' + path, body), power = () => must('GET', 'v1/machines/casa/power')
    const ended = (action: string, before = 0) => until(async () => { const last = (await power().catch(() => undefined))?.actions[0]; await wait(200); return last?.action === action && last.state !== 'running' && last.at > before && last }, action + ' terminar', 150_000) as Promise<Data>
    const phase = (wanted: string) => until(async () => { const now = (await power()).power; await wait(100); return now.idle?.phase === wanted && now }, 'a fase ' + wanted, 60_000).catch(async error => { throw new Error(error.message + ' ' + JSON.stringify((await power()).power) + JSON.stringify((await power()).busy)) }) as Promise<Data>
    const pass = (minutes: number) => writeFileSync(time, String(passed += minutes * MIN))
    const partidas = () => w.lines('partidas').length, sent = (name: 'Stop' | 'Start') => cloud.sent(new RegExp(name + 'Instances$'))

    await w.start()
    ;({ token } = await must('POST', 'v1/login', { password: PASSWORD }))
    await must('POST', 'v1/elevate', { password: PASSWORD })
    const vm = cloud.add({ provider: 'aws-ec2', name: 'dev-1', region: 'sa-east-1', ips: [IP], fixedIp: false, power: behind(w) })
    const { account } = await must('POST', 'v1/cloud/accounts', { provider: 'aws-ec2', name: 'Conta', secret: { ...KEYS.aws, regions: 'sa-east-1' } })
    await must('POST', 'v1/cloud/accounts', { provider: 'hostinger', name: 'Nomes', secret: { ...KEYS.hostinger } })
    await must('POST', 'v1/machines/casa/cloud', { action: 'relay', here: false, confirm: 'Casa' })
    await must('POST', 'v1/machines/casa/cloud', { action: 'link', account: account.id, ref: 'sa-east-1/' + vm.id, uid: vm.id, role: 'dev', confirm: 'Casa' })
    // The name of the dev in the book, marked to follow the address.
    for (const input of [{ action: 'create', name: 'dev-app', zone: ZONE, machine: 'casa' }, { action: 'auto', machine: 'casa', on: true }]) { const plan = await must('POST', 'v1/names/plan', input); await must('POST', 'v1/names/run', { plan: plan.id, ...(plan.confirm ? { confirm: plan.confirm } : {}) }) }
    const name = () => cloud.zones.get(ZONE)!.find(row => row.name === 'dev-app' && row.type === 'A')?.records[0]?.content
    assert.equal(name(), IP)
    const { server } = await host('POST', 'dev', { action: 'configure', project: 'app', name: 'web', command: [process.execPath, 'site.mjs'], policy: 'always' })
    assert.ok(server, 'o servidor de desenvolvimento')
    await until(() => partidas() === 1, 'o servidor de desenvolvimento abrir', 30_000)

    // Once by hand, so that there is a proof that the key turns it on.
    const plan = await must('POST', 'v1/machines/casa/power/plan', { action: 'stop' })
    await must('POST', 'v1/machines/casa/power/run', { plan: plan.id, when: 'now', confirm: plan.confirm })
    await ended('stop')
    await must('POST', 'v1/machines/casa/power/start', {})
    assert.equal((await ended('start')).state, 'done')
    await until(() => partidas() === 2, 'o servidor “sempre” voltar', 60_000)
    const first = vm.ips[0]!
    assert.notEqual(first, IP)
    await until(() => name() === first, 'o nome seguir o IP', 30_000)

    await must('PATCH', 'v1/machines/casa/power', { mode: 'idle', zone: 'UTC' })
    const { rule } = await must('PATCH', 'v1/machines/casa/power', { observe: false })
    assert.deepEqual([rule.mode, rule.afterMin, rule.warnMin, rule.observing], ['idle', 60, 10, undefined])
    // Two agents work for three hours: it does not stop.
    w.hold('volta')
    for (const agent of ['claude', 'antigravity']) await host('POST', 'start', { project: 'app', agent, text: 'reiniciou: trabalho de ' + agent })
    await until(() => w.heard().filter(item => /trabalho de/.test(item.text)).length === 2, 'os dois começarem', 60_000)
    pass(180)
    await wait(1500)
    assert.deepEqual([(await phase('busy')).state, sent('Stop')], ['running', 1])
    w.release('volta')
    await phase('idle')
    const before = Date.now()
    pass(76)
    const warned = await phase('warning')
    assert.ok(warned.idle.until > Date.now() + passed && sent('Stop') === 1)
    // Step by step: a relay that did not look for a minute begins the warning again.
    for (let left = 11 * 60; left > 0; left -= 40) { pass(40 / 60); await wait(700) }
    const stopped = await ended('stop', before)
    assert.deepEqual([stopped.state, stopped.by.kind, vm.state, sent('Stop'), w.working().length], ['done', 'idle', 'stopped', 2, 0])

    // With no process of it left, the panel goes on.
    const off = (await must('GET', 'v1/machines')).items.find((item: Data) => item.id === 'casa'), last = await must('GET', 'v1/machines/casa/last')
    assert.deepEqual([off.power.state, off.power.stoppedBy.kind, last.sessions.length], ['stopped', 'idle', 2])
    assert.equal((await must('GET', 'v1/machines/casa/history?series=ram&range=24h')).series, 'ram')
    assert.equal((await must('GET', 'v1/kanban/projects')).projects.length, 1)
    assert.ok((await power()).rule)

    const call = { route: 'POST start', body: { project: 'app', agent: 'claude', text: 'Pedido GUARDADO' }, id: randomUUID() }
    const { job } = await must('POST', 'v1/machines/casa/wake', { start: true, call })
    // The same button twice is the same request.
    assert.equal((await must('POST', 'v1/machines/casa/wake', { start: true, call })).job.id, job.id)
    const done = await until(async () => { await wait(200); const found = (await must('GET', 'v1/machines/casa/wake')).items.find((item: Data) => item.id === job.id); return !['waiting', 'starting', 'delivering'].includes(found.state) && found }, 'o pedido ser entregue', 150_000) as Data
    assert.deepEqual([done.state, vm.state, sent('Start')], ['done', 'running', 2], JSON.stringify(done))
    await until(() => w.heard().some(item => /GUARDADO/.test(item.text)), 'a conversa começar', 60_000)
    await until(async () => (await host('GET', 'sessions/' + done.session + '?full=1')).session.situation !== 'working', 'a conversa terminar', 60_000)
    await until(() => partidas() === 3, 'o servidor “sempre” voltar', 60_000)
    await until(() => name() === vm.ips[0] && name() !== first, 'o nome seguir o IP', 30_000)
    await wait(1500)
    assert.equal(w.heard().filter(item => /GUARDADO/.test(item.text)).length, 1)
    assert.ok(!/Falha interna/.test(w.log()), w.log())
  } catch (error) {
    if (error instanceof Error) error.message += '\nRelay: ' + w.lines('relay.log').slice(-15).join('\n') + '\nHost: ' + w.log().slice(-1500)
    throw error
  } finally { await w.close(); await board.service.close(); await cloud.close(); rmSync(folder, { recursive: true, force: true }) }
})
