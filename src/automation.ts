import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentEnv as toolEnv, detectAgents } from './agents.ts'
import { digest, id, string, type Data } from './common.ts'
import { devOf } from './dev/index.ts'
import { relayApi } from './engine/api.ts'
import { Diary } from './engine/diary.ts'
import { createGit } from './engine/git.ts'
import { createGithubCli } from './engine/github.ts'
import { secretValues } from './engine/guard.ts'
import { createEngine } from './engine/index.ts'
import { conversationTools } from './card-drafts.ts'
import { serveCardMcp } from './engine/mcp.ts'
import type { Api, DevServers, Sessions } from './engine/ports.ts'
import { commandDeployer } from './engine/process.ts'
import type { Scope } from './engine/scope.ts'
import { parseCommand } from './kanban/command.ts'
import { createForge } from './forge/index.ts'
import { createGitlab } from './forge/gitlab.ts'
import { signedHosts } from './forge/gitlab-hosts.ts'
import type { createHost, TurnExtras } from './host.ts'
import { findRepositories, isFolder } from './repos.ts'
import { startSessionCards } from './session-cards.ts'
import { away, workingText } from './situation.ts'
import type { Store } from './store.ts'

type Host = ReturnType<typeof createHost>

/** What this machine knows about the conversation of a card: the last message already told and the ones the engine itself wrote. */
type Talk = { sequence: number; mine: string[] }
const talkName = (session: string) => 'engine:talk:' + session
function talkOf(store: Store, session: string): Talk | undefined { try { return JSON.parse(store.setting(talkName(session)) ?? 'null') ?? undefined } catch { return undefined } }
const keepTalk = (store: Store, session: string, talk: Talk) => store.configure(talkName(session), JSON.stringify({ ...talk, mine: talk.mine.slice(-50) }))
/** Without notes, everything until now is history: it may have come from the engine of an older version. */
const newTalk = (store: Store, session: string): Talk => ({ sequence: Number(store.page(session, undefined, 1).at(-1)?.sequence ?? 0), mine: [] })

/** What the owner wrote in the conversation of a card since the last time, answers to questions included. "done" takes note that the card has it. */
export function ownerWords(store: Store, session: string) {
  const talk = talkOf(store, session)
  if (!talk) { keepTalk(store, session, newTalk(store, session)); return { said: [], done() {} } }
  let rows = store.page(session, undefined, 100)
  // Many steps may have passed while the relay was away.
  for (let more = rows; more.length === 100 && more[0].sequence > talk.sequence;) rows = [...more = store.page(session, more[0].sequence, 100), ...rows]
  rows = rows.filter(row => row.sequence > talk.sequence)
  const open = rows.findIndex(row => row.tool?.name === 'AskUserQuestion' && row.tool.state === 'running')
  if (open >= 0) rows = rows.slice(0, open)
  const said = rows.flatMap(row => {
    const answers = row.tool?.name === 'AskUserQuestion' && row.tool.state === 'done' ? [...String(row.tool.output ?? '').matchAll(/"([^"]+)"="([^"]*)"/g)].map(([, question, answer]) => question + ' ' + answer) : []
    const text = row.role === 'user' && !talk.mine.includes(digest(String(row.text))) ? String(row.text) : answers.join('\n')
    return text ? [{ key: session + ':' + row.sequence, text }] : []
  })
  return { said: said.slice(-50), done() { if (rows.length) keepTalk(store, session, { ...talkOf(store, session) ?? talk, sequence: Number(rows.at(-1)!.sequence) }) } }
}

/** Lets the Kanban engine use the same sessions the owner sees, so every card can be followed and taken over in the chat. */
export function createSessions(host: Pick<Host, 'automation' | 'projectAt'>, store: Store, repositoryOf: (cwd: string) => Promise<string>): Sessions {
  const { automation } = host
  const done = (key: string) => store.setting('engine:' + key)
  const mark = (key: string, session: string) => store.configure('engine:' + key, session)
  // Written before it is sent, so the words of the engine are never taken for the words of the owner.
  const own = (session: string, text: string) => { const talk = talkOf(store, session) ?? newTalk(store, session); keepTalk(store, session, { ...talk, mine: [...talk.mine, digest(text)] }) }
  const extras = (input: { mode: 'auto' | 'plan'; env: Record<string, string>; mcp?: TurnExtras['mcp'] }): TurnExtras => ({
    env: input.env, mcp: input.mcp, policy: input.mode === 'auto' ? 'build' : 'review',
    // Reading and reporting are enough for the reviewer; the plan mode would stop to ask for approval of a plan.
    disallowedTools: input.mode === 'auto' ? undefined : ['Edit', 'Write', 'NotebookEdit', 'ExitPlanMode', 'EnterPlanMode', 'AskUserQuestion'],
  })
  const find = (session: string) => { try { return automation.get(session) } catch { return undefined } }

  return {
    async start(input) {
      const known = done(input.key)
      const saved = known ? find(known) : undefined
      if (saved) {
        if (!saved.running && !store.hasMessages(saved.id)) { own(saved.id, input.text); await automation.send(saved.id, input.text, extras(input)) }
        return { id: String(saved.id) }
      }
      const project = host.projectAt(await repositoryOf(input.cwd))
      if (!project) throw new Error('O repositório do card não está entre os projetos desta máquina.')
      const session = await automation.start({
        project: project.id, cwd: input.cwd, agent: input.agent, title: input.title, card: input.card, text: input.text,
        model: input.model ?? undefined, effort: input.effort ?? undefined, extras: extras(input),
      }, created => { mark(input.key, created); own(created, input.text) })
      return { id: String(session.id) }
    },
    async send(session, input) {
      if (done(input.key)) return
      own(session, input.text)
      await automation.send(session, input.text, extras(input))
      mark(input.key, session)
    },
    async interrupt(session) { automation.interrupt(session) },
    async release(session) { automation.release(session) },
    online: session => automation.online(session),
    async status(session) {
      const row = find(session)
      if (!row) return { state: 'missing' }
      const costUsd = typeof row.usage.costUsd === 'number' ? row.usage.costUsd : undefined
      const seen = { costUsd, todos: row.todos }
      if (row.waiting) return { ...seen, state: 'waiting', pending: automation.pendingTitle(session), pendingKind: row.situation === 'question' ? 'question' : 'permission' }
      if (row.running || row.status === 'entre turnos' || (row.status === 'pronta' && automation.queued(session))) return { ...seen, state: 'running', now: workingText(row.activity) }
      const reason = row.reason ?? undefined
      Object.assign(seen, automation.progress(session))
      if (row.situation === 'blocked') return { ...seen, state: 'blocked', reason }
      if (row.status === 'erro') return { ...seen, state: 'error', reason, network: away(String(reason ?? '')) }
      if (row.status !== 'pronta') return { ...seen, state: 'interrupted', stoppedBy: row.stoppedBy ?? undefined, reason }
      return { ...seen, state: 'idle', text: automation.lastAnswer(session) }
    },
  }
}

/** Uses the login of the gh command, and the ones of glab, for git over HTTPS too, since a service has no SSH agent. */
export function remoteEnv(env: NodeJS.ProcessEnv, token?: string): NodeJS.ProcessEnv {
  const servers = [{ host: 'github.com', ssh: 'github.com', tool: 'gh' }, ...signedHosts(env).map(({ host, ssh }) => ({ host, ssh, tool: 'glab' }))]
  const rules = servers.flatMap(({ host, ssh, tool }) => [
    ['credential.https://' + host + '.helper', ''], ['credential.https://' + host + '.helper', '!' + tool + ' auth git-credential'],
    ['url.https://' + host + '/.insteadOf', 'git@' + ssh + ':'], ['url.https://' + host + '/.insteadOf', 'ssh://git@' + ssh + '/'],
  ])
  return { ...env, ...(token ? { GH_TOKEN: token } : {}), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: String(rules.length),
    ...Object.fromEntries(rules.flatMap(([key, value], index) => [['GIT_CONFIG_KEY_' + index, key], ['GIT_CONFIG_VALUE_' + index, value]])) }
}

/** The engine knows a project by its folder, and the dev servers by its id. */
function devForCards(host: Host): DevServers | undefined {
  const dev = devOf(host.context.services), at = ({ project, ...rest }: { card: string; project: string; cwd: string }) => ({ ...rest, project: host.projectAt(project)?.id ?? '' })
  return dev && { act: ({ action, name, ...place }) => dev.forCard({ ...at(place), action, name }), named: ({ url, ...place }) => dev.named({ ...at(place), url }), zone: dev.ready, release: dev.release }
}

/** "scope" keeps the tests and the publications in units of their own of the system; without it they are only programs apart. */
export async function startAutomation(host: Host, store: Store, config: Data, connection?: Api, scope?: Scope) {
  const settings = config.kanban === undefined ? {} : config.kanban
  if (settings === false || (!config.relay && !connection)) return undefined
  const folder = join(homedir(), 'dev')
  // Below the usual projects folder the agents also find the owner's general instructions (CLAUDE.md of the parent folders).
  const worktrees = settings.worktrees ? string(settings.worktrees, 'Pasta dos cards', 4096)
    : isFolder(folder) ? join(folder, 'worktrees', 'otg-cards') : string(config.database, 'Banco local', 4096) + '.cards'
  mkdirSync(worktrees, { recursive: true, mode: 0o700 })
  const token = () => store.setting('githubToken')
  // These never reach an agent (its environment is an allowlist); they are here so their values are masked in logs and comments.
  const secrets: NodeJS.ProcessEnv = { OTG_RELAY_TOKEN: config.relay?.token }
  for (const name of ['githubToken', 'claudeKey', 'geminiKey', 'openaiKey', 'dns:hostingerToken', 'dns:cloudflareToken']) {
    const value = store.setting(name)
    if (value) secrets['OTG_' + name.replace(/\W/g, '_').toUpperCase() + '_SECRET'] = value
  }
  const env = { ...toolEnv(), ...secrets }
  const remote = remoteEnv(toolEnv(), token())
  // The token saved in the settings and the accounts of GitLab can change while the service runs.
  const access = () => JSON.stringify([token() ?? null, signedHosts(toolEnv())])
  let saved = access(), current = createGit({ env: remote, cards: worktrees })
  const git = new Proxy({} as ReturnType<typeof createGit>, { get(_target, name) {
    if (access() !== saved) { saved = access(); current = createGit({ env: remoteEnv(toolEnv(), token()), cards: worktrees }) }
    return current[name as keyof typeof current]
  } })
  const diary = new Diary(string(config.database, 'Banco local', 4096) + '.kanban')
  let last = ''
  const onError = (error: unknown) => {
    // The relay may be away for hours; the same reason is written once.
    const text = error instanceof Error ? error.message.slice(0, 300) : 'falha desconhecida'
    if (text !== last) console.error('Kanban: ' + text)
    last = text
  }
  let engine: ReturnType<typeof createEngine>
  const mcp = await serveCardMcp({ handle: request => engine.mcp.handle(request) })
  const api = connection ?? relayApi(config.relay.url, id(config.id), config.relay.token)
  engine = createEngine({
    api,
    agents: async () => Object.fromEntries((await detectAgents()).map(agent => [agent.id, agent.capabilities.cards])),
    sessions: createSessions(host, store, async cwd => join(await git.commonDir(cwd), '..')),
    git, forge: createForge({ github: createGithubCli({ env: toolEnv(), token }), gitlab: createGitlab() }), diary, worktrees, env, onError,
    deployer: commandDeployer({ parse: parseCommand, folder: string(config.database, 'Banco local', 4096) + '.publicacoes', env: remote, secrets: secretValues(env), scope }), scope, mark: host.mark,
    projects: () => findRepositories(host.roots()).filter(({ cwd }) => !host.isHidden(cwd)).map(({ name, cwd }) => ({ name, path: cwd })),
    capacity: Number.isInteger(settings.capacity) ? Math.min(20, Math.max(1, settings.capacity)) : 3,
    tickMs: settings.tickMs,
    locked: () => !host.context.locks().ops,
    quiet: host.automation.stopping, crowded: host.automation.tight,
    mcpUrl: mcp.url, dev: devForCards(host),
  })
  host.context.services.cards = { running: () => engine.running().map(({ path, ...run }) => ({ ...run, project: path ? host.projectAt(path)?.id ?? null : null })) }
  engine.start()
  const sessionCards = startSessionCards({ host, store, api, onError, tools: conversationTools(engine.mcp, mcp.url) })
  const forgetDomains = host.automation.onDomains(body => api.call('domains', body))
  const timers = new Map<string, NodeJS.Timeout>()
  let closed = false
  function listen(session: string, card: string, ms: number) {
    if (closed || timers.has(session)) return
    timers.set(session, setTimeout(async () => {
      timers.delete(session)
      try {
        const { said, done } = ownerWords(store, session)
        if (!said.length && store.get(session).situation !== 'working') return done()
        const told = await engine.woke(card, session, said)
        if (closed) return
        if (told) done()
        else listen(session, card, 5000)
      } catch (error) { onError(error) }
    }, ms).unref())
  }
  const unwatch = host.automation.onSession(({ session }) => { if (session.card) listen(session.id, session.card, 300) })
  return { engine, async stop() { closed = true; unwatch(); forgetDomains(); for (const timer of timers.values()) clearTimeout(timer); await sessionCards.stop(); await engine.stop(); await mcp.close(); diary.close() } }
}
