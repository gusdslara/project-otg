import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../src/common.ts'
import { SITUATIONS, type Situation } from '../../src/contract.ts'
import { act, advance, cardInput, cardView, checkDev, claim, claimable, edit, ensureAgent, follow, inEnvironment, message, move, projectInput, sessionInput, settle, situationOf, spoke,
  type Card, type Context, type SessionReport } from '../../src/kanban/domain.ts'
import { cardOf, projectOf } from './support.ts'

const sha = 'a'.repeat(40)
const project = projectOf()
const around = (patch: Partial<Context> = {}): Context => ({ now: 100, paused: false, reason: null, seen: () => true, ...patch })
const conflict = (work: () => unknown) => assert.throws(work, (error: unknown) => error instanceof HttpError && error.status === 409)
const state = (patch: Partial<Card>, context: Partial<Context> = {}, of = project) => situationOf(cardOf(patch), of, around(context))
const pr = { number: 1, url: 'https://github.com/dono/app/pull/1', state: 'open' as const }

test('cada fato do card vira um estado só, com o motivo escrito', () => {
  const coding = { column: 'coding', stage: 'coding', leaseUntil: 200 } as const
  const cases: [Partial<Card>, Situation, RegExp?, Partial<Context>?][] = [
    [{}, 'idle'], [{ column: 'todo' }, 'idle', /liberar/], [{ column: 'todo', released: true }, 'queued'],
    [{ column: 'todo', released: true }, 'queued', /^Na fila\. A máquina não responde agora\.$/, { seen: () => false }],
    [{ column: 'todo', released: true }, 'paused', /férias/, { paused: true, reason: 'férias' }],
    [coding, 'working', /Em andamento/], [{ ...coding, doing: 'Editando soma.ts' }, 'working', /Editando soma.ts/],
    [{ ...coding, leaseUntil: null }, 'queued'], [{ ...coding, leaseUntil: 50 }, 'offline', /^A máquina não responde agora\.$/],
    [{ ...coding, flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?', leaseUntil: null }, 'question', /Qual cor/],
    [{ ...coding, flag: 'needs_you', hold: 'pending', flagReason: 'rm -r', signal: { situation: 'permission', text: '' } }, 'permission'],
    [{ ...coding, flag: 'needs_you', hold: 'pending', flagReason: 'x?', signal: { situation: 'question', text: '' } }, 'question'],
    [{ ...coding, flag: 'needs_you', hold: 'quota', flagReason: 'Limite de uso até 14:30', leaseUntil: null }, 'blocked', /14:30/],
    [{ ...coding, flag: 'failed', flagReason: 'Testes falharam', leaseUntil: null }, 'error', /Testes/],
    [{ ...coding, flag: 'paused', hold: 'paused', flagReason: 'Pausado por você.', leaseUntil: null }, 'paused'],
    [{ ...coding, flag: 'paused', hold: 'interrupted', flagReason: 'Você interrompeu a IA.', leaseUntil: null }, 'interrupted'],
    [{ column: 'ready', stage: 'waiting_review' }, 'review'], [{ column: 'ready', stage: 'waiting_review', autoReview: true }, 'queued'],
    [{ column: 'review', stage: 'waiting_publish' }, 'publish'], [{ column: 'review', stage: 'waiting_publish', publishRequested: true }, 'queued'],
    [{ column: 'delivered', stage: 'done' }, 'delivered'],
  ]
  for (const [patch, expected, text, context] of cases) {
    const found = state(patch, context)
    assert.equal(found.situation, expected, JSON.stringify(patch))
    if (text) assert.match(found.text, text)
    assert.ok(found.text && found.text.length <= 140 && SITUATIONS[found.situation])
  }
})

/** Repeatable random numbers: a failure can be run again. */
function random(seed: number) {
  return (max: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * max) }
}

test('propriedade: o progresso nunca diminui na mesma rodada e só chega a 100 em Entregue', () => {
  const path = ['coding', 'testing', 'opening_pr', 'waiting_review', 'reviewing', 'merging', 'waiting_publish', 'publishing', 'checking', 'done'] as const
  let arrived = 0
  for (let seed = 1; seed <= 400; seed++) {
    const pick = random(seed)
    let card = settle(claim(cardOf({ column: 'todo', released: true, acceptance: [{ text: 'a', done: false }, { text: 'b', done: false }] }), projectOf({ deployCommand: 'x' }), 1e6).card)
    let highest = card.percent!, round = card.round, delivered = false
    for (let step = 0; step < 60; step++) {
      const total = pick(6), done = pick(total + 1)
      const following = path.indexOf(card.stage as typeof path[number]) + 1
      const next = path[pick(3) ? Math.min(following, path.length - 1) : pick(path.length)]
      try {
        const change = pick(12) === 0 ? act({ ...card, flag: 'failed', leaseUntil: null }, 'retry', project, 100)
          : pick(15) === 0 ? { card: message(card, project, around()).card }
            : advance({ ...card, column: next === 'reviewing' && card.stage === 'waiting_review' ? 'review' : card.column, leaseUntil: 1e6 }, {
              stage: next, sha, tasks: { percent: total ? Math.round(done / total * 100) : null, done, total, label: '' }, criteria: [{ text: 'a', done: pick(2) === 1 }],
              patch: { tests: { state: pick(4) ? 'passed' : 'failed', summary: '', sha }, review: { state: 'approved', summary: '', sha }, pr: { ...pr, state: AFTER.has(next) ? 'merged' : 'open' } },
            }, project, { leaseUntil: 1e6, stopped: false })
        card = settle(change.card)
      } catch (error) { if (!(error instanceof HttpError)) throw error; continue }
      const { percent } = cardView(card, project, false, around()).progress
      assert.ok(percent >= 0 && percent <= 100, 'semente ' + seed)
      assert.equal(percent === 100, card.column === 'delivered', 'semente ' + seed)
      if (card.round === round) assert.ok(percent >= highest, `semente ${seed}: ${highest} → ${percent}`)
      highest = percent
      round = card.round
      delivered ||= card.column === 'delivered'
      if (delivered) { arrived++; break }
    }
  }
  assert.ok(arrived > 20, 'poucas sequências chegaram ao fim: ' + arrived)
})
const AFTER = new Set(['waiting_publish', 'publishing', 'checking', 'done'])

test('o progresso segue as etapas e junta tarefas da IA com critérios', () => {
  const at = (patch: Partial<Card>) => settle(cardOf({ leaseUntil: 200, ...patch })).percent
  const tasks = { percent: 50, done: 1, total: 2, label: 'Criar a soma' }
  assert.equal(at({ column: 'coding', stage: 'preparing' }), 3)
  assert.equal(at({ column: 'coding', stage: 'coding' }), 5)
  assert.equal(at({ column: 'coding', stage: 'coding', tasks }), 30)
  assert.equal(at({ column: 'coding', stage: 'coding', tasks, acceptance: [{ text: 'a', done: true }] }), 37)
  const review = { state: 'approved', summary: '', sha }
  assert.equal(at({ column: 'review', stage: 'reviewing', tests: { state: 'passed', summary: '', sha } as Card['tests'], review }), 88, 'a review aprovada já conta')
  assert.deepEqual((['testing', 'opening_pr', 'waiting_review', 'reviewing', 'merging', 'waiting_publish', 'publishing', 'checking'] as const).map(stage => at({ column: 'review', stage })), [60, 70, 73, 80, 88, 94, 96, 98])
})

test('na correção o card diz o que está sendo corrigido e separa o que é da tentativa anterior', () => {
  const tests = { state: 'passed' as const, summary: '', sha }, review = { state: 'rejected', summary: '', sha }
  const tasks = { percent: 50, done: 1, total: 2, label: 'Criar a soma' }
  const view = (patch: Partial<Card>) => cardView(cardOf({ column: 'coding', stage: 'coding', attempt: 2, leaseUntil: 200, tasks, percent: 80, tests, review, ...patch }), project, false, around())
  const fixing = view({})
  assert.deepEqual(fixing.progress, { percent: 80, done: 1, total: 2, label: 'Corrigindo o que a review apontou, tentativa 2 de 3' })
  assert.deepEqual([fixing.tests.previous, fixing.review.previous], [true, true])
  assert.equal(view({ tests: { ...tests, state: 'failed' } }).progress.label, 'Corrigindo os testes, tentativa 2 de 3')
  // The tests broke because of the target branch: nobody spent an attempt.
  assert.equal(view({ attempt: 1, review: null, tests: { ...tests, state: 'failed' } }).progress.label, 'Corrigindo os testes')
  const testing = view({ stage: 'testing', tests: { ...tests, state: 'running', sha: 'b'.repeat(40) } })
  assert.deepEqual([testing.progress.label, testing.tests.previous, testing.review.previous], ['Rodando os testes', undefined, true])
  const approved = view({ column: 'review', stage: 'merging', review: { ...review, state: 'approved' } })
  assert.deepEqual([approved.tests.previous, approved.review.previous], [undefined, undefined])
  assert.equal(view({ column: 'review', stage: 'reviewing', flag: 'failed' }).review.previous, undefined)
})

test('PC que parou de chamar aparece desligado na hora, sem esperar a reserva vencer', () => {
  const card = cardOf({ column: 'coding', stage: 'coding', leaseUntil: 200, doing: 'Editando' })
  assert.equal(situationOf(card, project, around()).situation, 'working')
  assert.equal(situationOf(card, project, around({ seen: () => false })).situation, 'offline')
  assert.equal(cardView(card, project, false, around({ seen: () => false })).now, null)
})

test('escrever na conversa solta a pergunta, mas não aprova nada nem mexe em outra pausa', () => {
  const asked = cardOf({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question', flagReason: 'Qual cor?', sessionId: 's1' })
  assert.deepEqual([spoke(asked, 's1', 100)?.card.flag, spoke(asked, 's1', 100)?.card.version], [null, 2])
  assert.equal(spoke({ ...asked, flag: 'paused', hold: 'interrupted' }, 's1', 100)?.card.flag, null)
  for (const patch of [{ hold: 'paused', flag: 'paused' }, { hold: 'limit' }, { hold: 'other', holdKey: 'git:1' }, { hold: 'sensitive', stage: 'reviewing' }, { hold: 'other', stage: 'testing' }, { sessionId: 's2' }, { flag: null, hold: null }] as Partial<Card>[]) {
    assert.equal(spoke({ ...asked, ...patch }, 's1', 100), undefined, JSON.stringify(patch))
  }
})

test('a pergunta entra no card em nome da IA; o que o motor diz, em nome do sistema', () => {
  const card = cardOf({ column: 'coding', stage: 'coding', leaseUntil: 50 })
  const last = (report: object) => advance(card, { flag: 'needs_you', ...report }, project, { leaseUntil: 100, stopped: false }).events.at(-1)!
  const asked = last({ hold: 'question', waiting: 'question', flagReason: 'Qual cor?' })
  assert.deepEqual([asked.author, asked.text], ['coder', 'Pergunta da IA: Qual cor?'])
  assert.equal(last({ hold: 'question', flagReason: 'A IA terminou sem mudar nada.' }).author, 'system')
})

test('recomeçar zera o progresso e as marcas; teste rodando some quando ninguém mais roda', () => {
  const card = cardOf({ column: 'ready', stage: 'waiting_review', percent: 73, tasks: { percent: 100, done: 1, total: 1, label: '' }, acceptance: [{ text: 'a', done: true }], pr })
  const again = settle(move(card, 'todo', 0).card)
  assert.deepEqual([again.percent, again.tasks, again.acceptance[0].done], [0, null, false])
  assert.equal(settle(cardOf({ column: 'coding', stage: 'testing', leaseUntil: null, tests: { state: 'running', summary: '' } })).tests, null)
})

test('pedido aberto numa execução que acabou pode ser retomado pelo motor, e limite de uso termina sozinho', () => {
  const dead = cardOf({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'pending', flagReason: 'x', leaseUntil: 50 })
  assert.equal(claimable(dead, project, 100), true)
  assert.equal(claim(dead, project, 200).card.flag, null)
  assert.equal(claimable({ ...dead, leaseUntil: 200 }, project, 100), false)
  assert.equal(advance({ ...dead, leaseUntil: 200 }, { release: true }, project, { leaseUntil: 300, stopped: false }).card.flag, null)
  const quota = cardOf({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'quota', retryAt: 500 })
  assert.deepEqual([claimable(quota, project, 499), claimable(quota, project, 500), claimable({ ...quota, retryAt: null }, project, 900)], [false, true, false])
})

test('mensagem para a IA é entregue, reabre o card ou é recusada; nunca se perde', () => {
  const to = (patch: Partial<Card>, context: Partial<Context> = {}) => message(cardOf(patch), project, around(context))
  assert.equal(to({ column: 'coding', stage: 'coding', leaseUntil: 200 }).delivered, 'now')
  const answered = to({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question' })
  assert.deepEqual([answered.delivered, answered.card.flag], ['now', null])
  assert.equal(to({ column: 'coding', stage: 'coding', flag: 'paused', hold: 'interrupted' }).card.flag, null)
  const paused = to({ column: 'coding', stage: 'coding', flag: 'paused', hold: 'paused' })
  assert.deepEqual([paused.delivered, paused.card.flag], ['next_round', 'paused'])
  // With an open request nobody reads anything until it is answered.
  const waiting = to({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'pending', leaseUntil: 200 })
  assert.deepEqual([waiting.delivered, waiting.card.flag], ['next_round', 'needs_you'])
  const talk = { origin: 'session', sessionHost: 'casa', sessionId: 's1', column: 'coding', stage: 'coding' } as const
  assert.deepEqual((['working', 'permission', 'question'] as const).map(situation => to({ ...talk, signal: { situation, text: '' } }).delivered), ['now', 'next_round', 'next_round'])
  assert.equal(to({ column: 'todo' }).delivered, 'next_round')
  assert.equal(to({ column: 'coding', stage: 'coding', leaseUntil: 200 }, { seen: () => false }).delivered, 'next_round')
  for (const stage of ['waiting_review', 'reviewing'] as const) {
    const back = to({ column: 'review', stage, pr, percent: 80, tests: { state: 'passed', summary: '', sha }, leaseUntil: stage === 'reviewing' ? 200 : null })
    assert.deepEqual([back.delivered, back.card.column, back.card.stage, back.card.round, back.card.leaseUntil, back.card.percent, back.card.tests], ['reopened', 'coding', 'preparing', 2, null, null, null])
  }
  conflict(() => to({ column: 'review', stage: 'merging', leaseUntil: 200, pr }))
  conflict(() => to({ column: 'review', stage: 'waiting_publish', pr: { ...pr, state: 'merged' } }))
  conflict(() => to({ column: 'delivered', stage: 'done' }))
})

test('mensagem que chega no meio desvia o card de volta para a IA antes do PR e do merge', () => {
  const card = cardOf({ column: 'coding', stage: 'testing', leaseUntil: 50 })
  const report = { stage: 'opening_pr' as const, patch: { tests: { state: 'passed' as const, summary: '', sha } } }
  assert.equal(advance(card, report, project, { leaseUntil: 100, stopped: false }).card.stage, 'opening_pr')
  assert.equal(advance(card, report, project, { leaseUntil: 100, stopped: false, unread: true }).card.stage, 'coding')
})

const told = (patch: Partial<SessionReport> = {}): SessionReport => ({ session: 's1', title: 'Conversa', titleBy: 'auto', spec: '', agent: { agent: 'claude', model: null, effort: null }, extern: false,
  situation: 'working', situationText: 'Pensando', progress: null, tests: null, now: null, costUsd: null, events: [], ...patch })
const checked = { state: 'complete' as const, items: [], at: 1 }
const list = (done: number, total: number) => ({ percent: Math.round(done / total * 100), done, total, label: '' })

test('card de conversa: acompanha, se conclui com o fim provado e volta quando a conversa continua', () => {
  let card = cardOf({ origin: 'session', sessionHost: 'casa', sessionId: 's1', column: 'coding', stage: 'coding', fence: 0, titleBy: 'auto' })
  const tell = (patch: Partial<SessionReport>) => { card = settle(follow(card, told(patch)).card); return situationOf(card, project, around()).situation }
  const percent = () => cardView(card, project, false, around()).progress.percent
  assert.equal(tell({}), 'working')
  assert.deepEqual([percent(), cardView(card, project, false, around()).progress.label], [null, 'Em andamento'])
  tell({ progress: list(1, 2) })
  tell({ progress: list(0, 3) })
  assert.equal(percent(), 50)
  assert.equal(tell({ situation: 'question', situationText: 'Qual banco?' }), 'question')
  assert.equal(card.flag, 'needs_you')
  conflict(() => act({ ...card, signal: { situation: 'working', text: '' } }, 'conclude', project, 0))
  // An open request is not concluded by accident; who confirms is believed, also when the last news is that the AI was working.
  for (const [situation, words] of [['question', /resposta de uma pergunta/], ['permission', /espera uma permissão/]] as const) {
    const asking = { ...card, signal: { situation, text: '' } }
    assert.throws(() => act(asking, 'conclude', project, 0), (error: any) => error.status === 409 && error.extra.force === true && words.test(error.message))
    assert.equal(act(asking, 'conclude', project, 0, true).card.column, 'delivered')
  }
  assert.equal(act({ ...card, signal: { situation: 'working', text: '' } }, 'conclude', project, 0, true).card.column, 'delivered')
  assert.equal(tell({ situation: 'done', situationText: 'Terminei.', progress: list(3, 3), check: checked }), 'delivered')
  assert.deepEqual([card.column, percent(), card.flag], ['delivered', 100, null])
  assert.equal(tell({ situation: 'done', situationText: 'Terminei.', check: checked }), 'delivered')
  // The old list is still complete when the new request begins.
  assert.equal(tell({ progress: list(3, 3) }), 'working')
  assert.deepEqual([card.column, card.round, percent()], ['coding', 1 + 1, null])
  tell({ progress: list(3, 4) })
  assert.equal(percent(), 75)
  tell({ situation: 'done', situationText: 'De novo.', check: checked })
  // Taken back by the person, the same end does not conclude it again.
  assert.equal(card.column, 'delivered')
  card = settle(act(card, 'reopen', project, 0).card)
  assert.equal(tell({ situation: 'done', situationText: 'De novo.', check: checked }), 'done')
  assert.deepEqual([card.column, percent()], ['ready', 95])
  // A machine that does not check leaves it to the person.
  let old = cardOf({ origin: 'session', sessionHost: 'casa', sessionId: 's2', column: 'coding', stage: 'coding', fence: 0, titleBy: 'auto' })
  old = settle(follow(old, told({ situation: 'done', situationText: 'Terminei.' })).card)
  assert.equal(old.column, 'ready')
})

test('a IA parou sem terminar: o card não fica pronto, diz o que falta e só conclui com a confirmação do dono', () => {
  let card = cardOf({ origin: 'session', sessionHost: 'casa', sessionId: 's1', column: 'coding', stage: 'coding', fence: 0, titleBy: 'auto' })
  const say = (check?: SessionReport['check'], patch: Partial<SessionReport> = {}) => { const change = follow(card, told({ situation: 'done', situationText: 'Pronto!', progress: list(3, 3), check, ...patch })); card = settle(change.card); return change.events }
  const view = () => { const { situation, situationText, column, progress, check } = cardView(card, project, false, around()); return { situation, situationText, column, percent: progress.percent, label: progress.label, check: check?.state } }
  const missing = { state: 'pending' as const, items: ['Sem commit em loja: a.ts.'], at: 1 }
  const refused = (words: RegExp) => assert.throws(() => act(card, 'conclude', project, 0), (error: any) => error.status === 409 && error.extra.force === true && words.test(error.message))
  assert.deepEqual(say({ state: 'checking', items: [], at: 0 }), [])
  assert.deepEqual(view(), { situation: 'working', situationText: 'Conferindo se terminou mesmo', column: 'coding', percent: 90, label: 'Conferindo se terminou mesmo', check: 'checking' })
  refused(/ainda confere/)
  assert.deepEqual(say(missing).map(item => [item.kind, item.text]), [['blocker', 'A IA parou, mas ainda falta: Sem commit em loja: a.ts.']])
  assert.deepEqual(view(), { situation: 'blocked', situationText: 'Sem commit em loja: a.ts.', column: 'coding', percent: 90, label: 'Falta terminar', check: 'pending' })
  assert.deepEqual([card.flag, say(missing)], ['needs_you', []])
  refused(/Ainda falta: Sem commit em loja: a\.ts\./)
  const forced = act(card, 'conclude', project, 0, true)
  assert.deepEqual([forced.card.column, forced.events[0]!.text], ['delivered', 'Concluído por você, sem a confirmação de que tudo terminou.'])
  // Reopened, it says again what is open instead of looking ready.
  assert.deepEqual([act(forced.card, 'reopen', project, 0).card.column, act(forced.card, 'reopen', project, 0).card.flag], ['coding', 'needs_you'])
  say({ state: 'unsure', items: ['Nenhum deploy foi visto depois da última mudança.'], at: 2 })
  assert.equal(view().label, 'Confira antes de concluir')
  refused(/Não dá para garantir/)
  assert.deepEqual(say(checked).map(item => item.text), ['A IA terminou, e o OTG conferiu que nada ficou em aberto.'])
  assert.deepEqual([view().column, view().percent, card.flag], ['delivered', 100, null])
  // Once concluded, only a new turn or the person brings it back.
  say({ state: 'checking', items: [], at: 0 })
  say(missing)
  assert.equal(card.column, 'delivered')
  say(checked)
  card = settle(act(card, 'reopen', project, 0).card)
  // The machine began again: what was already told stands while it looks.
  say({ state: 'checking', items: [], at: 0 })
  assert.equal(view().column, 'ready')
  // A file changed after it was ready.
  say(missing)
  assert.deepEqual([view().column, view().situation, view().percent], ['coding', 'blocked', 90])
})

test('máquina que caiu no meio: o card se conclui com a confirmação, e o que ela conta ao voltar não o reabre', () => {
  const base = cardOf({ origin: 'session', sessionHost: 'casa', sessionId: 's1', column: 'coding', stage: 'coding', fence: 0, titleBy: 'auto' })
  for (const situation of ['working', 'question', 'permission'] as const) {
    const before = follow(base, told({ situation, situationText: 'Antes da queda' })).card
    assert.throws(() => act(before, 'conclude', project, 0), (error: any) => error.status === 409 && error.extra.force === true)
    const over = settle(act(before, 'conclude', project, 0, true).card)
    for (const end of ['interrupted', 'error', 'blocked', 'done', 'idle'] as const) {
      const back = follow(over, told({ situation: end, situationText: 'Voltou', ...(end === 'done' ? { check: checked } : {}) }))
      assert.deepEqual([back.card.column, back.card.flag, back.events], ['delivered', null, []], situation + ' → ' + end)
      // Working again is news, and so is a new question.
      assert.equal(follow(back.card, told({ situation: 'working', situationText: 'De novo' })).card.column, 'coding')
      assert.equal(follow(back.card, told({ situation: 'question', situationText: 'Qual?' })).card.column, 'coding')
    }
  }
})

test('máquina que não confere: concluir pede confirmação; o que diz que parou no meio segue como era', () => {
  const base = cardOf({ origin: 'session', sessionHost: 'casa', sessionId: 's1', column: 'coding', stage: 'coding', fence: 0, titleBy: 'auto' })
  const old = follow(base, told({ situation: 'done', situationText: 'Pronto' })).card
  assert.deepEqual([old.column, cardView(old, project, false, around()).progress.label], ['ready', 'Confira antes de concluir'])
  assert.throws(() => act(old, 'conclude', project, 0), (error: any) => error.status === 409 && error.extra.force === true)
  assert.equal(act(old, 'conclude', project, 0, true).card.column, 'delivered')
  assert.equal(act(follow(base, told({ situation: 'interrupted', situationText: 'Parou' })).card, 'conclude', project, 0).card.column, 'delivered')
  const read = (check: object) => sessionInput({ session: 's1', path: '/x', title: 'T', agent: 'claude', situation: 'done', check }).check
  assert.deepEqual(read({ state: 'pending', items: [] })?.items, ['A última resposta não deixa claro se tudo foi feito.'])
  assert.throws(() => read({ state: 'sei lá' }))
})

test('card de conversa: só acompanha, nunca é assumido, e o título do dono vale para sempre', () => {
  const card = cardOf({ origin: 'session', sessionHost: 'casa', sessionId: 's1', column: 'coding', stage: 'coding', fence: 0, titleBy: 'auto' })
  assert.equal(claimable(card, project, 1e9), false)
  conflict(() => claim(card, project, 1))
  conflict(() => advance(card, {}, project, { leaseUntil: 1, stopped: false }))
  conflict(() => move(card, 'delivered', 0))
  conflict(() => edit(card, cardInput({ automation: { review: true } })))
  for (const action of ['start', 'pause', 'resume', 'take_over', 'retry', 'cancel', 'publish']) conflict(() => act(card, action, project, 0))
  const smart = follow(card, told({ title: 'Criar a tela de login', titleBy: 'ai' })).card
  assert.deepEqual([smart.title, smart.titleBy], ['Criar a tela de login', 'ai'])
  assert.equal(follow(smart, told()).card.title, 'Criar a tela de login')
  assert.equal(follow(smart, told({ title: 'Tela', titleBy: 'ai' })).card.title, 'Criar a tela de login', 'o nome que o dono já viu não muda sozinho')
  assert.equal(follow({ ...card, spec: '' }, told({ spec: 'O pedido' })).card.spec, 'O pedido')
  assert.equal(follow(card, told({ spec: 'Outro' })).card.spec, 's')
  const mine = edit(smart, { title: 'Meu nome' }).card
  assert.equal(follow(mine, told({ title: 'Outro', titleBy: 'ai' })).card.title, 'Meu nome')
  conflict(() => message({ ...card, signal: { situation: 'working', text: '', extern: true } }, project, around()))
  assert.equal(situationOf(follow(card, told()).card, project, around({ seen: () => false })).situation, 'offline')
})

test('o que o PC conta de uma conversa é mascarado e cortado', () => {
  const input = sessionInput({ session: 's', path: '/app', title: 'x'.repeat(200), agent: 'claude', situation: 'blocked', situationText: 'token=ghp_' + 'a'.repeat(36) })
  assert.equal(input.title.length, 60)
  assert.doesNotMatch(input.situationText, /aaaa/)
})

test('ambiente de dev: desligado não muda nada; ligado exige tudo e diferente da produção', () => {
  const dev = { devEnabled: true, devDeployCommand: 'deploy dev', devUrl: 'https://dev.app.example.com' }
  const on = projectOf({ ...dev, deployCommand: 'deploy', url: 'https://app.example.com' })
  checkDev(on)
  for (const wrong of [{ devUrl: null }, { devDeployCommand: null }, { devBranch: 'main' }, { devUrl: 'https://app.example.com/x' }, { devDeployCommand: 'deploy' }]) assert.throws(() => checkDev({ ...on, ...wrong }), HttpError)
  const fresh = cardOf({ column: 'todo', released: true })
  const born = claim(fresh, on, 100).card
  assert.deepEqual([born.environment, inEnvironment(born, on).targetBranch, inEnvironment(born, on).deployCommand], ['dev', 'dev', 'deploy dev'])
  assert.equal(claim({ ...fresh, branch: 'feature/1-t' }, on, 100).card.environment, 'main')
  const off = projectOf({ ...dev, devEnabled: false })
  checkDev(projectOf())
  assert.deepEqual(claim(fresh, off, 100), claim(fresh, project, 100))
  assert.equal(inEnvironment(claim(fresh, off, 100).card, off), off)
  assert.deepEqual(projectInput({ dev: { enabled: false, url: '' } }), { devEnabled: false, devUrl: null })
})

test('Codex só entra em card quando o PC disse que consegue, e a recusa traz o motivo', () => {
  const codex = { agent: 'codex' as const, model: null, effort: null }
  assert.throws(() => ensureAgent(project, codex, 'coder'), /ainda não confirmou/)
  const able = projectOf({ agents: { codex: { coder: true, reviewer: false, reason: 'O sandbox não abriu.' } } })
  ensureAgent(able, codex, 'coder')
  assert.throws(() => ensureAgent(able, codex, 'reviewer'), /sandbox não abriu/)
  ensureAgent(project, project.coder, 'coder')
})
