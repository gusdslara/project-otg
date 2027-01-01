import { lazy, type ComponentType, type LazyExoticComponent } from 'react'

/**
 * O que abre no painel lateral, por endereço: ?lado=tipo:id. Um por vez. Cada tipo tem o arquivo dele, na pasta de quem o mantém;
 * o arquivo devolve um <Sheet> (título, de onde é, corpo e até duas ações).
 *
 *   openSheet('medida', 'vps-dev/ram')      // de qualquer lugar
 *   <Link {...sheetLink(location, 'projeto', pc + '/' + id)}>
 */
export interface SheetProps {
  /** A máquina, nos tipos que são de uma. */
  pc: string
  /** O que vem depois dela: a medida, a conversa, a unidade; ou o id, nos tipos que não são de máquina. */
  item: string
  onClose(): void
}
type Load = () => Promise<{ default: ComponentType<SheetProps> }>
const kind = (load: Load, scope: 'machine' | 'id' | 'none' = 'machine') => ({ view: lazy(load) as LazyExoticComponent<ComponentType<SheetProps>>, scope })
export const sheetKinds = {
  medida: kind(() => import('@/features/machines/sheets/MeasureSheet')),
  avisos: kind(() => import('@/features/machines/sheets/AlertsSheet')),
  recursos: kind(() => import('@/features/resources/ResourcesSheet')),
  logs: kind(() => import('@/features/machines/sheets/LogsSheet')),
  projeto: kind(() => import('@/features/projects/ProjectSheet')),
  conversa: kind(() => import('@/features/chat/ChatSheet')),
  comandos: kind(() => import('@/features/commands/CommandsSheet')),
  gerais: kind(() => import('@/features/sessions/GeneralSheet'), 'none'),
  ferramenta: kind(() => import('@/features/tools/ToolSheet')),
  tarefa: kind(() => import('@/features/tasks/TaskSheet'), 'id'),
  'nova-maquina': kind(() => import('@/features/machines/add/AddMachineSheet'), 'none'),
  conectar: kind(() => import('@/features/machines/add/ConnectSheet')),
  usuario: kind(() => import('@/features/users/UserSheet'), 'id'),
  grupo: kind(() => import('@/features/users/GroupSheet'), 'id'),
  registro: kind(() => import('@/features/users/AuditSheet'), 'id'),
  financeiro: kind(() => import('@/features/finance/FinanceSettingsSheet'), 'none'),
  custo: kind(() => import('@/features/finance/ItemSheet'), 'id'),
  aparelho: kind(() => import('@/features/finance/DeviceSheet'), 'id'),
  custos: kind(() => import('@/features/finance/MachineCostsSheet')),
  energia: kind(() => import('@/features/finance/EnergySheet')),
  github: kind(() => import('@/features/github/BoardSheet'), 'id'),
  issue: kind(() => import('@/features/github/IssueSheet'), 'id'),
  nuvem: kind(() => import('@/features/cloud/CloudSheet')),
} as const
export type SheetKind = keyof typeof sheetKinds
export interface SheetRef { kind: SheetKind; pc: string; item: string }

export const SHEET = 'lado'
const isKind = (value: string): value is SheetKind => Object.hasOwn(sheetKinds, value)
/** "medida:vps-dev/ram" vira {kind, pc, item}. O que não é um painel (as conversas lado a lado usam o mesmo nome, com "~") fica de fora. */
export function parseSheet(value: string | null): SheetRef | undefined {
  const [, name = '', rest = ''] = /^([a-z-]+)(?::(.*))?$/s.exec(value ?? '') ?? []
  if (!isKind(name)) return
  const { scope } = sheetKinds[name]
  if (scope === 'none') return { kind: name, pc: '', item: '' }
  if (!rest) return
  if (scope === 'id') return { kind: name, pc: '', item: rest }
  const cut = rest.indexOf('/')
  return cut < 0 ? { kind: name, pc: rest, item: '' } : { kind: name, pc: rest.slice(0, cut), item: rest.slice(cut + 1) }
}
export const sheetIn = (search: string): SheetRef | undefined => {
  for (const value of new URLSearchParams(search).getAll(SHEET)) { const found = parseSheet(value); if (found) return found }
}
/** O mesmo endereço, sem painel ou com outro. As conversas lado a lado continuam. */
export function withSheet(search: string, kind?: SheetKind, id = ''): string {
  const params = new URLSearchParams(search)
  const kept = params.getAll(SHEET).filter(value => !parseSheet(value))
  params.delete(SHEET)
  for (const value of kept) params.append(SHEET, value)
  if (kind) params.append(SHEET, id ? kind + ':' + id : kind)
  const text = params.toString()
  return text ? '?' + text : ''
}
/**
 * Como ir a um painel a partir da tela atual: o endereço e o que fazer com o histórico. O primeiro empilha uma entrada, e fechar é voltar.
 * Com um painel já aberto, o outro entra no lugar dele: senão, fechar traria o anterior de volta, um por um.
 */
export function sheetLink(location: { pathname: string; search: string; state?: unknown }, kind: SheetKind, id = ''): { to: string; replace: boolean; state: unknown } {
  const open = sheetIn(location.search) !== undefined
  return { to: location.pathname + withSheet(location.search, kind, id), replace: open, state: open ? location.state : { sheet: true } }
}

/** Quem abre de fora do React (avisos, botões de aviso). O <SideSheet> liga o roteador aqui. */
let opener: ((kind: SheetKind, id: string) => void) | undefined
export const onOpenSheet = (handler: typeof opener) => { opener = handler }
export const openSheet = (kind: SheetKind, id = '') => opener?.(kind, id)
