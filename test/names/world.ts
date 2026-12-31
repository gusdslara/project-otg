import pg from 'pg'
import type { NamesPlan, NamesPlanInput, NamesReport } from '../../shared/dev.ts'
import { cloudClock } from '../../src/cloud/caller.ts'
import type { Data, Reply } from '../../src/common.ts'
import { createKanban } from '../../src/kanban/index.ts'
import { bookTiming } from '../../src/names/book.ts'
import { withNames } from '../../src/names/index.ts'
import type { NamesLink } from '../../src/names/service.ts'
import type { RelayContext } from '../../src/relay-modules.ts'
import { folder, world } from '../access/world.ts'
import { fakeCloud, KEYS } from '../cloud/fake.ts'
import { database } from '../kanban/support.ts'

export const IP = '203.0.113.20', ZONE = 'exemplo.com'
bookTiming.againMs = 5
// The limit of the provider is of a minute, which here passes at once.
let at = 0
Object.assign(cloudClock, { now: () => at += 5000, sleep: async () => {} })

/** The relay with the board, the names and a false Hostinger. key: where the key of the DNS is. */
export async function namesWorld({ key = 'account', publishAddress, projects = ['Loja'] }: { key?: 'account' | 'json' | 'none'; publishAddress?: string; projects?: string[] } = {}) {
  const cloud = await fakeCloud([{ provider: 'hostinger' }]), restore = cloud.use(), dir = folder(), url = await database(), pool = new pg.Pool({ connectionString: url, max: 6 })
  pool.on('error', () => {})
  const link: NamesLink = { ...(key === 'json' ? { token: KEYS.hostinger.token } : {}), ...(publishAddress ? { publishAddress } : {}) }, errors: unknown[] = []
  const kanban = await createKanban({ databaseUrl: url, names: () => link.port?.(), askName: input => link.ask?.(input), domains: (machine, ask) => link.domains?.(machine, ask), addressByAi: (project, mode, by) => link.settle!(project, mode, by), onError: error => { errors.push(error) } })
  link.kanban = () => kanban
  let context!: RelayContext
  const a = await world({ databaseUrl: url, options: { kanban, database: pool, stateDir: dir.path, modules: [withNames(link), given => { context = given; return {} }] } })
  for (const open of a.relay.opening) await open()
  const owner = await a.login()
  await a.elevate(owner)
  const send = (method: string, path: string, body?: Data, token = owner) => a.call(method, '/v1/' + path, method === 'GET' ? undefined : body ?? {}, token)
  if (key === 'account') { const made = await send('POST', 'cloud/accounts', { provider: 'hostinger', name: 'Conta', secret: { ...KEYS.hostinger } }); if (made.status !== 201) throw new Error(JSON.stringify(made.body)) }
  /** What the machine says of itself at each call, as a v3 host does. */
  const hello = (pc = 'casa', ip: string | undefined = IP) => a.poll(pc, { protocol: 3, name: pc === 'casa' ? 'vps-dev' : 'vps-deploy', info: { id: pc, name: pc === 'casa' ? 'vps-dev' : 'vps-deploy', role: 'dev' }, projects: [], alerts: [], ...(ip ? { cloud: { provider: 'hostinger', publicIps: [ip] } } : {}) })
  await hello()
  const machine = (action: string, body: Data = {}, pc = 'casa'): Promise<Reply> => a.call('POST', '/host/' + pc + '/kanban/' + action, body, 'pc-' + pc)
  const register = async (names: string[], pc = 'casa') => {
    const { body } = await machine('register', { projects: names.map(name => ({ path: '/srv/' + name.toLowerCase(), name })), agents: { claude: { coder: true, reviewer: true } } }, pc)
    for (const project of body.projects) await send('PATCH', 'kanban/projects/' + project.id, { enabled: true, autoStart: true, testCommand: 'true' })
    return names.map(name => (body.projects as Data[]).find(project => project.name === name)!)
  }
  const board = await register(projects)
  const writes = () => cloud.requests.filter(({ path, method }) => path.startsWith('/api/dns/') && method !== 'GET' && !path.endsWith('/validate'))
  const plan = async (input: NamesPlanInput, token = owner) => { const answer = await send('POST', 'names/plan', input as unknown as Data, token); if (answer.status !== 200) throw new Error(answer.status + ' ' + answer.body.error); return answer.body as unknown as NamesPlan }
  return {
    ...a, cloud, link, kanban, owner, send, hello, machine, register, board, writes, plan, dir, url, get context() { return context },
    zone: (zone = ZONE) => cloud.zones.get(zone)!, put: (row: { name: string; type: string; values: (string | { content: string; is_disabled: boolean })[] }, zone = ZONE) => cloud.zones.get(zone)!.push({ name: row.name, type: row.type, ttl: 300, records: row.values.map(value => typeof value === 'string' ? { content: value, is_disabled: false } : value) }),
    values: (name: string, type = 'A', zone = ZONE): string[] => cloud.zones.get(zone)!.find(row => row.name === name && row.type === type)?.records.map((item: Data) => item.content) ?? [],
    run: (plan: NamesPlan, more: Data = {}, token = owner) => send('POST', 'names/run', { plan: plan.id, ...more }, token),
    async report(zone?: string) { return (await a.call('GET', '/v1/names', undefined, owner, zone ? { query: { zone } } : {})).body as unknown as NamesReport },
    async make(input: NamesPlanInput) { const shown = await plan(input), answer = await send('POST', 'names/run', { plan: shown.id, ...(shown.confirm ? { confirm: shown.confirm } : {}) }); if (answer.status !== 200) throw new Error(answer.status + ' ' + answer.body.error); return answer.body as unknown as NamesReport },
    /** A card at work in this machine, with the reservation of now. */
    async card(project: Data = board[0]!, pc = 'casa') {
      const { body } = await send('POST', 'kanban/cards', { title: 'Mostrar a loja', project: project.id, column: 'todo' })
      if (body.error) throw new Error(body.error)
      const claimed = await machine('claim', { held: [], capacity: 5 }, pc), job = claimed.body.jobs.find((item: Data) => item.card.id === body.card.id)
      if (!job) throw new Error('não pegou o card: ' + JSON.stringify(claimed.body))
      await machine('report', { card: body.card.id, fence: job.fence, stage: 'coding' }, pc)
      return { id: body.card.id as string, number: body.card.number as number, fence: job.fence as number }
    },
    ask: (card: { id: string; fence: number }, label: string, more: Data = {}, pc = 'casa') => machine('address', { card: card.id, fence: card.fence, label, reason: 'O dono pediu para ver no celular', ...more }, pc),
    async read(card: { id: string }) { return (await send('GET', 'kanban/cards/' + card.id)).body as Data },
    /** The card stops and lets the reservation go, as the engine does after a question. */
    async stop(card: { id: string; fence: number }) { await machine('report', { card: card.id, fence: card.fence, flag: 'needs_you', hold: 'question', waiting: 'question', flagReason: 'Posso criar o endereço?', release: true }) },
    async again(card: { id: string }) { const { body } = await machine('claim', { held: [], capacity: 5 }), job = body.jobs.find((item: Data) => item.card.id === card.id); return { ...card, fence: job?.fence as number, comments: job?.comments as Data[] } },
    async close() { await a.close(); await kanban.close(); await pool.end(); restore(); await cloud.close(); dir.remove(); if (errors.length) throw errors[0] },
  }
}
