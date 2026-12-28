import { OTHERS, reaches, type Consumer, type Principal, type SpaceItem, type Text, type Unit } from '../../shared/contract.ts'
import type { SpaceRow } from './space.ts'
import type { Row } from './units.ts'

export type Reach = (project: string | null) => boolean
/** What has no project, such as the database of the machine, is of whoever has the whole machine. */
export const reachOf = (who: Principal, pathOf: (project: string) => string | undefined): Reach => project => reaches(who, { project, path: project ? pathOf(project) : null })

const TOP = 14
const sum = (a: number | null | undefined, b: number | null | undefined) => a === null || a === undefined ? b ?? null : a + (b ?? 0)

/** Who uses the machine, as this person may see it. What is out of reach and the many small ones become a single line, so the count still closes. */
export function consumersFor(rows: Row[], of: 'ram' | 'cpu' | 'net', mine: Reach): Consumer[] {
  const found = new Map<string, Consumer>(), others: Consumer = { id: OTHERS.id, kind: 'others', name: OTHERS.name, ram: null, cpu: null, net: null }
  const join = (into: Consumer, row: Pick<Consumer, 'ram' | 'cpu' | 'net' | 'sessions'>) => {
    into.ram = sum(into.ram, row.ram); into.cpu = into.cpu === null && row.cpu === null ? null : Math.round((sum(into.cpu, row.cpu) ?? 0) * 10) / 10; into.net = sum(into.net, row.net)
    if (row.sessions && into !== others) into.sessions = (into.sessions ?? 0) + row.sessions
  }
  const amount = (item: Consumer) => item[of] ?? 0
  let hidden = false
  for (const { key, kind, name, brand, project, ram, cpu, down, up, sessions } of rows) {
    const row = { ram, cpu, net: down === null && up === null ? null : (down ?? 0) + (up ?? 0), sessions }
    if (!mine(project)) { hidden = true; join(others, row); continue }
    // The conversations of one agent are one line, whichever the project; so is everything a project runs.
    const id = kind === 'agent' ? key.split(':').slice(0, 2).join(':') : kind === 'project' ? 'project:' + project : key
    let into = found.get(id)
    if (!into) found.set(id, into = { id, kind, name, ...(brand && kind !== 'project' ? { brand } : {}), ram: null, cpu: null, net: null })
    join(into, row)
  }
  const list = [...found.values()].filter(item => item[of] !== null && item[of] !== undefined).sort((a, b) => amount(b) - amount(a))
  for (const item of list.splice(TOP)) { hidden = true; join(others, item) }
  return hidden && others[of] !== null ? [...list, others] : list
}

export function spaceFor(rows: SpaceRow[], mine: Reach): SpaceItem[] {
  const items: SpaceItem[] = [], others: SpaceItem = { id: OTHERS.id, what: { text: OTHERS.name }, bytes: 0, freeable: 0 }
  for (const { project, ...item } of rows) {
    if (project === undefined || mine(project)) items.push(item)
    else { others.bytes += item.bytes; others.freeable += item.freeable }
  }
  return others.bytes ? [...items, others] : items
}

export type Mark = { at: number; what: Text; project?: string | null }
export function marksFor(marks: Mark[], mine: Reach): { at: number; what: Text }[] {
  const seen = marks.filter(({ project }) => project === undefined || mine(project)), rest = marks.filter(mark => !seen.includes(mark))
  return [...seen.map(({ at, what }) => ({ at, what })), ...(rest.length ? [{ at: Math.max(...rest.map(({ at }) => at)), what: { text: OTHERS.name, params: { count: rest.length } } }] : [])].sort((a, b) => a.at - b.at)
}

/** Without "machines.view" a person knows what is on and where to open it. The folder of a site is in its id, so the id goes too. */
export function unitFor(unit: Unit, whole: boolean): Unit {
  if (whole) return unit
  const { id, kind, name, brand, project, urls, state, since } = unit
  return { id: kind === 'static' ? 'static:' + (urls[0] ?? name) : id, kind, name, ...(brand ? { brand } : {}), project, ports: [], urls, state, ...(since ? { since } : {}), actions: [] }
}
