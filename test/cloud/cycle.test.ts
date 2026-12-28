import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { cards, linux } from '../continuity/world.ts'
import { database, kanban, skip, startPostgres, stopCluster, temporary, until } from '../kanban/support.ts'
import { PASSWORD, webPassword } from '../people.ts'
import { speakAzure } from './azure-fake.ts'
import { behind, fakeCloud, KEYS, secretsOf } from './fake.ts'
import { speakGoogle } from './google-fake.ts'
import { written } from './support.ts'

/** How each provider calls the same three things. */
const PROVIDERS = {
  'aws-ec2': { region: 'sa-east-1', secret: { ...KEYS.aws, regions: 'sa-east-1' }, ref: (id: string) => 'sa-east-1/' + id, stop: /StopInstances$/, start: /StartInstances$/ },
  azure: { region: 'brazilsouth', secret: KEYS.azure, ref: () => 'rg-otg/dev-1', stop: /^POST .*\/deallocate$/, start: /^POST .*\/start$/ },
  google: { region: 'southamerica-east1-b', secret: KEYS.google, ref: () => 'exemplo-projeto/southamerica-east1-b/dev-1', stop: /^POST .*\/stop$/, start: /^POST .*\/start$/ },
} as const

await startPostgres()
after(async () => { await stopCluster() })

// The relay, the host and the database are the real ones, each in its process. Only the provider and the programs of the AIs pretend.
async function world() {
  const cloud = await fakeCloud(), folder = temporary('nuvem'), databaseUrl = await database(), board = await kanban({ databaseUrl })
  // The relay is in another machine, and calls the false cloud.
  writeFileSync(join(folder, 'inicio'), randomUUID() + '\n')
  const w = await cards(board, databaseUrl, { relay: { config: { webPassword }, env: { OTG_BOOT_ID_FILE: join(folder, 'inicio'), NODE_OPTIONS: '--import ' + cloud.preload(join(folder, 'nuvem.mjs')) } } })
  let token = ''
  async function send(method: string, path: string, body?: Data): Promise<Data> {
    const answer = await fetch('http://127.0.0.1:' + w.relayPort + '/' + path, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: answer.status, ...await answer.json() as Data }
  }
  async function must(method: string, path: string, body?: Data) { const answer = await send(method, path, body); if (answer.status >= 400) throw new Error(path + ': ' + JSON.stringify(answer)); return answer }
  async function enter() { ({ token } = await must('POST', 'v1/login', { password: PASSWORD })); await must('POST', 'v1/elevate', { password: PASSWORD }) }
  const power = () => must('GET', 'v1/machines/casa/power').catch(() => undefined)
  return { ...w, cloud, board, databaseUrl, must, send, enter, power, host: (method: string, path: string, body?: Data) => must(method, 'pc/casa/v1/' + path, body),
    /** The last one, once it ended. */
    ended: (action: string) => until(async () => { const last = (await power())?.actions.find((item: Data) => item.action === action); await wait(200); return last && last.state !== 'running' && last }, action + ' terminar', 150_000) as Promise<Data>,
    async close() { await w.close(); await board.service.close(); await cloud.close(); rmSync(folder, { recursive: true, force: true }) } }
}

describe('parar e ligar com trabalho no meio, com relay, host e banco de verdade', { concurrency: 2, skip: skip || linux }, () => {
  for (const [name, { role, falls, provider = 'aws-ec2' }] of Object.entries<{ role: string; falls: boolean; provider?: keyof typeof PROVIDERS }>({
    'máquina de desenvolvimento': { role: 'dev', falls: false }, 'máquina de produção, e o relay morto no meio da parada': { role: 'deploy', falls: true },
    'Azure, com o relay morto no meio da parada': { role: 'dev', falls: true, provider: 'azure' }, 'Google, com o relay morto no meio da parada': { role: 'dev', falls: true, provider: 'google' },
  })) test(name, async () => {
    const w = await world(), there = PROVIDERS[provider]
    try {
      w.hold('programador')
      await w.start()
      const card = await w.create()
      await w.enter()
      await until(() => w.heard().some(item => item.who === 'programador'), 'o card programar', 60_000)
      const { session } = await w.host('POST', 'start', { project: 'app', agent: 'claude', text: 'um trabalho longo' })
      await until(async () => (await w.host('GET', 'sessions/' + session.id + '?full=1')).draft === 'Comecei o trabalho.', 'o turno começar', 60_000)
      await w.host('POST', 'message', { session: session.id, text: 'Mensagem DA-FILA' })
      await wait(1200)

      speakAzure(w.cloud)
      speakGoogle(w.cloud)
      const vm = w.cloud.add({ provider, name: 'dev-1', region: there.region, ips: ['203.0.113.10'], power: behind(w) })
      const { account } = await w.must('POST', 'v1/cloud/accounts', { provider, name: 'Conta', secret: there.secret })
      await w.must('POST', 'v1/machines/casa/cloud', { action: 'relay', here: false, confirm: 'Casa' })
      await w.must('POST', 'v1/machines/casa/cloud', { action: 'link', account: account.id, ref: there.ref(vm.id), uid: vm.id, role, confirm: 'Casa' })

      let plan = await w.must('POST', 'v1/machines/casa/power/plan', { action: 'stop' })
      assert.equal(plan.blocked, undefined, JSON.stringify(plan.blocked))
      // The programs, the people and what could not be read are the ones of the machine where this test runs, which the real host sees as well.
      assert.deepEqual([plan.confirm, plan.busy.map((item: Data) => item.kind).filter((kind: string) => !['process', 'ssh', 'terminal', 'agent', 'dev', 'person', 'unknown'].includes(kind)).sort()], ['Casa', ['card', 'session']])
      if (falls) w.cloud.settings.held = true
      assert.equal((await w.send('POST', 'v1/machines/casa/power/run', { plan: plan.id, when: 'now', confirm: 'casa' })).status, 400)
      // Another program of this machine may begin between the two, and then the answer is the plan again.
      await until(async () => { const { status, plan: next, error } = await w.send('POST', 'v1/machines/casa/power/run', { plan: plan.id, when: 'now', confirm: 'Casa' }); if (status !== 202 && !next) throw new Error(error); plan = next; return status === 202 }, 'o pedido ser aceito', 60_000)
      if (falls) {
        await until(() => w.cloud.sent(there.stop) === 1, 'o pedido chegar ao provedor', 60_000)
        await w.relayFalls()
        await until(async () => (await w.power())?.power.flow?.action === 'stop', 'a linha continuar', 60_000)
        w.cloud.settings.held = false
      }
      const stopped = await w.ended('stop')
      assert.deepEqual([stopped.state, stopped.by.kind, vm.state, w.cloud.sent(there.stop), w.working().length], ['done', 'person', 'stopped', 1, 0])
      const { power } = (await w.power())!
      assert.deepEqual([power.state, power.stoppedBy.kind, power.can.start.ready], ['stopped', 'person', true])

      w.release('programador')
      await w.must('POST', 'v1/machines/casa/power/start', {})
      const started = await w.ended('start')
      assert.deepEqual([started.state, vm.state, w.cloud.sent(there.start)], ['done', 'running', 1])

      // The conversation goes on, the message that waited arrives once, and the card ends with one PR.
      const talk = () => w.heard().filter(item => item.who === 'conversa')
      await until(() => talk().some(item => /DA-FILA/.test(item.text)), 'a fila chegar', 120_000)
      assert.match(talk()[1]!.text, /reiniciou no meio do turno anterior/)
      const done = await w.settled(card)
      assert.deepEqual([done.column, done.flag, w.github().prs.length, w.github().merges], ['delivered', null, 1, 1], w.log())
      assert.equal(talk().filter(item => /DA-FILA/.test(item.text)).length, 1)
      const kept = await written(w.databaseUrl) + JSON.stringify(await w.power()) + w.lines('relay.log').join('\n') + w.lines('host.log').join('\n')
      for (const secret of secretsOf()) assert.ok(!kept.includes(secret))
    } catch (error) {
      if (error instanceof Error) error.message += '\nRelay: ' + w.lines('relay.log').slice(-15).join('\n') + '\nHost: ' + w.log().slice(-1500)
      throw error
    } finally { await w.close() }
  })
})
