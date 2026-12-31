import type { Principal, Text } from '../../shared/contract.ts'
import type { CloudInstance, CloudProvider } from '../../shared/cloud.ts'
import type { PowerEntry, PowerReport, PowerView } from '../../shared/power.ts'
import type { CloudCosts, Measured, Suggestion } from '../../shared/finance.ts'
import type { CloudAbilities, CloudDriver } from './driver.ts'

/** The machine of the panel as the provider sees it. A person confirmed each of these links. relayHere: the panel lives in it, or depends on it. */
export interface CloudLink { account: string; provider: CloudProvider; ref: string; uid: string; region: string | null; relayHere: boolean; ips: string[]
  /** The last time the OTG turned it on with the key of now. Null: nobody knows yet that it comes back. */
  startedAt: number | null; expiresAt: number | null }

/** Who asked for something nobody asked for at the moment: the rule, its hour, or a request that was kept. */
export type PowerBy = PowerEntry['by'] & { id?: string | null; credential?: string | null }
export type PowerAsked = { id: string } | { refused: Text }

/** What the cloud module offers to the others, among the services of the context. Whoever finds it absent says that no account is connected. */
export interface CloudService {
  link(machine: string): CloudLink | undefined
  abilities(machine: string): CloudAbilities | undefined
  /** Read now at the provider, already compared with the link. It throws CloudFailure. */
  read(machine: string): Promise<CloudInstance>
  /** The driver of a machine, with the credential open only inside it. */
  driver(machine: string): Promise<CloudDriver>
  /** Every OTG of the same physical machine, this one first. They stop together. */
  same(machine: string): string[]
  /** The same, as this person sees each one. who null: it is of the machine, and out of their reach. One that only says it is in this machine, and that they do not reach, is not there. */
  seen(machine: string, who: Principal): { id: string; who: Principal | null }[]
  production(machine: string): boolean
  /** Why it may not be stopped, whoever asks. Undefined: it may. */
  fixed(machine: string): Text | undefined
  view(machine: string, who: Principal): PowerView | undefined
  report(machine: string, who: Principal): Promise<PowerReport>
  /** With the same checks, order and record of when a person asks. "idle" also gives up when anything holds the machine. sure: asked right before the provider is called; what it answers is why not. cut: an hour that somebody chose came, and what runs is interrupted as when a person says "now". */
  stop(machine: string, by: PowerBy, sure?: () => Promise<Text | undefined>, cut?: boolean): Promise<PowerAsked>
  /** Why this person does not turn it on, when another OTG of the same machine is out of their reach. */
  outOfStart(machine: string, who: Principal): Text | undefined
  /** Already on is not a refusal. Without room at the provider it tries again in 2, 5 and 10 min. */
  start(machine: string, by: PowerBy): Promise<PowerAsked>
  /** What the smart stop adds to what the screens see of a machine. */
  adds(more: { view?(machine: string, who: Principal): Pick<PowerView, 'idle' | 'holding' | 'old'>; report?(machine: string, who: Principal): Promise<Pick<PowerReport, 'rule' | 'wouldStop'>> }): void
  /** An action ended, whoever asked for it. */
  onAction(listener: (machine: string, action: PowerEntry) => void): () => void
}

export interface HostingerRequest { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown
  /** One of accounts(). Without it, the only one there is. */
  account?: string }
/**
 * Every call to Hostinger goes through here, also the ones of DNS: the limit of the provider is of the person, and not of each part of the OTG.
 * Only what is in the list of src/cloud/hostinger.ts leaves the relay. It throws CloudFailure, which keeps the status of the provider in `code` and,
 * after a 429, how long to wait in `retryAfter`; a writing is sent once and never repeated.
 */
export interface HostingerCaller {
  (request: HostingerRequest): Promise<any>
  /** The accounts connected now. Empty: nobody connected one yet. */
  accounts(): { id: string; name: string }[]
}

/** The measured cost, by month as AAAA-MM. Integer cents, never added to what a person informed. */
export interface CostService {
  measured(month: string): Promise<{ machine: string; provider: CloudProvider; currency: string; cents: number; at: number }[]>
  /** Everything Finance shows of it, with the ids of the machines and without their names. It answers with what is kept, and never waits for a provider. */
  report(): Promise<{ measured: Measured[]; suggestions: Suggestion[]; clouds: CloudCosts[]; /** The ones among them that are a single physical machine. */ same: string[][] }>
  /** Turns the paid question of an account of Amazon on or off. */
  explorer(account: string, on: boolean): Promise<void>
}
