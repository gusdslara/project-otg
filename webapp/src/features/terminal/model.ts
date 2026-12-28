import type { TerminalArea, TerminalInfo, TerminalLayout, TerminalTarget } from '@/lib/contract'
import { uuid } from '@/lib/utils'

/** Um terminal como a lista da máquina o conta. Na 0.3.1 só vêm id, pasta e programa. */
export type Term = Pick<TerminalInfo, 'id'> & Partial<TerminalInfo>
export const EMPTY: TerminalLayout = { version: 0, areas: [] }
export const AREAS = 12

/** O nome dado; sem ele, a pasta e o programa que roda, como "loja · vim". */
export const termName = (term: Term | undefined, fallback: string) => term?.name
  || [term?.cwd?.split('/').pop(), term?.command && !/^(ba|z|fi|da|a)?sh$/.test(term.command) ? term.command : ''].filter(Boolean).join(' · ') || fallback
export const sameTarget = (a: TerminalTarget | undefined, b: object) => JSON.stringify(a) === JSON.stringify(b)

const area = (name: string, terminals: string[] = []): TerminalArea => ({ id: 'a-' + uuid().replaceAll('-', '').slice(0, 10), name, terminals, grid: null })
const change = (layout: TerminalLayout, id: string, how: (area: TerminalArea) => TerminalArea): TerminalLayout => ({ ...layout, areas: layout.areas.map(item => item.id === id ? how(item) : item) })
export const activeArea = (layout: TerminalLayout): TerminalArea | undefined => layout.areas.find(item => item.id === layout.active) ?? layout.areas[0]
/** Em qual área um terminal está. */
export const areaOf = (layout: TerminalLayout, id: string) => layout.areas.find(item => item.terminals.includes(id))

export const addArea = (layout: TerminalLayout, name: string): TerminalLayout => { const next = area(name); return { ...layout, active: next.id, areas: [...layout.areas, next] } }
export const renameArea = (layout: TerminalLayout, id: string, name: string) => change(layout, id, item => ({ ...item, name }))
export function removeArea(layout: TerminalLayout, id: string): TerminalLayout {
  const areas = layout.areas.filter(item => item.id !== id)
  return { ...layout, areas, active: layout.active === id ? areas[0]?.id : layout.active }
}
export const selectArea = (layout: TerminalLayout, id: string): TerminalLayout => layout.active === id ? layout : { ...layout, active: id }
/** O arranjo das divisões de uma área, como o dockview o descreve, e a ordem das abas, que é o que o celular lê. */
export const setGrid = (layout: TerminalLayout, id: string, grid: unknown, terminals: string[]) => change(layout, id, item => ({ ...item, grid, terminals }))
export const place = (layout: TerminalLayout, areaId: string, id: string) => areaOf(layout, id) ? layout : change(layout, areaId, item => ({ ...item, terminals: [...item.terminals, id] }))

/**
 * Junta o arranjo guardado com o que está aberto de verdade: terminal encerrado sai, e o que foi aberto e não está em nenhuma área
 * (em outro aparelho, ou antes de o arranjo existir) entra na área em uso, para nenhum ficar sem lugar na tela.
 */
export function reconcile(layout: TerminalLayout, alive: string[], firstName: string): TerminalLayout {
  const open = new Set(alive), placed = new Set(layout.areas.flatMap(item => item.terminals))
  const lost = alive.filter(id => !placed.has(id))
  let areas = layout.areas.map(item => item.terminals.every(id => open.has(id)) ? item : { ...item, terminals: item.terminals.filter(id => open.has(id)) })
  if (lost.length) {
    const home = (areas.find(item => item.id === layout.active) ?? areas[0])?.id
    areas = home ? areas.map(item => item.id === home ? { ...item, terminals: [...item.terminals, ...lost] } : item) : [area(firstName, lost)]
  }
  const active = areas.some(item => item.id === layout.active) ? layout.active : areas[0]?.id
  if (!lost.length && active === layout.active && areas.every((item, index) => item === layout.areas[index])) return layout
  return { ...layout, ...(active ? { active } : {}), areas }
}
/**
 * O desenho das divisões sem o que muda de um aparelho para outro: os tamanhos viram partes de 50 e a aba em uso fica de fora.
 * Sem isto dois aparelhos de telas diferentes ficariam gravando um por cima do outro só por terem outra largura.
 */
export function signature(grid: unknown): string {
  type Node = { type?: string; data?: unknown; size?: number }
  const walk = (node: Node | undefined): unknown => {
    if (node?.type !== 'branch' || !Array.isArray(node.data)) return (node?.data as { views?: string[] } | undefined)?.views ?? []
    const parts = node.data as Node[], total = parts.reduce((sum, part) => sum + (part.size ?? 0), 0) || 1
    return parts.map(part => [Math.round((part.size ?? 0) / total * 50), walk(part)])
  }
  const inner = (grid as { grid?: { root?: Node; orientation?: string } } | null)?.grid
  return JSON.stringify([inner?.orientation ?? '', walk(inner?.root)])
}
/** O mesmo arranjo sem os terminais que já foram encerrados. */
export const prune = (layout: TerminalLayout, alive: string[]): TerminalLayout => reconcile(layout, alive.filter(id => areaOf(layout, id)), '')
/** Duas assinaturas do mesmo desenho: um passo de diferença no tamanho é só o arredondamento de outra largura. */
export function alike(a: string, b: string): boolean {
  const near = (x: unknown, y: unknown): boolean => Array.isArray(x) && Array.isArray(y) ? x.length === y.length && x.every((item, index) => near(item, y[index])) : typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) <= 1 : x === y
  return a === b || Boolean(a && b) && near(JSON.parse(a), JSON.parse(b))
}
/**
 * O arranjo de outro aparelho com o que esta tela mudou desde a última versão que conhecia. Vale o de lá em cada área que lá mudou; a que
 * só mudou aqui fica como está aqui, para uma divisão nova não se perder porque o outro trocou de área.
 */
export function merge(base: TerminalLayout, mine: TerminalLayout, theirs: TerminalLayout): TerminalLayout {
  const text = (value: unknown) => JSON.stringify(value), find = (layout: TerminalLayout, id: string) => layout.areas.find(item => item.id === id)
  const areas = theirs.areas.flatMap(item => { const known = find(base, item.id); return known && text(known) === text(item) ? find(mine, item.id) ?? [] : item })
  for (const item of mine.areas) if (areas.length < AREAS && !find(base, item.id) && !find(theirs, item.id)) areas.push(item)
  const placed = new Set<string>(), once = areas.map(item => item.terminals.some(id => placed.has(id)) ? { ...item, terminals: item.terminals.filter(id => !placed.has(id)) } : (item.terminals.forEach(id => placed.add(id)), item))
  const active = mine.active !== base.active && once.some(item => item.id === mine.active) ? mine.active : theirs.active
  return { ...theirs, ...(active ? { active } : {}), areas: once }
}
/** Igual no que se grava: a versão é do servidor. */
export const same = (a: TerminalLayout, b: TerminalLayout) => JSON.stringify({ ...a, version: 0 }) === JSON.stringify({ ...b, version: 0 })

/** A tecla seguinte com Ctrl ou Alt presos, como um teclado faria. */
export function withModifiers(data: string, mods: { ctrl: boolean; alt: boolean }): string {
  if (data[0] === '\x1b' && /^[[O][A-DFH]$/.test(data.slice(1))) return mods.ctrl || mods.alt ? '\x1b[1;' + (1 + (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0)) + data[2] : data
  let out = data
  if (mods.ctrl && data.length === 1) {
    const code = data.toUpperCase().charCodeAt(0)
    out = data === ' ' ? '\x00' : data === '?' ? '\x7f' : code >= 0x40 && code <= 0x5f ? String.fromCharCode(code & 0x1f) : data
  }
  return mods.alt ? '\x1b' + out : out
}
/** Quantas linhas uma colagem tem; a quebra do fim não conta. */
export const pastedLines = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length
