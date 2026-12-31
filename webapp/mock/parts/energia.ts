// Energia: a regra de parada, o aviso, o que segura a máquina, os pedidos guardados e o retrato de uma máquina parada.
// Fica por cima da nuvem: ligar e parar são dela. POST /__mock/energia monta cada situação, e um pedido só anda quando a tela relê a lista.
import type { Machine, Text } from '../../../shared/contract.ts'
import type { LastSeen, PowerBlock, PowerReport, PowerRule, PowerRuleInput, PowerView, WakeInput, WakeJob } from '../../../shared/power.ts'
import type { Busy } from '../../../shared/work.ts'
import { Fail, isOld, Reply, world, type Ask, type Part, type Pc } from '../core'
import type { Row } from '../data'
import { capsOn, mayReach, person } from './contas'
import { conversa } from './conversa'
import { maquina, unitsOf } from './maquina'
import { nuvem } from './nuvem'
import { sempre } from './sempre'
import { sessoes } from './sessoes'

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
const text = (value: string, params?: Record<string, string | number>): Text => ({ text: value, ...(params ? { params } : {}) })
type Idle = NonNullable<PowerView['idle']>
type Hold = NonNullable<PowerReport['holds']>[number]
interface Kept { job: WakeJob; user: string; starts: boolean }
const empty = () => ({
  rules: new Map<string, PowerRule>(), idle: new Map<string, Idle>(), holds: new Map<string, Hold[]>(), would: new Map<string, NonNullable<PowerReport['wouldStop']>>(), more: new Map<string, Pick<PowerReport, 'savings' | 'advice'>>(),
  /** Cards que ela pode pegar. */ cards: new Map<string, Text[]>(), jobs: new Map<string, Kept[]>(), /** Como o próximo pedido termina, quando não chega. */ fate: new Map<string, 'failed' | 'maybe' | 'expired'>(), seen: new Map<string, number>(),
})
let energy = empty()

const BLOCKS: Partial<Record<PowerBlock, [string, string]>> = {
  unproved: ['O OTG ainda não ligou esta máquina com a chave de agora, e não há prova de que ela volta.', 'Pare e ligue esta máquina por aqui uma vez.'],
  panel: ['O painel depende desta máquina.', 'Diga em Provedor onde o painel está. A máquina dele, e as de que ele precisa, nunca param por aqui.'],
  expiring: ['A chave desta conta vence em menos de 7 dias. Vencida, a máquina não voltaria.', 'Troque a chave em Provedor.'],
  provider: ['Sem o provedor conectado, o OTG não conseguiria ligá-la de volta.', 'Conecte a conta e vincule esta máquina em Provedor.'],
}
const RULE: PowerRule = { mode: 'idle', afterMin: 60, warnMin: 10, graceMin: 15, zone: 'America/Sao_Paulo', startsPerDay: 6, cards: 'ask', backForLimit: false, personHours: 12 }
const pcOf = (id: string): Pc => { const pc = world.pcs.get(id); if (!pc || !capsOn(id).length) throw new Fail(404, 'Máquina indisponível.'); return pc }
/** A hora do retrato não muda enquanto ela liga. */
const seenAt = (id: string, { stoppedBy }: PowerView): number => { const at = stoppedBy?.at ?? energy.seen.get(id) ?? Date.now() - 3 * HOUR; energy.seen.set(id, at); return at }
const holdsOf = (id: string): Hold[] => { const now = Date.now(), list = (energy.holds.get(id) ?? []).filter(({ until }) => until === null || until > now); energy.holds.set(id, list); return list }
const said = ({ kind, by, note }: Hold): Text => { const name = by?.name ?? ''; return kind === 'today' ? text('Hoje não, por {{name}}', { name }) : note ? text('Mantida ligada por {{name}}: {{note}}', { name, note }) : text('Mantida ligada por {{name}}', { name }) }

/** O que a segura agora, já cortado: o trabalho dela, quem pediu e os cards. */
async function busyOf(pc: Pc): Promise<Busy[]> {
  const scene = energy.idle.get(pc.id)?.phase, work = pc.online && (scene === undefined || scene === 'busy') ? (await sempre.host!['GET machine/work']!({ pc } as Ask) as unknown as { busy: Busy[] }).busy : []
  // O pedido de outra pessoa conta, sem dizer de quem é, como no relay.
  const manages = capsOn(pc.id).includes('machines.manage')
  return [...work, ...holdsOf(pc.id).map((hold): Busy => !manages && hold.by?.id !== person().id ? { kind: 'hold', what: text('Outros') } : ({ kind: 'hold', id: hold.id, what: said(hold), since: hold.at, ...(hold.until ? { until: hold.until } : {}) }))]
}
const acts = ({ mode, sleep }: PowerRule) => mode === 'idle' || sleep?.on === true
function idleOf(id: string, provided: boolean): Idle | undefined {
  const rule = energy.rules.get(id), idle = energy.idle.get(id)
  if (!rule) return undefined
  if (!acts(rule)) return { phase: 'off' }
  if (idle?.phase === 'blocked') return idle
  // Sem o provedor, a chave fica guardada e nada para.
  if (!provided) return { phase: 'blocked', block: 'provider', why: text(BLOCKS.provider![0]), fix: text(BLOCKS.provider![1]) }
  if (rule.observing) return { phase: 'watching', until: rule.observing.until }
  return holdsOf(id).length ? { phase: 'busy' } : idle ?? { phase: 'busy' }
}
async function powerOf(id: string, power: PowerView): Promise<PowerView> {
  const pc = world.pcs.get(id)
  if (!pc || !capsOn(id).includes('machines.view')) return power
  if (isOld(pc)) return { ...power, old: true }
  const idle = pc.online ? idleOf(id, Boolean(power.provider)) : undefined, waiting = (energy.jobs.get(id) ?? []).filter(({ job }) => job.state === 'waiting' || job.state === 'starting').map(({ job }) => text('Pedido guardado de {{name}}', { name: job.by.name }))
  const holding = [...(idle ? (await busyOf(pc)).filter(item => item.holds !== false).map(({ what }) => what) : []), ...energy.cards.get(id) ?? [], ...waiting]
  return { ...power, ...(idle ? { idle } : {}), ...(holding.length ? { holding } : {}) }
}
async function reportOf(ask: Ask): Promise<PowerReport> {
  const pc = pcOf(ask.id), base = await nuvem.relay!['GET machines/:id/power']!(ask) as unknown as PowerReport, { id } = ask, rule = energy.rules.get(id) ?? null, manages = capsOn(id).includes('machines.manage')
  return { ...base, power: await powerOf(id, base.power), rule, busy: rule ? await busyOf(pc) : [], holds: holdsOf(id).map(hold => ({ ...hold, can: manages || hold.by?.id === person().id })), ...(energy.would.has(id) ? { wouldStop: energy.would.get(id) } : {}), ...(rule && acts(rule) ? energy.more.get(id) : {}) }
}

// ---------- pedidos guardados ----------

const isOpen = ({ state }: WakeJob) => state === 'waiting' || state === 'starting' || state === 'delivering'
const WHY = { failed: 'A máquina recusou o pedido.', maybe: 'A máquina não confirmou. Confira a conversa antes de mandar de novo.', expired: 'A máquina não voltou em 30 minutos. O texto ficou guardado.' }
/** Uma etapa por leitura: com a máquina no ar o pedido é entregue pelas mesmas rotas dela, uma vez só. */
async function settle(ask: Ask, pc: Pc) {
  for (const { job } of energy.jobs.get(pc.id) ?? []) {
    if (!isOpen(job)) continue
    const fate = energy.fate.get(pc.id)
    if (fate === 'expired' || job.expiresAt < Date.now()) { energy.fate.delete(pc.id); Object.assign(job, { state: 'expired', why: text(WHY.expired) }); continue }
    if (!pc.online) continue
    if (job.state !== 'delivering' && job.call) { job.state = 'delivering'; continue }
    if (fate && job.call) { energy.fate.delete(pc.id); Object.assign(job, { state: fate, why: text(WHY[fate]) }); continue }
    if (job.call) {
      const part = job.call.route === 'POST start' ? sessoes : conversa, answer = await part.host![job.call.route]!({ ...ask, pc, body: job.call.body }) as Reply
      job.session = answer.body.session.id as string
      delete job.call
    }
    job.state = 'done'
  }
}
/** Os pedidos desta pessoa nas máquinas que saíram do acesso dela: nada mais chega lá, e o texto volta por aqui. */
function astray(): WakeJob[] {
  return [...energy.jobs].filter(([id]) => !capsOn(id).length).flatMap(([, list]) => list).filter(({ user, job }) => user === world.me && job.state !== 'done').map(({ job }) => {
    if (isOpen(job)) Object.assign(job, { state: 'failed', why: text('Seu acesso a esta máquina mudou antes de ela voltar.') })
    return { ...job }
  })
}
async function addJob(ask: Ask): Promise<Reply> {
  const { id } = ask, input = ask.body as WakeInput, pc = pcOf(id), me = person(), list = energy.jobs.get(id) ?? [], known = input.call && list.find(({ job }) => job.id === 'job-' + input.call!.id)
  if (known) return new Reply(201, { job: known.job })
  if (input.start) {
    if (!capsOn(id).includes('machines.power')) throw new Fail(403, 'Seu acesso não permite isto. Peça a um administrador.', { capability: 'machines.power' })
    if (Date.now() - (world.elevated.get(ask.token) ?? 0) > HOUR) throw new Fail(403, 'Confirme a senha do console para continuar.', { elevate: true })
  }
  const { call } = input, now = Date.now(), title = String(call?.body.text ?? '').slice(0, 100)
  if (!call && !input.ask) throw new Fail(400, 'Falta o pedido.')
  if (call && call.route !== 'POST card' && isOld(pc)) throw new Fail(409, 'O OTG de ' + pc.data.machine.name + ' é de uma versão que não recebe pedidos guardados. Atualize-o e mande de novo.', { template: 'O OTG de {{machine}} é de uma versão que não recebe pedidos guardados. Atualize-o e mande de novo.', params: { machine: pc.data.machine.name } })
  if (input.start && !pc.online) { const { power } = await nuvem.relay!['GET machines/:id/power']!(ask) as unknown as PowerReport; if (power.flow?.action !== 'start' || power.flow.step === 'refused') await nuvem.relay!['POST machines/:id/power/start']!(ask) }
  const job: WakeJob = { id: 'job-' + (call?.id ?? crypto.randomUUID()), at: now, expiresAt: now + (input.start ? 30 * MIN : input.untilMs ?? 12 * HOUR), by: { id: me.id, name: me.name }, kind: !call ? 'start' : call.route === 'POST start' ? 'session' : 'message', title, state: input.start ? 'starting' : 'waiting', ...(call ? { call } : {}) }
  energy.jobs.set(id, [{ job, user: me.id, starts: input.start }, ...list])
  return new Reply(201, { job })
}

// ---------- as situações dos testes e das capturas ----------

function scene(body: Row, pc: Pc): void {
  const id = pc.id, name = String(body.scene ?? 'uso'), now = Date.now(), since = now - 51 * MIN
  if (body.fate) energy.fate.set(id, body.fate)
  // {perde}: quem está na frente da tela sai do acesso desta máquina.
  if (body.perde) { const user = person(); user.grants = user.grants.filter(({ machine }) => machine !== id) }
  if (body.scene === undefined && (body.fate || body.perde)) return
  // O provedor primeiro: sem ele nenhuma máquina para. nuvem: a situação dele, com a máquina ligada ou não.
  nuvem.control!.nuvem!({ scene: body.nuvem ?? (name === 'parada' ? 'ociosa' : 'ligada'), provider: body.provider ?? 'magalu', hold: body.hold }, pc)
  const nothing = text('Nada roda nela há {{minutes}} min.', { minutes: 51 })
  energy.idle.delete(id); energy.holds.delete(id); energy.would.delete(id); energy.more.delete(id); energy.cards.delete(id)
  energy.rules.set(id, { ...RULE, ...body.rule })
  if (name === 'contagem') energy.idle.set(id, { phase: 'warning', until: now + Number(body.ms ?? 9 * MIN + 30_000), since, why: body.asleep ? text('Chegou o horário de ela ficar desligada.') : nothing, ...(body.asleep ? { asleep: now + 7 * HOUR } : {}) })
  else if (name === 'livre') energy.idle.set(id, { phase: 'idle', until: now + 25 * MIN, since })
  else if (name === 'bloqueada') { const block = (body.block ?? 'unproved') as PowerBlock, [why, fix] = BLOCKS[block]!; energy.idle.set(id, { phase: 'blocked', block, why: text(why), fix: text(fix) }) }
  else if (name === 'observando' || name === 'observada') {
    const ripe = name === 'observada'
    energy.rules.set(id, { ...RULE, observing: { until: ripe ? now - HOUR : now + 2 * DAY } })
    energy.would.set(id, Array.from({ length: ripe ? 8 : 2 }, (_, index) => ({ at: now - (index * 9 + 5) * HOUR, ...(ripe && !index ? {} : { until: now - (index * 9 + 5) * HOUR + (95 + index * 37) * MIN }), why: text('Nada rodava nela havia {{minutes}} min.', { minutes: 60 }) })))
    energy.more.set(id, { savings: { hours: ripe ? 21.5 : 3.7, cents: ripe ? 1840 : 320, currency: 'BRL' } })
  } else if (name === 'uso') {
    energy.idle.set(id, { phase: 'busy' })
    energy.more.set(id, { savings: { hours: 212.4, cents: 9410, currency: 'BRL' }, advice: text('Ela parou {{count}} vezes hoje. Com mais tempo sem trabalho antes de parar, ela não fica indo e voltando.', { count: 3 }) })
  } else if (name === 'parada' && body.card) energy.cards.set(id, [text('Card “{{title}}”, que esta máquina pode pegar', { title: 'Paginar a lista de pedidos' })])
}

const DOWN = ['app.exemplo.com', 'painel.exemplo.com']
export const energia: Part = {
  relay: {
    'GET machines': async ask => { const { items } = await nuvem.relay!['GET machines']!(ask) as unknown as { items: Machine[] }; return { items: await Promise.all(items.map(async item => item.power ? { ...item, power: await powerOf(item.id, item.power), ...(item.state === 'offline' && item.metrics ? { metrics: { ...item.metrics, at: seenAt(item.id, item.power) } } : {}) } : item)) } },
    'GET machines/:id/power': async ask => ({ ...await reportOf(ask) }),
    'PATCH machines/:id/power': async ask => {
      const { id } = ask, input = ask.body as PowerRuleInput & Row, { production } = await reportOf(ask), old = energy.rules.get(id), { observe, confirm, ...change } = input, next = { ...(old ?? { ...RULE, mode: 'never' as const }), ...change } as PowerRule
      if (next.hours === null) delete next.hours
      if (next.startAt === null) delete next.startAt
      if (acts(next) && production) {
        const name = pcOf(id).data.machine.name as string
        if (confirm !== name) throw new Fail(409, 'Esta é uma máquina de produção. Digite o nome dela para deixá-la parar sozinha.', { confirm: name, down: DOWN })
      }
      if (!acts(next)) { delete next.observing; energy.idle.delete(id); energy.would.delete(id) }
      else if ((!old || !acts(old) || observe === true) && observe !== false) { next.observing = { until: Date.now() + 3 * DAY }; energy.would.set(id, []) }
      if (observe === false && acts(next)) { delete next.observing; energy.idle.set(id, { phase: 'idle', until: Date.now() + next.afterMin * MIN, since: Date.now() }) }
      energy.rules.set(id, next)
      return { ...await reportOf(ask) }
    },
    'POST machines/:id/power/hold': async ask => {
      const { id, body } = ask, me = person(), list = holdsOf(id), { power } = await reportOf(ask), manages = capsOn(id).includes('machines.manage')
      if (body.action === 'cancel') { if (!list.some(item => item.id === body.id)) throw new Fail(404, 'Este pedido não existe mais.'); energy.holds.set(id, list.filter(item => item.id !== body.id)); return { ...await reportOf(ask) } }
      if (power.flow?.action === 'stop') throw new Fail(409, 'A máquina já está parando. Ligue-a de novo quando ela terminar.', { stopping: true })
      const now = Date.now(), until = body.action === 'today' ? new Date(now).setHours(23, 59, 59, 0) : body.until as number | null
      if (until === null ? !manages : until <= now || until > now + (manages ? 7 : 1) * DAY + MIN) throw new Fail(400, manages ? 'Escolha uma hora nos próximos 7 dias.' : 'Escolha uma hora nas próximas 24 horas.')
      energy.holds.set(id, [...list, { id: 'hold-' + crypto.randomUUID(), until, by: { id: me.id, name: me.name }, at: now, kind: body.action === 'today' ? 'today' : 'hold', can: true, ...(body.note ? { note: String(body.note) } : {}) }])
      return { ...await reportOf(ask) }
    },
    'GET machines/:id/wake': async ask => { await settle(ask, pcOf(ask.id)); return { items: (energy.jobs.get(ask.id) ?? []).filter(({ user }) => user === world.me).map(({ job }) => ({ ...job })) } },
    'POST machines/:id/wake': addJob,
    'DELETE machines/:id/wake/:job': ({ id, second }) => {
      const found = energy.jobs.get(id)?.find(({ job }) => job.id === second)?.job
      if (!found || !isOpen(found)) throw new Fail(found ? 409 : 404, found ? 'Este pedido já terminou.' : 'Este pedido não existe mais.')
      if (found.state === 'delivering') throw new Fail(409, 'O pedido já está sendo entregue.')
      found.state = 'cancelled'
      return { ok: true }
    },
    'GET wake': () => ({ items: astray() }),
    'DELETE wake/:job': ({ id }) => {
      if (!astray().some(job => job.id === id)) throw new Fail(404, 'Este pedido não existe mais.')
      for (const [machine, list] of energy.jobs) energy.jobs.set(machine, list.filter(({ job }) => job.id !== id))
      return { ok: true }
    },
    'GET machines/:id/last': async ask => {
      const pc = pcOf(ask.id), can = capsOn(pc.id), { power } = await nuvem.relay!['GET machines/:id/power']!(ask) as unknown as PowerReport, { data } = pc
      const units = unitsOf(pc).filter(item => mayReach(pc.id, { project: item.project })), rows = (data.sessions as Row[]).filter(row => !row.archived && mayReach(pc.id, { project: row.project, owner: row.owner, general: row.kind === 'general' }))
      const seen: LastSeen = {
        at: pc.online ? Date.now() : seenAt(pc.id, power), role: data.info?.role ?? 'other', sessions: can.includes('sessions.view') ? rows.map(row => ({ id: row.id, title: row.title, project: row.kind === 'general' ? null : row.project, agent: row.agent, state: row.situation, updatedAt: row.updated })) : [],
        units: units.map(({ id, kind, name, brand, project, state, urls }) => ({ id, kind, name, ...(brand ? { brand } : {}), project, state, urls })), sites: [...new Set(units.flatMap(({ urls }) => urls))],
        projects: (data.projects as Row[]).filter(item => item.available !== false && mayReach(pc.id, { project: item.id })).map(({ id, name }) => ({ id, name })), agents: can.includes('sessions.write') ? data.agents : [],
      }
      return { ...seen }
    },
    'GET machines/:id/history': async ask => {
      if (ask.url.searchParams.get('project')) throw new Fail(400, 'Com a máquina parada só há medidas da máquina inteira.')
      const found = await maquina.host!['GET machine/history']!({ ...ask, pc: pcOf(ask.id) }) as Row, { power } = await nuvem.relay!['GET machines/:id/power']!(ask) as unknown as PowerReport, by = power.stoppedBy
      return { ...found, marks: [...found.marks, ...(by && by.at > found.since ? [{ at: by.at, what: text(by.kind === 'idle' ? 'Parada para economizar' : 'Parada') }] : [])] }
    },
  },
  control: { energia: scene },
  reset() { energy = empty() },
}
