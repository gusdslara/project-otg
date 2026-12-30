import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTopLayer } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

/** reason: por que não dá agora. detail: o que muda ao escolher. head: no lugar do nome, quando ele tem mais que texto. */
export interface Option { key: string; name: string; icon?: LucideIcon; head?: ReactNode; badge?: string; detail?: string; reason?: string }

/** A partir de quantas opções a lista ganha busca. Com menos, o campo não abre o teclado do celular. */
const SEARCHABLE = 8

/** Um campo de escolha (combobox): setas, Enter e Esc funcionam, e digitar procura quando há opções demais para ler. */
export function Picker({ label, icon: Icon, options, value, text, onPick, search, none }: {
  label: string; icon: LucideIcon; options: Option[]; value?: string
  /** O que o campo mostra fechado. */
  text: string; onPick(key: string): void; search: string; /** Nada com o que foi digitado. */ none(term: string): string
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const close = () => { setOpen(false); setTerm('') }
  // O Esc fecha a lista, e não o diálogo onde ela está.
  useTopLayer(open, close)

  const many = options.length >= SEARCHABLE, words = term.trim().toLocaleLowerCase()
  const shown = options.filter(item => !words || (item.name + ' ' + (item.detail ?? '')).toLocaleLowerCase().includes(words))
  const free = shown.filter(item => !item.reason), at = Math.min(active, Math.max(0, free.length - 1)), empty = !options.length

  const show = () => { if (empty) return; setOpen(true); setActive(Math.max(0, free.findIndex(item => item.key === value))) }
  const pick = (key: string) => { onPick(key); close() }
  const move = (step: number) => {
    const next = (at + step + free.length) % free.length
    setActive(next)
    list.current?.querySelector('[data-key="' + CSS.escape(free[next]!.key) + '"]')?.scrollIntoView?.({ block: 'nearest' })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (!open) show(); else if (free.length) move(event.key === 'ArrowDown' ? 1 : -1) }
    else if (event.key === 'Enter' || (event.key === ' ' && !many)) { event.preventDefault(); if (!open) show(); else if (free[at]) pick(free[at].key) }
    else if (event.key === 'Escape' && open) { event.preventDefault(); close() }
  }
  return (
    <div className="grid min-w-0 content-start gap-1">
      <label htmlFor={id} className="text-sm font-medium text-muted">{label}</label>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input id={id} role="combobox" autoComplete="off" className="field w-full cursor-default truncate pl-9 pr-9" disabled={empty} readOnly={!many || !open}
          aria-expanded={open} aria-controls={open ? id + 'l' : undefined} aria-haspopup="listbox" aria-autocomplete={many ? 'list' : 'none'} aria-activedescendant={open && free[at] ? id + free[at].key : undefined}
          placeholder={open ? search : undefined} value={open && many ? term : text}
          onChange={event => { if (!open) return; setTerm(event.target.value); setActive(0) }} onClick={() => { if (!open) show(); else if (!many) close() }} onKeyDown={onKeyDown} onBlur={close} />
        <ChevronDown className={cn('pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted transition-transform', open && 'rotate-180')} aria-hidden />
      </div>
      {open ? (
        // O toque não tira o foco do campo: é ele que fecha a lista ao sair.
        <div ref={list} id={id + 'l'} role="listbox" aria-label={label} className="max-h-72 overflow-y-auto overscroll-contain rounded-xl border bg-surface p-1 shadow-lift" onMouseDown={event => event.preventDefault()}>
          {shown.map(item => {
            const on = item.key === value, about = item.reason ?? item.detail, Mark = item.icon
            return (
              <div key={item.key} id={id + item.key} data-key={item.key} role="option" aria-label={item.name} aria-describedby={about ? id + item.key + 'd' : undefined} aria-selected={on} aria-disabled={item.reason ? true : undefined} onClick={() => { if (!item.reason) pick(item.key) }}
                className={cn('flex min-h-9 cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm hover:bg-surface-2 pointer-coarse:min-h-11', free[at]?.key === item.key && 'bg-surface-2', on && 'font-medium text-accent-deep', item.reason && 'text-muted hover:bg-transparent')}>
                {Mark ? <Mark className="size-4 shrink-0 opacity-80" aria-hidden /> : null}
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">{item.head ?? <span className="min-w-0 truncate">{item.name}</span>}{item.badge ? <span data-root className="shrink-0 rounded-full border px-1.5 text-xs font-medium text-muted">{item.badge}</span> : null}</span>
                  {about ? <span id={id + item.key + 'd'} className="block text-xs font-normal text-muted">{about}</span> : null}
                </span>
                {on ? <Check className="size-4 shrink-0" aria-hidden /> : null}
              </div>
            )
          })}
          {shown.length ? null : <p className="px-2.5 py-3 text-sm text-muted">{none(term.trim())}</p>}
        </div>
      ) : null}
    </div>
  )
}
