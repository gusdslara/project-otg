import { Check, ChevronDown } from 'lucide-react'
import { Popover as Radix } from 'radix-ui'
import { Fragment, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent } from 'react'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

interface Item { index: number; value: string; label: string; disabled: boolean; group?: string }
const read = (select: HTMLSelectElement): Item[] => [...select.options].map((option, index) => {
  const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null
  return { index, value: option.value, label: option.label || option.text, disabled: option.disabled || Boolean(group?.disabled), ...(group?.label ? { group: group.label } : {}) }
})
/** O nome do campo, para a lista ter o mesmo: o aria-label ou o primeiro texto do rótulo que o envolve. */
const nameOf = (select: HTMLSelectElement) => select.getAttribute('aria-label') ?? select.labels?.[0]?.firstElementChild?.textContent ?? ''
const OPENERS = new Set(['Enter', ' ', 'ArrowDown', 'ArrowUp', 'F4'])

/**
 * A caixa de escolha do console. Por baixo continua sendo um <select>: o rótulo, o formulário, o `required` e o leitor de tela
 * são os do navegador, e quem a usa escreve <option> como sempre. O que muda é a lista que abre: em vez da janela do sistema,
 * uma lista com a cara do console, no teclado (setas, Home, End, letras, Enter, Esc) e no toque.
 * Não usa o Select da Radix, que injeta uma tag <style> que a CSP bloqueia.
 */
export function Select({ className, children, onMouseDown, onKeyDown, onChange, ...props }: ComponentProps<'select'>) {
  const t = useT()
  const own = useRef<HTMLSelectElement>(null), list = useRef<HTMLDivElement>(null), typed = useRef({ text: '', at: 0 }), away = useRef(false)
  const [shown, setShown] = useState<{ items: Item[]; chosen: number; name: string } | null>(null)
  const items = shown?.items
  const id = useId()
  const plain = Boolean(props.multiple) || Number(props.size) > 1
  const close = () => setShown(null)
  const options = () => [...list.current?.querySelectorAll<HTMLElement>('[role=option]:not([aria-disabled=true])') ?? []]
  const choose = (item: Item) => {
    const select = own.current
    close()
    if (!select || item.disabled) return
    select.focus()
    if (select.selectedIndex === item.index) return
    select.selectedIndex = item.index
    // Os mesmos avisos que o navegador dá: quem escuta onChange não percebe a diferença.
    select.dispatchEvent(new Event('input', { bubbles: true }))
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const toggle = () => { const select = own.current; away.current = false; if (select && !select.disabled) setShown(shown ? null : { items: read(select), chosen: select.selectedIndex, name: nameOf(select) }) }
  const pressed = (event: MouseEvent<HTMLSelectElement>) => {
    onMouseDown?.(event)
    if (plain || event.button !== 0 || event.defaultPrevented) return
    // Sem isto o navegador abriria a lista dele por cima.
    event.preventDefault()
    event.currentTarget.focus()
    toggle()
  }
  const keyed = (event: KeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(event)
    if (plain || event.defaultPrevented || event.ctrlKey || event.metaKey || !OPENERS.has(event.key)) return
    event.preventDefault()
    if (!items) toggle()
  }
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = options(), at = all.indexOf(document.activeElement as HTMLElement)
    const go = (next: number) => { event.preventDefault(); all[Math.max(0, Math.min(all.length - 1, next))]?.focus() }
    if (event.key === 'ArrowDown') go(at + 1)
    else if (event.key === 'ArrowUp') go(at - 1)
    else if (event.key === 'Home' || event.key === 'PageUp') go(0)
    else if (event.key === 'End' || event.key === 'PageDown') go(all.length - 1)
    else if (event.key === 'Tab') { event.preventDefault(); close(); own.current?.focus() }
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Letras seguidas procuram pelo começo do nome, como na lista do navegador.
      const now = Date.now(), text = (now - typed.current.at < 700 ? typed.current.text : '') + event.key.toLocaleLowerCase()
      typed.current = { text, at: now }
      const found = all.find(option => option.textContent?.trim().toLocaleLowerCase().startsWith(text))
      if (found) { event.preventDefault(); found.focus() }
    }
  }
  const chosen = shown?.chosen ?? -1
  return (
    <Radix.Root open={Boolean(items)} onOpenChange={open => { if (!open) close() }}>
      <Radix.Anchor asChild>
        <span className={cn('relative grid min-w-0', className)}>
          <select {...props} ref={own} aria-haspopup={plain ? undefined : 'listbox'} aria-expanded={plain ? undefined : Boolean(items)} aria-controls={items ? id : undefined}
            className={cn('field w-full truncate', !plain && 'appearance-none pr-8')} onMouseDown={pressed} onKeyDown={keyed}
            // Mudou por outro caminho (o teclado com a lista fechada, um teste): a lista aberta já não diz a verdade.
            onChange={event => { close(); onChange?.(event) }}>{children}</select>
          {plain ? null : <ChevronDown aria-hidden className={cn('pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted transition-transform', items && 'rotate-180', props.disabled && 'opacity-55')} />}
        </span>
      </Radix.Anchor>
      <Radix.Portal>
        <Radix.Content ref={list} id={id} role="listbox" aria-label={shown?.name || t('Opções')} align="start" sideOffset={4} collisionPadding={8} onKeyDown={move}
          className="z-60 max-h-[min(22rem,var(--radix-popper-available-height,22rem))] min-w-(--radix-popper-anchor-width) max-w-[min(28rem,calc(100vw-1rem))] animate-pop overflow-y-auto rounded-xl border bg-surface p-1 shadow-lift outline-none"
          onOpenAutoFocus={event => { event.preventDefault(); const all = options(), now = list.current?.querySelector<HTMLElement>('[aria-selected=true]:not([aria-disabled=true])') ?? all[0]; now?.focus(); now?.scrollIntoView?.({ block: 'nearest' }) }}
          // Quem fechou tocando em outro lugar foi para lá: o foco só volta para a caixa nos outros casos.
          onCloseAutoFocus={event => { event.preventDefault(); if (!away.current) own.current?.focus() }}
          // O toque na própria caixa fecha por ela mesma; sem isto fecharia aqui e abriria de novo.
          onInteractOutside={event => { if (own.current?.contains(event.target as Node)) event.preventDefault(); else away.current = true }}>
          {items?.map((item, at) => (
            <Fragment key={item.index}>
              {item.group && item.group !== items[at - 1]?.group ? <div role="presentation" className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted">{item.group}</div> : null}
              <div role="option" tabIndex={-1} aria-selected={item.index === chosen} aria-disabled={item.disabled || undefined} data-value={item.value}
                onClick={() => choose(item)} onPointerMove={event => { if (!item.disabled && document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true }) }}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(item) } }}
                className={cn('flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm outline-none focus:bg-surface-2 aria-disabled:opacity-45 pointer-coarse:min-h-11', item.index === chosen && 'font-medium text-accent')}>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.label || '\u00a0'}</span>{item.index === chosen ? <Check className="size-4 shrink-0" aria-hidden /> : null}
              </div>
            </Fragment>
          ))}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
