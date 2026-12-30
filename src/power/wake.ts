import { AsyncResource } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { PROTOCOL, ROLES, type Principal, type Text } from '../../shared/contract.ts'
import type { WakeCall, WakeJob } from '../../shared/power.ts'
import { TENANT } from '../cloud/store.ts'
import { HttpError, object, type Data } from '../common.ts'
import { trText } from '../i18n.ts'
import type { RelayContext } from '../relay-modules.ts'
import { confirmedWithin, HOUR_MS, needsPassword, requireCapability } from '../routes.ts'
import { STOPPING } from '../work/stopping.ts'
import { complain, ruleClock, type CycleEngine } from './cycle.ts'
import { DAY, HOUR, MINUTE, say } from './rule.ts'
import type { ReachCut } from './reach.ts'
import type { KeptJob, PowerStore } from './store.ts'

export const wakeTiming = {
  tickMs: 3000, startMs: 30 * MINUTE, longestMs: 12 * HOUR, /** One handed over without an answer goes again, with the same id, after this. */ againMs: 20_000,
  /** Asked for the machine to be on, and nothing tells of it any more. */ lostMs: 90_000, keepMs: 7 * DAY,
}
const EACH = 20, MAX_BODY = 512 * 1024
/** What may wait in the line. Anything else is done with the machine on, in front of who asks. */
const ROUTES = { 'POST start': 'session', 'POST message': 'message', 'POST card': 'card' } as const
const UNCERTAIN = /^Resultado anterior incerto/, OPEN = ['waiting', 'starting', 'delivering'] as const
type Sealed = { title: string; call?: WakeCall }

/** What was asked with the machine off: it is kept closed, the machine is turned on, and it is handed over once, in the name of who asked. */
export function createWake({ context, store, cycle, reach }: { context: RelayContext; store: PowerStore; cycle: CycleEngine; reach: ReachCut }) {
  const { secrets, services, told, person } = context, outside = new AsyncResource('pedidos'), looked = new Map<string, number>()
  /** The machines somebody waits for, so that a call of the others asks nothing of the database. */
  const waiting = new Set<string>()
  let closed = false, timer: NodeJS.Timeout | undefined, turning: Promise<void> | undefined, pending = false

  const bound = (id: string) => [TENANT, 'wake', id]
  const seal = (id: string, value: Sealed) => secrets.seal('wake', JSON.stringify(value), bound(id))
  function open({ id, body }: Pick<KeptJob, 'id' | 'body'>): Sealed | undefined { if (body === null) return undefined; try { return JSON.parse(secrets.open('wake', body, bound(id))) } catch { return undefined } }
  /** Only ever for who asked. */
  function shown(job: KeptJob): WakeJob {
    const inside = open(job)
    return { id: job.id, at: job.at, expiresAt: job.expiresAt, by: job.user, kind: job.kind, title: inside?.title ?? '', state: job.state, ...(job.why ? { why: job.why } : {}), ...(job.session ? { session: job.session } : {}), ...(inside?.call && job.state !== 'done' ? { call: inside.call } : {}) }
  }
  const titleOf = (body: Data) => String(body.title ?? body.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)
  const nameOf = (machine: string) => cycle.nameOf(machine)
  /** For some seconds after it stopped the relay still counts it as calling: what the provider said later is worth more. */
  const isOut = (machine: string) => outside.runInAsyncScope(() => ['stopped', 'stopped-billed', 'suspended'].includes(viewOf(machine)?.state ?? ''))
  /** Reached before, and of a version that has no way to receive what was kept. It says so by the number it calls with. */
  const isOld = (machine: string) => { const seen = told(machine); return Boolean(seen?.seenAt) && seen!.protocol < PROTOCOL }
  const oldOf = (machine: string) => say('O OTG de {{machine}} é de uma versão que não recebe pedidos guardados. Atualize-o e mande de novo.', { machine: nameOf(machine) })
  /** Whether this person still reads, by the machine, what they asked of it. Without accounts there is only the owner. */
  function reads(id: string, machine: string): boolean {
    const { directory } = context
    if (!directory?.known()) return true
    const user = directory.user(id)
    return user?.state === 'active' && context.machines.get(machine) !== undefined && (user.role === 'admin' || (ROLES[user.role].can.includes('sessions.write') && directory.reach(id, machine) !== undefined))
  }
  const answers = (machine: string) => { const seen = told(machine); return seen?.state === 'online' && seen.protocol >= PROTOCOL && !isOut(machine) }

  // ---------- asking ----------

  function callOf(value: unknown): WakeCall {
    const { route, body, id } = object(value)
    if (typeof route !== 'string' || !Object.hasOwn(ROUTES, route)) throw new HttpError(400, 'Só uma conversa nova, uma mensagem ou um card podem esperar a máquina voltar.')
    if (typeof id !== 'string' || !/^[\w.:-]{8,128}$/.test(id)) throw new HttpError(400, 'Pedido sem identificação.')
    const given = object(body)
    if (JSON.stringify(given).length > MAX_BODY) throw new HttpError(413, 'Este pedido é grande demais para esperar.')
    return { route: route as WakeCall['route'], body: given, id }
  }
  async function add(machine: string, who: Principal, input: Data): Promise<WakeJob> {
    const { start, ask = false, untilMs } = input, call = input.call === undefined ? undefined : callOf(input.call)
    if (typeof start !== 'boolean' || typeof ask !== 'boolean') throw new HttpError(400, 'Diga se é para ligar a máquina ou só guardar o pedido.')
    if (start && ask) throw new HttpError(400, 'Escolha entre ligar a máquina e pedir a alguém.')
    if (!call && !ask) throw new HttpError(400, 'Falta o pedido.')
    if (start) {
      requireCapability(who, 'machines.power')
      if (who.paired) throw new HttpError(403, 'Um aparelho que só alcança uma máquina não liga máquinas. Entre com a sua conta.')
      if (!confirmedWithin(who.confirmedAt, HOUR_MS)) throw needsPassword({ can: 'machines.power', elevate: 'hour' })
      if (!services.cloud?.link(machine)) throw new HttpError(409, 'Conecte o provedor desta máquina para ligar e parar por aqui.')
      const out = services.cloud.outOfStart(machine, who)
      if (out) throw new HttpError(409, out.text)
    }
    if (untilMs !== undefined && (!Number.isSafeInteger(untilMs) || untilMs < MINUTE || untilMs > wakeTiming.longestMs)) throw new HttpError(400, 'Escolha de 1 minuto a 12 horas.')
    const kind = call ? ROUTES[call.route] : 'start'
    if (call?.route === 'POST card') {
      requireCapability(who, 'cards.manage')
      // It is released in the board, which goes on working with the machine off. What waits here is only the machine.
      const card = (await context.cards(machine)).find(({ id }) => id === call.body.card)
      if (!card || !reach.sees(who, machine, { path: card.project })) throw new HttpError(409, 'Solte o card no Kanban antes de ligar a máquina para ele.')
      call.body = { card: card.id, title: card.title }
    }
    if (call && kind !== 'card' && isOld(machine)) { const { text, params } = oldOf(machine); throw new HttpError(409, trText('pt-BR', { text, params }), { template: text, params }) }
    const now = ruleClock.now(), id = randomUUID()
    if ((await store.jobsOf(machine, who.id, now)).filter(job => (OPEN as readonly string[]).includes(job.state)).length >= EACH) throw new HttpError(429, 'Há pedidos demais esperando esta máquina. Cancele algum.')
    const job: KeptJob = {
      id, machine, user: { id: who.id, name: who.name }, credential: who.credential, callId: call?.id ?? 'ask:' + id, starts: start, asked: ask, kind, body: seal(id, { title: call ? titleOf(call.body) : '', ...(call ? { call } : {}) }),
      at: now, expiresAt: now + (start ? wakeTiming.startMs : untilMs ?? wakeTiming.longestMs), state: 'waiting', why: null, session: null, tries: 0,
    }
    const before = await store.addJob(job)
    // The same click again, or the page that did not hear the answer.
    if (before) { if (before.machine !== machine || before.user.id !== who.id) throw new HttpError(409, 'Este pedido já foi usado em outra máquina.'); return shown(before) }
    if (ask) context.notify('admins', { machine, title: say('{{name}} pede para ligar {{machine}}', { name: who.name, machine: nameOf(machine) }), body: say(call ? 'Há um pedido guardado esperando ela voltar.' : 'Abra a máquina para ligar.'), tag: 'power-ask:' + machine, hash: cycle.hashOf(machine), key: id })
    waiting.add(machine)
    if (start) await turnOn(job)
    kick()
    return shown(await store.job(id) ?? job)
  }
  async function cancel(machine: string, who: Principal, id: string): Promise<void> {
    const job = await store.job(id)
    if (!job || job.machine !== machine || (job.user.id !== who.id && !who.can.includes('machines.manage'))) throw new HttpError(404, 'Este pedido não existe mais.')
    if (job.state === 'delivering') throw new HttpError(409, 'O pedido já está sendo entregue.')
    if (!await store.moveJob(id, ['waiting', 'starting'], { state: 'cancelled', ended: true, now: ruleClock.now(), why: job.user.id === who.id ? null : say('Cancelado por {{name}}.', { name: who.name }) })) throw new HttpError(409, 'Este pedido já terminou.')
  }

  // ---------- turning it on ----------

  const ending = { ended: true } as const
  async function turnOn(job: KeptJob): Promise<void> {
    if (!await store.moveJob(job.id, ['waiting', 'starting'], { state: 'starting', now: ruleClock.now() })) return
    looked.set(job.id, ruleClock.now())
    if (answers(job.machine) && !leaving(job.machine)) return
    // In the middle of a stop the cloud takes note of nothing: as soon as it ends this is looked at again, with who asked and what they still may do.
    if (leaving(job.machine)) looked.set(job.id, 0)
    const asked = await services.cloud!.start(job.machine, { kind: 'wake', name: job.user.name, id: job.user.id, credential: job.credential }).catch(error => { if (error instanceof HttpError) return { refused: say(error.message) }; throw error })
    // Already on is what was wanted; the OTG of it will call.
    if ('refused' in asked && !on(job.machine)) await store.moveJob(job.id, ['starting'], { state: 'failed', why: asked.refused, ...ending, now: ruleClock.now() })
  }
  const viewOf = (machine: string) => services.cloud?.view(machine, context.system(machine))
  const on = (machine: string) => outside.runInAsyncScope(() => viewOf(machine)?.state === 'running')
  /** Being stopped now, by whoever it is. */
  const leaving = (machine: string) => outside.runInAsyncScope(() => { const flow = viewOf(machine)?.flow; return Boolean(flow && flow.action !== 'start' && flow.step !== 'refused' && flow.step !== 'late') })
  const going = (machine: string) => outside.runInAsyncScope(() => { const flow = viewOf(machine)?.flow; return Boolean(flow && flow.step !== 'refused') })

  // ---------- handing over ----------

  const finish = (job: KeptJob, state: WakeJob['state'], why?: Text, session?: string) => {
    const inside = open(job)
    looked.delete(job.id)
    // What was delivered lives in the machine: here only the title stays, for the line that says it began.
    return store.moveJob(job.id, [...OPEN], { state, why: why ?? null, session: session ?? null, ...ending, now: ruleClock.now(), ...(state === 'done' ? { body: seal(job.id, { title: inside?.title ?? '' }) } : {}) })
  }
  /** The text goes back to who wrote it, and they are told, as they may have closed the page. Who does not reach the machine any more hears of the request, and nothing of the machine. */
  async function giveBack(job: KeptJob, state: 'failed' | 'expired' | 'maybe', why: Text) {
    if (!await finish(job, state, why)) return
    if (!reads(job.user.id, job.machine)) return context.notify([job.user.id], { machine: job.machine, anywhere: true, title: say(state === 'maybe' ? 'Confira se um pedido seu foi entregue' : 'Um pedido seu não foi entregue'), body: why, tag: 'power-wake:' + job.id, hash: '#/maquinas', key: job.id + state })
    context.notify([job.user.id], { machine: job.machine, title: say(state === 'maybe' ? 'Confira se o pedido chegou a {{machine}}' : 'O pedido não chegou a {{machine}}', { machine: nameOf(job.machine) }), body: why, tag: 'power-wake:' + job.id, hash: cycle.hashOf(job.machine), key: job.id + state })
  }
  const UNSURE = 'A máquina não confirmou. Confira a conversa antes de mandar de novo.'
  async function attend(job: KeptJob): Promise<void> {
    const now = ruleClock.now(), { machine } = job
    if (now >= job.expiresAt) return giveBack(job, job.state === 'delivering' ? 'maybe' : 'expired', say(job.state === 'delivering' ? UNSURE : job.starts ? 'A máquina não voltou em 30 minutos. O texto ficou guardado.' : 'A máquina não voltou a tempo. O texto ficou guardado.'))
    // It throws while the accounts cannot be read, and then nobody decides anything about it.
    const who = person(job.credential, machine)
    if (!who || who.id !== job.user.id || !who.can.includes(job.kind === 'card' ? 'cards.manage' : 'sessions.write')) {
      // It left already, and nobody goes to ask what became of it in the name of who may not any more.
      if (job.state === 'delivering') return giveBack(job, 'maybe', say(UNSURE))
      return giveBack(job, 'failed', say(!who && reads(job.user.id, machine) ? 'A sessão que fez este pedido foi encerrada antes de a máquina voltar.' : 'Seu acesso a esta máquina mudou antes de ela voltar.'))
    }
    // On, and with an OTG of before: it will not take it, however long it waits.
    if (isOld(machine) && told(machine)?.state === 'online' && !isOut(machine) && !leaving(machine)) { if (job.kind === 'start' || job.kind === 'card') await finish(job, 'done'); else await giveBack(job, 'failed', oldOf(machine)); return }
    if (!answers(machine) || leaving(machine)) {
      if (!job.starts || going(machine) || on(machine)) return
      if (!who.can.includes('machines.power')) return giveBack(job, 'failed', say('Você não pode mais ligar esta máquina.'))
      // The start was refused in the middle, or the relay fell right before asking for it.
      if (job.state === 'waiting' || now - (looked.get(job.id) ?? job.at) > wakeTiming.lostMs) await turnOn(job)
      return
    }
    // The machine is on, and that was all.
    if (job.kind === 'start' || job.kind === 'card') { await finish(job, 'done'); return }
    const call = open(job)?.call
    if (!call) return giveBack(job, 'failed', say('O pedido guardado não abre mais neste intermediador.'))
    // The rule sees it still waiting, and begins its count again: somebody has just asked something of this machine.
    await cycle.look(machine).catch(complain)
    if (!await store.claimJob(job.id, now, wakeTiming.againMs)) return
    const back = (why?: Text) => store.moveJob(job.id, ['delivering'], { state: job.starts ? 'starting' : 'waiting', why: why ?? null, now: ruleClock.now() })
    let answer
    try { answer = await context.ask(machine, who, { method: 'POST', path: '/v1/' + call.route.slice(5), body: call.body, requestId: call.id }) } catch (error) {
      // It did not leave the relay.
      if (!(error instanceof HttpError)) throw error
      answer = { status: error.status, body: { error: error.message, ...error.data } }
    }
    const { status, body } = answer, said = typeof body.error === 'string' ? body.error : ''
    if (status < 300) { await finish(job, 'done', undefined, typeof body.session === 'string' ? body.session : typeof body.session?.id === 'string' ? body.session.id : call.route === 'POST message' && typeof call.body.session === 'string' ? call.body.session : undefined); return }
    // Another id would do the work twice, so nobody makes one up: the person looks and decides.
    if (status === 409 && UNCERTAIN.test(said)) return giveBack(job, 'maybe', say('A máquina parou no meio deste pedido. Confira a conversa antes de mandar de novo.'))
    // No answer: it stays as being delivered, and goes again with the same id, which the machine recognizes.
    if (status === 504 || status === 502) return
    if ((status === 409 && said === STOPPING) || status === 503 || status === 429) { await back(); return }
    return giveBack(job, 'failed', body.template ? { text: body.template, params: body.params } : say(said || 'A máquina recusou o pedido.'))
  }

  function turn(): Promise<void> {
    if (turning) { pending = true; return turning }
    return turning = outside.runInAsyncScope(async () => {
      do {
        pending = false
        if (closed || !store.ready()) return
        const { jobs } = await store.asked(ruleClock.now()), byMachine = new Map<string, KeptJob[]>()
        for (const job of jobs) byMachine.set(job.machine, [...byMachine.get(job.machine) ?? [], job])
        // In the order they were asked, one at a time in each machine.
        await Promise.all([...byMachine].map(async ([machine, list]) => {
          // What a conversation still did not take holds what was written to it later. The other conversations go on.
          const stuck = new Set<string>()
          for (const job of list) {
            if (closed) return
            const to = job.kind === 'message' ? String(open(job)?.call?.body.session ?? '') : ''
            if (to && stuck.has(to) && ruleClock.now() < job.expiresAt) continue
            await attend(job).catch(complain)
            if (to && answers(machine) && (OPEN as readonly string[]).includes((await store.job(job.id))?.state ?? '')) stuck.add(to)
          }
        }))
      } while (pending && !closed)
    }).finally(() => { turning = undefined })
  }
  function kick() { void turn().catch(complain) }

  const listening = [
    context.onPoll((machine, fresh) => { if (store.ready() && (fresh || waiting.has(machine))) kick() }),
    services.cloud?.onAction((machine, action) => {
      if (!store.ready()) return
      if (action.action === 'stop' || action.state === 'done') return kick()
      if (action.action !== 'start') return
      if (action.state !== 'failed') return
      const why = action.why ?? say('A máquina não ligou.')
      outside.runInAsyncScope(() => { void (async () => { for (const job of (await store.asked(ruleClock.now())).jobs) if (job.starts && job.state === 'starting' && cycle.groupOf(machine).includes(job.machine)) await giveBack(job, 'failed', why) })().catch(complain) })
    }),
  ]
  async function round() { if (!store.ready()) return; const { jobs } = await store.asked(ruleClock.now()); waiting.clear(); for (const { machine } of jobs) waiting.add(machine); if (jobs.length) await turn() }

  return {
    add, cancel, turn,
    list: async (machine: string, who: Principal): Promise<WakeJob[]> => (await store.jobsOf(machine, who.id, ruleClock.now() - wakeTiming.keepMs)).map(shown),
    /** What ended without being delivered in the machines this person does not reach any more: the text is still theirs. */
    astray: async (user: string): Promise<WakeJob[]> => (await store.jobsBy(user, ruleClock.now() - wakeTiming.keepMs)).filter(job => !reads(user, job.machine)).map(shown),
    async forget(user: string, id: string): Promise<void> { if (!await store.dropJob(id, user)) throw new HttpError(404, 'Este pedido não existe mais.') },
    open() { outside.runInAsyncScope(() => { timer ??= setInterval(() => { void round().catch(complain) }, wakeTiming.tickMs).unref(); void round().catch(complain) }) },
    async close() { closed = true; clearInterval(timer); for (const stop of listening) stop?.(); await turning?.catch(() => {}) },
  }
}
