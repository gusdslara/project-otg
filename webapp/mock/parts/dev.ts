// Servidores de desenvolvimento e o caderno de nomes (DNS), com as respostas e as recusas do servidor.
// POST /__mock/dev {pc, change?, server?} troca o que a máquina conta, ou um servidor pelo id; /__mock/names {change} troca o caderno; /__mock/pedido {card?, reason?} faz a IA de um card pedir um endereço.
import type { Text } from '../../../shared/contract.ts'
import type { DevReport, DevServer, NameRecord, NamesPlan, NamesPlanInput, NamesReport } from '../../../shared/dev.ts'
import { Fail, type Part, type Pc, sleep, STEP, world } from '../core'
import type { Row } from '../data'
import { capsOn, mayReach, person } from './contas'
import { note, save, unflagged } from './kanban'

const HOUR = 3_600_000, DAY = 24 * HOUR, ZONE = 'exemplo.com', IPS: Record<string, string> = { casa: '203.0.113.20', vps: '203.0.113.10' }
const text = (value: string, params?: Record<string, string | number>): Text => ({ text: value, ...(params ? { params } : {}) })

// ---------- servidores ----------
type Dev = { items: DevServer[]; commands: Record<string, string[]>; zone?: DevReport['zone']; logs: Record<string, string[]> }
const server = (project: string, name: string, slug: string, port: number, change: Partial<DevServer> = {}): DevServer =>
  ({ id: 'dev-' + slug, project, name, policy: 'manual', wanted: false, state: 'stopped', url: 'https://' + slug + '.dev.' + ZONE, port, access: 'team', cwd: '/home/demo/dev/' + slug, command: ['bun', 'run', 'dev'], ...change })
function initial(pc: Pc): Dev {
  if (pc.id !== 'casa') return { items: [], commands: {}, logs: {} }
  const now = Date.now()
  return {
    zone: { name: 'dev.' + ZONE, ready: true }, commands: { 'p-loja': ['bun', 'run', 'dev'] }, logs: {},
    items: [
      server('p-otg', 'web', 'project-otg', 42_001, { policy: 'session', wanted: true, state: 'running', usedAt: now - 4 * 60_000 }),
      server('p-otg', 'api', 'project-otg-api', 42_002, { command: ['bun', 'run', '--watch', 'src/api.ts'] }),
      server('p-api', 'web', 'api-de-precos', 42_003, { policy: 'always', wanted: true, state: 'failed', error: text('O programa terminou: {{line}}', { line: 'error: Cannot find module "./rotas"' }) }),
    ],
  }
}
const devOf = (pc: Pc): Dev => pc.data.dev ??= initial(pc)
const tell = (pc: Pc) => pc.hub.publish('dev', {})
function report(pc: Pc): DevReport {
  const { items, commands, zone } = devOf(pc), can = capsOn(pc.id), sees = (project: string) => mayReach(pc.id, { project, path: pc.data.infos?.find((info: Row) => info.id === project)?.path })
  const found = can.includes('runtime.run') && can.includes('machines.view') ? Object.entries(commands).filter(([project]) => sees(project) && !items.some(item => item.project === project && !item.card)).map(([project, command]) => ({ project, name: 'web', command })) : []
  const bare = ({ cwd: _cwd, command: _command, port: _port, error: _error, card: _card, session: _session, prefix: _prefix, local: _local, needs: _needs, ...rest }: DevServer) => rest
  return { items: items.filter(item => sees(item.project)).map(item => can.includes('machines.view') ? item : bare(item)), ...(found.length ? { found } : {}), ...(zone ? { zone } : {}) }
}
/** Abrir leva um tempo: a resposta sai com "abrindo", e o evento conta quando ficou pronto. */
async function open(pc: Pc, item: DevServer) {
  Object.assign(item, { wanted: true, state: 'starting' }); delete item.error
  tell(pc)
  await sleep(STEP * 12)
  if (!item.wanted) return
  item.state = 'running'
  tell(pc)
}
function act(pc: Pc, body: Row): Row {
  const dev = devOf(pc), one = () => { const item = dev.items.find(item => item.id === body.id); if (!item || !mayReach(pc.id, { project: item.project })) throw new Fail(404, 'Este servidor não existe mais.'); return item }
  const ensure = () => {
    const found = dev.items.find(item => item.project === body.project && item.name === (body.name ?? 'web') && !item.card), info = pc.data.projects.find((item: Row) => item.id === body.project)
    if (found) return found
    if (!info) throw new Fail(404, 'Projeto não encontrado.')
    const command = body.command ?? dev.items.find(item => item.project === body.project)?.command ?? dev.commands[body.project]
    if (!command) throw new Fail(409, 'Não achei como ligar este projeto. Diga o comando dele.', { command: true })
    const slug = String(info.name).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-') + (body.name && body.name !== 'web' ? '-' + body.name : '')
    const made = server(body.project, body.name ?? 'web', slug, 42_010 + dev.items.length, { command })
    if (!dev.zone) delete made.url
    dev.items.push(made)
    return made
  }
  switch (body.action) {
    case 'up': { const item = body.id ? one() : ensure(); if (dev.items.filter(other => other !== item && ['running', 'starting'].includes(other.state)).length >= 3) throw new Fail(409, 'O limite de servidores de dev ligados nesta máquina é 3. Pare um antes.', { template: 'O limite de servidores de dev ligados nesta máquina é {{n}}. Pare um antes.', params: { n: '3' } }); void open(pc, item); return { server: item } }
    case 'down': { const item = one(); Object.assign(item, { wanted: false, state: 'stopped' }); delete item.error; tell(pc); return { server: item } }
    case 'restart': { const item = one(); void open(pc, item); return { server: item } }
    case 'logs': { const item = one(); return { lines: item.state === 'failed' ? ['$ ' + item.command!.join(' '), 'error: Cannot find module "./rotas"', '    at /home/demo/dev/precos/src/index.ts:4:21'] : item.state === 'stopped' ? [] : ['$ ' + item.command!.join(' '), '  VITE v8.0.0  ready in 312 ms', '  Local:   http://localhost:' + item.port + '/'] } }
    case 'configure': {
      const item = body.id ? one() : ensure()
      if (body.command) item.command = body.command
      if (body.policy) item.policy = body.policy
      if (body.prefix !== undefined) { if (body.prefix) item.prefix = body.prefix; else delete item.prefix }
      if (body.local !== undefined) { if (body.local) { item.local = true; delete item.needs } else delete item.local }
      tell(pc)
      return { server: item }
    }
    case 'share': {
      const item = one()
      item.access = body.access; delete item.accessUntil
      if (body.access === 'link') item.accessUntil = Date.now() + (body.hours ?? 24) * HOUR
      tell(pc)
      return body.access === 'link' ? { url: item.url + '/?otg-entrada=exemplo-de-link', expiresAt: item.accessUntil } : { server: item }
    }
    case 'ticket': { const item = one(); if (!item.url) throw new Fail(409, 'Esta máquina ainda não tem endereço de dev. Prepare-o na aba Rede da máquina.'); return { url: item.url + '/?otg-entrada=exemplo', expiresAt: Date.now() + 60_000 } }
  }
  throw new Fail(404, 'Ação desconhecida.')
}

// ---------- caderno ----------
interface Book { off?: string; zones: NamesReport['zones']; records: NameRecord[]; requests: NamesReport['requests']; places: NamesReport['places']; projects: NamesReport['projects'] }
let book: Book, made = 0
const plans = new Map<string, { plan: NamesPlan; run(): void }>()
const fqdn = ({ name, zone }: { name: string; zone: string }) => name === '@' ? zone : name + '.' + zone
const nameOf = (machine: string) => String(world.pcs.get(machine)?.data.machine.name ?? machine)
const own = (name: string, value: string, change: Partial<NameRecord> = {}): NameRecord => ({ id: 'nome-' + ++made, zone: ZONE, name, type: 'A', value, owned: true, by: 'Ana', at: Date.now() - 2 * DAY, ...change })
const foreign = (name: string, type: NameRecord['type'], value: string, change: Partial<NameRecord> = {}): NameRecord => ({ id: [ZONE, name, type, value].join(' '), zone: ZONE, name, type, value, owned: false, ...change })
function fresh(): Book {
  const project = world.board.projects?.find((item: Row) => item.name === 'LojaModelo')?.id
  return {
    zones: [{ name: ZONE, provider: 'hostinger', ready: true }, { name: 'exemplo.com.br', provider: 'hostinger', ready: true }], requests: [], projects: [],
    places: [{ machine: 'casa', address: IPS.casa, dev: 'dev.' + ZONE, wildcard: true, auto: false }, { machine: 'vps', address: IPS.vps, auto: false }],
    records: [
      own('*.dev', IPS.casa!, { machine: 'casa' }), own('loja', IPS.vps!, { machine: 'vps', ...(project ? { project } : {}) }), own('blog', IPS.vps!, { machine: 'vps', owned: false, found: '198.51.100.8', at: Date.now() - 9 * DAY }),
      foreign('@', 'A', '198.51.100.7'), foreign('www', 'CNAME', ZONE), foreign('mail', 'A', '198.51.100.9'), foreign('antigo', 'A', '198.51.100.12', { disabled: true }),
    ],
  }
}
const names = (): NamesReport => { if (book.off) throw new Fail(422, book.off); const { zones, records, requests, places, projects } = book; return { zones, records, requests, places, projects } }
function draft(input: NamesPlanInput): { plan: Omit<NamesPlan, 'id' | 'expiresAt'>; run(): void } {
  const by = person().name, place = (machine: string) => book.places.find(item => item.machine === machine)
  const creation = (title: Text, name: string, zone: string, machine: string, more: Partial<NameRecord>, notes: Text[] = [], after = () => {}) => {
    const value = place(machine)?.address ?? IPS[machine], taken = book.records.find(item => item.zone === zone && item.name === name)
    if (!value) return { plan: { title, changes: [], notes: [], blocked: text('O painel não sabe o IP público de {{machine}}. Vincule a máquina ao provedor dela, ou informe o IP padrão na aba Rede.', { machine: nameOf(machine) }) }, run() {} }
    const same = taken?.value === value && taken.type === 'A'
    return {
      plan: { title, changes: same || taken ? [] : [{ do: 'create' as const, name: fqdn({ name, zone }), type: 'A', value }], notes: same ? [...notes, text('O registro já está como deveria. Nada muda no DNS.')] : notes, ...(taken && !same ? { blocked: text('{{name}} já está em uso ({{records}}).', { name: fqdn({ name, zone }), records: 'A 203.0.113.99' }) } : {}) },
      run() { if (!same) book.records.push(own(name, value, { zone, machine, by, at: Date.now(), ...more })); if (!place(machine)) book.places.push({ machine, address: value, auto: false }); after() },
    }
  }
  const record = (id: string) => { const found = book.records.find(item => item.id === id && (item.owned || item.found !== undefined)); if (!found) throw new Fail(404, 'Este registro não está mais no caderno.'); return found }
  switch (input.action) {
    case 'create': return creation(text('Criar {{name}}', { name: fqdn(input) }), input.name, input.zone, input.machine, input.project ? { project: input.project } : {})
    case 'prepare': return creation(text('Preparar {{name}} para os servidores de dev de {{machine}}', { name: '*.' + input.prefix + '.' + input.zone, machine: nameOf(input.machine) }), '*.' + input.prefix, input.zone, input.machine, {}, [text('Um registro só, para todos os servidores de dev desta máquina. Para desfazer, apague-o no caderno.')], () => { Object.assign(place(input.machine)!, { dev: input.prefix + '.' + input.zone, wildcard: true }) })
    case 'approve': {
      const request = book.requests.find(item => item.id === input.request)
      if (!request) throw new Fail(404, 'Este pedido não existe mais.')
      return creation(text('Criar {{name}}', { name: request.name }), request.name.slice(0, -ZONE.length - 1), ZONE, request.machine, { project: request.project, card: request.card }, [], () => {
        book.requests = book.requests.filter(item => item !== request)
        const card = world.board.cards.find((item: Row) => item.id === request.card)
        if (card) { note(card, 'user', 'comment', 'Endereço aprovado: https://' + request.name + '. Pode continuar.'); save(card, { ...unflagged, lease: 'live' }) }
      })
    }
    case 'auto': return { plan: { title: text(input.on ? 'Mudar sozinho os nomes de {{machine}} quando o IP dela mudar' : 'Não mudar mais sozinho os nomes de {{machine}}', { machine: nameOf(input.machine) }), changes: [], notes: [text('Só muda o que o OTG criou e continua como ele escreveu.')] }, run() { place(input.machine)!.auto = input.on } }
    case 'follow': {
      const list = 'machine' in input ? book.records.filter(item => item.machine === input.machine && item.value !== input.value) : [record(input.record)], ready = list.filter(item => item.owned), left = list.filter(item => !item.owned)
      const title = list.length === 1 ? text('Mudar {{name}}', { name: fqdn(list[0]!) }) : text('Mudar os nomes para {{ip}}', { ip: input.value })
      if (!ready.length) return { plan: { title, changes: [], notes: [], blocked: left.length ? text('{{names}}: o valor no DNS não é mais o que o OTG escreveu. Ele não altera o que não é dele.', { names: left.map(fqdn).join(', ') }) : text('Não há nome no caderno para mudar.') }, run() {} }
      return { plan: { title, changes: ready.map(item => ({ do: 'change' as const, name: fqdn(item), type: item.type, value: input.value, before: item.value })), notes: left.map(item => text('{{name}} fica como está: o valor de agora não é o que o OTG escreveu.', { name: fqdn(item) })) },
        run() { for (const item of ready) item.value = input.value; if ('machine' in input) { const mine = place(input.machine)!; mine.address = input.value; delete mine.now } } }
    }
    case 'remove': {
      const item = record(input.record), name = fqdn(item)
      return { plan: { title: text('Apagar {{name}}', { name }), changes: item.owned ? [{ do: 'remove', name, type: item.type, value: item.value }] : [], notes: [text(item.owned ? 'Quem usa este endereço deixa de chegar nele.' : 'O valor no DNS não é mais o que o OTG escreveu. Só a anotação é esquecida; o registro fica como está.')], ...(item.owned ? { confirm: name } : {}) },
        run() { book.records = book.records.filter(other => other !== item); if (!item.owned) book.records.push(foreign(item.name, item.type, item.found!)); for (const spot of book.places) if (spot.wildcard && '*.' + spot.dev === name) { delete spot.dev; delete spot.wildcard } } }
    }
  }
}
/** A parte de POST kanban/projects/:id/domain que é do caderno. */
export function addressByAi(project: string, choice: NamesReport['projects'][number]['addressByAi']): Row {
  book.projects = [...book.projects.filter(item => item.project !== project), { project, addressByAi: choice }]
  return { ok: true, addressByAi: choice }
}

export const dev: Part = {
  host: {
    'GET dev': ({ pc }) => report(pc) as unknown as Row,
    'POST dev': ({ pc, body }) => act(pc, body),
  },
  relay: {
    'GET names': () => names() as unknown as Row,
    'POST names/plan': ({ body }) => {
      names()
      const { plan: found, run } = draft(body as NamesPlanInput), plan: NamesPlan = { id: 'previa-' + ++made, expiresAt: Date.now() + 5 * 60_000, ...found }
      plans.set(plan.id, { plan, run })
      return plan as unknown as Row
    },
    'POST names/run': ({ body }) => {
      const kept = plans.get(body.plan)
      if (!kept) throw new Fail(409, 'O DNS mudou desde a prévia. Confira a nova antes de continuar.', { expired: true })
      if (kept.plan.blocked) throw new Fail(409, kept.plan.blocked.text)
      if (kept.plan.confirm && body.confirm !== kept.plan.confirm) throw new Fail(400, 'O nome digitado não é o do alvo. Nada foi feito.')
      plans.delete(body.plan)
      kept.run()
      return names() as unknown as Row
    },
  },
  control: {
    dev: ({ change, server }, pc) => { const dev = devOf(pc); Object.assign(dev, change); if (server) Object.assign(dev.items.find(item => item.id === server.id)!, server); tell(pc) },
    names: ({ change }) => { Object.assign(book, change); plans.clear() },
    pedido: ({ card: number, reason = 'O cliente quer ver a exportação funcionando antes de eu abrir o PR.' }) => {
      const card = world.board.cards.find((item: Row) => number ? item.number === number : item.column === 'coding' && item.origin === 'board' && !item.flag)!, name = 'exportar.dev.' + ZONE
      book.requests.push({ id: 'pedido-' + ++made, card: card.id, project: card.project.id, machine: card.project.host, name, reason, at: Date.now() })
      save(card, { flag: 'needs_you', hold: 'question', flagReason: 'A IA pediu o endereço ' + name + '. Quem administra os endereços aprova em “Precisa de você”; ou retome o card para ela seguir sem ele.' })
      return { card: card.id }
    },
  },
  reset() { book = fresh(); plans.clear() },
}
