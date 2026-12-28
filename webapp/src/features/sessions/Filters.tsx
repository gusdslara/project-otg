import { ChevronDown, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Brand } from '@/components/Brand'
import { Badge } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem } from '@/components/ui/menu'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/** Uma escolha entre poucas. value vazio é "todos"; o texto disso é all. brand desenha o logo ao lado (agentes). */
export interface Filter { id: string; label: string; all: string; value: string; options: { id: string; label: string; brand?: string }[]; onChange(value: string): void; /** Muda a ordem da lista, não o que aparece nela: não conta como filtro ligado. */ view?: boolean }
const active = (filter: Filter) => !filter.view && Boolean(filter.value)
const choices = (filter: Filter) => [{ id: '', label: filter.all, brand: undefined }, ...filter.options]

/** Tela larga: um menu por filtro, na mesma linha. */
export function FilterMenus({ filters }: { filters: Filter[] }) {
  const t = useT()
  return <>{filters.map(filter => {
    const current = filter.options.find(item => item.id === filter.value)
    return (
      <Menu key={filter.id} align="start" label={filter.label} trigger={
        <Button size="sm" className={cn('min-h-10 max-w-52 font-normal', active(filter) && 'border-accent bg-accent-soft font-medium text-accent-deep')} aria-label={t('{{label}}: {{value}}', { label: filter.label, value: current?.label ?? filter.all })}>
          {current?.brand ? <Brand id={current.brand} /> : null}<span className="truncate">{current ? current.label : filter.label}</span><ChevronDown className="opacity-70" aria-hidden />
        </Button>}>
        {choices(filter).map(item => <MenuItem key={item.id} checked={item.id === filter.value} onSelect={() => filter.onChange(item.id)}><span className="flex min-w-0 items-center gap-2">{item.brand ? <Brand id={item.brand} /> : null}<span className="min-w-0 truncate">{item.label}</span></span></MenuItem>)}
      </Menu>
    )
  })}</>
}

/** Celular e tablet: um botão, com quantos estão ligados, que abre a folha. */
export function FilterSheet({ filters, onClear }: { filters: Filter[]; onClear(): void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const count = filters.filter(active).length
  return (
    <>
      <Button icon={SlidersHorizontal} aria-haspopup="dialog" aria-label={count ? t('Filtros: {{count}} ligados', { count }) : t('Filtros')} onClick={() => setOpen(true)}>{t('Filtros')}{count ? <Badge tone="busy" aria-hidden>{count}</Badge> : null}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('Filtros')} footer={<>{count ? <Button variant="ghost" onClick={onClear}>{t('Limpar filtros')}</Button> : null}<Button variant="primary" onClick={() => setOpen(false)}>{t('Ver conversas')}</Button></>}>
        <div className="grid gap-5">
          {filters.map(filter => (
            <fieldset key={filter.id} className="grid min-w-0 gap-2"><legend className="mb-2 text-sm font-medium text-muted">{filter.label}</legend>
              <div className="flex flex-wrap gap-2">{choices(filter).map(item => (
                <Button key={item.id} size="sm" aria-pressed={item.id === filter.value} className={cn('max-w-full font-normal', item.id === filter.value && 'border-accent bg-accent-soft font-medium text-accent-deep')} onClick={() => filter.onChange(item.id)}>
                  {item.brand ? <Brand id={item.brand} /> : null}<span className="min-w-0 truncate">{item.label}</span>
                </Button>))}</div>
            </fieldset>
          ))}
        </div>
      </Dialog>
    </>
  )
}
