import type { OpId, OpParams, Plan, Principal, PublicParams, SecretParam, Task, Text } from '../../shared/contract.ts'
import { HttpError } from '../common.ts'
import type { HostContext, TaskHandle } from '../modules.ts'

/** What a running operation can do besides what every task does. */
export interface OpHandle extends TaskHandle {
  /** The conversation this task was preparing: whoever waits for the task goes to it. */
  began(session: string): void
  /** Hides from a text what this task must not tell. */
  clean(text: string): string
  /** While this runs, "cancel" answers that it is too late instead of pretending. */
  firm<T>(work: () => Promise<T>): Promise<T>
  /** One operation of the system at a time: waits for its turn. */
  turn<T>(work: () => Promise<T>): Promise<T>
  /** The other tasks of this machine that did not end yet, whoever they are of. */
  others(): Task[]
}

/** What each file of src/system/ops exports. The id, the machine, the validity and the task are of whoever runs the catalog. */
export interface Operation<Id extends OpId = OpId> {
  /** Throws a 400 for anything out of the list or of the format. Nothing here becomes the text of a command. */
  validate(params: unknown): PublicParams<Id>
  /** Changes nothing on the machine. */
  plan(params: PublicParams<Id>, context: HostContext, who: Principal): Promise<Pick<Plan<Id>, 'title' | 'steps' | 'commands' | 'effects' | 'confirm' | 'blocked'>>
  run(params: PublicParams<Id>, secrets: Partial<Pick<OpParams[Id], SecretParam & keyof OpParams[Id]>>, task: OpHandle, context: HostContext, who: Principal): Promise<void>
  /** Waits for the other operations of the system before it begins. */
  alone?: boolean
  limitMs?: number
  /** The secrets this operation asks for in "run", each with the format it must have. */
  secrets?(params: PublicParams<Id>): Partial<Record<SecretParam, RegExp>>
}

export const text = (value: string, params?: Text['params']): Text => params ? { text: value, params } : { text: value }
export const invalid = (what: string) => new HttpError(400, 'Valor inválido: ' + what + '.')

/** The parameters of an operation: exactly these names, so a mistake is never ignored. */
export function fields(params: unknown, names: string[]): Record<string, unknown> {
  if (!params || typeof params !== 'object' || Array.isArray(params) || Object.keys(params).some(name => !names.includes(name))) throw invalid('parâmetros da operação')
  return params as Record<string, unknown>
}
/** A word that will be the argument of a command: never empty, never an option, nothing that a shell would read. */
export function word(value: unknown, pattern: RegExp, what: string): string {
  if (typeof value !== 'string' || !pattern.test(value) || value.startsWith('-') || /[\r\n]/.test(value)) throw invalid(what)
  return value
}
export const VERSION = /^[0-9][0-9A-Za-z.+-]{0,40}$/
export const PACKAGE = /^(?=.{1,100}$)[a-z0-9]([a-z0-9+._-]*[a-z0-9+._])?$/
/** Up to 28 letters: its group is the same name with "otg-", and a group has at most 32. */
export const LOGIN = /^[a-z][a-z0-9_-]{0,27}$/
/** Names that a package uses for an account or for a group, some worth as much as root. The same list is in scripts/otg-admin. */
export const RESERVED = /^(root|admin|administrator|sudo|wheel|adm|staff|operator|users|nobody|nogroup|daemon|bin|sys|disk|shadow|kmem|kvm|tty|input|video|render|docker|podman|containerd|lxd|lxc|incus|incus-admin|libvirt.*|qemu|vboxusers|microk8s|k3s|snap_daemon|ssh|sshd|dbus|messagebus|polkitd|netdev|plugdev|wireshark|systemd-.*|www-data|http|nginx|apache|caddy|postgres|mysql|mariadb|redis|valkey|mongodb|tailscale|otg|otg-.*)$/
export const CODE = /^[A-Za-z0-9._~-]{8,200}$/

/** Stands in the catalog until the package that owns the operation fills its file. */
export function pendingOperation<Id extends OpId>(what: string): Operation<Id> {
  return {
    // Nothing comes back from here, so a key or a code sent by mistake is not told in the plan.
    validate: () => ({}) as PublicParams<Id>,
    plan: async () => ({
      title: { text: what }, steps: [], commands: [], effects: { down: [], sessions: [], total: { projects: 0, sessions: 0 }, notes: [] },
      blocked: { text: 'Esta versão do OTG ainda não tem isto.' },
    }),
    run: async () => { throw new Error('Esta versão do OTG ainda não tem isto.') },
  }
}
