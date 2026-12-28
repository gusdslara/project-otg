import { useQuery, useQueryClient } from '@tanstack/react-query'
import { kanbanDevice, liveFor } from '@/features/auth/access'
import { request, rootRequest } from '@/lib/api'
import { msg, tr } from '@/lib/i18n'
import { tell } from '@/lib/native'
import type { Board, KanbanProject } from '@/lib/types'
import { useDevice } from '@/live/hooks'
import { keys } from '@/live/live'
import { useMachine, usePerson } from '@/live/machines'
import type { DevInput, DevPolicy, DevReply, DevReport, DevServer, NamesReport } from '../../../../shared/dev'

export type * from '../../../../shared/dev'

/** Os servidores de dev de uma máquina. O evento "dev" manda reler. */
export function useDev(pc: string, enabled = true) {
  const device = useDevice(pc)
  const machine = useMachine(pc)
  return useQuery<DevReport>({
    queryKey: keys.machine(pc, 'dev'), enabled: enabled && Boolean(device) && machine.state === 'online' && !machine.outdated, staleTime: 15_000, retry: false, retryOnMount: false,
    queryFn: ({ signal }) => request<DevReport>(device!, 'dev', undefined, { signal }),
  })
}
/** Um pedido aos servidores de dev. A resposta traz o servidor como ficou: a tela não espera o evento para mostrar. */
export function useDevAct(pc: string) {
  const queries = useQueryClient()
  return async (body: DevInput): Promise<DevReply> => {
    const live = liveFor(pc)
    if (!live) throw new Error(tr('Máquina sem conexão.'))
    const reply = await request<DevReply>(live.device, 'dev', body)
    if ('server' in reply) queries.setQueryData<DevReport>(keys.machine(pc, 'dev'), report => report && { ...report, items: report.items.some(item => item.id === reply.server.id) ? report.items.map(item => item.id === reply.server.id ? reply.server : item) : [...report.items, reply.server] })
    if (body.action !== 'logs' && body.action !== 'ticket') void queries.invalidateQueries({ queryKey: keys.machine(pc, 'dev') })
    return reply
  }
}

export const namesKey = ['names'] as const
/** O caderno de nomes (DNS). É do painel, e não de uma máquina: vale também com ela desligada. Só administradores. */
export function useNames(enabled = true) {
  const person = usePerson()
  const device = kanbanDevice()
  return useQuery<NamesReport>({
    queryKey: namesKey, enabled: enabled && Boolean(device) && person.can('settings.manage'), staleTime: 15_000, retry: false, retryOnMount: false,
    queryFn: ({ signal }) => rootRequest<NamesReport>(device!, 'names', undefined, { signal }),
  })
}

export const policyName: Record<DevPolicy, { label: string; hint: string }> = {
  manual: { label: msg('Pelo botão'), hint: msg('Só liga e para quando alguém pede.') },
  session: { label: msg('Com a sessão do projeto'), hint: msg('Liga quando uma conversa do projeto trabalha e para depois de 30 minutos sem uso.') },
  always: { label: msg('Sempre'), hint: msg('Volta sozinho sempre que a máquina estiver ligada. Não segura a máquina ligada.') },
}
export const bare = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')
export const isOn = (server: Pick<DevServer, 'state'>) => server.state === 'running' || server.state === 'starting'
/** O principal do projeto antes dos outros, e os dos cards no fim. */
export const serversOf = (items: DevServer[] | undefined, project: string) => (items ?? []).filter(item => item.project === project).sort((a, b) => Number(Boolean(a.card)) - Number(Boolean(b.card)) || Number(b.name === 'web') - Number(a.name === 'web') || a.name.localeCompare(b.name))
/** O que abre a partir de uma conversa ou de um card: o servidor dela; sem um, o principal do projeto. Só o que tem endereço e está ligado. */
export function serverFor(items: DevServer[] | undefined, { project, session, card }: { project?: string; session?: string; card?: string }): DevServer | undefined {
  const open = (items ?? []).filter(item => item.url && isOn(item))
  return (card && open.find(item => item.card === card)) || (session && open.find(item => item.session === session)) || (project && serversOf(open, project).find(item => !item.card)) || undefined
}
/** O domínio da conta em que um endereço mora: o mais específico deles. */
export const zoneOf = (host: string | undefined, zones: NamesReport['zones']) => host === undefined ? undefined : zones.map(item => item.name).filter(name => host === name || host.endsWith('.' + name)).sort((a, b) => b.length - a.length)[0]
export const fullName = ({ name, zone }: { name: string; zone: string }) => name === '@' ? zone : name + '.' + zone
/** O projeto do quadro que é este da máquina. */
export const onBoard = (board: Pick<Board, 'projects'> | undefined, project: { id: string; name: string; machine: string; repo?: string; path?: string }): KanbanProject | undefined =>
  board?.projects.find(item => item.id === project.id || Boolean(item.repo && item.repo === project.repo)) ?? board?.projects.find(item => item.host === project.machine && item.name === project.name)

/**
 * Abrir um endereço do time. No navegador o link basta: sem entrada, o porteiro leva ao painel, que devolve com ela. No app Android o
 * endereço abre em outro navegador, onde a pessoa pode não ter entrado: ele leva uma entrada de uso único.
 */
export async function openInApp(server: DevServer, act: (body: DevInput) => Promise<DevReply>): Promise<void> {
  const reply = server.access === 'team' ? await act({ action: 'ticket', id: server.id }) : undefined
  tell('openExternal', reply && 'url' in reply ? reply.url : server.url!)
}

// ---------- o comando, escrito numa linha ----------

/** Só separa em palavras, com aspas: nada aqui passa por um shell. */
export function words(line: string): string[] {
  const found: string[] = []
  let word: string | undefined, quote = ''
  for (const char of line.trim()) {
    if (quote) { if (char === quote) quote = ''; else word += char }
    else if (char === '"' || char === "'") { quote = char; word ??= '' }
    else if (/\s/.test(char)) { if (word !== undefined) found.push(word); word = undefined }
    else word = (word ?? '') + char
  }
  return word === undefined ? found : [...found, word]
}
export const written = (command: string[] | undefined) => (command ?? []).map(word => word && !/[\s"']/.test(word) ? word : word.includes('"') ? "'" + word + "'" : '"' + word + '"').join(' ')
/** Um nome que serve de parte do endereço. */
export const labelOf = (name: string) => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
