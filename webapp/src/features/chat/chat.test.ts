import { describe, expect, it } from 'vitest'
import type { Message } from '@/lib/types'
import { parsePanes, panesPath } from '@/features/sessions/panes'
import { parsePatch } from './diff'
import { changeQueue } from './queue'
import { applySuggestion, findTrigger, splitPath } from './suggest'
import { buildTimeline } from './timeline'

describe('fila', () => {
  const queue = ['a', 'b', 'c'].map(id => ({ id, text: id }))
  const ids = (change: Parameters<typeof changeQueue>[1]) => changeQueue(queue, change).map(i => i.id).join('')
  it('move, tira e edita', () => {
    expect(ids({ action: 'move', id: 'c', before: 'a' })).toBe('cab')
    expect(ids({ action: 'move', id: 'a' })).toBe('bca')
    expect(ids({ action: 'move', id: 'a', before: 'a' })).toBe('abc')
    expect(ids({ action: 'remove', id: 'b' })).toBe('ac')
    expect(changeQueue(queue, { action: 'edit', id: 'b', text: 'novo' })[1]).toEqual({ id: 'b', text: 'novo' })
  })
})
describe('sugestões do composer', () => {
  it('/ só no começo e @ depois de espaço', () => {
    expect(findTrigger('/rev', 4)).toEqual({ kind: 'command', query: 'rev', start: 0 })
    expect(findTrigger('veja /rev', 9)).toBeNull()
    expect(findTrigger('veja @src/re', 12)).toEqual({ kind: 'file', query: 'src/re', start: 5 })
    expect(findTrigger('eu@mail', 7)).toBeNull()
  })
  it('troca só o trecho digitado', () => {
    expect(applySuggestion('veja @sr e siga', 8, { kind: 'file', query: 'sr', start: 5 }, '@src/')).toEqual({ text: 'veja @src/ e siga', caret: 10 })
    expect(splitPath('src/live/re')).toEqual({ dir: 'src/live', name: 're' })
  })
})
it('lê um patch com números de linha', () => {
  expect(parsePatch('--- a/x\n+++ b/x\n@@ -3,2 +3,2 @@\n igual\n-velho\n+novo\n\\ No newline at end of file')).toEqual([
    { kind: 'hunk', text: '' }, { kind: 'context', text: 'igual', old: 3, new: 3 }, { kind: 'remove', text: 'velho', old: 4 }, { kind: 'add', text: 'novo', new: 4 },
  ])
})
it('agrupa ferramentas seguidas e pendura as do subagente', () => {
  const tool = (sequence: number, id: string, parent?: string): Message => ({ sequence, role: 'tool', text: '', tool: { id, name: 'x', kind: 'other', title: id, state: 'done', parent } })
  const { items, children } = buildTimeline([{ sequence: 1, role: 'user', text: 'oi' }, tool(2, 'a'), tool(3, 'b', 'a'), tool(4, 'c'), { sequence: 5, role: 'assistant', text: 'fim' }])
  expect(items.map(i => i.kind)).toEqual(['message', 'tools', 'message'])
  expect(children.get('a')).toHaveLength(1)
})
it('até quatro conversas, sem repetir, cabem no endereço', () => {
  const panes = [1, 2, 3, 4].map(n => ({ pc: 'casa', id: 's' + n }))
  const [path, search] = panesPath(panes).split('?')
  expect(path).toBe('/s/casa/s1')
  expect(parsePanes('casa', 's1', '?' + search)).toEqual(panes)
  expect(parsePanes('casa', 's1', '?lado=casa~s1,casa~s2,x~1,x~2,x~3')).toHaveLength(4)
})
