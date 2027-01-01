import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { TestContext } from 'node:test'
import type { OpId, Plan, Principal, Task, TaskDetail, Unit } from '../../shared/contract.ts'
import type { Data } from '../../src/common.ts'
import { places, timing } from '../../src/system/places.ts'
import { hostApp, until } from '../host-app.ts'
import { fakeSystem } from './fake.ts'

const MANAGERS = ['NVM_DIR', 'SDKMAN_DIR', 'RUSTUP_HOME', 'CARGO_HOME', 'BUN_INSTALL', 'MISE_DATA_DIR', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'GH_CONFIG_DIR', 'GLAB_CONFIG_DIR', 'TERMUX_VERSION', 'DOCKER_HOST', 'PREFIX', 'OTG_SYSTEMD_DIR']

type Options = NonNullable<Parameters<typeof fakeSystem>[0]> & { level?: 'none' | 'read' | 'full'; config?: Data; units?: Unit[]; files?: Record<string, string> }
/** A host over a system of pretend: its PATH only has the programs of the test, and the files of the system come from a folder. */
export function world(t: TestContext, { level = 'full', config = {}, units = [], files = {}, ...options }: Options = {}) {
  const fake = fakeSystem(options), saved = Object.fromEntries(['PATH', ...MANAGERS].map(name => [name, process.env[name]])), before = { ...timing }
  for (const name of MANAGERS) delete process.env[name]
  Object.assign(process.env, { PATH: fake.bin, OTG_SYSTEMD_DIR: join(fake.root, 'run/systemd/system') })
  Object.assign(places, { root: fake.root, helper: fake.helper })
  Object.assign(timing, { cacheMs: 0, idleStepMs: 20, watchMs: 20, loginStepMs: 20, standMs: 20 })
  fake.rule(level)
  for (const name of ['git', 'gh', 'glab', 'tmux', 'codex']) fake.tool(name, name === 'gh' || name === 'glab' || name === 'codex' ? 'exit 1' : '')
  let app!: ReturnType<typeof hostApp>
  app = hostApp({ config: { name: 'vps-dev', autoProjects: false, relay: { url: 'https://relay.exemplo.com', token: 'x'.repeat(43) }, ...config }, before: path => {
    for (const [name, content] of Object.entries(files)) { mkdirSync(dirname(join(path, name)), { recursive: true }); writeFileSync(join(path, name), content) }
    // The account of the test also has its key in the system of pretend.
    fake.put(join(path, '.ssh/authorized_keys'), 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexemplo ana@notebook\n')
    fake.put('etc/passwd', 'root:x:0:0:root:/root:/bin/bash\nana:x:1000:1000::' + path + ':/bin/bash\n')
  } })
  const list = [...units]
  const serve = () => { app.host.context.services.units = { list: async () => list, get: async id => list.find(unit => unit.id === id) } }
  serve()
  t.after(() => {
    app.close()
    Object.assign(places, { root: '', helper: '/usr/local/lib/otg/otg-admin', updater: '' }); Object.assign(timing, before)
    for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value
    fake.close()
  })
  /** After changing what the helper may do: lets go of a question that was already on its way. */
  const settled = () => app.host.context.services.helper!.level()
  /** Without a person it is the owner, with the password just typed. */
  const as = (who?: Principal) => who ? { principal: { ...who, confirmedAt: Date.now() }, token: 'credencial-do-relay' } : { elevated: true }
  const ask = async (op: OpId, params: unknown, who?: Principal) => app.call('POST', 'ops', { action: 'plan', op, params }, as(who))
  const plan = async (op: OpId, params: unknown, who?: Principal): Promise<Plan> => { const { status, body } = await ask(op, params, who); assert.equal(status, 200, op + ': ' + JSON.stringify(body)); return body as unknown as Plan }
  const run = (made: Pick<Plan, 'id' | 'confirm'>, more: Data = {}, who?: Principal, extra: Data = {}) => app.call('POST', 'ops', { action: 'run', plan: made.id, ...(made.confirm ? { confirm: made.confirm } : {}), ...more }, { ...as(who), ...extra })
  const task = async (id: string, who?: Principal): Promise<TaskDetail> => (await app.call('GET', 'tasks/' + id, {}, as(who))).body as unknown as TaskDetail
  const act = (id: string, body: Data, who?: Principal) => app.call('POST', 'tasks/' + id, body, as(who))
  const ended = (id: string): Promise<TaskDetail> => until(async () => { const found = await task(id); return found.endedAt ? found : undefined }, 15_000)
  /** From the plan to the end, as a person would do it. */
  async function go(op: OpId, params: unknown, more: Data = {}): Promise<TaskDetail> {
    const { status, body } = await run(await plan(op, params), more)
    assert.equal(status, 202, op + ': ' + JSON.stringify(body))
    return ended((body as unknown as Task).id)
  }
  return { ...fake, app, units: list, as, ask, plan, start: run, task, act, ended, go, settled, home: app.path, drop: (path: string) => rmSync(join(fake.root, path), { recursive: true, force: true }), restart: (between?: (path: string) => void) => { app.restart(between); serve() } }
}
export const container = (name: string, more: Partial<Unit> = {}): Unit => ({ id: 'docker:' + name, kind: 'container', name, ports: [], urls: [], state: 'running', actions: ['logs', 'start', 'stop', 'restart'], ...more })
