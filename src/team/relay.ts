import type { Principal } from '../../shared/contract.ts'
import { HttpError, id, object, reply, string, type Data, type Reply } from '../common.ts'
import type { RelayModule, RelayModuleFactory } from '../relay-modules.ts'
import { STOPPING } from '../work/stopping.ts'
import { memoryBook, postgresBook, type Who } from './relay-store.ts'

const AGENTS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }
/** Spoken through the panel: from here on the conversation acts for who did it. */
const SPEAKS = new Set(['/v1/start', '/v1/resume', '/v1/message', '/v1/queue'])
const GONE = 'O acesso de quem pediu este trabalho terminou. Entre no painel, abra a conversa e continue a frente por lá.', NOBODY = 'O painel não sabe quem pediu este trabalho. Mande uma mensagem à conversa pelo painel e peça para tentar de novo.'
/** A reading is asked again when the conversation changed, or after this. */
const FRESH_MS = 30_000
const APART = 'Este painel está configurado para não mandar trabalho de uma máquina a outra.'
const wait = (why: string) => reply({ state: 'wait', why }), refused = (why: string) => reply({ state: 'refused', why })

/**
 * The fronts that a conversation of one machine has in the others. The machine only says which front it is about: who asked is known here, from the
 * conversation itself, and each request goes with the credential of that person, checked again every time. A machine out of their reach does not exist.
 */
export const teamModule: RelayModuleFactory = (context): RelayModule => {
  const { database, machines } = context, book = database ? postgresBook(database) : memoryBook()
  const nameOf = (machine: string) => machines.get(machine)?.name ?? context.profile(machine)?.info?.name ?? machine
  /** The last reading of each conversation of a front. It is dropped when the machine tells that the conversation changed. */
  const seen = new Map<string, { at: number; who: string; seen: Data }>(), key = (machine: string, session: string) => machine + ' ' + session
  /** The writing may take longer than the AI to divide the work. */
  const fresh = new Map<string, Who>()

  const stopTalks = context.onTalk((machine, session) => { seen.delete(key(machine, session)) })
  const stopSpeaking = context.onSpoken((machine, who, path, body, answer) => {
    const session = path === '/v1/team' ? body.session : SPEAKS.has(path) ? answer.session?.id ?? body.session : undefined
    if (typeof session !== 'string') return
    const person = { credential: who.credential, user: who.id }, at = key(machine, session)
    // What the OTG does by itself is of nobody, and does not take the place of who spoke.
    if (!context.person(person.credential, machine)) return
    fresh.set(at, person)
    void (path === '/v1/team' ? Promise.all([book.retake(machine, session, person), book.spoke(machine, session, person)]) : book.spoke(machine, session, person))
      .catch(error => console.error('Frentes:', error instanceof Error ? error.message.slice(0, 200) : 'falha')).finally(() => { if (fresh.get(at) === person) fresh.delete(at) })
  })

  /** The person in a machine, as they are now. Null: they do not reach it. */
  const inMachine = (who: Who, machine: string): Principal | null => { const person = context.person(who.credential, machine); return person && !person.paired ? person : null }
  const writes = (person: Principal | null) => person !== null && person.can.includes('sessions.write')
  async function holder(host: string, team: unknown): Promise<Who> {
    const who = await book.holder(host, id(team, 'Trabalho'))
    if (!who) throw new HttpError(409, NOBODY)
    return who
  }
  /** The other machines of this person, by the order in which they may be chosen. */
  const reached = (who: Who, host: string) => machines.list().filter(item => item.id !== host).flatMap(({ id }) => { const person = inMachine(who, id); return person ? [{ id, person }] : [] })

  async function hold(host: string, body: Data): Promise<Reply> {
    const session = id(body.session, 'Sessão'), team = id(body.team, 'Trabalho'), names = Array.isArray(body.machines) ? body.machines.slice(0, 40).map(name => string(name, 'Máquina', 128)) : []
    const who = fresh.get(key(host, session)) ?? await book.speaker(host, session)
    if (!who) throw new HttpError(409, NOBODY)
    if (!context.person(who.credential, host)) throw new HttpError(409, GONE)
    await book.hold(host, team, session, who)
    if (context.apart) return reply({ machines: Object.fromEntries(names.map(name => [name, { error: APART }])) })
    const all = reached(who, host).map(item => ({ ...item, name: nameOf(item.id) }))
    return reply({ machines: Object.fromEntries(names.map(name => {
      const clean = name.trim().toLowerCase(), exact = all.filter(item => item.id.toLowerCase() === clean || item.name.toLowerCase() === clean), found = exact.length ? exact : all.filter(item => item.name.toLowerCase().includes(clean))
      if (found.length !== 1) return [name, { error: (found.length ? 'Há mais de uma máquina com esse nome: ' : 'Não há uma máquina chamada “' + name + '” ao alcance de quem pediu. As outras são: ') + ((found.length ? found : all).map(item => item.name).join(', ') || 'nenhuma') + '.' }]
      return [name, writes(found[0]!.person) ? { id: found[0]!.id, name: found[0]!.name } : { error: 'Quem pediu não pode abrir conversas em ' + found[0]!.name + '.' }]
    })) })
  }

  /** Whether a machine can take this front now, and why not. "wait" may pass by itself. */
  async function fits(target: string, person: Principal, { repo, agent }: { repo: string; agent: string }, chosen: boolean): Promise<{ project: string; load: number } | { why: string; wait: boolean }> {
    const name = nameOf(target), told = context.told(target), info = context.profile(target)?.info
    if (!writes(person)) return { why: 'Quem pediu não pode abrir conversas em ' + name + '.', wait: false }
    if (told?.state !== 'online') return { why: name + ' está sem conexão. A frente começa quando ela voltar.', wait: true }
    if (!(info?.otg as Data | undefined)?.teams) return { why: 'O OTG de ' + name + ' é de uma versão que não recebe frentes. Atualize-o.', wait: false }
    const answer = await context.ask(target, person, { method: 'GET', path: '/v1/inventory' })
    if (answer.status !== 200) return { why: name + ' não respondeu. O OTG tenta de novo.', wait: true }
    const project = (answer.body.projects as Data[] ?? []).find(item => !item.root && item.available !== false && item.repos?.length === 1 && String(item.repos[0]).toLowerCase() === repo.toLowerCase())
    if (!project) return { why: name + ' não tem o repositório ' + repo + ' ao alcance de quem pediu. Clone-o lá em Projetos.', wait: false }
    const ready = (answer.body.agents as Data[] ?? []).find(item => item.id === agent)?.capabilities
    if (!ready?.ready) return { why: (AGENTS[agent] ?? agent) + ' não está pronto em ' + name + '.' + (ready?.reason ? ' ' + ready.reason : ''), wait: false }
    // In the one somebody chose, it waits for room there. By itself the OTG only takes it where there is room now.
    if (!chosen && answer.body.resources?.full) return { why: name + ' também está cheia.', wait: true }
    return { project: String(project.id), load: (answer.body.sessions as Data[] ?? []).filter(item => item.situation === 'working').length }
  }

  async function place(host: string, body: Data): Promise<Reply> {
    const who = await holder(host, body.team), team = String(body.team), opening = object(body.opening), run = id(opening.run, 'Frente'), repo = string(body.repo, 'Repositório', 300), agent = string(opening.agent, 'Agente', 40)
    if (!context.person(who.credential, host)) return refused(GONE)
    let target = (await book.place(host, team, run))?.target, project: string | undefined
    // One that was already sent is still followed there. Nothing else leaves.
    if (context.apart && target === undefined) return refused(APART)
    const known = target !== undefined, wanted = body.wanted === null || body.wanted === undefined ? undefined : string(body.wanted, 'Máquina', 128)
    if (target || wanted) {
      const at = target ?? wanted!, person = inMachine(who, at)
      if (!person) return known ? refused('Quem pediu não alcança mais ' + nameOf(at) + '.') : refused('Quem pediu não alcança esta máquina.')
      const found = await fits(at, person, { repo, agent }, true)
      if ('why' in found) return known && found.wait ? reply({ state: 'sent', machine: { id: at, name: nameOf(at) }, why: found.why }) : found.wait ? wait(found.why) : refused(found.why)
      target = at; project = found.project
    } else {
      const all = await Promise.all(reached(who, host).filter(({ id }) => context.profile(id)?.info?.role !== 'phone').map(async ({ id, person }) => ({ id, ...await fits(id, person, { repo, agent }, false).catch(() => ({ why: '', wait: true })) })))
      // A machine of production is the last one to be given work nobody sent to it.
      const produces = (id: string) => Number((machines.get(id)?.role ?? context.profile(id)?.info?.role) === 'deploy')
      const free = all.flatMap(item => 'project' in item ? [item] : []).sort((a, b) => produces(a.id) - produces(b.id) || a.load - b.load)[0]
      if (!free) return wait('Nenhuma outra máquina tem este repositório, o agente pronto e folga.')
      target = free.id; project = free.project
    }
    const person = inMachine(who, target)
    if (!person) return refused('Quem pediu não alcança esta máquina.')
    const kept = await book.send(host, team, run, target)
    // Another request of the same front chose first.
    if (kept.target !== target) return reply({ state: 'sent', machine: { id: kept.target, name: nameOf(kept.target) }, why: null })
    const machine = { id: target, name: nameOf(target) }, { run: _run, text, title, agent: _agent, model, effort, mode, priority, ...rest } = opening
    let answer: Reply
    try {
      answer = await context.ask(target, person, { method: 'POST', path: '/v1/start', body: { project, agent, text, title, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(mode ? { mode } : {}), ...(priority ? { priority } : {}),
        // Where it came from is written here, and not by who asks.
        front: { ...rest, run, team, origin: { machine: host, machineName: nameOf(host), session: String(object(opening.origin).session), title: String(object(opening.origin).title).slice(0, 240) } } } })
    } catch (error) { answer = reply({ error: error instanceof Error ? error.message : 'Falha desconhecida.' }, error instanceof HttpError ? error.status : 504) }
    if (answer.status < 300 && answer.body.session?.id) {
      const session = String(answer.body.session.id)
      await book.began(host, team, run, session)
      return reply({ state: 'started', machine, session, project, branch: answer.body.session.front?.branch ?? null })
    }
    const why = String(answer.body.error ?? 'A máquina não respondeu.')
    // Without an answer nobody knows whether it began, so it is asked there again, and nowhere else.
    if (answer.status >= 500 || answer.status === 429) return reply({ state: 'sent', machine, why: machine.name + ': ' + why })
    await book.drop(host, team, run)
    return why === STOPPING ? wait(machine.name + ': ' + why) : refused(machine.name + ': ' + why)
  }

  async function look(host: string, body: Data): Promise<Reply> {
    const who = await holder(host, body.team), runs = Array.isArray(body.runs) ? body.runs.slice(0, 40).map(run => id(run, 'Frente')) : [], now = Date.now()
    const items = await Promise.all(runs.map(async (run): Promise<[string, Data]> => {
      const place = await book.place(host, String(body.team), run)
      if (!place?.session) return [run, {}]
      const at = key(place.target, place.session), known = seen.get(at)
      if (context.told(place.target)?.state !== 'online') return [run, {}]
      // The login of that day may have ended. Reading goes on while the account is on and still reaches the conversation.
      const person = inMachine(who, place.target) ?? context.standing(who.user, place.target)
      if (!person) return [run, {}]
      if (known && known.who === who.user && now - known.at < FRESH_MS) return [run, { seen: known.seen }]
      const entry = { at: now, who: who.user, seen: {} as Data }
      seen.set(at, entry)
      try {
        const answer = await context.ask(place.target, person, { method: 'GET', path: '/v1/sessions/' + encodeURIComponent(place.session), query: { front: '1' } })
        if (answer.status === 200 && answer.body.front) { entry.seen = answer.body.front; return [run, { seen: answer.body.front }] }
        if (seen.get(at) === entry) seen.delete(at)
        return [run, answer.status === 404 ? { gone: true } : {}]
      } catch { if (seen.get(at) === entry) seen.delete(at); return [run, {}] }
    }))
    return reply({ items: Object.fromEntries(items) })
  }

  async function act(host: string, body: Data): Promise<Reply> {
    const who = await holder(host, body.team), place = await book.place(host, String(body.team), id(body.run, 'Frente')), { what } = body
    if (!place?.session) throw new HttpError(404, 'Esta frente ainda não começou.')
    if (!['pause', 'continue', 'stop'].includes(what)) throw new HttpError(400, 'Ação desconhecida.')
    const person = inMachine(who, place.target)
    if (!writes(person)) throw new HttpError(403, 'Você não pode mexer em conversas de ' + nameOf(place.target) + '.')
    seen.delete(key(place.target, place.session))
    const answer = await context.ask(place.target, person!, { method: 'POST', path: what === 'stop' ? '/v1/interrupt' : '/v1/resources', body: what === 'stop' ? { session: place.session } : { action: what, sessions: [place.session] } })
    return answer.status < 300 ? reply({ ok: true }) : answer
  }

  return {
    host: {
      async team(machine, body) {
        const actions: Record<string, (host: string, body: Data) => Promise<Reply>> = { hold, place, look, act }, work = Object.hasOwn(actions, String(body.action)) ? actions[String(body.action)] : undefined
        if (!work) throw new HttpError(400, 'Ação desconhecida.')
        return work(machine, body)
      },
    },
    open: () => book.open(),
    close() { stopTalks(); stopSpeaking() },
  }
}
