import { useEffect } from 'react'
import { brandKey, brandOf, drawings, loadDrawings } from '@/lib/brands'
import { usePrefs } from '@/lib/prefs'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'

/**
 * O logo de um produto. Sem title ele é decoração: o nome está escrito ao lado. Sozinho, passe title ("" usa o nome da marca).
 *
 *   <Brand id="docker" /> 3 contêineres
 *   <Brand id={session.agent} title="" />
 */
export function Brand({ id, name, title, className }: { id: string; name?: string; title?: string; className?: string }) {
  const { neutral } = usePrefs()
  const loaded = useStore(drawings)
  const brand = brandOf(id, name)
  const wanted = Boolean(brand.remote) && !neutral && !loaded
  useEffect(() => { if (wanted) void loadDrawings() }, [wanted])
  const said = title === undefined ? undefined : title || brand.name
  const look = cn('size-4 shrink-0', className)
  if (brand.file && !neutral) return <img src={brand.file} alt={said ?? ''} title={said} data-brand={brandKey(id)} className={look} />
  const spoken = said === undefined ? { 'aria-hidden': true } as const : { role: 'img', 'aria-label': said } as const
  const path = neutral ? undefined : brand.path ?? (brand.remote ? loaded?.[brandKey(id)]?.path : undefined)
  if (path) return <svg viewBox="0 0 24 24" fill="currentColor" data-brand={brandKey(id)} className={look} style={brand.color ? { color: brand.color } : undefined} {...spoken}><path d={path} /></svg>
  const Icon = brand.icon
  return <Icon data-brand={brandKey(id)} className={look} {...spoken} />
}

/** A marca com o nome escrito: "[TS] TypeScript 5.9". */
export const BrandName = ({ id, name, version, className }: { id: string; name?: string; version?: string; className?: string }) => (
  <span className={cn('inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap', className)}><Brand id={id} name={name} />{name ?? brandOf(id).name}{version ? ' ' + version : ''}</span>
)
/** O logo na placa do cartão: 32 px com o logo de 20 (agente e projeto), 40 na máquina. */
export const Plate = ({ id, name, title = '', big, className }: { id: string; name?: string; title?: string; big?: boolean; className?: string }) => (
  <span className={cn('grid shrink-0 place-items-center border bg-surface', big ? 'size-10 rounded-xl' : 'size-8 rounded-lg', className)}><Brand id={id} name={name} title={title} className="size-5" /></span>
)
