import { CAPABILITIES, KANBAN_ROUTES, LOCAL_OWNER, RELAY_ROUTES, ROLES, type Capability, type Principal } from '../../shared/contract.ts'
import { digest, HttpError } from '../common.ts'
import type { Credentials } from './credentials.ts'
import type { Account, Directory } from './directory.ts'

/** Who a credential belongs to. Without an account it is the owner, as before version 3. */
export type Identity = { hash: string; kind: 'web' | 'device'; account?: Account; ip?: string
  /** Paired with a code: only inside the machines that know it, and never in the routes of an account. */
  paired?: true }

const capabilitiesOf = (table: Record<string, { can: Capability | null }>) => [...new Set(Object.values(table).map(rule => rule.can).filter(can => can !== null))]
/** A route of one machine asks for what the person may do there, so it says nothing about what the role gives outside the machines. */
const BOARD = capabilitiesOf(KANBAN_ROUTES), OUTSIDE = [...new Set([...BOARD, ...capabilitiesOf(Object.fromEntries(Object.entries(RELAY_ROUTES).filter(([, rule]) => !rule.machine)))])]
/** Who the OTG is when it acts by itself. It is of nobody: a conversation that has an owner stays out of its reach. */
export const SYSTEM = 'otg'

/** A credential and a machine make a Principal, or nothing. Nobody else in the relay turns a token into a person. */
export function createPeople({ credentials, devicesOf, directory }: { credentials: Credentials; devicesOf: (hash: string) => string[]; directory?: Directory }) {
  const administrator = (who: Identity) => !who.account || who.account.role === 'admin'

  const identify = (token: string, ip?: string) => token ? known(digest(token), ip) : undefined
  /** The same checks from the hash of the credential, for a request that was kept: the token itself is never written. */
  function known(hash: string, ip?: string): Identity | undefined {
    if (directory?.blocked()) throw new HttpError(503, 'As contas não puderam ser lidas. Tente de novo em um minuto.')
    if (directory?.pending()) return
    const record = credentials.get(hash), hosts = devicesOf(hash), accounts = directory?.known() === true
    const from = ip ? { ip } : {}
    // With accounts every device has a person written with it, so one without is of nobody. It never passes to whoever administrates now.
    if (!record) return hosts.length && !accounts ? { hash, kind: 'device', paired: true, ...from } : undefined
    if (credentials.expired(record)) return
    const paired = record.paired ? { paired: true as const } : {}
    if (!accounts) return (record.user === null || record.paired || credentials.ofAdmin(hash)) && (record.machine === undefined || hosts.length) ? { hash, kind: record.kind, ...paired, ...from } : undefined
    const account = record.user === null ? directory.owner() : directory.user(record.user)
    if (account?.state !== 'active') return
    // It was let in as a device of an administrator, and nothing says how much less it should be worth now.
    if (record.paired && account.role !== 'admin') return
    // A device that lives in a host ends when that host forgets it.
    if (record.machine !== undefined && account.role === 'admin' && !hosts.length) return
    return { hash, kind: record.kind, account, ...paired, ...from }
  }

  function on(who: Identity, machine: string): Principal | null {
    const { account, hash, paired, ip } = who
    if (paired && !devicesOf(hash).includes(machine)) return null
    const { at } = credentials.confirmation(hash)
    const common = { credential: hash, ...(ip ? { ip } : {}), ...(at === undefined ? {} : { confirmedAt: at }), ...(paired ? { paired } : {}) }
    if (!account) return { id: LOCAL_OWNER, name: 'Dono', role: 'admin', can: [...CAPABILITIES], projects: '*', folders: [], language: 'pt-BR', ...common }
    const { id, name, role, language } = account
    if (role === 'admin') return { id, name, role, can: [...CAPABILITIES], projects: '*', folders: [], language, ...common }
    const reach = directory!.reach(id, machine)
    if (!reach) return null
    const { can, grantable } = ROLES[role]
    return { id, name, role, language, ...common, folders: reach.folders,
      can: [...can, ...reach.extras.filter(extra => grantable.includes(extra) && !can.includes(extra))],
      projects: reach.projects === '*' ? '*' : [...new Set(reach.projects.map(project => project.id))] }
  }

  return {
    identify, known, on, administrator,
    /** No password was typed for it, so what asks for a recent one stays closed. */
    system: (): Principal => ({ id: SYSTEM, name: 'OTG', role: 'admin', can: [...CAPABILITIES], projects: '*', folders: [], language: 'pt-BR', credential: digest('otg:system') }),
    /** What the role gives outside the machines: the board, people and the log. A device paired with a code only has the board. */
    outside: (who: Identity): Capability[] => {
      const role: readonly Capability[] = who.account ? ROLES[who.account.role].can : CAPABILITIES
      return (who.paired ? BOARD : OUTSIDE).filter(capability => role.includes(capability))
    },
  }
}
export type People = ReturnType<typeof createPeople>
