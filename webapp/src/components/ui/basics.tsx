import type { LucideIcon } from 'lucide-react'
import { createContext, use, useId, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@/lib/i18n'
import { elapsed, remaining, useNow } from '@/lib/time'
import type { ToneName } from '@/lib/situations'
import { cn } from '@/lib/utils'

/** Tons das telas antigas. As cores são as da tabela única (shared/situations.json); telas novas usam <SituationChip>. */
export type Tone = 'warn' | 'busy' | 'done' | 'error' | 'idle' | 'live'
const shared: Record<Tone, ToneName> = { warn: 'warn', busy: 'busy', done: 'ok', live: 'ok', error: 'danger', idle: 'muted' }
// "Ao vivo" é um anel vazado: a mesma cor de concluída, com outra forma.
const dotTone: Record<Tone, string> = {
  warn: 'bg-tone ring-3 ring-tone-soft', busy: 'bg-tone ring-3 ring-tone-soft animate-pulse-dot', done: 'bg-tone', live: 'border-2 border-tone', error: 'bg-tone', idle: 'bg-tone',
}
export const Dot = ({ tone, className }: { tone: Tone; className?: string }) => <span aria-hidden data-tone={shared[tone]} className={cn('size-2 shrink-0 rounded-full', dotTone[tone], className)} />

export const Badge = ({ tone = 'idle', className, ...props }: ComponentProps<'span'> & { tone?: Tone }) =>
  <span data-tone={shared[tone]} className={cn('inline-flex h-5 min-w-5 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 text-[0.72rem] font-semibold [&_svg]:size-3',
    tone === 'warn' ? 'bg-tone text-bg' : tone === 'idle' ? 'bg-surface-2 text-muted' : 'bg-tone-soft text-tone-ink', className)} {...props} />

export const Mono = ({ className, ...props }: ComponentProps<'span'>) => <span className={cn('font-mono text-[0.8rem] text-muted', className)} {...props} />
export const Hint = ({ className, ...props }: ComponentProps<'p'>) => <p className={cn('text-sm text-muted', className)} {...props} />
export const Input = ({ className, ...props }: ComponentProps<'input'>) => <input className={cn('field', className)} {...props} />
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => <textarea className={cn('field resize-y', className)} {...props} />
export { Select } from './select'

export function Field({ label, hint, className, children }: { label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return <label className={cn('grid content-start gap-1 text-sm text-muted', className)}><span className="font-medium">{label}</span>{children}{hint ? <span className="text-xs">{hint}</span> : null}</label>
}
export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="flex min-h-11 items-center gap-3">
      <button type="button" role="switch" id={id} aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={cn('relative h-6 w-10 shrink-0 rounded-full border transition-colors disabled:opacity-50 before:absolute before:-inset-3', checked ? 'border-transparent bg-accent' : 'border-control bg-surface-2')}>
        <span aria-hidden className={cn('absolute left-0.5 top-1/2 size-4.5 -translate-y-1/2 rounded-full transition-transform', checked ? 'translate-x-4 bg-accent-ink' : 'bg-muted')} />
      </button>
      <label htmlFor={id} className="min-w-0"><span className="block text-sm font-medium">{label}</span>{hint ? <span className="block text-xs text-muted">{hint}</span> : null}</label>
    </div>
  )
}
export function Tabs<T extends string>({ label, value, onChange, items, className }: { label: string; value: T; onChange(value: T): void; items: { id: T; label: ReactNode; name?: string }[]; className?: string }) {
  const bar = useRef<HTMLDivElement>(null), shown = items.map(item => item.id).join()
  // Aberta por um link, a aba escolhida pode estar depois da borda: só a barra rola, nunca a página.
  useLayoutEffect(() => {
    const box = bar.current, tab = box?.querySelector<HTMLElement>('[aria-selected=true]')
    if (!box || !tab) return
    const edge = box.getBoundingClientRect(), place = tab.getBoundingClientRect()
    if (place.left < edge.left) box.scrollLeft -= edge.left - place.left
    else if (place.right > edge.right) box.scrollLeft += place.right - edge.right
  }, [value, shown])
  return (
    <div ref={bar} role="tablist" aria-label={label} className={cn('flex gap-0.5 overflow-x-auto rounded-lg bg-surface-2 p-0.5', className)}
      onKeyDown={event => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (!step) return
        event.preventDefault()
        const next = items[(items.findIndex(item => item.id === value) + step + items.length) % items.length]!
        onChange(next.id)
        event.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[items.indexOf(next)]?.focus()
      }}>
      {items.map(item => (
        <button key={item.id} type="button" role="tab" aria-selected={value === item.id} aria-label={item.name} tabIndex={value === item.id ? 0 : -1} onClick={() => onChange(item.id)}
          className={cn('inline-flex min-h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-[0.82rem] font-medium transition-colors pointer-coarse:min-h-11 pointer-coarse:px-2.5 [&_svg]:size-4',
            value === item.id ? 'bg-surface text-ink shadow-[0_1px_3px_var(--lift)] ring-1 ring-inset ring-line-strong/60' : 'text-muted hover:text-ink')}>
          {/* A largura mínima do toque fica aqui dentro: no botão ela valeria no lugar da largura do texto, e um nome comprido vazava. */}
          <span className="inline-flex items-center justify-center gap-1.5 pointer-coarse:min-w-6">{item.label}</span>
        </button>
      ))}
    </div>
  )
}
export function Empty({ icon: Icon, title, children, action, className }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto grid max-w-md justify-items-center gap-2 px-4 py-10 text-center text-muted', className)}>
      <Icon className="size-7" strokeWidth={1.5} aria-hidden /><strong className="font-semibold text-ink">{title}</strong>
      {children ? <p className="text-sm">{children}</p> : null}{action ? <div className="mt-2">{action}</div> : null}
    </div>
  )
}
export function Skeletons({ count = 3, className = 'h-16' }: { count?: number; className?: string }) {
  const t = useT()
  return <div className="grid gap-3" role="status" aria-label={t('Carregando')}>{Array.from({ length: count }, (_, i) => <div key={i} className={cn('skeleton', className)} />)}</div>
}

export function Elapsed({ since, skew = 0, className }: { since: number; skew?: number; className?: string }) {
  const now = useNow() + skew
  return <span className={cn('shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-muted', className)}>{elapsed(since, now)}</span>
}
export function Expires({ until, skew = 0 }: { until: number; skew?: number }) {
  const t = useT()
  const now = useNow() + skew
  return <span className="shrink-0 whitespace-nowrap font-mono text-xs tabular-nums text-muted">{t('expira em {{time}}', { time: remaining(until, now) })}</span>
}
/** O lado esquerdo do topo fixo do celular, que a casca oferece à tela aberta. No computador não há topo: é undefined, e o título fica na página. É null só até o topo entrar na tela: o título espera por ele, porque passar pela página mudaria a altura dela e o lugar da rolagem. */
export const TopSlot = createContext<HTMLElement | null | undefined>(undefined)
/** O título da tela e o resumo dela: no celular vão para o topo fixo; no computador ficam onde a página os põe. `brief` é um resumo que só o topo mostra. */
export function Heading({ title, subtitle, brief }: { title: ReactNode; subtitle?: ReactNode; brief?: ReactNode }) {
  const slot = use(TopSlot), said = subtitle ?? brief
  if (slot === null) return null
  if (slot) return createPortal(<><h1 className="truncate text-base leading-tight">{title}</h1>{said ? <p className="line-clamp-2 text-xs leading-tight text-muted short:line-clamp-1">{said}</p> : null}</>, slot)
  return <div className="min-w-0 flex-1"><h1>{title}</h1>{subtitle ? <Hint className="mt-0.5">{subtitle}</Hint> : null}</div>
}
export function PageHead({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  const heading = <Heading title={title} subtitle={subtitle} />, tools = children ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:w-full">{children}</div> : null
  // Sem o título, que está no topo fixo, sobra a linha das ações, e nem ela quando não há nenhuma.
  if (use(TopSlot) !== undefined) return <>{heading}{tools}</>
  return <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">{heading}{tools}</header>
}
export function Section({ title, count, icon: Icon, action, children, className }: { title: string; count?: ReactNode; icon?: LucideIcon; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('grid content-start gap-3', className)} aria-label={title}>
      <div className="flex min-h-8 items-center gap-2">
        {Icon ? <Icon className="size-4 text-muted" aria-hidden /> : null}<h2>{title}</h2>{count !== undefined ? <Mono>{count}</Mono> : null}
        {action ? <div className="ml-auto flex gap-2">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}
/** Pares nome e valor de um painel lateral. O que vem vazio não aparece. */
export const Facts = ({ items }: { items: [name: string, value: ReactNode][] }) => (
  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-sm">{items.filter(([, value]) => value).map(([name, value]) => <div key={name} className="contents"><dt className="text-muted">{name}</dt><dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd></div>)}</dl>
)
