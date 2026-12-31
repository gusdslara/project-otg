import { AsyncResource } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { PROTOCOL, ROLES, type Principal, type Text } from '../../shared/contract.ts'
import type { PowerEntry, PowerReport, PowerView } from '../../shared/power.ts'
import type { Busy } from '../../shared/work.ts'
import { HttpError } from '../common.ts'
import type { MachineCard, RelayContext, WaitingCard } from '../relay-modules.ts'
import { FRESH_WORK_MS, blockOf, hearing, HIDDEN_SITE, type Block } from './blocks.ts'
import { acts, asleepAt, DAY, dueStart, HOUR, mayStopAt, MINUTE, nightOf, say, shownRule, wall } from './rule.ts'
import type { ReachCut } from './reach.ts'
import type { Cycle, KeptHold, KeptRule, PowerStore } from './store.ts'

/** The tests move these. now is what is written down; steady never jumps, and tells when now did. */
export const ruleClock = { now: () => Date.now(), steady: () => performance.now() }
export const ruleTiming = {
  tickMs: 15_000, /** Without a look for longer than this, nobody saw what happened. */ gapMs: 60_000, jumpMs: 30_000,
  actedMs: 5 * MINUTE, /** Right after the relay opens the machines have not called yet. */ bootMs: 60_000,
  /** To stop and come back for less than this does not pay. */ farMs: 30 * MINUTE,
  /** One that another relay was stopping, and nothing tells of it any more. */ orphanMs: 3 * MINUTE,
  lateStartMs: 2 * HOUR, againMs: 30 * MINUTE, watchMs: 1000,
}
const holding = ({ holds }: Busy) => holds !== false
/** What still holds it at an hour that forces: only somebody who asked for it to stay on. The rest is cut. */
const kept = (forced: boolean, list: Busy[]) => forced ? list.filter(({ kind }) => kind === 'hold') : list
/** The hour forces once, at its beginning. In one that somebody turned on in the middle of it, what they came to do ends first. */
const forces = (rule: KeptRule, night: { from: number } | undefined, cycle: Pick<Cycle, 'upSince'> | undefined): boolean => rule.sleep?.busy === 'force' && night !== undefined && !(cycle && cycle.upSince !== null && cycle.upSince >= night.from)
/** Both as the database gives them back, with their fields always in the same order. */
/** A month of a bill, whole on. */
const MONTH_HOURS = 730
const same = (one: KeptRule | undefined, other: KeptRule) => JSON.stringify(one) === JSON.stringify(other)
const said = new Map<string, number>()
/** A round comes every few seconds, and a database that is out for an hour is one piece of news. */
export const complain = (error: unknown) => {
  const text = error instanceof HttpError ? error.message : error instanceof Error ? error.name + ': ' + error.message.slice(0, 200) : 'erro desconhecido', now = performance.now()
  if (now - (said.get(text) ?? -Infinity) < 10 * MINUTE) return
  if (said.size > 50) said.clear()
  said.set(text, now)
  console.error('Energia:', text)
}
export const quietly = (work: Promise<unknown>) => { work.catch(complain) }

interface Seen {
  /** What only the relay knows, by OTG. */
  relay: Map<string, Busy[]>
  /** Everything that holds the machine, of every OTG of it. */
  holds: Busy[]; idleSince: number; block?: Block; view?: PowerView
  /** When the limit of the AI ends, for the cards that let it stop meanwhile. */
  back: number | null
  /** Released for a machine that is not there to take them. */
  released: { id: string; title: string }[]
}
type Shown = { lead: string; idle?: PowerView['idle']; site?: Block['site']; relay: Map<string, Busy[]>; state?: Cycle['state'] }

/** Counts how long nothing runs in each machine, warns, stops it and turns it on again. It decides, and the cloud does it with its own checks. */
export function createCycle({ context, store, reach }: { context: RelayContext; store: PowerStore; reach: ReachCut }) {
  const { services, told, machines, profile } = context, outside = new AsyncResource('energia'), opened = performance.now()
  /** By machine, how it was at the last look. The screens read from here, as they ask at every moment. */
  const shown = new Map<string, Shown>()
  /** What a warning says has to be on the screens at once: they are told when the phase or its hour changes. */
  const sign = (one?: Shown) => [one?.state, one?.idle?.phase, one?.idle?.phase === 'warning' ? one.idle.until : ''].join()
  function show(machine: string, next: Shown) {
    const news = sign(shown.get(machine)) !== sign(next)
    shown.set(machine, next)
    if (news) context.relist(machine)
  }
  /** The two clocks at the last look of this process. */
  const marks = new Map<string, { now: number; steady: number }>(), came = new Set<string>()
  /** Between the decision and the answer of the cloud. */
  const calling = new Set<string>(), stopping = new Map<string, string>(), ended = new Map<string, PowerEntry[]>(), looking = new Map<string, Promise<void>>(), again = new Set<string>()
  let closed = false, timer: NodeJS.Timeout | undefined, turning: Promise<void> | undefined

  const groupOf = (machine: string) => services.cloud?.same(machine) ?? [machine]
  /** The rule of the machine, whichever OTG of it has it. With two, the one that never stops. */
  function ruleOf(machine: string): { lead: string; rule: KeptRule } | undefined {
    const found = groupOf(machine).sort().flatMap(lead => { const rule = store.rule(lead); return rule ? [{ lead, rule }] : [] })
    return found.find(({ rule }) => !acts(rule)) ?? found[0]
  }
  /** The one that answers for the whole machine: one that is linked, as another may only say that it is there. */
  const leadOf = (machine: string) => { const rule = ruleOf(machine), group = groupOf(machine).sort(); return rule?.lead ?? group.find(id => services.cloud?.link(id)) ?? group[0]! }
  /** Each OTG of the machine as this person sees it. */
  const seenBy = (machine: string, who: Principal) => services.cloud?.seen(machine, who) ?? [{ id: machine, who }]
  /** What runs in each of them, cut for this person. */
  const cutFor = (machine: string, who: Principal, list: (id: string) => Busy[]) => seenBy(machine, who).flatMap(({ id, who: as }) => as ? reach.cut(as, id, list(id)) : list(id).map(reach.hidden))
  function nameOf(machine: string): string { return context.accounts.machines({ hash: '', kind: 'web' }).find(({ id }) => id === machine)?.name ?? machines.get(machine)?.name ?? machine }

  // ---------- what holds it ----------

  const holdText = ({ kind, by, note }: KeptHold): Text => {
    const name = by?.name ?? ''
    return kind === 'today' ? say('Hoje não, por {{name}}', { name }) : note ? say('Mantida ligada por {{name}}: {{note}}', { name, note }) : say('Mantida ligada por {{name}}', { name })
  }
  /** What the relay knows and the machine does not. A board that cannot be read holds it: nobody knows. Without the database it throws, and nothing is decided. */
  async function relaySigns(group: string[], rule: Pick<KeptRule, 'backForLimit' | 'personHours'>): Promise<Pick<Seen, 'relay' | 'back' | 'released'>> {
    const relay = new Map<string, Busy[]>(), released: Seen['released'] = [], now = ruleClock.now()
    let back: number | null = null
    const { holds, jobs } = await store.asked(now), linked = services.cloud?.link(group[0]!)?.uid
    for (const id of group) {
      // One that only says it is in this machine holds it, and does not turn it on.
      const sure = services.cloud?.link(id)?.uid === linked
      const list: Busy[] = [], work = told(id)?.work?.busy ?? [], projects = profile(id)?.projects ?? [], projectOf = (path: string) => ({ project: projects.find(ref => ref.path === path)?.id ?? null })
      let cards: MachineCard[] = [], waiting: WaitingCard[] = []
      try { [cards, waiting] = await Promise.all([context.cards(id), context.waiting(id)]) } catch (error) { complain(error); list.push({ kind: 'unknown', what: say('Não deu para conferir os cards.') }) }
      for (const card of cards) {
        if (card.claimable) { if (sure) released.push(card); list.push({ kind: 'card', what: say('Card “{{title}}”, que esta máquina pode pegar', { title: card.title }), ...projectOf(card.project) }) }
        // The machine tells its own better. Without any there, the board still has it as held.
        else if (!work.some(({ kind }) => ['card', 'test', 'publishing', 'question'].includes(kind))) list.push({ kind: card.stage === 'publishing' ? 'publishing' : 'card', what: say(card.stage === 'publishing' ? 'Card “{{title}}”, publicando' : 'Card “{{title}}”, em andamento', { title: card.title }), ...projectOf(card.project) })
      }
      for (const card of waiting) {
        if (card.waits === 'person') { const until = card.at + rule.personHours * HOUR; if (until > now) list.push({ kind: 'question', what: say('Card “{{title}}”, esperando uma pessoa', { title: card.title }), until, ...projectOf(card.project) }) }
        else if (sure && rule.backForLimit && card.at - now >= ruleTiming.farMs) back = Math.min(back ?? Infinity, card.at)
        else list.push({ kind: 'card', what: say('Card “{{title}}”, esperando o limite da IA', { title: card.title }), until: card.at, ...projectOf(card.project) })
      }
      for (const job of jobs) if (job.machine === id) list.push({ kind: 'queue', what: say('Pedido guardado de {{name}}', { name: job.user.name }), until: job.expiresAt, owner: job.user.id, id: job.id })
      for (const hold of holds) if (hold.machine === id) list.push({ kind: 'hold', what: holdText(hold), ...(hold.until === null ? {} : { until: hold.until }), since: hold.at, id: hold.id, owner: hold.by?.id ?? null })
      const acted = context.acted(id)
      if (acted !== undefined && Date.now() - acted < ruleTiming.actedMs && !work.some(({ kind }) => kind === 'person')) list.push({ kind: 'person', what: say('Alguém usou esta máquina há pouco'), until: acted + ruleTiming.actedMs })
      relay.set(id, list)
    }
    return { relay, back, released }
  }
  async function assess(lead: string, rule: KeptRule | undefined): Promise<Seen> {
    const group = groupOf(lead), view = services.cloud?.view(lead, context.system(lead)), on = !view || !isOff(view), signs = await relaySigns(group, rule ?? { backForLimit: false, personHours: 12 })
    const heard = new Map(group.map(id => [id, hearing(context, id) === 'fresh' ? told(id)?.work : undefined])), holdsOf = (id: string) => [...heard.get(id)?.busy.filter(holding) ?? [], ...signs.relay.get(id) ?? []]
    let block = await blockOf(context, lead, group, view, on)
    if (!block && on && !holdsOf(lead).length && group.some(id => holdsOf(id).length)) block = { block: 'other', why: say('Outro OTG desta mesma máquina ainda está trabalhando.'), fix: say('Espere ele terminar.') }
    return { ...signs, ...(block ? { block } : {}), ...(view ? { view } : {}), holds: group.flatMap(holdsOf), idleSince: Math.max(0, ...[...heard.values()].map(work => work?.idleSince ?? 0)) }
  }
  const isOff = ({ state }: Pick<PowerView, 'state'>) => state === 'stopped' || state === 'stopped-billed'
  const flowing = (view: PowerView | undefined) => view?.flow && view.flow.step !== 'refused' && view.flow.step !== 'late' ? view.flow : undefined

  // ---------- one look ----------

  type Result = { do: 'stop'; hour: boolean; forced: boolean } | { do: 'start'; why: 'hour' | 'card' | 'limit' } | { do: 'warn'; until: number; minutes: number; hour: boolean; forced: boolean } | { do: 'calm' } | { do: 'full' } | { do: 'note' } | undefined

  /** Production is the most careful of the two: one that becomes it stops nothing until somebody says so, with its name typed. */
  async function settle(lead: string, rule: KeptRule): Promise<KeptRule> {
    const production = services.cloud?.production(lead) ?? false
    if (production === Boolean(rule.production) || !acts(rule)) return rule
    const { production: _, observing, sleep, ...rest } = rule
    if (!production) { const next = { ...rest, ...(observing ? { observing } : {}), ...(sleep ? { sleep } : {}) }; await store.saveRule(lead, next, null); return store.rule(lead)! }
    const next: KeptRule = { ...rest, mode: 'never', ...(sleep ? { sleep: { ...sleep, on: false } } : {}) }
    await store.saveRule(lead, next, null)
    await store.forgetCycle(lead, ruleClock.now())
    await letGo(lead)
    context.audit({ user: null, ip: null, machine: lead, action: 'power rule', target: nameOf(lead), result: 'ok', detail: 'A máquina virou produção e voltou para nunca parar sozinha.' })
    context.tellAdmins({ title: say('{{machine}} não para mais sozinha', { machine: nameOf(lead) }), body: say('Ela virou uma máquina de produção. Para parar sozinha, a regra precisa ser aceita de novo.'), hash: hashOf(lead) })
    return store.rule(lead)!
  }
  const hashOf = (machine: string) => '#/maquinas/' + encodeURIComponent(machine)

  /** news: what had already ended before `seen` was read. What ends later is for the next look, which reads the machine again. */
  async function step(lead: string, rule: KeptRule, seen: Seen, news: PowerEntry[]): Promise<{ cycle: Cycle; result: Result } | undefined> {
    const now = ruleClock.now(), steady = ruleClock.steady(), mark = marks.get(lead), jumped = Boolean(mark && Math.abs(now - mark.now - (steady - mark.steady)) > ruleTiming.jumpMs)
    marks.set(lead, { now, steady })
    const { view, block, holds } = seen, off = view ? isOff(view) : false, flow = flowing(view)
    return store.cycle<{ cycle: Cycle; result: Result } | undefined>(lead, now, async (before, keep) => {
      // Somebody changed it since this look began, here or in another relay: what was seen was for the other one.
      if (!same(keep.rule, rule)) { again.add(lead); return { cycle: before, result: undefined } }
      const cycle: Cycle = { ...before, beat: now }, minutes = (from: number) => Math.round((now - from) / MINUTE)
      const to = (state: Cycle['state']) => { if (cycle.state !== state) Object.assign(cycle, { state, since: now }) }
      const reset = () => { Object.assign(cycle, { idleSince: null, warnUntil: null }) }
      const close = async () => { if (cycle.observation) { await keep.ended(cycle.observation, now); cycle.observation = null } }
      const done = (result?: Result) => ({ cycle, result: { cycle, result } })
      const gap = jumped || now < before.beat - 1000 || now - before.beat > ruleTiming.gapMs
      const today = wall(now, rule.zone).date
      if (cycle.day !== today) Object.assign(cycle, { day: today, starts: 0, stops: 0 })
      let failed = false
      for (const { action, state, by } of news) {
        // The ones that nobody asked for were counted when they were decided.
        if (action === 'start' && state === 'done' && by.kind !== 'schedule') cycle.starts++
        if (action === 'stop' && (by.kind === 'idle' || by.kind === 'schedule')) { if (state !== 'done') failed = true; else if (by.kind === 'idle') cycle.stops++ }
      }
      const from = cycle.scheduled ?? now, due = dueStart(rule, Math.min(from, now), now)
      cycle.scheduled = now

      if (flow) {
        to(flow.action === 'start' || (flow.action === 'restart' && flow.step !== 'preparing') ? 'starting' : flow.step === 'preparing' ? 'preparing' : 'stopping')
        reset()
        await close()
        return done()
      }
      if (off) {
        const idle = view!.stoppedBy?.kind === 'idle'
        if (cycle.state !== 'stopped') { await close(); if (idle) { cycle.observation = randomUUID(); await keep.observe({ id: cycle.observation, at: Math.min(now, view!.stoppedBy!.at), why: cycle.why ?? say('Nada rodava nela.'), stopped: true }) } }
        to('stopped')
        reset()
        if (!idle) cycle.back = null
        const asleep = asleepAt(rule, now), why = due !== undefined && now - due < ruleTiming.lateStartMs ? 'hour' : asleep ? undefined : idle && cycle.back !== null && now >= cycle.back ? 'limit' : idle && rule.cards === 'schedule' && seen.released.length && !(rule.hours && mayStopAt(rule, now)) ? 'card' : undefined
        // Who only observes calls the provider for nothing, and who never stops by itself does not turn itself on either.
        if (!acts(rule)) return done()
        if (rule.observing) return done(why === 'hour' ? { do: 'note' } : undefined)
        if (!why || !view!.can.start.ready || (cycle.retry !== null && now < cycle.retry && why !== 'hour')) return done()
        if (cycle.starts >= rule.startsPerDay) { cycle.retry = now + ruleTiming.againMs; return done({ do: 'full' }) }
        Object.assign(cycle, { starts: cycle.starts + 1, back: null, retry: now + ruleTiming.againMs })
        to('starting')
        return done({ do: 'start', why })
      }
      if (['preparing', 'stopping', 'starting', 'stopped'].includes(cycle.state)) {
        // The answer of the cloud is on its way here, or it is another relay that is doing it.
        if (!failed && cycle.state !== 'stopped' && (calling.has(lead) || now - cycle.since < ruleTiming.orphanMs) && !(cycle.state === 'starting' && !block)) return done()
        if (cycle.state !== 'preparing') cycle.upSince = now
        await close()
        reset()
        to('active')
      }
      if (failed) { reset(); cycle.retry = now + ruleTiming.againMs }
      if (came.delete(lead)) { cycle.upSince = now; reset() }
      const next = rule.observing ? undefined : nightOf(rule, now), warnMs = rule.warnMin * MINUTE, near = next && now >= next.from - warnMs ? next : undefined, forced = forces(rule, near, cycle)
      if (!acts(rule) || block || kept(forced, holds).length) {
        const warned = cycle.state === 'warning'
        await close()
        reset()
        to('active')
        return done(warned ? { do: 'calm' } : undefined)
      }
      // From the first time it was seen at rest, or later if the machine says so: what nobody saw does not count.
      cycle.idleSince = jumped ? now : Math.min(now, Math.max(cycle.idleSince ?? now, seen.idleSince))
      const begins = Math.max(cycle.idleSince, cycle.upSince === null ? 0 : cycle.upSince + rule.graceMin * MINUTE), warnAt = begins + rule.afterMin * MINUTE, may = rule.mode === 'idle' && mayStopAt(rule, now)
      // In its hour nobody waits for the time without work. One that could not be stopped is tried again only after a while.
      const hour = near !== undefined && (forced || now >= begins) && (cycle.retry === null || now >= cycle.retry)
      cycle.why = hour ? say('Era o horário de ela ficar desligada.') : say('Nada rodava nela havia {{minutes}} min.', { minutes: minutes(cycle.idleSince) })
      if (rule.observing) {
        to('idle')
        if (cycle.observation === null && ((may && now >= warnAt + warnMs) || (asleepAt(rule, now) && now >= begins))) { cycle.observation = randomUUID(); await keep.observe({ id: cycle.observation, at: now, why: cycle.why, stopped: false }) }
        return done()
      }
      if (!hour && (now < warnAt || !may)) { const warned = cycle.state === 'warning'; to('idle'); cycle.warnUntil = null; return done(warned ? { do: 'calm' } : undefined) }
      // A warning that nobody could see is no warning, so it begins whole again.
      // One that began for lack of use before the hour, and is now about to cut something, is another one too.
      if (cycle.state !== 'warning' || cycle.warnUntil === null || gap || (forced && holds.length && cycle.warnUntil < near!.from)) {
        to('warning')
        cycle.since = now
        cycle.warnUntil = now + warnMs
        return done({ do: 'warn', until: cycle.warnUntil, minutes: minutes(cycle.idleSince), hour, forced: forced && holds.length > 0 })
      }
      if (now < cycle.warnUntil) return done()
      cycle.back = seen.back
      to('preparing')
      cycle.warnUntil = null
      calling.add(lead)
      const there = near !== undefined && now >= near.from
      return done({ do: 'stop', hour: hour && there, forced: forced && there })
    }).then(found => { if (found && news.length) ended.set(lead, (ended.get(lead) ?? []).filter(item => !news.includes(item))); return found }, error => { calling.delete(lead); throw error })
  }

  /** A look of a machine at a time. What happens in the middle of one asks for another. */
  function look(machine: string): Promise<void> {
    const lead = leadOf(machine), now = looking.get(lead)
    if (now) { again.add(lead); return now }
    const run = outside.runInAsyncScope(async () => {
      try { do { again.delete(lead); await lookAt(lead) } while (again.has(lead) && !closed) } finally { looking.delete(lead) }
    })
    looking.set(lead, run)
    return run
  }
  async function lookAt(lead: string) {
    if (closed || !store.ready() || !machines.get(lead)) return
    try { await decide(lead) } catch (error) {
      // What the screens had is of another moment, and a count that nobody keeps is not shown as if it went on.
      const rule = store.rule(lead), why = say('Não deu para conferir os pedidos guardados: o banco do painel não respondeu.')
      for (const id of groupOf(lead)) show(id, { lead, relay: new Map([[lead, [{ kind: 'unknown', what: why }]]]), ...(rule && acts(rule) ? { idle: { phase: 'busy', why } } : {}) })
      throw error
    }
  }
  async function decide(lead: string) {
    // Another relay over the same database may have changed them.
    await store.readRules()
    if (leadOf(lead) !== lead) return
    const group = groupOf(lead), news = ended.get(lead) ?? [], written = store.rule(lead), rule = written && await settle(lead, written), seen = await assess(lead, rule)
    // The machines take some seconds to call again. The count waits for them, and does not begin again because of that.
    if (rule && seen.block?.block === 'silent' && performance.now() - opened < ruleTiming.bootMs) { for (const id of group) show(id, { lead, relay: seen.relay, ...(!acts(rule) ? {} : { idle: { phase: 'blocked', block: seen.block.block, why: seen.block.why, fix: seen.block.fix } }) }); return }
    const found = rule && await step(lead, rule, seen, news), cycle = found?.cycle ?? (rule ? await store.cycleOf(lead) : undefined)
    const idle = rule && idleOf(rule, seen, cycle)
    for (const id of group) show(id, { lead, relay: seen.relay, ...(idle ? { idle } : {}), ...(idle?.phase === 'blocked' && seen.block?.site ? { site: seen.block.site } : {}), ...(cycle ? { state: cycle.state } : {}) })
    if (seen.view && isOff(seen.view) && (rule?.cards ?? 'ask') === 'ask') askForCards(lead, seen.released)
    const result = found?.result
    if (result?.do === 'warn') warn(lead, result)
    if (result?.do === 'calm') calm(lead)
    if (result?.do === 'stop') await stopNow(lead, rule!, result)
    if (result?.do === 'note') context.audit({ user: null, ip: null, machine: lead, action: 'power rule', target: nameOf(lead), result: 'ok', detail: 'Teria ligado agora, pela hora marcada. A regra ainda só observa.' })
    if (result?.do === 'full') context.notify('admins', { machine: lead, title: say('{{machine}} não ligou sozinha', { machine: nameOf(lead) }), body: say('Ela já ligou {{count}} vezes hoje, que é o limite da regra. Uma pessoa ainda pode ligá-la.', { count: rule!.startsPerDay }), tag: 'power-full:' + lead, hash: hashOf(lead), key: cycle!.day ?? '' })
    if (result?.do === 'start') {
      const asked = await services.cloud!.start(lead, { kind: 'schedule' })
      if ('refused' in asked) {
        await store.cycle(lead, ruleClock.now(), async before => ({ cycle: { ...before, state: 'stopped', why: asked.refused }, result: undefined }))
        context.notify('admins', { machine: lead, title: say('{{machine}} não ligou sozinha', { machine: nameOf(lead) }), body: asked.refused, tag: 'power-start:' + lead, hash: hashOf(lead), key: String(cycle!.scheduled) })
      }
    }
  }

  function idleOf(rule: KeptRule, { block, holds, view }: Seen, cycle: Cycle | undefined): PowerView['idle'] {
    if (!acts(rule)) return { phase: 'off' }
    // Off, or on its way: that is told by the state itself.
    if (view && (isOff(view) || flowing(view))) return undefined
    const since = cycle?.idleSince ?? undefined
    if (block) return { phase: 'blocked', block: block.block, why: block.why, fix: block.fix }
    if (rule.observing) return { phase: 'watching', until: rule.observing.until, ...(since ? { since } : {}) }
    const now = ruleClock.now(), warnMs = rule.warnMin * MINUTE, night = nightOf(rule, now), near = night && now >= night.from - warnMs ? night : undefined
    if (cycle?.state === 'warning' && cycle.warnUntil && near) return { phase: 'warning', until: cycle.warnUntil, asleep: near.to, ...(since ? { since } : {}), why: forces(rule, near, cycle) && holds.length ? say('Chegou o horário de ela ficar desligada. O que estiver rodando para junto.') : say('Chegou o horário de ela ficar desligada.') }
    if (holds.length || !cycle || !since) return { phase: 'busy' }
    if (cycle.state === 'warning' && cycle.warnUntil) return { phase: 'warning', until: cycle.warnUntil, since, ...(cycle.why ? { why: cycle.idleSince === null ? cycle.why : say('Nada roda nela há {{minutes}} min.', { minutes: Math.max(0, Math.round((ruleClock.now() - cycle.idleSince) / MINUTE)) }) } : {}) }
    const begins = Math.max(since, cycle.upSince === null ? 0 : cycle.upSince + rule.graceMin * MINUTE), at = begins + rule.afterMin * MINUTE, free = rule.mode === 'idle' && mayStopAt(rule, Math.max(at, now))
    // Whichever comes first: the hour, or the time without work.
    const bed = night && Math.max(night.from - warnMs, begins, cycle.retry ?? 0)
    if (bed !== undefined && !(free && at <= bed)) return { phase: 'idle', until: bed, since }
    return free ? { phase: 'idle', until: at, since } : { phase: 'idle', since, why: say('Só para dentro do horário escolhido.') }
  }

  // ---------- telling ----------

  const workers = (machine: string) => (context.directory?.active() ?? []).filter(({ id, role }) => role === 'admin' || context.directory!.reach(id, machine)).map(({ id }) => id)
  /** The ones who work in it, apart by whether they may stop it: each gets only the buttons that do something for them. */
  function audiences(lead: string): { users: string[]; stops: boolean; tag: string }[] {
    const all = workers(lead), may = (id: string) => { const user = context.directory!.user(id)!; return user.role === 'admin' || ROLES[user.role].can.includes('machines.power') || (ROLES[user.role].grantable.includes('machines.power') && context.directory!.reach(id, lead)?.extras.includes('machines.power') === true) }
    return [{ users: all.filter(may), stops: true, tag: 'power-idle:' + lead }, { users: all.filter(id => !may(id)), stops: false, tag: 'power-idle:' + lead + ':adiar' }].filter(({ users }) => users.length)
  }
  function warn(lead: string, { until, minutes, hour, forced }: { until: number; minutes: number; hour: boolean; forced: boolean }) {
    const machine = nameOf(lead), left = Math.max(1, Math.round((until - ruleClock.now()) / MINUTE))
    for (const { users, stops, tag } of audiences(lead)) context.notify(users, {
      machine: lead, can: 'sessions.write', title: say('{{machine}} para em {{minutes}} min', { machine, minutes: left }), body: forced ? say('Chegou o horário de ela ficar desligada. O que estiver rodando para junto.') : hour ? say('Chegou o horário de ela ficar desligada.') : say('Nada roda nela há {{minutes}} min.', { minutes }), tag, hash: hashOf(lead), key: String(until), until,
      actions: [{ id: 'delay', title: say('Adiar 1 h') }, { id: 'today', title: say('Hoje não') }, ...(stops ? [{ id: 'stop', title: say('Parar agora') }] : [])],
    })
  }
  const calm = (lead: string) => { for (const { users, tag } of audiences(lead)) context.notify(users, { machine: lead, can: 'sessions.write', title: say('{{machine}} continua ligada', { machine: nameOf(lead) }), body: say('Ela voltou a trabalhar, ou alguém pediu.'), tag, hash: hashOf(lead), clear: true, silent: true, key: 'calm:' + ruleClock.now() }) }
  function askForCards(lead: string, cards: Seen['released']) {
    for (const { id, title } of cards.slice(0, 5)) context.notify('admins', { machine: lead, title: say('Um card espera {{machine}} ligar', { machine: nameOf(lead) }), body: say('“{{title}}” foi solto para ela, que está parada.', { title }), tag: 'power-card:' + id, hash: hashOf(lead), key: id })
  }

  // ---------- the stop ----------

  type Stop = { hour: boolean; forced: boolean }
  const NO_MORE = say('A regra mudou. Nada foi parado.')
  /** Why the rule that decided it does not allow it any more, as it is written now: changed by a person here or in another relay, out of its hours, or of a machine that became one of production. */
  async function forbids(lead: string, decided: KeptRule, hour: boolean): Promise<Text | undefined> {
    await store.readRules()
    const now = ruleOf(lead)
    if (now?.lead !== lead || !same(now.rule, decided) || !acts(now.rule) || now.rule.observing) return NO_MORE
    if (services.cloud!.production(lead) && !now.rule.production) return say('Ela virou uma máquina de produção. Para parar sozinha, a regra precisa ser aceita de novo.')
    return (hour ? asleepAt(now.rule, ruleClock.now()) : now.rule.mode === 'idle' && mayStopAt(now.rule, ruleClock.now())) ? undefined : say('Só para dentro do horário escolhido.')
  }
  /** The rule and what only the relay knows, of this one or of another over the same database. */
  async function prevents(lead: string, rule: KeptRule, { hour, forced }: Stop): Promise<Text | undefined> {
    const no = await forbids(lead, rule, hour)
    return no ?? ([...(await relaySigns(groupOf(lead), rule)).relay.values()].some(list => kept(forced, list).length) ? say('A máquina voltou a trabalhar. Nada foi parado.') : undefined)
  }
  /** Everything again, right before. From here the cloud asks the machines, and here what only the relay knows is looked at until the provider is called. */
  async function stopNow(lead: string, rule: KeptRule, how: Stop) {
    const giveUp = async (why: Text) => { await store.cycle(lead, ruleClock.now(), async before => ({ cycle: { ...before, state: 'active', since: ruleClock.now(), idleSince: null, warnUntil: null, back: null, ...(how.hour ? { retry: ruleClock.now() + ruleTiming.againMs } : {}), why }, result: undefined })) }
    try {
      const no = await forbids(lead, rule, how.hour), seen = await assess(lead, rule)
      if (no || seen.block || kept(how.forced, seen.holds).length) { calling.delete(lead); await giveUp(no ?? (seen.block?.site ? HIDDEN_SITE : seen.block?.why) ?? say('A máquina voltou a trabalhar. Nada foi parado.')); calm(lead); return }
      const asked = await context.unattended(() => services.cloud!.stop(lead, { kind: how.hour ? 'schedule' : 'idle' }, () => prevents(lead, rule, how), how.forced))
      if ('refused' in asked) { calling.delete(lead); await giveUp(asked.refused); return }
      stopping.set(lead, asked.id)
    } catch (error) { calling.delete(lead); await giveUp(say('Não deu para concluir. Nada foi parado.')).catch(() => {}); throw error } finally { calling.delete(lead) }
    quietly(watch(lead, rule, how))
  }
  const preparing = (lead: string) => { const { flow } = services.cloud!.view(lead, context.system(lead)) ?? {}; return flow?.action === 'stop' && flow.step === 'preparing' }
  async function watch(lead: string, rule: KeptRule, how: Stop) {
    try {
      while (!closed && preparing(lead)) {
        // Without the database nobody knows, and that is not a yes.
        const no = await prevents(lead, rule, how).catch(() => say('Não deu para conferir os pedidos guardados.'))
        if (no && preparing(lead)) { await services.cloud!.start(lead, { kind: 'person' }); return }
        await new Promise(done => setTimeout(done, ruleTiming.watchMs))
      }
    } finally { stopping.delete(lead) }
  }
  /** The rule does not stop it any more. A stop of the rule that is still getting ready ends here; one that the cloud is only beginning asks the rule again before it calls the provider. */
  async function letGo(lead: string) { if (stopping.has(lead) && preparing(lead)) await services.cloud!.start(lead, { kind: 'person' }) }
  /** Somebody asked for it to stay on. The provider may already have been called, and then there is no way back: false. */
  function interrupt(machine: string, name: string): Promise<boolean> {
    const lead = leadOf(machine)
    return outside.runInAsyncScope(async () => {
      const { flow } = services.cloud?.view(lead, context.system(lead)) ?? {}
      if (flow?.action !== 'stop' || !stopping.has(lead)) return !flowing(services.cloud?.view(lead, context.system(lead)))
      if (flow.step !== 'preparing') return false
      await services.cloud!.start(lead, { kind: 'person', name })
      return true
    })
  }

  // ---------- by itself ----------

  function turn(): Promise<void> {
    // Let go of only after it is written: a round with nothing to wait for ends before this line does.
    return turning ??= outside.runInAsyncScope(async () => {
      if (closed || !store.ready()) return
      const leads = new Set(machines.list().filter(({ id }) => store.rule(id) || services.cloud?.link(id) || told(id)?.state === 'online').map(({ id }) => leadOf(id)))
      for (const lead of leads) await look(lead).catch(complain)
    }).finally(() => { turning = undefined })
  }
  const listening = [
    context.onPoll((machine, fresh) => {
      if (!store.ready()) return
      const lead = leadOf(machine), before = shown.get(machine)
      if (fresh) came.add(lead)
      // What cancels a warning is seen at once, and not only in the next round.
      if (fresh || (before?.state === 'warning' && told(machine)?.work?.busy.some(holding))) quietly(look(lead))
    }),
    services.cloud?.onAction((machine, action) => { const lead = leadOf(machine); if (!store.ready() || !store.rule(lead)) return; ended.set(lead, [...ended.get(lead) ?? [], action]); quietly(look(lead)) }),
  ]

  async function savingsOf(lead: string, who: Principal, rule: KeptRule, view: PowerView, rows: { at: number; until: number | null }[]): Promise<PowerReport['savings']> {
    if (view.billing !== 'stops' && view.billing !== 'partly') return undefined
    const now = ruleClock.now(), hours = Math.round(rows.reduce((sum, { at, until }) => sum + Math.max(0, (until ?? now) - Math.max(at, now - 30 * DAY)), 0) / HOUR * 10) / 10
    if (who.role !== 'admin' || !hours) return { hours }
    const month = wall(now, 'UTC').date.slice(0, 7), group = groupOf(lead), cost = (await services.costs?.measured(month).catch(() => []) ?? []).find(item => group.includes(item.machine)), on = await store.sampled(lead, Date.parse(month + '-01T00:00:00Z')) / 12
    // With little time on, a division says nothing.
    if (cost && on >= 6) return { hours, cents: Math.round(cost.cents / on * hours), currency: cost.currency }
    // Not measured, but somebody wrote what the whole month costs: that is all of its hours on, and each one off is a part of it.
    const told = (await services.informed?.(month).catch(() => []) ?? []).filter(item => group.includes(item.machine)), [first] = told
    return first && told.every(({ currency }) => currency === first.currency) ? { hours, cents: Math.round(told.reduce((sum, { cents }) => sum + cents, 0) / MONTH_HOURS * hours), currency: first.currency } : { hours }
  }

  return {
    ruleOf, leadOf, groupOf, nameOf, look, turn, interrupt, hashOf, workers,
    state: (machine: string) => shown.get(machine)?.state,
    /** From memory, for each reading of a screen. */
    view(machine: string, who: Principal): Pick<PowerView, 'idle' | 'holding' | 'old'> {
      const now = shown.get(machine), seen = told(machine), old = seen?.seenAt && seen.protocol < PROTOCOL ? { old: true as const } : {}
      if (!now) return old
      const { site } = now, all = seenBy(machine, who), idle = all.some(({ id }) => id === now.lead) ? now.idle : undefined, at = site && all.find(({ id }) => id === site.machine)?.who, hidden = site !== undefined && !(at && reach.sees(at, site.machine, site.item))
      const cut = cutFor(machine, who, id => [...told(id)?.state === 'online' && Date.now() - (told(id)?.workAt ?? 0) <= FRESH_WORK_MS ? told(id)?.work?.busy.filter(holding) ?? [] : [], ...now.relay.get(id) ?? []])
      const texts = [...new Map(cut.map(({ what }) => [JSON.stringify(what), what])).values()]
      return { ...old, ...(idle ? { idle: hidden ? { ...idle, why: HIDDEN_SITE } : idle } : {}), ...(texts.length ? { holding: texts } : {}) }
    },
    /** The list of what runs comes whole from here: what the machine told and what only the relay knows. */
    async report(machine: string, who: Principal): Promise<Pick<PowerReport, 'rule' | 'wouldStop' | 'holds' | 'savings' | 'advice'> & { busy?: Busy[] }> {
      if (!store.ready()) return { rule: null }
      const group = seenBy(machine, who).map(({ id }) => id), found = ruleOf(machine), { lead, rule } = found && group.includes(found.lead) ? found : { lead: group.includes(leadOf(machine)) ? leadOf(machine) : machine }, relay = shown.get(machine)?.relay, now = ruleClock.now(), manages = who.can.includes('machines.manage')
      const [{ holds }, rows, cycle] = await Promise.all([store.asked(now), store.observations(lead), rule && store.cycleOf(lead)]), view = services.cloud?.view(lead, who)
      const list = rows.filter(row => rule?.observing ? !row.stopped : row.stopped), would = rows.filter(row => !row.stopped), savings = rule && acts(rule) && view ? await savingsOf(lead, who, rule, view, list) : undefined
      return {
        rule: rule ? shownRule(rule) : null, busy: cutFor(machine, who, id => [...told(id)?.state === 'online' ? told(id)?.work?.busy ?? [] : [], ...relay?.get(id) ?? []]),
        ...(would.length || rule?.observing ? { wouldStop: would.map(({ at, until, why }) => ({ at, ...(until === null ? {} : { until }), why })) } : {}),
        holds: holds.filter(hold => group.includes(hold.machine)).map(({ id, until, by, at, note, kind }) => { const mine = by?.id === who.id, seen = manages || mine; return { id, until, by: seen ? by : null, at, kind, can: seen, ...(note && seen ? { note } : {}) } }),
        ...(savings ? { savings } : {}),
        ...(cycle && cycle.stops >= 3 && cycle.day === wall(now, rule!.zone).date ? { advice: say('Ela parou {{count}} vezes hoje. Com mais tempo sem trabalho antes de parar, ela não fica indo e voltando.', { count: cycle.stops }) } : {}),
      }
    },
    /** Off because the OTG turned it off, or is doing it. */
    resting(machine: string): boolean {
      const view = services.cloud?.view(machine, context.system(machine))
      return Boolean(view && ((view.flow && view.flow.action !== 'start' && view.flow.step !== 'refused') || (isOff(view) && view.stoppedBy && view.stoppedBy.kind !== 'outside')))
    },
    open() { outside.runInAsyncScope(() => { timer ??= setInterval(() => { quietly(turn()) }, ruleTiming.tickMs).unref(); quietly(turn()) }) },
    async close() { closed = true; clearInterval(timer); for (const stop of listening) stop?.(); await Promise.allSettled([turning, ...looking.values()]) },
  }
}
export type CycleEngine = ReturnType<typeof createCycle>
