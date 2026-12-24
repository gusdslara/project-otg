import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { digest, type Data, type Reply } from '../common.ts'
import { parseCommand } from '../kanban/command.ts'
import { branchName, publicWebUrl } from '../kanban/domain.ts'
import type { Progress } from '../contract.ts'
import type { Todo } from '../messages.ts'
import { progressOf } from '../situation.ts'
import { countJUnit, countTests, parseTests } from '../tests-report.ts'
import { clip, gist, hasCredential, mask, plainLinks, slug, untrusted } from '../kanban/text.ts'
import type { Diary } from './diary.ts'
import { describe, detectTest } from './discover.ts'
import { halted, outgrown } from './ends.ts'
import type { Git } from './git.ts'
import { agentEnv, inside, protectedFiles, scriptsChanged, secretFile, secretValues } from './guard.ts'
import { coderTools, createCardMcp, reviewerTools } from './mcp.ts'
import type { AgentAbility, Api, Clock, Deployer, GitHub, LocalProject, PullRequest, Sessions } from './ports.ts'
import { keepPrint, MAX_PRINTS, printFrom, sharePrints } from './prints.ts'
import { runSteps, type Runner } from './process.ts'
import { junitFiles } from './reports.ts'
import { checksFailed, coderPrompt, conflictPrompt, keepGoing, nothingChanged, readVerdict, reviewerPrompt, reviewRejected, sameCode, testsFailed, told, verdictMissing, type Verdict } from './prompts.ts'

export type EngineOptions = {
  api: Api
  sessions: Sessions
  git: Git
  github: GitHub
  deployer: Deployer
  diary: Diary
  /** Folders of this PC that may appear in the Kanban. Nothing outside this list is ever touched. */
  projects: () => LocalProject[] | Promise<LocalProject[]>
  /** Where the worktrees of the cards live; must be outside every project. */
  worktrees: string
  /** What each agent can do in cards here. An agent that is not listed works as always. */
  agents?: () => Promise<Record<string, AgentAbility>>
  /** Address where the engine's mcp.handle is served, reachable by the agents. */
  mcpUrl?: string
  capacity?: number
  tickMs?: number
  pollMs?: number
  /** How long to wait for GitHub checks before asking for help. */
  checksMs?: number
  health?: { tries: number; everyMs: number }
  retryMs?: number
  clock?: Clock
  runner?: Runner
  env?: NodeJS.ProcessEnv
  onError?: (error: unknown) => void
}
export type Engine = ReturnType<typeof createEngine>

type Role = 'coder' | 'reviewer'
type Reason = 'paused' | 'stale' | 'shutdown'
class Stop extends Error {
  reason: Reason
  constructor(reason: Reason) { super(reason); this.reason = reason }
}
/** The card needs a person. "key" names exactly what resuming approves. */
class Wait extends Error {
  hold: string
  key: string | null
  flag: 'needs_you' | 'failed' | 'paused'
  patch: Data
  retryAt?: number
  /** Set when it is the agent that asks. */
  waiting?: 'question'
  constructor(hold: string, reason: string, key: string | null = null, extra: { flag?: 'failed' | 'paused'; patch?: Data; retryAt?: number; waiting?: 'question' } = {}) {
    super(reason)
    this.hold = hold
    this.key = key
    this.flag = extra.flag ?? 'needs_you'
    this.patch = extra.patch ?? {}
    this.retryAt = extra.retryAt
    this.waiting = extra.waiting
  }
}

type Run = {
  id: string; card: Data; project: Data; fence: number; diary: Data; cancel: AbortController
  comments: Data[]; leased: boolean; done: Promise<void>; tokens: string[]
  /** What the screens show while the agent works; goes with each renewal of the reservation. */
  live: { progress?: Progress; now?: string | null }
}

const systemClock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(error => { throw signal?.aborted ? signal.reason : error }),
}

export function createEngine(options: EngineOptions) {
  const { api, sessions, git, github, deployer, diary } = options
  const clock = options.clock ?? systemClock
  const runner = options.runner ?? runSteps
  const capacity = options.capacity ?? 3
  const pollMs = options.pollMs ?? 2000
  const retryMs = options.retryMs ?? 2000
  const env = agentEnv(options.env ?? process.env)
  const literals = secretValues(options.env ?? process.env)
  const clean = (text: string) => mask(text, literals)
  const report = (error: unknown) => options.onError?.(error)
  const active = new Map<string, Run>()
  const mcp = createCardMcp(diary.secret())
  let known = new Map<string, LocalProject>()
  let abilities: Record<string, AgentAbility> = {}
  const waking = new Set<string>()
  let registered = 0
  let ready = false
  // After a restart, the fences in the diary prove these reservations were ours, so there is no need to wait for them to expire.
  let held: Data[] = diary.runs().filter(row => row.leased).map(row => ({ card: row.card, fence: row.fence }))
  let closed = false

  mkdirSync(options.worktrees, { recursive: true, mode: 0o700 })
  const root = realpathSync(options.worktrees)

  // ---- Relay

  const abort = (run: Run, reason: Reason) => { if (!run.cancel.signal.aborted) run.cancel.abort(new Stop(reason)) }
  const save = (run: Run) => diary.saveRun(run.id, { ...run.diary, fence: run.fence, leased: run.leased })

  /** Repeats the same report until the relay answers; the key makes the repetition harmless. */
  async function tell(run: Run, body: Data, final = false): Promise<Data> {
    const key = randomUUID()
    // Without any number from the agents the cost is unknown, which is not the same as free.
    const costs = Object.values<number>(run.diary.costs), costUsd = costs.length ? costs.reduce((sum, value) => sum + value, 0) : null
    // Messages already given to the agent are confirmed in the same step, so the relay knows if there is another one to read.
    const done = run.comments.filter(item => run.diary.read.includes(item.id)).map(item => item.id)
    const payload = { ...run.live, ...body, card: run.id, fence: run.fence, done, patch: { ...body.patch, costUsd } }
    for (let attempt = 0; ; attempt++) {
      if (!final || run.cancel.signal.reason?.reason === 'shutdown') run.cancel.signal.throwIfAborted()
      let answer: Reply | undefined
      try { answer = await api.call('report', payload, key, final ? undefined : run.cancel.signal) } catch (error) {
        if (!final) run.cancel.signal.throwIfAborted()
        if (final && attempt >= 5) throw error
      }
      if (answer && answer.status < 300) {
        run.card = answer.body.card
        run.leased = answer.body.leaseUntil !== null
        run.comments = run.comments.filter(item => !done.includes(item.id))
        hear(run, answer.body.comments ?? [])
        save(run)
        return answer.body
      }
      if (answer?.body.stale) { abort(run, 'stale'); run.cancel.signal.throwIfAborted() }
      if (answer && answer.status < 500 && answer.status !== 429) throw new Error('O Kanban recusou a etapa: ' + answer.body.error)
      await clock.sleep(Math.min(30_000, retryMs * 2 ** attempt), final ? undefined : run.cancel.signal)
    }
  }
  const hear = (run: Run, comments: Data[]) => { for (const item of comments) if (!run.comments.some(known => known.id === item.id)) run.comments.push(item) }
  const note = (run: Run, key: string, author: string, kind: string, text: string, extra: Data = {}) =>
    ({ key: 'r' + run.card.round + ':' + key, author, kind, text: clean(text), ...extra })
  /** Asks the relay, immediately before an effect that cannot be undone, whether the card is still ours and nothing is paused. */
  async function checkpoint(run: Run) {
    const answer = await tell(run, { stage: run.card.stage })
    if (answer.stopped) { abort(run, 'paused'); run.cancel.signal.throwIfAborted() }
  }

  const homepages = new Map<string, { at: number; url: Promise<string | null> }>()
  const cached: GitHub = { ...github, homepage(repo) {
    const saved = homepages.get(repo)
    if (saved && clock.now() - saved.at < 24 * 3_600_000) return saved.url
    const url = github.homepage(repo).catch(() => null)
    homepages.set(repo, { at: clock.now(), url })
    return url
  } }

  async function register() {
    registered = clock.now()
    const found = [...await options.projects()].flatMap(project => {
      try {
        const path = realpathSync(project.path)
        if (inside(root, path) || inside(path, root)) throw new Error('A pasta dos worktrees precisa ficar fora dos projetos.')
        return [{ ...project, path }]
      } catch (error) { report(error); return [] }
    })
    known = new Map(found.map(project => [project.path, project]))
    const projects: Data[] = []
    for (let i = 0; i < found.length; i += 6) projects.push(...await Promise.all(found.slice(i, i + 6).map(project => describe(project, git, cached))))
    abilities = await options.agents?.() ?? {}
    const answer = await api.call('register', { projects, ...(options.agents ? { agents: abilities } : {}) })
    if (answer.status >= 300) throw new Error('Registro de projetos recusado: ' + answer.body.error)
    ready = true
  }

  // ---- Folder and branch

  function folder(run: Run): string {
    // The path came through the network: it only counts when it is one of the folders registered on this PC.
    const path = realpathSync(String(run.project.path))
    if (!known.has(path)) throw new Wait('other', 'A pasta do projeto não está registrada neste PC.')
    return path
  }
  const place = (run: Run, suffix = '') => {
    const path = join(root, run.project.id, run.card.number + '-' + slug(run.card.snapshot.title) + (run.card.cycle > 1 ? '-' + run.card.cycle : '') + suffix)
    if (!inside(root, path)) throw new Error('Pasta de worktree inválida.')
    return path
  }

  /** Creates the worktree of the card, or finds the one that already exists. The user's own checkout is never switched. */
  async function workspace(run: Run): Promise<string> {
    const d = run.diary
    const base = folder(run)
    if (d.worktree && existsSync(d.worktree)) return d.worktree
    if (!run.project.repo) throw new Wait('other', 'O projeto não tem um repositório do GitHub em “origin”.')
    const branch = d.branch ?? run.card.branch ?? branchName('feature/' + run.card.number + '-' + slug(run.card.snapshot.title) + (run.card.cycle > 1 ? '-' + run.card.cycle : ''))
    const target = run.project.targetBranch
    const path = d.worktree ?? run.card.worktree ?? place(run)
    if (!inside(root, path)) throw new Wait('other', 'A pasta deste card não é um worktree criado pelo motor.')
    if (branch === target) throw new Wait('other', 'A branch do card não pode ser a branch de destino.')
    await git.fetch(base, target)
    const mine = d.branch === branch || run.card.branch === branch
    const local = await git.hasBranch(base, branch)
    if (local && !mine) throw new Wait('other', 'Já existe uma branch local ' + branch + ' que não foi criada por este card.')
    // The intention is saved first: after a crash, a branch with this name is known to be ours.
    Object.assign(d, { branch, worktree: path, guard: d.guard ?? await git.configKey(base) })
    save(run)
    if (!existsSync(path)) {
      mkdirSync(join(root, run.project.id), { recursive: true, mode: 0o700 })
      const remote = local ? null : await git.remoteHead(base, branch)
      if (remote && !mine) throw new Wait('other', 'Já existe uma branch ' + branch + ' no GitHub que não foi criada por este card.')
      if (remote) await git.fetch(base, branch)
      await git.addWorktree(base, path, branch, local ? null : git.target(remote ? branch : target))
    }
    return path
  }

  /** The agent had write access to this folder. Confirms it is still the right repository and branch before using credentials in it. */
  async function verify(run: Run, dir: string) {
    const base = folder(run)
    if (realpathSync(dir) !== dir || await git.commonDir(dir) !== await git.commonDir(base)) throw new Wait('other', 'A pasta do card não aponta mais para o repositório do projeto.')
    const branch = await git.branch(dir)
    if (branch !== run.diary.branch) throw new Wait('other', 'A pasta do card está em outra branch (' + (branch ?? 'nenhuma') + '). Volte para ' + run.diary.branch + '.')
    const guard = await git.configKey(base)
    if (guard !== run.diary.guard) {
      if (!run.card.approvals.includes('git:' + guard)) throw new Wait('other', 'A configuração do git deste repositório mudou durante a execução (remoto, credenciais ou programas). Confira “git config --local --list” e retome para aceitar.', 'git:' + guard)
      run.diary.guard = guard
      save(run)
    }
  }

  // ---- Conversations with the agents

  function access(run: Run, role: Role, cwd: string): { name: string; url: string; token: string } | undefined {
    if (!options.mcpUrl) return
    const d = run.diary
    const add = async (kind: string, text: string, extra: Data = {}, body: Data = {}) => {
      if (d.notes >= 200) throw new Error('Limite de registros deste card atingido.')
      d.notes++
      save(run)
      await tell(run, { ...body, events: [note(run, role + ':' + d.notes, role, kind, text, extra)] })
    }
    const words = (value: unknown, max: number) => {
      if (typeof value !== 'string' || !value.trim()) throw new Error('Texto obrigatório.')
      return clip(plainLinks(value.trim()), max)
    }
    const token = mcp.open([run.id, run.card.round, role].join(':'), {
      tools: role === 'coder' ? coderTools : reviewerTools,
      call: async (name, input) => {
        run.cancel.signal.throwIfAborted()
        if (name === 'card_get') {
          const { title, spec, acceptance } = run.card.snapshot
          return JSON.stringify({ number: run.card.number, title, spec, acceptance: acceptance.map((text: string, i: number) =>
            ({ index: i + 1, text, done: run.card.acceptance.some((item: Data) => item.text === text && item.done) })), ...told(await history(run).catch(error => { report(error); return [] })) })
        }
        if (name === 'card_comment') {
          if (!['comment', 'plan', 'decision', 'blocker'].includes(input.kind)) throw new Error('Tipo inválido.')
          await add(input.kind, words(input.text, 4000), { important: ['decision', 'blocker'].includes(input.kind) })
          return 'Registrado.'
        }
        if (name === 'card_add_evidence') {
          if (d.prints >= MAX_PRINTS) throw new Error('Limite de ' + MAX_PRINTS + ' imagens por rodada atingido.')
          const answer = await api.call('evidence', { ...await printFrom(cwd, input.path), caption: clean(words(input.caption, 300)), author: role, card: run.id, fence: run.fence }, undefined, run.cancel.signal)
          if (answer.status >= 300) throw new Error(String(answer.body.error ?? 'O Kanban recusou a imagem.'))
          if (answer.body.fresh) d.prints = (d.prints ?? 0) + 1
          save(run)
          return answer.body.fresh ? 'Imagem anexada ao card.' : 'Esta imagem já estava no card.'
        }
        if (name === 'card_request_input') {
          d.question = words(input.question, 1000)
          save(run)
          return 'Pergunta registrada. Encerre a resposta agora; você receberá a resposta do dono como próxima mensagem.'
        }
        if (name === 'card_report_url') {
          const url = publicWebUrl(input.url)
          await add('comment', 'Endereço informado pela IA.', { url }, { patch: { url } })
          return 'Endereço registrado.'
        }
        if (name === 'card_check_criterion') {
          const text = run.card.snapshot.acceptance[Number(input.index) - 1]
          if (typeof text !== 'string') throw new Error('Critério inexistente.')
          await tell(run, { criteria: [{ text, done: input.done !== false }] })
          return 'Critério atualizado.'
        }
        const verdict = readVerdict(input, String(d.reviewing))
        if (!verdict) throw new Error('Veredito incompleto ou de outro commit. O commit em review é ' + d.reviewing + '.')
        d.submitted = verdict
        save(run)
        return 'Veredito registrado. Encerre a resposta.'
      },
    })
    run.tokens.push(token)
    return { name: 'otg-card', url: options.mcpUrl, token }
  }

  function limits(run: Run) {
    const { maxMinutes, budgetUsd } = run.project
    const d = run.diary
    if (d.activeMs >= maxMinutes * 60_000) throw new Wait('limit', 'O card passou do limite de ' + maxMinutes + ' minutos de trabalho. Retome para liberar mais uma rodada.')
    const spent = Object.values<number>(d.costs).reduce((sum, value) => sum + value, 0) - d.costBase
    if (budgetUsd && spent >= budgetUsd) throw new Wait('limit', 'O card passou do limite de custo de US$ ' + budgetUsd + '. Retome para liberar mais uma rodada.')
  }

  async function interrupt(run: Run) {
    for (const slot of ['turn', 'reviewTurn']) {
      const session = run.diary[slot]?.session
      if (session) await sessions.interrupt(session).catch(() => {})
    }
  }

  /** Task list and activity of the session, as the screens show them. */
  function watch(run: Run, role: Role, todos: Todo[] | undefined, now: string | undefined) {
    const d = run.diary
    if (now !== undefined) run.live.now = clean(now)
    if (role !== 'coder' || !todos?.length) return
    const list = digest(JSON.stringify(todos))
    // The list left by the previous round says nothing about this one until the agent touches it.
    if (list === d.oldTasks) return
    d.oldTasks = null
    d.lastTasks = list
    const progress = progressOf(todos)
    run.live.progress = { ...progress, label: clean(progress.label) }
  }

  /** What was said about this card until now. A relay of an older version does not have it. */
  async function history(run: Run): Promise<Data[]> {
    const answer = await api.call('history', { card: run.id }, undefined, run.cancel.signal)
    if (answer.status >= 300 && answer.status !== 404) throw new Error('O Kanban não informou o histórico do card: ' + answer.body.error)
    return answer.body.events ?? []
  }

  /** What the owner wrote, with the pictures saved where the agent can open them. */
  async function words(cwd: string, comments: Data[]): Promise<string[]> {
    return Promise.all(comments.map(async item => {
      const paths = await Promise.all((item.images ?? []).map(async (id: string) => {
        try {
          const answer = await api.call('image', { id })
          if (answer.status >= 300) throw new Error(String(answer.body.error))
          return keepPrint(cwd, answer.body.data)
        } catch (error) { report(error); return 'uma imagem não pôde ser baixada' }
      }))
      return item.text + (paths.length ? '\n\nImagens anexadas pelo dono: ' + paths.join(', ') : '')
    }))
  }

  /**
   * Sends one message and waits for its end. The slot in the diary tells, after a crash, how far this got. "whole" explains the
   * job from the beginning, for when the conversation that knew it no longer exists.
   */
  async function converse(run: Run, slot: 'turn' | 'reviewTurn', input: { role: Role; cwd: string; text: string; whole: () => string; sessionKey: string; known?: string }): Promise<string> {
    const d = run.diary
    const signal = run.cancel.signal
    const agent = run.card.snapshot[input.role]
    const ability = abilities[agent.agent]
    if (ability && !ability[input.role]) throw new Wait('other', 'O agente escolhido não pode ' + (input.role === 'coder' ? 'programar' : 'revisar') + ' cards neste PC. ' + (ability.reason ?? '') + ' Troque o agente no card e tente de novo.')
    const common = { mode: input.role === 'coder' ? 'auto' as const : 'plan' as const, env, mcp: access(run, input.role, input.cwd) }
    const turn = d[slot] ??= { key: input.sessionKey + ':' + d.turns++, text: input.text, session: null, resumes: 0 }
    save(run)
    limits(run)
    if (!turn.session) {
      let session = input.known
      if (session && (await sessions.status(session)).state === 'missing') { session = undefined; turn.text = input.whole() }
      if (session) await sessions.send(session, { ...common, key: turn.key, text: turn.text })
      else {
        session = (await sessions.start({ ...common, key: turn.key, card: run.id, role: input.role, cwd: input.cwd, text: turn.text,
          title: 'Card ' + run.card.number + (input.role === 'coder' ? ' · ' : ' · Review · ') + run.card.snapshot.title,
          agent: agent.agent, model: agent.model, effort: agent.effort })).id
      }
      turn.session = session
      save(run)
      if (input.role === 'coder') d.session = session
      await tell(run, { patch: input.role === 'coder' ? { sessionId: session } : { reviewSession: session } })
    }
    let asked = ''
    let seen = clock.now()
    for (;;) {
      signal.throwIfAborted()
      const status = await sessions.status(turn.session)
      const at = clock.now()
      if (status.state !== 'waiting') d.activeMs += at - seen
      seen = at
      if (status.costUsd !== undefined) d.costs[turn.session] = Math.max(d.costs[turn.session] ?? 0, status.costUsd)
      watch(run, input.role, status.todos, status.now)
      save(run)
      const pending = status.state === 'waiting' ? status.pending ?? 'permissão' : ''
      if (pending !== asked) {
        asked = pending
        await tell(run, pending ? { flag: 'needs_you', hold: 'pending', waiting: status.pendingKind ?? 'permission', flagReason: clean(status.pendingKind === 'question' ? pending : 'A IA pede permissão: ' + pending) } : { flag: null })
      }
      if (status.state === 'idle') {
        d[slot] = null
        run.live.now = null
        save(run)
        if (common.mcp) mcp.close(common.mcp.token)
        return status.text ?? ''
      }
      if (['interrupted', 'blocked', 'error', 'missing'].includes(status.state)) {
        run.live.now = null
        // The card stops once for each end; coming back here means that the owner, or the clock, let it go on.
        const freed = turn.stopped
        turn.stopped = false
        const halt = freed ? null : halted(status, clock.now())
        if (halt) {
          turn.stopped = true
          save(run)
          throw new Wait(halt.hold, halt.reason, null, { flag: halt.flag === 'paused' ? 'paused' : undefined, retryAt: halt.retryAt })
        }
        if (freed) turn.resumes = 0
        else if (++turn.resumes > 3) {
          d[slot] = null
          save(run)
          throw new Wait('other', 'A IA parou várias vezes seguidas sem terminar.' + (status.reason ? ' Último motivo: ' + status.reason : '') + ' Veja a conversa e retome.')
        // A provider that is failing needs more time than a conversation that was only cut.
        } else await clock.sleep(status.state === 'error' ? retryMs * 5 ** turn.resumes : retryMs * turn.resumes, signal)
        // The folder keeps what was done; only the conversation has to go on.
        turn.key = input.sessionKey + ':' + d.turns++
        if (outgrown(status)) { Object.assign(turn, { session: null, text: input.whole() }); save(run); return converse(run, slot, { ...input, known: undefined }) }
        const comments = input.role === 'coder' ? fresh(run) : []
        const text = input.role === 'coder' ? keepGoing(await words(input.cwd, comments)) : 'A execução foi interrompida. Continue a review do commit ' + d.reviewing + ' e entregue o veredito.'
        await handOver(run, comments, () => sessions.send(turn.session, { ...common, key: turn.key, text })).catch(error => {
          // Nothing reached the agent, so this was not another stop of its own.
          if (!freed) turn.resumes--
          turn.stopped = freed
          save(run)
          throw error
        })
      } else {
        if (status.state === 'running') {
          turn.stopped = false
          try { limits(run) } catch (error) { await interrupt(run); d[slot] = null; save(run); throw error }
          if (input.role === 'coder') {
            for (const comment of fresh(run)) {
              const [text] = await words(input.cwd, [comment])
              await handOver(run, [comment], () => sessions.send(turn.session, { ...common, key: comment.id, text: 'Mensagem do dono:\n\n' + text }))
            }
          }
        }
        await clock.sleep(pollMs, signal)
      }
    }
  }

  // A comment is marked before it is sent: after a crash it may be missing, but it is never repeated. The next report confirms it.
  const fresh = (run: Run) => run.comments.filter(item => !run.diary.read.includes(item.id))
  function acknowledge(run: Run, comments: Data[]) {
    if (!comments.length) return
    run.diary.read = [...run.diary.read, ...comments.map(item => item.id)].slice(-200)
    save(run)
  }

  /** A refused message was not read: it stays for the next try. */
  async function handOver(run: Run, comments: Data[], send: () => Promise<void>) {
    acknowledge(run, comments)
    try { await send() } catch (error) {
      run.diary.read = run.diary.read.filter((id: string) => !comments.some(item => item.id === id))
      save(run)
      throw error
    }
  }

  // ---- Steps

  async function preparing(run: Run) {
    const dir = await workspace(run)
    await tell(run, { stage: 'coding', patch: { branch: run.diary.branch, worktree: dir } })
  }

  async function coding(run: Run) {
    const d = run.diary
    const dir = await workspace(run)
    if (!run.card.attempt) await tell(run, { attempt: 1, patch: { branch: d.branch, worktree: dir } })
    const whole = (extra: string) => coderPrompt(run.card.number, run.card.snapshot, d.branch, run.project.testCommand ?? detectTest(dir),
      [d.session ? 'Esta pasta já tem trabalho anterior deste card. Confira antes de mudar.' : '', extra].filter(Boolean).join('\n\n'))
    if (!d.turn && !d.question) {
      const comments = fresh(run)
      const said = await words(dir, comments)
      const message = [d.next ?? '', said.length || (d.briefed && !d.next) ? keepGoing(said) : ''].filter(Boolean).join('\n\n')
      d.turn = { key: ['c', run.id, run.card.round, d.turns++].join(':'), message, text: d.briefed ? message : whole(message), session: null, resumes: 0 }
      d.briefed = true
      d.next = null
      d.outside = null
      acknowledge(run, comments)
      save(run)
    }
    if (d.turn) {
      const answer = await converse(run, 'turn', { role: 'coder', cwd: dir, text: d.turn.text, whole: () => whole(d.turn.message), sessionKey: ['c', run.id, run.card.round].join(':'), known: d.session })
      d.answer = gist(clean(answer))
      save(run)
    }
    if (d.question) {
      const question = d.question
      d.question = null
      throw new Wait('question', question, null, { waiting: 'question' })
    }
    // A message that arrived at the last moment is read before the tests.
    if (fresh(run).length) return
    await tell(run, { stage: 'testing' })
  }

  /** Sends the card back to the coder, or stops it when the attempts are over. What came from outside does not spend an attempt. */
  async function rework(run: Run, reason: string, instructions: string, patch: Data = {}, events: Data[] = [], outside = false) {
    Object.assign(run.diary, { next: instructions, rejected: await git.head(run.diary.worktree) })
    save(run)
    if (outside) return void await tell(run, { patch, events, stage: 'coding' })
    if (run.card.attempt >= run.project.maxAttempts) {
      await tell(run, { patch, events, flag: 'failed', flagReason: reason + ' Limite de ' + run.project.maxAttempts + ' tentativas atingido.' })
      return
    }
    await tell(run, { patch, events, stage: 'coding', attempt: run.card.attempt + 1 })
  }

  async function commit(run: Run, dir: string): Promise<string> {
    const d = run.diary
    await verify(run, dir)
    if (d.conflicts?.length) {
      if (await git.markers(dir, d.conflicts)) throw new Wait('other', 'Ainda há marcadores de conflito em: ' + d.conflicts.slice(0, 10).join(', '))
    }
    const head = await git.commitAll(dir, 'feat: ' + clip(clean(run.card.snapshot.title), 100) + '\n\nCard OTG-' + run.card.number)
    d.conflicts = null
    save(run)
    return head
  }

  /** A credential that reaches GitHub is leaked even if the PR is never merged, so this runs before the push. */
  async function leaks(run: Run, dir: string, head: string) {
    const base = git.target(run.project.targetBranch)
    const changes = (await git.changes(dir, base, head)).filter(item => item.status !== 'D')
    const suspects: string[] = []
    for (const { path } of changes) {
      if (secretFile(path)) { suspects.push(path); continue }
      const added = (await git.patch(dir, base, head, [path])).split('\n').filter(line => line.startsWith('+')).join('\n')
      if (hasCredential(added) || literals.some(value => added.includes(value))) suspects.push(path)
    }
    if (!suspects.length) return
    const key = 'secret:' + digest(await git.patch(dir, base, head, suspects)).slice(0, 32)
    if (!run.card.approvals.includes(key)) {
      throw new Wait('secret', 'A mudança parece conter credenciais em: ' + suspects.slice(0, 10).join(', ') + '. Nada foi enviado. Assuma o card para remover, ou retome se for engano.', key)
    }
  }

  /** Something in the folder that was not there when the tests ended, for example what the owner asked for in the conversation. */
  async function strayed(run: Run, dir: string): Promise<boolean> {
    const now = await git.snapshot(dir)
    return now !== run.diary.leftover && now !== await git.tree(dir, 'HEAD')
  }

  async function testing(run: Run) {
    const d = run.diary
    const dir = await workspace(run)
    const head = await commit(run, dir)
    const target = git.target(run.project.targetBranch)
    const changed = (await git.changes(dir, target, head)).length > 0
    // With instructions still to be given, the agent has not had its chance yet.
    if (!changed || (d.rejected === head && !d.next)) {
      const said = d.answer ? ' A IA disse: “' + d.answer + '”' : ''
      const reason = changed ? 'A IA não mudou nada depois da reprovação.' : 'A IA terminou sem mudar nada.'
      // It may have asked something in plain text, so the owner reads the answer before this counts as a failure.
      if (d.asked !== head) {
        await tell(run, { stage: 'coding', flag: 'needs_you', hold: 'question', flagReason: clean(reason + said) })
        if (run.card.flag) { Object.assign(d, { asked: head, next: changed ? sameCode : nothingChanged }); save(run) }
        return
      }
      if (!changed) return rework(run, clean(reason + said), nothingChanged)
      // The owner has answered and the code stays: this same commit is judged once more.
      Object.assign(d, { rejected: null, tests: null, verdict: null })
      save(run)
    }
    await leaks(run, dir, head)
    const command = run.project.testCommand ?? detectTest(dir)
    if (!command) throw new Wait('other', 'O projeto não tem comando de testes. Configure um no projeto e retome.')
    if (d.tests?.sha !== head || d.tests.command !== command || d.tests.round !== run.card.round || !d.tests.report) {
      const startedAt = clock.now()
      await tell(run, { patch: { tests: { ...parseTests(command, '', null, { source: 'engine', startedAt, at: startedAt }), sha: head } } })
      const outcome = await runner(parseCommand(command, 'Comando de teste'), { cwd: dir, env, timeoutMs: Math.max(60_000, run.project.maxMinutes * 60_000 - d.activeMs), signal: run.cancel.signal })
      const at = clock.now()
      d.activeMs += at - startedAt
      const output = clean(outcome.output)
      const counts = countTests(output).total === null ? countJUnit(junitFiles(dir, startedAt)) : undefined
      // The exit code is the only verdict; the counts only explain it.
      const result = parseTests(command, output, outcome.code ?? 1, { source: 'engine', startedAt, at, counts })!
      const summary = outcome.timedOut ? 'Os testes passaram do tempo.' : result.state === 'failed' ? result.summary.replace(/\.$/, '') + ' (código ' + (outcome.code ?? 'desconhecido') + ').' : result.summary
      d.tests = { round: run.card.round, timedOut: outcome.timedOut, output: output.slice(-12_000), command, sha: head, report: { ...result, command, summary } }
      // Whatever moved the commit during the run makes the result worthless.
      if (await git.head(dir) !== head) { d.tests = null; save(run); throw new Wait('other', 'O commit mudou enquanto os testes rodavam. Retome para testar de novo.') }
      d.leftover = await git.snapshot(dir)
      save(run)
    }
    const { report: result, output, timedOut } = d.tests
    const tests = { ...result, sha: head }
    const failed = result.state === 'failed'
    const events = [note(run, 'tests:' + run.card.attempt + ':' + head, 'system', 'tests', result.summary + '\nComando: ' + command + '\nCommit: ' + head + '\n\n' + output.slice(failed ? -6000 : -1500))]
    const outside = typeof d.outside === 'string'
    if (failed) return rework(run, result.summary, (outside ? 'O código mudou por fora do seu trabalho. ' + d.outside + '\n\n' : '') + testsFailed(command, output, timedOut), { tests }, events, outside)
    d.outside = null
    save(run)
    await tell(run, { stage: run.card.column === 'review' ? 'reviewing' : 'opening_pr', patch: { tests }, events })
  }

  async function push(run: Run, dir: string) {
    const { branch } = run.diary
    const head = await git.head(dir)
    await leaks(run, dir, head)
    const remote = await git.remoteHead(dir, branch)
    if (remote === head) return
    if (remote) {
      await git.fetch(dir, branch)
      if (!await git.isAncestor(dir, remote, head)) throw new Wait('other', 'A branch ' + branch + ' tem no GitHub commits que não estão na pasta do card. Junte as duas e retome.')
    }
    await checkpoint(run)
    await git.push(dir, branch)
  }

  // Text inside a PR would otherwise notify whoever has that login on GitHub.
  const quiet = (text: string) => clean(text).replace(/(^|[^\w])@(?=\w)/g, '$1@<!-- -->')

  async function openingPr(run: Run) {
    const dir = await workspace(run)
    await verify(run, dir)
    const { repo, targetBranch } = run.project
    const { snapshot, number } = run.card
    await push(run, dir)
    const pr = await github.find(repo, run.diary.branch) ?? await github.create(repo, {
      branch: run.diary.branch, base: targetBranch, title: '[OTG-' + number + '] ' + quiet(snapshot.title),
      body: [quiet(clip(snapshot.spec || snapshot.title, 6000)), '', '### Critérios de aceite', ...(snapshot.acceptance.length ? snapshot.acceptance.map((item: string) => '- ' + quiet(item)) : ['Nenhum informado.']),
        '', 'Testes: ' + quiet(run.card.tests.command) + ' em ' + run.card.tests.sha, '', 'Aberto pelo Kanban do Project OTG.'].join('\n'),
    })
    await tell(run, { stage: 'waiting_review', patch: { pr: { number: pr.number, url: pr.url, state: 'open' } },
      events: [note(run, 'pr:' + pr.number + ':' + run.card.attempt, 'system', 'pr', 'PR #' + pr.number + ' pronto para review.', { url: pr.url })] })
  }

  async function reviewing(run: Run) {
    const d = run.diary
    const { repo, targetBranch } = run.project
    const target = git.target(targetBranch)
    const pr = await github.get(repo, run.card.pr.number)
    if (pr.state === 'merged') return merged(run, pr)
    if (pr.state === 'closed') throw new Wait('other', 'O PR foi fechado no GitHub. Reabra o PR e retome.')
    const dir = await workspace(run)
    await verify(run, dir)
    if (await strayed(run, dir)) {
      d.outside = 'Havia mudanças na pasta feitas depois dos testes.'
      save(run)
      return void await tell(run, { stage: 'testing', events: [note(run, 'strayed:' + await git.snapshot(dir), 'system', 'state', 'Mudanças feitas na pasta depois dos testes entraram no card. Elas passam por testes e review.', { important: true })] })
    }
    await git.fetch(dir, targetBranch)
    let head = await git.head(dir)
    const remote = await git.remoteHead(dir, d.branch)
    if (remote && remote !== head) {
      await git.fetch(dir, d.branch)
      // Somebody added commits to the PR. They are welcome, but go through tests and review like any other.
      if (await git.isAncestor(dir, head, remote)) {
        d.outside = 'Commits feitos por fora entraram no PR. Rodei os testes de novo.'
        save(run)
        await git.fastForward(dir, remote)
        head = remote
      }
    }
    if (!await git.isAncestor(dir, target, head)) {
      if (++d.syncs > 5) throw new Wait('other', 'A branch ' + targetBranch + ' muda mais rápido do que este card consegue acompanhar. Retome quando ela estabilizar.')
      await commit(run, dir)
      d.outside = 'A ' + targetBranch + ' mudou. Juntei na branch e rodei os testes de novo.'
      save(run)
      const { conflicts } = await git.merge(dir, target, 'chore: atualiza com ' + targetBranch)
      if (conflicts.length) {
        d.conflicts = conflicts
        d.next = conflictPrompt(targetBranch, conflicts)
        save(run)
        await tell(run, { stage: 'coding', events: [note(run, 'conflict:' + head, 'system', 'state', 'Conflito com ' + targetBranch + '. A IA vai resolver e o card passará por testes e review de novo.')] })
        return
      }
      head = await git.head(dir)
      save(run)
    }
    if (run.card.tests?.state !== 'passed' || run.card.tests.sha !== head) {
      return void await tell(run, { stage: 'testing', events: d.outside ? [note(run, 'outside:' + head, 'system', 'state', d.outside)] : [] })
    }
    await push(run, dir)
    if (d.verdict?.sha !== head || d.verdict.round !== run.card.round) await review(run, head)
    const { state, summary, findings, at = '' } = d.verdict as Verdict & { at?: number }
    const written = [state === 'approved' ? 'Review aprovada.' : 'Review reprovada.', summary, ...findings.map((item, i) => (i + 1) + '. ' + item)].join('\n\n')
    await github.comment(repo, pr.number, ['review', run.id, run.card.round, head, at].join(':'), quiet(written) + '\n\nCommit revisado: ' + head)
    const patch = { review: { state, sha: head, at: clock.now(), summary: [summary, ...findings].join('\n') } }
    const events = [note(run, 'review:' + head + ':' + at, 'reviewer', 'review', written, { url: pr.url, important: state === 'rejected' })]
    if (state === 'rejected') return rework(run, 'A review reprovou a mudança.', reviewRejected(summary, findings), patch, events)
    await tell(run, { patch, events })
    const changes = await git.changes(dir, target, head)
    const files = protectedFiles(changes)
    const fork = await git.resolve(dir, target)
    for (const { path } of changes.filter(item => /(^|\/)package\.json$/.test(item.path))) {
      if (scriptsChanged(await git.show(dir, fork, path), await git.show(dir, head, path))) files.push(path)
    }
    const sensitiveKey = files.length ? 'files:' + digest(await git.patch(dir, target, head, files)).slice(0, 32) : null
    await tell(run, { stage: 'merging', sha: head, sensitiveKey, sensitive: files })
  }

  /** New conversation in its own folder, at the exact commit, with the reviewer's agent and nothing from the coder's session. */
  async function review(run: Run, head: string) {
    const d = run.diary
    const base = folder(run)
    const dir = place(run, '-review')
    if (existsSync(dir) && await git.head(dir) !== head && !await git.removeWorktree(base, dir)) throw new Wait('other', 'A pasta de review tem alterações. Confira ' + dir + '.')
    if (!existsSync(dir)) {
      mkdirSync(join(root, run.project.id), { recursive: true, mode: 0o700 })
      await git.addDetached(base, dir, head)
    }
    sharePrints(d.worktree, dir)
    if (d.reviewing !== head) Object.assign(d, { reviewing: head, submitted: null, reviewTurn: null })
    let verdict: Verdict | null = d.submitted
    const prompt = reviewerPrompt(run.card.number, run.card.snapshot, run.project.targetBranch, head, run.card.tests.summary.split('\n')[0], await history(run))
    let known: string | undefined
    for (let attempt = 0; attempt < 2 && !verdict; attempt++) {
      // The one who stopped halfway has already read the change: only the verdict is missing.
      const answer = await converse(run, 'reviewTurn', { role: 'reviewer', cwd: dir, sessionKey: ['r', run.id, run.card.round, head].join(':'),
        text: known ? verdictMissing(head) : prompt, whole: () => prompt, known })
      verdict = d.submitted ?? readVerdict(answer, head)
      known = run.card.reviewSession?.id
    }
    if (!verdict) throw new Wait('other', 'O revisor não entregou um veredito válido para o commit ' + head.slice(0, 12) + '. Veja a sessão de review e retome.')
    if (await git.head(dir) !== head || !await git.clean(dir)) throw new Wait('other', 'O revisor alterou arquivos, e o veredito foi descartado. Confira ' + dir + '.')
    // Saved before the folder goes away: a crash here must not cost a second review.
    d.verdict = { ...verdict, round: run.card.round, at: clock.now() }
    d.submitted = null
    save(run)
    await git.removeWorktree(base, dir)
  }

  async function merging(run: Run) {
    const { repo, targetBranch } = run.project
    const target = git.target(targetBranch)
    const started = clock.now()
    for (;;) {
      const pr = await github.get(repo, run.card.pr.number)
      if (pr.state === 'merged') return merged(run, pr)
      const sha = run.card.review?.sha
      const dir = await workspace(run)
      await git.fetch(dir, targetBranch)
      // Any new commit, on either side, sends the card back through tests and review.
      const current = sha && await git.isAncestor(dir, target, sha) && await git.remoteHead(dir, run.diary.branch) === sha
      if (pr.state === 'closed' || !current) return void await tell(run, { stage: 'reviewing' })
      const lagging = pr.headSha !== sha || pr.mergeable !== 'yes'
      if (pr.checks.state === 'failed' && !lagging) return rework(run, 'Verificações do GitHub falharam.', checksFailed(pr.checks.failed))
      if (pr.checks.state === 'pending' || lagging) {
        if (clock.now() - started > (options.checksMs ?? 45 * 60_000)) throw new Wait('other', 'O GitHub não liberou o PR a tempo (verificações pendentes ou PR não mesclável). Retome para esperar de novo.')
        await clock.sleep(Math.max(pollMs, Math.min(15_000, pollMs * 5)), run.cancel.signal)
        continue
      }
      // The last look at the folder: whatever the owner changed while this waited goes along, tested and reviewed.
      if (await git.head(dir) !== sha || await strayed(run, dir)) return void await tell(run, { stage: 'reviewing' })
      await checkpoint(run)
      await github.merge(repo, pr.number, sha)
      const after = await github.get(repo, pr.number)
      if (after.state !== 'merged') throw new Error('O GitHub ainda não confirmou o merge.')
      return merged(run, after)
    }
  }

  async function merged(run: Run, pr: PullRequest) {
    const { project, card } = run
    const base = folder(run)
    await git.fetch(base, project.targetBranch)
    const sha = pr.mergeSha ?? await git.resolve(base, git.target(project.targetBranch))
    const reviewed = run.card.review?.sha
    // The target can move in the instant between the last check and the merge; GitHub has no atomic guard for that.
    const same = reviewed && await git.tree(base, sha).catch(() => '') === await git.tree(base, reviewed).catch(() => '-')
    const events = [note(run, 'merge:' + pr.number, 'system', 'merge', 'PR #' + pr.number + ' mesclado em ' + project.targetBranch + '. Commit: ' + sha, { url: pr.url, important: true })]
    if (!same) events.push(note(run, 'race:' + pr.number, 'system', 'blocker', 'O conteúdo mesclado não é idêntico ao que foi testado e revisado: a branch de destino mudou no mesmo instante, ou o merge foi feito fora do Kanban. Confira antes de publicar.', { important: true }))
    run.diary.merged = sha
    save(run)
    const stage = !project.deployCommand ? 'done' : card.automation.publish && same ? 'publishing' : 'waiting_publish'
    if (stage === 'done') events.push(note(run, 'delivered:' + pr.number, 'system', 'state', 'Entregue. Este projeto não tem publicação configurada.', { important: true }))
    await tell(run, { stage, patch: { pr: { number: pr.number, url: pr.url, state: 'merged' } }, events })
    if (run.card.stage === 'done') await finish(run)
  }

  const address = (run: Run) => (run.project.url ?? run.project.detectedUrl) as string | null

  async function publishing(run: Run) {
    const { project, card } = run
    if (!project.deployCommand) throw new Wait('other', 'O projeto não tem mais comando de publicação. Configure um e retome.')
    const base = folder(run)
    await git.fetch(base, project.targetBranch)
    // Always the tip: publishing this card's own commit could undo a card that was merged and published after it.
    const sha = await git.resolve(base, git.target(project.targetBranch))
    const name = 'published:' + project.id + (card.environment === 'dev' ? ':dev' : '')
    const last = diary.note(name)
    const ours = last?.card === run.id && last.round === card.round
    const deployment = (state: string, commit: string) => ({ state, sha: commit, url: address(run), healthy: null, checkedAt: null })
    let published = last?.state === 'done' && (ours || last.card !== run.id) && run.diary.merged && await git.isAncestor(base, run.diary.merged, last.sha) ? last.sha as string : null
    if (!published && last?.state === 'started' && ours) {
      const key = 'published:' + last.sha
      if (!card.approvals.includes(key)) {
        throw new Wait('publish_uncertain', 'A publicação foi interrompida e não dá para saber se terminou. Retome se ela está no ar, ou tente de novo para publicar outra vez.', key)
      }
      published = last.sha
      diary.saveNote(name, { ...last, state: 'done' })
    }
    if (!published) {
      const dir = place(run, '-publish')
      if (existsSync(dir) && await git.head(dir) !== sha && !await git.removeWorktree(base, dir)) throw new Wait('other', 'A pasta de publicação tem alterações. Confira ' + dir + '.')
      if (!existsSync(dir)) {
        mkdirSync(join(root, project.id), { recursive: true, mode: 0o700 })
        await git.addDetached(base, dir, sha)
      }
      const answer = await tell(run, { stage: 'publishing', patch: { deployment: deployment('publishing', sha) } })
      if (answer.stopped) { abort(run, 'paused'); run.cancel.signal.throwIfAborted() }
      diary.saveNote(name, { card: run.id, round: card.round, sha, state: 'started' })
      const result = await deployer.publish({ cwd: dir, command: project.deployCommand, sha, signal: run.cancel.signal })
      if (!result.ok) {
        diary.saveNote(name, { card: run.id, round: card.round, sha, state: 'failed' })
        await tell(run, { patch: { deployment: deployment('failed', sha) }, flag: 'failed', hold: 'deploy', flagReason: 'A publicação falhou. O merge já foi feito; tente de novo depois de corrigir.',
          events: [note(run, 'deploy-failed:' + sha, 'system', 'publish', 'A publicação falhou.\n\n' + clean(result.output).slice(-6000), { important: true })] })
        return
      }
      diary.saveNote(name, { card: run.id, round: card.round, sha, state: 'done' })
      await git.removeWorktree(base, dir)
      published = sha
    }
    await tell(run, { stage: 'checking', patch: { deployment: deployment('published', published) },
      events: [note(run, 'publish:' + published, 'system', 'publish', 'Publicado o commit ' + published + '.', { url: address(run) })] })
  }

  async function checking(run: Run) {
    const url = address(run)
    const sha = run.card.deployment.sha
    const deployment = (healthy: boolean | null) => ({ state: 'published', sha, url, healthy, checkedAt: healthy === null ? null : clock.now() })
    if (!url) {
      await tell(run, { stage: 'done', patch: { deployment: deployment(null) }, events: [note(run, 'health:' + sha, 'system', 'publish', 'Publicado, mas o projeto não tem endereço para conferir.')] })
      return finish(run)
    }
    const { tries, everyMs } = options.health ?? { tries: 10, everyMs: 6000 }
    for (let attempt = 1; !await deployer.healthy(url, run.cancel.signal); attempt++) {
      run.cancel.signal.throwIfAborted()
      if (attempt >= tries) throw new Wait('unhealthy', 'Publicado, mas ' + url + ' não respondeu como esperado. Retome para conferir de novo, ou tente de novo para publicar outra vez.', null, { patch: { deployment: deployment(false) } })
      await clock.sleep(everyMs, run.cancel.signal)
    }
    await tell(run, { stage: 'done', patch: { deployment: deployment(true) }, events: [note(run, 'health:' + sha, 'system', 'publish', 'No ar e respondendo.', { url, important: true })] })
    return finish(run)
  }

  /** The folder goes away only when git confirms nothing would be lost. The branch stays. */
  async function finish(run: Run) {
    try {
      const base = folder(run)
      for (const suffix of ['-review', '-publish']) if (existsSync(place(run, suffix))) await git.removeWorktree(base, place(run, suffix))
      const dir = run.diary.worktree
      if (!dir || !existsSync(dir)) return
      const head = await git.head(dir)
      const sent = await git.isAncestor(base, head, git.target(run.project.targetBranch)) || await git.remoteHead(base, run.diary.branch) === head
      if (sent && await git.clean(dir)) await git.removeWorktree(base, dir)
    } catch (error) { report(error) }
  }

  const steps: Record<string, (run: Run) => Promise<unknown>> = {
    preparing, coding, testing, opening_pr: openingPr, reviewing, merging, publishing, checking,
  }

  // ---- Life of a run

  function diaryFor(card: Data): Data {
    const saved = diary.run(card.id)
    const empty = { turn: null, reviewTurn: null, session: null, costs: {}, costBase: 0, activeMs: 0, syncs: 0, turns: 0, notes: 0, prints: 0, read: [], next: null, briefed: false }
    if (!saved || saved.cycle !== card.cycle) return { ...empty, round: card.round, cycle: card.cycle }
    if (saved.round === card.round) return saved
    // A new round starts its limits again and explains the card again, but keeps folder, branch and conversation.
    return { ...saved, round: card.round, turn: null, reviewTurn: null, submitted: null, question: null, activeMs: 0, syncs: 0, notes: 0, prints: 0, errors: 0, briefed: false,
      asked: null, rejected: null, answer: null, oldTasks: saved.lastTasks ?? null,
      costBase: Object.values<number>(saved.costs).reduce((sum, value) => sum + value, 0) }
  }

  async function work(run: Run) {
    let errors = 0
    let stage = ''
    try {
      while (run.leased) {
        run.cancel.signal.throwIfAborted()
        if (run.card.stage !== stage) { stage = run.card.stage; errors = 0 }
        const step = steps[stage]
        if (!step) throw new Wait('other', 'Etapa desconhecida neste PC: ' + stage + '.')
        try { await step(run) } catch (error) {
          run.cancel.signal.throwIfAborted()
          if (error instanceof Wait) {
            save(run)
            await tell(run, { flag: error.flag, hold: error.hold, holdKey: error.key, flagReason: clean(error.message), patch: error.patch, retryAt: error.retryAt, waiting: error.waiting })
            return
          }
          report(error)
          const message = clean(error instanceof Error ? error.message : 'erro desconhecido')
          if (++errors >= 4) return void await tell(run, { flag: 'needs_you', hold: 'other', flagReason: 'O motor não conseguiu continuar: ' + message })
          await clock.sleep(retryMs * 2 ** errors, run.cancel.signal)
        }
      }
    } catch (error) {
      const reason = run.cancel.signal.aborted ? (run.cancel.signal.reason as Stop).reason : undefined
      if (reason === 'shutdown') return
      if (!reason) report(error)
      await interrupt(run)
      if (reason !== 'stale') await tell(run, { release: true }, true).catch(report)
    } finally {
      run.diary.halted = Boolean(run.card.flag) && run.card.stage === 'coding'
      for (const token of run.tokens) mcp.close(token)
      if (run.cancel.signal.reason?.reason !== 'shutdown') { run.leased = false; save(run) }
    }
  }

  function begin(job: Data) {
    const { card, project, fence, comments } = job
    const previous = active.get(card.id)
    const run: Run = { id: card.id, card, project, fence, diary: {}, cancel: new AbortController(), comments, leased: true, done: Promise.resolve(), tokens: [], live: {} }
    active.set(card.id, run)
    run.done = (async () => {
      // The same card may come back while its last run is still putting things away.
      if (previous) { abort(previous, 'stale'); await previous.done }
      run.diary = { ...diaryFor(card), halted: false }
      save(run)
      await work(run)
    })().catch(report).finally(() => { if (active.get(card.id) === run) active.delete(card.id) })
  }

  /** One round with the relay: renew what is running, obey orders and reserve more work. */
  async function tick() {
    if (closed) return
    // Only the first registration holds the loop: a slow GitHub must not let the reservations expire.
    if (!ready) await register()
    else if (clock.now() - registered > 10 * 60_000) void register().catch(report)
    const lease = await api.call('lease', { cards: [...active.values()].map(run => ({ ...run.live, card: run.id, fence: run.fence })) })
    if (lease.status >= 300) throw new Error('Renovação recusada: ' + lease.body.error)
    for (const state of lease.body.cards) {
      const run = active.get(state.card)
      if (!run || !run.leased) continue
      if (!state.ok) abort(run, 'stale')
      else if (state.paused) abort(run, 'paused')
    }
    const orders: string[] = []
    for (const command of lease.body.commands) {
      const run = active.get(command.card)
      if (command.kind !== 'comment') {
        orders.push(command.id)
        if (command.kind === 'take_over') {
          await run?.done
          const session = diary.run(command.card)?.session
          if (session) await sessions.release?.(session)
        }
      }
      else if (run) hear(run, [command])
    }
    if (orders.length) await api.call('commands', { done: orders })
    const free = capacity - active.size
    if (lease.body.paused || free <= 0) return
    const answer = await api.call('claim', { capacity: free, ...(held.length ? { held } : {}) })
    if (answer.status >= 300) throw new Error('Reserva recusada: ' + answer.body.error)
    held = []
    for (const job of answer.body.jobs) {
      if (!closed) begin(job)
      // Reserved while stopping: the next start proves this fence instead of waiting for the lease to end.
      else diary.saveRun(job.card.id, { ...diaryFor(job.card), fence: job.fence, leased: true })
    }
  }

  let loop: Promise<void> | undefined
  const stopping = new AbortController()
  return {
    tick,
    mcp,
    /** The owner wrote in the conversation of a card: the words go to the card, and what waited for them goes on. False when it has to be told again. */
    async woke(card: string, session: string, said: { key: string; text: string }[] = []): Promise<boolean> {
      if (closed || waking.has(card)) return false
      const d = active.has(card) ? undefined : diary.run(card)
      if (!said.length && ![d?.turn, d?.reviewTurn].some(turn => turn?.stopped && turn.session === session)) return true
      waking.add(card)
      // The agent is already working on the answer, so the card waits for the end of that turn instead of sending another message.
      const following = said.length > 0 && d?.halted === true && d.session === session && !d.turn
      if (following) {
        const text = said.map(item => item.text).join('\n\n')
        diary.saveRun(card, { ...d, next: null, outside: null, turn: { key: ['c', card, d.round, 'said', said.at(-1)!.key].join(':'), message: 'Mensagem do dono:\n\n' + text, text, session, resumes: 0 } })
      }
      let answer: Reply | undefined
      try { answer = await api.call('resume', { card, session, ...(said.length ? { said } : {}) }) } catch (error) { report(error) } finally { waking.delete(card) }
      if (following && !answer?.body.resumed && !active.has(card)) diary.saveRun(card, d)
      return answer !== undefined && answer.status < 500 && answer.status !== 429
    },
    running: () => [...active.values()].map(run => ({ card: run.id, number: run.card.number as number, stage: run.card.stage as string })),
    start() {
      loop ??= (async () => {
        while (!closed) {
          await tick().catch(report)
          await clock.sleep(options.tickMs ?? 5000, stopping.signal).catch(() => {})
        }
      })()
    },
    /** Leaves sessions and reservations as they are: the next start continues from the diary. */
    async stop() {
      closed = true
      stopping.abort(new Stop('shutdown'))
      for (const run of active.values()) abort(run, 'shutdown')
      await loop
      await Promise.all([...active.values()].map(run => run.done))
    },
  }
}
