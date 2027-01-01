import { EVENT_RULES, OTHERS, reaches, type MachineAlert, type MachineInfo, type Place, type Principal } from '../shared/contract.ts'
import type { Data } from './common.ts'

/** What is not of any project, such as the database of the machine, is of whoever has the whole machine. */
export const wholeMachine = (who: Principal) => reaches(who, { project: null })

/** Without "machines.view" a person knows the name of the machine and nothing else about it. */
export const machineFor = (who: Pick<Principal, 'can'>, info: MachineInfo) => who.can.includes('machines.view') ? info : { id: info.id, name: info.name, role: info.role }

/** Alerts out of reach become a single one, without a name, so the count still closes. */
export function alertsFor(who: Principal, alerts: MachineAlert[], pathOf: (project: string) => string | undefined): MachineAlert[] {
  const mine = alerts.filter(({ project }) => project === undefined || reaches(who, { project, path: project ? pathOf(project) : null }))
  const others = alerts.length - mine.length
  // On the screen this is a whole sentence of its own, not a line of a list: "Outros" alone would say nothing there.
  const what = { text: others === 1 ? '1 aviso é de algo que você não alcança.' : '{{count}} avisos são de coisas que você não alcança.', params: { count: others } }
  return others ? [...mine, { id: OTHERS.id, level: alerts.some(alert => alert.level === 'danger' && !mine.includes(alert)) ? 'danger' : 'warn', what, value: String(others), project: null }] : mine
}

/**
 * Whether this client knows the event. The Android app does not ask for the whole of version 3: the measures arrive every few seconds and would
 * wake the phone for nothing. With alerts=1 it gets only the alerts of the machine.
 */
export const knows = (query: Record<string, string> | undefined, item: Data) => Number(query?.v) >= 3 || query?.alerts === '1' && item.type === 'machine.alerts'

/**
 * The part of an event that this person may see, without the field that says whose it is. The relay and the host use the same function,
 * for what is told now and for what is told again after a reconnection.
 */
export function eventFor(who: Principal, item: Data, { v3, pathOf }: { v3: boolean; pathOf: (project: string) => string | undefined }): Data | undefined {
  const { scope, ...event } = item as Data & { scope?: Place }
  const rule = Object.hasOwn(EVENT_RULES, String(item.type)) ? EVENT_RULES[item.type] : undefined
  if (!rule) return who.role === 'admin' ? event : undefined
  if (rule.since && !v3) return
  if (rule.can && !who.can.includes(rule.can)) return
  if (rule.by === 'session' && !(scope ? reaches(who, scope) : wholeMachine(who))) return
  // Without an owner it is of the administrators.
  if (rule.by === 'owner' && !reaches(who, { general: true, owner: scope?.owner }) && !(rule.admin && who.role === 'admin')) return
  if (item.type === 'machine.alerts') return { ...event, alerts: alertsFor(who, item.alerts ?? [], pathOf) }
  if (item.type === 'machine.live' && item.projects) {
    return { ...event, projects: Object.fromEntries(Object.entries(item.projects).filter(([project]) => reaches(who, { project, path: pathOf(project) }))) }
  }
  return event
}
