import { chatPath } from '@/features/shell/nav'
import { parseSheet } from '@/features/shell/sheets'

export interface PaneRef { pc: string; id: string }
export const MAX_PANES = 4
const PARAM = 'lado'

/** Conversas lado a lado ficam no endereço: #/s/pc/id?lado=pc~id,pc~id. Voltar e recarregar funcionam. */
export function parsePanes(pc: string, id: string, search: string): PaneRef[] {
  // O painel lateral usa o mesmo nome (?lado=medida:pc/ram): cada valor é de um dos dois, e nunca se misturam.
  const own = new URLSearchParams(search).getAll(PARAM).find(value => !parseSheet(value)) ?? ''
  const extra = own.split(',').flatMap(item => {
    const cut = item.lastIndexOf('~')
    return cut > 0 && cut < item.length - 1 ? [{ pc: item.slice(0, cut), id: item.slice(cut + 1) }] : []
  })
  const seen = new Set<string>()
  return [{ pc, id }, ...extra].filter(p => { const key = p.pc + '~' + p.id; if (seen.has(key)) return false; seen.add(key); return true }).slice(0, MAX_PANES)
}
export function panesPath(panes: PaneRef[]): string {
  const [first, ...rest] = panes
  if (!first) return '/'
  return chatPath(first.pc, first.id) + (rest.length ? '?' + PARAM + '=' + rest.map(p => encodeURIComponent(p.pc + '~' + p.id)).join(',') : '')
}
export function besidePath(location: { pathname: string; search: string }, pc: string, id: string): string | undefined {
  const match = /^\/s\/([^/]+)\/([^/]+)$/.exec(location.pathname)
  if (!match || !window.matchMedia?.('(min-width: 1024px)').matches) return
  const panes = parsePanes(decodeURIComponent(match[1]!), decodeURIComponent(match[2]!), location.search)
  if (panes.length >= MAX_PANES || panes.some(p => p.pc === pc && p.id === id)) return
  return panesPath([...panes, { pc, id }])
}
