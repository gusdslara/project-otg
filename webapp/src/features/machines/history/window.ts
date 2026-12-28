import { useLocation, useNavigate } from 'react-router'
import { HISTORY, type Range } from '@/lib/contract'
import { MEASURES, type Measure } from '@/lib/measures'

const PARAM = 'janela'
/** A janela do histórico mora no endereço (&janela=7d), para o link abrir a mesma. Trocar não empilha histórico nem fecha o painel. */
export function useWindow(scope: 'machine' | 'project'): [Range, (range: Range) => void] {
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const range = HISTORY[scope].ranges.find(item => item === params.get(PARAM)) ?? '24h'
  return [range, next => { params.set(PARAM, next); void navigate(location.pathname + '?' + params, { replace: true, state: location.state }) }]
}
/** O que vem depois da máquina em lado=medida: "ram", ou "ram/<projeto>". */
export const measureItem = (kind: Measure, project?: string) => kind + (project ? '/' + project : '')
export function parseMeasure(item: string): { kind: Measure; project?: string } {
  const cut = item.indexOf('/'), name = cut < 0 ? item : item.slice(0, cut), project = cut < 0 ? '' : item.slice(cut + 1)
  return { kind: MEASURES.find(id => id === name) ?? 'ram', ...(project ? { project } : {}) }
}
