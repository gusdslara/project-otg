import { msg, tr } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import type { PowerView } from '../../../../shared/power'

/**
 * O que o provedor conta que muda o bloco. moving: uma ação em curso; late: passou do prazo sem confirmação; refused: não deu certo;
 * resting: parada; between: ligando ou parando sem o OTG ter pedido; gone: não existe mais lá; warning: a regra avisa que vai parar.
 */
export type Moment = 'moving' | 'late' | 'refused' | 'resting' | 'between' | 'gone' | 'warning'
export const isResting = (power: PowerView | undefined) => power?.state === 'stopped' || power?.state === 'stopped-billed' || power?.state === 'suspended'
export function momentOf(machine: Pick<MachineView, 'state' | 'power'>): Moment | undefined {
  const { power, state } = machine
  if (!power) return
  if (power.flow && power.flow.step !== 'refused') return power.flow.step === 'late' ? 'late' : 'moving'
  if (power.flow) return 'refused'
  // A conexão daqui vale mais que uma leitura de meio minuto atrás.
  if (state === 'online') return power.idle?.phase === 'warning' ? 'warning' : undefined
  return isResting(power) ? 'resting' : power.state === 'starting' || power.state === 'stopping' || power.state === 'repairing' ? 'between' : power.state === 'deleted' ? 'gone' : undefined
}
/** Desligada por dentro: o provedor segue cobrando a máquina inteira até alguém a liberar. */
export const isBilled = (power: PowerView | undefined) => power?.state === 'stopped-billed'
/** Só o provedor pode reiniciar esta, e o Google reinicia como quem tira da tomada. Pelo sistema dela, quando dá, o reinício é limpo. */
export const forcesRestart = ({ state, power, features, can }: Pick<MachineView, 'state' | 'power' | 'features' | 'can'>) => power?.provider === 'google' && !(state === 'online' && features?.admin?.ready && can.includes('system.manage'))
/** A máquina não está para uso: a linha do provedor fica no lugar das ações, das medidas e do "Sem conexão". */
export function isAway(machine: Pick<MachineView, 'state' | 'power'>): boolean {
  const moment = momentOf(machine)
  return moment === 'moving' ? machine.power!.flow!.step !== 'preparing' || machine.state !== 'online' : moment !== undefined && moment !== 'warning' && machine.state !== 'online'
}
/** Parada, ligando ou parando pelo provedor: não é falta de conexão. A que foi apagada lá não conta, porque não volta. */
export const isAsleep = (machine: Pick<MachineView, 'state' | 'power'>) => isAway(machine) && momentOf(machine) !== 'gone'
/** Ligada, ou ligando e parando neste momento pelo provedor: é a que o Painel mostra. A parada, a que caiu e a que não ligou ficam na página de máquinas. */
export function isLit(machine: Pick<MachineView, 'state' | 'power'>): boolean {
  const moment = momentOf(machine)
  return machine.state === 'online' || moment === 'moving' || moment === 'late' || moment === 'between'
}
/** A frase de por que ela não responde agora, para o que depende dela. */
export const offText = (machine: Pick<MachineView, 'state' | 'power'>) => isAsleep(machine) ? tr('A máquina não está ligada agora.') : tr('A máquina está sem conexão.')
/** Ligando ou parando neste momento, pelo pedido daqui ou pelo que o provedor diz. */
const turning = ({ power }: Pick<MachineView, 'power'>) => { const flow = power?.flow && (power.flow.step === 'refused' || power.flow.step === 'late' ? undefined : power.flow.action); return flow === 'restart' || power?.state === 'repairing' ? msg('reiniciando') : flow === 'start' || (!flow && power?.state === 'starting') ? msg('ligando') : flow === 'stop' || (!flow && power?.state === 'stopping') ? msg('parando') : undefined }
/** Como dizer, ao lado do nome, por que ela não está no ar: parada pelo provedor não é "sem conexão". */
export const awayLabel = (machine: Pick<MachineView, 'state' | 'power'>) => machine.state === 'waiting' ? msg('ainda sem o OTG') : turning(machine) ?? (machine.power?.state === 'suspended' ? msg('suspensa') : machine.power?.state === 'stopped-billed' ? msg('desligada, mas cobrando') : isResting(machine.power) ? msg('parada') : msg('sem conexão'))
