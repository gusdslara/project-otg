import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { agentEnv as toolEnv, detectAgents } from './agents.ts'
import { id, string, type Data } from './common.ts'
import { relayApi } from './engine/api.ts'
import { Diary } from './engine/diary.ts'
import { createGit } from './engine/git.ts'
import { createGithubCli } from './engine/github.ts'
import { secretValues } from './engine/guard.ts'
import { createEngine } from './engine/index.ts'
import { serveCardMcp } from './engine/mcp.ts'
import type { Api, Sessions } from './engine/ports.ts'
import { commandDeployer } from './engine/process.ts'
import { parseCommand } from './kanban/command.ts'
import type { createHost, TurnExtras } from './host.ts'
import { findRepositories, isFolder } from './repos.ts'
import { startSessionCards } from './session-cards.ts'
import { workingText } from './situation.ts'
import type { Store } from './store.ts'

type Host = ReturnType<typeof createHost>

/** Lets the Kanban engine use the same sessions the owner sees, so every card can be followed and taken over in the chat. */
export function createSessions(host: Pick<Host, 'automation' | 'projectAt'>, store: Store, repositoryOf: (cwd: string) => Promise<string>): Sessions {
  const { automation } = host
  const done = (key: string) => store.setting('engine:' + key)
  const mark = (key: string, session: string) => store.configure('engine:' + key, session)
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
        if (!saved.running && !store.hasMessages(saved.id)) await automation.send(saved.id, input.text, extras(input))
        return { id: String(saved.id) }
      }
      const project = host.projectAt(await repositoryOf(input.cwd))
      if (!project) throw new Error('O repositório do card não está entre os projetos deste PC.')
      const session = await automation.start({
        project: project.id, cwd: input.cwd, agent: input.agent, title: input.title, card: input.card, text: input.text,
        model: input.model ?? undefined, effort: input.effort ?? undefined, mode: input.mode === 'auto' ? 'auto' : undefined, extras: extras(input),
      }, created => mark(input.key, created))
      return { id: String(session.id) }
    },
    async send(session, input) {
      if (done(input.key)) return
      await automation.send(session, input.text, extras(input))
      mark(input.key, session)
    },
    async interrupt(session) { automation.interrupt(session) },
    async release(session) { automation.release(session) },
    async status(session) {
      const row = find(session)
      if (!row) return { state: 'missing' }
      const costUsd = typeof row.usage.costUsd === 'number' ? row.usage.costUsd : undefined
      const seen = { costUsd, todos: row.todos }
      if (row.waiting) return { ...seen, state: 'waiting', pending: automation.pendingTitle(session), pendingKind: row.situation === 'question' ? 'question' : 'permission' }
      if (row.running || (row.status === 'pronta' && automation.queued(session))) return { ...seen, state: 'running', now: workingText(row.activity) }
      const reason = row.reason ?? undefined
      if (row.situation === 'blocked') return { ...seen, state: 'blocked', reason }
      if (row.status === 'erro') return { ...seen, state: 'error', reason }
      if (row.status !== 'pronta') return { ...seen, state: 'interrupted', stoppedBy: row.stoppedBy ?? undefined, reason }
      return { ...seen, state: 'idle', text: automation.lastAnswer(session) }
    },
  }
}

/** Uses the login of the gh command for git over HTTPS too, since a service has no SSH agent. */
export function remoteEnv(env: NodeJS.ProcessEnv, token?: string): NodeJS.ProcessEnv {
  return { ...env, ...(token ? { GH_TOKEN: token } : {}), GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '4',
    GIT_CONFIG_KEY_0: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_1: '!gh auth git-credential',
    GIT_CONFIG_KEY_2: 'url.https://github.com/.insteadOf', GIT_CONFIG_VALUE_2: 'git@github.com:',
    GIT_CONFIG_KEY_3: 'url.https://github.com/.insteadOf', GIT_CONFIG_VALUE_3: 'ssh://git@github.com/' }
}

export async function startAutomation(host: Host, store: Store, config: Data, connection?: Api) {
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
  // The token saved in the settings can change while the service runs.
  let saved = token(), current = createGit({ env: remote })
  const git = new Proxy({} as ReturnType<typeof createGit>, { get(_target, name) {
    if (token() !== saved) { saved = token(); current = createGit({ env: remoteEnv(toolEnv(), saved) }) }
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
  const roots = (config.projects as Data[]).map(project => String(project.cwd))
  let engine: ReturnType<typeof createEngine>
  const mcp = await serveCardMcp({ handle: request => engine.mcp.handle(request) })
  const api = connection ?? relayApi(config.relay.url, id(config.id), config.relay.token)
  engine = createEngine({
    api,
    agents: async () => Object.fromEntries((await detectAgents()).map(agent => [agent.id, agent.capabilities.cards])),
    sessions: createSessions(host, store, async cwd => join(await git.commonDir(cwd), '..')),
    git, github: createGithubCli({ env: toolEnv(), token }), diary, worktrees, env, onError,
    deployer: commandDeployer({ parse: parseCommand, env: remote, secrets: secretValues(env) }),
    projects: () => findRepositories(roots).map(({ name, cwd }) => ({ name, path: cwd })),
    capacity: Number.isInteger(settings.capacity) ? Math.min(20, Math.max(1, settings.capacity)) : 3,
    tickMs: settings.tickMs,
    mcpUrl: mcp.url,
  })
  engine.start()
  const sessionCards = startSessionCards({ host, store, api, onError })
  const unwatch = host.automation.onSession(({ session }) => { if (session.card && session.situation === 'working') void engine.woke(session.card, session.id) })
  return { engine, async stop() { unwatch(); await sessionCards.stop(); await engine.stop(); await mcp.close(); diary.close() } }
}
