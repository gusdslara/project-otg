import type { CloudEvent, CloudLog } from '../../shared/cloud.ts'
import type { Principal } from '../../shared/contract.ts'
import type { Data, Reply } from '../common.ts'
import { HttpError, object, reply, string } from '../common.ts'
import type { RelayCall, RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { createAccounts } from './accounts.ts'
import { createCosts } from './costs.ts'
import { createLinks } from './links.ts'
import { ALWAYS, createPanel } from './panel.ts'
import { createPower } from './power.ts'
import type { CloudService } from './service.ts'
import { createCloudStore, type Account, type Link } from './store.ts'
import { flat, say, shown, within } from './text.ts'

const NO_DATABASE = 'As contas de provedores ficam no Postgres. Configure o banco do painel para usar isto.', OUT = 'O banco do painel está fora do ar. Tente de novo em um minuto.'
const NO_LINK = 'Conecte o provedor desta máquina para usar isto.'

/**
 * The accounts of the providers, which machine of the panel is which machine there, and what is asked of them: to turn on, off and restart.
 * No answer here ever has the key of an account.
 */
export const cloudModule: RelayModuleFactory = (context): RelayModule => {
  const { database, secrets, services, tellAdmins } = context, store = database && createCloudStore(database), panel = createPanel({ context, store })
  const accounts = store && createAccounts({ store, secrets, tell(notice, { name }, days = 0) {
    const hash = '#/ajustes/maquinas'
    if (notice === 'refused') tellAdmins({ title: say('O provedor recusou uma chave'), body: say('A conta {{name}} não abre mais. Sem ela o OTG não liga nem para as máquinas dela.', { name }), hash })
    else tellAdmins({ title: say(days ? 'Uma chave de provedor vai vencer' : 'Uma chave de provedor venceu'), body: days ? days < 2 ? say('A chave da conta {{name}} vence amanhã. Troque antes: vencida, o OTG não religa as máquinas dela.', { name }) : say('A chave da conta {{name}} vence em até {{days}} dias. Troque antes: vencida, o OTG não religa as máquinas dela.', { name, days }) : say('A chave da conta {{name}} venceu. Troque para o OTG voltar a ligar as máquinas dela.', { name }), hash })
  } })
  const power = store && accounts && createPower({ context, store, accounts, panel }), links = store && accounts && power && createLinks({ context, store, accounts, panel, power })
  const costs = store && accounts && createCosts({ store, accounts, same: panel.same })
  const all = store && accounts && power && links && costs ? { store, accounts, power, links, costs } : undefined
  type All = NonNullable<typeof all>

  if (all) {
    const { accounts: known, power: does } = all, need = (machine: string): Link => { const link = panel.linkOf(machine); if (!link) throw new HttpError(409, NO_LINK); return link }
    services.hostinger = known.hostinger
    services.kept = { ready: all.store.ready, get: all.store.setting, change: all.store.fresh }
    const kept = <T extends unknown[], R>(work: (...given: T) => Promise<R>) => async (...given: T) => { if (!all.store.ready()) throw new HttpError(503, OUT); return work(...given) }
    services.costs = { measured: kept(all.costs.measured), report: kept(all.costs.report), explorer: kept(all.costs.explorer) }
    services.cloud = {
      link(machine) {
        const link = panel.linkOf(machine)
        return link && { account: link.account, provider: link.provider, ref: link.ref, uid: link.uid, region: link.region, ips: link.ips, relayHere: panel.isHere(machine) || panel.needed(machine), startedAt: link.startedAt, expiresAt: known.known(link.account).expiresAt }
      },
      abilities: machine => { const link = panel.linkOf(machine); return link && known.abilities(link.provider) },
      async read(machine) {
        const link = need(machine), instance = await does.read(link), why = does.differs(machine, link, instance)
        if (why) throw new HttpError(409, flat(why))
        return instance
      },
      driver: async machine => known.driver(need(machine).account),
      same: panel.same, seen: panel.seen, production: panel.production, fixed: panel.fixed, view: does.view, report: all.links.report, stop: does.stop, outOfStart: does.outOfStart, start: does.start, adds: does.adds, onAction: does.onAction,
    } satisfies CloudService
  }

  /** Everything here needs the database, and the vault. */
  const uses = (work: (call: RelayCall, all: All) => Promise<Reply> | Reply) => (call: RelayCall) => {
    if (!all) throw new HttpError(422, NO_DATABASE)
    if (!all.store.ready()) throw new HttpError(503, OUT)
    return work(call, all)
  }
  /** The same, of one machine: the relay already checked that this person reaches it. */
  const of = (work: (machine: string, who: Principal, call: RelayCall, all: All) => Promise<Reply> | Reply) => uses((call, given) => work(call.machine!, call.principal!, call, given))
  const viewOf = ({ accounts, store }: All, account: Account) => accounts.view(account, store.links().filter(link => link.account === account.id).map(({ machine }) => machine))
  const forget = ({ store, power }: All, id: string) => { for (const link of store.links()) if (link.account === id) power.forget(link) }

  async function log(machine: string, { accounts, power }: All): Promise<CloudLog> {
    const link = panel.linkOf(machine)
    if (!link) throw new HttpError(409, NO_LINK)
    const driver = accounts.driver(link.account)
    const console = async (): Promise<CloudLog['console']> => {
      const got = await driver.console(link.ref).catch(error => ({ missing: error instanceof HttpError ? error.message : 'O provedor não respondeu.' }))
      if ('text' in got) { const { text, cut } = shown(got.text, accounts.words(link.account)); return { text, ...(got.at ? { at: got.at } : {}), ...(cut || got.cut ? { cut: true } : {}) } }
      const kept = await power.keptConsole(link)
      return kept ? { text: kept.text, at: kept.at, ...(kept.cut ? { cut: true } : {}), kept: true } : { missing: say(got.missing) }
    }
    const [text, theirs = []] = await Promise.all([console(), within(driver.history?.(link.ref) ?? Promise.resolve([]), 10_000)])
    const RESULT = { done: 'ok', failed: 'failed', late: 'unknown' } as const, BY = { person: undefined, idle: 'Parada por falta de uso', schedule: 'Horário', wake: 'Pedido guardado' }
    const ours = power.history(machine).map(({ action, at, state, why, by }): CloudEvent => { const who = by.name ?? BY[by.kind]; return { at, action, result: RESULT[state as 'done'] ?? 'running', ...(why ? { what: why } : {}), ...(who ? { by: who } : {}) } })
    // The provider tells again what the OTG asked for, some seconds later. What it alone knows is what somebody did outside.
    const outside = theirs.filter(event => !ours.some(one => event.action.toLowerCase().includes(one.action) && Math.abs(event.at - one.at) < 5 * 60_000)).map(event => ({ ...event, action: shown(event.action).text.slice(0, 80) }))
    return { console: text, events: [...ours, ...outside].sort((a, b) => b.at - a.at).slice(0, 50) }
  }
  async function copies(machine: string, { accounts }: All, create?: string) {
    const link = panel.linkOf(machine)
    if (!link) throw new HttpError(409, NO_LINK)
    const { snapshots: keeps } = accounts.abilities(link.provider), { snapshots } = accounts.driver(link.account)
    if (!snapshots) { if (create !== undefined) throw new HttpError(422, 'O OTG não faz cópia das máquinas deste provedor.'); return reply({ items: [], keeps }) }
    if (create !== undefined) await snapshots.create(link.ref, create)
    return reply({ items: await snapshots.list(link.ref), keeps }, create === undefined ? 200 : 202)
  }
  /** The restart by the system exists also without a provider and without a database: at least the machine of the panel only restarts if it comes back. */
  async function bare(call: RelayCall, next: () => Promise<Reply>): Promise<Reply> {
    const { body = {}, machine = '', principal } = call
    const here = panel.isHere(machine)
    if (body.action === 'run' && panel.restarts(machine, body.plan)) {
      // With the database out nobody knows what was written about this machine, and it may be the one the panel needs.
      if (!here && store) throw new HttpError(503, OUT)
      if (here && !await panel.comesBack(machine, principal!)) throw new HttpError(409, ALWAYS)
    }
    if (body.action !== 'plan' || body.op !== 'machine.reboot' || (!here && !store)) { const answer = await next(); panel.notePlan(machine, body, answer); return answer }
    const [answer, up] = await Promise.all([next(), here ? panel.comesBack(machine, principal!) : false])
    panel.notePlan(machine, body, answer)
    if (answer.status !== 200) return answer
    if (!here) return { ...answer, body: { ...answer.body, ...(answer.body.blocked ? {} : { blocked: say(OUT) }) } }
    return { ...answer, body: { ...answer.body, effects: { ...answer.body.effects, notes: [...answer.body.effects?.notes ?? [], say('O painel também sai do ar até ela voltar.')] }, ...(up || answer.body.blocked ? {} : { blocked: say(ALWAYS) }) } }
  }

  /** The name in a request is only learned from who takes care of the machines: it decides which of them may not stop. */
  const seenFrom = (who: Principal, origin: string | undefined) => who.can.includes('machines.manage') ? origin : undefined

  let hourly: NodeJS.Timeout | undefined
  const listening = context.onPoll(machine => { panel.heard(machine); if (all?.store.ready()) all.power.heard(machine) })
  return {
    routes: {
      'GET cloud/accounts': uses((_call, given) => reply({ items: given.store.accounts().map(account => viewOf(given, account)) })),
      'POST cloud/accounts': uses(async ({ body }, given) => reply({ account: viewOf(given, await given.accounts.add(object(body))) }, 201)),
      'PATCH cloud/accounts/:id': uses(async ({ params, body }, given) => {
        const account = await given.accounts.change(params.id, object(body))
        if (object(body).secret !== undefined) { forget(given, params.id); await given.costs.again(params.id) }
        return reply({ account: viewOf(given, account) })
      }),
      'DELETE cloud/accounts/:id': uses(async ({ params }, given) => {
        if (given.store.links().some(link => link.account === params.id && given.power.current(link.machine))) throw new HttpError(409, 'Uma máquina desta conta está ligando ou parando. Espere terminar.')
        forget(given, params.id)
        await given.accounts.remove(params.id)
        return reply({ ok: true })
      }),
      'GET cloud/accounts/:id/instances': uses(async ({ params }, given) => reply(await given.links.found(params.id))),
      'POST machines/:id/cloud': of(async (machine, who, { body, origin }, given) => { await given.links.change(machine, who, object(body), origin); return reply(await given.links.report(machine, who)) }),
      'GET machines/:id/power': of(async (machine, who, { origin }, given) => {
        void panel.opened(seenFrom(who, origin))
        const link = panel.linkOf(machine)
        // Who opens it wants to know how it is now. A reading of seconds ago is good enough, and the limit of the provider is of everybody.
        if (link && !given.power.current(machine) && Date.now() - (given.power.reading(link)?.at ?? 0) > 20_000) await within(given.power.read(link), 5000)
        return reply(await given.links.report(machine, who))
      }),
      'POST machines/:id/power/start': of(async (machine, who, _call, given) => {
        const answer = await given.power.start(machine, given.power.personOf(who))
        if ('refused' in answer) throw new HttpError(409, flat(answer.refused))
        return reply(await given.links.report(machine, who), 202)
      }),
      'POST machines/:id/power/plan': of(async (machine, who, { body, origin }, given) => {
        const { action } = object(body)
        if (action !== 'stop' && action !== 'restart') throw new HttpError(400, 'Ação inválida.')
        return reply(await given.power.plan(machine, who, action, seenFrom(who, origin)))
      }),
      'POST machines/:id/power/run': of(async (machine, who, { body, origin }, given) => { await given.power.run(machine, who, object(body), seenFrom(who, origin)); return reply(await given.links.report(machine, who), 202) }),
      'GET machines/:id/power/log': of(async (machine, _who, _call, given) => reply(await log(machine, given))),
      'GET machines/:id/snapshots': of((machine, _who, _call, given) => copies(machine, given)),
      'POST machines/:id/snapshots': of((machine, _who, { body }, given) => copies(machine, given, string(object(body).name, 'Nome da cópia', 60))),
    },
    through: { 'POST ops': (call, next) => all?.store.ready() ? all.power.ops(call.machine!, call.principal!, call.body ?? {}, next) : bare(call, next) },
    describe(machine, who) {
      const view = all?.store.ready() ? all.power.view(machine, who) : undefined
      return view ? { power: view } : {}
    },
    async open() {
      if (!all) return
      await all.store.open()
      await all.power.open()
      const turn = () => { void all.accounts.warn().then(() => all.store.sweep()).then(() => all.costs.turn()).catch(error => { console.error('Nuvem:', (error as Data)?.code ?? (error instanceof Error ? error.name : 'erro desconhecido')) }) }
      turn()
      hourly ??= setInterval(turn, 3_600_000).unref()
    },
    close() { listening(); clearInterval(hourly); all?.power.close(); all?.costs.close() },
  }
}
