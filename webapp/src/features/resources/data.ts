import { ChevronsDown, ChevronsUp, Equal, Moon, type LucideIcon } from 'lucide-react'
import { access, liveFor, queryClient } from '@/features/auth/access'
import { confirmDialog, toast } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { msg, tr } from '@/lib/i18n'
import type { Session } from '@/lib/types'
import { keys } from '@/live/live'
import { useRead } from '@/live/reads'
import { PRIORITIES, type HoldWhy, type Priority, type Readings, type ResourcesInput, type ResourcesReport, type ResourceRules, type WorkItem } from '../../../../shared/resources'

export const priorities: { id: Priority; label: string; hint: string; icon: LucideIcon }[] = [
  { id: 'now', label: msg('Agora'), hint: msg('Não espera a vez e é a última a pausar.'), icon: ChevronsUp },
  { id: 'normal', label: msg('Normal'), hint: msg('Começa quando a máquina tem folga.'), icon: Equal },
  { id: 'later', label: msg('Pode esperar'), hint: msg('Começa depois das outras e é a primeira a pausar.'), icon: ChevronsDown },
  { id: 'night', label: msg('À noite'), hint: msg('Só trabalha na janela da noite.'), icon: Moon },
]
export const priorityInfo = (id: Priority) => priorities.find(item => item.id === id) ?? priorities[1]!
export const holdNames: Record<HoldWhy, string> = { ram: msg('Esperando memória'), cpu: msg('Esperando o processador'), disk: msg('Esperando espaço em disco'), turn: msg('Esperando a vez'), night: msg('Deixada para a noite'), person: msg('Pausada por você') }

export const useResources = (pc: string) => useRead('GET resources', pc, 'resources', 'resources', { every: 5000 })

/** Processador em % da máquina inteira, como nas medidas dela: a conversa conta em % de um núcleo. */
export const cpuShare = (cpu: number | undefined, { load }: Readings) => cpu === undefined || !load?.cores ? undefined : cpu / load.cores
/** A fila: quem o OTG vai soltar, na ordem em que solta (a mesma do governor.ts): prioridade, quem está perto do fim, quem espera há mais tempo. A pausada por alguém não está nela: só alguém a retoma. */
export function queueOf<T extends Pick<WorkItem, 'id' | 'hold' | 'priority' | 'progress'>>(items: readonly T[]): T[] {
  const near = (item: T) => Number((item.progress ?? 0) >= 70)
  return items.filter(item => item.hold && item.hold.why !== 'person')
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || near(b) - near(a) || a.hold!.at - b.hold!.at || a.id.localeCompare(b.id))
}
/** Quem trabalha, depois a fila, depois quem foi pausada por alguém. */
export const inTurn = (items: readonly WorkItem[]) => [...items.filter(item => !item.hold), ...queueOf(items), ...items.filter(item => item.hold?.why === 'person')]

export async function change(pc: string, input: ResourcesInput): Promise<void> {
  const device = liveFor(pc)?.device ?? access.get().devices.find(item => item.id === pc)
  if (!device) throw new Error(tr('A máquina está sem conexão.'))
  const report = await request<ResourcesReport>(device, 'resources', input)
  queryClient.setQueryData(keys.machine(pc, 'resources'), report)
}
export async function prefer(pc: string, priority: Priority | null, what: { sessions?: string[]; projects?: string[]; working?: boolean }) {
  await change(pc, { action: 'priority', priority, ...what })
  toast(priority ? tr('Prioridade: {{name}}.', { name: tr(priorityInfo(priority).label) }) : tr('Segue a prioridade do projeto.'))
}
export const proceed = (pc: string, id: string) => change(pc, { action: 'continue', sessions: [id] })
export async function pause(pc: string, session: Pick<Session, 'id' | 'title'>) {
  if (!await confirmDialog(tr('Pausar {{title}}?', { title: session.title }), tr('A IA termina o passo em que está e para. Nada se perde, e ela continua de onde parou quando você quiser.'), tr('Pausar'))) return
  await change(pc, { action: 'pause', sessions: [session.id] })
}

const GB = 1024 ** 3
export interface Gauge { id: 'ram' | 'cpu' | 'disk'; label: string; value: string; /** Para a barra. */ percent: number; level: 'ok' | 'tight' | 'critical'; rule: string }
const short = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 1 })
/** Os três recursos que seguram o trabalho, com o que falta para cada limite. O que a máquina não diz não aparece. */
export function gauges({ ram, load, disk }: Readings, rules: ResourceRules): Gauge[] {
  const level = (value: number, [hold, stop]: [number, number], less = false) => (less ? value <= stop : value >= stop) ? 'critical' as const : (less ? value <= hold : value >= hold) ? 'tight' as const : 'ok' as const
  const used = ram && ram.used / ram.total * 100, each = load && load.one / load.cores, free = disk && disk.free / GB
  return [
    ...(ram && used !== undefined ? [{ id: 'ram' as const, label: tr('Memória'), value: tr('{{used}} de {{total}} GB', { used: short(ram.used / GB), total: short(ram.total / GB) }), percent: used, level: level(used, rules.ram), rule: tr('segura em {{hold}}%, pausa em {{stop}}%', { hold: rules.ram[0], stop: rules.ram[1] }) }] : []),
    ...(load && each !== undefined ? [{ id: 'cpu' as const, label: tr('Processador'), value: tr('carga {{load}} em {{cores}} núcleos', { load: short(load.one), cores: load.cores }), percent: Math.min(100, each / rules.cpu[1] * 100), level: level(each, rules.cpu), rule: tr('segura em {{hold}} por núcleo, pausa em {{stop}}', { hold: short(rules.cpu[0]), stop: short(rules.cpu[1]) }) }] : []),
    ...(disk && free !== undefined ? [{ id: 'disk' as const, label: tr('Disco'), value: tr('{{free}} GB livres', { free: short(free) }), percent: (1 - disk.free / disk.total) * 100, level: level(free, rules.disk, true), rule: tr('segura com {{hold}} GB livres, pausa com {{stop}}', { hold: rules.disk[0], stop: rules.disk[1] }) }] : []),
  ]
}
