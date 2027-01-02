import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COURSE, courseFor } from '../course'
import { crosses, grow, overlap, place, placeHead, type Box, type Size } from './layout'
import { entryOf, SCREENS, screenOf, screensFor, taughtBy } from './screens'

const source = (folder = join(import.meta.dirname, '../../..')) => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.tsx')).map(name => readFileSync(join(folder, name), 'utf8')).join('\n')
const steps = COURSE.flatMap(module => module.steps)

describe('as telas do destaque', () => {
  it('cobrem o Painel, as Sessões e o Kanban, e cada uma abre por um passo do curso', () => {
    expect(SCREENS.map(screen => screen.id)).toEqual(expect.arrayContaining(['painel', 'sessoes', 'kanban']))
    for (const screen of SCREENS) { expect(entryOf(screen, COURSE)?.route, screen.id).toBe(screen.route); expect(screenOf(screen.route)).toBe(screen) }
  })
  it('todo alvo está escrito em alguma tela, e todo passo ligado a uma legenda existe no curso', () => {
    const written = source()
    for (const screen of SCREENS) for (const mark of screen.marks) {
      // Os itens do menu ganham o nome pelo rótulo (menuTarget em Shell.tsx).
      // Um alvo de uma família (acao.<id>, kanban.coluna.<id>) é montado no código: vale o começo do nome.
      const stem = mark.target.slice(0, mark.target.lastIndexOf('.') + 1)
      if (!mark.target.startsWith('menu.')) expect(written.split('data-tutorial=').slice(1).some(rest => { const value = rest.slice(0, 90); return value.includes(mark.target) || value.includes(stem + "'") || value.includes(stem + '${') }), mark.target).toBe(true)
      if (mark.step) expect(steps.map(step => step.id), screen.id + ' ' + mark.target).toContain(mark.step)
    }
  })
  it('"Entendi" marca só os passos do curso de quem vê, e quem não alcança uma tela não passa por ela', () => {
    const kanban = screenOf('/kanban')!
    expect(taughtBy(kanban, COURSE)).toEqual(['kanban.card', 'kanban.quadro', 'kanban.revisao'])
    const may = (can: string) => can === 'sessions.view'
    expect(taughtBy(kanban, courseFor(may))).toEqual([])
    expect(screensFor(may).map(screen => screen.id)).toEqual(['painel', 'sessoes'])
  })
})

describe('o lugar das legendas', () => {
  const view: Size = { w: 1360, h: 860 }
  // O Painel: três botões colados, as medidas, uma lista, a busca e o botão do topo, e o item do menu.
  const targets: Box[] = [
    { x: 900, y: 150, w: 40, h: 40 }, { x: 944, y: 150, w: 40, h: 40 }, { x: 988, y: 150, w: 40, h: 40 },
    { x: 300, y: 210, w: 900, h: 90 }, { x: 300, y: 340, w: 520, h: 180 }, { x: 860, y: 340, w: 340, h: 120 },
    { x: 12, y: 96, w: 160, h: 32 }, { x: 180, y: 96, w: 80, h: 32 }, { x: 4, y: 142, w: 264, h: 36 },
  ]
  const sizes: Size[] = targets.map((_, index) => ({ w: 180 + index % 3 * 38, h: index % 2 ? 50 : 32 }))
  const head = placeHead({ w: 384, h: 200 }, targets, view)
  const { placed, crowded } = place(targets, sizes, view, [head])

  it('nenhuma legenda cobre outra, um alvo ou o cabeçalho, e todas cabem na janela', () => {
    expect(crowded).toBe(false)
    expect(placed.filter(Boolean)).toHaveLength(targets.length)
    for (const [index, note] of placed.entries()) {
      expect(note.x >= 0 && note.y >= 0 && note.x + note.w <= view.w && note.y + note.h <= view.h, 'janela ' + index).toBe(true)
      expect(overlap(note, head), 'cabeçalho ' + index).toBe(0)
      for (const target of targets) expect(overlap(note, target), 'alvo ' + index).toBe(0)
      for (const [other, next] of placed.entries()) if (other !== index) expect(overlap(note, next), index + ' sobre ' + other).toBe(0)
    }
    for (const target of targets) expect(overlap(head, target)).toBe(0)
  })
  it('a linha de uma legenda sai do alvo dela e não risca outro alvo', () => {
    for (const [index, note] of placed.entries()) {
      const [x, y] = note.line, own = grow(targets[index]!, 1)
      expect(x >= own.x && x <= own.x + own.w && y >= own.y && y <= own.y + own.h, 'saída ' + index).toBe(true)
      for (const [other, target] of targets.entries()) if (other !== index) expect(crosses(note.line, target), index + ' risca ' + other).toBe(false)
    }
  })
  it('numa tela em que não cabem, avisa: quem chama troca para a lista numerada', () => {
    const small: Size = { w: 360, h: 300 }
    const close: Box[] = [0, 1, 2, 3, 4, 5].map(index => ({ x: 20 + index % 3 * 110, y: 20 + Math.floor(index / 3) * 130, w: 100, h: 110 }))
    expect(place(close, close.map(() => ({ w: 220, h: 50 })), small).crowded).toBe(true)
  })
  it('sabe quando um traço passa por dentro de uma caixa', () => {
    const box = { x: 10, y: 10, w: 20, h: 20 }
    expect([crosses([0, 20, 40, 20], box), crosses([0, 0, 40, 5], box), crosses([0, 0, 40, 40], box), crosses([20, 0, 20, 9], box)]).toEqual([true, false, true, false])
  })
})
