import type { Tone } from '@/components/ui/basics'
import { msg } from '@/lib/i18n'
import type { CloudAccount, CloudState } from '../../../../shared/cloud'

export const accountStates: Record<CloudAccount['state'], { label: string; tone: Tone }> = {
  ok: { label: msg('Funcionando'), tone: 'done' }, expiring: { label: msg('Vence em breve'), tone: 'warn' }, expired: { label: msg('Chave vencida'), tone: 'error' }, refused: { label: msg('Chave recusada'), tone: 'error' }, unreadable: { label: msg('Informe a chave de novo'), tone: 'error' },
}
export const cloudStates: Record<CloudState, { label: string; tone: Tone }> = {
  running: { label: msg('Ligada'), tone: 'done' }, starting: { label: msg('Ligando'), tone: 'busy' }, stopping: { label: msg('Desligando'), tone: 'busy' }, stopped: { label: msg('Máquina parada'), tone: 'idle' }, 'stopped-billed': { label: msg('Desligada, mas cobrando'), tone: 'warn' },
  suspended: { label: msg('Suspensa'), tone: 'warn' }, repairing: { label: msg('Em manutenção'), tone: 'warn' }, deleted: { label: msg('Apagada'), tone: 'error' }, error: { label: msg('Com erro'), tone: 'error' }, unknown: { label: msg('Estado desconhecido'), tone: 'idle' },
}
