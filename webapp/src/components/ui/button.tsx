import { cva, type VariantProps } from 'class-variance-authority'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex shrink-0 select-none items-center justify-center gap-2 rounded-lg border font-medium leading-tight transition-[background-color,border-color,transform,opacity] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        outline: 'border-line-strong bg-surface text-ink hover:bg-surface-2',
        primary: 'border-transparent bg-accent text-accent-ink font-semibold hover:bg-accent/88',
        tonal: 'border-transparent bg-accent-soft text-accent-deep hover:bg-accent/22',
        ghost: 'border-transparent bg-transparent text-muted hover:bg-surface-2 hover:text-ink',
        danger: 'border-danger/45 bg-transparent text-danger hover:bg-danger-soft',
        solidDanger: 'border-transparent bg-danger text-bg font-semibold hover:bg-danger/88',
        link: 'border-transparent bg-transparent px-1 text-accent hover:underline',
      },
      size: {
        md: 'min-h-10 px-3.5 text-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11',
        sm: 'min-h-8 px-2.5 text-[0.82rem] pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:px-3',
        icon: 'size-9 pointer-coarse:size-11',
      },
    },
    defaultVariants: { variant: 'outline', size: 'md' },
  },
)
export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> { icon?: LucideIcon; busy?: boolean }

export function Button({ className, variant, size, icon: Icon, busy, children, disabled, type = 'button', ...props }: ButtonProps) {
  return (
    <button type={type} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy ? <LoaderCircle className="animate-spin" aria-hidden /> : Icon ? <Icon aria-hidden /> : null}
      {children}
    </button>
  )
}
export function IconButton({ label, icon, variant = 'ghost', ...props }: Omit<ButtonProps, 'children' | 'size'> & { label: string; icon: LucideIcon }) {
  return <Button size="icon" variant={variant} icon={icon} aria-label={label} title={label} {...props} />
}
export const LinkButton = ({ className, variant, size, icon: Icon, children, ...props }: ComponentProps<'a'> & VariantProps<typeof buttonVariants> & { icon?: LucideIcon; children?: ReactNode }) =>
  <a className={cn(buttonVariants({ variant, size }), className)} {...props}>{Icon ? <Icon aria-hidden /> : null}{children}</a>
