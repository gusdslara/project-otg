import { expect, it } from 'vitest'
import type { TerminalLayout } from '@/lib/contract'
import { addArea, alike, merge, pastedLines, place, reconcile, removeArea, same, setGrid, signature, termName, withModifiers } from './model'

const layout = (areas: [string, string[]][], active?: string): TerminalLayout => ({ version: 3, ...(active ? { active } : {}), areas: areas.map(([id, terminals]) => ({ id, name: id, terminals, grid: null })) })

it('o arranjo acompanha o que está aberto: o encerrado sai e o que não tinha lugar entra na área em uso, sem perder nenhum', () => {
  const saved = layout([['loja', ['t1', 't2']], ['servidor', ['t3']]], 'servidor')
  expect(reconcile(saved, ['t1', 't2', 't3'], 'Geral')).toBe(saved)
  const next = reconcile(saved, ['t1', 't3', 't9'], 'Geral')
  expect(next.areas.map(area => [area.id, area.terminals])).toEqual([['loja', ['t1']], ['servidor', ['t3', 't9']]])
  expect(next.version).toBe(3)
  // Sem área nenhuma, a primeira nasce com o que já estava aberto na máquina.
  const first = reconcile({ version: 0, areas: [] }, ['t1', 't2'], 'Geral')
  expect([first.areas.map(area => [area.name, area.terminals]), first.active]).toEqual([[['Geral', ['t1', 't2']]], first.areas[0]!.id])
  expect(reconcile(layout([['a', []]], 'sumiu'), [], 'Geral').active).toBe('a')
})

it('áreas: criar deixa a nova em uso, fechar passa para a primeira, e um terminal fica em uma área só', () => {
  const made = addArea(layout([['a', ['t1']]], 'a'), 'Servidor'), fresh = made.areas[1]!
  expect([made.active, fresh.name, fresh.terminals]).toEqual([fresh.id, 'Servidor', []])
  expect(place(made, fresh.id, 't1')).toBe(made)
  expect(place(made, fresh.id, 't2').areas[1]!.terminals).toEqual(['t2'])
  expect(removeArea(made, fresh.id).active).toBe('a')
  expect(same(setGrid(made, 'a', { x: 1 }, ['t1']), made)).toBe(false)
  expect(same({ ...made, version: 9 }, made)).toBe(true)
})

it('o desenho das divisões é o mesmo em telas de larguras diferentes, e muda quando uma divisão ou uma aba muda', () => {
  const grid = (width: number, left: number, views = ['t1', 't2'], activeView = 't1') => ({ grid: { root: { type: 'branch', size: 800, data: [
    { type: 'leaf', size: left, data: { id: 'g1', views, activeView } }, { type: 'leaf', size: width - left, data: { id: 'g2', views: ['t3'], activeView: 't3' } }] }, width, height: 800, orientation: 'HORIZONTAL' }, panels: {}, activeGroup: 'g1' })
  expect(signature(grid(1400, 700))).toBe(signature(grid(1000, 500)))
  expect(signature(grid(1400, 700))).toBe(signature(grid(1400, 700, ['t1', 't2'], 't2')))
  expect(signature(grid(1400, 700))).not.toBe(signature(grid(1400, 400)))
  expect(signature(grid(1400, 700))).not.toBe(signature(grid(1400, 700, ['t2', 't1'])))
  expect(signature(null)).toBe(signature(undefined))
})

it('Ctrl e Alt presos mudam a tecla seguinte como um teclado faria', () => {
  expect([withModifiers('c', { ctrl: true, alt: false }), withModifiers('D', { ctrl: true, alt: false }), withModifiers('[', { ctrl: true, alt: false })]).toEqual(['\x03', '\x04', '\x1b'])
  expect([withModifiers('b', { ctrl: false, alt: true }), withModifiers('c', { ctrl: true, alt: true }), withModifiers('1', { ctrl: true, alt: false })]).toEqual(['\x1bb', '\x1b\x03', '1'])
  // Setas, nas duas formas em que um teclado as manda.
  expect([withModifiers('\x1b[D', { ctrl: true, alt: false }), withModifiers('\x1bOA', { ctrl: false, alt: true }), withModifiers('\x1b[C', { ctrl: true, alt: true })]).toEqual(['\x1b[1;5D', '\x1b[1;3A', '\x1b[1;7C'])
  expect(withModifiers('\x1bOA', { ctrl: false, alt: false })).toBe('\x1bOA')
})

it('conta as linhas de uma colagem sem a quebra do fim, e dá nome ao terminal', () => {
  expect([pastedLines('ls'), pastedLines('ls\n'), pastedLines('a\r\nb\r\n'), pastedLines('a\nb\nc')]).toEqual([1, 1, 2, 3])
  expect([termName({ id: 't', name: 'logs' }, 'terminal'), termName({ id: 't', cwd: '/home/ana/loja', command: 'bash' }, 'terminal'), termName({ id: 't', cwd: '/home/ana/loja', command: 'vim' }, 'terminal'), termName(undefined, 'terminal')]).toEqual(['logs', 'loja', 'loja · vim', 'terminal'])
})

it('um passo de diferença no tamanho é arredondamento; outra aba ou outra medida é mudança', () => {
  const drawn = (left: number, views = ['t1']) => JSON.stringify(['HORIZONTAL', [[left, views], [50 - left, ['t2']]]])
  expect([alike(drawn(25), drawn(26)), alike(drawn(25), drawn(28)), alike(drawn(25), drawn(25, ['t3'])), alike('', drawn(25)), alike('', '')]).toEqual([true, false, false, false, true])
})

it('dois aparelhos: cada área fica com quem a mudou, e na que os dois mudaram vale a de lá', () => {
  const base = layout([['a', ['t1']], ['b', ['t2']], ['c', []]], 'a')
  const mine = removeArea(setGrid(setGrid(base, 'a', { x: 1 }, ['t1', 't3']), 'b', { x: 1 }, ['t2']), 'c')
  const theirs = { ...setGrid(base, 'b', { x: 9 }, ['t2', 't3']), version: 4, active: 'b' }
  const joined = merge(base, mine, theirs)
  expect(joined.areas.map(item => [item.id, item.grid, item.terminals])).toEqual([['a', { x: 1 }, ['t1', 't3']], ['b', { x: 9 }, ['t2']]])
  expect([joined.version, joined.active]).toEqual([4, 'b'])
})
