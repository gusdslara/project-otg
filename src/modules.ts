import type { DatabaseSync } from 'node:sqlite'
import type { AlwaysReport } from '../shared/always.ts'
import {
  HOST_ROUTES, LOCAL_OWNER, type AlertCare, type ChannelUse, type Consumer, type Feature, type Helper, type LiveEvent, type Lock, type MachineAlert, type MachineInfo, type Metrics, type OpId, type Place,
  type Principal, type ProjectUsage, type Ready, type Rule, type Task, type TerminalInfo, type TerminalTarget, type Text, type Unit,
} from '../shared/contract.ts'
import type { DevServer } from '../shared/dev.ts'
import type { CardDraft } from '../shared/slash.ts'
import type { PrepareStop, StopReply, WorkInfo } from '../shared/work.ts'
import { HttpError, type Data, type Reply, type Request } from './common.ts'
import { CONFIRM_LIMIT_MS, confirmedWithin, FRESH_MS, HOUR_MS, matchRoute, needsPassword, operationRule, pairedOnly, requireCapability, ruleFor, unknownRoute } from './routes.ts'
import { alwaysModule } from './always/index.ts'
import { desktopModule } from './desktop/index.ts'
import { devModule } from './dev/index.ts'
import { devicesModule } from './devices/index.ts'
import { driveModule } from './drive/index.ts'
import { machineModule } from './machine/index.ts'
import { projectsModule } from './projects/index.ts'
import { systemModule } from './system/index.ts'
import { terminalModule } from './terminal/index.ts'
import { toolsModule } from './tools/index.ts'
import { workModule } from './work/index.ts'

export type Call = Request & { principal: Principal; params: Record<string, string> }
type Handler = (call: Call) => Reply | Promise<Reply>

export interface HostModule {
  /** The same keys of HOST_ROUTES. A test fails when a route has no owner or has two. */
  routes: Record<string, Handler>
  start?(): void
  close?(): void | Promise<void>
  /** What this module knows about the machine and what it makes available, put together in MachineInfo. */
  info?(): Partial<MachineInfo>
  features?(): Partial<Record<Feature, Ready>>
  /** The operation of a plan this module made, so `POST ops run` is checked against the permission of that operation. */
  operation?(plan: string): OpId | undefined
}

/** The units of the machine, whole: whoever answers a person cuts them with reaches(). */
export interface UnitService { list(): Promise<Unit[]>; get(id: string): Promise<Unit | undefined> }
export interface MetricService {
  now(): Metrics; alerts(): MachineAlert[]
  usage(project: string): Pick<ProjectUsage, 'cpu' | 'ram' | 'net'> | undefined
  consumers?(of: 'ram' | 'cpu' | 'net'): Promise<Consumer[]>
}
export interface TaskHandle {
  id: string
  /** Aborted by "cancel" and by the time limit. */
  signal: AbortSignal
  step(index: number, state: Task['steps'][number]['state']): void
  output(text: string): void
  /** Shows a link, asks for a text or waits for "keep". Resolves with what the person wrote. */
  ask(asks: NonNullable<Task['asks']>): Promise<string | undefined>
}
export interface TaskService {
  /** `params` and `commands` are saved, so they never carry a SecretParam. "alone" waits for the other operations of the system. */
  start(task: { op: Task['op']; title: Text; steps: Text[]; who: Principal; ip?: string; params?: Data; commands?: string[]; alone?: boolean; limitMs?: number }, work: (handle: TaskHandle) => Promise<void>): Task
  list(): Task[]
}
/** pid: the shell of the terminal, which only this machine needs to know. */
export type OpenTerminal = TerminalInfo & { pid?: number }
export interface TerminalService { list(): Promise<OpenTerminal[]>; close(id: string): Promise<void> }
export interface HelperService {
  level(): Promise<Helper>
  /** Only "otg-admin read …"; it throws when the reading was not accepted. */
  read(verb: 'units' | 'stats' | 'space' | 'logs' | 'sites' | 'check', args?: string[]): Promise<string>
}
/** What keeps this machine on. now() is read at each poll, so it answers from memory; undefined says that it cannot tell. */
export interface WorkService {
  now(): WorkInfo | undefined
  /** `who` cuts the answer by the reach of the person; without it, it is the machine itself that asks. */
  prepare(stop: Omit<PrepareStop, 'action'>, who?: Principal): Promise<StopReply>
  /** Only the one with this id. The answer says whether there was one. */
  cancel(id: string, who?: Principal): Promise<StopReply>
  /** While true nothing new begins: the machine is about to stop. */
  quiet(): boolean
  /** quiet, and what turns the machine off was already called: there is no going back. */
  leaving(): boolean
  /** Called when it is over and the machine stays on. */
  onCalm(listener: () => void): () => void
}
/** The cards this machine works on, whole. `publishing` is the only step that nothing may cut. */
export interface CardService { running(): { card: string; number: number; stage: string; publishing: boolean; project: string | null }[] }
/** The AI employees at work, whole. Nobody offers it yet: it is only where they will be counted, so a machine never stops with one of them working. */
export interface EmployeeService { running(): { name: string; project: string | null; owner: string | null; since: number }[] }
/** What only the host knows about its own work. "asking" and "queued" wait for a person, until the hour told; "waiting" goes on by itself. */
export interface Activity {
  talks: { id: string; title: string; project: string | null; owner: string | null; general: boolean; card: string | null; state: 'working' | 'asking' | 'waiting' | 'queued'; since?: number; until?: number }[]
  /** Servers of development and tunnels that end with this service. */
  servers: { name: string; project: string; since: number; pid?: number }[]
  tunnels: { port: number; since: number }[]
}
export interface AlwaysService {
  /** Whole, like the units: whoever answers a person cuts it. */
  report(): Promise<AlwaysReport>
  /** What did not come back, from memory. */
  alerts(): MachineAlert[]
  /** Somebody stopped a service from here, or put it to run again. */
  touched(unit: string, action: 'start' | 'stop' | 'restart', by: string | null): void
  /** Something that this report tells was changed. */
  changed(): void
}
/** What the machine does by itself about each of its alerts. */
export interface CareService { of(alert: string): AlertCare | undefined }
/** The board of a project. The number of the card, or undefined when this machine has no Kanban. */
export interface BoardService { card(project: string, draft: CardDraft): Promise<number | undefined> }
/** The dev servers of the machine, whole, like the units. */
export interface DevService { list(): DevServer[] }

/** Conversations, for a module that prepares the place of one. */
export interface TalkService {
  /** Throws what the start would refuse and can already be told, before anything is made. */
  check(body: Data, who: Principal): void
  /** The same as "POST start", in the name of who called. `note` is written in the conversation. The id of it. */
  start(call: Call, body: Data, note: string): Promise<string>
}

export type ProjectPlace = { id: string; name: string; path: string }
export interface HostContext {
  config: Data; stateDir: string; db: DatabaseSync
  machine(): MachineInfo
  projects(): ProjectPlace[]
  /** Saved in panel_projects and told to the runtime and to the automation, without a restart. What was taken out does not come back from host.json or autoProjects. */
  addProject(item: { path: string; name?: string }): ProjectPlace
  removeProject(id: string): void
  /** The "remote" locks of host.json: true is open. The dispatch checks them; this is for the features and for the plan of an operation. */
  locks(): Record<Lock, boolean>
  /** The uses of the binary channel the relay said it knows, in its last answer. Undefined while it has not answered since this service started. */
  relayChannels(): readonly ChannelUse[] | undefined
  /** Folder of a target, already real and already checked for this person. */
  folder(target: TerminalTarget, who: Principal): string
  publish(type: string, data: Data, scope?: Place): void
  /** Only while somebody watches; it has no number and is not kept. It goes to the relay only after a poll with protocol >= 3. */
  live(event: LiveEvent): void
  watched(): boolean
  /** general: of no project, and only of whoever opened it. */
  sessions(): { id: string; title: string; project: string; running: boolean; owner: string | null; general?: true }[]
  activity(): Activity
  /** Writes now what is still only in memory, such as the answer that the AI is giving. */
  save(): void
  /** What one module offers to the others. It starts empty: whoever uses it handles the absence. */
  services: { units?: UnitService; metrics?: MetricService; tasks?: TaskService; terminals?: TerminalService; helper?: HelperService; work?: WorkService; cards?: CardService; always?: AlwaysService; dev?: DevService; employees?: EmployeeService; care?: CareService; board?: BoardService; talks?: TalkService }
}
export type ModuleFactory = (context: HostContext) => HostModule

/** Everything besides the conversations, which live in host.ts. */
export const moduleFactories: ModuleFactory[] = [machineModule, projectsModule, systemModule, toolsModule, terminalModule, desktopModule, devicesModule, workModule, alwaysModule, devModule, driveModule]

/** Joins the routes of the modules. Two owners for the same route, or one that is not in the contract, stop the service at the start. */
export function routesOf(modules: HostModule[]): Map<string, Handler> {
  const routes = new Map<string, Handler>()
  for (const [key, handler] of modules.flatMap(module => Object.entries(module.routes))) {
    if (!Object.hasOwn(HOST_ROUTES, key)) throw new Error('Rota fora do contrato: ' + key)
    if (routes.has(key)) throw new Error('Rota com dois donos: ' + key)
    routes.set(key, handler)
  }
  return routes
}

const LOCKED: Record<Lock, string> = {
  ops: 'Esta máquina não aceita operações pelo painel. Só se destrava no host.json dela.',
  terminal: 'O terminal desta máquina está travado. Só se destrava no host.json dela.',
  desktop: 'A área de trabalho desta máquina está travada. Só se destrava no host.json dela.',
  devices: 'Esta máquina não aceita aparelhos por adb. Só se libera no host.json dela.',
}

/**
 * The only way in to the routes of the host. The relay has already checked the person; everything is checked again here with the same
 * data, and the locks of host.json stand for everybody, whatever the role and whichever way the request came.
 */
export function createDispatch(modules: HostModule[], { locks, released, refuse }: { locks: () => Record<Lock, boolean>; released: (token: string) => boolean; /** Throws when the machine is not taking it now. */ refuse?: (route: string, body: Data | undefined) => void }) {
  const routes = routesOf(modules)

  function confirmed(request: Request, key: string, rule: Rule, who: Principal): boolean {
    // The permission given to a device in the settings stands as a confirmation for the terminal only.
    if (key === 'POST terminal' && released(request.token)) return true
    if (!request.principal) {
      // Without accounts there is no password to ask here: an older relay says when it was confirmed, and what already existed asks for the same as before.
      return request.elevated === true || !(rule.since || key === 'POST terminal' || key.endsWith(' devices'))
    }
    // The clock of the relay, which is the one that wrote the time of the password.
    const within = (limitMs: number) => confirmedWithin(who.confirmedAt, limitMs, request.at)
    if (rule.elevate === 'fresh') return within(FRESH_MS)
    return within(HOUR_MS) || (request.elevated === true && within(CONFIRM_LIMIT_MS))
  }

  return async function dispatch(request: Request, who: Principal): Promise<Reply> {
    const match = request.path.startsWith('/v1/') ? matchRoute(HOST_ROUTES, request.method, request.path.slice(4)) : undefined
    const handler = match && routes.get(match.key), rule = match && ruleFor(match.rule, request.body)
    if (!match || !handler || !rule) throw unknownRoute()
    if (rule.account && who.paired) throw pairedOnly()
    requireCapability(who, rule.can)
    if (match.key === 'POST ops') {
      const { action, op, plan } = request.body ?? {}
      const wanted = action === 'plan' ? op : modules.map(module => module.operation?.(String(plan))).find(Boolean)
      const operation = operationRule(wanted)
      if (action === 'plan' && !operation) throw unknownRoute()
      // A plan nobody knows is refused by the route itself.
      if (operation) requireCapability(who, operation.can)
    }
    if (rule.elevate && !confirmed(request, match.key, rule, who)) throw needsPassword(rule)
    if (rule.lock && !locks()[rule.lock]) throw new HttpError(403, LOCKED[rule.lock], { lock: rule.lock })
    refuse?.(match.key, request.body)
    return handler({ ...request, principal: who, params: match.params })
  }
}

/** Whoever comes without an account: the owner, on the local network, through a relay without a database or through one of version 0.3.1. */
export const isLocal = (who: Pick<Principal, 'id'>) => who.id === LOCAL_OWNER
