import { randomUUID } from 'node:crypto'
import type { Capability, Principal } from '../../shared/contract.ts'
import { isPriority } from '../../shared/resources.ts'
import { isOver, MAX_FRONTS, stuck, type FrontView, type TeamView } from '../../shared/team.ts'
import { HttpError, string, type Data, type Reply } from '../common.ts'
import { brief } from '../situation.ts'
import type { Store } from '../store.ts'
import { createTeamStore, type Front, type Seen, type Spec, type Team } from './store.ts'
import { endText, fallText, lostText, type Brief, type Done } from './words.ts'
import type { Base, Left } from './worktree.ts'

export type TeamTiming = { /** Between two looks. */ beat: number; /** How long a conversation has to stay finished: the OTG itself may send it back to work. */ settle: number; /** Without the other machine, before somebody is told. */ lost: number; /** Before asking again for a place. */ again: number; /** How often the other machines are asked. */ far: number }
export const TEAM_TIMING: TeamTiming = { beat: 3000, settle: 6000, lost: 15 * 60_000, again: 20_000, far: 5000 }

/** What a front takes to the machine where it begins. */
export interface Opening { run: string; team: string; front: string; title: string; text: string; agent: string; model: string | null; effort: string | null; mode: string | null; priority?: string; shared?: true; base: Base; brief: Brief; origin: { session: string; title: string } }
export interface Opened { session: string; project: string; branch: string | null }

/** What the host does for the fronts of this machine. */
export interface TeamPorts {
  store: Store; timing?: Partial<TeamTiming>
  machine: () => { id: string; name: string }
  /** Nothing begins while the service or the machine is about to stop. */
  quiet: () => boolean
  /** Why this machine would not begin one more conversation now. */
  tight: (priority?: string) => string | undefined
  /** Whether what does not fit here may go to another machine. */
  mayMove: () => boolean
  open: (opening: Opening, project: string, who: Principal) => Promise<Opened>
  look: (session: string) => Promise<Seen>
  act: (session: string, what: 'pause' | 'continue' | 'stop', who: Principal) => void
  /** What of this conversation only exists here. */
  left: (session: string) => Promise<Left & { head?: string; repository: boolean }>
  /** The panel, which knows the other machines and what each person may do in them. Undefined without one. */
  panel: () => ((body: Data) => Promise<Reply>) | undefined
  /** Puts a message in the queue of the conversation, in the same write as the mark that it was sent. */
  wake: (session: string, text: string) => string
  /** Makes the conversation read what is in its queue, if nothing holds it. */
  nudge: (session: string, who: Principal, message: string) => void
  say: (session: string, text: string, data?: Data) => void
  changed: (session: string) => void
  note: (text: string) => void
}
export interface FrontInput { name: string; title: string; prompt: string; waits: string[]; coordinator: boolean; spec: Omit<Spec, 'wanted'>; machine?: string }

const NEEDED: Capability[] = ['sessions.view', 'sessions.write', 'sessions.general', 'cards.create']
/** Kept for a restart: enough to begin the fronts, and nothing that asks for a password or for an administrator. */
export const trimmed = ({ id, name, role, can, projects, folders, language, credential }: Principal): Principal => ({ id, name, role, can: can.filter(item => NEEDED.includes(item)), projects, folders, language, credential })
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const message = (error: unknown) => brief(error instanceof Error ? error.message : 'Falha desconhecida.', 300)
export const runOf = (front: Pick<Front, 'id' | 'attempt'>) => front.id + '.' + front.attempt

/** One request divided into fronts: who waits for whom, who begins and where, and who is told at the end. The plan is in the database before anything happens. */
export function createTeams(ports: TeamPorts) {
  const { store } = ports, kept = createTeamStore(store), timing = { ...TEAM_TIMING, ...ports.timing }
  const mothers = new Set(kept.sessions()), views = new Map<string, TeamView | null>()
  /** Who asked, whole, while the service is the same. */
  const people = new Map<string, Principal>()
  const going = new Map<string, Promise<void>>(), next = new Map<string, number>(), asked = new Map<string, number>()
  let closed = false, turning = false, again = false, timer: NodeJS.Timeout | undefined
  const whoOf = (team: Team) => people.get(team.id) ?? team.who
  const here = (front: Front) => !front.machine || front.machine.id === ports.machine().id

  function changed(team: Pick<Team, 'session'>) { views.delete(team.session); if (!closed) ports.changed(team.session) }
  function save(team: Team, front: Front, fields: Partial<Front>) {
    const real = Object.fromEntries(Object.entries(fields).filter(([name, value]) => !same(front[name as keyof Front], value)))
    if (!Object.keys(real).length) return
    kept.saveFront(front.id, real)
    Object.assign(front, real)
    changed(team)
  }

  // ---------- what the others see ----------

  function viewOf(session: string): TeamView | null {
    if (!mothers.has(session)) return null
    const known = views.get(session)
    if (known !== undefined) return known
    const team = kept.last(session), me = ports.machine(), all = team ? kept.fronts(team.id) : []
    const view = team ? { id: team.id, title: team.title, created: team.created, ended: team.ended, most: team.most, fronts: all.map((front): FrontView => {
      const machine = front.machine ?? front.spec.wanted, seen = front.seen, blocked = front.state === 'waiting' ? front.waits.filter(id => all.some(item => item.id === id && stuck(item.state))) : []
      return { id: front.id, title: front.title, role: front.role, state: front.state, machine: machine && { id: machine.id, name: machine.id === me.id ? me.name : machine.name, here: machine.id === me.id }, session: front.session, project: front.project,
        agent: seen?.agent ?? front.spec.agent, model: seen?.model ?? front.spec.model, effort: seen?.effort ?? front.spec.effort, waits: front.waits, blocked, why: front.lostAt ? 'A máquina não responde. O OTG continua tentando.' : front.why,
        text: front.state === 'running' ? seen?.text || null : null, situation: seen?.situation ?? null, progress: front.state === 'done' ? 100 : seen?.progress ?? null, paused: front.paused || Boolean(front.state === 'running' && seen?.paused), branch: front.branch,
        started: front.started, ended: front.ended, result: isOver(front.state) && seen?.answer ? brief(seen.answer.replace(/[#*`]/g, ''), 200) : null }
    }) } : null
    views.set(session, view)
    return view
  }

  // ---------- making the plan ----------

  function teamFor(session: string, who: Principal): Team {
    const team = kept.last(session)
    if (!team) throw new HttpError(404, 'Esta conversa não dividiu nenhum trabalho.')
    people.set(team.id, who)
    kept.saveTeam(team.id, { who: trimmed(who) })
    return { ...team, who: trimmed(who) }
  }

  /** Names of machines become machines, and the panel keeps who asked: only it knows what each person may do in the others. */
  async function hold(team: string, session: string, names: string[]): Promise<Map<string, { id: string; name: string }>> {
    const panel = ports.panel(), me = ports.machine(), found = new Map<string, { id: string; name: string }>()
    const mine = (name: string) => ['aqui', 'esta', 'here', me.id.toLowerCase(), me.name.toLowerCase()].includes(name.trim().toLowerCase())
    for (const name of names) if (mine(name)) found.set(name, me)
    const others = [...new Set(names.filter(name => !found.has(name)))]
    if (others.length && !panel) throw new HttpError(409, 'Esta máquina não está ligada a um painel, e sem ele nada vai para outra.')
    const answer = await panel?.({ action: 'hold', team, session, machines: others }).catch(() => undefined)
    if (!others.length) return found
    if (!answer) throw new HttpError(503, 'O painel não respondeu, e é ele que conhece as outras máquinas. Tente de novo.')
    if (answer.status !== 200) throw new HttpError(answer.status === 404 ? 409 : answer.status, answer.status === 404 ? 'O painel é de uma versão que não envia frentes a outras máquinas. Atualize-o.' : String(answer.body.error ?? 'O painel recusou.'))
    for (const name of others) {
      const machine = answer.body.machines?.[name]
      if (!machine?.id) throw new HttpError(404, String(machine?.error ?? 'Máquina não encontrada: ' + name + '.'))
      found.set(name, { id: String(machine.id), name: String(machine.name) })
    }
    return found
  }

  async function add(session: string, who: Principal, { title, fronts, wakes, most }: { title: string; fronts: FrontInput[]; wakes: boolean; most: number }): Promise<Front[]> {
    if (!fronts.length) throw new HttpError(400, 'Diga quais são as frentes.')
    const before = kept.last(session), open = before && before.ended === null ? before : undefined, old = open ? kept.fronts(open.id) : []
    if (old.length + fronts.length > MAX_FRONTS) throw new HttpError(409, 'Um trabalho tem no máximo ' + MAX_FRONTS + ' frentes, e este já tem ' + old.length + '.')
    const ids = new Map<string, string>(), key = (name: string) => name.trim().toLowerCase()
    for (const front of old) { ids.set(key(front.title), front.id); ids.set(key(front.name), front.id); ids.set(front.id, front.id) }
    const made = fronts.map(front => ({ ...front, id: randomUUID() as string })), named = new Set<string>()
    for (const front of made) { if (named.has(key(front.name))) throw new HttpError(400, 'Há duas frentes com o nome “' + front.name + '”.'); named.add(key(front.name)) }
    for (const front of made) { ids.set(key(front.title), front.id); ids.set(key(front.name), front.id) }
    if (made.filter(front => front.coordinator).length + old.filter(front => front.role === 'coordinator' && !isOver(front.state)).length > 1) throw new HttpError(400, 'Só uma frente junta o trabalho das outras.')
    const waits = new Map(made.map(front => {
      const named = front.waits.map(name => { const id = ids.get(key(name)); if (!id) throw new HttpError(400, '“' + front.title + '” espera por “' + name + '”, que não é uma frente deste trabalho.'); return id })
      // Who joins everything waits for everything, unless it was said for what.
      return [front.id, [...new Set(front.coordinator && !named.length ? [...old.filter(item => item.state !== 'cancelled'), ...made].filter(item => item.id !== front.id).map(item => item.id) : named)]]
    }))
    const walk = (id: string, path: string[]): void => { if (path.includes(id)) throw new HttpError(400, 'As frentes esperam umas pelas outras em círculo: ' + [...path.slice(path.indexOf(id)), id].map(item => '“' + made.find(front => front.id === item)?.title + '”').join(' → ') + '.'); for (const wait of waits.get(id) ?? []) walk(wait, [...path, id]) }
    for (const front of made) walk(front.id, [])
    const id = open?.id ?? kept.addTeam({ session, title, who: trimmed(who), most, wakes }).id
    let machines: Awaited<ReturnType<typeof hold>>
    try { machines = await hold(id, session, made.flatMap(front => front.machine ? [front.machine] : [])) }
    catch (error) { if (!open) store.db.prepare('DELETE FROM teams WHERE id = ?').run(id); throw error }
    store.atomic(() => {
      const last = kept.fronts(id).at(-1)?.position ?? 0
      if (open) kept.saveTeam(id, { who: trimmed(who), wakes: open.wakes || wakes, most: Math.max(open.most, most), ended: null })
      made.forEach((front, at) => kept.addFront({ id: front.id, team: id, position: last + at + 1, name: front.name, title: front.title, prompt: front.prompt, role: front.coordinator ? 'coordinator' : 'work', waits: waits.get(front.id)!, state: 'waiting',
        spec: { ...front.spec, wanted: front.machine ? machines.get(front.machine)! : null } }))
    })
    people.set(id, who)
    mothers.add(session)
    changed({ session })
    kick()
    return kept.fronts(id).filter(front => made.some(item => item.id === front.id))
  }

  // ---------- beginning ----------

  const doneOf = (front: Front): Done => ({ title: front.title, state: isOver(front.state) ? front.state as Done['state'] : 'failed', machine: front.machine?.name ?? ports.machine().name, branch: front.branch, commit: front.seen?.commit ?? null,
    pushed: front.branch ? front.seen?.pushed ?? null : null, dirty: front.seen?.dirty ?? 0, ...(front.seen?.empty ? { empty: true } : {}), answer: front.seen?.answer || front.why || '' })
  function openingOf(team: Team, front: Front, all: Front[], head: string | undefined): Opening {
    const others = all.filter(item => item.id !== front.id && item.state !== 'cancelled'), joiner = others.find(item => item.role === 'coordinator')
    const before = front.role === 'coordinator' ? others.filter(item => isOver(item.state)) : all.filter(item => front.waits.includes(item.id) && isOver(item.state)), branches = before.filter(item => item.branch && item.state === 'done')
    const { agent, model, effort, mode, priority, shared } = front.spec
    return { run: runOf(front), team: team.id, front: front.id, title: front.title, text: front.prompt, agent, model, effort, mode, ...(priority ? { priority } : {}), ...(shared ? { shared } : {}),
      // With one front before it, it goes on from there. With several, it joins them itself.
      base: { ...(head ? { commit: head } : {}), ...(front.role === 'work' && branches.length === 1 ? { branch: branches[0]!.branch! } : {}) },
      brief: { title: front.title, role: front.role, others: others.map(item => ({ title: item.title, machine: (item.machine ?? item.spec.wanted)?.name ?? null })), joiner: joiner ? 'a frente “' + joiner.title + '”' : team.wakes ? 'a conversa que dividiu o trabalho' : null, results: before.map(doneOf) },
      origin: { session: team.session, title: String(store.get(team.session).title) } }
  }
  const back = (team: Team, front: Front, why: string, ms = timing.again) => { next.set(front.id, Date.now() + ms); save(team, front, { state: 'ready', machine: null, why }) }
  const fall = (team: Team, front: Front, why: string) => save(team, front, { state: 'failed', why, ended: Date.now() })

  async function beginHere(team: Team, front: Front, all: Front[]) {
    // On record before anything happens: after a fall it is known that it may have begun.
    save(team, front, { state: 'starting', machine: ports.machine(), why: null })
    try {
      const opened = await ports.open(openingOf(team, front, all, (await ports.left(team.session)).head), front.spec.project, whoOf(team))
      if (closed) return
      next.delete(front.id)
      save(team, front, { state: 'running', ...opened, started: Date.now(), why: null })
    } catch (error) {
      if (closed) return
      if (ports.quiet() || !(error instanceof HttpError) || error.status >= 500 || error.status === 429) back(team, front, 'Não começou ainda: ' + message(error))
      else fall(team, front, 'Não começou: ' + message(error))
    }
  }

  async function beginThere(team: Team, front: Front, all: Front[], tight: string | undefined) {
    const panel = ports.panel(), { wanted, repo } = front.spec
    if (!panel || !repo) { if (wanted) fall(team, front, repo ? 'Esta máquina não está ligada a um painel, e sem ele nada vai para outra.' : 'O projeto não tem um repositório remoto, e por isso só existe nesta máquina.'); else back(team, front, tight ?? ''); return }
    const left = await ports.left(team.session)
    // Only the panel knows where it went, and it says so again when asked again.
    save(team, front, { state: 'starting', machine: front.machine ?? wanted, why: front.why })
    let answer: Reply | undefined
    try { answer = await panel({ action: 'place', team: team.id, wanted: wanted?.id ?? null, repo, opening: openingOf(team, front, all, left.head) }) } catch { /* It may have begun: the same request goes again. */ }
    if (closed) return
    const body = answer?.body ?? {}, at = body.machine?.id ? { id: String(body.machine.id), name: String(body.machine.name) } : null
    if (answer?.status === 200 && body.state === 'started') {
      next.delete(front.id)
      save(team, front, { state: 'running', machine: at, session: String(body.session), project: body.project ? String(body.project) : null, branch: body.branch ? String(body.branch) : null, started: Date.now(), why: null })
      const missing = [...(left.files.length ? [left.files.length === 1 ? '1 arquivo sem commit' : left.files.length + ' arquivos sem commit'] : []), ...(left.commits ? [left.commits === 1 ? '1 commit sem push' : left.commits + ' commits sem push'] : [])]
      if (missing.length) ports.say(team.session, '“' + front.title + '” começou em ' + at!.name + ' sem o que só existe aqui: ' + missing.join(' e ') + '.')
      return
    }
    if (answer?.status === 200 && body.state === 'wait') return back(team, front, tight && !wanted ? tight + ' ' + String(body.why ?? '') : String(body.why ?? ''))
    if (answer && answer.status < 500 && answer.status !== 429 && (body.state === 'refused' || answer.status !== 200)) {
      const why = answer.status === 404 ? 'O painel é de uma versão que não envia frentes a outras máquinas.' : String(body.why ?? body.error ?? 'O painel recusou.')
      // Nobody asked for another machine: it goes on waiting for room in this one.
      return wanted ? fall(team, front, why) : back(team, front, tight ? tight + ' ' + why : why)
    }
    next.set(front.id, Date.now() + timing.far)
    save(team, front, { machine: at ?? front.machine, why: body.why ? String(body.why) : 'O painel não respondeu. O OTG continua tentando.', lostAt: front.lostAt ?? Date.now() })
  }

  function begin(team: Team, front: Front, work: () => Promise<void>) {
    if (going.has(front.id)) return
    going.set(front.id, work().catch(error => { if (!closed) { ports.note('Frente: ' + message(error)); next.set(front.id, Date.now() + timing.again) } }).finally(() => { going.delete(front.id); kick() }))
  }
  function start(team: Team, all: Front[]) {
    const me = ports.machine().id, now = Date.now()
    let busy = all.filter(front => ['starting', 'running'].includes(front.state) && here(front)).length
    for (const front of all) {
      if (front.paused || going.has(front.id) || (next.get(front.id) ?? 0) > now) continue
      if (front.state === 'starting') { begin(team, front, () => here(front) && front.machine ? beginHere(team, front, all) : beginThere(team, front, all, undefined)); continue }
      if (front.state !== 'ready') continue
      const { wanted, priority } = front.spec
      if (wanted && wanted.id !== me) { begin(team, front, () => beginThere(team, front, all, undefined)); continue }
      const most = busy >= team.most ? 'Já há ' + busy + ' frentes deste trabalho nesta máquina, que é o limite.' : undefined, why = most ?? (wanted ? undefined : ports.tight(priority))
      if (!why) { busy++; begin(team, front, () => beginHere(team, front, all)) }
      else if (!wanted && ports.mayMove() && ports.panel() && front.spec.repo) begin(team, front, () => beginThere(team, front, all, why))
      else save(team, front, { why })
    }
  }

  // ---------- following ----------

  function apply(team: Team, front: Front, seen: Seen) {
    const now = Date.now(), facts: Partial<Front> = { seen, lostAt: null, ...(seen.branch && front.branch ? { branch: seen.branch } : {}) }
    if (!seen.over) return save(team, front, { ...facts, overAt: null, ...(stuck(front.state) ? { state: 'running', ended: null, why: null } : {}) })
    if (stuck(front.state) && seen.over !== 'done') return
    const overAt = front.overAt ?? now
    // What a person stopped is stopped at once; the rest may still be sent back to work by the OTG itself.
    if (seen.over !== 'stopped' && now - overAt < timing.settle) return save(team, front, { ...facts, overAt })
    save(team, front, { ...facts, overAt, state: seen.over, ended: now, why: seen.over === 'done' ? null : brief(seen.reason || seen.text, 300) })
    if (!here(front)) ports.say(team.session, seen.over === 'done' ? 'Uma sub-sessão terminou.' : 'Uma sub-sessão parou e precisa de você.', { child: { id: front.session, title: front.title, done: seen.over === 'done', machine: front.machine } })
  }
  async function look(team: Team, all: Front[]) {
    const open = all.filter(front => front.session && (front.state === 'running' || stuck(front.state)))
    for (const front of open.filter(here)) {
      let seen: Seen
      try { seen = await ports.look(front.session!) } catch (error) { if (!closed && error instanceof HttpError && error.status === 404 && !stuck(front.state)) fall(team, front, 'A conversa desta frente não existe mais.'); continue }
      if (closed) return
      apply(team, front, seen)
    }
    const far = open.filter(front => !here(front)), now = Date.now()
    if (!far.length || (asked.get(team.id) ?? 0) + timing.far > now) return
    asked.set(team.id, now)
    const answer = await ports.panel()?.({ action: 'look', team: team.id, runs: far.map(runOf) }).catch(() => undefined)
    if (closed) return
    for (const front of far) {
      const item = answer?.status === 200 ? answer.body.items?.[runOf(front)] : undefined
      if (item?.seen) apply(team, front, item.seen)
      // Gone for good, as its own machine says.
      else if (item?.gone && !stuck(front.state)) fall(team, front, 'A conversa desta frente não existe mais em ' + front.machine!.name + '.')
      else if (!stuck(front.state)) save(team, front, { lostAt: front.lostAt ?? now })
    }
  }

  // ---------- telling ----------

  /** The mark and the message are one write: whatever falls after it, the conversation is called back once and only once. */
  function tell(team: Team, all: Front[]) {
    const now = Date.now(), wake = (text: string, mark: () => void) => {
      let message = ''
      store.atomic(() => { mark(); message = ports.wake(team.session, text); kept.saveTeam(team.id, { wake: message }) })
      team.wake = message
      changed(team)
    }
    const waiting = all.filter(front => front.state === 'waiting'), wakes = team.wakes && !team.silent
    const fallen = all.filter(front => front.state === 'failed' && front.told < front.attempt && waiting.some(item => item.waits.includes(front.id)))
    if (fallen.length) {
      const mark = () => { for (const front of fallen) { kept.saveFront(front.id, { told: front.attempt }); front.told = front.attempt } }
      if (wakes) wake(fallText(fallen.map(front => ({ ...doneOf(front), id: front.id })), waiting.filter(item => fallen.some(front => item.waits.includes(front.id))).map(item => item.title)), mark)
      else mark()
    }
    for (const front of all) if (front.lostAt && !isOver(front.state) && front.lostTold < front.attempt && now - front.lostAt >= timing.lost) {
      const mark = () => { kept.saveFront(front.id, { lostTold: front.attempt }); front.lostTold = front.attempt }, text = lostText(front.title, front.machine?.name ?? 'outra máquina', Math.round((now - front.lostAt) / 60_000))
      if (wakes) wake(text, mark)
      else { mark(); ports.say(team.session, '“' + front.title + '” está em uma máquina que não responde. O OTG continua tentando.') }
    }
    if (team.ended === null && all.length && all.every(front => isOver(front.state))) {
      const end = () => { kept.saveTeam(team.id, { ended: now }); team.ended = now }
      const told = all.filter(front => front.state !== 'cancelled')
      // Whoever stopped everything already knows.
      if (wakes && told.some(front => front.state !== 'stopped')) wake(endText(team.title, told.map(doneOf), told.some(front => front.role === 'coordinator' && front.state === 'done')), end)
      else { end(); changed(team) }
    }
  }

  async function turn() {
    for (const team of kept.open()) {
      if (closed || ports.quiet()) return
      try {
        if (team.ended === null) {
          await look(team, kept.fronts(team.id))
          if (closed) return
          // Read again: somebody may have changed the plan while the machines answered.
          const all = kept.fronts(team.id)
          for (const front of all) if (front.state === 'waiting' && front.waits.every(id => { const other = all.find(item => item.id === id); return !other || other.state === 'done' || other.state === 'cancelled' })) save(team, front, { state: 'ready' })
          start(team, all)
          // One that begins writes to the same rows, so what it did is read again.
          tell(team, kept.fronts(team.id))
        }
        if (team.wake) {
          if (store.queue(team.session).some(item => item.id === team.wake)) ports.nudge(team.session, whoOf(team), team.wake)
          else kept.saveTeam(team.id, { wake: null })
        }
      } catch (error) { if (!closed) ports.note('Frentes: ' + message(error)) }
    }
  }
  /** One at a time, and once more when something happened meanwhile. */
  function kick() {
    if (closed) return
    if (turning) { again = true; return }
    turning = true
    void turn().finally(() => { turning = false; if (again) { again = false; setImmediate(kick) } })
  }

  // ---------- what a person or the AI changes ----------

  async function reach(team: Team, front: Front, what: 'pause' | 'continue' | 'stop') {
    if (here(front)) return ports.act(front.session!, what, whoOf(team))
    const answer = await ports.panel()?.({ action: 'act', team: team.id, run: runOf(front), what }).catch(() => undefined)
    asked.delete(team.id)
    if (answer?.status !== 200) throw new HttpError(answer && answer.status < 500 ? answer.status : 503, String(answer?.body.error ?? 'A máquina desta frente não respondeu. Tente de novo.'))
  }
  const unlink = (team: Team, all: Front[], id: string) => { for (const front of all) if (front.waits.includes(id) && ['waiting', 'ready'].includes(front.state)) save(team, front, { waits: front.waits.filter(item => item !== id) }) }

  async function act(session: string, who: Principal, input: Data, { byAi = false } = {}): Promise<TeamView> {
    const team = teamFor(session, who), { action } = input
    if (byAi) await hold(team.id, session, [])
    const all = kept.fronts(team.id)
    const front = input.front === undefined ? undefined : all.find(item => item.id === input.front) ?? all.find(item => byAi && [item.name, item.title].some(name => name.toLowerCase() === String(input.front).trim().toLowerCase()))
    if (!front && (input.front !== undefined || !['pause', 'continue', 'stop'].includes(action))) throw new HttpError(404, 'Frente não encontrada neste trabalho.')
    if (action === 'pause' || action === 'continue' || action === 'stop') {
      if (!front && action !== 'pause') kept.saveTeam(team.id, { silent: action === 'stop' })
      const chosen = (front ? [front] : all).filter(item => !isOver(item.state)), failures: unknown[] = []
      if (!chosen.length) throw new HttpError(409, 'Esta frente já acabou.')
      for (const item of chosen) try {
        if (item.state === 'starting') { if (action !== 'stop') save(team, item, { paused: action === 'pause' }); else throw new HttpError(409, '“' + item.title + '” está começando agora. Espere um instante e pare de novo.') }
        else if (item.state === 'running') { if (action === 'stop' || Boolean(item.seen?.paused) !== (action === 'pause')) await reach(team, item, action); save(team, item, { paused: false }) }
        else if (action === 'stop') { save(team, item, { state: 'cancelled', ended: Date.now(), why: null }); if (front) unlink(team, all, item.id) }
        else { next.delete(item.id); save(team, item, { paused: action === 'pause' }) }
      } catch (error) { failures.push(error) }
      if (failures.length && (front || failures.length === chosen.length)) throw failures[0]
    } else if (action === 'retry') {
      if (!stuck(front!.state) && !front!.lostAt) throw new HttpError(409, 'Só uma frente que parou começa de novo.')
      if (going.has(front!.id)) throw new HttpError(409, 'Esta frente está começando agora.')
      const prompt = input.prompt === undefined ? front!.prompt : string(input.prompt, 'Pedido', 30_000)
      next.delete(front!.id)
      kept.saveTeam(team.id, { ended: null, silent: false })
      save(team, front!, { state: 'waiting', attempt: front!.attempt + 1, prompt, paused: false, machine: null, session: null, project: null, branch: null, why: null, seen: null, overAt: null, lostAt: null, started: null, ended: null })
    } else if (action === 'without' || action === 'cancel') {
      if (action === 'without' ? !stuck(front!.state) : !stuck(front!.state) && !['waiting', 'ready'].includes(front!.state)) throw new HttpError(409, action === 'without' ? 'Esta frente não parou: quem a espera ainda pode contar com ela.' : 'Esta frente já começou. Pare-a antes.')
      if (going.has(front!.id)) throw new HttpError(409, 'Esta frente está começando agora.')
      unlink(team, all, front!.id)
      if (action === 'cancel') save(team, front!, { state: 'cancelled', ended: front!.ended ?? Date.now() })
    } else if (action === 'move') {
      const others = all.filter(item => item.id !== front!.id), at = input.before === undefined || input.before === null ? others.length : others.findIndex(item => item.id === input.before)
      if (at < 0) throw new HttpError(404, 'Frente não encontrada neste trabalho.')
      const left = others[at - 1]?.position, right = others[at]?.position
      save(team, front!, { position: left === undefined ? (right ?? 1) - 1 : right === undefined ? left + 1 : (left + right) / 2 })
    } else throw new HttpError(400, 'Ação desconhecida.')
    changed(team)
    kick()
    return viewOf(session)!
  }

  return {
    add, act, kick, viewOf,
    has: (session: string) => mothers.has(session),
    /** Waits a little for a front to have its conversation, so who opened it gets its id. */
    async begun(id: string, ms: number): Promise<Front | undefined> {
      for (const end = Date.now() + ms; !closed; await new Promise(done => setTimeout(done, 20))) {
        const front = store.db.prepare('SELECT team FROM fronts WHERE id = ?').get(id), found = front && kept.fronts(String(front.team)).find(item => item.id === id)
        if (!found || ['running', 'failed'].includes(found.state) || (found.state === 'ready' && found.why) || Date.now() > end) return found
      }
    },
    /** A front by its id, its conversation or its name, of the last work of this conversation. */
    front(session: string, wanted: string): Front | undefined {
      const team = kept.last(session), clean = wanted.trim().toLowerCase()
      return team && kept.fronts(team.id).find(front => [front.id, front.session, front.name.toLowerCase(), front.title.toLowerCase()].includes(front.id === wanted || front.session === wanted ? wanted : clean))
    },
    start() { timer = setInterval(kick, timing.beat); timer.unref(); if (mothers.size) setImmediate(kick) },
    close() { closed = true; clearInterval(timer) },
  }
}
export type Teams = ReturnType<typeof createTeams>

/** What the AI wrote, checked. What only the host knows, such as the models, is resolved by "spec". */
export function frontsOf(value: unknown, spec: (item: Data) => FrontInput['spec']): FrontInput[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_FRONTS) throw new HttpError(400, 'Diga de 1 a ' + MAX_FRONTS + ' frentes.')
  return value.map((item: Data) => {
    const title = string(item?.title, 'Título', 100).replace(/\s+/g, ' ').trim(), prompt = string(item.prompt, 'Pedido', 30_000)
    if (item.priority !== undefined && !isPriority(item.priority)) throw new HttpError(400, 'Prioridade inválida.')
    if (item.wait_for !== undefined && (!Array.isArray(item.wait_for) || item.wait_for.length > MAX_FRONTS || item.wait_for.some((name: unknown) => typeof name !== 'string'))) throw new HttpError(400, 'Espera inválida em “' + title + '”.')
    return { name: item.name === undefined ? title : string(item.name, 'Nome', 100).trim(), title, prompt, waits: item.wait_for ?? [], coordinator: item.coordinator === true, ...(item.machine ? { machine: string(item.machine, 'Máquina', 128).trim() } : {}), spec: spec(item) }
  })
}
