import { AsyncResource } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { CloudInstance, CloudPlan, CloudProblem } from '../../shared/cloud.ts'
import { SYSTEM } from '../access/principal.ts'
import { LOCAL_OWNER, OTHERS, PROTOCOL, reaches, type Machine, type Principal, type Text } from '../../shared/contract.ts'
import type { PowerAction, PowerEntry, PowerReport, PowerView } from '../../shared/power.ts'
import type { Busy, StopReply, WorkReport } from '../../shared/work.ts'
import { digest, HttpError, type Data, type Reply } from '../common.ts'
import { fqdnOf } from '../names/book.ts'
import type { MachineCard, RelayContext } from '../relay-modules.ts'
import { LOCKED_HERE } from '../routes.ts'
import type { Accounts, Can } from './accounts.ts'
import { CloudFailure, PROBLEMS } from './driver.ts'
import { ALWAYS, EXPIRED, type Panel } from './panel.ts'
import type { CloudService, PowerAsked, PowerBy } from './service.ts'
import { TENANT, type Action, type ActionState, type CloudStore, type Link } from './store.ts'
import { flat, say, shown, within } from './text.ts'

/** The tests move these two. The hours that are written down come from Date, as the ones of the relay. */
export const powerClock = {
  now: () => Date.now(),
  /** Ends before when somebody has something to say. */
  sleep: (ms: number, early: Promise<unknown>): Promise<unknown> => { let timer: NodeJS.Timeout | undefined; return Promise.race([new Promise(done => { timer = setTimeout(done, ms) }), early]).finally(() => clearTimeout(timer)) },
}
export const powerTiming = {
  planMs: 5 * 60_000, askMs: 8000, tickMs: 15_000, restMs: 5 * 60_000, awayMs: 60_000, rightsMs: 60 * 60_000,
  /** "Esperar terminarem". */
  waitMs: 4 * 3_600_000, waitStepMs: 15_000,
  prepareStepMs: 10_000, publishMs: 45 * 60_000, /** A machine that does not answer, with a card that was publishing in it. */ blindMs: 30 * 60_000, renewMs: 60_000,
  fastMs: 5000, fastForMs: 60_000, slowMs: 15_000, lateMs: 10 * 60_000, /** On at the provider, and the OTG silent. */ otgMs: 5 * 60_000, hourMs: 60 * 60_000, lateStepMs: 60_000,
  /** At rest and as it was for this long, when nobody knows whether the provider heard the request. */ lostMs: 120_000,
  againMs: [120_000, 300_000, 600_000],
}

const never = new Promise<never>(() => {}), DAY = 86_400_000, OPEN = new Set<ActionState>(['waiting', 'preparing', 'asked', 'machine', 'otg'])
const OUT_START = 'Outro OTG roda nesta mesma máquina, e seu acesso não alcança ligar por ele. Peça a um administrador.', OUT_STOP = 'Outro OTG roda nesta mesma máquina, e seu acesso não alcança a parada dele. Peça a um administrador.'
const NO_LINK = 'Conecte o provedor desta máquina para ligar e parar por aqui.', MUTE = 'Não deu para saber o que está rodando nesta máquina.', NO_START = 'A chave desta conta não pode ligar máquinas.'
const REFUSED_START = 'O provedor recusou ligar esta máquina com a chave desta conta. Corrija a permissão lá e informe a chave de novo em Provedor: parada, ela não voltaria por aqui.', LINK_CHANGED = 'O vínculo com o provedor mudou. Confira por lá como a máquina ficou.'
const PUBLISHING = 'Há uma publicação em andamento. Espere ela terminar.'
const ALREADY_OFF = 'A máquina já está parada.', ALREADY_ON = 'A máquina já está ligada.', GONE = 'Esta máquina não existe mais no provedor. Vincule de novo.', BUSY = 'Outra ação desta máquina ainda está em curso.'
const ACCOUNT: Record<string, string> = {
  unreadable: 'A chave desta conta não abre mais neste intermediador. Informe-a de novo em Provedor.', expired: 'A chave desta conta venceu. Sem ela a máquina não liga de volta por aqui.', refused: 'O provedor recusou a chave desta conta. Troque-a em Provedor.',
}
const DENIED: Record<PowerAction, string> = {
  start: 'A chave desta conta não pode ligar máquinas. Parada, esta não voltaria por aqui.', stop: 'A chave desta conta não pode parar máquinas.', restart: 'A chave desta conta não pode reiniciar máquinas.',
}
const GUARDS: Record<string, string> = {
  group: 'Esta máquina é de um grupo que a troca por outra quando ela para. Mude isso no provedor antes.', 'local-disk': 'Esta máquina guarda dados em um disco que se perde ao parar.', protected: 'Uma trava do provedor protege esta máquina contra parada.',
}
const holds = ({ holds: value }: Busy) => value !== false
/** Somebody who used the panel a moment ago holds the stop that nobody asked for. It is no work that a person who asks for it would cut, and most of the times it is that same person. */
const cuts = (item: Busy) => holds(item) && item.kind !== 'person'
const TALKS = new Set<string>(['session', 'question', 'queue']), CARDS = new Set<string>(['card', 'test', 'publishing'])
/** What an item is, and not how it is at the moment: a card goes from step to step and a conversation gets a question or a line, and each is still the same work. */
const keyOf = ({ kind, what, project, owner }: Busy) => {
  const { number, title } = what.params ?? {}, same = CARDS.has(kind) ? number ?? title : TALKS.has(kind) ? title ?? (project === 'geral' ? '' : undefined) : undefined
  return [...(same === undefined ? [kind, flat(what)] : [CARDS.has(kind) ? 'card' : 'talk', same]), project ?? '', owner ?? ''].join('|')
}
const isOff = (state: string) => state === 'stopped'

interface Collected {
  busy: Busy[]; others: number; sites: string[]; names: string[]; /** Names of projects out of the reach of who asks. */ otherNames: number; people: { id: string; name: string }[]
  /** The ones that did not say what runs in them. */
  mute: string[]; heard: number; keys: string[]; /** Somebody used it a moment ago. */ acted?: true
  /** A card publishing, or that may be, in a machine that does not answer: not even with the name typed. */
  blind?: Text
}
interface Kept { plan: CloudPlan; /** What the provider would stop: another link since then is another machine. */ target: string; who: string; credential: string; keys: string[]; others: number; mute: string[]; people: string[]; used?: true; /** The plan of the host, when it is the system who restarts. */ inside?: boolean }
type Asker = (machine: string) => Principal | null

/** What stays written with the action, to go on after a fall. */
interface Details { machines: string[]; /** Digests: a title is of who wrote it, and is not kept here. */ keys?: string[]; mute?: string[]; people?: string[]; reason?: 'person' | 'idle'; /** Who asked for it to be turned on again while it was still stopping. */ then?: PowerBy; cancelled?: string; ip?: string[]; sure?: true; /** The provider took a request to turn it on, in this action. */ accepted?: true; moved?: true; origin?: string; tries?: number; told?: true }

export function createPower({ context, store, accounts, panel }: { context: RelayContext; store: CloudStore; accounts: Accounts; panel: Panel }) {
  const { told, machines, services } = context, { same, linkOf, subjectOf, beyond } = panel, keyOfLink = (link: Link) => link.provider + ':' + link.uid, targetOf = (link: Link | undefined) => link ? [link.account, link.ref, keyOfLink(link)].join(' ') : ''
  /** What goes on after the answer is not of who asked any more, so it runs apart from the request. */
  const outside = new AsyncResource('nuvem')
  const background = (work: () => Promise<unknown>) => { outside.runInAsyncScope(() => { void work().catch(error => { console.error('Nuvem:', error instanceof HttpError ? error.message : error instanceof Error ? error.name : 'erro desconhecido') }) }) }

  const open = new Map<string, Action>(), late = new Map<string, Action>(), past = new Map<string, Action[]>(), nudges = new Map<string, () => void>()
  const readings = new Map<string, { instance?: CloudInstance; at: number; tried: number; problem?: CloudProblem }>(), rights = new Map<string, { can: Can; at: number }>(), offSince = new Map<string, number>()
  const plans = new Map<string, Kept>(), polls = new Map<string, number>(), listeners = new Set<(machine: string, action: PowerEntry) => void>()
  const more: Parameters<CloudService['adds']>[0][] = []
  let closed = false

  // ---------- what the relay knows of the machines ----------

  let facts = { at: 0, list: new Map<string, Machine>() }
  /** Name, locks and addresses as the owner sees them. Never from `describe`, which is asked in the middle of making this same list. */
  function look(fresh = false) {
    if (fresh || Date.now() - facts.at > 5000) facts = { at: Date.now(), list: new Map(context.accounts.machines({ hash: '', kind: 'web' }).map(machine => [machine.id, machine])) }
    return facts.list
  }
  const nameOf = (machine: string) => facts.list.get(machine)?.name ?? machines.get(machine)?.name ?? machine
  const locked = (machine: string) => same(machine).some(id => facts.list.get(id)?.features?.ops?.reason === LOCKED_HERE)
  const answers = (machine: string) => told(machine)?.state === 'online'
  const addressesOf = (machine: string) => { const view = facts.list.get(machine); return [...told(machine)?.cloud?.publicIps ?? [], ...view?.addresses ?? [], ...(view?.address ? [view.address] : [])].map(ip => ip.split('/')[0]!) }
  /** Another machine of the panel that has one of these addresses, the ones the provider gives to the machine of `link`. */
  function holderOf(machine: string, ips: string[], uid: string): string | undefined {
    const group = same(machine), mine = group.flatMap(addressesOf)
    return machines.list().map(({ id }) => id).filter(id => !group.includes(id)).find(id => {
      const shared = addressesOf(id).filter(ip => ips.includes(ip)), own = linkOf(id)
      if (!shared.length) return false
      if (panel.isHere(id) || panel.needed(id)) return true
      // Linked to another one, or silent since before this machine got the address: what it says is of another time.
      return !(own && own.uid !== uid) && !(!answers(id) && shared.every(ip => mine.includes(ip)))
    })
  }

  // ---------- readings ----------

  async function read(link: Link): Promise<CloudInstance> {
    const key = link.provider + ':' + link.uid, before = readings.get(key)
    try {
      const instance = await accounts.driver(link.account).get(link.ref), at = Date.now()
      readings.set(key, { instance, at, tried: at })
      if (isOff(instance.state)) { if (!offSince.has(key)) offSince.set(key, at) } else offSince.delete(key)
      return instance
    } catch (error) {
      readings.set(key, { ...before, at: before?.at ?? 0, tried: Date.now(), ...(error instanceof CloudFailure ? { problem: error.problem } : {}) })
      throw error
    }
  }
  async function readRights(link: Link): Promise<Can> {
    const { can } = await accounts.driver(link.account).check(link.ref)
    rights.set(keyOfLink(link), { can, at: Date.now() })
    return can
  }
  /** Where the provider does not say what a key may do, a refusal is the only thing that tells. It is of that key, and stays written until it changes or a start goes through. */
  const refusalOf = (link: Link) => 'start-refused:' + keyOfLink(link)
  function startRefused(link: Link): boolean {
    const said = store.setting<{ account: string; savedAt: number } | null>(refusalOf(link))
    if (!said || said.account !== link.account || said.savedAt !== store.account(link.account)?.savedAt) return false
    return !(accounts.abilities(link.provider).rehearses && rights.get(keyOfLink(link))?.can.start === true)
  }
  const noteRefusal = (link: Link, refused: boolean) => refused || store.setting(refusalOf(link)) ? store.set(refusalOf(link), refused ? { account: link.account, savedAt: store.account(link.account)?.savedAt } : null).catch(() => {}) : undefined
  const readingOf = (link: Link) => readings.get(link.provider + ':' + link.uid)

  // ---------- why not ----------

  /** The provider and the machine tell different stories. Whoever is right, this is no moment to stop anything. */
  function differs(machine: string, link: Link, instance?: CloudInstance): Text | undefined {
    if (instance && instance.uid !== link.uid) return say('No provedor, este nome agora é de outra máquina. Vincule de novo.')
    if (instance && link.byIp && instance.publicIps.length && !instance.publicIps.some(ip => link.ips.includes(ip))) return say('O IP desta máquina mudou no provedor. Confira e vincule de novo.')
    if (panel.linksOf(machine).length > 1) return say('Os OTGs desta máquina têm vínculos diferentes no provedor, e um deles está errado. Desfaça o errado em Provedor antes de parar.')
    const holder = holderOf(machine, instance?.publicIps ?? link.ips, link.uid)
    if (holder) return say(panel.isHere(holder) || panel.needed(holder) ? 'Pelo IP, esta é no provedor a máquina de que o painel depende. Confira e vincule de novo.' : 'Pelo IP, esta é no provedor outra máquina do painel. Confira e vincule de novo.')
    const group = same(machine), ids = [link.uid, instance?.alias ?? readingOf(link)?.instance?.alias]
    for (const id of group) { const uid = told(id)?.cloud?.uid; if (uid && !ids.includes(uid)) return say('A máquina diz que é outra no provedor. Confira e vincule de novo.') }
    for (const { id } of machines.list()) if (!group.includes(id)) { const uid = told(id)?.cloud?.uid; if (uid && ids.includes(uid)) return say('Outra máquina diz que é esta no provedor. Confira antes de parar.') }
    return undefined
  }
  function account(link: Link): Text | undefined {
    const state = accounts.stateOf(accounts.known(link.account))
    return ACCOUNT[state] ? say(ACCOUNT[state]) : undefined
  }
  /** Everything that is known without asking anybody. */
  function cannot(machine: string, action: Exclude<PowerAction, 'start'>, via: 'system' | 'provider' = 'provider'): Text | undefined {
    const link = linkOf(machine), state = link && readingOf(link)?.instance
    if (locked(machine)) return say(LOCKED_HERE)
    if (action === 'stop' || via === 'provider') {
      if (!link) return say(NO_LINK)
      const why = panel.fixed(machine) ?? account(link) ?? differs(machine, link, state)
      if (why) return why
      const can = rights.get(link.provider + ':' + link.uid)?.can
      if (can?.[action] === false) return say(DENIED[action])
      if (action === 'stop' && can?.start === false) return say(DENIED.start)
      if (action === 'stop' && startRefused(link)) return say(REFUSED_START)
      if (action === 'stop' && state?.guards.length) return say(GUARDS[state.guards[0]])
      if (state?.state === 'deleted') return say(GONE)
    }
    return undefined
  }
  function cannotStart(machine: string): Text | undefined {
    const link = linkOf(machine)
    if (!link) return say(NO_LINK)
    const why = account(link)
    if (why) return why
    if (rights.get(link.provider + ':' + link.uid)?.can.start === false) return say(NO_START)
    return readingOf(link)?.instance?.state === 'deleted' ? say(GONE) : undefined
  }

  // ---------- what the screens see ----------

  const entryOf = ({ id, action, at, endedAt, by, state, why }: Action): PowerEntry => ({ id, action, at, ...(endedAt ? { endedAt } : {}), by: { kind: by.kind, ...(by.name ? { name: by.name } : {}) }, state: state === 'done' || state === 'failed' || state === 'late' ? state : 'running', ...(why ? { why } : {}) })
  const actionOf = (machine: string) => { const subject = subjectOf(machine); return open.get(subject) ?? late.get(subject) }
  const lastOf = (machine: string) => past.get(subjectOf(machine))?.[0]
  const STEP: Partial<Record<ActionState, NonNullable<PowerView['flow']>['step']>> = { waiting: 'preparing', preparing: 'preparing', asked: 'asked', machine: 'machine', otg: 'otg', late: 'late' }
  function flowOf(machine: string): PowerView['flow'] {
    const action = actionOf(machine), last = lastOf(machine)
    if (action) return { action: action.action, step: STEP[action.state] ?? 'machine', since: action.calledAt ?? action.at, ...(action.why ? { why: action.why } : {}) }
    // What did not work stays in sight for a while, for who asked and looked away.
    if (last?.state === 'failed' && last.endedAt && Date.now() - last.endedAt < 10 * 60_000 && !(last.details as Details).cancelled) return { action: last.action, step: 'refused', since: last.endedAt, ...(last.why ? { why: last.why } : {}) }
    return undefined
  }
  const ready = (why: Text | undefined) => why ? { ready: false, reason: flat(why) } : { ready: true }
  const shut = { ready: false, reason: null }
  const CLOSED: PowerView['can'] = { start: shut, stop: shut, restart: shut, log: shut }

  function view(machine: string, who: Principal): PowerView | undefined {
    const link = linkOf(machine), seen = told(machine), online = seen?.state === 'online', reading = link && readingOf(link), instance = reading?.instance, flow = flowOf(machine)
    // The machine that calls is on, whatever an older reading says.
    const later = (seen?.seenAt ?? 0) > (reading?.at ?? 0), newer = online && later, read = instance?.state ?? (online ? 'running' : 'unknown')
    // And one that called after that reading was not off any more. Silent now, nobody knows until the next one.
    const state = newer && !(flow && flow.step !== 'refused') ? 'running' : later && !flow && (isOff(read) || read === 'stopped-billed' || read === 'suspended') ? 'unknown' : read
    const base: PowerView = { state, at: newer ? seen!.seenAt! : reading?.at ?? seen?.seenAt ?? 0, can: CLOSED, billing: 'unknown', ip: 'unknown', ...(flow ? { flow } : {}) }
    // Linked by another OTG of the machine that this person does not reach: how the machine is, and nothing of who did what in it.
    const far = Boolean(link && link.machine !== machine && beyond(machine, who, 'machines.view').includes(link.machine))
    if (far && flow) base.flow = { action: flow.action, step: flow.step, since: flow.since }
    if (!who.can.includes('machines.view')) return flow ? { ...base, flow: { action: flow.action, step: flow.step, since: flow.since } } : base
    const added = Object.assign({}, ...more.map(item => item.view?.(machine, who) ?? {})) as Pick<PowerView, 'idle' | 'holding' | 'old'>
    if (!link) return { ...base, ...added }
    const { billsWhenStopped } = accounts.abilities(link.provider), acts = who.can.includes('machines.power') && !who.paired, running = open.get(subjectOf(machine))
    const busy = running ? say(BUSY) : undefined, system = bySystem(machine, who)
    // While it is still stopping, to turn it on is to give up or to leave the request for right after.
    const mayStart = outOfStart(machine, who) ?? cannotStart(machine) ?? (!running ? state === 'running' ? say(ALREADY_ON) : undefined : running.action === 'start' || (running.action === 'restart' && running.calledAt) ? busy : undefined)
    const last = lastOf(machine), stopped = isOff(state) || state === 'stopped-billed'
    return {
      ...base, provider: link.provider, billing: state === 'suspended' ? 'continues' : billsWhenStopped === 'no' ? 'stops' : billsWhenStopped === 'partly' ? 'partly' : 'continues', ip: instance?.ipFixed === undefined ? 'unknown' : instance.ipFixed ? 'keeps' : 'changes',
      can: acts ? {
        start: ready(mayStart),
        // Off and still charged is not stopped: to stop it is to release it.
        stop: ready(outOfStop(machine, who) ?? cannot(machine, 'stop') ?? busy ?? (isOff(state) ? say(ALREADY_OFF) : undefined)),
        restart: ready(outOfStop(machine, who) ?? cannot(machine, 'restart', system ? 'system' : 'provider') ?? busy ?? (stopped ? say(ALREADY_OFF) : undefined)), log: who.can.includes('machines.manage') ? { ready: true } : shut,
      } : { ...CLOSED, ...(who.can.includes('machines.manage') ? { log: { ready: true } } : {}) },
      ...(stopped && !running ? { stoppedBy: last?.action === 'stop' && last.state === 'done' && (seen?.seenAt ?? 0) <= (last.endedAt ?? last.at) ? { kind: last.by.kind === 'person' ? 'person' as const : 'idle' as const, ...(last.by.name && !far ? { name: last.by.name } : {}), at: last.endedAt ?? last.at } : { kind: 'outside' as const, at: offSince.get(link.provider + ':' + link.uid) ?? reading?.at ?? Date.now() } } : {}),
      ...added,
    }
  }
  /** To turn it on is of every OTG of the machine too. One that only says it is there does not get in the way of who may. */
  const outOfStart = (machine: string, who: Pick<Principal, 'id' | 'credential'>): Text | undefined => beyond(machine, who, 'machines.power').length ? say(OUT_START) : undefined
  /** What stops, stops with every OTG of the machine, also with one that only says it is there. */
  const outOfStop = (machine: string, who: Principal): Text | undefined => who.id !== SYSTEM && same(machine).some(id => id !== machine && !context.person(who.credential, id)?.can.includes('machines.power')) ? say(OUT_STOP) : undefined
  /** The restart that the machine does by itself, which closes everything in order: when it answers and has the helper. */
  const bySystem = (machine: string, who: Pick<Principal, 'can'>) => answers(machine) && (told(machine)?.protocol ?? 0) >= PROTOCOL && who.can.includes('system.manage') && facts.list.get(machine)?.features?.admin?.ready === true

  const under = (path: string, folder: string) => path === folder || path.startsWith(folder.replace(/\/$/, '') + '/')
  /** What the relay itself says of the work of a machine, cut as the machine would. */
  function sees(who: Principal, machine: string, { project, owner, path }: { project?: string | null; owner?: string | null; path?: string }): boolean {
    if (project === 'geral') return reaches(who, { general: true, owner })
    const refs = who.projects === '*' ? [] : context.directory?.reach(who.id, machine)?.projects, known = Array.isArray(refs) ? refs : []
    return reaches(who, { project, owner, path: path ?? known.find(ref => ref.id === project)?.path }) || (path !== undefined && known.some(ref => under(path, ref.path)))
  }
  const hidden = (item: Busy): Busy => ({ kind: item.kind, what: say(OTHERS.name), ...(holds(item) ? {} : { holds: false as const }) })
  const cut = (who: Principal, machine: string, list: Busy[]): Busy[] => list.map(item => sees(who, machine, item) ? item : hidden(item))

  async function report(machine: string, who: Principal): Promise<PowerReport> {
    look()
    const added = Object.assign({}, ...await Promise.all(more.map(item => item.report?.(machine, who) ?? {}))) as Partial<Pick<PowerReport, 'rule' | 'wouldStop'>>
    const busy = panel.seen(machine, who).flatMap(({ id, who: as }) => { const list = answers(id) ? told(id)?.work?.busy ?? [] : []; return as ? cut(as, id, list) : list.map(hidden) })
    const owner = linkOf(machine)?.machine ?? machine
    if (owner !== machine && beyond(machine, who, 'machines.view').includes(owner)) return { power: view(machine, who)!, rule: null, busy, actions: [], production: panel.production(machine), ...added }
    return { power: view(machine, who)!, rule: null, busy, actions: (past.get(subjectOf(machine)) ?? []).concat(actionOf(machine) ?? []).sort((a, b) => b.at - a.at).slice(0, 20).map(entryOf), production: panel.production(machine), ...added }
  }

  // ---------- what would stop ----------

  /** Everything that runs in the whole machine, asked now, in every OTG of it. */
  async function collect(machine: string, asker: Asker, skip?: string): Promise<Collected> {
    const all: Collected = { busy: [], others: 0, sites: [], names: [], otherNames: 0, people: [], mute: [], heard: 0, keys: [] }, names = new Map<string, boolean>()
    const card = ({ title, stage }: MachineCard): Busy => ({ kind: stage === 'publishing' ? 'publishing' : 'card', what: say(stage === 'publishing' ? 'Card “{{title}}”, publicando' : 'Card “{{title}}”, em andamento', { title }) })
    await Promise.all(same(machine).map(async id => {
      const seen = told(id), who = asker(id)
      if (!seen) return
      const asked = who && seen.state === 'online' && seen.protocol >= PROTOCOL ? await within(context.ask(id, who, { method: 'GET', path: '/v1/machine/work' }), powerTiming.askMs) : undefined
      const work = asked?.status === 200 ? asked.body as WorkReport : undefined
      let cards: MachineCard[] | undefined
      try { cards = (await context.cards(id)).filter(({ claimable }) => !claimable) } catch { all.busy.push({ kind: 'unknown', what: say('Não deu para conferir os cards.') }) }
      if (work) {
        all.heard++
        all.others += work.others
        for (const item of work.busy) if (item.kind === 'site') all.sites.push(String(item.what.params?.address ?? flat(item.what))); else if (item.kind === 'person') all.acted = true; else all.busy.push(item)
      } else {
        all.mute.push(id)
        for (const item of cards ?? []) if (who && sees(who, id, { path: item.project })) all.busy.push(card(item)); else all.others++
        if (cards?.some(({ stage }) => stage === 'publishing') && Date.now() - (seen.seenAt ?? 0) < powerTiming.blindMs) all.blind = say('Esta máquina não responde e há um card publicando nela. Espere até 30 min ou encerre a publicação pelo card.')
        else if (!cards && Date.now() - (seen.seenAt ?? 0) < powerTiming.blindMs) all.blind = say('Esta máquina não responde, e não deu para conferir se há um card publicando nela. Tente de novo em alguns minutos.')
      }
      if (who) for (const person of context.present(id)) if (person.id !== skip && !all.people.some(item => item.id === person.id)) all.people.push(person)
      try {
        for (const record of await within(services.names?.records(id) ?? Promise.resolve([]), powerTiming.askMs) ?? []) {
          // The names for the servers of dev are made of the name of the project, so one of a project out of reach is only counted.
          const name = fqdnOf(record.name, record.zone), path = record.card && cards?.find(item => item.id === record.card)?.project
          names.set(name, names.get(name) || all.sites.includes(name) || Boolean(who && sees(who, id, { project: record.project, ...(path ? { path } : {}) })))
        }
      } catch { /* The book of names is of somebody else. */ }
    }))
    for (const [name, mine] of names) if (mine) all.names.push(name); else all.otherNames++
    all.keys = all.busy.filter(holds).map(keyOf)
    return all
  }

  const NOTES: Record<string, string> = {
    hostinger: 'Parar não reduz a conta: a Hostinger cobra o plano inteiro.', 'aws-lightsail': 'Parar não reduz a conta: a Amazon cobra o plano inteiro até a máquina ser apagada.',
    azure: 'Vamos parar e liberar a máquina: a computação deixa de ser cobrada. Discos e IP fixo continuam.', google: 'A máquina deixa de ser cobrada. Discos e IP fixo continuam.',
    magalu: 'Hoje a Magalu não cobra a máquina desligada. Volumes extras continuam sendo cobrados. A regra pode mudar.', 'aws-ec2': 'A máquina deixa de ser cobrada. Discos e IP fixo continuam.',
  }
  function notesOf(action: PowerAction, link: Link, instance: CloudInstance, can: Can): Text[] {
    const notes: Text[] = [], [ip] = instance.publicIps
    if (action === 'stop') {
      notes.push(say(NOTES[link.provider] ?? 'Discos e IP fixo continuam sendo cobrados.'))
      if (link.provider === 'azure') notes.push(say('O disco temporário, se ela tiver um, é apagado ao liberar.'))
      if (instance.ipFixed === false) notes.push(ip ? say('O IP {{ip}} vai mudar.', { ip }) : say('O IP vai mudar.'))
      else if (instance.ipFixed === undefined) notes.push(say('O IP pode mudar. Depois de ligar, o OTG confere e avisa.'))
      if (!['hostinger', 'aws-lightsail'].includes(link.provider)) notes.push(say('Ao ligar de novo, pode faltar vaga na região.'))
      if (can.start === 'unknown' && link.startedAt === null) notes.push(say('Nunca ligamos esta máquina por aqui, e o provedor não diz se a chave pode. Confira antes.'))
    } else if (link.provider === 'aws-lightsail' && instance.ipFixed === false) notes.push(say('O IP pode mudar ao reiniciar.'))
    const { expiresAt } = accounts.known(link.account), days = expiresAt === null ? undefined : Math.ceil((expiresAt - Date.now()) / DAY)
    if (days !== undefined && days < 7) notes.push(days < 2 ? say('A chave desta conta vence em menos de dois dias. Vencida, o OTG não liga a máquina de volta.') : say('A chave desta conta vence em {{days}} dias. Vencida, o OTG não liga a máquina de volta.', { days }))
    const back = (past.get(link.provider + ':' + link.uid) ?? []).find(item => item.action === 'start' && item.state === 'done' && (item.details as Details).accepted && item.calledAt && item.endedAt)
    if (back) notes.push(say('Da última vez ela levou {{minutes}} min para voltar.', { minutes: Math.max(1, Math.round((back.endedAt! - back.calledAt!) / 60_000)) }))
    return notes
  }

  /** Changes nothing: reads the provider and every OTG of the machine again, and says what would happen. */
  async function draft(machine: string, who: Principal, action: Exclude<PowerAction, 'start'>, origin?: string): Promise<Kept> {
    look(true)
    const group = same(machine), link = linkOf(machine), people: Asker = id => id === machine ? who : context.person(who.credential, id), id = randomUUID()
    const out = outOfStop(machine, who)
    // Nothing of a machine that is not only theirs: neither what the provider says of it nor who is in it.
    if (out) return { plan: { id, action, machine, expiresAt: Date.now() + powerTiming.planMs, via: 'provider', target: null, busy: [], others: 0, people: [], sites: [], names: [], notes: [], blocked: out }, target: targetOf(link), who: who.id, credential: who.credential, keys: [], others: 0, mute: [], people: [] }
    let system = action === 'restart' && bySystem(machine, who), inside: Data | undefined
    const reading = link && (action === 'stop' || !system) ? (async () => { const instance = await read(link); return { instance, can: await readRights(link) } })() : undefined
    const [now, provider] = await Promise.all([collect(machine, people, who.id), reading?.catch(error => { if (error instanceof HttpError) return error; throw error })])
    if (system) {
      const answer = await within(context.ask(machine, who, { method: 'POST', path: '/v1/ops', body: { action: 'plan', op: 'machine.reboot', params: { when: 'now' } } }), powerTiming.askMs)
      if (answer?.status === 200 && !answer.body.blocked) inside = answer.body; else system = false
    }
    const via = system ? 'system' as const : 'provider' as const, seen = provider && !(provider instanceof HttpError) ? provider : undefined
    let blocked = cannot(machine, action, via) ?? (provider instanceof HttpError ? say(provider.message) : undefined) ?? now.blind
    if (!blocked && seen && via === 'provider') {
      const { state, busy } = seen.instance, billed = state === 'stopped-billed'
      blocked = (isOff(state) || billed) && now.heard ? say('O provedor diz que ela está parada, mas o OTG dela responde. Confira o vínculo.') : isOff(state) || (billed && action === 'restart') ? say(ALREADY_OFF)
        : busy ? say(PROBLEMS.busy[1]) : await panel.check(machine, [...seen.instance.publicIps, ...group.flatMap(one => facts.list.get(one)?.addresses ?? [])], origin)
    }
    if (!blocked && open.has(subjectOf(machine))) blocked = say(BUSY)
    const notes = seen && link && via === 'provider' ? notesOf(action, link, seen.instance, seen.can) : []
    if (action === 'restart') {
      notes.unshift(say(system ? 'Reinício pelo sistema da própria máquina.' : 'Reinício pelo provedor.'))
      if (link && !system && accounts.abilities(link.provider).restart === 'forced') notes.push(say('Este provedor desliga na força, como tirar da tomada.'))
      if (panel.isHere(machine) && !blocked) { if (!system) blocked = say('A máquina do painel só reinicia pelo próprio sistema.'); else if (!await panel.comesBack(machine, who)) blocked = say(ALWAYS); else notes.push(say('O painel também sai do ar até ela voltar.')) }
    }
    if (now.mute.length) notes.unshift(say(seen?.instance.state === 'stopped-billed' ? 'O sistema dela já está desligado. Liberar só acaba com a cobrança.' : MUTE))
    if (now.busy.some(({ kind }) => kind === 'publishing')) notes.push(say('Há uma publicação em andamento. A máquina espera ela terminar.'))
    const production = panel.production(machine), working = now.keys.length > 0 || now.others > 0
    const plan: CloudPlan = {
      id, action, machine, expiresAt: Date.now() + powerTiming.planMs, via, target: link && seen ? { name: seen.instance.name, ip: seen.instance.publicIps[0] ?? null, region: seen.instance.region, account: accounts.known(link.account).name } : null,
      busy: now.busy, others: now.others, people: now.people, sites: now.sites, names: now.names, ...(now.otherNames ? { otherNames: now.otherNames } : {}), ...(now.mute.length && via === 'provider' ? { waits: false as const } : {}), notes, ...(production || working || now.mute.length || panel.isHere(machine) ? { confirm: nameOf(machine) } : {}), ...(blocked ? { blocked } : {}),
    }
    return { plan, target: targetOf(link), who: who.id, credential: who.credential, keys: now.keys, others: now.others, mute: now.mute, people: now.people.map(person => person.id), ...(inside ? { inside: true } : {}) }
  }
  const forgetPlans = () => { for (const [id, { plan }] of plans) if (plan.expiresAt < Date.now()) plans.delete(id) }
  function keep(kept: Kept): CloudPlan { forgetPlans(); plans.set(kept.plan.id, kept); if (plans.size > 200) plans.delete(plans.keys().next().value!); return kept.plan }

  // ---------- the record ----------

  /** What the route already wrote has no provider in it, and what goes on by itself has no route. */
  function note(action: Pick<Action, 'machine' | 'action' | 'by' | 'via'>, result: 'ok' | 'failed' | 'denied' | 'started', detail?: Text) {
    const link = linkOf(action.machine), known = link && store.account(link.account), instance = link && readingOf(link)?.instance
    context.audit({ user: action.by.id && action.by.id !== LOCAL_OWNER ? { id: action.by.id, name: action.by.name ?? '' } : null, ip: null, machine: action.machine, action: 'power ' + action.action, target: instance?.name ?? link?.name ?? nameOf(action.machine), result,
      params: { via: action.via, by: action.by.kind, ...(link ? { provider: link.provider, account: known?.name ?? null } : {}) }, ...(detail ? { detail: flat(detail) } : {}) })
  }
  const byOf = (by: PowerBy): Action['by'] => ({ kind: by.kind, ...(by.name ? { name: by.name } : {}), id: by.id ?? null, credential: by.credential ?? null })
  const personOf = (who: Principal): PowerBy => ({ kind: 'person', name: who.name, id: who.id, credential: who.credential })
  function tell(action: Action, title: Text, body: Text) {
    const { id } = action.by, notice = { machine: action.machine, title, body, tag: 'power:' + action.machine, hash: '#/maquinas/' + encodeURIComponent(action.machine) }
    context.notify(id ? [id] : 'admins', { ...notice, key: action.id + ':' + action.state })
  }
  /** One writing of an action at a time, each with how it is by then: two at once could leave the older one in the database. */
  const writing = new WeakMap<Action, Promise<unknown>>()
  async function save(action: Action, patch: Partial<Action>) {
    Object.assign(action, patch)
    const mine = (writing.get(action) ?? Promise.resolve()).then(() => store.saveAction(action))
    writing.set(action, mine.catch(() => {}))
    await mine
  }
  /** The same, for what already happened: with the database out it goes on, and the next change writes it. */
  const keepGoing = (action: Action, patch: Partial<Action>) => save(action, patch).catch(() => { console.error('Nuvem: o banco não guardou o andamento de uma ação.') })

  /** What ended here and the database may still have as open, by subject: there only one can be open. */
  const ending = new Map<string, { action: Action; saved: Promise<boolean> }>()
  function leave(action: Action, patch: Partial<Action>): Promise<boolean> {
    const saved = save(action, patch).then(() => true, () => { console.error('Nuvem: o banco não guardou o fim de uma ação.'); return false }), entry = { action, saved }
    ending.set(action.subject, entry)
    void saved.then(done => { if (done && ending.get(action.subject) === entry) ending.delete(action.subject) })
    return saved
  }
  async function finish(action: Action, state: 'done' | 'failed' | 'late', why: Text | null = null) {
    // Who reads in the middle of the writing still finds it, in one place and only one.
    const saved = leave(action, { state, why, endedAt: Date.now() })
    past.set(action.subject, [action, ...(past.get(action.subject) ?? []).filter(item => item !== action)].slice(0, 20))
    if (open.get(action.subject) === action) open.delete(action.subject)
    if (late.get(action.subject) === action) late.delete(action.subject)
    note(action, state === 'done' ? 'ok' : 'failed', why ?? undefined)
    for (const listener of [...listeners]) try { listener(action.machine, entryOf(action)) } catch { /* It is of another module. */ }
    const name = nameOf(action.machine), { cancelled, told: warned } = action.details as Details
    // Who already knows there was no confirmation does not need to hear that nobody looks at it any more.
    if (cancelled !== undefined || (state === 'late' && warned)) { await saved; return }
    if (state === 'done') { if (action.action !== 'start' || action.by.kind !== 'person') tell(action, say(action.action === 'stop' ? '{{machine}} parou' : '{{machine}} voltou', { machine: name }), say(action.action === 'stop' ? 'O provedor confirmou a parada.' : 'O OTG dela já responde.')) }
    else tell(action, say(state === 'late' ? '{{machine}}: sem confirmação' : action.action === 'stop' ? '{{machine}} não parou' : action.action === 'start' ? '{{machine}} não ligou' : '{{machine}} não reiniciou', { machine: name }), why ?? say('O provedor ainda não confirmou.'))
    await saved
  }

  // ---------- the hosts ----------

  /** To one OTG of the machine, as the OTG itself. Undefined: it did not answer. */
  async function toHost(machine: string, body: Data): Promise<Reply | undefined> {
    const seen = told(machine)
    if (!seen || seen.state !== 'online' || seen.protocol < PROTOCOL) return undefined
    return within((async () => context.ask(machine, context.system(machine), { method: 'POST', path: '/v1/machine', body }))(), powerTiming.askMs)
  }
  /** Each OTG goes back to normal. One that does not answer now is told again for a while: right after the relay opens they have not called yet. */
  async function release(action: Action) {
    const cancel = async (ids: string[]) => (await Promise.all(ids.map(async id => ({ id, answer: await toHost(id, { action: 'cancel-stop', id: action.id }) })))).filter(({ id, answer }) => !answer && told(id)?.state !== 'waiting').map(({ id }) => id)
    let left = await cancel((action.details as Details).machines)
    if (left.length) background(async () => { for (let turn = 0; turn < 40 && left.length && !closed; turn++) { await powerClock.sleep(powerTiming.slowMs, never); left = await cancel(left) } })
  }
  const quiet = (action: Action, sent: (machine: string) => boolean = () => false) => Promise.all((action.details as Details).machines.map(async id => ({ id, answer: await toHost(id, { action: 'prepare-stop', id: action.id, reason: (action.details as Details).reason ?? 'person', ...(sent(id) ? { sent: true } : {}) }) })))

  /** Waits, or less when somebody cancels, asks for it to be on, or the machine calls. */
  async function pause(action: Action, ms: number) {
    await powerClock.sleep(ms, new Promise<void>(done => { nudges.set(action.id, done) }))
    nudges.delete(action.id)
  }
  const nudge = (action: Action | undefined) => action && nudges.get(action.id)?.()
  class Stop extends Error { readonly why: Text; constructor(why: Text) { super(flat(why)); this.why = why } }
  const stopped = (action: Action) => { const { cancelled } = action.details as Details; if (closed) throw new Stop(say('O intermediador está encerrando.')); if (cancelled !== undefined) throw new Stop(say('Cancelada por {{name}}.', { name: cancelled || 'alguém' })) }

  /** "Esperar terminarem". Only what was in the plan is waited for: anything else, or somebody else, and it does not stop. */
  async function untilCalm(action: Action) {
    const details = action.details as Details, system: Asker = id => context.system(id)
    // The last call of each OTG tells everything, also what is only of one person. It may be half a minute old, so what is asked now goes together.
    const calls = () => details.machines.flatMap(id => told(id)?.work?.busy ?? []).filter(cuts).map(item => digest(keyOf(item)))
    let mine: string[] | undefined = details.keys
    for (;;) {
      stopped(action)
      if (powerClock.now() > action.until!) throw new Stop(say('O trabalho não terminou em 4 h. Nada foi parado.'))
      const fresh = details.machines.every(id => { const seen = told(id); return seen?.state === 'online' && seen.work && Date.now() - (seen.workAt ?? 0) < 90_000 })
      // Written only after every OTG told what it has: right after the relay opens nobody called yet, and what already ran would look new.
      if (fresh && !mine) { const first = await collect(action.machine, system, action.by.id ?? undefined); stopped(action); if (!first.mute.length) { mine = [...new Set([...calls(), ...first.keys.map(digest)])]; await save(action, { details: { ...action.details, keys: mine, people: first.people.map(({ id }) => id) } as Data }) } }
      if (fresh && mine && !calls().some(key => mine!.includes(key))) {
        const now = await collect(action.machine, system, action.by.id ?? undefined)
        stopped(action)
        if (!now.mute.length && !now.keys.some(key => mine!.includes(digest(key)))) {
          if (now.keys.length || calls().length) throw new Stop(say('Começou trabalho novo enquanto a máquina esperava. Nada foi parado.'))
          if (now.people.some(({ id }) => !(action.details as Details).people?.includes(id))) throw new Stop(say('Outra pessoa está usando a máquina. Nada foi parado.'))
          const { credential } = action.by, person = credential ? context.person(credential, action.machine) : null
          if (credential && !person?.can.includes('machines.power')) throw new Stop(say('Quem pediu não pode mais parar esta máquina. Nada foi parado.'))
          return
        }
      }
      await pause(action, powerTiming.waitStepMs)
    }
  }

  /** Every OTG of the machine gets quiet. A publication is waited for, whoever asked. Gives back the ones that said they are ready: the others are silent, and nobody knows what they do. */
  async function prepare(action: Action, calm: boolean): Promise<Set<string>> {
    const end = powerClock.now() + powerTiming.publishMs, details = action.details as Details
    for (;;) {
      stopped(action)
      const all = await quiet(action), busy: Busy[] = [], heard = new Set<string>()
      let wait = false
      for (const { id, answer } of all) {
        if (!answer) { if (told(id)?.state !== 'waiting' && !details.mute?.includes(id)) throw new Stop(say('A máquina deixou de responder antes de parar. Nada foi parado.')); continue }
        if (answer.status !== 200) throw new Stop(typeof answer.body.error === 'string' ? say(answer.body.error) : say('A máquina recusou o preparo para parar.'))
        const said = answer.body as StopReply
        busy.push(...said.busy)
        if (said.ready) heard.add(id); else wait = true
      }
      if (details.reason === 'idle' && (wait || busy.some(holds))) throw new Stop(say('A máquina voltou a trabalhar. Nada foi parado.'))
      if (calm && busy.some(cuts)) throw new Stop(say('Começou trabalho novo enquanto a máquina esperava. Nada foi parado.'))
      if (!wait) return heard
      if (powerClock.now() > end) throw new Stop(say('A publicação não terminou. Encerre-a pelo card e tente de novo.'))
      if (!action.why || action.state !== 'preparing') await keepGoing(action, { state: 'preparing', why: say('Esperando a publicação terminar.') })
      await pause(action, powerTiming.prepareStepMs)
    }
  }

  // ---------- stop and restart ----------

  async function keepConsole(link: Link) {
    const driver = accounts.driver(link.account)
    if (accounts.abilities(link.provider).console !== 'live-only') return
    const got = await within(driver.console(link.ref), 10_000)
    if (got && 'text' in got) { const { text, cut } = shown(got.text, accounts.words(link.account)); try { await store.keepConsole(keyOfLink(link), { text: context.secrets.seal('cloud', text, bound(link)), at: got.at ?? Date.now(), cut: cut || got.cut === true }) } catch { /* It is only a copy. */ } }
  }
  /** A console tells of the inside of a machine, also what no mask knows, so its copy is sealed like the keys. */
  const bound = (link: Link) => [TENANT, 'console', keyOfLink(link)]
  async function keptConsole(link: Link) {
    try { const kept = await store.console(keyOfLink(link)); return kept && { ...kept, text: context.secrets.open('cloud', kept.text, bound(link)) } } catch { return undefined }
  }

  /** sure: of who asked by a rule, one last time, with the machine quiet and nothing sent yet. What it answers is why not. */
  async function driveStop(action: Action, sure?: () => Promise<Text | undefined>) {
    const verb = action.action as 'stop' | 'restart', calm = action.state === 'waiting'
    try {
      if (calm) await untilCalm(action)
      await save(action, { state: 'preparing', why: null })
      await prepare(action, calm)
      const link = linkOf(action.machine)
      if (!link || link.provider + ':' + link.uid !== action.subject) throw new Stop(say('O vínculo com o provedor mudou. Nada foi parado.'))
      await keepConsole(link)
      const instance = await read(link)
      const why = differs(action.machine, link, instance) ?? cannot(action.machine, verb) ?? await panel.check(action.machine, [...instance.publicIps, ...same(action.machine).flatMap(id => look().get(id)?.addresses ?? [])])
      if (why) throw new Stop(why)
      if (verb === 'stop' && isOff(instance.state)) { await finish(action, 'done'); return }
      stopped(action)
      // From here the hosts stay quiet even without hearing the relay. After this line there is no way back, so it is written before the call.
      // Told so, a host says it is ready even while it publishes. So first each one answers without it, and one that was silent and comes back begins again.
      for (;;) {
        const heard = await prepare(action, calm), all = await quiet(action, id => heard.has(id))
        if (all.some(({ id, answer }) => answer ? heard.has(id) && !(answer.body as StopReply).ready : told(id)?.state === 'online' && !(action.details as Details).mute?.includes(id))) throw new Stop(say('A máquina recusou o preparo para parar.'))
        if (all.some(({ id, answer }) => answer && !heard.has(id))) continue
        if (all.some(({ answer }) => (answer?.body as StopReply | undefined)?.busy.some(({ kind }) => kind === 'publishing'))) throw new Stop(say(PUBLISHING))
        break
      }
      const no = await sure?.()
      if (no) throw new Stop(no)
      stopped(action)
      await save(action, { state: 'asked', calledAt: Date.now(), why: null })
      // Somebody gave up while this line was being written, and the provider was not called yet.
      stopped(action)
      note(action, 'started')
      try {
        const { follow = null } = await accounts.driver(link.account).act(link.ref, verb, action.id)
        await keepGoing(action, { follow, details: { ...action.details, sure: true } })
      } catch (error) {
        if (!(error instanceof CloudFailure)) throw error
        // Without an answer nobody knows whether it was obeyed: only the state of the machine will tell.
        if (error.problem !== 'unreachable') {
          const after = await within(read(link), 20_000)
          if (!after || (!after.busy && !isOff(after.state))) throw new Stop(say(error.message))
        }
      }
    } catch (error) {
      if (closed && !(error instanceof Stop && (action.details as Details).cancelled)) return
      await release(action).catch(() => {})
      await finish(action, 'failed', error instanceof Stop ? error.why : say(error instanceof HttpError ? error.message : 'Não deu para concluir. Nada foi parado.'))
      return
    }
    await follow(action)
  }

  /** The machine answers after the call, in another start of it where that can be known. */
  const back = (action: Action) => (action.details as Details).machines.some(id => {
    const seen = told(id), before = (action.details as Data).boots?.[id], called = (polls.get(id) ?? 0) > ((action.details as Data).polls?.[id] ?? 0)
    if (seen?.state !== 'online') return false
    // One that was off only calls after it is on. In a restart the one that calls may still be the one from before.
    return before && seen.bootId && seen.bootId !== before ? true : action.action === 'start' ? called : !(before && seen.bootId) && called && (action.details as Data).away === true
  })
  const boots = (group: string[]) => Object.fromEntries(group.map(id => [id, told(id)?.bootId ?? '']))

  async function moved(action: Action, link: Link, instance: CloudInstance) {
    const now = instance.publicIps
    if (!now.length || now.some(ip => link.ips.includes(ip)) || (action.details as Details).moved) return
    await store.saveLink({ ...link, ips: now, startedAt: store.link(link.machine)?.startedAt ?? link.startedAt }).catch(() => {})
    action.details = { ...action.details, moved: true }
    if (!link.ips.length) return
    const names = await within(services.names?.follow(action.machine, now[0]) ?? Promise.resolve(undefined), 20_000)
    // The names of the projects somebody does not reach are not told to them, only that there may be some. Without a person the notice goes to the administrators.
    const { id, credential } = action.by, who = id && credential ? context.person(credential, action.machine) : undefined, all = !id || who?.role === 'admin' || who?.projects === '*'
    tell(action, say('O IP de {{machine}} mudou', { machine: nameOf(action.machine) }), all && names?.left.length ? say('Agora é {{ip}}. Confira o ssh e os nomes {{names}}.', { ip: now[0], names: names.left.join(', ') }) : say('Agora é {{ip}}. Confira o ssh e os nomes que apontam para ela.', { ip: now[0] }))
  }

  /** Only reads, also after the relay fell in the middle: the request is never sent again. */
  async function follow(action: Action) {
    let renewed = powerClock.now(), away = false
    const since = action.calledAt ?? action.at, began = powerClock.now() - Math.max(0, Date.now() - since)
    let turned = action.state === 'otg' ? powerClock.now() : 0, resting = 0
    for (let first = true; !closed; first = false) {
      const age = powerClock.now() - began, isLate = action.state === 'late'
      if (!first) await pause(action, isLate ? powerTiming.lateStepMs : age < powerTiming.fastForMs ? powerTiming.fastMs : powerTiming.slowMs)
      if (closed || (!open.has(action.subject) && !late.has(action.subject))) return
      const details = action.details as Details, link = linkOf(action.machine)
      if (!away && details.machines.every(id => told(id)?.state !== 'online')) { away = true; action.details = { ...action.details, away: true } }
      if (action.action === 'restart' && back(action)) return finish(action, 'done')
      if (action.via === 'system') {
        const ended = await systemEnded(action)
        if (ended) { await release(action).catch(() => {}); return finish(action, 'failed', ended) }
        if (powerClock.now() - renewed >= powerTiming.renewMs) { renewed = powerClock.now(); await quiet({ ...action, details: { ...details, machines: details.machines.slice(1) } }) }
        if (age > 7 * powerTiming.hourMs) return finish(action, 'late', say('A máquina não confirmou o reinício.'))
        continue
      }
      if (!link) return finish(action, 'late', say('O vínculo com o provedor foi desfeito.'))
      // What another machine does says nothing about this one.
      if (keyOfLink(link) !== action.subject) return finish(action, 'late', say(LINK_CHANGED))
      // The host waits for ten minutes by itself. While the provider takes longer than that to turn it off, it stays quiet.
      if (action.action !== 'start' && !isLate && powerClock.now() - renewed >= powerTiming.renewMs) { renewed = powerClock.now(); await quiet(action, () => true) }
      let instance: CloudInstance | undefined
      try { instance = await read(link) } catch (error) { if (error instanceof CloudFailure && error.problem === 'not-found') return finish(action, 'failed', say(GONE)) }
      if (instance && instance.uid !== link.uid) return finish(action, 'failed', say('No provedor, este nome agora é de outra máquina. Vincule de novo.'))
      const target = action.action === 'stop' ? isOff(instance?.state ?? '') : instance?.state === 'running'
      if (action.action === 'stop' && instance && target) {
        await finish(action, 'done')
        // Read only now: it may have been asked for during the reading above.
        const { then } = action.details as Details
        if (then) background(() => startAfter(action.machine, then))
        return
      }
      if (action.action === 'start' && instance && target) {
        await moved(action, link, instance)
        // It is only a proof that this key turns it on when the provider took the request. It may have been on already, or somebody else did it.
        const proved = async () => { if ((action.details as Details).accepted) await store.saveLink({ ...linkOf(action.machine)!, startedAt: Date.now() }).catch(() => {}) }
        if (back(action)) { await proved(); return finish(action, 'done') }
        if (!turned) { turned = powerClock.now(); if (!isLate) await keepGoing(action, { state: 'otg', why: null }); await proved() }
        if (powerClock.now() - turned > powerTiming.otgMs && !(isLate && action.why?.text === SILENT)) await lateNow(action, SILENT)
      } else if (instance && !isLate) {
        const going = instance.busy || instance.state === 'starting' || instance.state === 'stopping'
        if (going && action.state === 'asked') { action.details = { ...action.details, sure: true }; await keepGoing(action, { state: 'machine' }) }
        const ended = action.follow && !going ? await within(accounts.driver(link.account).followed?.(link.ref, action.follow) ?? Promise.resolve('running'), powerTiming.askMs) : undefined
        if (ended === 'no-capacity') { if (action.action === 'start' && await roomLater(action)) return driveStart(action); await release(action).catch(() => {}); return finish(action, 'failed', say(PROBLEMS['no-capacity'][1])) }
        if (ended === 'failed') { await release(action).catch(() => {}); return finish(action, 'failed', say('O provedor não conseguiu concluir. Veja o log do provedor.')) }
        if (action.action === 'start' && instance.state === 'error' && action.state === 'machine') return finish(action, 'failed', say('O provedor não conseguiu ligar a máquina. Veja o log do provedor.'))
        // At rest and as it was, and nobody knows whether the request arrived. A first reading may still be old, so it takes a while to conclude.
        resting = going || (action.details as Details).sure ? 0 : resting || powerClock.now()
        if (resting && powerClock.now() - resting >= powerTiming.lostMs) { await release(action).catch(() => {}); return finish(action, 'failed', say('O provedor não recebeu o pedido. Nada mudou.')) }
      }
      if (action.state !== 'late' && action.state !== 'otg' && powerClock.now() - began > powerTiming.lateMs) await lateNow(action, UNCONFIRMED)
      if (powerClock.now() - began > powerTiming.lateMs + powerTiming.hourMs) return finish(action, 'late', action.why)
    }
  }
  const SILENT = 'A máquina ligou, mas o OTG não respondeu. Veja o log do provedor.', UNCONFIRMED = 'O provedor ainda não confirmou.'
  /** It goes on being looked at, and does not stand in the way of another request. */
  async function lateNow(action: Action, why: string) {
    if (open.get(action.subject) === action) open.delete(action.subject)
    late.set(action.subject, action)
    await leave(action, { state: 'late', why: say(why) })
    if (!(action.details as Details).told) { action.details = { ...action.details, told: true }; tell(action, say(why === SILENT ? '{{machine}} ligou sem o OTG' : '{{machine}}: sem confirmação', { machine: nameOf(action.machine) }), say(why)) }
  }

  /** The restart by the system is a task of the host. While it does not answer, it may be restarting. */
  async function systemEnded(action: Action): Promise<Text | undefined> {
    if (!action.follow || !answers(action.machine)) return
    const answer = await within((async () => context.ask(action.machine, context.system(action.machine), { method: 'GET', path: '/v1/tasks/' + action.follow }))(), powerTiming.askMs), task = answer?.status === 200 ? answer.body.task ?? answer.body : undefined
    return task?.state === 'failed' ? task.error ?? say('A máquina não reiniciou.') : task?.state === 'cancelled' ? say('O reinício foi cancelado.') : undefined
  }

  // ---------- start ----------

  /** Without room at the provider: what nobody asked for by hand waits and tries again, some times. A person is only told, and decides. */
  async function roomLater(action: Action): Promise<boolean> {
    const tries = action.details.tries ?? 0, wait = powerTiming.againMs[tries]
    if (action.by.kind === 'person' || wait === undefined) return false
    await save(action, { state: 'preparing', calledAt: null, follow: null, why: say('O provedor está sem vaga. O OTG tenta de novo sozinho.'), details: { ...action.details, tries: tries + 1 } })
    await pause(action, wait)
    return true
  }
  /** The number of the action. A second try has another one, or the provider would answer with the end of the first. */
  const turnId = ({ id, details: { tries } }: Action) => tries ? digest(id + ' ' + tries).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5') : id

  async function driveStart(action: Action) {
    try {
      for (let turn = 0; ; turn++) {
        stopped(action)
        const link = linkOf(action.machine)
        if (!link || keyOfLink(link) !== action.subject) throw new Stop(say('O vínculo com o provedor foi desfeito.'))
        const instance = await read(link).catch(error => { if (turn < 3 && error instanceof CloudFailure && ['unreachable', 'too-many'].includes(error.problem)) return undefined; throw error })
        if (instance && instance.uid !== link.uid) throw new Stop(say('No provedor, este nome agora é de outra máquina. Vincule de novo.'))
        if (instance?.state === 'running' && !instance.busy) { await save(action, { state: 'otg', why: null }); break }
        if (instance?.state === 'deleted') throw new Stop(say(GONE))
        // The providers refuse to turn on what is still turning off, so the request waits here.
        if (!instance || instance.busy || instance.state === 'stopping') {
          if (instance && action.why === null) await keepGoing(action, { why: say('Esperando a máquina terminar de parar.') })
          if (turn > 120) throw new Stop(say(PROBLEMS.busy[1]))
          await pause(action, powerTiming.fastMs)
          continue
        }
        await save(action, { state: 'asked', calledAt: Date.now(), why: null })
        if (!turn || !action.details.noted) { note(action, 'started'); action.details = { ...action.details, noted: true } }
        try {
          const { follow: id = null, already } = await accounts.driver(link.account).act(link.ref, 'start', turnId(action))
          await keepGoing(action, { follow: id, details: { ...action.details, sure: true, ...(already ? {} : { accepted: true }) } })
          if (!already) await noteRefusal(link, false)
          break
        } catch (error) {
          if (!(error instanceof CloudFailure)) throw error
          if (error.problem === 'denied') await noteRefusal(link, true)
          if (error.problem === 'unreachable') break
          if (error.problem === 'no-capacity' && await roomLater(action)) continue
          if (error.problem === 'busy' && turn <= 120) { await save(action, { state: 'preparing', calledAt: null }); await pause(action, powerTiming.fastMs) }
          else throw new Stop(say(error.message))
        }
      }
    } catch (error) {
      if (closed) return
      return finish(action, 'failed', error instanceof Stop ? error.why : say(error instanceof HttpError ? error.message : 'Não deu para concluir.'))
    }
    await follow(action)
  }

  // ---------- asking ----------

  async function begin(machine: string, what: PowerAction, via: Action['via'], by: PowerBy, state: ActionState, details: Partial<Details> = {}, more_: Partial<Action> = {}): Promise<Action> {
    const group = same(machine), subject = subjectOf(machine), ended = ending.get(subject)
    if (ended && !await ended.saved) { await store.saveAction(ended.action); if (ending.get(subject) === ended) ending.delete(subject) }
    const action: Action = {
      id: randomUUID(), machine, subject, action: what, via, state, by: byOf(by), at: Date.now(), calledAt: null, endedAt: null, until: null, boot: told(machine)?.bootId ?? null, follow: null, why: null,
      details: { machines: group, boots: boots(group), polls: Object.fromEntries(group.map(id => [id, polls.get(id) ?? 0])), ...details }, ...more_,
    }
    // One that nobody confirmed to be of this machine has a subject of its own, and it may be the same machine all the same.
    if (open.has(subject) || [...open.values()].some(({ details }) => (details as Details).machines.some(id => group.includes(id))) || !await store.addAction(action)) throw new HttpError(409, BUSY)
    // The one that was never confirmed is not looked at any more: what counts now is this one.
    const before = late.get(subject)
    if (before) { late.delete(subject); past.set(subject, [before, ...(past.get(subject) ?? [])]); await keepGoing(before, { endedAt: Date.now() }) }
    open.set(subject, action)
    return action
  }

  /** It was asked for in the middle of a stop. The login and the permission are looked at again: they may be gone since. */
  async function startAfter(machine: string, by: PowerBy): Promise<void> {
    const who = by.id && by.credential ? context.person(by.credential, machine) : undefined
    if (who !== undefined && (who?.id !== by.id || !who?.can.includes('machines.power'))) { note({ machine, action: 'start', by: byOf(by), via: 'provider' }, 'failed', say('Quem pediu para ligar não pode mais fazer isso. A máquina ficou parada.')); return }
    await start(machine, by)
  }
  /** Whoever asks turns on the whole machine, so they need the permission in every OTG of it, as to stop. What a rule asks is of the machine already. */
  async function start(machine: string, by: PowerBy): Promise<PowerAsked> {
    const link = linkOf(machine), out = by.id && by.credential ? outOfStart(machine, { id: by.id, credential: by.credential }) : undefined
    let refused = out ?? cannotStart(machine)
    if (link && !out && !open.has(subjectOf(machine))) {
      // What the key could do an hour ago may have been put right at the provider since.
      if (refused?.text === NO_START) { await readRights(link).catch(() => {}); refused = cannotStart(machine) }
      if (!refused && by.kind === 'person') { const now = await within(read(link), powerTiming.askMs); if (now?.uid === link.uid && now.state === 'running' && !now.busy) refused = say(ALREADY_ON) }
    }
    const going = open.get(subjectOf(machine))
    if (refused) { note({ machine, action: 'start', by: byOf(by), via: 'provider' }, 'failed', refused); return { refused } }
    // While it waits for room at the provider, a person who asks makes it try now.
    if (going?.action === 'start') { nudge(going); return { id: going.id } }
    if (going) {
      // It was not called yet, so to turn it on is only to give up on turning it off.
      if (!going.calledAt) { going.details = { ...going.details, cancelled: by.name ?? '' }; nudge(going); return { id: going.id } }
      if (going.action === 'restart') return { refused: say(BUSY) }
      // A request that was kept is not written here: it goes on being kept, asks again when the stop ends, and may be cancelled until then.
      if (by.kind !== 'wake') await keepGoing(going, { details: { ...going.details, then: by } })
      return { id: going.id }
    }
    const action = await begin(machine, 'start', 'provider', by, 'preparing')
    background(() => driveStart(action))
    return { id: action.id }
  }

  function planned(machine: string, who: Principal, id: unknown): Kept {
    forgetPlans()
    const kept = typeof id === 'string' ? plans.get(id) : undefined
    if (!kept || kept.used || kept.who !== who.id || kept.credential !== who.credential || kept.plan.machine !== machine || kept.plan.expiresAt < Date.now()) throw new HttpError(409, EXPIRED, { expired: true })
    return kept
  }
  async function run(machine: string, who: Principal, data: Data, origin?: string): Promise<void> {
    const kept = planned(machine, who, data.plan), { plan: { action, blocked, confirm, via } } = kept, by = personOf(who)
    const refuse = (status: number, why: Text, more_: Data = {}) => { note({ machine, action, by: byOf(by), via }, 'failed', why); return new HttpError(status, flat(why), more_) }
    if (data.when !== 'now' && data.when !== 'idle') throw new HttpError(400, 'Diga se é para parar agora ou esperar terminar.')
    if (blocked) throw refuse(409, blocked)
    if (data.when === 'idle' && kept.plan.waits === false) throw refuse(409, say('Não dá para esperar: esta máquina não diz o que está rodando nela. Pare agora ou deixe para depois.'))
    if (confirm && (typeof data.confirm !== 'string' || data.confirm.trim() !== confirm)) throw refuse(400, say('O nome digitado não é o do alvo. Nada foi feito.'))
    // One use, also for two clicks at the same time.
    kept.used = true
    let now: Kept
    try { now = await draft(machine, who, action, origin) } catch (error) { kept.used = undefined; throw error }
    if (now.plan.blocked) throw refuse(409, now.plan.blocked, { plan: keep(now) })
    if (via === 'provider' && now.target !== kept.target) throw refuse(409, say('O vínculo com o provedor mudou desde a prévia. Confira de novo qual máquina é.'), { plan: keep(now) })
    const news = now.keys.some(key => !kept.keys.includes(key)) || now.others > kept.others || now.mute.some(id => !kept.mute.includes(id)) || now.plan.via !== via || (now.plan.confirm && !confirm)
    if (news) throw refuse(409, say('A máquina começou outro trabalho desde a prévia. Confira de novo.'), { plan: keep(now) })
    if (now.people.some(id => !kept.people.includes(id))) throw refuse(409, say('Outra pessoa abriu esta máquina desde a prévia. Confira de novo.'), { plan: keep(now) })
    if (via === 'system') return bySystemNow(machine, who, by, data.when)
    const idle = data.when === 'idle', made = await begin(machine, action, 'provider', by, idle ? 'waiting' : 'preparing', { mute: now.mute, reason: 'person' }, idle ? { until: powerClock.now() + powerTiming.waitMs } : {})
    if (idle) await keepGoing(made, { why: say('Esperando terminar o que está rodando, por até 4 h.') })
    background(() => driveStop(made))
  }

  /** The other OTGs of the machine get quiet too. In the name of who asked: this is still the request. */
  async function quietOthers(machine: string, who: Principal, id: string) {
    for (const other of same(machine).slice(1)) {
      const person = context.person(who.credential, other), seen = told(other)
      if (!seen || seen.state === 'waiting') continue
      if (!person?.can.includes('machines.power')) throw new HttpError(409, OUT_STOP)
      const answer = seen.state === 'online' && seen.protocol >= PROTOCOL ? await within(context.ask(other, person, { method: 'POST', path: '/v1/machine', body: { action: 'prepare-stop', id, reason: 'person' } }), powerTiming.askMs) : undefined
      if (answer?.status === 200 && !(answer.body as StopReply).ready) { await within(context.ask(other, person, { method: 'POST', path: '/v1/machine', body: { action: 'cancel-stop', id } }), powerTiming.askMs); throw new HttpError(409, 'Há uma publicação em andamento no outro OTG desta máquina. Espere ela terminar.') }
    }
  }
  async function bySystemNow(machine: string, who: Principal, by: PowerBy, when: 'now' | 'idle') {
    const ops = (body: Data) => context.ask(machine, who, { method: 'POST', path: '/v1/ops', body }), plan = await ops({ action: 'plan', op: 'machine.reboot', params: { when } })
    if (plan.status !== 200 || plan.body.blocked) throw new HttpError(409, plan.body.blocked ? flat(plan.body.blocked) : plan.body.error ?? 'A máquina não aceitou o reinício.')
    const action = await begin(machine, 'restart', 'system', by, 'machine')
    try {
      await quietOthers(machine, who, action.id)
      const task = await ops({ action: 'run', plan: plan.body.id, ...(plan.body.confirm ? { confirm: plan.body.confirm } : {}) })
      if (task.status >= 300) throw new HttpError(409, task.body.error ?? 'A máquina não aceitou o reinício.')
      await keepGoing(action, { calledAt: Date.now(), follow: task.body.id ?? null, ...(when === 'idle' ? { why: say('Esperando as sessões e as tarefas terminarem, até 6 h.') } : {}) })
    } catch (error) { background(async () => { await release(action); await finish(action, 'failed', say(error instanceof HttpError ? error.message : 'A máquina não aceitou o reinício.')) }); throw error }
    note(action, 'started')
    background(() => follow(action))
  }

  /** Asked by a rule, which looked at everything before. Anything at all that holds the machine is a refusal, unless it is to cut what runs. */
  async function stop(machine: string, by: PowerBy, sure?: () => Promise<Text | undefined>, cut = false): Promise<PowerAsked> {
    look(true)
    const link = linkOf(machine), refuse = (refused: Text): PowerAsked => { note({ machine, action: 'stop', by: byOf(by), via: 'provider' }, 'failed', refused); return { refused } }
    if (!link) return refuse(say(NO_LINK))
    if (open.has(subjectOf(machine))) return refuse(say(BUSY))
    let instance: CloudInstance
    try { instance = await read(link); await readRights(link) } catch (error) { return refuse(say(error instanceof HttpError ? error.message : PROBLEMS.unreachable[1])) }
    const why = cannot(machine, 'stop') ?? await panel.check(machine, [...instance.publicIps, ...same(machine).flatMap(id => look().get(id)?.addresses ?? [])])
    if (why) return refuse(why)
    const now = await collect(machine, id => context.system(id))
    if (now.mute.length) return refuse(say(MUTE))
    if (!cut && (now.keys.length || now.acted || now.people.length)) return refuse(say('A máquina voltou a trabalhar. Nada foi parado.'))
    const action = await begin(machine, 'stop', 'provider', by, 'preparing', { reason: cut ? 'person' : 'idle' })
    background(() => driveStop(action, sure))
    return { id: action.id }
  }

  // ---------- the restart that already existed ----------

  /** "Reiniciar" by the system also exists apart from any provider. It goes through the same checks. */
  async function ops(machine: string, who: Principal, body: Data, next: () => Promise<Reply>): Promise<Reply> {
    if (body.action === 'plan' && body.op === 'machine.reboot') {
      const [answer, others, up] = await Promise.all([next(), collect(machine, id => context.person(who.credential, id), who.id), panel.isHere(machine) ? panel.comesBack(machine, who) : true])
      if (answer.status !== 200 || typeof answer.body.id !== 'string') return answer
      panel.notePlan(machine, body, answer)
      const notes = [...(answer.body.effects?.notes ?? []), ...(panel.isHere(machine) ? [say('O painel também sai do ar até ela voltar.')] : []), ...(same(machine).length > 1 ? [say('Há mais de um OTG nesta máquina, e todos param com ela.')] : []), ...(others.people.length ? [say('Outras pessoas estão com ela aberta: {{names}}.', { names: others.people.map(({ name }) => name).join(', ') })] : [])]
      return { ...answer, body: { ...answer.body, effects: { ...answer.body.effects, notes }, ...(up || answer.body.blocked ? {} : { blocked: say(ALWAYS) }) } }
    }
    if (body.action === 'plan') { const answer = await next(); panel.notePlan(machine, body, answer); return answer }
    if (body.action !== 'run' || !panel.restarts(machine, body.plan)) return next()
    if (panel.isHere(machine) && !await panel.comesBack(machine, who)) throw new HttpError(409, ALWAYS)
    const action = await begin(machine, 'restart', 'system', personOf(who), 'machine')
    const undo = (why: string) => background(async () => { await release(action); await finish(action, 'failed', say(why)) })
    try {
      await quietOthers(machine, who, action.id)
      const answer = await next()
      if (answer.status >= 300) { undo(typeof answer.body.error === 'string' ? answer.body.error : 'A máquina não aceitou o reinício.'); return answer }
      await keepGoing(action, { calledAt: Date.now(), follow: answer.body.id ?? null })
      note(action, 'started')
      background(() => follow(action))
      return answer
    } catch (error) { undo(error instanceof HttpError ? error.message : 'A máquina não aceitou o reinício.'); throw error }
  }

  // ---------- by itself ----------

  let ticking: NodeJS.Timeout | undefined, turning = false
  /** Reads each machine seldom while it answers, and more when it does not: it may have been stopped at the provider. */
  async function turn() {
    if (turning || closed) return
    turning = true
    try {
      for (const link of store.links()) {
        const key = link.provider + ':' + link.uid, reading = readings.get(key), online = answers(link.machine), since = Date.now() - (reading?.tried ?? 0)
        if (open.has(key) || late.has(key)) continue
        const due = online ? powerTiming.restMs : (told(link.machine)?.seenAt ?? 0) > (reading?.at ?? 0) ? powerTiming.fastMs : powerTiming.awayMs
        if (since < due || ['unreadable', 'expired'].includes(accounts.stateOf(accounts.known(link.account)))) continue
        const instance = await read(link).catch(() => undefined)
        const kept = rights.get(key)
        // A key that may not turn it on is asked about sooner: with the machine off, that is what keeps the button away.
        if (instance && !readings.get(key)?.problem && Date.now() - (kept?.at ?? 0) > (kept?.can.start === false && !online ? powerTiming.awayMs : powerTiming.rightsMs)) await readRights(link).catch(() => {})
      }
    } finally { turning = false }
  }
  function heard(machine: string) {
    polls.set(machine, (polls.get(machine) ?? 0) + 1)
    const action = actionOf(machine)
    if (action && (action.calledAt || action.state === 'otg') && action.action !== 'stop') nudge(action)
    look()
  }
  /** What was in course when the relay stopped. What had not been called is given up; the rest is only followed. */
  async function resume() {
    for (const action of await store.openActions(Date.now() - powerTiming.lateMs - powerTiming.hourMs)) {
      if (action.endedAt) continue
      ;(action.state === 'late' ? late : open).set(action.subject, action)
      action.details = { ...action.details, polls: {} }
      background(async () => {
        if (action.state === 'waiting') return driveStop(action)
        if (action.calledAt) return follow(action)
        // Right after the relay opens the hosts have not called yet, and they are quiet until the preparation ends by itself.
        if (action.action === 'start') return driveStart(action)
        await powerClock.sleep(powerTiming.slowMs, never)
        await release(action).catch(() => {})
        await finish(action, 'failed', say('O intermediador reiniciou antes de chamar o provedor. Nada mudou.'))
      })
    }
  }

  return {
    problemOf: (problem: CloudProblem): Text => say(PROBLEMS[problem][1]),
    view, report, outOfStart, start, stop, run, ops, heard, look, read, readRights, differs, holderOf, addressesOf, keptConsole, note, nameOf, personOf,
    reading: readingOf, current: (machine: string) => open.get(subjectOf(machine)),
    plan: async (machine: string, who: Principal, action: Exclude<PowerAction, 'start'>, origin?: string) => keep(await draft(machine, who, action, origin)),
    history: (machine: string) => (past.get(subjectOf(machine)) ?? []).concat(actionOf(machine) ?? []).sort((a, b) => b.at - a.at),
    adds(item: Parameters<CloudService['adds']>[0]) { more.push(item) },
    onAction(listener: (machine: string, action: PowerEntry) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    /** Another link, or another key: what was read with the one before says nothing. */
    forget(link: Link) { const key = link.provider + ':' + link.uid; readings.delete(key); rights.delete(key) },
    async open() {
      for (const link of store.links()) { const key = link.provider + ':' + link.uid; past.set(key, (await store.actions([key])).filter(({ state, endedAt }) => !OPEN.has(state) && endedAt)) }
      await resume()
      // It fell between the end of the stop and the start that somebody had already asked for.
      for (const link of store.links()) {
        const [last] = past.get(link.provider + ':' + link.uid) ?? [], then = last?.action === 'stop' && last.state === 'done' ? (last.details as Details).then : undefined
        if (then && last.endedAt! > Date.now() - powerTiming.lateMs && !open.has(last.subject)) background(() => startAfter(link.machine, then))
      }
      if (ticking) return
      outside.runInAsyncScope(() => { ticking = setInterval(() => { void turn() }, powerTiming.tickMs).unref(); void turn() })
    },
    close() { closed = true; clearInterval(ticking); for (const done of nudges.values()) done() },
  }
}
export type Power = ReturnType<typeof createPower>
