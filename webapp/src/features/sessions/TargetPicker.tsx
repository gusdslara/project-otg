import { Check, ChevronDown, FolderGit2, FolderTree, MessageCircle } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Address, MachineName } from '@/components/Origin'
import { useTopLayer } from '@/components/ui/dialog'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'

/** Um lugar onde a conversa pode começar: um projeto ou a própria máquina (general). reason: por que não dá agora. */
export interface Target { key: string; name: string; general?: boolean; reason?: string; /** A pasta raiz, que guarda outros projetos. */ root?: boolean; /** Ainda não está nesta máquina: iniciar baixa o repositório. */ bring?: boolean }
export interface TargetGroup { machine: MachineView; /** O nome que a própria máquina dá. */ name: string; /** A máquina inteira fora de alcance: aparece uma linha só, desligada. */ reason?: string; items: Target[] }

/** A partir de quantos projetos a lista ganha busca. Com menos, o campo não abre o teclado do celular. */
const SEARCHABLE = 8

/**
 * Onde a conversa começa: por máquina, "Conversa geral" primeiro e depois os projetos. É um campo só (combobox): setas, Enter e Esc
 * funcionam, e digitar procura quando há projetos demais para ler.
 */
export function TargetPicker({ groups, value, onPick, empty }: { groups: TargetGroup[]; value?: string; onPick(key: string): void; /** O que o campo diz sem nenhum destino. */ empty: string }) {
  const t = useT()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const close = () => { setOpen(false); setTerm('') }
  // O Esc fecha a lista, e não o diálogo onde ela está.
  useTopLayer(open, close)

  const label = (group: TargetGroup, item: Target) => item.general ? t('Conversa geral em {{machine}}', { machine: group.name }) : item.name + (groups.length > 1 ? ' · ' + group.name : '')
  const search = groups.reduce((sum, group) => sum + group.items.filter(item => !item.general).length, 0) >= SEARCHABLE
  const words = term.trim().toLocaleLowerCase()
  const shown = groups.map(group => ({ ...group, items: group.items.filter(item => !words || label(group, item).toLocaleLowerCase().includes(words)) })).filter(group => group.items.length || (!words && group.reason))
  const free = shown.flatMap(group => group.reason ? [] : group.items.filter(item => !item.reason))
  const current = groups.flatMap(group => group.items.map(item => ({ group, item }))).find(({ item }) => item.key === value)
  const at = Math.min(active, Math.max(0, free.length - 1))
  const none = !groups.length

  const show = () => { if (none) return; setOpen(true); setActive(Math.max(0, free.findIndex(item => item.key === value))) }
  const pick = (key: string) => { onPick(key); close() }
  const move = (step: number) => {
    const next = (at + step + free.length) % free.length
    setActive(next)
    list.current?.querySelector('[data-key="' + CSS.escape(free[next]!.key) + '"]')?.scrollIntoView?.({ block: 'nearest' })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (!open) show(); else if (free.length) move(event.key === 'ArrowDown' ? 1 : -1) }
    else if (event.key === 'Enter' || (event.key === ' ' && !search)) { event.preventDefault(); if (!open) show(); else if (free[at]) pick(free[at].key) }
    else if (event.key === 'Escape' && open) { event.preventDefault(); close() }
  }
  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id} className="text-sm font-medium text-muted">{t('Onde')}</label>
      <div className="relative">
        {current?.item.general ? <MessageCircle className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /> : current?.item.root ? <FolderTree className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /> : <FolderGit2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />}
        <input id={id} role="combobox" autoComplete="off" className="field w-full cursor-default truncate pl-9 pr-9" disabled={none} readOnly={!search || !open}
          aria-expanded={open} aria-controls={open ? id + 'l' : undefined} aria-haspopup="listbox" aria-autocomplete={search ? 'list' : 'none'} aria-activedescendant={open && free[at] ? id + free[at].key : undefined}
          placeholder={open ? t('Buscar projeto') : undefined} value={open && search ? term : current ? label(current.group, current.item) : empty}
          onChange={event => { if (!open) return; setTerm(event.target.value); setActive(0) }} onClick={() => { if (!open) show(); else if (!search) close() }} onKeyDown={onKeyDown} onBlur={close} />
        <ChevronDown className={cn('pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </div>
      {open ? (
        // O toque não tira o foco do campo: é ele que fecha a lista ao sair.
        <div ref={list} id={id + 'l'} role="listbox" aria-label={t('Onde')} className="max-h-72 overflow-y-auto overscroll-contain rounded-xl border bg-surface p-1 shadow-lift" onMouseDown={event => event.preventDefault()}>
          {shown.map(group => {
            const head = id + 'g' + group.machine.id
            return (
              <div key={group.machine.id} role="group" aria-labelledby={head} className="border-b pb-1 last:border-0 last:pb-0">
                <div id={head} className={cn('flex min-w-0 flex-wrap items-center gap-x-2 px-2.5 pb-1 pt-2 text-xs', group.reason && 'text-muted')}><MachineName machine={group.machine} /><Address machine={group.machine} className="pointer-events-none" /></div>
                {group.reason ? <div role="option" aria-selected={false} aria-disabled className="px-2.5 pb-2 text-sm text-muted">{group.reason}</div>
                  : group.items.map(item => {
                    const Icon = item.general ? MessageCircle : item.root ? FolderTree : FolderGit2
                    const on = item.key === value
                    return (
                      <div key={item.key} id={id + item.key} data-key={item.key} role="option" aria-selected={on} aria-disabled={item.reason ? true : undefined} onClick={() => { if (!item.reason) pick(item.key) }}
                        className={cn('flex min-h-9 cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm hover:bg-surface-2 pointer-coarse:min-h-11', free[at]?.key === item.key && 'bg-surface-2', on && 'font-medium text-accent-deep', item.reason && 'text-muted hover:bg-transparent')}>
                        <Icon className="size-4 shrink-0 opacity-80" aria-hidden /><span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-1.5"><span className="min-w-0 truncate">{item.general ? t('Conversa geral') : item.name}</span>{item.bring ? <span data-bring className="shrink-0 rounded-full border px-1.5 text-xs font-medium text-muted">{t('Baixar aqui')}</span> : null}{item.root ? <span data-root className="shrink-0 rounded-full border px-1.5 text-xs font-medium text-muted">{t('Raiz')}</span> : null}</span>{item.reason ? <span className="block text-xs">{item.reason}</span> : null}</span>
                        {on ? <Check className="size-4 shrink-0" aria-hidden /> : null}
                      </div>
                    )
                  })}
              </div>
            )
          })}
          {shown.length ? null : <p className="px-2.5 py-3 text-sm text-muted">{t('Nenhum projeto com “{{term}}”.', { term: term.trim() })}</p>}
        </div>
      ) : null}
    </div>
  )
}
