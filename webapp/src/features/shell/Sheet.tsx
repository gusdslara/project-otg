import { ArrowLeft, X } from 'lucide-react'
import { createContext, use, useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { IconButton } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** O que o <SideSheet> dá a quem desenha o conteúdo: fechar, e se ocupa a tela inteira (celular). */
export const SheetFrame = createContext<{ close(): void; full: boolean; titleId: string }>({ close() {}, full: false, titleId: 'otg-sheet-title' })

/**
 * O corpo de um painel lateral: título, de onde é, conteúdo que rola e até duas ações embaixo. O foco entra no título.
 *
 *   <Sheet title="Memória RAM" pc={pc} footer={<Button>Ver em tabela</Button>}>…</Sheet>
 */
export function Sheet({ title, pc, origin, footer, children, flush }: { title: string; pc?: string; origin?: ReactNode; footer?: ReactNode; children: ReactNode; /** O conteúdo cuida da própria rolagem e margem (uma conversa). */ flush?: boolean }) {
  const t = useT()
  const { close, full, titleId } = use(SheetFrame)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  // No celular o foco fica preso no painel. Sem nada para focar depois do título, o Tab voltaria sempre a ele: vai ao botão de fechar.
  const onTab = (event: KeyboardEvent<HTMLHeadingElement>) => {
    if (!full || event.key !== 'Tab' || event.shiftKey) return
    const title = event.currentTarget, panel = title.closest('[data-sheet]')
    const after = [...panel?.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex="0"]') ?? []].some(node => !node.matches(':disabled') && title.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (!after) { event.preventDefault(); panel?.querySelector<HTMLElement>('[data-back]')?.focus() }
  }
  return (
    <>
      <header className="flex shrink-0 items-start gap-2 border-b px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {full ? <IconButton icon={ArrowLeft} label={t('Voltar')} data-back="" className="-ml-2" onClick={close} /> : null}
        <div className="@container grid min-w-0 flex-1 gap-0.5 self-center"><h2 id={titleId} ref={heading} tabIndex={-1} onKeyDown={onTab} className="outline-none">{title}</h2>{origin ?? (pc ? <Origin pc={pc} /> : null)}</div>
        {full ? null : <IconButton icon={X} label={t('Fechar')} data-back="" className="-mr-1.5" onClick={close} />}
      </header>
      <div className={cn('min-h-0 flex-1', flush ? 'overflow-hidden' : 'grid content-start gap-5 overflow-y-auto overscroll-contain p-4')}>{children}</div>
      {footer ? <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</footer> : null}
    </>
  )
}
