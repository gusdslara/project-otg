import { useQueries } from '@tanstack/react-query'
import { OPERATIONS, type HostReply, type OpParams, type Tool } from '@/lib/contract'
import { isAsleep } from '@/features/cloud/moment'
import { msg, tr } from '@/lib/i18n'
import { request } from '@/lib/api'
import { dayName } from '@/lib/time'
import { useDevices } from '@/live/hooks'
import { keys } from '@/live/live'
import { opsLock } from '@/features/machines/UnitRow'
import { useMachines, type MachineView } from '@/live/machines'

export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export type AgentId = OpParams['agent.connect']['agent']
export const GROUPS: { id: Tool['group']; label: string }[] = [{ id: 'agents', label: msg('Agentes e contas') }, { id: 'code', label: msg('Código') }, { id: 'languages', label: msg('Linguagens') }, { id: 'databases', label: msg('Bancos de dados') }]
/** O que o servidor instala em várias versões, lado a lado. As outras linguagens vêm do sistema, em uma versão só. */
const MANY = new Set(['nodejs', 'bun', 'java', 'go', 'python', 'rust', 'dotnet', 'deno'])
export const hasVersions = (tool: Tool) => Boolean(tool.versions?.length) || MANY.has(tool.id)
/** Quem o OTG usa para trocar e tirar versões. A versão que veio com o sistema não é de nenhum deles. */
const MANAGERS = new Set(['nvm', 'SDKMAN', 'rustup', 'mise'])
export const isManaged = (version: { from?: string }) => MANAGERS.has(version.from ?? '')

const sources: Record<string, string> = { 'instalador oficial': msg('instalador oficial'), 'instalado à mão': msg('instalado à mão'), sistema: msg('sistema') }
/** De onde veio: o nome do gerenciador é igual em todo idioma; o resto se traduz. */
export const fromText = (from: string) => sources[from] ? tr(sources[from]) : from

/** O servidor diz o que a ferramenta aceita; o que esta pessoa pode fazer na máquina sai do acesso dela. */
export const forMe = (tool: Tool, machine: MachineView): Tool => ({ ...tool, actions: tool.actions.filter(op => machine.can.includes(OPERATIONS[op].can)) })

/** Por que nada aqui responde agora. A máquina pode sair do ar com o painel aberto: o que a pessoa digitou fica no campo até ela voltar. */
export const heldBy = (machine: MachineView): string | undefined => machine.state !== 'online' ? isAsleep(machine) ? tr('A máquina não está ligada agora.') : tr('Máquina sem conexão.') : machine.outdated ? tr('Atualize o OTG desta máquina') : opsLock(machine)

/** Existe uma mais nova que a daqui. */
export const isOld = (tool: Tool) => tool.installed && Boolean(tool.latest) && tool.latest !== tool.version
/** E o OTG consegue trazê-la. */
export const canUpdate = (tool: Tool) => isOld(tool) && tool.actions.includes('tool.update')
export const needsLogin = (tool: Tool) => tool.installed && Boolean(tool.login) && tool.login!.state !== 'ok'
/** As que já estão, os três agentes e o que algum projeto pede e falta. O resto fica atrás de "Instalar outra". */
export const isShown = (tool: Tool) => tool.installed || tool.group === 'agents' || tool.usedBy.length > 0

export const loginText = ({ state, account }: Pick<NonNullable<Tool['login']>, 'state' | 'account'>) => state === 'ok' ? account ?? tr('conectada') : state === 'expired' ? tr('a conta expirou') : tr('sem conta conectada')
/** Uma das contas do GitLab deixou de valer, mesmo com outra funcionando. */
export const lapsed = (login: Tool['login']) => Boolean(login?.servers?.some(item => item.state !== 'ok'))
/** As contas do GitLab: uma em cada servidor, com a que pede atenção na frente. Uma só, no gitlab.com, aparece como a do GitHub. */
export const serversText = (login: NonNullable<Tool['login']>) => {
  const servers = [...login.servers ?? []].sort((a, b) => Number(a.state === 'ok') - Number(b.state === 'ok'))
  return servers.length > 1 || servers.some(({ host }) => host !== 'gitlab.com') ? servers.map(item => item.host + ': ' + loginText(item)).join(' · ') : loginText(login)
}
/** Da chave só se sabe quando foi guardada: ela não volta da máquina. */
export const keyText = (login: { keySavedAt?: number } | undefined) => login?.keySavedAt ? tr('Chave salva: {{day}}', { day: dayName(login.keySavedAt) }) : ''

export interface Elsewhere { machine: MachineView; tool: Tool }
/** A mesma ferramenta nas outras máquinas ligadas, para comparar a versão e saber onde falta entrar na conta. */
export function useElsewhere(pc: string): (id: string) => Elsewhere[] {
  const devices = useDevices()
  const { machines } = useMachines()
  const others = machines.filter(item => item.id !== pc && item.state === 'online' && !item.outdated && item.can.includes('machines.view') && devices.some(device => device.id === item.id))
  const found = useQueries({ queries: others.map(({ id }) => ({
    queryKey: keys.machine(id, 'tools'), staleTime: 5 * 60_000, retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) => request<HostReply['GET tools']>(devices.find(device => device.id === id)!, 'tools', undefined, { signal }),
  })) })
  return id => others.flatMap((machine, index) => { const tool = found[index]?.data?.items.find(item => item.id === id); return tool ? [{ machine, tool }] : [] })
}
