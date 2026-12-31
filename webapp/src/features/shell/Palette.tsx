import { Command } from 'cmdk'
import { useQuery } from '@tanstack/react-query'
import { Ban, FolderGit2, FolderTree, KeyRound, Mic, Settings, SquareKanban, SquarePlus, SquareTerminal, type LucideIcon } from 'lucide-react'
import { Dialog as Radix } from 'radix-ui'
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react'
import { iconOf } from '@/components/Origin'
import { Brand } from '@/components/Brand'
import { Mono } from '@/components/ui/basics'
import { useReturnFocus, useTopLayer } from '@/components/ui/dialog'
import { useBoard } from '@/features/kanban/api'
import { columnLabel, placeOf } from '@/features/kanban/model'
import { newSession } from '@/features/sessions/NewSession'
import { bestPlace, choicesOf } from '@/features/sessions/places'
import { agentNames } from '@/lib/agents'
import { request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { createStore, useStore } from '@/lib/store'
import { useFleet } from '@/live/hooks'
import { GENERAL_PROJECT } from '@/live/live'
import { useMachines, usePerson } from '@/live/machines'
import { openCommand } from './CommandDialog'
import { useFinanceAccess } from '@/features/finance/api'
import { chatPath, financeItem, machinePath, navItems, NewSessionIcon, terminalPath } from './nav'

export const paletteOpen = createStore(false)
export interface SearchHit { session: string; title: string; project: string; agent: string; at: number; snippet?: string; pc: string }

/** Procura no histórico inteiro das máquinas, inclusive nas sessões que não cabem no inventário. */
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

function Item({ icon: Icon, brand, children, onSelect, value, extra }: { icon?: LucideIcon; brand?: string; children: ReactNode; onSelect(): void; value: string; extra?: ReactNode }) {
  return (
    <Command.Item value={value} onSelect={() => { paletteOpen.set(false); onSelect() }} className="flex min-h-10 cursor-default items-center gap-3 rounded-lg px-3 py-1.5 text-sm data-[selected=true]:bg-surface-2 pointer-coarse:min-h-12">
      {Icon ? <Icon className="size-4 shrink-0 text-muted" aria-hidden /> : brand ? <Brand id={brand} title="" /> : null}<span className="min-w-0 flex-1 truncate">{children}</span>{extra}
    </Command.Item>
  )
}

/** Ctrl K: sessões, projetos, cards, máquinas e ações. go navega; quem liga o atalho é o useShortcuts. */
export function Palette({ go }: { go(path: string): void }) {
  const t = useT()
  const open = useStore(paletteOpen)
  const top = useTopLayer(open, () => paletteOpen.set(false))
  const returnFocus = useReturnFocus(open)
  return (
    <Radix.Root open={open} onOpenChange={next => paletteOpen.set(next)}>
      <Radix.Portal>
        <div aria-hidden className="fixed inset-0 z-40 bg-black/45" />
        <Radix.Content aria-describedby={undefined} {...top} onCloseAutoFocus={returnFocus} className="fixed inset-x-3 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto max-w-xl animate-pop overflow-hidden rounded-2xl border bg-surface shadow-lift outline-none sm:top-[12vh]">
          <Radix.Title className="sr-only">{t('Buscar e executar')}</Radix.Title>
          <PaletteBody go={go} />
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
function PaletteBody({ go }: { go(path: string): void }) {
  const t = useT()
  const fleet = useFleet()
  const board = useBoard()
  const { machines } = useMachines()
  const person = usePerson()
  const [term, setTerm] = useState('')
  const deferred = useDeferredValue(term.trim())
  const search = useSessionSearch(deferred)
  const listed = new Set(fleet.sessions.map(s => s.pc + s.id))
  const deep = (search.data ?? []).filter(hit => !listed.has(hit.pc + hit.session) || hit.snippet).slice(0, 12)
  const group = '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted'
  const projectName = (pc: string, id: string) => fleet.projects.find(p => p.pc === pc && p.id === id)?.name ?? (id === GENERAL_PROJECT ? t('Conversa geral') : id)
  const choices = useMemo(() => choicesOf(fleet.projects), [fleet.projects])
  const write = person.may('sessions.write'), finance = useFinanceAccess()
  return (
    <Command label={t('Buscar e executar')} loop>
      <Command.Input value={term} onValueChange={setTerm} autoFocus placeholder={t('Buscar sessões, projetos, cards e ações')} className="h-13 w-full rounded-t-2xl border-b border-control bg-transparent px-4 text-base -outline-offset-2" />
      <Command.List label={t('Resultados')} className="max-h-[min(60dvh,28rem)] overflow-y-auto overscroll-contain p-1.5">
        <Command.Empty className="px-3 py-8 text-center text-sm text-muted">{search.isFetching ? t('Procurando nas conversas…') : t('Nada encontrado.')}</Command.Empty>
        <Command.Group heading={t('Ações')} className={group}>
          {write ? <Item icon={NewSessionIcon} value={'nova sessão conversa iniciar agente ' + t('Nova sessão')} onSelect={() => newSession()}>{t('Nova sessão')}</Item> : null}
          {person.may('cards.create') ? <Item icon={SquarePlus} value={'novo card kanban criar tarefa ' + t('Novo card')} onSelect={() => go('/kanban?novo=1')}>{t('Novo card')}</Item> : null}
          {write ? <Item icon={Mic} value={'comando rápido voz interpretar ' + t('Comando rápido')} onSelect={() => openCommand(t('Comando rápido').toLocaleLowerCase().startsWith(term.trim().toLocaleLowerCase()) ? '' : term)}>{t('Comando rápido')}</Item> : null}
          {person.may('cards.manage') ? <Item icon={Ban} value={'parada geral pausar automação kanban ' + t('Parada geral do Kanban')} onSelect={() => go('/kanban')}>{t('Parada geral do Kanban')}</Item> : null}
          {[...navItems.filter(item => !('needs' in item) || person.may(item.needs)), ...(finance.view ? [financeItem] : [])].map(item => <Item key={item.to} icon={item.icon} value={'ir para ' + t(item.label)} onSelect={() => go(item.to)}>{t(item.label)}</Item>)}
          <Item icon={Settings} value={'ir para ' + t('Ajustes')} onSelect={() => go('/ajustes')}>{t('Ajustes')}</Item>
          {machines.some(machine => machine.can.includes('tools.manage')) ? <Item icon={KeyRound} value={'conectar conta login entrar claude codex antigravity agy github google drive ' + t('Contas e Drive')} onSelect={() => go('/ajustes/contas')}>{t('Contas e Drive')}</Item> : null}
        </Command.Group>
        {term && person.may('machines.view') ? <Command.Group heading={t('Máquinas')} className={group}>
          {machines.map(machine => <Item key={machine.id} icon={iconOf(machine)} value={'máquina ' + machine.name + ' ' + machine.id} onSelect={() => go(machinePath(machine.id))}>{machine.name}</Item>)}
          {machines.filter(machine => machine.state === 'online' && !machine.outdated && machine.can.includes('terminal.open')).map(machine => <Item key={'t' + machine.id} icon={SquareTerminal} value={'terminal ' + machine.name + ' ' + machine.id} onSelect={() => go(terminalPath(machine.id))}>{t('Terminal em {{machine}}', { machine: machine.name })}</Item>)}
        </Command.Group> : null}
        {term && write ? <Command.Group heading={t('Projetos')} className={group}>
          {choices.slice(0, 200).map(item => { const names = [...new Set(item.places.map(at => at.pcName))], at = bestPlace(item, machines)
            return <Item key={item.key} icon={item.root ? FolderTree : FolderGit2} value={'projeto ' + item.name + ' ' + names.join(' ') + ' ' + item.key} onSelect={() => newSession({ pc: at.pc, project: at.id })} extra={<Mono className="max-w-40 truncate">{names.join(' · ')}</Mono>}>{item.name}</Item> })}
        </Command.Group> : null}
        {board.data?.cards.length ? <Command.Group heading={t('Cards')} className={group}>
          {board.data.cards.slice(0, 200).map(card => <Item key={card.id} icon={SquareKanban} value={'card #' + card.number + ' ' + card.title + ' ' + card.project.name} onSelect={() => go('/kanban/' + card.id)} extra={<Mono>{columnLabel(placeOf(card))}</Mono>}>{'#' + card.number + ' ' + card.title}</Item>)}
        </Command.Group> : null}
        <Command.Group heading={t('Sessões')} className={group}>
          {fleet.sessions.slice(0, term ? 300 : 12).map(s => (
            <Item key={s.pc + s.id} brand={s.agent} value={'sessão ' + s.title + ' ' + projectName(s.pc, s.project) + ' ' + (agentNames[s.agent] ?? s.agent) + ' ' + s.id} onSelect={() => go(chatPath(s.pc, s.id))} extra={<Mono className="max-w-32 truncate">{s.kind === 'general' ? t('Conversa geral') : projectName(s.pc, s.project)}</Mono>}>{s.title}</Item>
          ))}
        </Command.Group>
        {deep.length ? <Command.Group heading={t('No texto das conversas')} className={group}>
          {deep.map(hit => <Item key={'hit' + hit.pc + hit.session} brand={hit.agent} value={term + ' trecho ' + hit.title + ' ' + hit.session} onSelect={() => go(chatPath(hit.pc, hit.session))} extra={<Mono className="max-w-32 truncate">{projectName(hit.pc, hit.project)}</Mono>}>{hit.title}{hit.snippet ? <span className="text-muted"> · {hit.snippet}</span> : null}</Item>)}
        </Command.Group> : null}
      </Command.List>
    </Command>
  )
}
