import { useQueries } from '@tanstack/react-query'
import { Bot, GitBranch, FolderGit2, Server, type LucideIcon } from 'lucide-react'
import { needsLogin, type AgentId } from '@/features/tools/tools'
import { request } from '@/lib/api'
import type { HostReply, Tool } from '@/lib/contract'
import { msg } from '@/lib/i18n'
import { useDevices, useFleet } from '@/live/hooks'
import { GENERAL_PROJECT, keys } from '@/live/live'
import { useMachines, type MachineView } from '@/live/machines'

export type StartId = 'onde' | 'ias' | 'codigo' | 'projeto'
export const AIS = ['claude', 'codex', 'antigravity'] as const satisfies readonly AgentId[]
export const FORGES = ['github', 'gitlab'] as const satisfies readonly AgentId[]
/** O guia do primeiro uso. A conta já existe quando ele abre: sem ela não se entra. O terminal tem os mesmos passos, em src/guide/terminal.ts. */
export const START: readonly { id: StartId; title: string; why: string; icon: LucideIcon; essential?: true }[] = [
  { id: 'onde', title: msg('Onde ele vai rodar'), why: msg('As IAs trabalham dentro de um computador seu, com os seus arquivos. Este passo confere se há pelo menos um conectado.'), icon: Server },
  { id: 'ias', title: msg('Conectar as IAs'), why: msg('É o essencial: sem uma IA conectada, nada acontece aqui. Uma já basta, e as outras podem entrar depois.'), icon: Bot, essential: true },
  { id: 'codigo', title: msg('GitHub ou GitLab'), why: msg('Com a conta conectada, a IA baixa os seus repositórios privados, envia o que fez e abre pull requests. Sem ela, ainda dá para trabalhar nas pastas desta máquina.'), icon: GitBranch },
  { id: 'projeto', title: msg('O primeiro projeto'), why: msg('Um projeto é uma pasta em que a IA trabalha. Traga um repositório ou escolha uma pasta que já existe.'), icon: FolderGit2 },
]
export const READY = 'pronto'
export const stepPath = (id: StartId | typeof READY) => '/comecar/' + id

const connected = (tools: readonly Tool[], ids: readonly AgentId[]) => tools.filter(tool => (ids as readonly string[]).includes(tool.id) && tool.installed && Boolean(tool.login) && !needsLogin(tool))
/** O que já está feito, pelo que as máquinas dizem agora. Nada aqui é lembrado: uma conta que venceu volta a faltar. */
export function checks({ machines, tools, projects }: { machines: readonly Pick<MachineView, 'name' | 'state'>[]; tools: readonly Tool[]; projects: readonly { id: string; name: string }[] }): Record<StartId, string[]> {
  const names = (ids: readonly AgentId[]) => [...new Set(connected(tools, ids).map(tool => tool.name))]
  return {
    onde: machines.filter(machine => machine.state === 'online').map(machine => machine.name), ias: names(AIS), codigo: names(FORGES),
    projeto: [...new Set(projects.filter(project => project.id !== GENERAL_PROJECT).map(project => project.name))],
  }
}
export function useStart() {
  const devices = useDevices(), { machines, loading } = useMachines(), { projects } = useFleet(true)
  const asked = machines.filter(machine => machine.state === 'online' && !machine.outdated && machine.can.includes('machines.view') && devices.some(device => device.id === machine.id))
  const found = useQueries({ queries: asked.map(({ id }) => ({
    queryKey: keys.machine(id, 'tools'), staleTime: 60_000, retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) => request<HostReply['GET tools']>(devices.find(device => device.id === id)!, 'tools', undefined, { signal }),
  })) })
  return { machines, loading: loading || found.some(item => item.isPending), done: checks({ machines, projects, tools: found.flatMap(item => item.data?.items ?? []) }) }
}
/** Um painel que só abre neste computador: nenhuma outra máquina consegue chegar até ele. */
export const onlyHere = (hostname = location.hostname) => /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/.test(hostname)
