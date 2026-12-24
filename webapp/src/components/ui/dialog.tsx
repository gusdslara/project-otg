import { X } from 'lucide-react'
import { Dialog as Radix } from 'radix-ui'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { IconButton } from './button'

/**
 * Diálogo acessível da Radix, sem o Overlay dela: ele injeta uma tag <style> (trava de rolagem) que a CSP bloqueia.
 * A página não rola por trás porque o body já é fixo.
 */
export function Dialog({ open = true, onClose, title, description, wide, children, footer, className }: {
  open?: boolean; onClose(): void; title: ReactNode; description?: string; wide?: boolean; children?: ReactNode; footer?: ReactNode; className?: string
}) {
  return (
    <Radix.Root open={open} onOpenChange={next => { if (!next) onClose() }}>
      <Radix.Portal>
        <div aria-hidden className="fixed inset-0 z-40 bg-black/45" />
        <Radix.Content {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn('fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] animate-sheet flex-col overflow-hidden rounded-t-2xl border bg-surface shadow-lift outline-none',
            'sm:inset-0 sm:m-auto sm:h-fit sm:max-h-[min(88dvh,60rem)] sm:w-[calc(100%-2rem)] sm:animate-pop sm:rounded-2xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg', className)}>
          <header className="flex items-start gap-3 border-b px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1 self-center"><Radix.Title className="text-base font-semibold">{title}</Radix.Title>
              {description ? <Radix.Description className="text-sm text-muted">{description}</Radix.Description> : null}</div>
            <Radix.Close asChild><IconButton icon={X} label="Fechar" className="-mr-1.5" /></Radix.Close>
          </header>
          {children ? <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">{children}</div> : null}
          {footer ? <footer className="flex flex-wrap justify-end gap-2 border-t px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5">{footer}</footer> : null}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  )
}
