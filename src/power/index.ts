import { randomUUID } from 'node:crypto'
import type { Principal } from '../../shared/contract.ts'
import { within } from '../cloud/text.ts'
import { HttpError, object, reply, type Data, type Reply } from '../common.ts'
import { fqdnOf } from '../names/book.ts'
import type { RelayCall, RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { requireCapability } from '../routes.ts'
import { complain, createCycle, quietly, ruleClock } from './cycle.ts'
import { actionMark, createLast } from './last.ts'
import { createReach } from './reach.ts'
import { acts, changed, DAY, HOUR, midnight, MINUTE, nightOf } from './rule.ts'
import { createPowerStore, type KeptHold } from './store.ts'
import { createWake } from './wake.ts'

const NO_DATABASE = 'A parada sozinha e os pedidos guardados ficam no Postgres. Configure o banco do painel para usar isto.', OUT = 'O banco do painel está fora do ar. Tente de novo em um minuto.'
const PAIRED = 'Um aparelho que só alcança uma máquina não muda isto. Entre com a sua conta.', GONE = 'Este pedido não existe mais.'
const HOLDS_EACH = 20

/** When a machine may stop by itself, what was asked while it was off and what the panel kept of it. It only decides: whoever stops and starts is the cloud module, with the checks of a person asking. */
export const powerModule: RelayModuleFactory = (context): RelayModule => {
  const { database, services } = context, store = database && createPowerStore(database), reach = createReach(context)
  const cycle = store && createCycle({ context, store, reach }), wake = store && cycle && createWake({ context, store, cycle, reach }), last = store && createLast({ context, store, reach })
  const all = store && cycle && wake && last ? { store, cycle, wake, last } : undefined
  type All = NonNullable<typeof all>
  let hourly: NodeJS.Timeout | undefined

  if (all) services.cloud?.adds({ view: all.cycle.view, report: all.cycle.report })

  /** Of one machine: the relay already checked the permission and that this person reaches it. */
  const of = (work: (machine: string, who: Principal, call: RelayCall, all: All) => Promise<Reply>) => (call: RelayCall) => {
    if (!all) throw new HttpError(422, NO_DATABASE)
    if (!all.store.ready()) throw new HttpError(503, OUT)
    return work(call.machine!, call.principal!, call, all)
  }
  /** Of the person, and of no machine. Without an account there is only the owner, who reaches all of them. */
  const mine = (work: (user: string | undefined, call: RelayCall, all: All) => Promise<Reply>) => (call: RelayCall) => {
    if (!all) throw new HttpError(422, NO_DATABASE)
    if (!all.store.ready()) throw new HttpError(503, OUT)
    return work(call.who?.account?.id, call, all)
  }
  const reportOf = async (machine: string, who: Principal) => { if (!services.cloud) throw new HttpError(422, NO_DATABASE); return services.cloud.report(machine, who) }

  /** What leaves the air with a machine of production: whoever lets it stop by itself reads it before typing its name. */
  async function downOf(group: string[]): Promise<string[]> {
    const sites = group.flatMap(id => context.told(id)?.work?.busy ?? []).filter(({ kind }) => kind === 'site').map(({ what }) => String(what.params?.address ?? what.text))
    const names = (await Promise.all(group.map(async id => await within(services.names?.records(id) ?? Promise.resolve([]), 5000) ?? []))).flat().map(({ name, zone }) => fqdnOf(name, zone))
    return [...new Set([...sites, ...names])]
  }
  async function setRule(machine: string, who: Principal, input: Data, { store, cycle }: All) {
    if (who.paired) throw new HttpError(403, PAIRED)
    const lead = cycle.leadOf(machine), before = store.rule(lead), production = services.cloud?.production(lead) ?? true, now = ruleClock.now(), rule = changed(before, input, production, now)
    if (production && acts(rule)) {
      const name = cycle.nameOf(machine)
      if (input.confirm === undefined) throw new HttpError(409, 'Esta é uma máquina de produção. Digite o nome dela para deixá-la parar sozinha.', { confirm: name, down: await downOf(cycle.groupOf(machine)) })
      if (typeof input.confirm !== 'string' || input.confirm.trim() !== name) throw new HttpError(400, 'O nome digitado não é o do alvo. Nada foi feito.')
    }
    // A list from another time says nothing about the rule that begins now.
    if (acts(rule) && !(before && acts(before))) await store.clearObservations(lead)
    await store.saveRule(lead, rule, who.id)
    await store.forgetCycle(lead, now)
    // Whatever changed, the count begins again with the rule of now, and a stop decided by the one of before does not go on.
    await cycle.interrupt(machine, who.name)
  }
  async function hold(machine: string, who: Principal, input: Data, { store, cycle }: All) {
    const now = ruleClock.now(), group = cycle.groupOf(machine), manages = who.can.includes('machines.manage'), { holds } = await store.asked(now), here = holds.filter(item => group.includes(item.machine))
    if (input.action === 'cancel') {
      const kept = here.find(({ id }) => id === input.id)
      if (kept) { if (kept.by?.id !== who.id) requireCapability(who, 'machines.manage'); await store.removeHold(kept.id); return }
      // Of the terminal: it lives in the machine, and only who takes care of it lets go of what is of another one.
      const owner = group.find(id => context.told(id)?.work?.busy.some(item => item.kind === 'hold' && item.id === input.id))
      if (typeof input.id !== 'string' || !owner) throw new HttpError(404, GONE)
      requireCapability(who, 'machines.manage')
      const person = owner === machine ? who : context.person(who.credential, owner)
      if (!person) throw new HttpError(404, GONE)
      const answer = await context.ask(owner, person, { method: 'POST', path: '/v1/machine', body: { action: 'cancel-stop', id: input.id } })
      if (answer.status !== 200) throw new HttpError(answer.status, String(answer.body.error ?? 'A máquina não respondeu.'))
      if (!answer.body.released) throw new HttpError(404, GONE)
      return
    }
    const mine: KeptHold = { id: randomUUID(), machine, kind: 'hold', until: null, by: { id: who.id, name: who.name }, at: now, note: null }
    if (input.action === 'today') {
      // Said at the warning of the hour, or in the middle of it, it is of that whole stretch: midnight would come right away.
      const rule = cycle.ruleOf(machine)?.rule, night = rule && nightOf(rule, now), end = midnight(now, rule?.zone ?? 'UTC')
      Object.assign(mine, { kind: 'today', until: rule && night && night.from - rule.warnMin * MINUTE <= now ? Math.max(end, night.to) : end })
    }
    else if (input.action === 'hold') {
      const longest = manages ? 7 * DAY : 24 * HOUR
      if (input.until === null) requireCapability(who, 'machines.manage')
      else if (!Number.isSafeInteger(input.until) || input.until < now + MINUTE / 2 || input.until > now + longest + MINUTE) throw new HttpError(400, manages ? 'Escolha uma hora nos próximos 7 dias.' : 'Escolha uma hora nas próximas 24 horas.')
      if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 200)) throw new HttpError(400, 'O motivo tem até 200 letras.')
      Object.assign(mine, { until: input.until, note: typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null })
    } else throw new HttpError(400, 'Ação inválida.')
    const own = here.filter(({ by }) => by?.id === who.id), covered = own.filter(({ kind, until }) => kind === mine.kind && (mine.until === null || (until !== null && until <= mine.until)))
    if (own.length - covered.length >= HOLDS_EACH) throw new HttpError(429, 'Você já pediu isto muitas vezes. Cancele algum pedido.')
    await store.addHold(mine)
    if (!await cycle.interrupt(machine, who.name)) { await store.removeHold(mine.id); throw new HttpError(409, 'A máquina já está parando. Ligue-a de novo quando ela terminar.', { stopping: true }) }
    for (const { id } of covered) await store.removeHold(id)
  }

  return {
    routes: {
      'PATCH machines/:id/power': of(async (machine, who, { body }, given) => { await setRule(machine, who, object(body), given); await given.cycle.look(machine).catch(complain); return reply(await reportOf(machine, who)) }),
      'POST machines/:id/power/hold': of(async (machine, who, { body }, given) => { await hold(machine, who, object(body), given); await given.cycle.look(machine).catch(complain); return reply(await reportOf(machine, who)) }),
      'GET machines/:id/wake': of(async (machine, who, _call, { wake }) => reply({ items: await wake.list(machine, who) })),
      'POST machines/:id/wake': of(async (machine, who, { body }, { wake, cycle }) => { const job = await wake.add(machine, who, object(body)); quietly(cycle.look(machine)); return reply({ job }, 201) }),
      'DELETE machines/:id/wake/:job': of(async (machine, who, { params }, { wake, cycle }) => { await wake.cancel(machine, who, params.job); quietly(cycle.look(machine)); return reply({ ok: true }) }),
      'GET wake': mine(async (user, _call, { wake }) => reply({ items: user ? await wake.astray(user) : [] })),
      'DELETE wake/:job': mine(async (user, { params }, { wake }) => { await wake.forget(user ?? '', params.job); return reply({ ok: true }) }),
      'GET machines/:id/last': of(async (machine, who, _call, { last }) => reply(await last.last(machine, who))),
      'GET machines/:id/history': of(async (machine, who, { query }, { last }) => reply(await last.history(machine, query ?? {}, (await services.cloud?.report(machine, who))?.actions.filter(({ state }) => state === 'done').map(action => ({ at: action.endedAt ?? action.at, what: actionMark(action) })) ?? []))),
    },
    resting: machine => all !== undefined && all.store.ready() && all.cycle.resting(machine),
    async open() {
      if (!all) return
      await all.store.open()
      all.cycle.open(); all.wake.open(); all.last.open()
      const sweep = () => quietly(all.store.readRules().then(() => all.store.sweep(ruleClock.now(), context.machines.list().map(({ id }) => id))))
      sweep()
      hourly ??= setInterval(sweep, HOUR).unref()
    },
    async close() { clearInterval(hourly); if (all) { await all.wake.close(); await all.cycle.close(); await all.last.close() } },
  }
}
