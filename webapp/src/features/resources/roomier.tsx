import { useQuery } from '@tanstack/react-query'
import { ArrowRightLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { agentIn } from '@/features/chat/model'
import { request } from '@/lib/api'
import { agentChoice, resolveAgents } from '@/lib/agents'
import { useT } from '@/lib/i18n'
import { repoOf } from '@/lib/sameProject'
import type { Device, GitStatus, Inventory } from '@/lib/types'
import type { ProjectRow } from '@/live/hooks'
import type { MachineView } from '@/live/machines'

/** Um pedido novo esperaria nesta máquina, e ela aceita que ele vá para outra. */
export const isFull = (inventory: Inventory | undefined) => Boolean(inventory?.resources?.full && inventory.resources.move !== false)

/** O mesmo projeto, por repositório, em outra máquina ligada, com folga e com o mesmo agente pronto. Sem nenhuma, o pedido espera a vez onde está. */
export function roomier(project: ProjectRow, agent: string, projects: ProjectRow[], machines: MachineView[], inventories: ReadonlyMap<string, Inventory>): ProjectRow | undefined {
  const repo = repoOf(project)
  if (!repo || !isFull(inventories.get(project.pc))) return
  const held = (pc: string) => inventories.get(pc)?.resources?.held ?? 0
  return projects.filter(item => {
    const machine = machines.find(found => found.id === item.pc), inventory = inventories.get(item.pc)
    if (item.pc === project.pc || item.available === false || repoOf(item) !== repo || !machine || machine.state !== 'online' || machine.outdated || machine.role === 'phone' || !machine.can.includes('sessions.write') || !inventory?.resources || inventory.resources.full || inventory.resources.level !== 'ok') return false
    const found = resolveAgents(inventory).find(choice => choice.id === agent)
    return Boolean(found && agentChoice(agentIn(found, item)).enabled)
  }).sort((a, b) => held(a.pc) - held(b.pc) || a.pc.localeCompare(b.pc))[0]
}

/**
 * Sem outra máquina com o projeto: a de mais folga, ligada e com o agente pronto, entre as que podem baixá-lo (fits).
 * must: a máquina dele nem está no ar. Aí vale também a que está cheia, por último: esperar a vez nela é melhor que não começar.
 */
export function emptier(from: string, agent: string, machines: MachineView[], inventories: ReadonlyMap<string, Inventory>, fits: (machine: MachineView) => boolean, must = false): string | undefined {
  const tight = (pc: string) => { const resources = inventories.get(pc)?.resources; return !resources || Boolean(resources.full) || resources.level !== 'ok' }
  const held = (pc: string) => inventories.get(pc)?.resources?.held ?? 0
  return machines.filter(machine => {
    const inventory = inventories.get(machine.id)
    if (machine.id === from || machine.state !== 'online' || machine.outdated || machine.role === 'phone' || !machine.can.includes('sessions.write') || !inventory || (!must && tight(machine.id)) || !fits(machine)) return false
    const found = resolveAgents(inventory).find(choice => choice.id === agent)
    return Boolean(found && agentChoice(agentIn(found, undefined)).enabled)
  }).sort((a, b) => Number(tight(a.id)) - Number(tight(b.id)) || Number(a.role === 'deploy') - Number(b.role === 'deploy') || held(a.id) - held(b.id) || a.id.localeCompare(b.id))[0]?.id
}

/** Diz antes de enviar para onde o pedido vai, por quê, e o que não vai junto. off: por que o projeto não abre na máquina dele; sem isso, ela só está cheia. */
export function MovedNotice({ from, to, device, off, onStay }: { from: ProjectRow; to: ProjectRow; device: Device | undefined; off?: string; /** Sem isto, ficar nela não começaria nada. */ onStay?(): void }) {
  const t = useT(), target = { project: from.id }
  const git = useQuery({ queryKey: ['git', from.pc, target, 'status'], enabled: Boolean(device) && !off, retry: false, staleTime: 20_000, queryFn: ({ signal }) => request<GitStatus>(device!, 'git', { target, action: 'status' }, { signal }) })
  // De uma máquina fora do ar não dá para saber o que ficou por enviar.
  const left = Boolean(off) || (git.data?.files.length ?? 0) > 0 || (git.data?.ahead ?? 0) > 0
  return (
    <div role="status" data-tone="info" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-tone bg-tone-soft px-3.5 py-2 text-sm">
      <ArrowRightLeft className="size-4 shrink-0 text-tone-ink" aria-hidden />
      <p className="min-w-0 flex-1 basis-56"><span className="font-medium">{off ? t('{{from}} não abre este projeto agora: o pedido vai para {{to}}.', { from: from.pcName, to: to.pcName }) : t('{{from}} está cheia: este pedido vai para {{to}}.', { from: from.pcName, to: to.pcName })}</span>{off ? ' ' + off : null}{left ? ' ' + t('As mudanças de {{from}} que ainda não foram enviadas ao repositório não vão junto.', { from: from.pcName }) : null}</p>
      {onStay ? <Button size="sm" onClick={onStay}>{t('Ficar em {{machine}}', { machine: from.pcName })}</Button> : null}
    </div>
  )
}
