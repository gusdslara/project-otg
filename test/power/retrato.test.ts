import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { ruleTiming } from '../../src/power/cycle.ts'
import { lastTiming } from '../../src/power/last.ts'
import { addUser } from '../access/world.ts'
import { fakeCloud } from '../cloud/fake.ts'
import { fastPower, relayIn, written } from '../cloud/support.ts'
import { skip, startPostgres, stopCluster, until } from '../kanban/support.ts'
import { ruleTime, smart, type Smart } from './world.ts'

await startPostgres()
const cloud = await fakeCloud(), clock = fastPower(), time = ruleTime(), home = relayIn()
cloud.use()
after(async () => { time.restore(); clock.restore(); home(); await cloud.close(); await stopCluster() })
async function scene(work: (f: Smart) => Promise<void>, options: Parameters<typeof smart>[2] = {}) {
  const f = await smart(cloud, time, options)
  try { await work(f) } finally { cloud.settings.held = false; cloud.settings.denied.clear(); await cloud.calm(); await f.close(); cloud.machines.length = 0; ruleTiming.bootMs = 60_000 }
}
const historyOf = (f: Smart, query: Record<string, string>, token = f.owner) => f.call('GET', '/v1/machines/casa/history', undefined, token, { query })
const events = (f: Smart, body: Data) => f.call('POST', '/host/casa/events', { epoch: 'e', items: [], ...body }, 'pc-casa')
const GB = 1024 ** 3
const metrics = (at: number, cpu: number) => ({ type: 'machine.live', metrics: { at, uptimeSec: 1, cpu: { value: cpu }, load: { value: { one: 1, five: 1, fifteen: 1, cores: 4 } }, ram: { value: { used: 2 * GB, total: 8 * GB } }, swap: { value: { used: 0, total: 0 } }, disks: { value: [{ path: '/', used: 50, total: 100 }] }, net: { value: { down: 1000, up: 500 } } } })
const unit = (id: string, project: string | null, url: string) => ({ id, kind: 'container', name: id, project, ports: [], urls: [url], state: 'running', actions: [] })

describe('painel útil com a máquina parada', { skip }, () => {
  test('retrato e histórico ficam no relay, cortados pelo alcance, e sobrevivem ao reinício dele', () => scene(async f => {
    const saving = { ...lastTiming }
    Object.assign(lastTiming, { saveMs: 100 })
    try {
      await addUser(f.directory!, 'dev', { name: 'Davi', grants: [{ projects: [{ id: 'app', path: '/srv/app' }] }] })
      // The timing is read when it opens.
      await f.fall()
      const plain = f.context.ask
      f.context.ask = async (id, who, call, extras) => {
        if (id === 'casa' && call.path === '/v1/machine/units') return { status: 200, body: { items: [unit('loja', 'app', 'https://loja.exemplo.com/'), unit('SEGREDO-UNIDADE', 'outro', 'https://segredo.exemplo.com/')] } }
        if (id === 'casa' && call.path === '/v1/inventory') return { status: 200, body: { agents: [{ id: 'claude', available: true, models: [{ id: 'padrao', label: 'Padrão' }] }], projects: [{ id: 'app', name: 'App' }, { id: 'outro', name: 'SEGREDO-PROJETO' }, { id: 'sumiu', name: 'Sumiu', available: false }, { id: 'geral', name: 'Conversa geral' }], sessions: [{ id: 's1', title: 'Rodapé', project: 'app', agent: 'claude', situation: 'done', updated: 1000 }, { id: 's2', title: 'SEGREDO-DE-OUTRO', project: 'outro', agent: 'claude', situation: 'done', updated: 900 }, { id: 's3', title: 'Arquivada', project: 'app', archived: true, updated: 800 }] } }
        return plain(id, who, call, extras)
      }
      await f.casa.off()
      await until(async () => (await f.see('casa'))!.state === 'offline', 'sair do ar', 20_000)
      await f.casa.on()
      const owner = () => f.must('GET', 'machines/casa/last')
      await until(async () => (await f.send('GET', 'machines/casa/last')).body.units?.length === 2, 'guardar os serviços')
      await events(f, { items: [{ seq: 1, type: 'session', session: { id: 's4', title: 'Conversa nova', project: 'app', agent: 'claude', situation: 'working', updated: 2000, messages: ['MENSAGEM-QUE-NAO-FICA'] }, scope: { project: 'app', path: '/srv/app', owner: null } }, { seq: 2, type: 'session', session: { id: 's5', title: 'SEGREDO-GERAL', kind: 'general', project: 'geral', agent: 'claude', situation: 'done', updated: 1500 }, scope: { project: null, path: null, owner: 'outra-pessoa', general: true } }] })
      const first = Date.now() - 2 * 3_600_000
      for (const [turn, cpu] of [[0, 10], [1, 30], [2, 50]] as const) { await events(f, { live: [metrics(first + turn * 60_000, cpu)] }); await until(() => f.context.profile('casa')?.metrics?.at === first + turn * 60_000, 'a medida chegar'); await new Promise(done => setTimeout(done, 200)) }
      await until(async () => (await owner()).sessions.some((item: Data) => item.id === 's4'), 'a conversa nova entrar')

      await f.run(await f.plan())
      await until(() => f.vm.state === 'stopped', 'parar', 20_000)
      await f.ended()
      await until(async () => (await f.row("select 1 from power.last where machine = 'casa'")).length, 'guardar no banco')
      await f.fall()
      const davi = await f.enter('davi'), all = await owner(), mine = await f.must('GET', 'machines/casa/last', undefined, davi)
      assert.deepEqual(all.sessions.map((item: Data) => item.title), ['Conversa nova', 'Rodapé', 'SEGREDO-DE-OUTRO'])
      assert.deepEqual([all.role, all.sites], ['dev', ['https://loja.exemplo.com/', 'https://segredo.exemplo.com/']])
      // Enough to begin a conversation that waits for it.
      assert.deepEqual([all.projects, mine.projects, mine.agents.map((item: Data) => item.id)], [[{ id: 'app', name: 'App' }, { id: 'outro', name: 'SEGREDO-PROJETO' }], [{ id: 'app', name: 'App' }], ['claude']])
      assert.ok(all.at > 0 && all.at <= Date.now())
      assert.deepEqual([mine.sessions.map((item: Data) => item.title), mine.units.map((item: Data) => item.name), mine.sites], [['Conversa nova', 'Rodapé'], ['loja'], ['https://loja.exemplo.com/']])
      // Titles and states, closed. Never a message, and the place of each one is not of the browser.
      const kept = await written(f.url)
      for (const text of ['MENSAGEM-QUE-NAO-FICA', 'SEGREDO-GERAL', 'Conversa nova', 'loja.exemplo.com']) assert.ok(!kept.includes(text), text)
      assert.ok(!JSON.stringify([all, mine]).includes('/srv/app') && !JSON.stringify([all, mine]).includes('MENSAGEM'))

      const history = (await historyOf(f, { series: 'cpu', range: '24h' })).body, points = history.points as [number, number, number][]
      assert.deepEqual([history.series, history.limit, points.length >= 1, points.at(-1)![2], points.reduce((sum, [, avg]) => sum + avg, 0) > 0], ['cpu', 100, true, 50, true])
      assert.ok(history.marks.some(({ what }: Data) => what.text === 'Parada'))
      assert.equal((await historyOf(f, { series: 'ram', range: '7d' })).body.limit, 8 * GB)
      for (const query of [{ series: 'nada', range: '24h' }, { series: 'cpu', range: '9d' }, { series: 'cpu', range: '24h', project: 'app' }] as Record<string, string>[]) assert.equal((await historyOf(f, query)).status, 400, JSON.stringify(query))
    } finally { Object.assign(lastTiming, saving) }
  }, { proved: false }))

  test('máquina de que nada se guardou diz isso, e quem não a alcança não a lê', () => scene(async f => {
    assert.equal((await f.send('GET', 'machines/casa/last')).status, 404)
    await addUser(f.directory!, 'dev', { name: 'Eva', grants: [{ machine: 'outro' }] })
    const eva = await f.enter('eva')
    for (const path of ['machines/casa/last', 'machines/casa/wake']) assert.equal((await f.send('GET', path, undefined, eva)).status, 404, path)
    assert.equal((await historyOf(f, { series: 'cpu', range: '24h' }, eva)).status, 404)
  }, { proved: false }))
})