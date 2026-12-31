import type { AddressByAi, NameRecord } from '../../shared/dev.ts'
import type { Kanban } from '../kanban/index.ts'
import type { Data } from '../common.ts'
import type { DomainsAnswer } from './talk.ts'
import type { NamesPort } from '../kanban/names.ts'

/** What a card asks, already checked by the board: it is of that machine, and that run still holds it. */
export interface AddressAsk {
  machine: string; card: { id: string; number: number }; project: { id: string; name: string; url: string | null }; others: string[]
  fence: number; label: unknown; reason: string
  /** The domain below which the machine says it answers. It only refuses: a name elsewhere would open nothing. */
  zone?: string
}
export type AddressAnswer = { state: 'ready'; url: string; created?: true } | { state: 'waiting'; name: string } | { state: 'refused'; why: string }

/**
 * What ties the board, which is made first, to the names, which live in the relay. main.ts makes one and gives it to both. Before the names are
 * ready, port and ask are absent.
 */
export interface NamesLink {
  /** Of relay.json: they are used while no account is connected. */
  token?: string; publishAddress?: string
  kanban?: () => Kanban | undefined
  port?: () => NamesPort | undefined
  ask?: (input: AddressAsk) => Promise<AddressAnswer>
  /** What the AI of a conversation of that machine asks of the domains. */
  domains?: (machine: string, ask: Data) => Promise<DomainsAnswer>
  /** "Endereço pela IA" of a project, by whoever may change its domain. by: the credential, and the machine of the project. */
  settle?: (project: string, mode: AddressByAi, by: { token: string; machine: string }) => Promise<void>
}

/** What the book of names offers to the others in `context.services.names`. It only changes a record it created and that still has the value it wrote. */
export interface NamesService {
  records(machine?: string): Promise<NameRecord[]>
  /** The address of a machine changed: the names of it follow, and what is not of the OTG is only told. */
  follow(machine: string, address: string): Promise<{ changed: string[]; left: string[] }>
  connect(link: NamesLink): void
}
