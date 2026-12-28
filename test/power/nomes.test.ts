import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { cloudClock } from '../../src/cloud/caller.ts'
import type { Data } from '../../src/common.ts'
import { KEYS } from '../cloud/fake.ts'
import { fastPower, puppet, relayIn } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { IP, namesWorld, ZONE } from '../names/world.ts'

await startPostgres()
const clock = fastPower(), home = relayIn()
// The limit of the account has its own test. Here each call is of another moment.
let at = 0
Object.assign(cloudClock, { now: () => at += 5000, sleep: async () => {} })
after(async () => { clock.restore(); home(); await stopCluster() })

test('uma conta da Hostinger liga a máquina e escreve no DNS: o nome do caderno segue o IP novo, só com a máquina marcada', { skip }, async () => {
  const a = await namesWorld(), casa = puppet(a, 'casa', { name: 'vps-dev' }), outro = puppet(a, 'outro', { name: 'vps-deploy', role: 'deploy' })
  try {
    const must = async (method: string, path: string, body?: Data) => { const answer = await a.send(method, path, body); if (answer.status >= 400) throw new Error(path + ': ' + JSON.stringify(answer.body)); return answer.body }
    casa.state.cloud = { provider: 'hostinger', publicIps: [IP] }
    await casa.on(); await outro.on()
    await until(async () => (await a.send('GET', 'machines')).body.items.filter((item: Data) => item.state === 'online').length === 2, 'as máquinas chamarem')
    const vm = a.cloud.add({ provider: 'hostinger', name: 'dev-1', ips: [IP], fixedIp: false, power: { on: () => casa.on(), off: () => casa.off() } }), account = (await a.send('GET', 'cloud/accounts')).body.items[0].id
    await must('POST', 'machines/outro/cloud', { action: 'relay', here: true, confirm: 'vps-deploy' })
    await must('POST', 'machines/casa/cloud', { action: 'link', account, ref: vm.id, uid: vm.id })
    await a.make({ action: 'create', name: 'loja', zone: ZONE, machine: 'casa' })
    const power = async () => (await must('GET', 'machines/casa/power')) as Data
    const ended = () => until(async () => { const { power: now, actions } = await power(); return !now.flow && actions[0] && actions[0].state !== 'running' && actions[0] }, 'a ação terminar', 40_000) as Promise<Data>
    async function cycle() {
      const plan = await must('POST', 'machines/casa/power/plan', { action: 'stop' })
      await must('POST', 'machines/casa/power/run', { plan: plan.id, when: 'now', ...(plan.confirm ? { confirm: plan.confirm } : {}) })
      assert.equal((await ended()).state, 'done')
      casa.state.cloud = undefined
      await must('POST', 'machines/casa/power/start', {})
      assert.equal((await ended()).state, 'done')
      return vm.ips[0]!
    }
    const first = await cycle()
    assert.notEqual(first, IP)
    assert.deepEqual(a.values('loja'), [IP], 'sem a marca, o nome fica e a pessoa é avisada')
    await a.make({ action: 'auto', machine: 'casa', on: true })
    const second = await cycle()
    assert.notEqual(second, first)
    await until(() => a.values('loja')[0] === second, 'o nome seguir o IP')
    assert.deepEqual(a.values('loja'), [second])
    // The two packages call with the same account, by the same way out.
    const { requests } = a.cloud, of = (part: string) => requests.filter(({ path }) => path.startsWith(part)).length
    assert.ok(of('/api/vps/') > 2 && of('/api/dns/') > 2)
    assert.equal((await a.send('GET', 'cloud/accounts')).body.items.length, 1)
    assert.ok(!JSON.stringify(await a.lines()).includes(KEYS.hostinger.token))
  } finally { casa.end(); outro.end(); await a.close() }
})
