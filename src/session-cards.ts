import { generateTitle, type Project } from './agents.ts'
import { digest, HttpError, publicUrl, type Data, type Reply } from './common.ts'
import type { CardRef, Check, SessionChange } from './contract.ts'
import { pack } from './engine/prints.ts'
import type { Api } from './engine/ports.ts'
import { FINISH } from './delivery.ts'
import { conclusion, factsOf, modelJudge, OLD_TESTS, outside, workOf, type Judge, type Work } from './finish.ts'
import type { CardsMaker, ConversationTools, createHost, MadeCard } from './host.ts'
import type { CardDraft } from '../shared/slash.ts'
import { clip, mask, plainLinks } from './kanban/text.ts'
import type { Store } from './store.ts'
import { countOf } from '../shared/team.ts'

type Host = Pick<ReturnType<typeof createHost>, 'automation' | 'handle' | 'projects' | 'context'>
type Options = {
  host: Host; store: Store; api: Api
  /** Writes a title from the first request; null when it cannot. */
  title?: (request: string, options: { apiKey?: string }) => Promise<string | null>
  /** Reads the last answer and says whether it leaves something open. */
  judge?: Judge
  /** Lets the AI of a conversation create cards when the person asks. */
  tools?: ConversationTools
  delayMs?: number; pollMs?: number; retryMs?: number; recheckMs?: number; resumeMs?: number
  onError?: (error: unknown) => void
}
/** What this machine remembers about the card of a conversation. */
type Memory = {
  /** Last message already told. */
  sequence: number
  /** Messages that came from the card, so they are not told back to it. */
  mine: string[]
  /** Name written for a conversation of the terminal, which has nowhere else to keep it. */
  title?: string
  named?: boolean
  /** The card already has the request as its description. */
  described?: boolean
  /** Whether the last turn left something open. "key" is the turn, "facts" what the machine showed then and "blind" how many times no model answered. */
  check?: { key: string; facts: string; blind: number; value: Check; /** The person concluded the card: what was open is no longer said. */ settled?: true }
}

/** "queued" is a turn that waits to go on by itself; the board knows it as work. */
const ACTIVE = ['working', 'queued', 'question', 'permission']
const TITLE = 60
const MAX_TEXT = 4000
const DAY = 86_400_000
const MAX_PICTURES = 12
/** Times the AI goes back for the same request. After them it is the person who looks. */
const MOST_BACK = 2
/** Below this it is an icon of the project, not a screen worth showing. */
const MIN_PICTURE = 4096
const SMALL_IMAGE = /^image\/(png|jpeg|webp|gif)$/
const WAITING = 'sessionCards:waiting'

/** First words of the request, until the real title arrives. */
export function provisionalTitle(request: string): string {
  const line = mask(request).split('\n').map(item => item.replace(/^[\s#>*-]+/, '').replace(/\s+/g, ' ').trim()).find(Boolean) ?? ''
  if (line.length <= TITLE) return line || 'Conversa'
  const cut = line.slice(0, TITLE - 1)
  return (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut) + '…'
}

const files = (rows: Data[]) => [...new Set(rows.flatMap(row => (row.tool?.diff ?? []).map((item: Data) => String(item.path).split('/').at(-1))))].filter(Boolean) as string[]
const plural = (count: number, one: string, many: string) => count + ' ' + (count === 1 ? one : many)

/** What happened in the messages, in the words of the board: requests, plans, what was touched and the final answer. */
export function activities(rows: Data[], change: SessionChange, mine: string[] = []): Data[] {
  const { session } = change
  const events: Data[] = []
  if (change.extern && change.request) events.push({ key: 'request', author: 'user', kind: 'comment', text: clip(change.request, MAX_TEXT) })
  const at = rows.findLastIndex(row => row.role === 'user')
  const ended = !ACTIVE.includes(session.situation)
  for (const row of rows) {
    if (row.role === 'user' && !mine.includes(digest(String(row.text)))) events.push({ key: 'm' + row.sequence, author: 'user', kind: 'comment', text: clip(row.text, MAX_TEXT) })
    if (row.tool?.name === 'ExitPlanMode' && row.tool.input) {
      let plan = String(row.tool.input)
      try { plan = String(JSON.parse(plan).plan ?? plan) } catch { /* Shortened text. */ }
      events.push({ key: 'm' + row.sequence, author: 'coder', kind: 'plan', text: clip(plainLinks(plan), MAX_TEXT) })
    }
  }
  if (ended) {
    const turn = rows.slice(at + 1)
    const touched = files(turn), commands = turn.filter(row => row.tool?.kind === 'command' && !row.tool.unfinished).length
    const work = [touched.length ? 'Mudou ' + plural(touched.length, 'arquivo', 'arquivos') + ': ' + touched.slice(0, 8).join(', ') + (touched.length > 8 ? '…' : '') : '',
      commands ? 'rodou ' + plural(commands, 'comando', 'comandos') : ''].filter(Boolean).join('; ')
    if (work) events.push({ key: 'w' + turn.at(-1)!.sequence, author: 'coder', kind: 'state', text: work[0].toUpperCase() + work.slice(1) + '.' })
    const answer = turn.findLast(row => row.role === 'assistant')
    if (answer) events.push({ key: 'm' + answer.sequence, author: 'coder', kind: 'comment', text: clip(plainLinks(answer.text), MAX_TEXT) })
    else if (change.extern && change.lastText) events.push({ key: 'x' + digest(change.lastText).slice(0, 16), author: 'coder', kind: 'comment', text: clip(plainLinks(change.lastText), MAX_TEXT) })
  }
  const { tests } = change
  if (tests && tests.state !== 'running') events.push({ key: 't' + tests.at, author: 'system', kind: 'tests', text: [tests.summary, ...tests.failures.map(name => '- ' + name), 'Comando: ' + tests.command].join('\n') })
  if (['question', 'permission', 'blocked', 'error', 'interrupted'].includes(session.situation)) {
    events.push({ key: 's' + session.situation + session.situationAt, author: 'system', kind: session.situation === 'interrupted' ? 'state' : 'blocker', important: true, text: session.situationText })
  }
  return events.slice(-40).map(event => ({ ...event, text: mask(String(event.text)) }))
}

/**
 * Every conversation that works gets a card, and the card follows it. The conversation always leads: nothing here starts, stops
 * or changes the work, and what the owner writes in the card goes to the conversation as an ordinary message.
 */
export function startSessionCards(options: Options) {
  const { host, store, api } = options
  const delayMs = options.delayMs ?? 1500
  const retryMs = options.retryMs ?? 5000
  const report = (error: unknown) => options.onError?.(error)
  const latest = new Map<string, SessionChange>()
  const timers = new Map<string, NodeJS.Timeout>()
  const working = new Map<string, Promise<void>>()
  const sent = new Map<string, string>()
  const failures = new Map<string, number>()
  const naming = new Set<string>()
  const judge = options.judge ?? modelJudge(() => store.setting('claudeKey') ?? undefined)
  const checking = new Map<string, string>()
  const works = new Map<string, { key: string; work: Work }>()
  /** Turns the AI went back from: how they ended is no news, because another one is beginning. */
  const resuming = new Map<string, { turn: string; timer: NodeJS.Timeout }>()
  let closed = false

  const mode = () => store.setting('autoCards') || 'all'
  const list = (name: string): string[] => { try { return JSON.parse(store.setting(name) ?? '[]') } catch { return [] } }
  const waiting = new Set(list(WAITING))
  function wait(session: string, value: boolean) {
    if (waiting.has(session) === value) return
    if (value) waiting.add(session)
    else waiting.delete(session)
    store.configure(WAITING, waiting.size ? JSON.stringify([...waiting].slice(-200)) : '')
  }
  const nameOf = (session: string) => 'sessionCard:' + session
  function memory(session: string): Memory | undefined { try { return JSON.parse(store.setting(nameOf(session)) ?? 'null') ?? undefined } catch { return undefined } }
  const remember = (session: string, value: Memory) => store.configure(nameOf(session), JSON.stringify({ ...value, mine: value.mine.slice(-20) }))

  function heard(change: SessionChange) {
    // A general conversation is private and never becomes a card by itself.
    if ((change.session as Data).kind === 'general') return
    const { session } = change
    // The cards of the engine tell their own story.
    if (closed || session.card || mode() === 'off' || (change.extern && mode() === 'otg')) return
    // Only what works from now on becomes a card; the history of the machine stays where it is.
    if (!session.cardRef && !waiting.has(session.id) && !ACTIVE.includes(session.situation)) return
    if (!session.cardRef) wait(session.id, true)
    const news = latest.get(session.id)?.session.situation !== session.situation
    latest.set(session.id, change)
    schedule(session.id, news ? Math.min(200, delayMs) : delayMs, news)
  }

  function schedule(session: string, ms: number, sooner = false) {
    if (closed || (timers.has(session) && !sooner)) return
    clearTimeout(timers.get(session))
    timers.set(session, setTimeout(() => {
      timers.delete(session)
      const next = (working.get(session) ?? Promise.resolve()).then(() => tell(session)).catch(error => {
        report(error)
        // The relay may be away for hours. The conversation keeps everything, so the last state is enough to catch up.
        const count = (failures.get(session) ?? 0) + 1
        failures.set(session, count)
        schedule(session, Math.min(300_000, retryMs * 2 ** Math.min(count, 6)))
      })
      working.set(session, next)
      void next.finally(() => { if (working.get(session) === next) working.delete(session) })
    }, ms).unref())
  }

  async function tell(id: string) {
    const change = latest.get(id)
    if (closed || !change) return
    // The last news says that the turn ended and another one already begins, or that one is still leaving: what is there now is neither of them.
    if (moving(change)) return schedule(id, delayMs)
    const { session, usage, tests } = change
    // Rows are read again here, so nothing said while the relay was away is lost.
    const all = change.extern ? [] : store.page(id, undefined, 400)
    const known = memory(id)
    const first = known?.sequence ?? Math.max(0, Number(all.findLast(row => row.role === 'user')?.sequence ?? 1) - 1)
    const rows = all.filter(row => row.sequence > first)
    // The name Claude Code shows for a conversation of the terminal is only a nickname made from the folder.
    const request = String((change.extern ? change.request ?? (session.agent === 'claude' ? '' : session.title) : all.find(row => row.role === 'user')?.text ?? session.title) ?? '')
    const own = known?.title ?? (session.titleBy === 'auto' ? undefined : session.title)
    const path = session.cwd ?? host.projects.get(session.project)?.cwd
    const described = known?.described || !request.trim()
    const events = activities(rows, change, known?.mine)
    const turn = turnOf(change), told = known?.check?.key === turn ? known?.check?.value : undefined
    if (turn && resuming.get(id)?.turn === turn) return
    // What ended long ago, before there was this check, is not worth a model for each one: the board asks the owner to look.
    // One that was put away is not looked at: the person is done with it.
    const away = Boolean(session.archived) && !ACTIVE.includes(session.situation)
    const check: Check | undefined = turn && !away ? told ?? (Date.now() - Number(session.situationAt ?? 0) < DAY ? { state: 'checking', items: [], at: 0 } : undefined) : undefined
    host.automation.setCheck(id, known?.check?.key === turn && known?.check?.settled ? null : check ?? null)
    const fronts = dividedOf(change), line = fronts && 'Espera as frentes do trabalho: ' + fronts.over + ' de ' + fronts.total + ' prontas.'
    const body = {
      session: id, card: session.cardRef?.id, path, extern: change.extern,
      title: own ? clip(mask(String(own)), TITLE) : request.trim() ? provisionalTitle(request) : clip('Conversa em ' + String(path).split('/').at(-1), TITLE), titleBy: own ? 'ai' : 'auto',
      spec: described ? '' : clip(mask(request), MAX_TEXT),
      agent: session.agent, model: session.model ?? null, effort: session.effort ?? null,
      situation: fronts || session.situation === 'queued' ? 'working' : session.situation, situationText: line || mask(String(session.situationText ?? '')), stoppedBy: session.stoppedBy ?? undefined,
      progress: session.progress, tests, now: line ? line : ['working', 'queued'].includes(session.situation) ? mask(String(session.situationText ?? '')) : null,
      costUsd: typeof usage.costUsd === 'number' ? usage.costUsd : null, startedAt: session.situationAt ?? null, events, ...(check ? { check } : {}), ...(away ? { archived: true } : {}),
    }
    const signature = digest(JSON.stringify(body))
    if (sent.get(id) === signature) { if (check?.state === 'checking') verify(id, turn!); return }
    const answer = await api.call('session', body)
    if (answer.status >= 500 || answer.status === 429 || answer.status === 404) throw new Error('O Kanban não respondeu sobre a conversa.')
    failures.delete(id)
    sent.set(id, signature)
    if (answer.status >= 300) { wait(id, false); return report(new Error('O Kanban recusou o card da conversa: ' + answer.body.error)) }
    const card = answer.body.card as CardRef
    host.automation.setCardRef(id, card)
    wait(id, false)
    // The request itself stays inside the window until its answer is told, so "what was touched" covers the whole turn.
    const ended = !fronts && !ACTIVE.includes(session.situation)
    // Read again: a name or a message may have been noted while the relay answered.
    remember(id, { mine: [], ...memory(id), described: known?.described || Boolean(request.trim()), sequence: ended ? Number(rows.at(-1)?.sequence ?? first) : first })
    if (check?.state === 'checking' && !answer.body.archived) verify(id, turn!)
    if (ended && !answer.body.archived) await pictures(card.id, rows).catch(report)
    if (!own && !answer.body.archived) name(id, request)
  }

  /** It divided the work and its fronts go on: its own turn ended, and the work did not. */
  const dividedOf = ({ session }: Pick<SessionChange, 'session'>) => session.situation === 'done' && session.team && !session.team.ended ? countOf(session.team) : undefined
  const moving = ({ session, extern }: SessionChange) => !extern && session.situation === 'done' && host.automation.busy(session.id)
  /** The turn that ended, or undefined while the conversation is not at rest. */
  const turnOf = ({ session, extern, lastText }: SessionChange): string | undefined => session.situation !== 'done' || dividedOf({ session }) ? undefined
    : digest(JSON.stringify([session.situationAt, extern ? lastText : store.page(session.id, undefined, 1)[0]?.sequence ?? 0]))

  /** A few at a time: each one opens git and a model. */
  let free = 3
  const line: (() => void)[] = []
  async function oneOfFew<T>(run: () => Promise<T>): Promise<T> {
    if (free > 0) free--
    else await new Promise<void>(go => line.push(go))
    try { return await run() } finally { const next = line.shift(); if (next) next(); else free++ }
  }

  /** What the other conversations of this machine did since then. One that said nothing new is not read again. */
  const read = new Map<string, { key: string; work: Work }>()
  function neighbours(id: string, since: number): Work[] {
    if (read.size > 100) read.clear()
    return store.list().filter(row => row.id !== id && Number(row.updated) >= since).slice(0, 12).map(row => {
      const key = since + ':' + (store.page(row.id, undefined, 1)[0]?.sequence ?? 0), known = read.get(row.id)
      if (known?.key === key) return known.work
      const work = workOf(before => store.page(row.id, before, 400).filter(message => Number(message.at) >= since), String(row.cwd ?? host.projects.get(row.project)?.cwd ?? '/'))
      read.set(row.id, { key, work })
      return work
    })
  }

  async function factsNow(id: string, turn: string, change: SessionChange) {
    const cwd = String(change.session.cwd ?? host.projects.get(change.session.project)?.cwd)
    let kept = works.get(id)
    if (works.size > 300) works.clear()
    if (kept?.key !== turn) works.set(id, kept = { key: turn, work: change.extern ? outside(change) : workOf(before => store.page(id, before, 400), cwd) })
    // An old red run that the AI already explained, and a model accepted, is not asked about again at every request.
    const seen = change.tests?.state === 'failed' && store.setting('testsSeen:' + id) === String(change.tests.at)
    return { work: kept.work, facts: await factsOf(kept.work, seen ? { ...change, tests: null } : change, cwd, () => neighbours(id, kept.work.since)) }
  }

  /** Looks at what is really there when a turn ends, and tells the board. An answer about a turn that is no longer the last one is dropped. */
  function verify(id: string, turn: string) {
    if (closed || checking.get(id) === turn) return
    checking.set(id, turn)
    const keep = (check: Memory['check']) => { const known = memory(id); if (known) remember(id, { ...known, check }) }
    void oneOfFew(async () => {
      const change = latest.get(id)
      if (closed || !change || turnOf(change) !== turn) return
      const { work, facts } = await factsNow(id, turn, change)
      // What is open is open: no model is asked to confirm it.
      const verdict = facts.pending.length ? null : await judge({ requests: work.requests, answers: work.answers, answer: change.lastText, facts, published: work.published }).catch(error => { report(error); return null })
      const now = latest.get(id)
      if (closed || !now || moving(now) || turnOf(now) !== turn) return
      const saved = memory(id)?.check, before = saved?.key === turn ? saved : undefined
      const blind = facts.pending.length || verdict ? 0 : (before?.blind ?? 0) + 1
      const value = conclusion(facts, verdict, Date.now(), wentBack(id) > 0 || /\d+$/.exec(store.setting('delivery:' + id) ?? '')?.[0] === String(store.lastRequestOf(id)?.sequence))
      if (value.state !== 'complete' && !value.owner && (verdict || facts.pending.length) && goBack(id, turn, now, value.items)) return
      if (value.state === 'complete' && facts.doubts.includes(OLD_TESTS) && change.tests) store.configure('testsSeen:' + id, String(change.tests.at))
      keep({ key: turn, facts: digest(JSON.stringify(facts)), blind, value })
    }).catch(error => {
      report(error)
      // What could not be looked at is not finished, and is looked at again later.
      if (!closed) keep({ key: turn, facts: '', blind: (memory(id)?.check?.blind ?? 0) + 1, value: conclusion({ pending: [], doubts: [] }, null) })
    }).finally(() => {
      if (checking.get(id) === turn) checking.delete(id)
      if (!closed) schedule(id, 0, true)
    })
  }

  /** How many times the AI already went back in the last request of this conversation. */
  const backOf = (id: string): { request?: number; count: number } => { try { return JSON.parse(store.setting('goBack:' + id) || 'null') ?? { count: 0 } } catch { return { count: 0 } } }
  function wentBack(id: string): number {
    const { request, count } = backOf(id)
    return request !== undefined && request === store.lastRequestOf(id)?.sequence ? count : 0
  }
  /**
   * What the check found open goes back to the AI, which finishes it instead of leaving the card stopped. Only where the owner asked for finished
   * work ("delivery"), a few times for each request, and never what depends on the person.
   */
  function goBack(id: string, turn: string, { session, extern }: SessionChange, items: string[]): boolean {
    if (extern || session.card || session.parent || session.front || session.mode === 'plan' || store.setting('delivery') !== 'on') return false
    const request = store.lastRequestOf(id)?.sequence, count = wentBack(id)
    if (request === undefined || count >= MOST_BACK) return false
    if (!host.automation.finishDelivery(id, request, FINISH(items), ['O OTG conferiu, e ainda faltava algo. A IA voltou para terminar.', ...items].join(' '))) return false
    store.configure('goBack:' + id, JSON.stringify({ request, count: count + 1 }))
    clearTimeout(resuming.get(id)?.timer)
    // If the turn could not even begin, the conversation says again how it is.
    resuming.set(id, { turn, timer: setTimeout(() => { resuming.delete(id); if (!closed) schedule(id, 0, true) }, options.resumeMs ?? 60_000).unref() })
    return true
  }

  /** The person may commit, push or change a file after the turn: the answer follows what is there now. */
  async function recheck() {
    for (const [id, change] of latest) {
      const turn = turnOf(change), known = turn && memory(id)?.check
      // A proven end stays proven: what others do later in the same folder is not of this one.
      if (!turn || !known || known.key !== turn || known.settled || known.value.state === 'complete' || checking.has(id) || Date.now() - Number(change.session.situationAt ?? 0) > DAY) continue
      const { facts } = await factsNow(id, turn, change)
      if (closed) return
      if (digest(JSON.stringify(facts)) !== known.facts || (known.blind > 0 && known.blind < 5)) verify(id, turn)
    }
  }

  /** Screens the agent opened or produced in this turn. */
  async function pictures(card: string, rows: Data[]) {
    const found = rows.filter(row => row.role === 'tool').flatMap(row => (row.attachments ?? []).filter((item: Data) => SMALL_IMAGE.test(item.mime) && item.size >= MIN_PICTURE)
      .map((item: Data) => ({ ...item, caption: String(row.tool?.title ?? item.name) })))
    for (const item of found.slice(-MAX_PICTURES)) {
      try {
        const answer = await api.call('evidence', { card, author: 'coder', caption: mask(item.caption).slice(0, 300), ...await pack(await attachment(item.id)) })
        // The board says when a card already has too many; the rest of them would get the same answer.
        if (answer.status === 409) return
      } catch (error) { report(error) }
    }
  }

  const ask = (method: string, path: string, body?: Data, query?: Record<string, string>, requestId?: string): Promise<Reply> => host.handle({ method, path, token: '', body, query, requestId }, true)

  async function attachment(id: string): Promise<Buffer> {
    const parts: Buffer[] = []
    for (let part = 0, total = 1; part < total; part++) {
      const { status, body } = await ask('GET', '/v1/uploads/' + id + '/content', undefined, { part: String(part) })
      if (status >= 300) throw new HttpError(status, String(body.error))
      total = Number(body.parts)
      parts.push(Buffer.from(String(body.data), 'base64'))
    }
    return Buffer.concat(parts)
  }

  /** Asks once for a title that says what is being done. If nobody can write it, the first words stay and the next turn tries again. */
  function name(id: string, request: string) {
    if (naming.has(id) || memory(id)?.named || !request.trim()) return
    naming.add(id)
    void (options.title ?? generateTitle)(mask(request), { apiKey: store.setting('claudeKey') }).then(title => {
      const known = memory(id), change = latest.get(id)
      if (closed || !title || !known || !change) return
      remember(id, { ...known, named: true, ...(change.extern ? { title } : {}) })
      if (change.extern) schedule(id, 0)
      else host.automation.setTitle(id, title)
    }).catch(report).finally(() => naming.delete(id))
  }

  /** What the owner wrote in the cards goes to the conversations as ordinary messages. The key makes a repetition harmless. */
  let done: string[] = [], failed: Data[] = []
  async function deliver() {
    if (closed || (!store.cardRefs().size && !done.length && !failed.length)) return
    const told = { done, failed }
    const answer = await api.call('messages', told)
    if (answer.status >= 300) throw new Error('O Kanban não entregou as mensagens dos cards.')
    done = done.slice(told.done.length)
    failed = failed.slice(told.failed.length)
    for (const id of (answer.body.concluded ?? []) as string[]) {
      const known = memory(id), turn = latest.has(id) && turnOf(latest.get(id)!)
      if (!known?.check || known.check.settled || known.check.value.state === 'complete' || known.check.key !== turn) continue
      remember(id, { ...known, check: { ...known.check, settled: true } })
      host.automation.setCheck(id, null)
    }
    for (const message of answer.body.messages as Data[]) {
      try {
        const attachments = []
        for (const image of message.images ?? []) attachments.push(await download(String(image)))
        // Written before it is sent, so the conversation never tells it back to the card.
        const known = memory(message.session)
        if (known) remember(message.session, { ...known, mine: [...known.mine, digest(message.text)] })
        const result = await ask('POST', '/v1/message', { session: message.session, text: message.text, ...(attachments.length ? { attachments } : {}) }, undefined, message.id)
        // The answer of an operation is kept by the host, so asking again would only repeat it.
        if (result.status < 300) done.push(message.id)
        else failed.push({ id: message.id, reason: String(result.body.error ?? 'a conversa recusou a mensagem.') })
      } catch (error) {
        // What cannot work is told to the owner; the rest is tried again in the next round.
        if (error instanceof HttpError && error.status < 500 && error.status !== 429) failed.push({ id: message.id, reason: error.message })
        else report(error)
      }
    }
    if (done.length || failed.length) await deliver()
  }

  async function download(id: string): Promise<string> {
    const answer = await api.call('image', { id })
    if (answer.status >= 300) throw new HttpError(answer.status, 'A imagem do card não pôde ser baixada.')
    const { data, mime } = answer.body, bytes = Buffer.from(String(data), 'base64')
    const opened = await ask('POST', '/v1/uploads', { name: 'imagem.' + String(mime).split('/')[1], mime, size: bytes.length })
    if (opened.status >= 300) throw new HttpError(opened.status, String(opened.body.error))
    const { id: upload, chunkSize, parts } = opened.body
    for (let index = 0; index < parts; index++) await ask('POST', '/v1/uploads/' + upload + '/part', { index, data: bytes.subarray(index * chunkSize, (index + 1) * chunkSize).toString('base64') })
    const ready = await ask('POST', '/v1/uploads/' + upload + '/complete', {})
    if (ready.status >= 300) throw new HttpError(ready.status, String(ready.body.error))
    return upload
  }

  /**
   * The card a person asks for in a general conversation: a summary and the way back. The words are kept before they are sent, so asking
   * again after a lost answer repeats the same request, and the board answers with the same card.
   */
  async function toCard(id: string, project: Project): Promise<CardRef> {
    const name = 'toCard:' + id
    const kept = ((): { path: string; body: Data; at: number } | undefined => { try { return JSON.parse(store.setting(name) || 'null') ?? undefined } catch { return undefined } })()
    const open = kept && Date.now() - kept.at < DAY ? kept : undefined
    if (open && open.path !== project.cwd) throw new HttpError(409, 'O pedido anterior, para o projeto “' + open.path.split('/').at(-1) + '”, ainda não foi confirmado. Repita com o mesmo projeto.')
    const intent = open ?? { path: project.cwd, body: summary(id, project), at: Date.now() }
    if (!open) store.configure(name, JSON.stringify(intent))
    const answer = await api.call('card', intent.body, 'to-card-' + id + '-' + intent.at).catch(error => { report(error); return undefined })
    if (!answer || answer.status >= 500 || answer.status === 429) throw new HttpError(503, 'O Kanban não respondeu. Tente de novo: o card não sai repetido.')
    store.configure(name, '')
    if (answer.status === 404) throw new HttpError(409, 'O console ainda não sabe criar card de uma conversa geral. Atualize o OTG do servidor do console.')
    if (answer.status >= 300) throw new HttpError(409, String(answer.body.error ?? 'O Kanban recusou o card.'))
    return answer.body.card as CardRef
  }

  /** One request for each card, so that a lost answer repeats only what was not made. The same card asked for again, in the same conversation, is the one that is there. */
  async function makeCards(id: string, project: Project, drafts: CardDraft[], from: Parameters<CardsMaker>[3], sequence = false): Promise<MadeCard[]> {
    const link = address(id), made: MadeCard[] = []
    for (const draft of drafts) {
      const body = { path: project.cwd, title: clip(mask(draft.title), 200), spec: [mask(draft.spec), link && '[Conversa de origem](' + link + ')'].filter(Boolean).join('\n\n'), from,
        ...(draft.acceptance ? { acceptance: draft.acceptance.map(item => mask(item)) } : {}), ...(draft.priority ? { priority: draft.priority } : {}),
        ...(sequence && made.length ? { after: made.at(-1)!.id } : {}) }
      const answer = await api.call('card', body, 'cards-' + digest(JSON.stringify([id, body])).slice(0, 48)).catch(error => { report(error); return undefined })
      if (answer && answer.status < 300) { made.push(answer.body.card as MadeCard); continue }
      if (!answer || answer.status >= 500 || answer.status === 429) throw new HttpError(503, 'O Kanban não respondeu. Tente de novo: o card não sai repetido.')
      if (answer.status === 404) throw new HttpError(409, 'O console ainda não sabe criar cards de uma conversa. Atualize o OTG do servidor do console.')
      throw new HttpError(409, String(answer.body.error ?? 'O Kanban recusou o card.'))
    }
    return made
  }

  function address(id: string): string {
    const { relay, id: machine } = host.context.config
    // The machine itself also makes cards, from no conversation.
    return id && relay?.url ? publicUrl(relay.url) + '/#/s/' + encodeURIComponent(machine) + '/' + encodeURIComponent(id) : ''
  }

  function summary(id: string, project: Project): Data {
    const session = store.get(id), last = store.lastText(id), link = address(id)
    const request = String(store.messages(id).find(row => row.role === 'user')?.text ?? '')
    const spec = [request, last ? '## O que a IA respondeu por último\n\n' + clip(plainLinks(last), MAX_TEXT) : '', link ? '[Conversa de origem](' + link + '), aberta só para quem a começou.' : '']
    return { path: project.cwd, title: session.titleBy === 'auto' && request.trim() ? provisionalTitle(request) : clip(mask(String(session.title)), TITLE), spec: spec.filter(part => part.trim()).map(part => clip(mask(part), 16_000)).join('\n\n') }
  }

  const forgetOne = host.automation.onToCard(toCard), forgetMany = host.automation.onCards(makeCards, options.tools), forget = () => { forgetOne(); forgetMany() }
  const stop = host.automation.onSession(heard)
  // Conversations that were still waiting for the relay when the service stopped.
  for (const session of waiting) store.onSession(session)
  let round: Promise<void> = Promise.resolve()
  let busy = false
  const poll = setInterval(() => {
    if (busy) return
    busy = true
    round = deliver().catch(report).finally(() => { busy = false })
  }, options.pollMs ?? 5000).unref()
  let looking: Promise<void> | undefined
  const rechecks = setInterval(() => { looking ??= recheck().catch(report).finally(() => { looking = undefined }) }, options.recheckMs ?? 60_000).unref()

  return {
    deliver,
    async stop() {
      closed = true
      stop()
      forget()
      clearInterval(poll)
      clearInterval(rechecks)
      for (const timer of [...timers.values(), ...[...resuming.values()].map(item => item.timer)]) clearTimeout(timer)
      await Promise.all([round, ...working.values()])
    },
  }
}
