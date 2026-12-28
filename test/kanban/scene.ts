import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { localApi } from '../../src/engine/api.ts'
import { Diary } from '../../src/engine/diary.ts'
import { createGit } from '../../src/engine/git.ts'
import { createEngine, type Engine, type EngineOptions } from '../../src/engine/index.ts'
import type { Deployer } from '../../src/engine/ports.ts'
import { closeLater, fakeGithub, fakeSessions, kanban, localEnv, remoteEnv, repository, temporary, until, verdict } from './support.ts'

type Behave = Parameters<typeof fakeSessions>[0]
export const soma: Behave = message => {
  if (message.role === 'reviewer') return verdict(message.text)
  writeFileSync(join(message.cwd, 'soma.txt'), 'soma ' + message.n + '\n')
}

/** A board, a repository, fake agents and as many engines as the test starts, all with the same diary. */
export async function scene(behave: Behave = soma, settings: Data = {}, extra: Partial<EngineOptions> = {}) {
  const w = await kanban()
  const repo = repository()
  const hub = fakeGithub(repo)
  const agents = fakeSessions(behave)
  const root = temporary('worktrees')
  const file = join(root, 'diario.sqlite')
  const diary = new Diary(file)
  const published: string[] = []
  const web = { healthy: true, ok: true }
  const deployer: Deployer = { async publish({ sha, started }) { started(); published.push(sha); return { ok: web.ok, output: 'saida' } }, async healthy() { return web.healthy } }
  const failures: unknown[] = []
  const base: EngineOptions = {
    api: localApi('casa', w.service.handleHost), sessions: agents.sessions, git: createGit({ env: remoteEnv, localEnv }), github: hub.github, deployer, diary,
    projects: () => [{ path: repo.checkout, name: 'app', repo: 'dono/app' }], worktrees: join(root, 'cards'), mcpUrl: 'http://127.0.0.1:1/mcp',
    pollMs: 3, retryMs: 1, health: { tries: 2, everyMs: 1 }, onError: error => { failures.push(error) }, ...extra,
  }
  const engines: Engine[] = []
  const start = (options: Partial<EngineOptions> = {}) => { const engine = createEngine({ ...base, ...options }); engines.push(engine); return engine }
  const project = await w.project({ autoStart: true, autoReview: true, testCommand: 'sh teste.sh', docs: 'off', ...settings }, repo.checkout)
  /** Keeps the engine working until the card satisfies the condition. */
  const drive = async (engine: Engine, id: string, check: (card: Data) => unknown, label = '') => {
    try {
      return await until(async () => { await engine.tick(); const card = await w.card(id); return check(card) ? card : null }, label)
    } catch (error) {
      const card = await w.card(id)
      throw new Error((error as Error).message + ' ' + JSON.stringify([card.column, card.stage, card.flag, card.flagReason, failures.map(String).slice(-3)]))
    }
  }
  const settled = (card: Data) => card.flag || card.column === 'delivered'
  let closed: Promise<void> | undefined
  const close = () => closed ??= (async () => {
    // An engine that "lost power" keeps a call that never returns.
    for (const engine of engines) await Promise.race([engine.stop(), wait(500, undefined, { ref: false })])
    diary.close()
    await w.service.close()
    repo.remove()
    rmSync(root, { recursive: true, force: true })
  })()
  closeLater(close)
  return { ...w, repo, hub, agents, diary, published, web, failures, base, start, project, drive, settled, close }
}
