import type { MachineAlert, Remedy } from '@/lib/contract'
import { msg, tr } from '@/lib/i18n'
import { liveFor } from '@/features/auth/access'
import { attempt, toast } from '@/features/shell/feedback'
import { machinePath, type MachineTab } from '@/features/shell/nav'
import { request, said } from '@/lib/api'
import { createStore, useStore } from '@/lib/store'
import type { MachineView } from '@/live/machines'

const tabs: Record<Extract<Remedy, { open: string }>['open'], MachineTab | undefined> = { security: 'seguranca', tools: 'ferramentas', network: 'rede', sessions: undefined }
/** Para onde o botão de um aviso leva. Uma operação abre a tela em que ela é feita, com a prévia. */
export function remedyPath(pc: string, fix: Remedy | undefined): string | undefined {
  if (!fix) return
  if ('open' in fix) { const tab = tabs[fix.open]; return tab ? machinePath(pc, tab) : '/sessoes?maquina=' + encodeURIComponent(pc) }
  return machinePath(pc, fix.op.startsWith('tool.') || fix.op.startsWith('agent.') ? 'ferramentas' : fix.op === 'otg.update' || fix.op === 'always.fix' ? 'ajustes' : fix.op.startsWith('unit.') ? undefined : 'seguranca')
}
export const remedyLabel = (fix: Remedy | undefined) => !fix || 'open' in fix ? msg('Ver') : fix.op === 'swap.create' ? msg('Configurar') : fix.op === 'space.free' ? msg('Liberar') : fix.op === 'machine.reboot' ? msg('Reiniciar') : fix.op === 'unit.start' ? msg('Iniciar') : fix.op === 'unit.always' ? msg('Marcar de novo') : fix.op === 'always.fix' ? msg('Corrigir') : msg('Ver')
/** O mais grave primeiro; dentro do nível, na ordem em que a máquina manda. */
export const sortAlerts = (machine: Pick<MachineView, 'alerts'>) => [...(machine.alerts ?? [])].sort((a, b) => Number(b.level === 'danger') - Number(a.level === 'danger'))

/** Avisos que a pessoa escondeu agora há pouco. A chave leva o texto: quando o valor muda, o aviso volta. */
const hidden = createStore<string[]>([])
const keyOf = (pc: string, alert: MachineAlert) => pc + '/' + alert.id + '/' + said(alert.what)
/** Os avisos a mostrar de uma máquina, do mais grave ao menos, sem os que acabaram de ser escondidos. */
export function useAlerts(machine: Pick<MachineView, 'id' | 'alerts'>, alerts = machine.alerts): MachineAlert[] {
  const away = useStore(hidden)
  return sortAlerts({ alerts }).filter(alert => !away.includes(keyOf(machine.id, alert)))
}
const UNDO = 8000
/** "Está certo assim": some na hora e só vai para a máquina quando passa o tempo de desfazer. O contrato não tem como mostrar de novo um aviso escondido. */
export function dismissAlert(pc: string, alert: MachineAlert) {
  const key = keyOf(pc, alert)
  const back = () => hidden.set(list => list.filter(item => item !== key))
  hidden.set(list => [...list, key])
  const timer = setTimeout(() => void attempt(async () => {
    const device = liveFor(pc)?.device
    if (!device) return back()
    try { await request(device, 'machine', { action: 'dismiss-alert', id: alert.id }) } catch (error) { back(); throw error }
  }), UNDO)
  toast(tr('Aviso escondido nesta máquina.'), 'info', { label: tr('Desfazer'), run: () => { clearTimeout(timer); back() } })
}
