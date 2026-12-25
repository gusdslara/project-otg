import { Command } from 'cmdk'
import { useQuery } from '@tanstack/react-query'
import { Ban, FolderGit2, Mic, Plus, SquareKanban, SquarePlus, type LucideIcon } from 'lucide-react'
import { Dialog as Radix } from 'radix-ui'
import { useDeferredValue, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { Badge, Mono } from '@/components/ui/basics'
import { useReturnFocus, useTopLayer } from '@/components/ui/dialog'
import { agentNames } from '@/lib/agents'
import { request } from '@/lib/api'
import { createStore, useStore } from '@/lib/store'
import { useBoard } from '@/features/kanban/api'
import { columnLabel } from '@/features/kanban/model'
import { newSession } from '@/features/sessions/NewSession'
import { useFleet } from '@/live/hooks'
import { openCommand } from './CommandDialog'
import { chatPath, navItems } from './nav'

export const paletteOpen = createStore(false)
export interface SearchHit { session: string; title: string; project: string; agent: string; at: number; snippet?: string; pc: string }

/** Procura no histórico inteiro dos PCs, inclusive nas sessões que não cabem no inventário. */
export function useSessionSearch(term: string, enabled = true) {
  const fleet = useFleet()
  const devices = fleet.devices.filter(d => !fleet.offline.has(d.id))
  return useQuery({
    queryKey: ['search', term, devices.map(d => d.id)], enabled: enabled && term.length >= 2, staleTime: 15_000, retry: false,
    queryFn: async ({ signal }) => {
      const found = await Promise.allSettled(devices.map(async device => {
        const { items } = await request<{ items: Omit<SearchHit, 'pc'>[] }>(device, 'search?q=' + encodeURIComponent(term), undefined, { signal })
        return items.map(item => ({ ...item, pc: device.id }))
      }))
      if (found.length && found.every(f => f.status === 'rejected')) throw (found[0] as PromiseRejectedResult).reason
      return found.flatMap(f => f.status === 'fulfilled' ? f.value : []).sort((a, b) => b.at - a.at)
    },
  })
}

function Item({ icon: Icon, children, onSelect, value, extra }: { icon?: LucideIcon; children: ReactNode; onSelect(): void; value: string; extra?: ReactNode }) {
  return (
    <Command.Item value={value} onSelect={() => { paletteOpen.set(false); onSelect() }} className="flex min-h-10 cursor-default items-center gap-3 rounded-lg px-3 py-1.5 text-sm data-[selected=true]:bg-surface-2 pointer-coarse:min-h-12">
      {Icon ? <Icon className="size-4 shrink-0 text-muted" aria-hidden /> : null}<span className="min-w-0 flex-1 truncate">{children}</span>{extra}
    </Command.Item>
  )
}

export function Palette() {
  const open = useStore(paletteOpen)
  const top = useTopLayer(open, () => paletteOpen.set(false))
  const returnFocus = useReturnFocus(open)
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); paletteOpen.set(value => !value) }
    }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [])
  return (
    <Radix.Root open={open} onOpenChange={next => paletteOpen.set(next)}>
      <Radix.Portal>
        <div aria-hidden className="fixed inset-0 z-40 bg-black/45" />
        <Radix.Content aria-describedby={undefined} {...top} onCloseAutoFocus={returnFocus} className="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto max-w-xl animate-pop overflow-hidden rounded-2xl border bg-surface shadow-lift outline-none sm:top-[12vh]">
          <Radix.Title className="sr-only">Buscar e executar</Radix.Title>
          <PaletteBody />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
function PaletteBody() {
  const navigate = useNavigate()
  const fleet = useFleet()
  const board = useBoard()
  const [term, setTerm] = useState('')
  const deferred = useDeferredValue(term.trim())
  const search = useSessionSearch(deferred)
  const listed = new Set(fleet.sessions.map(s => s.pc + s.id))
  const deep = (search.data ?? []).filter(hit => !listed.has(hit.pc + hit.session) || hit.snippet).slice(0, 12)
  const group = '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted'
  const projectName = (pc: string, id: string) => fleet.projects.find(p => p.pc === pc && p.id === id)?.name ?? id
  return (
    <Command label="Buscar e executar" loop>
      <Command.Input value={term} onValueChange={setTerm} autoFocus placeholder="Buscar sessões, projetos, cards e ações" className="h-13 w-full rounded-t-2xl border-b border-control bg-transparent px-4 text-base -outline-offset-2" />
      <Command.List className="max-h-[min(60dvh,28rem)] overflow-y-auto overscroll-contain p-1.5">
        <Command.Empty className="px-3 py-8 text-center text-sm text-muted">{search.isFetching ? 'Procurando nas conversas…' : 'Nada encontrado.'}</Command.Empty>
        <Command.Group heading="Ações" className={group}>
          <Item icon={Plus} value="nova sessão conversa iniciar" onSelect={() => newSession()}>Nova sessão</Item>
          <Item icon={SquarePlus} value="novo card kanban criar tarefa" onSelect={() => void navigate('/kanban?novo=1')}>Novo card</Item>
          <Item icon={Mic} value="comando rápido voz interpretar" onSelect={() => openCommand(term)}>Comando rápido</Item>
          <Item icon={Ban} value="parada geral pausar automação kanban" onSelect={() => void navigate('/kanban')}>Parada geral do Kanban</Item>
          {navItems.map(item => <Item key={item.to} icon={item.icon} value={'ir para ' + item.label} onSelect={() => void navigate(item.to)}>{item.label}</Item>)}
        </Command.Group>
        {term ? <Command.Group heading="Projetos" className={group}>
          {fleet.projects.slice(0, 200).map(p => <Item key={p.pc + p.id} icon={FolderGit2} value={'projeto ' + p.name + ' ' + p.pcName + ' ' + p.id} onSelect={() => newSession({ pc: p.pc, project: p.id })} extra={<Mono>{p.pcName}</Mono>}>{p.name}</Item>)}
        </Command.Group> : null}
        {board.data?.cards.length ? <Command.Group heading="Cards" className={group}>
          {board.data.cards.slice(0, 200).map(card => <Item key={card.id} icon={SquareKanban} value={'card #' + card.number + ' ' + card.title + ' ' + card.project.name} onSelect={() => void navigate('/kanban/' + card.id)} extra={<Mono>{columnLabel(card.column)}</Mono>}>{'#' + card.number + ' ' + card.title}</Item>)}
        </Command.Group> : null}
        <Command.Group heading="Sessões" className={group}>
          {fleet.sessions.slice(0, term ? 300 : 12).map(s => (
            <Item key={s.pc + s.id} value={'sessão ' + s.title + ' ' + projectName(s.pc, s.project) + ' ' + (agentNames[s.agent] ?? s.agent) + ' ' + s.id} onSelect={() => void navigate(chatPath(s.pc, s.id))} extra={<Mono className="max-w-32 truncate">{projectName(s.pc, s.project)}</Mono>}>{s.title}</Item>
          ))}
        </Command.Group>
        {deep.length ? <Command.Group heading="No texto das conversas" className={group}>
          {deep.map(hit => <Item key={'hit' + hit.pc + hit.session} value={term + ' trecho ' + hit.title + ' ' + hit.session} onSelect={() => void navigate(chatPath(hit.pc, hit.session))} extra={<Badge>{agentNames[hit.agent] ?? hit.agent}</Badge>}>{hit.title}{hit.snippet ? <span className="text-muted"> · {hit.snippet}</span> : null}</Item>)}
        </Command.Group> : null}
      </Command.List>
    </Command>
  )
}
