import { AsyncLocalStorage } from 'node:async_hooks'
import { createHmac, randomUUID, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { Pool } from 'pg'
import {
  CHANNEL_PATHS, HOST_ROUTES, KANBAN_ROUTES, LOCAL_OWNER, PROTOCOL, ROLES, type AuditEntry, type Capability, type ChannelUse, type Enrollment, type JobExtras, type Language, type Machine as MachineView, type MachineAlert, type MachineInfo, type Me,
  type Metrics, type Place, type PollInfo, type PollReply, type Principal, type ProjectRef, type Rule, type Text, type User, reaches, LOW_SPACE,
} from '../shared/contract.ts'
import { auditParams, createDoorLog, type Audit } from './access/audit.ts'
import { createAttempts, createCodeGuard, createCredentials, UNKNOWN_MACHINE, type AccessRecord } from './access/credentials.ts'
import type { Directory } from './access/directory.ts'
import { createMachines, type MachineEntry, type Machines } from './access/machines.ts'
import { createAuthors } from './access/authors.ts'
import { createPeople, type Identity } from './access/principal.ts'
import { createSignIn } from './access/sign-in.ts'
import { EventHub, eventStream, type Item } from './events.ts'
import type { Kanban } from './kanban/index.ts'
import { isStorage } from './storage/index.ts'
import { kanbanRequest } from './kanban-routes.ts'
import { scopeKanban, type Scope } from './kanban-scope.ts'
import { SITUATIONS, type Situation } from './contract.ts'
import type { Audience, Push } from './push.ts'
import { joinRelayModules, RELAY_TABLE, relayModuleFactories, type RelayCall, type RelayContext, type RelayModule, type RelayModuleFactory } from './relay-modules.ts'
import { accountBoard, BOARD_NEEDS_ALL, HOUR_MS, leavingDeploy, LOCKED_HERE, matchRoute, needsPassword, OLDER_HERE, operationRule, outdated, pairedOnly, requireCapability, ruleFor, unknownRoute } from './routes.ts'
import { alertsFor, eventFor, knows } from './scope.ts'
import { createSecretBox, secondFactor } from './secret-box.ts'
import type { Upgrade } from './upgrade.ts'
import { brief } from './situation.ts'
import { acts } from './work/signals/person.ts'
import { digest, errorReply, HttpError, id, object, reply, secret, SPOKEN_LIMIT, STRANGER_LIMIT, string, tokenMatches, type Data, type Reply, type Request } from './common.ts'

type Job = { id: string; request: Request; who?: Identity; credential: string; delivered?: boolean; finish: (result: Reply) => void
  /** The hash of the token made here for the device this request creates. */
  born?: string
  at: number }
/** What the relay keeps about a machine between runs: since when it is away, to ring only once about it, and the last it told of itself. */
export type MachineRecord = { name: string; seen: number; away: boolean; protocol?: number; pending?: string[]; production?: true
  /** The protocol of the relay that wrote it. Version 0.3.1 does not write it, and hands the token of a device to its machine. */
  relay?: number } & Partial<Pick<PollInfo, 'info' | 'metrics' | 'alerts' | 'projects' | 'bootId' | 'cloud' | 'work'>> & { workAt?: number }
export type { AccessRecord } from './access/credentials.ts'
type Machine = {
  entry: MachineEntry
  name: string
  seen: number
  /** The connection of the machine closed at this time and none took its place yet. */
  lost?: number
  away: boolean
  jobs: Map<string, Job>
  waiting?: (job?: Job) => void
  waitingInstance?: string
  queued: Job[]
  devices: Set<string>
  /** The list of devices is known, from the machine or from the last run. */
  listed: boolean
  /** Paired with a code and waiting for an administrator: they open nothing yet. */
  pending: Set<string>
  terminals: Set<string>
  /** What it presented as its own and is of somewhere else, already told to the administrators. */
  foreign: Set<string>
  /** 0 is a host of version 0.3.1 or older: it does not know people, so only administrators reach it. */
  protocol: number
  info?: MachineInfo
  metrics?: Metrics
  alerts?: MachineAlert[]
  /** These only for the modules: a browser never gets them. workAt: when it said what runs on it. */
  bootId?: string
  cloud?: PollInfo['cloud']
  work?: PollInfo['work']
  workAt?: number
  /** It has said that it is a deploy machine, so it is production until a person says otherwise. What it says later does not take the mark away. */
  production: boolean
  projects: ProjectRef[]
  hub: EventHub
  watchers: number
  pairingMinute: number
  pairingAttempts: number
  /** Notices about new devices of this machine in this hour. */
  toldHour?: number
  toldCount?: number
  enrollment?: { hash: string; expiresAt: number }
  enrollIssueMinute: number
  enrollIssueAttempts: number
  enrollRedeemMinute: number
  enrollRedeemAttempts: number
}

const MAX_JOBS = { machine: 64, credential: 16 }
const NOT_HERE = 'Esta versão do intermediador ainda não tem isto. Atualize o intermediador.'
const PENDING = 'Espere um administrador aprovar este aparelho.'
const LOCAL_USER = { id: LOCAL_OWNER, name: 'Dono' }
const BOOT = /^[0-9a-f-]{8,64}$/i
/** As many as a host keeps. */
const MAX_DEVICES = 512
const MAX_DEVICE_NOTICES = 10
/** What a machine tells of itself. Anything else it writes there would pass for something the relay says: whose user it is, for one, comes from the registry. */
const FACTS = ['id', 'name', 'role', 'icon', 'user', 'address', 'addresses', 'sshPort', 'os', 'cores', 'bootedAt', 'otg', 'limits', 'features'] as const satisfies (keyof MachineInfo)[]
const factsOf = (info: Data) => completed(Object.fromEntries(FACTS.flatMap(key => info[key] === undefined ? [] : [[key, info[key]]])) as unknown as MachineInfo)
/** A machine from before a feature says nothing of it, and the screens would not know what to offer. */
const NEWER: Partial<MachineInfo['features']> = { devices: { ready: false, reason: OLDER_HERE } }
const completed = <T extends Partial<MachineInfo>>(info: T): T => info.features ? { ...info, features: { ...NEWER, ...info.features } } : info

export function createRelay(
  /** The machines: the registry, or only what relay.json says. */
  hosts: Record<string, string> | Machines,
  timing: { poll: number; job: number; online: number; grace?: number; away?: number } = { poll: 12_000, job: 22_000, online: 28_000 },
  webPassword?: { salt: string; hash: string },
  github?: (data: Data) => Promise<Data>,
  onHostHashUpdated?: (hostId: string, hash: string) => boolean | Promise<boolean>,
  { push, kanban, devices, onDevices, records, onRecords, access, onAccess, directory, audit, stateDir = process.env.OTG_STATE_DIR || undefined, secretFile = stateDir && join(stateDir, 'secret.key'), database, apart = false, modules: extra = [] }: {
    push?: Push
    /** As a function when the database may come later; it throws while the board is out. */
    kanban?: Kanban | (() => Kanban | undefined)
    /** Paired devices of each machine as of the last run, so they are recognized while that machine is off. */
    devices?: Record<string, string[]>
    onDevices?: (devices: Record<string, string[]>) => void
    records?: Record<string, MachineRecord>
    onRecords?: (records: Record<string, MachineRecord>) => void
    access?: AccessRecord
    onAccess?: (access: AccessRecord) => void
    /** People and what each one reaches. Without it, or before it knows anybody, whoever enters is the owner. */
    directory?: Directory
    audit?: Pick<Audit, 'write'>
    /** The key that closes the secrets of the second factor, of the cloud accounts and of the kept requests. Made at the first use. */
    secretFile?: string
    /** What the modules use to keep something: a folder and the Postgres. Without the second they say what is missing. */
    stateDir?: string
    database?: Pool
    /** No machine gives work to another. It is decided here because a machine would not respect its own setting if somebody took it. */
    apart?: boolean
    modules?: RelayModuleFactory[]
  } = {},
) {
  const HASH = /^[a-f0-9]{64}$/
  const registry = typeof (hosts as Machines).list === 'function' ? hosts as Machines : createMachines(hosts as Record<string, string>, { rewrite: onHostHashUpdated })
  const machines = new Map<string, Machine>()
  const hashes = (list: unknown) => new Set<string>((Array.isArray(list) ? list : []).filter(hash => HASH.test(String(hash))))
  const devicesOf = (hash: string) => [...machines].filter(([, item]) => item.devices.has(hash)).map(([key]) => key)
  const grace = timing.grace ?? 3000
  const awayAfter = timing.away ?? 300_000
  const board = () => typeof kanban === 'function' ? kanban() : kanban
  const hasBoard = () => { try { return Boolean(board()) } catch { return false } }
  const booted = Date.now()
  const modules: RelayModule[] = []

  function openMachine(entry: MachineEntry): Machine {
    const record = records?.[entry.id]
    return {
      entry,
      name: typeof record?.name === 'string' && record.name ? record.name : entry.id,
      seen: Number(record?.seen) || 0,
      away: record?.away === true,
      jobs: new Map(),
      queued: [],
      devices: hashes(devices?.[entry.id]),
      listed: Array.isArray(devices?.[entry.id]),
      pending: hashes(record?.pending),
      terminals: new Set(),
      foreign: new Set(),
      protocol: Number(record?.protocol) || 0,
      ...told(record ?? {}), ...(Number(record?.workAt) > 0 ? { workAt: Number(record!.workAt) } : { work: undefined }),
      production: record?.production === true || record?.info?.role === 'deploy' || registry.production(entry.id),
      projects: projectsOf(record?.projects),
      hub: new EventHub(''),
      watchers: 0,
      pairingMinute: 0,
      pairingAttempts: 0,
      enrollIssueMinute: 0,
      enrollIssueAttempts: 0,
      enrollRedeemMinute: 0,
      enrollRedeemAttempts: 0,
    }
  }
  const isWork = ({ busy, idleSince }: Data) => Array.isArray(busy) && busy.every(item => typeof item?.kind === 'string') && (idleSince === null || Number.isFinite(idleSince))
  /** What a machine says of itself, when it has the size and the form of it. The screens only draw it. */
  function told(data: Data): Partial<Pick<Machine, 'info' | 'metrics' | 'alerts' | 'bootId' | 'cloud' | 'work'>> {
    const fits = (value: unknown, list = false) => value !== null && typeof value === 'object' && Array.isArray(value) === list && JSON.stringify(value).length < 100_000
    return { ...(fits(data.info) ? { info: factsOf(data.info) } : {}), ...(fits(data.metrics) ? { metrics: data.metrics } : {}), ...(fits(data.alerts, true) ? { alerts: data.alerts } : {}),
      ...(BOOT.test(String(data.bootId ?? '')) ? { bootId: String(data.bootId) } : {}), ...(fits(data.cloud) ? { cloud: data.cloud } : {}), ...(fits(data.work) && isWork(data.work) ? { work: data.work } : {}) }
  }
  /** What the person chose in the panel. Without it, a machine that was production once goes on being it, whatever it says of itself now. */
  const roleOf = ({ entry, info, production }: Machine): MachineInfo['role'] => entry.role ?? (production ? 'deploy' : info?.role ?? 'dev')
  /** Everything it says of itself comes in through here, so no path forgets the mark. */
  function hear(machine: Machine, data: Data) {
    Object.assign(machine, told(data))
    if (!machine.production && machine.info?.role === 'deploy') { machine.production = true; saveRecords() }
    if (machine.production) keepMark(machine)
    if (Array.isArray(data.alerts)) spaceNotice(machine)
  }
  /** Rings once when a disk is almost without space, and takes the notice away when it is not any more. The other alerts of a machine are only on the screen. */
  function spaceNotice(machine: Machine) {
    const key = machine.entry.id, tag = 'space:' + key, low = machine.alerts?.find(alert => typeof alert?.id === 'string' && alert.id.startsWith(LOW_SPACE) && typeof alert.what?.text === 'string')
    const about = { tag, hash: '#/?lado=avisos:' + encodeURIComponent(key), to: { machine: key, can: 'machines.view' } } as const, name = nameOf(machine)
    if (low) push?.notify({ title: { text: '{{name}} está quase sem espaço', params: { name } }, body: low.what, ...about }, 'low')
    else if (push?.last(tag) === 'low') push.notify({ title: { text: '{{name}}: o aviso de espaço saiu', params: { name } }, body: { text: 'O disco não está mais no limite, ou alguém dispensou o aviso.' }, clear: true, silent: true, ...about }, 'ok')
  }
  /** Also in the registry, which survives a time with version 0.3.1. Without room to write, the record of the machine still says it, and the next poll tries again. */
  function keepMark({ entry, production }: Machine) { try { registry.markProduction(entry.id, production) } catch { /* As above. */ } }
  const projectsOf = (list: unknown): ProjectRef[] => (Array.isArray(list) ? list : []).slice(0, 5000).filter(item => typeof item?.id === 'string' && typeof item.path === 'string').map(({ id, path }) => ({ id, path }))
  const pathOf = (machine: Machine) => (project: string) => machine.projects.find(item => item.id === project)?.path
  /** A name as the eye reads it: without what is drawn as nothing, and with any space as one. Letters of another alphabet that look alike go through. */
  const asRead = (name: string) => name.normalize('NFKC').replace(/[\s\u{2800}]+/gu, ' ').replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu, '').replace(/ +/g, ' ').trim().toLowerCase()
  /** The name given on the panel stands over the one the machine tells. One told by the machine that is already of another, or that ends in the id of another as this list would write it, goes with its own id, which it does not choose. */
  function nameOf(machine: Machine): string {
    const { entry, name } = machine
    if (entry.name !== undefined || name === entry.id) return entry.name ?? name
    const read = asRead(name)
    return [...machines.values()].some(other => other !== machine && ([other.entry.id, other.entry.name ?? other.name].some(taken => asRead(taken) === read) || read.endsWith('(' + asRead(other.entry.id) + ')'))) ? name + ' (' + entry.id + ')' : name
  }

  /** Machines added, removed or with another credential count at once, without a restart. */
  function syncMachines() {
    const entries = registry.list(), gone: Machine[] = []
    for (const entry of entries) {
      const machine = machines.get(entry.id)
      if (machine) machine.entry = entry
      else machines.set(entry.id, openMachine(entry))
    }
    for (const [key, machine] of machines) if (!entries.some(entry => entry.id === key)) { machines.delete(key); gone.push(machine) }
    for (const machine of gone) {
      const removed = errorReply(new HttpError(404, 'Máquina indisponível.'))
      for (const job of [...machine.jobs.values()]) job.finish(removed)
      machine.waiting?.()
    }
    if (gone.length) { saveDevices(); saveRecords(); recheck() }
  }
  for (const entry of registry.list()) machines.set(entry.id, openMachine(entry))

  // Credentials of people say that there were accounts, even when identity.json is gone.
  if (Object.values(access?.credentials ?? {}).some(item => typeof item?.user === 'string')) directory?.expect()
  const credentials = createCredentials({ access, password: webPassword && digest(webPassword.salt + ':' + webPassword.hash), devicesOf, exposed: hostId => Boolean(records?.[hostId]) && records![hostId]!.relay === undefined, directory, save: onAccess, onDrop: hash => push?.forget?.(hash) })
  const people = createPeople({ credentials, devicesOf, directory })
  /**
   * A machine only speaks for the devices made in it. The list it sends is its word, so a login, or a device of another machine, never becomes
   * one of its own because it said so. Neither does one that waits for an approval in another: that one is still to be let in there.
   */
  const bornIn = (hostId: string, hash: string) => { const record = credentials.get(hash); return record ? record.kind === 'device' && (record.machine === hostId || record.machine === UNKNOWN_MACHINE) : ![...machines].some(([key, item]) => key !== hostId && (item.devices.has(hash) || item.pending.has(hash))) }
  /** Its terminal was opened on the machine for this device, and that is worth there only. */
  const releasedIn = (hostId: string, hash: string) => machines.get(hostId)?.terminals.has(hash) === true && bornIn(hostId, hash)
  const authors = createAuthors(directory)
  const attempt = createAttempts(who => {
    const account = directory?.user(who)
    if (account || who === 'dono') tellAdmins({ title: { text: 'Tentativas de entrar' }, body: { text: 'Muitas senhas erradas para {{name}}, de vários endereços. Se não é você, ligue o segundo fator.', params: { name: account?.name ?? LOCAL_USER.name } }, hash: '#/ajustes/registro' })
  }), secrets = createSecretBox(secretFile || undefined), cipher = secondFactor(secrets)
  // Only the person can say whether it was them, and change the password.
  const guard = createCodeGuard(user => push?.notify({ title: { text: 'Alguém pode ter a sua senha' }, body: { text: 'Digitaram a sua senha certa e erraram o código do segundo fator várias vezes. Se não foi você, troque a senha agora.' }, tag: 'conta:' + randomUUID(), hash: '#/ajustes/conta', to: { people: [user] } }, String(Date.now())))
  const signIn = createSignIn({ directory, credentials, webPassword, cipher, attempt, guard })
  // Only a complete picture says that a device was removed from every machine.
  if ([...machines.values()].every(item => item.listed)) for (const [hash, record] of credentials.list()) if (record.machine !== undefined && !devicesOf(hash).length) credentials.remove(hash)

  // ---------- who is watching ----------

  /** What the devices waiting for an approval call themselves, and who let each one in: the machine may list it before it answers the approval. */
  const names = new Map<string, string>(), letIn = new Map<string, string>()
  const note = (list: Map<string, string>, hash: string, value: string) => { list.set(hash, value); if (list.size > MAX_DEVICES) list.delete(list.keys().next().value!) }
  const streams = new Set<{ who: Identity; machine?: string; allowed: () => boolean; end: () => void }>()
  /** The request a module is answering now. What it leaves running after the answer is not part of the request any more. */
  const answering = new AsyncLocalStorage<{ open: boolean }>()
  async function inRoute(work: () => Reply | Promise<Reply>): Promise<Reply> {
    const turn = { open: true }
    try { return await answering.run(turn, work) } finally { turn.open = false }
  }
  /** The same for a WebSocket, which is also of a person: the handler and everything that hears the socket after it, until it closes. */
  const inUpgrade = (handler: Upgrade): Upgrade => (request, socket, head) => {
    const turn = { open: true }, emit = socket.emit as (...args: unknown[]) => boolean
    // What comes by the socket arrives outside of the call that opened it, so each event goes back in.
    socket.emit = (...args: unknown[]) => { try { return answering.run(turn, () => emit.apply(socket, args)) } finally { if (args[0] === 'close') turn.open = false } }
    answering.run(turn, () => handler(request, socket, head))
  }
  /** One listener that fails does not silence the others, and none of them acts as part of the request that woke it. */
  const tellEach = <T extends unknown[]>(listeners: Set<(...news: T) => void>, what: string, ...news: T) => answering.exit(() => {
    for (const listener of [...listeners]) try { listener(...news) } catch (error) { console.error(what + ':', error instanceof Error ? error.name : 'erro desconhecido') }
  })
  const accessListeners = new Set<(user: string) => void>(), pollListeners = new Set<(machine: string, fresh: boolean) => void>(), talkListeners = new Set<(machine: string, id: string, talk: Data | null, place?: Place) => void>(), spokenListeners = new Set<Parameters<RelayContext['onSpoken']>[0]>()
  /** Set while a rule decides about a machine, and nobody asked for it. */
  const unattended = new AsyncLocalStorage<true>(), acted = new Map<string, number>()
  const tellAccess = (user: string) => tellEach(accessListeners, 'Acesso', user)
  const watch = (who: Identity, allowed: () => boolean, machine?: string) => (end: () => void) => {
    const stream = { who, machine, allowed, end }
    streams.add(stream)
    return () => { streams.delete(stream) }
  }
  /** Closes at once what somebody may not watch any more. */
  function recheck() { for (const stream of [...streams]) if (!stream.allowed()) stream.end() }
  /** A login that ended, or a device that was removed. */
  function forget(hash: string) {
    const user = credentials.get(hash)?.user ?? directory?.owner()?.id ?? LOCAL_OWNER
    credentials.remove(hash)
    push?.forget?.(hash)
    recheck()
    tellAccess(user)
  }
  /** The same, also while the host that knows the device is away: it opens nothing from now on, and the host forgets it when it is back. */
  function end(hash: string) {
    const hosts = devicesOf(hash), user = credentials.get(hash)?.user
    if (!hosts.length) return forget(hash)
    credentials.end(hash)
    push?.forget?.(hash)
    recheck()
    if (user) tellAccess(user)
    for (const hostId of hosts) dropForeign(hostId, machines.get(hostId)!)
  }
  /**
   * What had no person written with it gets one, for good: a device never passes to somebody else because its person left. What comes from
   * before the accounts is of the first administrator, even if that one is not here any more, and then it ends.
   */
  function adoptAll(whose = directory?.users().find(user => user.legacy) ?? directory?.owner()) {
    if (!whose || !directory?.known()) return
    credentials.adopt(whose.id)
    const found = [...machines].flatMap(([key, machine]) => [...machine.devices].filter(hash => !credentials.get(hash)).map(hash => ({ hash, key })))
    if (found.length) credentials.together(() => { for (const { hash, key } of found) if (!credentials.get(hash)) addPaired(hash, key, letIn.get(hash) ?? whose.id, names.get(hash)) })
    dropLost()
  }
  /** A subscription of a login nobody remembers would ring for ever, with no place to end it. */
  function dropLost() { push?.sweep?.(({ credential }) => !credential || Boolean(credentials.get(credential)) || (!directory && devicesOf(credential).length > 0)) }
  /** With a token the machine made: it opens that machine and nothing else, whoever asked for it. */
  const addPaired = (hash: string, machine: string, user: string | null, name = 'Aparelho pareado', ip?: string) => credentials.addDevice(hash, { user, name, machine, ip })
  /** A machine that lists other devices at every call would fill the file: past what it can have, the oldest ones it no longer lists are forgotten. */
  function dropOld(hostId: string, machine: Machine) {
    const old = credentials.list().filter(([hash, item]) => item.machine === hostId && !machine.devices.has(hash)).sort(([, a], [, b]) => b.createdAt - a.createdAt).slice(MAX_DEVICES)
    if (old.length) credentials.together(() => { for (const [hash] of old) credentials.remove(hash) })
  }
  /** After the password was taken back: only what still has a credential goes on ringing for this person. */
  function dropNotices(user: string) {
    const owner = directory?.owner()?.id
    push?.sweep?.(item => (item.user ?? owner) !== user || Boolean(item.credential && credentials.get(item.credential) && !credentials.get(item.credential)!.ended))
  }
  function peopleChanged(users: string[]) {
    void authors.ready()
    adoptAll()
    // The fields version 0.3.1 reads only have credentials of administrators, also when somebody stops being one.
    if (users.length) credentials.save()
    for (const stream of [...streams]) if (stream.who.account && users.includes(stream.who.account.id)) stream.end()
    for (const user of users) tellAccess(user)
    for (const [key, machine] of machines) {
      // The answer to a waiting poll tells the host whether a paired device needs an approval from now on.
      machine.waiting?.()
      dropForeign(key, machine)
    }
  }
  directory?.onChange(peopleChanged)
  void authors.ready()
  if (directory) adoptAll()
  else dropLost()
  registry.onChange(syncMachines)

  const severalPeople = () => (directory?.active().length ?? 0) > 1
  const pollReply = (body: Data): Reply => reply({ ...body, protocol: PROTOCOL, approvePairing: severalPeople(), channels: Object.keys(CHANNEL_PATHS) as ChannelUse[] } satisfies PollReply & Data)

  // ---------- log and notices ----------

  const line = (who: Identity | undefined) => who ? who.account ? { id: who.account.id, name: who.account.name } : LOCAL_USER : null
  function write(entry: Omit<AuditEntry, 'id' | 'at'>) { audit?.write(entry) }
  const door = createDoorLog(write)
  /** Writes how the request ended, also when it was refused. Asking for the password is not a refusal: the screen asks, and the same request comes again. The text of the error is the one the person saw. */
  async function audited(entry: Pick<AuditEntry, 'user' | 'ip' | 'machine' | 'action'> & Partial<AuditEntry>, work: () => Promise<Reply> | Reply, onlyRefused = false): Promise<Reply> {
    const end = (status: number, detail?: unknown) => {
      if (onlyRefused && status < 400) return
      const said: Omit<AuditEntry, 'id' | 'at'> = { ...entry, result: status === 202 ? 'started' : status < 400 ? 'ok' : [401, 403].includes(status) ? 'denied' : 'failed', ...(typeof detail === 'string' ? { detail } : {}) }
      if (entry.user || status < 400) return write(said)
      // The name of a device is made up by whoever pairs it; the e-mail of a login is only here when somebody has it.
      door.refused(said, [entry.action, entry.machine, entry.action === 'login' ? entry.target?.trim().toLowerCase() : ''].join(' '))
    }
    try {
      const answer = await work()
      // Who entered is said by the relay. What a machine answers is its word, and it does not choose the name in the log nor what stays out of it.
      if (!entry.user && !entry.machine && answer.status < 400 && answer.body.user?.id) entry.user = { id: answer.body.user.id, name: answer.body.user.name }
      if (entry.machine || !asksPassword(answer.status, answer.body)) end(answer.status, answer.status >= 400 ? answer.body.error : undefined)
      return answer
    } catch (error) {
      if (!(error instanceof HttpError && asksPassword(error.status, error.data))) end(error instanceof HttpError ? error.status : 500, error instanceof HttpError ? error.message : undefined)
      throw error
    }
  }
  const asksPassword = (status: number, body: Data) => status === 403 && body.elevate === true
  const actionOf = (key: string, rule: object, body: Data | undefined, op?: unknown) => {
    const [method, path] = key.split(' ')
    return [method === 'POST' ? '' : method, path, 'actions' in rule ? body?.action : '', op].filter(Boolean).join(' ')
  }

  /** Whether a notice is for this person, and in which language. */
  function routeNotice(user: string | null, to: Audience): Language | undefined {
    if (!directory?.known()) return user === null ? 'pt-BR' : undefined
    const account = user === null ? directory.owner() : directory.user(user)
    if (account?.state !== 'active') return
    const who: Identity = { hash: '', kind: 'web', account }
    const mine = () => {
      if ('admins' in to) return account.role === 'admin'
      if ('people' in to) return to.people.includes(account.id)
      if ('project' in to) return (boardScope(who).sees?.(to.project) ?? true) && (ROLES[account.role].can.includes('cards.manage') || (to.card !== undefined && authors.of(to.card) === account.id))
      const principal = reachOf(who, to.machine)
      if (!principal) return false
      if ('users' in to) return to.users.includes(account.id) && (!to.can || principal.can.includes(to.can))
      if ('can' in to) return principal.can.includes(to.can)
      const { owner } = to.session
      return owner && owner !== LOCAL_OWNER ? owner === account.id : principal.can.includes('sessions.write') && reaches(principal, to.session)
    }
    return mine() ? account.language : undefined
  }
  push?.route?.(routeNotice)
  function tellAdmins({ title, body, hash }: { title: Text; body: Text; hash: string }) {
    push?.notify({ title, body, tag: 'admin:' + randomUUID(), hash, to: { admins: true } }, String(Date.now()))
  }
  function tellPaired(machine: Machine, name: string, waits: boolean) {
    const hour = Math.floor(Date.now() / HOUR_MS)
    if (hour !== machine.toldHour) { machine.toldHour = hour; machine.toldCount = 0 }
    // A machine that makes devices without end rings a few times, and the list in the settings has them all.
    if ((machine.toldCount = (machine.toldCount ?? 0) + 1) > MAX_DEVICE_NOTICES) return
    tellAdmins({
      title: { text: waits ? 'Aparelho espera aprovação' : 'Novo aparelho pareado' },
      body: { text: waits ? '{{name}} foi pareado por código em {{machine}} e só abre depois de aprovado.' : '{{name}} foi pareado por código em {{machine}}.', params: { name, machine: nameOf(machine) } }, hash: '#/ajustes/maquinas?maquina=' + encodeURIComponent(machine.entry.id),
    })
  }

  // ---------- machines ----------

  function deliver(job: Job): Reply {
    job.delivered = true
    return pollReply({ job: { id: job.id, request: job.request } })
  }

  const isOnline = (machine: Machine, now = Date.now()) => now - machine.seen <= timing.online && !(machine.lost && now - machine.lost > grace)
  const offline = (machine: Machine) => new HttpError(503, 'Esta máquina está fora do ar.', { offline: true, since: machine.seen || null })

  function saveDevices() {
    onDevices?.(Object.fromEntries([...machines].map(([key, item]) => [key, [...item.devices]])))
  }

  function saveRecords() {
    onRecords?.(Object.fromEntries([...machines].map(([key, { name, seen, away, protocol, pending, info, metrics, alerts, bootId, cloud, work, workAt, projects, production }]) => [key,
      { name, seen, away, relay: PROTOCOL, ...(protocol ? { protocol, info, metrics, alerts, bootId, cloud, work, workAt, projects } : {}), ...(pending.size ? { pending: [...pending] } : {}), ...(production ? { production } : {}) }])))
  }

  /** The machine dropped its connection. If it does not come back soon, nobody keeps waiting for it. */
  function lose(machine: Machine) {
    const at = Date.now()
    machine.lost = at
    setTimeout(() => {
      if (machine.lost !== at) return
      const error = errorReply(offline(machine))
      for (const job of [...machine.jobs.values()]) if (!job.delivered) job.finish(error)
    }, grace + 1).unref()
  }
  // Nobody is connected to a relay that has just started. A machine seen a moment before it stopped gets the time of any lost connection to come
  // back; without this, one turned off meanwhile looked connected for half a minute and each request to it waited until its limit.
  for (const machine of machines.values()) if (isOnline(machine, booted)) lose(machine)

  /** Turned off by the OTG itself: whoever asked for it, or for the rule, already knows. */
  const resting = (key: string) => modules.some(module => { try { return module.resting?.(key) === true } catch { return false } })
  // Rings once when a machine stays away, and takes the notice back when it returns.
  function watchMachines() {
    const now = Date.now()
    for (const [key, machine] of machines) {
      // After a restart of the relay every machine gets the full time to come back.
      if (!machine.seen || machine.away || isOnline(machine, now) || now - Math.max(machine.seen, booted) < awayAfter || resting(key)) continue
      machine.away = true
      push?.notify({ title: { text: '{{name}} saiu do ar', params: { name: nameOf(machine) } }, body: { text: 'Sem contato há mais de {{minutes}} minutos.', params: { minutes: Math.max(1, Math.round(awayAfter / 60_000)) } }, tag: 'host:' + key, hash: '#/', to: { machine: key, can: 'machines.view' } }, 'away:' + machine.seen)
      saveRecords()
    }
  }
  setInterval(watchMachines, Math.min(30_000, awayAfter)).unref()
  // So "since" survives a restart of the relay; a minute of precision is enough.
  setInterval(() => { if ([...machines.values()].some(machine => isOnline(machine))) saveRecords() }, 60_000).unref()

  function arrived(key: string, machine: Machine, name: unknown) {
    // What turns the direction of the text would write over what comes after the name, and one drawn as nothing is no name.
    const said = typeof name === 'string' ? brief(name.replace(/[\p{Bidi_Control}\p{Cc}]/gu, ' '), 60) : ''
    const next = machine.entry.name ?? (asRead(said) ? said : machine.name)
    const changed = !machine.seen || machine.away || next !== machine.name
    const back = machine.away
    Object.assign(machine, { name: next, seen: Date.now(), lost: undefined, away: false })
    if (back) push?.notify({ title: { text: '{{name}} voltou', params: { name: nameOf(machine) } }, body: { text: 'A máquina está conectada de novo.' }, tag: 'host:' + key, hash: '#/', clear: true, silent: true, to: { machine: key, can: 'machines.view' } }, 'back:' + Date.now())
    if (changed) saveRecords()
  }

  /**
   * Rings when a session enters a state the owner should know about. One tag per session. A session that belongs to a card
   * rings here only while it has an open request; everything else about it is told by the card.
   */
  function sessionNotice(hostId: string, machine: Machine, session: Data, scope?: Place) {
    const situation = SITUATIONS[session.situation as Situation]
    if (!push || !situation || typeof session.id !== 'string') return
    const tag = `session:${hostId}:${session.id}`, key = session.situation + ':' + (session.situationAt ?? 0)
    if (push.last(tag) === key) return
    const asks = ['question', 'permission'].includes(session.situation)
    // The card made from a general conversation does not follow it, so the conversation goes on telling its own news.
    const carded = Boolean(session.card || session.cardRef) && session.kind !== 'general' && hasBoard()
    const worth = (situation.needsYou || session.situation === 'done' || (session.situation === 'interrupted' && session.stoppedBy !== 'user')) && (asks || !carded)
    // Old states come back when a list is refreshed or a machine reconnects; they are not news.
    const old = Date.now() - Number(session.situationAt ?? 0) > (situation.needsYou ? 12 : 1) * 3_600_000
    if (!worth || old) return push.seen(tag, key)
    // The first words of a conversation are its content, so only a title given by somebody goes in the notice.
    const given = [session, session.cardRef].find(item => item?.title && item.titleBy && item.titleBy !== 'auto')
    const title = given?.title ?? (session.cardRef?.number ? 'Card #' + session.cardRef.number : '')
    // The project says more than the machine: which of the works this is about.
    const path = session.kind === 'general' ? undefined : pathOf(machine)(String(session.project)), project = path?.split(/[\\/]/).filter(Boolean).at(-1)
    const params = { machine: nameOf(machine), title: brief(title || ' ', 80), ...(project ? { project: brief(project, 60) } : {}) }
    // An older host does not say whose it is, and only administrators reach it.
    push.notify({ title: { text: situation.label }, body: { text: project ? title ? '{{project}}: {{title}}, em {{machine}}' : '{{project}}, em {{machine}}' : title ? '{{title}} em {{machine}}' : 'em {{machine}}', params },
      tag, hash: `#/s/${encodeURIComponent(session.id)}?pc=${encodeURIComponent(hostId)}`, to: { machine: hostId, session: scope ?? { owner: session.owner ?? null, general: session.kind === 'general' } } }, key)
  }

  async function poll(machine: Machine, body: Data, signal?: AbortSignal): Promise<Reply> {
    const instance = typeof body.instance === 'string' ? body.instance.slice(0, 64) : undefined
    // The host confirms what arrived. Anything handed to a connection that died in between is delivered again.
    if (Array.isArray(body.received)) {
      const received = new Set(body.received)
      for (const job of machine.jobs.values()) {
        if (job.delivered && !received.has(job.id)) {
          job.delivered = false
          machine.queued.push(job)
        }
      }
    }
    const queued = machine.queued.shift()
    if (queued) return deliver(queued)
    if (machine.waiting) {
      // The same process reconnecting replaces its own stale connection; another process must wait.
      if (!instance || machine.waitingInstance !== instance) throw new HttpError(409, 'Já existe uma conexão para esta máquina.')
      machine.waiting()
    }
    const next = await new Promise<Job | undefined>(resolve => {
      const timer = setTimeout(() => finish(), timing.poll)
      const gone = () => { if (machine.waiting === finish) lose(machine); finish() }
      function finish(job?: Job) {
        clearTimeout(timer)
        signal?.removeEventListener('abort', gone)
        if (machine.waiting === finish) machine.waiting = undefined
        resolve(job)
      }
      machine.waiting = finish
      machine.waitingInstance = instance
      if (signal?.aborted) gone()
      else signal?.addEventListener('abort', gone, { once: true })
    })
    return next ? deliver(next) : pollReply({ live: machine.watchers > 0 })
  }

  /** Hands a request to a host and waits for its answer. */
  function send(machine: Machine, credential: string, request: Omit<Request, 'signal'>, who?: Identity, born?: string): Promise<Reply> {
    if (!isOnline(machine)) throw offline(machine)
    const same = [...machine.jobs.values()].filter(job => job.credential === credential).length
    if (machine.jobs.size >= MAX_JOBS.machine || same >= MAX_JOBS.credential) throw new HttpError(429, 'A máquina está ocupada. Tente novamente.', { retryAfter: 2 })
    return new Promise<Reply>(resolve => {
      const jobId = randomUUID()
      const timer = setTimeout(() => finish(reply({ error: 'A máquina não confirmou a operação.' }, 504)), timing.job)
      function finish(response: Reply) {
        clearTimeout(timer)
        machine.jobs.delete(jobId)
        const index = machine.queued.findIndex(job => job.id === jobId)
        if (index >= 0) machine.queued.splice(index, 1)
        // The relay answers for who asks. The browser takes a 401 as the end of the login in every machine, and none of them gets to say that.
        resolve(response.status === 401 && request.webLogin ? { ...response, status: 409 } : response)
      }
      const job: Job = { id: jobId, request, who, credential, finish, at: Date.now(), ...(born ? { born } : {}) }
      machine.jobs.set(jobId, job)
      if (machine.waiting) machine.waiting(job)
      else machine.queued.push(job)
    })
  }

  /** What only goes to a host that checks people again. An older one gets the same request as before. */
  const extrasFor = (machine: Machine, principal: Principal, extras: Pick<JobExtras, 'channel'> = {}) => machine.protocol >= PROTOCOL ? {
    // A name for this machine only: the hash the relay knows the credential by is not told to anybody.
    principal: { ...principal, credential: digest(machine.entry.id + ':credencial:' + principal.credential) }, at: Date.now(), ...extras } : {}

  /** What a person asked of a machine and the machine did. The credential is the real one: the machine only gets a name for it. */
  const spoken = async (hostId: string, who: Principal, { method, path, body }: Pick<Request, 'method' | 'path' | 'body'>, sent: Promise<Reply>): Promise<Reply> => {
    const answer = await sent
    if (method === 'POST' && answer.status < 300) tellEach(spokenListeners, 'Pedido', hostId, who, path, body ?? {}, answer.body)
    return answer
  }

  const removing = new Set<string>()
  /** A host answers its devices on the local network as the owner, so it forgets the ones of who is not an administrator any more. */
  function dropForeign(hostId: string, machine: Machine) {
    if ((directory && !directory.owner()) || !isOnline(machine)) return
    for (const hash of machine.devices) {
      const record = credentials.get(hash), account = record?.user ? directory?.user(record.user) : undefined, key = hostId + ':' + hash
      if (!record || (!record.ended && (!directory || (account?.state === 'active' && account.role === 'admin'))) || removing.has(key)) continue
      removing.add(key)
      // Of somebody who left, or paired with a code, it ends. Created by somebody who now has another role, it goes on, and lives only here.
      void takeOut(hostId, machine, hash).then(() => { if (account?.state === 'active' && !record.ended && !record.paired) credentials.detach(hash); else forget(hash) }).catch(() => {}).finally(() => removing.delete(key))
    }
  }
  /** Makes a host forget a device, in the name of the owner. */
  async function takeOut(hostId: string, machine: Machine, hash: string) {
    const principal = people.on({ hash: digest('relay'), kind: 'web', account: directory?.owner() }, hostId)!
    const answer = await send(machine, 'relay', { method: 'POST', path: '/v1/devices', token: digest(hostId + ':relay'), requestId: randomUUID(), elevated: true, webLogin: true,
      body: { action: 'revoke', device: hash }, ...extrasFor(machine, { ...principal, confirmedAt: Date.now() }) })
    if (answer.status !== 200 && answer.status !== 404) throw new HttpError(answer.status, String(answer.body.error ?? 'A máquina não confirmou a remoção do aparelho.'))
    machine.devices.delete(hash)
    saveDevices()
  }
  async function endDevice(hash: string) {
    for (const hostId of devicesOf(hash)) await takeOut(hostId, machines.get(hostId)!, hash)
    forget(hash)
  }

  /** Written once for each one, since the machine repeats the list at every call, and one notice for all of them. */
  function refuseForeign(hostId: string, machine: Machine, hash: string, ip?: string) {
    const record = credentials.get(hash)
    // One that lives only here was of a host until a moment ago, and the call may have left before the host forgot it.
    if (machine.foreign.has(hash) || (record?.kind === 'device' && record.machine === undefined)) return
    machine.foreign.add(hash)
    write({ user: null, ip: ip ?? null, machine: hostId, action: 'host devices', result: 'denied', detail: 'A máquina apresentou como seu um acesso que não nasceu nela, e ele foi ignorado.' })
    if (machine.foreign.size === 1) tellAdmins({ title: { text: 'Máquina apresentou um acesso que não é dela' }, body: { text: 'O OTG ignorou o que {{machine}} mandou. Se você não mudou o código dela, confira o que roda lá e gere outra credencial.', params: { machine: nameOf(machine) } }, hash: '#/ajustes/registro' })
  }

  function hostHello(hostId: string, machine: Machine, body: Data, ip?: string) {
    if (!Array.isArray(body.devices) || body.devices.length > MAX_DEVICES || body.devices.some(hash => typeof hash !== 'string' || !HASH.test(hash))) {
      throw new HttpError(400, 'Lista de dispositivos inválida.')
    }
    const made = (given: Iterable<string>) => [...given].filter(hash => { const mine = bornIn(hostId, hash); if (!mine) refuseForeign(hostId, machine, hash, ip); return mine })
    const list = made(body.devices), pending = new Set(made(hashes((Array.isArray(body.pendingDevices) ? body.pendingDevices : []).slice(0, MAX_DEVICES))))
    for (const hash of list) credentials.settle(hash, hostId)
    const changed = list.length !== machine.devices.size || list.some((hash: string) => !machine.devices.has(hash))
    // One paired on the local network is only heard of here.
    const news = machine.listed ? [...list, ...pending].filter(hash => !machine.devices.has(hash) && !machine.pending.has(hash) && !credentials.get(hash) && ![...machine.jobs.values()].some(job => job.born === hash)) : []
    for (const waits of [false, true]) if (news.some(hash => pending.has(hash) === waits)) tellPaired(machine, 'Um aparelho', waits)
    const first = !machine.listed, protocol = Number.isSafeInteger(body.protocol) ? body.protocol : 0, other = protocol !== machine.protocol
    const waiting = pending.size !== machine.pending.size || [...pending].some(hash => !machine.pending.has(hash)), before = machine.bootId
    Object.assign(machine, { devices: new Set(list), listed: true, pending, protocol }, Array.isArray(body.projects) ? { projects: projectsOf(body.projects) } : {})
    hear(machine, body)
    // The polls between two readings say nothing of it. One that brings a reading and cannot tell what runs, or tells it out of form, takes the last one away: silence is busy.
    if ('info' in body || 'work' in body) { const { work } = told({ work: body.work }); Object.assign(machine, { work, workAt: work && Date.now() }) }
    if (!protocol) Object.assign(machine, { info: undefined, metrics: undefined, alerts: undefined, bootId: undefined, cloud: undefined, work: undefined, workAt: undefined, projects: [] })
    if (changed || first) { saveDevices(); adoptAll(first ? undefined : directory?.owner()); dropOld(hostId, machine) }
    machine.terminals = new Set((Array.isArray(body.terminals) ? body.terminals : []).filter((hash: unknown) => typeof hash === 'string' && machine.devices.has(hash)))
    arrived(hostId, machine, body.name)
    // The first time it says which start it is of is not news of a restart.
    const fresh = Boolean(before && machine.bootId && machine.bootId !== before)
    if (other || waiting || fresh) saveRecords()
    if (changed || other) recheck()
    dropForeign(hostId, machine)
    tellEach(pollListeners, 'Poll', hostId, fresh)
  }

  /** The new credential of a machine opens as soon as it is given out; the one before it, until the machine calls with the new one. */
  function authentic(token: string, machine: Machine) {
    const { id: key, hash, previous } = machine.entry
    if (tokenMatches(token, hash)) { if (previous) registry.confirm(key); return true }
    return Boolean(previous) && tokenMatches(token, previous)
  }

  async function hostCall(hostId: string, action: string, request: Request): Promise<Reply> {
    const { method, token, body } = request, now = Date.now(), machine = machines.get(hostId)
    if (!machine) throw new HttpError(401, action === 'enroll' ? 'Código de ativação inválido ou expirado.' : 'Credencial de máquina inválida.')
    if (action === 'enroll') {
      if (method !== 'POST') throw unknownRoute()
      const minute = Math.floor(now / 60_000)
      if (minute !== machine.enrollRedeemMinute) {
        machine.enrollRedeemMinute = minute
        machine.enrollRedeemAttempts = 0
      }
      if (++machine.enrollRedeemAttempts > 10) {
        throw new HttpError(429, 'Muitas tentativas de ativação. Aguarde um minuto.')
      }
      const code = body?.code
      if (
        typeof code !== 'string' ||
        code.length < 16 ||
        code.length > 128 ||
        !machine.enrollment ||
        now > machine.enrollment.expiresAt ||
        !tokenMatches(code, machine.enrollment.hash)
      ) {
        throw new HttpError(401, 'Código de ativação inválido ou expirado.')
      }
      machine.enrollment = undefined
      const newToken = secret(), newHash = digest(newToken)
      const persisted = await registry.rotate(hostId, newHash)
      write({ user: null, ip: request.ip ?? null, machine: hostId, action: 'host enroll', result: 'ok' })
      return reply({ ok: true, hostId, token: newToken, hash: newHash, persisted })
    }
    if (method !== 'POST' || !authentic(token, machine)) throw new HttpError(401, 'Credencial de máquina inválida.')
    if (action.startsWith('kanban/')) {
      const cards = board()
      if (!cards) throw new HttpError(503, 'O Kanban ainda não foi configurado no intermediador.')
      return cards.handleHost(hostId, request)
    }
    if (Object.hasOwn(joined.host, action)) return joined.host[action]!(hostId, object(body))
    if (action === 'poll') {
      hostHello(hostId, machine, object(body), request.ip)
      return poll(machine, object(body), request.signal)
    }
    if (action === 'events') {
      const data = object(body)
      const epoch = id(data.epoch, 'Época')
      const items = (Array.isArray(data.items) ? data.items : []) as Item[]
      if (items.length > 1000 || items.some(item => !Number.isSafeInteger(item?.seq) || typeof item.type !== 'string')) throw new HttpError(400, 'Eventos inválidos.')
      const { hub } = machine
      // A gap or a new process means clients must read the state again.
      if (hub.epoch !== epoch || (items.length && items[0].seq > hub.seq + 1)) hub.restart(epoch, items.length ? items[0].seq - 1 : Number(data.seq) || 0)
      for (const item of items) {
        if (item.type === 'machine') Object.assign(item, { machine: factsOf((item as Data).machine ?? {}) })
        // A batch sent again rings nothing: only new items count.
        if (!hub.accept(item)) continue
        // Whoever opens the console now reads what the ones already in it were told, and not what the last poll brought up to 30 s ago.
        if (item.type === 'machine.alerts') hear(machine, { alerts: (item as Data).alerts })
        else if (item.type === 'machine') hear(machine, { info: (item as Data).machine })
        else if (item.type === 'session' && item.session) {
          sessionNotice(hostId, machine, item.session, (item as Data).scope)
          if (typeof item.session.id === 'string') tellEach(talkListeners, 'Conversa', hostId, item.session.id, item.session, (item as Data).scope)
        } else if (item.type === 'session.removed') {
          push?.cancel(`session:${hostId}:${item.id}`)
          tellEach(talkListeners, 'Conversa', hostId, String(item.id), null)
        } else if (item.type === 'devices' && item.ended) deviceEnded(hostId, item.ended)
      }
      // They have no number and are not kept: whoever is watching now gets the last ones.
      for (const event of (Array.isArray(data.live) ? data.live : []).slice(-5)) if (event?.type === 'machine.live' && event.metrics) {
        machine.metrics = told({ metrics: event.metrics }).metrics ?? machine.metrics
        hub.live(event)
      }
      return reply({ seq: hub.seq, live: machine.watchers > 0 })
    }
    if (action === 'result') {
      const data = object(body)
      const result = object(data.result)
      const allowed = Number.isInteger(result.status) && result.status >= 200 && result.status <= 599
      if (!allowed) throw new HttpError(400, 'Resposta inválida.')
      const job = machine.jobs.get(id(data.id))
      const content = object(result.body)
      if (job && result.status >= 200 && result.status < 300) devicesChanged(hostId, machine, job, content)
      job?.finish(reply(content, result.status))
      return reply({ ok: true })
    }
    throw unknownRoute()
  }

  /** A period of a device by adb that nobody turned off: no request would tell the log when it ended. What the machine says is cut, and only the reasons known here are written. */
  function deviceEnded(hostId: string, { device, name, by, at, why }: Data) {
    const detail = new Map([['time', 'Acabou o prazo.'], ['access', 'Quem ligou perdeu o acesso.'], ['lock', 'A trava da máquina foi fechada.']]).get(why), said = (value: unknown) => typeof value === 'string' ? value.slice(0, 100) : ''
    if (detail) write({ user: null, ip: null, machine: hostId, action: 'devices/adb end', target: said(device), params: { device: said(device), name: said(name), user: said(by?.name), ...(Number.isSafeInteger(at) ? { at } : {}) }, result: 'ok', detail })
  }

  /** What an answer of the host changes in the list of devices. Kept at once: the next poll brings the same list and would not look like news. */
  function devicesChanged(hostId: string, machine: Machine, { request, who, born, at }: Job, content: Data) {
    const { path, body } = request, { size } = machine.devices, owner = directory?.owner(), creates = path === '/v1/devices' && body?.action === 'create'
    const name = String(body?.name ?? (creates ? 'Aparelho' : 'Aparelho pareado')).slice(0, 100)
    if (born) {
      // The next call of the machine may list it before this answer comes, and then it was taken for one of the machine.
      const listed = credentials.get(born)
      if (content.id === born && (!listed || (listed.paired && bornIn(hostId, born)))) {
        machine.devices.add(born)
        credentials.addDevice(born, { user: who?.account?.id ?? null, name, machine: hostId, everywhere: true })
      }
    } else if ((creates || path === '/v1/pair') && typeof content.token === 'string') {
      // The machine chose this token, so it only counts when it is nobody's yet, and what it opens is that machine. One listed since the request left is this same one.
      const hash = digest(content.token), listed = credentials.get(hash), free = bornIn(hostId, hash) && (!listed || (listed.paired === true && listed.createdAt >= at))
      if (free && content.pending === true && !creates) {
        machine.pending.add(hash)
        note(names, hash, name)
        saveRecords()
      } else if (free) {
        machine.devices.add(hash)
        if (creates || owner) addPaired(hash, hostId, (creates ? who?.account : owner)?.id ?? null, name, request.ip)
      }
    }
    const device = String(body?.device ?? '')
    if (path === '/v1/devices' && body?.action === 'approve' && HASH.test(device) && bornIn(hostId, device)) {
      machine.devices.add(device)
      // It acts for whoever let it in, and not for the first administrator, who said nothing. One that already is of somebody stays theirs.
      if (who?.account && !credentials.get(device)) addPaired(device, hostId, who.account.id, names.get(device))
      names.delete(device)
      letIn.delete(device)
      if (machine.pending.delete(device)) saveRecords()
    }
    const ended = path === '/v1/devices' && body?.action === 'revoke' ? device : path === '/v1/revoke' && who ? who.hash : undefined
    if (ended && machine.pending.delete(ended)) { names.delete(ended); saveRecords() }
    if (ended && machine.devices.delete(ended) && !devicesOf(ended).length) forget(ended)
    if (machine.devices.size !== size) { saveDevices(); recheck() }
  }

  // ---------- people ----------

  /** The same answer for a wrong credential, a machine that does not exist and a machine that is off: a stranger learns nothing. */
  const denied = (token: string) => new HttpError(401, token && credentials.get(digest(token)) ? 'Sessão expirada. Entre de novo.' : 'Dispositivo não pareado.')
  const stranger = (token: string) => {
    if (token && credentials.get(digest(token))) return denied(token)
    // Not a 401: the apps would take it as a login that ended.
    return token && [...machines.values()].some(machine => machine.pending.has(digest(token))) ? new HttpError(403, PENDING, { pending: true }) : new HttpError(401, 'Entre com a senha do console.')
  }

  function identify(request: Pick<Request, 'token' | 'ip'>): Identity | undefined {
    const who = people.identify(request.token, request.ip)
    if (who) credentials.use(who.hash, request.ip)
    return who
  }
  /** While somebody watches, the login is in use. */
  const stillHere = (token: string, more: (who: Identity) => boolean = () => true) => () => { try { const who = identify({ token }); return Boolean(who) && more(who!) } catch { return false } }

  /** A machine out of reach does not exist. One that does not check people is only of the administrators. */
  function reachOf(who: Identity, hostId: string): Principal | null {
    const machine = machines.get(hostId)
    if (!machine || (machine.protocol < PROTOCOL && !people.administrator(who))) return null
    return people.on(who, hostId)
  }

  function confirmed(who: Identity, rule: Rule, released = false): boolean {
    if (released) return true
    const state = credentials.confirmation(who.hash)
    if (rule.elevate === 'fresh') return state.fresh
    if (state.hour) credentials.slide(who.hash)
    return state.hour
  }

  const stateOf = (machine: Machine, now = Date.now()) => isOnline(machine, now) ? 'online' as const : machine.seen ? 'offline' as const : 'waiting' as const
  const seenBy = (who: Identity) => [...machines].flatMap(([key, machine]) => { const principal = reachOf(who, key); return principal ? [{ key, machine, principal }] : [] })
  function machinesFor(who: Identity): MachineView[] {
    const now = Date.now()
    return seenBy(who).map(({ key, machine, principal }) => {
      const { entry, info, metrics, alerts, seen } = machine, described = describe(key, principal)
      // What is of the account is not of a device paired with a code, whatever its owner may do.
      const can = who.paired ? principal.can.filter(item => !['users.manage', 'audit.view'].includes(item)) : principal.can
      const icon = entry.icon ?? info?.icon
      const base = { id: key, name: nameOf(machine), role: roleOf(machine), ...(icon ? { icon } : {}), state: stateOf(machine, now), seenAt: seen || null, can }
      if (!principal.can.includes('machines.view')) return { ...described, ...base }
      return { ...info, ...described, ...(entry.parent ? { parent: entry.parent } : {}), ...base, ...(metrics ? { metrics } : {}), ...(alerts ? { alerts: alertsFor(principal, alerts, pathOf(machine)) } : {}) }
    })
  }

  /** What the modules know about a machine besides what it says of itself, already cut for this person. It never stands over who the machine is. */
  function describe(machine: string, who: Principal): Partial<MachineView> {
    const found: Partial<MachineView> = {}
    for (const module of modules) if (module.describe) try { Object.assign(found, module.describe(machine, who)) } catch (error) { console.error('Máquina:', error instanceof Error ? error.name : 'erro desconhecido') }
    return found
  }

  function userOf({ account, paired }: Identity): User {
    return account ? viewOf(account, paired) : { ...LOCAL_USER, email: null, role: 'admin', language: 'pt-BR', groups: [], grants: [], state: 'active', secondFactor: false }
  }
  function viewOf(account: NonNullable<Identity['account']>, paired = false): User {
    const { id, name, email, role, language, state } = account
    return { id, name, email: paired ? null : email, role, language, state, secondFactor: account.totp !== null, groups: directory!.groups().filter(group => group.members.includes(id)).map(group => group.id), grants: directory!.grantsOf(id) }
  }

  function signedIn(account: Identity['account'], request: Request): Reply {
    const token = credentials.signIn(account?.id ?? null, { ip: request.ip })
    return { ...entered(people.identify(token)!, token), ...(request.page ? { keep: token } : {}) }
  }
  function entered(who: Identity, token: string): Reply {
    const { id, name, role, language } = userOf(who), now = Date.now()
    return reply({ token, user: { id, name, role, language }, machines: seenBy(who).map(({ key, machine }) => {
      const online = isOnline(machine, now), name = nameOf(machine)
      return { id: key, online, ...(name !== key ? { name } : {}), ...(machine.seen && !online ? { since: machine.seen } : {}) }
    }) })
  }

  // ---------- what the relay answers itself ----------

  const own: Record<string, (call: RelayCall) => Reply | Promise<Reply>> = {
    'GET access': () => {
      if (directory?.pending()) return reply({ passwordLogin: false, protocol: PROTOCOL, accounts: true, setup: true })
      const accounts = directory?.known() === true, alone = !accounts || directory!.active().some(user => user.legacy && !user.totp)
      // Whether the screen asks for the e-mail: the first administrator still enters with the password alone, and with nobody else there is nothing to tell apart.
      return reply({ passwordLogin: Boolean(webPassword) || accounts, protocol: PROTOCOL, accounts, ...(accounts ? { email: !alone ? 'required' : severalPeople() || directory!.active()[0].email ? 'optional' : 'hidden' } : {}) })
    },
    async 'POST login'(call) {
      return signedIn(await signIn.login(call.body ?? {}, call.ip), call)
    },
    'POST logout': ({ who, kept }) => {
      if (credentials.get(who!.hash)) end(who!.hash)
      // Somebody else may have entered in another tab since: that login stays.
      return { ...reply({ ok: true }), ...(kept && digest(kept) === who!.hash ? { keep: '' } : {}) }
    },
    /** The page was loaded again: whoever had entered goes on, for as long as that login lasts. `end`: the page left while there was no connection. */
    'POST session': ({ kept, body, ip }) => {
      if (!kept) return reply({})
      const who = identify({ token: kept, ip }), leaving = body?.end === true
      if (who?.kind === 'web' && !leaving) return entered(who, kept)
      if (who?.kind === 'web') end(who.hash)
      return { ...reply(leaving ? {} : { expired: true }), keep: '' }
    },
    /** The app trades the password for this: it does not expire, is in the list of devices of the person and ends there. */
    'POST device': ({ who, body, ip, requestId }) => {
      const token = tokenFor(who!, '', requestId), hash = digest(token)
      credentials.addDevice(hash, { user: who!.account?.id ?? null, name: string(body?.name, 'Nome do aparelho', 100), ip })
      return reply({ token, id: hash }, 201)
    },
    async 'POST elevate'({ who, body }) {
      await signIn.confirm(who!, body?.password)
      return reply({ ok: true, ...credentials.confirm(who!.hash) })
    },
    'GET push': call => pushCall(call),
    'POST push': call => pushCall(call),
    'GET me': ({ who, can }) => reply({ user: userOf(who!), machines: machinesFor(who!), can, ...(who!.paired ? { limited: true as const } : {}), organization: directory?.organization() ?? null } satisfies Me as unknown as Data),
    'GET machines': ({ who }) => reply({ items: machinesFor(who!) }),
    'DELETE hosts/:id/enrollment': ({ params }) => {
      const target = machines.get(params.id)
      if (!target) throw new HttpError(404, 'Máquina indisponível.')
      target.enrollment = undefined
      return reply({ ok: true })
    },
    'POST hosts/:id/enrollment': call => reply(enrollment(call.params.id, call)),
  }
  /** The code that gives a machine its credential, or another one. The one it had works until the machine calls with the new one. */
  function enrollment(hostId: string, { who, origin }: Pick<RelayCall, 'who' | 'origin'>) {
    const target = machines.get(hostId), now = Date.now()
    if (!target) throw new HttpError(404, 'Máquina indisponível.')
    const minute = Math.floor(now / 60_000)
    if (minute !== target.enrollIssueMinute) {
      target.enrollIssueMinute = minute
      target.enrollIssueAttempts = 0
    }
    if (++target.enrollIssueAttempts > 10) {
      throw new HttpError(429, 'Muitos códigos gerados. Aguarde um minuto.')
    }
    const ttlSeconds = 600
    const code = randomBytes(24).toString('base64url')
    const expiresAt = now + ttlSeconds * 1000
    target.enrollment = { hash: digest(code), expiresAt }
    tellAdmins({ title: { text: 'Código de ativação criado' }, body: { text: '{{name}} criou um código para conectar {{machine}}.', params: { name: line(who)!.name, machine: nameOf(target) } }, hash: '#/' })
    return { hostId, code, expiresAt, ttlSeconds, ...(origin ? { command: `curl -fsSL ${origin}/instalar.sh | sh -s -- --relay ${origin} --host ${hostId}` } : {}) } satisfies Omit<Enrollment, 'command'>
  }
  function pushCall(call: RelayCall): Reply {
    if (!push) throw new HttpError(503, 'Avisos no navegador não estão configurados.')
    return push.handle(call, { user: call.who!.account?.id ?? null, credential: call.who!.hash })
  }

  async function relayCall(path: string, request: Request): Promise<Reply> {
    const { method, token, body } = request
    if (path.startsWith('kanban/')) return kanbanCall(path.slice(7).replace(/\/$/, ''), request)
    const match = matchRoute(RELAY_TABLE, method, path), rule = match?.rule as Rule | undefined
    const who = rule?.open ? undefined : identify(request)
    if (!who && !rule?.open) throw stranger(token)
    if (!match || !rule) throw unknownRoute()
    const work = () => {
      const can = who ? people.outside(who) : []
      let there: Pick<RelayCall, 'machine' | 'principal'> = {}
      if (who) {
        if (rule.account && who.paired) throw pairedOnly()
        if (rule.machine) {
          // What the person may do in this machine, and not what the role gives somewhere else.
          const principal = reachOf(who, match.params.id)
          if (!principal) throw new HttpError(404, 'Máquina indisponível.')
          there = { machine: match.params.id, principal }
        }
        requireCapability(there.principal ?? { can }, rule.can)
        if (rule.elevate && !confirmed(who, rule)) throw needsPassword(rule)
      }
      const handler = own[match.key] ?? joined.routes[match.key]
      return handler ? inRoute(() => handler({ ...request, params: match.params, who, can, ...there })) : outdated(NOT_HERE)
    }
    if (!rule.audit) return work()
    // Reading an invite and showing the key of the second factor change nothing, so only a refusal is worth a line.
    const asks = (match.key === 'POST invite' && body?.password === undefined) || (match.key === 'POST me/totp' && body?.step === 'begin')
    // What a stranger typed in place of the e-mail may be a password, so only one that exists is written.
    const email = typeof body?.email === 'string' && (who || directory?.byEmail(body.email)) ? body.email.slice(0, 254) : undefined
    const made = match.key === 'POST machines' ? body?.id : match.key === 'POST groups' ? body?.name : undefined
    // The name, because the line has to be read after the person or the group is gone. The id goes with the parameters.
    const id = match.params.id, named = id === undefined ? undefined : path.startsWith('users/') ? directory?.user(id)?.name : path.startsWith('groups/') ? directory?.groups().find(item => item.id === id)?.name : undefined
    const target = named ?? id ?? email ?? (typeof made === 'string' ? made.slice(0, 128) : undefined)
    return audited({ user: line(who), ip: request.ip ?? null, machine: match.key === 'POST machines' ? target ?? null : match.key.includes('hosts/') || match.key.includes('machines/') ? match.params.id : null, action: actionOf(match.key, rule, body), target, params: named ? { ...auditParams(body), id } : auditParams(body) }, work, asks)
  }

  // ---------- the board ----------

  /** What this credential may do on the board. A device paired with a code stays inside its own machines; a person, inside the machines that are wholly theirs. */
  function boardScope(who: Identity): Scope {
    const locked = (host: string) => machines.get(host)?.info?.features?.ops?.reason === LOCKED_HERE
    const hour = () => credentials.confirmation(who.hash).hour, released = (host: string) => releasedIn(host, who.hash)
    if (!people.administrator(who)) return {
      locked, whole: host => reachOf(who, host)?.projects === '*',
      sees({ host, path }) {
        const principal = reachOf(who, host), machine = machines.get(host)
        // The board knows a project by its folder, and the machine, by an id.
        const project = (list: ProjectRef[]) => list.find(item => item.path === path)?.id, granted = directory!.reach(who.account!.id, host)?.projects
        return Boolean(principal) && reaches(principal!, { project: project(machine!.projects) ?? (Array.isArray(granted) ? project(granted) : undefined) ?? null, path })
      },
      commands: host => hour() && reachOf(who, host)?.can.includes('terminal.open') === true,
      mark: card => authors.of(card.id) === who.account!.id ? { ...card, mine: true } : card,
    }
    if (who.paired) { const own = (host: string) => devicesOf(who.hash).includes(host); return { locked, whole: own, sees: ({ host }) => own(host), commands: host => hour() || released(host) } }
    return { locked, commands: host => hour() || released(host) }
  }

  async function kanbanCall(path: string, request: Request): Promise<Reply> {
    const who = identify(request)
    if (!who) throw stranger(request.token)
    const match = matchRoute(KANBAN_ROUTES, request.method, path), rule = match?.rule as Rule | undefined
    if (!match || !rule) throw unknownRoute()
    const work = async () => {
      const can = people.outside(who)
      requireCapability({ can }, rule.can)
      if (rule.elevate && !confirmed(who, rule)) throw needsPassword(rule)
      const cards = board(), allowed = stillHere(request.token)
      if (who.account) await authors.ready()
      const answer = await kanbanRequest(cards && scopeKanban(cards, boardScope(who)), { ...request, body: boardBody(match.key, request.body, can, who) }, allowed, watch(who, allowed))
      if (match.key === 'GET board' && who.paired && answer.status === 200) return { ...answer, body: { ...answer.body, limited: true } }
      if (match.key !== 'POST cards' || answer.status !== 201 || !who.account) return answer
      authors.add(answer.body.card?.id, who.account.id)
      return people.administrator(who) ? answer : { ...answer, body: { ...answer.body, card: { ...answer.body.card, mine: true } } }
    }
    return rule.audit ? audited({ user: line(who), ip: request.ip ?? null, machine: null, action: actionOf(match.key, rule, request.body).replace(/^(\w+ )?/, '$1kanban/'), target: match.params.id, params: auditParams(request.body) }, work) : work()
  }
  /** Nobody starts an agent through the board without the permission for it. */
  function boardBody(key: string, body: Data | undefined, can: readonly Capability[], who: Identity): Data | undefined {
    if (!body) return body
    if (key === 'POST cards' && !can.includes('cards.manage')) return { ...body, column: 'ideas' }
    if (key !== 'POST cards/:id/comment') return body
    const quiet = body.toSession && who.account && !ROLES[who.account.role].can.includes('sessions.write') ? { toSession: false } : {}
    // The board only knows "the user", so with several people the name goes in the text.
    return { ...body, ...quiet, ...(who.account && !who.paired && severalPeople() && typeof body.text === 'string' && body.text.trim() ? { text: who.account.name + ': ' + body.text } : {}) }
  }

  // ---------- requests to a machine ----------

  /** Which operation each plan of each machine is of, learned from the answers, so "run" is refused here with the permission of that operation. */
  const plans = new Map<string, string>()

  /** The name of a credential in one machine: it opens nothing in another, nor here. */
  const hereAs = (hostId: string, token: string) => digest(hostId + ':' + token)
  const nursery = randomBytes(32)
  /** The same request sent again, because the answer was lost, gets the same token. */
  const tokenFor = (who: Identity, hostId: string, requestId: string | undefined) => requestId ? createHmac('sha256', nursery).update([who.hash, hostId, requestId].join(':')).digest('base64url') : secret()

  /** The host only keeps devices of administrators. The ones of everybody else live here, and only come through here: with `direct` null the app does not show it to a machine. */
  function ownDevices(who: Identity, method: string, body: Data): Reply {
    const user = who.account!.id
    if (method === 'GET') return reply({ items: credentials.list().filter(([, item]) => item.kind === 'device' && item.user === user).map(([hash, { name }]) => ({ id: hash, name, terminal: false })) })
    if (body.action === 'create') {
      // An app of version 0.3.1 would send it straight to the machine, in the same network, and it opens every one this person reaches.
      if (body.direct !== true) throw new HttpError(409, 'Atualize o aplicativo deste aparelho para entrar com esta conta.')
      const token = secret(), hash = digest(token)
      credentials.addDevice(hash, { user, name: string(body.name, 'Nome do aparelho', 100), ip: who.ip })
      return reply({ token, id: hash, direct: null }, 201)
    }
    const record = credentials.get(String(body.device))
    if (body.action !== 'revoke' || record?.kind !== 'device' || record.user !== user) throw new HttpError(404, 'Aparelho não encontrado.')
    forget(String(body.device))
    return reply({ ok: true })
  }

  async function pair(machine: Machine | undefined, hostId: string, request: Request): Promise<Reply> {
    if (!machine || !isOnline(machine)) throw new HttpError(503, 'Esta máquina está fora do ar.', { offline: true })
    const { body } = request
    if (typeof body?.code !== 'string' || !/^[0-9a-f]{12}$/i.test(body.code)) throw new HttpError(400, 'Código de pareamento inválido.')
    const minute = Math.floor(Date.now() / 60_000)
    if (minute !== machine.pairingMinute) {
      machine.pairingMinute = minute
      machine.pairingAttempts = 0
    }
    if (++machine.pairingAttempts > 20) throw new HttpError(429, 'Muitas tentativas de pareamento. Aguarde um minuto.')
    // An older host would open everything at once, without waiting for anybody.
    if (severalPeople() && machine.protocol < PROTOCOL) return outdated('Para parear por código com mais de uma conta, atualize o OTG desta máquina.')
    const name = typeof body.name === 'string' ? body.name.slice(0, 100) : 'Aparelho'
    return audited({ user: null, ip: request.ip ?? null, machine: hostId, action: 'pair', target: name }, async () => {
      const answer = await send(machine, 'pair', { method: 'POST', path: '/v1/pair', token: '', body, query: request.query, requestId: request.requestId, elevated: false, webLogin: false, ...(request.ip ? { ip: request.ip } : {}) })
      if (answer.status < 300) tellPaired(machine, name, answer.body.pending === true)
      return answer
    })
  }

  async function clientCall(hostId: string, path: string, request: Request): Promise<Reply> {
    const { method, token, body } = request, machine = machines.get(hostId)
    if (method === 'POST' && path === 'pair') return pair(machine, hostId, request)
    const who = identify(request)
    if (!who) {
      if (machine?.pending.has(digest(token))) throw new HttpError(403, PENDING, { pending: true })
      // Without the list of a machine that never called, nobody can say that this device was removed: the apps would forget the machine.
      if (machine && token && !machine.listed && !credentials.get(digest(token))) throw new HttpError(503, 'Esta máquina está fora do ar.', { offline: true })
      throw denied(token)
    }
    const match = matchRoute(HOST_ROUTES, method, path), rule = match && ruleFor(match.rule, body)
    if (!match || !rule) throw unknownRoute()
    const { key, params } = match
    const op = key === 'POST ops' ? body?.action === 'plan' ? body.op : plans.get(hostId + ' ' + String(body?.plan)) : undefined
    const work = async (): Promise<Reply> => {
      if (rule.account && who.paired) throw pairedOnly()
      const principal = reachOf(who, hostId)
      if (!machine || !principal) throw new HttpError(404, 'Máquina indisponível.')
      requireCapability(principal, rule.can)
      const operation = operationRule(op)
      if (key === 'POST ops' && body?.action === 'plan' && !operation) throw unknownRoute()
      if (operation) requireCapability(principal, operation.can)
      const released = key === 'POST terminal' && releasedIn(hostId, who.hash)
      // The list with what waits for an approval comes from the machine, and approving makes a credential. One that already exists only passes when it is of who asks, for a request sent twice.
      const asked = key === 'POST devices' && body?.action === 'approve' ? credentials.get(String(body.device)) : undefined
      if (key === 'POST devices' && body?.action === 'approve' && (!bornIn(hostId, String(body.device)) || (asked && !(asked.paired && asked.user === (who.account?.id ?? null))))) throw new HttpError(404, 'Aparelho não encontrado.')
      if (key.endsWith(' devices') && !people.administrator(who)) {
        if (!confirmed(who, rule)) throw needsPassword(rule)
        return ownDevices(who, method, body ?? {})
      }
      // A device that lives only here ends here, and so does the one of another machine, which this one does not know.
      if (key === 'POST revoke' && credentials.get(who.hash)?.kind === 'device' && (!devicesOf(who.hash).length || !bornIn(hostId, who.hash))) { end(who.hash); return reply({ ok: true }) }
      // Boards belong to the GitHub account, so the relay answers them itself, whichever machine is selected and even when it is offline.
      // Issues carry a project and still go to the machine that owns the repository folders.
      if (key === 'POST github' && principal.projects !== '*' && (accountBoard(body) || body?.project === undefined)) throw new HttpError(404, accountBoard(body) ? BOARD_NEEDS_ALL : 'Escolha um projeto.')
      if (github && key === 'POST github' && body?.project === undefined) return reply(await github(object(body)))
      if (!isOnline(machine)) throw offline(machine)
      if (rule.elevate && !confirmed(who, rule, released)) throw needsPassword(rule)
      if (rule.since && machine.protocol < rule.since) return outdated()
      if (rule.feature && machine.info?.features?.[rule.feature]?.reason === OLDER_HERE) return outdated()
      // It keeps the whole machine quiet for longer, also without the relay. Only who called the provider can say it, and that goes by ask().
      if (key === 'POST machine' && body?.action === 'prepare-stop' && body.sent !== undefined) throw new HttpError(403, 'Só o próprio OTG avisa que o provedor já foi chamado.')
      if (key === 'GET events') return events(hostId, machine, who, request)
      if (acts(key, body)) acted.set(hostId, Date.now())
      // The mark of production is kept here, so it only leaves here: with the name the person sees and a password typed now.
      const role = key === 'POST machine' && body?.action === 'configure' ? body.role : undefined, leaves = role !== undefined && role !== 'deploy' && roleOf(machine) === 'deploy'
      if (leaves) leavingDeploy({ name: nameOf(machine), role: 'deploy' }, body!, () => credentials.confirmation(who.hash).fresh)
      const creates = key === 'POST devices' && body?.action === 'create'
      // Whoever has the password gets a device that opens every machine they reach, so its token is made here and the machine only learns what to recognize it
      // by. The app says with `direct` that it calls the machine by that name in the same network. One of version 0.3.1 does not say it, and would hand the token
      // itself to the machine. A host of that version only knows how to make its own. In both cases, as when a confined device asks, the machine makes one that
      // opens only it.
      const made = creates && !who.paired && body.direct === true && machine.protocol >= PROTOCOL ? tokenFor(who, hostId, request.requestId) : undefined, born = made && digest(made)
      // The machine checks again, and it only knows the name it gives itself.
      const sent = creates ? { action: 'create', name: body.name, ...(made ? { hash: born, alias: digest(hereAs(hostId, made)) } : {}) } : leaves && machine.info?.name ? { ...body, confirm: machine.info.name } : body
      // The request that ends a device is of the relay to answer: from here on it opens nothing, whatever the machine says.
      const ending = key === 'POST revoke' ? who.hash : key === 'POST devices' && body?.action === 'revoke' ? String(body.device) : undefined
      if (key === 'POST devices' && body?.action === 'approve' && who.account) note(letIn, String(body.device), who.account.id)
      if (ending && credentials.get(ending)?.kind === 'device' && bornIn(hostId, ending)) { credentials.end(ending); push?.forget?.(ending); recheck() }
      const next = (extras?: Pick<JobExtras, 'channel'>) => {
        // Only what the machine made goes as it is: it already has it. Anything else opens more than this machine, so it goes by a name that is worth only there.
        const its = who.paired === true && machine.devices.has(who.hash) && bornIn(hostId, who.hash)
        return spoken(hostId, principal, { method, path: '/v1/' + path, body }, send(machine, who.hash, { method, path: '/v1/' + path, body: sent, query: request.query, requestId: born && request.requestId ? digest(request.requestId + ':' + born) : request.requestId, elevated: credentials.confirmation(who.hash).hour, webLogin: !its,
          token: its ? token : hereAs(hostId, token), ...extrasFor(machine, principal, extras) }, who, born))
      }
      const through = joined.through[key]
      let answer = await (through ? inRoute(() => through({ ...request, params, who, can: principal.can, machine: hostId, principal }, next)) : next())
      // Everybody reads the name given on the panel. The machine only knows the one of its own configuration, which does not change with it.
      if (['GET inventory', 'GET machine'].includes(key) && answer.status === 200 && machine.entry.name !== undefined && answer.body.machine) answer = { ...answer, body: { ...answer.body, machine: { ...answer.body.machine, name: machine.entry.name } } }
      if (answer.status === 200 && ['GET inventory', 'GET machine'].includes(key) && answer.body.machine) answer = { ...answer, body: { ...answer.body, machine: completed(answer.body.machine) } }
      if (leaves && answer.status === 200) {
        machine.production = false
        keepMark(machine)
        // What it said before the change does not bring the mark back.
        hear(machine, { info: answer.body.machine })
        saveRecords()
      }
      // A host up to 0.3.1 says 401 when GitHub or the DNS provider refuses its key, and the console would take that as the end of the login.
      if (answer.status === 401 && ['github', 'dns'].includes(path)) answer = { ...answer, status: 409 }
      if (creates && answer.status < 300) {
        if (made && answer.body.id !== born) throw new HttpError(502, 'A máquina não confirmou o aparelho novo. Tente de novo.')
        answer = { ...answer, body: made ? { token: made, id: born, machine: answer.body.machine, direct: hereAs(hostId, made) } : { ...answer.body, limited: true } }
      }
      if (operation && body?.action === 'plan' && answer.status === 200 && typeof answer.body.id === 'string') {
        plans.set(hostId + ' ' + answer.body.id, String(op))
        if (plans.size > 500) plans.delete(plans.keys().next().value!)
      }
      return answer
    }
    if (!rule.audit) return work()
    const target = params.id ?? [key === 'POST settings' ? body?.key : undefined, body?.device, body?.project, body?.session, body?.id].find(value => typeof value === 'string')?.slice(0, 200)
    return audited({ user: line(who), ip: request.ip ?? null, machine: hostId, action: actionOf(key, match.rule, body, op), target, params: auditParams(body) }, work)
  }

  function events(hostId: string, machine: Machine, who: Identity, { token, query }: Request): Reply {
    const allowed = stillHere(token, now => machines.get(hostId) === machine && Boolean(reachOf(now, hostId)))
    let counted = false
    const change = () => {
      machine.watchers += counted ? -1 : 1
      counted = true
      // Tell the machine right away that someone is watching, instead of on its next poll.
      if (machine.watchers === 1) machine.waiting?.()
    }
    return eventStream(machine.hub, query, allowed, change, item => {
      const principal = reachOf(who, hostId)
      if (!principal || (String(item.type).startsWith('terminal') && !credentials.confirmation(who.hash).hour && !releasedIn(hostId, who.hash))) return false
      return eventFor(principal, item, { v3: knows(query, item), pathOf: pathOf(machine) }) ?? false
    }, watch(who, allowed, hostId))
  }

  // ---------- the way in ----------

  /** Whoever has no credential only needs to send a password or a code; only an authenticated machine may send large bodies (inventories and transcripts). */
  const bodyLimit = (method: string, path: string, token: string) => {
    const host = /^\/host\/([a-z0-9._-]+)\/(.+)$/i.exec(path)
    if (host) {
      const machine = machines.get(host[1])
      if (!machine || !(tokenMatches(token, machine.entry.hash) || tokenMatches(token, machine.entry.previous))) return STRANGER_LIMIT
      return method === 'POST' && /^(?:result|events|kanban\/[a-z-]+)$/i.test(host[2]) ? 8 * 1024 * 1024 : undefined
    }
    let who: Identity | undefined
    try { who = people.identify(token) } catch { /* The accounts are out: only a small body goes in. */ }
    if (!who) return STRANGER_LIMIT
    const upload = /^\/pc\/([a-z0-9._-]+)\/v1\/uploads\/[a-f0-9-]{36}\/part$/i.exec(path)
    if (upload && reachOf(who, upload[1])) return 2 * 1024 * 1024
    const spoken = method === 'POST' && /^\/pc\/([a-z0-9._-]+)\/v1\/voice$/i.exec(path)
    if (spoken && reachOf(who, spoken[1])) return SPOKEN_LIMIT
    // An image of up to 1.5 MB as base64, sent by the owner to a card.
    return method === 'POST' && /^\/v1\/kanban\/cards\/[a-f0-9-]{36}\/evidence$/i.test(path) ? 2.5 * 1024 * 1024 : undefined
  }

  let looked = 0
  const handler = async (request: Request): Promise<Reply> => {
    const { method, path } = request
    if (method === 'GET' && path === '/health') return reply({ ok: true })
    // The installer activates the first account from its own process.
    if (directory?.pending() && directory.writable() && Date.now() - looked > 2000) { looked = Date.now(); await directory.refresh().catch(() => {}) }
    // Not a 401: the apps that were paired before would forget their machines.
    if (directory?.pending() && !path.startsWith('/host/') && !['GET /v1/access', 'POST /v1/setup'].includes(method + ' ' + path)) throw new HttpError(503, 'Ative a conta do administrador para começar a usar.', { setup: true })
    if (path.startsWith('/v1/')) return relayCall(path.slice(4), request)
    if (isStorage(path)) for (const module of modules) if (module.handle) return module.handle(request)
    const route = /^\/(host|pc)\/([a-z0-9._-]+)\/(.+)$/i.exec(path)
    if (route?.[1] === 'host') return hostCall(route[2], route[3], request)
    if (route?.[1] === 'pc' && route[3].startsWith('v1/')) return clientCall(route[2], route[3].slice(3), request)
    throw unknownRoute()
  }

  const context: RelayContext = {
    principal(token, machine) { const who = people.identify(token); return who ? reachOf(who, machine) : null },
    person(credential, machine) { const who = people.known(credential); return who ? reachOf(who, machine) : null },
    system(machine) {
      if (answering.getStore()?.open) throw new Error('Um pedido é feito em nome de quem pediu, nunca do próprio OTG.')
      if (!machines.has(machine)) throw new HttpError(404, 'Máquina indisponível.')
      return people.system()
    },
    standing(user, hostId) {
      if (directory?.blocked()) throw new HttpError(503, 'As contas não puderam ser lidas. Tente de novo em um minuto.')
      const account = user === LOCAL_OWNER ? directory?.owner() : directory?.user(user)
      // With accounts, only somebody who is still there and active. Without them there is only the owner.
      if (directory?.known() ? account?.state !== 'active' : user !== LOCAL_OWNER) return null
      const principal = reachOf({ hash: digest('link:' + user), kind: 'web', ...(account ? { account } : {}) }, hostId)
      return principal && { ...principal, can: principal.can.filter(item => item === 'sessions.view' || item === 'files.read') }
    },
    async ask(hostId, who, { method, path, body, query, requestId = randomUUID() }, extras) {
      const machine = machines.get(hostId)
      if (!machine) throw new HttpError(404, 'Máquina indisponível.')
      if (machine.protocol < PROTOCOL) return outdated()
      return spoken(hostId, who, { method, path, body }, send(machine, who.credential, { method, path, body, ...(query ? { query } : {}), requestId, elevated: credentials.confirmation(who.credential).hour, webLogin: true, token: digest(hostId + ':' + who.credential), ...extrasFor(machine, who, extras) }))
    },
    onAccessChange(listener) { accessListeners.add(listener); return () => { accessListeners.delete(listener) } },
    relist(id) { machines.get(id)?.hub.live({ type: 'machine.power' }) },
    onPoll(listener) { pollListeners.add(listener); return () => { pollListeners.delete(listener) } },
    told(id) {
      const machine = machines.get(id)
      if (!machine) return
      const { seen, protocol, bootId, cloud, work, workAt } = machine
      return { state: stateOf(machine), seenAt: seen || null, protocol, ...(bootId ? { bootId } : {}), ...(cloud ? { cloud } : {}), ...(work ? { work, workAt } : {}) }
    },
    async cards(machine) { return await board()?.cardsOf(machine) ?? [] },
    async waiting(machine) { return await board()?.waitingOf(machine) ?? [] },
    unattended: work => unattended.run(true, work),
    acted: machine => acted.get(machine),
    profile(id) { const machine = machines.get(id); return machine && { projects: machine.projects, ...(machine.info ? { info: machine.info } : {}), ...(machine.metrics ? { metrics: machine.metrics } : {}) } },
    onTalk(listener) { talkListeners.add(listener); return () => { talkListeners.delete(listener) } },
    onSpoken(listener) { spokenListeners.add(listener); return () => { spokenListeners.delete(listener) } },
    present(machine) {
      // What a person does in a terminal or in the desktop is told by the machine itself; here it is only something that is open.
      if (unattended.getStore()) return []
      const watching = [...streams].filter(stream => stream.machine === machine).map(({ who: { account } }) => account?.id ?? LOCAL_OWNER)
      return [...new Set([...watching, ...modules.flatMap(module => module.present?.(machine) ?? [])])].map(id => ({ id, name: directory?.user(id)?.name ?? LOCAL_USER.name }))
    },
    notify(users, { machine, can, anywhere, key = '', ...notice }) {
      // A button acts without the page being open, so it has to say on which machine.
      push?.notify({ ...notice, ...(notice.actions ? { machine } : {}), to: users === 'admins' ? { admins: true } : anywhere ? { people: users } : { machine, users, ...(can ? { can } : {}) } }, key)
    },
    audit: write, tellAdmins, directory, credentials, machines: registry, database, stateDir, secrets, apart, services: {},
    accounts: { signIn, cipher, attempt, enter: signedIn, end, endDevice, dropNotices, enrollment, view: viewOf, machines: machinesFor },
  }
  for (const create of [...relayModuleFactories, ...extra]) modules.push(create(context))
  const joined = joinRelayModules(modules)
  for (const key of Object.keys(joined.routes)) if (Object.hasOwn(own, key)) throw new Error('Rota com dois donos: ' + key)

  return Object.assign(handler, { bodyLimit, upgrade: Object.fromEntries(Object.entries(joined.upgrade).map(([path, handler]) => [path, inUpgrade(handler)])),
    /** What each module does before the port opens, such as its migrations. A failure stops the service instead of serving an old schema. */
    opening: modules.flatMap(module => module.open ? [() => module.open!()] : []),
    async close() { door.flush(); for (const module of modules) await module.close?.() } })
}

/** Measures, alerts and projects go with a poll at most this often. */
const INFO_MS = 30_000

export async function connectRelay(
  base: string,
  hostId: string,
  hostToken: string,
  handler: (request: Request) => Promise<Reply>,
  deviceHashes: () => string[],
  signal: AbortSignal,
  live?: { hub: EventHub; watch: (value: boolean) => void; terminals: () => string[]; name?: string; resync?: () => void
    /** What this machine tells of itself with a poll. */
    info?: () => PollInfo
    /** Hears each answer to a poll; an older relay leaves the fields out. */
    answered?: (answer: Partial<PollReply>) => void },
) {
  async function post(action: string, data: object): Promise<Data> {
    const response = await fetch(`${base}/host/${hostId}/${action}`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + hostToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.any([signal, AbortSignal.timeout(18_000)]),
    })
    if (!response.ok) throw new HttpError(response.status, 'Intermediador recusou a conexão.')
    return object(await response.json())
  }

  // Events go up in small batches. The relay answers with the last number it has, so a lost batch is sent again.
  // What happened before the first connection, such as a turn cut by a restart, goes up too.
  let confirmed = 0
  let sending = false
  let failures = 0
  // What the relay said in its last answer. Nothing stays locked: one that goes back to version 0.3.1 is treated as such on the next poll.
  let protocol = 0
  let passing: Data[] = []
  async function pushEvents() {
    if (!live || sending || signal.aborted) return
    sending = true
    try {
      while (!signal.aborted && confirmed < live.hub.seq) {
        const items = live.hub.since(confirmed, 300)
        if (!items?.length) {
          // The history no longer reaches the last confirmed event: skip it and tell the current state again.
          confirmed = live.hub.seq
          await post('events', { epoch: live.hub.epoch, seq: confirmed, items: [] })
          live.resync?.()
          continue
        }
        const answer = await post('events', { epoch: live.hub.epoch, items })
        confirmed = items.at(-1)!.seq
        failures = 0
        live.watch(answer.live === true)
      }
      // They have no number, and an older relay refuses the whole batch because of one such item.
      if (passing.length && protocol >= PROTOCOL && !signal.aborted) {
        const answer = await post('events', { epoch: live.hub.epoch, seq: confirmed, items: [], live: passing.splice(0) })
        live.watch(answer.live === true)
      }
    } catch (error) {
      // An older relay has no event route; the clients keep polling.
      failures = error instanceof HttpError && error.status === 404 ? 20 : failures + 1
    } finally { sending = false }
    if (confirmed < live.hub.seq || (passing.length && protocol >= PROTOCOL)) schedule(Math.min(15_000, 200 * 2 ** failures))
  }
  let timer: NodeJS.Timeout | undefined
  function schedule(ms = 25) {
    timer ??= setTimeout(() => { timer = undefined; void pushEvents() }, ms)
    timer.unref()
  }
  const unsubscribe = live?.hub.subscribe(() => schedule())
  // Only the last one matters: whoever is watching wants how the machine is now.
  const stopLive = live?.hub.onLive(event => { if (protocol >= PROTOCOL) { passing = [event]; schedule() } })

  let delay = 500
  let connected = false
  const { setTimeout: wait } = await import('node:timers/promises')
  const instance = randomUUID()
  const received: string[] = []

  async function answer(jobId: string, result: Reply) {
    for (let attempt = 0; attempt < 5 && !signal.aborted; attempt++) {
      try {
        await post('result', { id: jobId, result })
        return
      } catch (error) {
        if (error instanceof HttpError && error.status === 413) {
          result = reply({ error: 'A resposta da máquina ficou grande demais para o intermediador.' }, 502)
          continue
        }
        if (error instanceof HttpError && error.status < 500 && error.status !== 429) return
        await wait(400 * 2 ** attempt, undefined, { signal }).catch(() => {})
      }
    }
  }

  /** Who asks comes from the relay when it knows people. Without that, the request is not from anybody and is refused. */
  function ask(request: Request): Promise<Reply> {
    if (protocol >= PROTOCOL) {
      if (!request.principal && request.path !== '/v1/pair') return Promise.resolve(errorReply(new HttpError(403, 'O intermediador não disse de quem é o pedido.')))
      return handler(request)
    }
    const { principal: _principal, channel: _channel, at: _at, ...plain } = request
    return handler(plain)
  }

  let informed = 0
  function info(): Partial<PollInfo> {
    if (!live?.info) return { protocol: PROTOCOL }
    const whole = live.info(), now = Date.now()
    if (now - informed < INFO_MS) return { protocol: whole.protocol, pendingDevices: whole.pendingDevices }
    // Right after it opens the machine has not looked at everything yet, and until it says what runs the relay takes it as silent.
    informed = whole.work ? now : now - INFO_MS + 2000
    return whole
  }

  while (!signal.aborted) {
    try {
      const polled = await post('poll', { name: live?.name, devices: deviceHashes(), instance, received, terminals: live?.terminals() ?? [], ...info() })
      const { job } = polled
      protocol = Number(polled.protocol) || 0
      live?.answered?.(polled)
      if (typeof polled.live === 'boolean') live?.watch(polled.live)
      if (!connected) {
        console.log('PC conectado ao intermediador.')
        if (live && confirmed < live.hub.seq) schedule()
        else if (live) await post('events', { epoch: live.hub.epoch, seq: live.hub.seq, items: [] }).catch(() => {})
      }
      connected = true
      delay = 500
      if (job && !received.includes(job.id)) {
        received.push(job.id)
        if (received.length > 64) received.shift()
        // Answer jobs concurrently: a slow operation must not stall inventory or messages from other devices.
        void ask(job.request)
          .then(result => answer(job.id, result))
          .catch(() => {})
      }
    } catch (error) {
      if (signal.aborted) break
      if (connected || delay === 500) console.error('Intermediador indisponível:', error instanceof HttpError ? error.status : 'conexão')
      connected = false
      informed = 0
      await wait(delay + Math.random() * delay / 2, undefined, { signal }).catch(() => {})
      delay = Math.min(12_000, delay * 2)
    }
  }
  unsubscribe?.()
  stopLive?.()
  clearTimeout(timer)
}
