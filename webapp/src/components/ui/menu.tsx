import type { LucideIcon } from 'lucide-react'
import { DropdownMenu as Radix, Popover as RadixPopover } from 'radix-ui'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const panel = 'z-60 max-h-[min(24rem,var(--radix-popper-available-height,24rem))] min-w-44 max-w-[min(22rem,calc(100vw-1rem))] animate-pop overflow-y-auto rounded-xl border bg-surface p-1 shadow-lift outline-none'

// modal={false}: o modo modal da Radix trava a rolagem com uma tag <style> injetada, que a CSP bloqueia.
export function Menu({ trigger, children, align = 'end', label }: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'end'; label?: string }) {
  return (
    <Radix.Root modal={false}>
      <Radix.Trigger asChild>{trigger}</Radix.Trigger>
      <Radix.Portal><Radix.Content align={align} sideOffset={4} collisionPadding={8} aria-label={label} className={panel} onClick={event => event.stopPropagation()}>{children}</Radix.Content></Radix.Portal>
    </Radix.Root>
  )
}
const row = 'flex min-h-9 cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm focus-visible:-outline-offset-2 data-[highlighted]:bg-surface-2 data-[disabled]:opacity-45 pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0'
export function MenuItem({ icon: Icon, children, onSelect, danger, disabled, checked, hint }: { icon?: LucideIcon; children: ReactNode; onSelect?(): void; danger?: boolean; disabled?: boolean; checked?: boolean; hint?: string }) {
  const content = <>{Icon ? <Icon aria-hidden /> : null}<span className="min-w-0 flex-1"><span className="block">{children}</span>{hint ? <span className="block text-xs text-muted">{hint}</span> : null}</span></>
  const className = cn(row, danger && 'text-danger', checked && 'bg-accent-soft font-medium text-accent')
  if (checked !== undefined) return <Radix.CheckboxItem className={className} checked={checked} disabled={disabled} onSelect={onSelect}>{content}</Radix.CheckboxItem>
  return <Radix.Item className={className} disabled={disabled} onSelect={onSelect}>{content}</Radix.Item>
}
export const MenuLabel = ({ children }: { children: ReactNode }) => <Radix.Label className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted">{children}</Radix.Label>
export const MenuSeparator = () => <Radix.Separator className="mx-1 my-1 h-px bg-line" />

export function Popover({ trigger, children, className, align = 'start' }: { trigger: ReactNode; children: ReactNode; className?: string; align?: 'start' | 'end' }) {
  return (
    <RadixPopover.Root>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal><RadixPopover.Content align={align} sideOffset={6} collisionPadding={8} className={cn(panel, 'p-3', className)}>{children}</RadixPopover.Content></RadixPopover.Portal>
    </RadixPopover.Root>
  )
}
