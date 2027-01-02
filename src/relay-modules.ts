import type { Pool } from 'pg'
import type { AuditEntry, Capability, Enrollment, JobExtras, Machine, PollInfo, Place, Principal, ProjectRef, Text, User } from '../shared/contract.ts'
import { HOST_ROUTES, RELAY_ROUTES } from '../shared/contract.ts'
import { FINANCE_ROUTES } from '../shared/finance.ts'
import { GITHUB_ROUTES } from '../shared/github.ts'
import { GUIDE_ROUTES } from '../shared/guide.ts'
import { POWER_ROUTES } from '../shared/power.ts'
import { SHARE_ROUTES } from '../shared/share.ts'
import { STORAGE_ROUTES } from '../shared/storage.ts'
import type { Attempts, Credentials } from './access/credentials.ts'
import type { Account, Directory } from './access/directory.ts'
import type { Machines } from './access/machines.ts'
import type { Identity } from './access/principal.ts'
import { accountsModule } from './access/routes.ts'
import type { SignIn } from './access/sign-in.ts'
import { channelModule } from './channel/index.ts'
import { cloudModule } from './cloud/index.ts'
import type { CloudService, CostService, HostingerCaller } from './cloud/service.ts'
import type { Data, Reply, Request } from './common.ts'
import { guideModule } from './guide/index.ts'
import { namesModule } from './names/index.ts'
import type { NamesService } from './names/service.ts'
import { powerModule } from './power/index.ts'
import type { PushNotice } from './push.ts'
import { shareModule } from './share/index.ts'
import { storageModule } from './storage/index.ts'
import { teamModule } from './team/relay.ts'
import type { Cipher, SecretBox } from './secret-box.ts'
import type { Upgrade } from './upgrade.ts'

/** Already checked against the table: the credential, the permission and the password. */
export type RelayCall = Request & {
  params: Record<string, string>
  /** Only absent in the routes marked as open. */
  who?: Identity
  /** What the role gives outside the machines. */
  can: Capability[]
  /** In "through" and in the rules marked with "machine": the machine, and the person as that machine sees them. */
  machine?: string; principal?: Principal
}
/** A card this machine holds or may take. */
export type MachineCard = { id: string; title: string; project: string; stage: string; claimable: boolean }
/** One in no hands that still goes on in this machine. at: when the limit of the AI ends, or since when it waits for a person. */
export type WaitingCard = { id: string; title: string; project: string; waits: 'limit' | 'person'; at: number }

export interface RelayModule {
  /** The same keys of RELAY_TABLE. */
  routes?: Record<string, (call: RelayCall) => Reply | Promise<Reply>>
  /** Routes of the host the relay takes part in, such as "POST desktop": `next` sends the request, with extras, and gives back the answer to complete. */
  through?: Record<string, (call: RelayCall, next: (extras?: Pick<JobExtras, 'channel'>) => Promise<Reply>) => Promise<Reply>>
  /** What a machine asks with its own credential, at /host/<id>/<action>. It says nothing about who a person is: that is known here. */
  host?: Record<string, (machine: string, body: Data) => Promise<Reply>>
  /** Paths outside /v1, by whoever holds something other than a login. */
  handle?(request: Request): Promise<Reply>
  /** WebSocket paths. One nobody asked for is closed with 404. */
  upgrade?: Record<string, Upgrade>
  /** Adds to what the relay tells of a machine, already cut for this person. It never changes who the machine is, and it is asked at each reading, so it answers from memory. */
  describe?(machine: string, who: Principal): Partial<Machine>
  /** The ids of who has something of this machine open that is not the stream of events. */
  present?(machine: string): string[]
  /** It is off because the OTG turned it off, so nobody is told that it left the air. */
  resting?(machine: string): boolean
  /** Awaited before the port opens; tried again from the start while the database is away. Its migrations run here. */
  open?(): Promise<void>
  close?(): void | Promise<void>
}
/** One value of each name, in the Postgres of the panel. */
export interface KeptService { ready(): boolean; get<T>(name: string): T | undefined; change<T>(name: string, work: (value: T | undefined) => T): Promise<T | undefined> }
export interface RelayContext {
  /** The credential in one machine, or null. Only here a token or a ticket becomes a person. */
  principal(token: string, machine: string): Principal | null
  /** requestId: the same one sent again gets the first answer of the host, and the work is not repeated. */
  ask(machine: string, who: Principal, call: { method: string; path: string; body?: Data; query?: Record<string, string>; requestId?: string }, extras?: Pick<JobExtras, 'channel'>): Promise<Reply>
  /** The credential again, by its hash, for a request that was kept: the account is on and the grant stands. Otherwise, nothing. It throws while the accounts cannot be read. */
  person(credential: string, machine: string): Principal | null
  /** The OTG itself, for what nobody asked at the moment. It throws while a request is being answered: that one is always of a person. In the log it has no person. */
  system(machine: string): Principal
  /**
   * The person themself, by the id of the account, for what they left open on purpose and outlives their login: a public link. It only reads
   * conversations and files, whatever else the role gives. Null when the account is off or does not reach the machine any more.
   */
  standing(user: string, machine: string): Principal | null
  /**
   * The last each machine told, also when it is away. Only for the modules: none of it goes to a browser as it is.
   * work is absent when the machine could not say what runs on it, which counts as busy. workAt is when it said it: an old reading decides nothing.
   */
  told(machine: string): { state: Machine['state']; seenAt: number | null; protocol: number; workAt?: number } & Pick<PollInfo, 'bootId' | 'cloud' | 'work'> | undefined
  /** At each call of a machine. fresh: the first one after it started again. */
  onPoll(listener: (machine: string, fresh: boolean) => void): () => void
  /** Of the board: held by this machine, or that it may take. It also answers with the machine off, and throws while the board is out, which is not the same as having none. */
  cards(machine: string): Promise<MachineCard[]>
  /** Who has this machine open now: the stream of events, a terminal or the desktop. A device connected by adb is not somebody looking. */
  present(machine: string): { id: string; name: string }[]
  /** Inside it present() is empty: a page, a terminal or a desktop left open is nobody, and would hold a machine that turns itself off forever. Whoever does something in them is told by the machine, in work. */
  unattended<T>(work: () => T): T
  /** The last time a person asked something of this machine, and not only a page left open. In memory. */
  acted(machine: string): number | undefined
  /** Of the board, like cards(): the ones that wait for the limit of the AI or for a person. */
  waiting(machine: string): Promise<WaitingCard[]>
  /** What a machine told of itself besides told(), for the picture that stays when it is off. */
  profile(machine: string): (Partial<Pick<PollInfo, 'info' | 'metrics'>> & { projects: ProjectRef[] }) | undefined
  /** Each conversation as the machine tells it to who watches, and where it is. Null: it is gone. */
  onTalk(listener: (machine: string, id: string, talk: Data | null, place?: Place) => void): () => void
  /** Each thing a person asked of a machine and it did, by any way: who, with the credential as it is here, the path, what was sent and the answer. */
  onSpoken(listener: (machine: string, who: Principal, path: string, body: Data, answer: Data) => void): () => void
  /** The list of machines changed for whoever has this one open: their screens read it again now, and not in the next round. */
  relist(machine: string): void
  /** Only rings for who reaches the machine when it is delivered. */
  notify(users: string[] | 'admins', notice: PushNotice): void
  /** Where the modules keep what is theirs. Without a Postgres, whoever needs it says so. */
  database?: Pool; stateDir?: string; secrets: SecretBox
  /** The owner of the relay wants no machine to give work to another. */
  apart?: boolean
  /** What one module offers to the others. It starts empty: whoever uses it handles the absence. */
  services: { cloud?: CloudService; hostinger?: HostingerCaller; names?: NamesService; costs?: CostService; kept?: KeptService
    /** What somebody wrote that each machine costs in that month, not counting what stays when it is off, like a domain. */
    informed?(month: string): Promise<{ machine: string; currency: string; cents: number }[]> }
  /** A changed grant, an ended login, a removed device or a person turned off. Gives back the function that stops listening. */
  onAccessChange(listener: (user: string) => void): () => void
  audit(entry: Omit<AuditEntry, 'id' | 'at'>): void
  tellAdmins(notice: { title: Text; body: Text; hash: string }): void
  /** Absent without a Postgres: there is a single person, the owner. */
  directory?: Directory
  credentials: Credentials
  machines: Machines
  /** What the routes of accounts and machines need of the relay itself. */
  accounts: {
    signIn: SignIn; cipher: Cipher; attempt: Attempts
    /** The answer of a login, already with the token of a new one. */
    enter(account: Account, request: Request): Reply
    /** Ends a login or a device, and closes at once what it has open. A device that lives in a host is forgotten there too, as soon as it is reachable. */
    end(hash: string): void
    /** The same, but only after the host confirmed. It throws while that host is away. */
    endDevice(hash: string): Promise<void>
    /** Stops the notices of a person in every browser that has no login or device of theirs any more. */
    dropNotices(user: string): void
    enrollment(machine: string, call: RelayCall): Enrollment | Omit<Enrollment, 'command'>
    view(account: Account): User
    machines(who: Identity): Machine[]
  }
}
export type RelayModuleFactory = (context: RelayContext) => RelayModule

/** What the relay answers itself: the frozen contract and the tables that came after it. */
export const RELAY_TABLE = { ...RELAY_ROUTES, ...FINANCE_ROUTES, ...POWER_ROUTES, ...STORAGE_ROUTES, ...SHARE_ROUTES, ...GITHUB_ROUTES, ...GUIDE_ROUTES }

export const relayModuleFactories: RelayModuleFactory[] = [channelModule, accountsModule, cloudModule, namesModule, powerModule, storageModule, shareModule, teamModule, guideModule]

/** Joins the modules. Two owners for the same key, or a route that is not in the contract, stop the service at the start. */
export function joinRelayModules(modules: RelayModule[]) {
  function join<T>(part: 'routes' | 'through' | 'upgrade' | 'host', table?: object): Record<string, T> {
    const found: Record<string, T> = {}
    for (const [key, handler] of modules.flatMap(module => Object.entries(module[part] ?? {}))) {
      if (table && !Object.hasOwn(table, key)) throw new Error('Rota fora do contrato: ' + key)
      if (Object.hasOwn(found, key)) throw new Error('Rota com dois donos: ' + key)
      found[key] = handler as T
    }
    return found
  }
  return {
    routes: join<NonNullable<RelayModule['routes']>[string]>('routes', RELAY_TABLE),
    through: join<NonNullable<RelayModule['through']>[string]>('through', HOST_ROUTES),
    upgrade: join<Upgrade>('upgrade'),
    host: join<NonNullable<RelayModule['host']>[string]>('host'),
  }
}
