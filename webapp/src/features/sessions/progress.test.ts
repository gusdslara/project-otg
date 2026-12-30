import { describe, expect, it } from 'vitest'
import { card, session } from '@/test/helpers'
import { doingOf, progressSaid, sessionCard, sessionProgress } from './progress'

// O caso que confundia: a conversa dizia 50% com 1 de 3 tarefas e o card da mesma tarefa, 22%.
const tasks = { percent: 50, done: 1, total: 3, label: 'Escrever a migração' }
const talk = session({ id: 's-perm', progress: tasks, cardRef: { id: 'c6', number: 6, title: 'Migrar o cadastro' } })
const engine = card({ id: 'c6', number: 6, origin: 'board', session: { host: 'casa', id: 's-perm' }, progress: { percent: 22, done: 1, total: 3, label: 'Em andamento' } })

describe('um número só por conversa', () => {
  it('conversa de card do motor mostra o percentual do card, com as tarefas ao lado em palavras', () => {
    const shown = sessionProgress(talk, engine, true)
    expect(shown).toMatchObject({ from: 'card', percent: 22, tasks: '1 de 3 tarefas' })
    expect(shown.progress).toEqual({ percent: 22, done: 1, total: 3, label: 'Escrever a migração' })
    // Sem tarefa atual na conversa, o rótulo é o do card.
    expect(sessionProgress({ ...talk, progress: { ...tasks, label: '' } }, engine, true).progress?.label).toBe('Em andamento')
    expect(progressSaid(shown)).toBe('22% · 1 de 3 tarefas')
    expect(progressSaid(shown, true)).toBe('22% do card · 1 de 3 tarefas')
  })
  it('card do motor sem percentual ainda: nenhum número, só as tarefas', () => {
    const shown = sessionProgress(talk, { ...engine, progress: { percent: null, done: 0, total: 0, label: '' } }, true)
    expect(shown).toMatchObject({ from: null, percent: null, tasks: '1 de 3 tarefas' })
    expect(progressSaid(shown, true)).toBe('1 de 3 tarefas')
  })
  it('conversa sem card do motor tira o percentual das tarefas e diz a conta: a tarefa em andamento vale meia', () => {
    for (const own of [undefined, card({ id: 'c6', origin: 'session', progress: { percent: 95, done: 1, total: 3, label: '' } })]) {
      const shown = sessionProgress(talk, own, true)
      expect(shown).toMatchObject({ from: 'tasks', percent: 50, progress: tasks, tasks: '1 de 3 tarefas, 1 em andamento' })
      expect(progressSaid(shown, true)).toBe('50% · 1 de 3 tarefas, 1 em andamento')
    }
    expect(progressSaid(sessionProgress(session({ progress: { percent: 67, done: 2, total: 3, label: '' } }), undefined, false))).toBe('67% · 2 de 3 tarefas')
  })
  it('com card e o quadro ainda por chegar não mostra número: não se sabe de quem é a conta', () => {
    const shown = sessionProgress(talk, undefined, false)
    expect(shown).toMatchObject({ from: null, percent: null, tasks: '1 de 3 tarefas' })
    expect(shown.progress?.percent).toBeNull()
    expect(sessionProgress(session({ progress: tasks, card: 'c6' }), undefined, false).percent).toBeNull()
  })
  it('sem lista de tarefas nem card não inventa nada', () => {
    expect(sessionProgress(session(), undefined, true)).toEqual({ from: null, percent: null, progress: null, tasks: '' })
    expect(progressSaid(sessionProgress(session({ progress: { percent: null, done: 0, total: 0, label: '' } }), undefined, true))).toBe('')
  })
})

it('tarefas em andamento saem do percentual só quando a conta fecha', () => {
  expect(doingOf(tasks)).toBe(1)
  expect(doingOf({ percent: 67, done: 2, total: 3, label: '' })).toBe(0)
  expect(doingOf({ percent: 50, done: 0, total: 2, label: '' })).toBe(2)
  expect(doingOf({ percent: 21, done: 1, total: 7, label: '' })).toBe(1)
  // Um percentual que não veio das tarefas (o de um card) não vira "em andamento".
  expect(doingOf({ percent: 22, done: 1, total: 3, label: '' })).toBe(0)
  expect(doingOf({ percent: null, done: 1, total: 3, label: '' })).toBe(0)
  expect(doingOf(null)).toBe(0)
})

it('acha o card pela conversa que ele aponta e, sem isso, pelo que a conversa cita', () => {
  const other = card({ id: 'c9', session: { host: 'notebook', id: 's-perm' } })
  expect(sessionCard([other, engine], 'casa', session({ id: 's-perm' }))).toBe(engine)
  expect(sessionCard([other, engine], 'notebook', session({ id: 's-perm' }))).toBe(other)
  expect(sessionCard([engine], 'casa', session({ id: 'outra', cardRef: { id: 'c6', number: 6, title: '' } }))).toBe(engine)
  expect(sessionCard([engine], 'casa', session({ id: 'outra', card: 'c6' }))).toBe(engine)
  expect(sessionCard([engine], 'casa', session({ id: 'outra' }))).toBeUndefined()
  expect(sessionCard(undefined, 'casa', talk)).toBeUndefined()
})
