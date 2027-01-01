import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planColumns, suggestMapping, targetOf, uncovered, type Mapping } from '../../shared/github.ts'
import { closed, follow, hold, reconcile, reopened } from '../../src/github/rules.ts'
import { claimable } from '../../src/kanban/domain.ts'
import { cardOf, projectOf } from '../kanban/support.ts'

const options = (...names: string[]) => names.map((name, at) => ({ id: 'o' + (at + 1), name, color: 'GRAY', description: '' }))
const basic = options('Todo', 'In Progress', 'Done'), mapping: Mapping = { o1: 'todo', o2: 'coding', o3: 'delivered' }

test('a sugestão lê os nomes comuns nos quatro idiomas, e não adivinha o que não conhece', () => {
  const names = (...list: string[]) => Object.values(suggestMapping(options(...list)))
  assert.deepEqual(names('Backlog', 'Ready', 'In progress', 'In review', 'Done'), ['ideas', 'todo', 'coding', 'review', 'delivered'])
  assert.deepEqual(names('Ideias', 'A fazer', 'Em andamento', 'Pronto', 'Review', 'Concluído'), ['ideas', 'todo', 'coding', 'ready', 'review', 'delivered'])
  assert.deepEqual(names('Por hacer', 'En curso', 'Hecho', 'À faire', 'En cours', 'Ready for review'), ['todo', 'coding', 'delivered', 'todo', 'coding', 'review'])
  assert.deepEqual(names('Banana', '🚀'), [null, null])
  assert.deepEqual(uncovered(mapping, basic), ['ideas', 'ready', 'review'])
  assert.equal(targetOf({ o1: null, o2: 'todo', o3: 'todo' }, basic, 'todo'), 'o2')
})

test('só a mudança de um lado move o outro; quando os dois mudam, vale o daqui', () => {
  const look = (seen: [string | null, any], there: string | null, here: any) => reconcile({ mapping, options: basic, seen: { option: seen[0], column: seen[1] }, there, here })
  assert.deepEqual(look(['o1', 'todo'], 'o1', 'todo'), { kind: 'none' })
  // Diferentes, mas como já estavam: ninguém mexeu.
  assert.deepEqual(look(['o3', 'ideas'], 'o3', 'ideas'), { kind: 'none' })
  assert.deepEqual(look(['o1', 'todo'], 'o3', 'todo'), { kind: 'apply', column: 'delivered' })
  assert.deepEqual(look(['o1', 'todo'], 'o1', 'coding'), { kind: 'push', option: 'o2', conflict: false })
  assert.deepEqual(look(['o1', 'todo'], 'o3', 'coding'), { kind: 'push', option: 'o2', conflict: true })
  assert.deepEqual(look(['o1', 'todo'], 'o2', 'coding'), { kind: 'agree' })
  assert.equal(look(['o1', 'todo'], 'o1', 'review').kind, 'apart')
  assert.equal(look(['o1', 'todo'], null, 'todo').kind, 'apart')
})

test('um movimento no GitHub nunca tira o card da IA, nunca o leva até ela e nunca solta quem espera', () => {
  const to = (card: any, column: any, more: any = {}) => follow(cardOf(card), column, { name: 'X', starts: false, holds: false, now: 1, ...more })
  for (const column of ['coding', 'ready', 'review']) {
    assert.ok('refused' in to({ column }, 'delivered'), column)
    assert.ok('refused' in to({ column: 'todo' }, column), column)
  }
  assert.ok('refused' in to({ column: 'todo', leaseUntil: 9 }, 'ideas'))
  assert.ok('refused' in to({ column: 'todo' }, 'delivered', { holds: true }))
  assert.ok('refused' in to({ archivedAt: 1 }, 'todo'))
  const done = to({ column: 'todo', released: true, queued: true }, 'delivered')
  assert.ok('card' in done && done.card.column === 'delivered' && !done.card.released && !done.card.queued)
})

test('o que chega a A fazer pelo GitHub fica parado, também em projeto que começa sozinho', () => {
  const project = projectOf({ autoStart: true }), free = (card: any) => claimable(card, project, 10, false, null)
  const fresh = { column: 'ideas' as const, round: 0 }
  const moved = (card: any, starts: boolean) => { const change = follow(cardOf(card), 'todo', { name: 'Todo', starts, holds: false, now: 1 }); assert.ok('card' in change); return change.card }
  assert.equal(free(cardOf({ column: 'todo', round: 0 })), true)
  assert.equal(free(cardOf(hold({ column: 'todo' as const, round: 0 }))), false)
  assert.equal(free(moved(fresh, false)), false)
  assert.equal(free(moved(fresh, true)), true)
  // Trabalho já feito uma vez não se repete por um clique de lá, nem com a opção ligada.
  assert.equal(free(moved({ column: 'ideas', round: 2 }, true)), false)
  assert.equal(free(moved({ column: 'delivered', round: 0 }, true)), false)
})

test('issue fechada conclui ou arquiva só o card que ninguém começou, e reabrir desfaz isso parado', () => {
  assert.equal(closed(cardOf({ column: 'todo', round: 0 }), 'completed', false, 5)?.card.column, 'delivered')
  const away = closed(cardOf({ column: 'ideas', round: 0 }), 'not_planned', false, 5)!.card
  assert.deepEqual([away.archivedAt, away.archivedBy], [5, 'auto'])
  assert.equal(closed(cardOf({ column: 'coding' }), 'completed', false, 5), undefined)
  assert.equal(closed(cardOf({ column: 'todo', round: 0 }), 'completed', true, 5), undefined)
  const back = reopened(away, 6)!.card
  assert.deepEqual([back.archivedAt, back.column, back.released, back.queued], [null, 'ideas', false, false])
  assert.equal(reopened(cardOf({ column: 'delivered', round: 1 }), 6), undefined)
})

test('criar o que falta nunca renomeia nem apaga, e igualar só apaga o que foi pedido', () => {
  const plan = planColumns(basic, mapping, 'missing')
  assert.deepEqual([plan.plan.create.map(item => item.column), plan.plan.rename, plan.plan.remove], [['ideas', 'ready', 'review'], [], []])
  // As que já existem levam o id, sem o qual os itens delas perderiam a coluna.
  assert.deepEqual(plan.options.map(item => [item.id, item.name]), [[undefined, 'Ideias'], ['o1', 'Todo'], ['o2', 'In Progress'], [undefined, 'Pronto'], [undefined, 'Review'], ['o3', 'Done']])
  const four = options('Todo', 'Doing', 'Next', 'Solta'), pairs: Mapping = { o1: 'todo', o2: 'coding', o3: 'todo', o4: null }
  const kept = planColumns(four, pairs, 'match', { items: { o3: 2 } })
  assert.deepEqual([kept.plan.rename.map(item => item.to), kept.plan.remove, kept.plan.extra.map(item => item.id)], [['A fazer', 'Em andamento'], [], ['o3', 'o4']])
  const gone = planColumns(four, pairs, 'match', { remove: true, items: { o3: 2 } })
  assert.deepEqual([gone.plan.remove, gone.plan.extra.map(item => item.id)], [[{ id: 'o3', name: 'Next', to: 'o1', items: 2 }], ['o4']])
  assert.ok(gone.options.some(item => item.id === 'o4'))
})
