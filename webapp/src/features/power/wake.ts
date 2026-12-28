import { useQueries } from '@tanstack/react-query'
import { access } from '@/features/auth/access'
import { isAway, isResting } from '@/features/cloud/moment'
import { machineRoute, startMachine, type CloudSend } from '@/features/cloud/data'
import { toast } from '@/features/shell/feedback'
import { resolveAgents } from '@/lib/agents'
import { rootRequest, said } from '@/lib/api'
import { tr } from '@/lib/i18n'
import { createStore, saved, useStore } from '@/lib/store'
import type { Inventory } from '@/lib/types'
import { useNow } from '@/lib/time'
import { uuid } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import type { LastSeen, WakeCall, WakeInput, WakeJob } from '../../../../shared/power'
import { HOUR, isOpen, useJobs } from './data'

/** start: liga a máquina e entrega; later: guarda até ela voltar, por até 12 h; ask: guarda e pede a quem administra que a ligue. */
export type Way = 'start' | 'later' | 'ask'
/** Fora do ar para receber um pedido: sem conexão, ou parando agora mesmo. */
export const isOut = (machine: Pick<MachineView, 'state' | 'power'>) => machine.state === 'offline' || isAway(machine)
/**
 * O que dá para fazer com um pedido para uma máquina que não está no ar. Vazio: nada, como num painel sem banco ou numa máquina apagada no provedor.
 * "Enviar quando voltar" só aparece onde não há como ligar, e é sempre uma escolha: nada fica guardado calado.
 */
export function waysOf(machine: Pick<MachineView, 'state' | 'power' | 'can' | 'role'>): Way[] {
  const { power, can, role } = machine
  // O OTG dela é anterior aos pedidos guardados: nada do que ficasse aqui chegaria.
  if (!power || power.old || role === 'phone' || machine.state === 'waiting' || power.state === 'deleted' || !isOut(machine) || !can.includes('sessions.write')) return []
  const { start } = power.can, { flow } = power, moving = flow && flow.step !== 'refused' && flow.step !== 'late'
  if (start.ready || (moving && start.reason !== null)) return ['start']
  // Quem não liga máquinas recebe o motivo vazio.
  return start.reason === null && (isResting(power) || moving) ? ['ask'] : ['later']
}

const ids = new Map<string, string>()
/** Guarda o pedido. O mesmo pedido, tentado de novo depois de uma resposta que não chegou, leva o mesmo id: o painel o reconhece e a conversa começa uma vez só. */
export async function askWake(send: CloudSend, machine: string, way: Way, call?: Omit<WakeCall, 'id'>): Promise<WakeJob> {
  const key = JSON.stringify([machine, way, call]), id = ids.get(key) ?? uuid(), input: WakeInput = { start: way === 'start', ...(way === 'ask' ? { ask: true } : {}), ...(way === 'later' ? { untilMs: 12 * HOUR } : {}), ...(call ? { call: { ...call, id } } : {}) }
  ids.set(key, id)
  const { job } = await send<{ job: WakeJob }>(machineRoute(machine) + '/wake', input)
  ids.delete(key)
  // Recusado na hora: o motivo fica no campo, junto do texto que voltou.
  if (job.state === 'failed') { dismiss(job.id); throw new Error(job.why ? said(job.why) : job.title) }
  return job
}
/** Só a máquina, sem pedido: ligar agora, ou avisar quem pode. */
export const turnOn = async (send: CloudSend, machine: MachineView, way: Way): Promise<void> => { if (way === 'start') await startMachine(send, machine); else { await askWake(send, machine.id, 'ask'); toast(tr('Quem administra foi avisado.')) } }
export const cancelWake = (send: CloudSend, machine: string, job: string) => send(machineRoute(machine) + '/wake/' + encodeURIComponent(job), undefined, 'DELETE')

const SEEN = 'otg-pedidos-vistos'
const dismissed = createStore<string[]>((() => { try { return JSON.parse(saved.get(SEEN) ?? '[]') as string[] } catch { return [] } })())
/** Já resolvido por esta pessoa neste navegador: sai da tela. */
export function dismiss(id: string) { const next = [...dismissed.get().filter(item => item !== id), id].slice(-200); dismissed.set(next); saved.set(SEEN, JSON.stringify(next)) }

const watched = new Set<string>()
/** Os pedidos desta pessoa que ainda dizem algo: os abertos, os que não deram certo e os que acabaram de começar. */
export function useWaiting(machine: Pick<MachineView, 'id' | 'state' | 'power' | 'can' | 'role'>): WakeJob[] {
  const { id, power, can, role } = machine, gone = useStore(dismissed), now = useNow(60)
  const { data } = useJobs(id, Boolean(power) && role !== 'phone' && can.includes('sessions.write') && (isOut(machine) || power!.provider !== undefined))
  return (data?.items ?? []).filter(job => {
    if (isOpen(job)) { watched.add(job.id); return true }
    return !gone.includes(job.id) && (job.state === 'done' ? watched.has(job.id) || now - job.at < HOUR / 2 : now - job.at < 24 * HOUR)
  })
}
/** Deu errado e o texto ainda está aqui para voltar ao campo. Talvez entregue não conta: antes a pessoa confere a conversa. */
export const isLost = ({ state, call }: WakeJob) => Boolean(call) && (state === 'failed' || state === 'expired' || state === 'cancelled')
export const textOf = ({ call }: WakeJob) => typeof call?.body.text === 'string' ? call.body.text : ''

/** O que se sabe das máquinas paradas para começar uma conversa nelas: os projetos e as IAs do último retrato, na forma do inventário. */
export function useAsleep(machines: MachineView[]): Map<string, Inventory> {
  const device = useStore(access).devices[0]
  return useQueries({
    queries: machines.map(({ id }) => ({ queryKey: ['cloud', 'last', id], enabled: Boolean(device), retry: false, retryOnMount: false, staleTime: 60_000, queryFn: ({ signal }: { signal: AbortSignal }) => rootRequest<LastSeen>(device!, machineRoute(id) + '/last', undefined, { signal, keepSession: true }) })),
    combine: results => new Map(results.flatMap(({ data }, index): [string, Inventory][] => {
      const machine = machines[index]
      // Sem nenhuma IA conhecida não há como montar o pedido.
      return data && machine && resolveAgents({ agents: data.agents }).length ? [[machine.id, { machine: { id: machine.id, name: machine.name }, protocol: 3, projects: data.projects, agents: data.agents, sessions: [], pending: [] }]] : []
    })),
  })
}
