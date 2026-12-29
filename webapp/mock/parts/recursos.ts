// A vez e os recursos: o que a máquina tem, quem trabalha e quem espera, e os limites.
import { isPriority, PRIORITIES, RESOURCE_RULES, type Hold, type Priority, type ResourcesBrief, type ResourcesReport, type WorkItem } from '../../../shared/resources'
import { Fail, type Part, type Pc } from '../core'
import type { Row } from '../data'
import { append, run, setQueue } from './conversa'
import { mayReach } from './contas'
import { session, situate, touch } from './sessoes'

const GB = 1024 ** 3
interface Turn { rules: ResourcesReport['rules']; level: ResourcesReport['level']; why: ResourcesReport['why']; ram: number; projects: Record<string, Priority> }
export const turnOf = (pc: Pc): Turn => pc.data.turn ??= { rules: structuredClone(RESOURCE_RULES), level: 'ok', why: [], ram: 14.2, projects: {} }
export const brief = (pc: Pc): ResourcesBrief => { const { level, why } = turnOf(pc); return { level, why, held: pc.data.sessions.filter((row: Row) => row.hold && row.hold.why !== 'person').length, full: level !== 'ok', move: turnOf(pc).rules.move } }
const tell = (pc: Pc) => pc.hub.publish('resources', { resources: brief(pc) })
export function hold(pc: Pc, row: Row, why: Hold['why'], started: boolean) {
  row.hold = { why, at: Date.now(), started }
  situate(pc, row, 'queued', why === 'person' ? 'Pausada por você. Continua quando você quiser.' : started ? 'Pausada para a máquina não ficar sem memória. Continua sozinha.' : 'Esperando memória livre na máquina para começar.')
  tell(pc)
}
function report(pc: Pc): ResourcesReport {
  const turn = turnOf(pc), visible = (row: Row) => mayReach(pc.id, { project: row.project, owner: row.owner, general: row.kind === 'general' })
  const busy = pc.data.sessions.filter((row: Row) => !row.external && (row.hold || ['working', 'question', 'permission'].includes(row.situation))), mine = busy.filter(visible)
  const items = mine.map((row: Row, index: number): WorkItem => ({ id: row.id, title: row.title, project: row.kind === 'general' ? null : row.project, agent: row.agent, card: Boolean(row.card), parent: row.parent ?? null,
    state: row.hold ? 'held' : row.situation === 'working' ? 'working' : 'asking', priority: row.priority, own: row.ownPriority, progress: row.progress?.percent ?? null, since: row.situationAt, hold: row.hold, pausing: false,
    ...(row.hold ? {} : { ram: (900 - index * 180) * 1024 ** 2, cpu: Math.max(4, 88 - index * 30) }) }))
  const rank = (item: WorkItem) => item.hold ? 1 : 0
  return { readings: { at: Date.now(), ram: { used: turn.ram * GB, total: 32 * GB }, load: { one: 3.4, cores: 8 }, disk: { free: 118 * GB, total: 480 * GB }, swap: false }, level: turn.level, why: turn.why, rules: turn.rules, night: false,
    items: items.sort((a: WorkItem, b: WorkItem) => rank(a) - rank(b) || PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.since - b.since), others: busy.length - mine.length,
    projects: pc.data.projects.filter((item: Row) => item.available).map((item: Row) => ({ id: item.id, name: item.name, priority: turn.projects[item.id] ?? 'normal' })) }
}
export const recursos: Part = {
  host: {
    'GET resources': ({ pc }) => { return report(pc) },
    'POST resources': ({ pc, body }) => {
      const turn = turnOf(pc), of = (ids: string[] = []) => ids.map(id => session(pc, id))
      if (body.action === 'rules') turn.rules = { ...turn.rules, ...body.rules, helpers: { ...turn.rules.helpers, ...body.rules.helpers } }
      else if (body.action === 'priority') {
        if (body.priority !== null && !isPriority(body.priority)) throw new Fail(400, 'Prioridade inválida.')
        const chosen = new Set<Row>([...of(body.sessions), ...(body.working ? pc.data.sessions.filter((row: Row) => row.situation === 'working') : [])])
        for (const row of chosen) row.ownPriority = body.priority
        for (const id of body.projects ?? []) if (body.priority === null) delete turn.projects[id]; else turn.projects[id] = body.priority
        for (const row of pc.data.sessions) if (chosen.has(row) || body.projects?.includes(row.project)) touch(pc, row, { priority: row.ownPriority ?? turn.projects[row.project] ?? 'normal' })
      } else if (body.action === 'pause') {
        for (const row of of(body.sessions)) {
          if (row.situation !== 'working') throw new Fail(409, 'Nenhuma conversa está trabalhando agora.')
          pc.stops.get(row.id)?.abort()
          hold(pc, row, 'person', true)
        }
      } else if (body.action === 'continue') {
        for (const row of of(body.sessions)) {
          const held = row.hold as Hold | null
          if (!held) throw new Fail(409, 'Esta conversa não está pausada nem esperando.')
          row.hold = null
          const [next, ...rest] = pc.queue.get(row.id) ?? []
          if (!held.started && next) { setQueue(pc, row.id, rest); void run(pc, row, next.text, next.attachments) } else {
            append(pc, row.id, { role: 'system', resumed: true, text: 'A pausa acabou. A IA continuou de onde parou.' })
            situate(pc, row, 'working', 'Continuando de onde parou.')
          }
        }
      } else throw new Fail(400, 'Ação desconhecida.')
      tell(pc)
      return report(pc)
    },
  },
  control: {
    // {pc, level, why, ram}: a máquina aperta ou folga. {hold: {session, why, started}}: uma conversa passa a esperar.
    resources: (body, pc) => { const { hold: held, ...change } = body; delete change.pc; Object.assign(turnOf(pc), change); if (held) hold(pc, session(pc, held.session), held.why, held.started); tell(pc) },
  },
}
