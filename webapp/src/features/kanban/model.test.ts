import { describe, expect, it } from 'vitest'
import { card } from '@/test/helpers'
import type { Column } from '@/lib/types'
import { SITUATIONS } from '@/lib/situations'
import type { Card, CardEvent, Situation } from '@/lib/types'
import { actionsFor, attention, canDrop, canMove, deliveryText, devProblems, domainOk, dropBlocked, filterCards, firstColumn, mergeEvidence, messageBlocked, moveBlocked, moveTargets, nameOk, orderMoves, ownUrl, placeCard, placeOf, progressFacts, situationGroups, sortCards, tally } from './model'

const targets = (change: Parameters<typeof card>[0]) => moveTargets(card(change)).map(c => c.id)
describe('movimentos permitidos a pessoas', () => {
  it.each<[Column, Column[]]>([['ideas', ['todo']], ['todo', ['ideas']], ['ready', ['ideas', 'todo', 'review']], ['review', ['ideas', 'todo']], ['delivered', ['ideas']]])('de %s', (column, expected) => {
    expect(targets({ column })).toEqual(expected)
  })
  it('um card em execução precisa ser pausado antes de voltar para Ideias', () => {
    expect(targets({ column: 'coding', stage: 'coding' })).toEqual([])
    expect(targets({ column: 'coding', stage: 'coding', flag: 'paused' })).toEqual(['ideas'])
    expect(moveBlocked(card({ column: 'coding', stage: 'coding' }), 'ideas')).toMatch(/Pause/)
  })
  it('só a automação põe cards em Em andamento, Pronto e Concluído', () => {
    for (const to of ['coding', 'ready', 'delivered'] as const) for (const column of ['ideas', 'todo', 'review'] as const) expect(canMove(card({ column }), to)).toBe(false)
  })
  it('com pendência não vai para Review, e mesclado não volta para A fazer', () => {
    expect(canMove(card({ column: 'ready', flag: 'needs_you' }), 'review')).toBe(false)
    expect(canMove(card({ column: 'review', pr: { number: 1, url: 'https://x.y', state: 'merged' } }), 'todo')).toBe(false)
  })
})
it('coloca o card antes do alvo ou no fim', () => {
  const cards = [card({ id: 'a', position: 1 }), card({ id: 'b', position: 2 }), card({ id: 'c', column: 'ideas', position: 1 })]
  const order = (before?: string) => sortCards(placeCard(cards, 'c', 'todo', before)).filter(c => c.column === 'todo').map(c => c.id)
  expect(order('b')).toEqual(['a', 'c', 'b'])
  expect(order('a')).toEqual(['c', 'a', 'b'])
  expect(order()).toEqual(['a', 'b', 'c'])
})
it('sem arrastar, o card sobe, desce ou vai para o começo da coluna', () => {
  const lane = ['a', 'b', 'c', 'd'].map((id, position) => card({ id, column: 'todo', position }))
  const after = (id: string, to: string) => { const step = orderMoves(lane, id).find(o => o.to === to)!; return sortCards(placeCard(lane, id, 'todo', step.before)).map(c => c.id).join('') }
  expect([after('c', 'top'), after('c', 'up'), after('b', 'down'), after('c', 'down')]).toEqual(['cabd', 'acbd', 'acbd', 'abdc'])
  expect(lane.map(c => orderMoves(lane, c.id).map(o => o.label))).toEqual([['Descer'], ['Subir', 'Descer'], ['Primeiro da coluna', 'Subir', 'Descer'], ['Primeiro da coluna', 'Subir']])
  expect(orderMoves([lane[0]!], 'a')).toEqual([])
})
it('o endereço do card é só o que ele publicou, nunca o do projeto', () => {
  expect(ownUrl(card({ url: 'https://projeto.com', deployment: { state: 'published', url: 'https://no-ar.com' } }))).toBe('https://no-ar.com')
  expect(ownUrl(card({ url: 'https://projeto.com' }))).toBeUndefined()
})
it('valida domínio e nome', () => {
  expect(domainOk('exemplo.com.br')).toBe(true); expect(domainOk('sem-ponto')).toBe(false); expect(domainOk('https://x.com')).toBe(false)
  expect(nameOk('@')).toBe(true); expect(nameOk('meu-app')).toBe(true); expect(nameOk('-x')).toBe(false); expect(nameOk('a b')).toBe(false)
})

describe('o que precisa do dono', () => {
  const at = (column: Card['column'], situation: Situation, id: string) => card({ id, column, situation })
  it('o quadro abre na primeira coluna que precisa do dono', () => {
    expect(firstColumn([at('todo', 'idle', 'a'), at('coding', 'working', 'b'), at('ready', 'review', 'c'), at('review', 'publish', 'd')])).toBe('ready')
    expect(attention(at('coding', 'permission', 'a'))).toBe(true)
    expect(attention(at('coding', 'working', 'a'))).toBe(false)
  })
  it('sem pendência abre onde a IA trabalha; sem nada, em A fazer', () => {
    expect(firstColumn([at('ideas', 'idle', 'a'), at('review', 'working', 'b')])).toBe('review')
    expect(firstColumn([at('ideas', 'idle', 'a'), at('delivered', 'delivered', 'b')])).toBe('todo')
    expect(firstColumn([])).toBe('todo')
  })
  it('o resumo de um projeto conta os abertos, os que esperam o dono e os que a IA toca', () => {
    expect(tally([at('todo', 'idle', 'a'), at('coding', 'working', 'b'), at('coding', 'permission', 'c'), at('ready', 'review', 'd'), at('delivered', 'delivered', 'e')])).toEqual({ open: 4, you: 2, working: 1 })
    expect(tally([])).toEqual({ open: 0, you: 0, working: 0 })
  })
  it('um relay antigo, sem situation, é lido pelo selo', () => {
    expect(firstColumn([card({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'pending' })])).toBe('waiting')
  })
  it('o que parou sai de "Em andamento": fica em "Espera você", e ali só muda a ordem', () => {
    const all: Situation[] = ['working', 'queued', 'offline', 'question', 'permission', 'blocked', 'error', 'interrupted', 'paused']
    expect(all.map(situation => placeOf(at('coding', situation, 'a')))).toEqual(['coding', 'coding', 'coding', 'waiting', 'waiting', 'waiting', 'waiting', 'waiting', 'waiting'])
    expect(placeOf(at('ready', 'review', 'a'))).toBe('ready')
    const stopped = at('coding', 'blocked', 'a'), running = at('coding', 'working', 'b')
    expect([canDrop(stopped, 'waiting'), canDrop(stopped, 'coding'), canDrop(running, 'waiting'), canDrop(at('todo', 'idle', 'c'), 'waiting')]).toEqual([true, false, false, false])
    expect(dropBlocked(running, 'waiting')).toBe('Espera você só recebe cards pela automação.')
  })
})

describe('filtros', () => {
  it('toda situação da tabela cai em exatamente um grupo', () => {
    for (const id of Object.keys(SITUATIONS) as Situation[]) expect(situationGroups.filter(group => group.has(id)).map(group => group.id), id).toHaveLength(1)
  })
  it('junta projeto, situação e origem', () => {
    const cards = [card({ id: 'a', situation: 'question' }), card({ id: 'b', situation: 'working', origin: 'session' }), card({ id: 'c', situation: 'error', project: { id: 'p2', name: 'Outro' } })]
    const ids = (filter: Parameters<typeof filterCards>[1]) => filterCards(cards, filter).map(c => c.id)
    expect(ids({})).toEqual(['a', 'b', 'c'])
    expect(ids({ situation: 'voce' })).toEqual(['a', 'c'])
    expect(ids({ situation: 'voce', project: 'p1' })).toEqual(['a'])
    expect(ids({ origin: 'session' })).toEqual(['b'])
    expect(ids({ origin: 'board' })).toEqual(['a', 'c'])
    expect(ids({ situation: 'inexistente' })).toEqual(['a', 'b', 'c'])
  })
})

describe('ações de cada situação', () => {
  const main = (change: Partial<Card>, project?: { enabled: boolean }) => actionsFor(card(change), project).main
  it('card de conversa só conclui, reabre e arquiva', () => {
    expect(actionsFor(card({ origin: 'session', column: 'ready', stage: 'waiting_review', situation: 'done' }))).toEqual({ main: ['conclude'], more: ['archive'] })
    expect(main({ origin: 'session', column: 'delivered', stage: 'done', situation: 'delivered' })).toEqual(['reopen'])
    expect(main({ origin: 'session', column: 'coding', stage: 'coding', situation: 'working', session: { host: 'casa', id: 's' } })).toEqual([])
    expect(main({ origin: 'session', column: 'coding', stage: 'coding', situation: 'question', session: { host: 'casa', id: 's' } })).toEqual(['conclude'])
  })
  it('em A fazer libera para a IA, menos com o projeto desligado ou já na fila', () => {
    expect(main({ column: 'todo' })).toEqual(['start'])
    // Esperando outro card, liberar só serve a quem ainda não foi liberado: começar antes não dá.
    const after = { id: 'c1', number: 1, title: 'Login', column: 'coding' as const, situation: 'working' as const, project: null }
    expect([main({ column: 'todo', after, release: 'turn' }), main({ column: 'todo', after, release: null }), main({ column: 'todo', after: { ...after, column: 'delivered' }, release: 'turn' })]).toEqual([[], ['start'], ['start']])
    expect(main({ column: 'todo' }, { enabled: false })).toEqual([])
    expect(main({ column: 'todo', stage: 'queued' })).toEqual(['pause'])
  })
  it('trabalhando pausa e deixa assumir', () => {
    expect(main({ column: 'coding', stage: 'coding', session: { host: 'casa', id: 's' } })).toEqual(['pause', 'take_over'])
  })
  it('falha tenta de novo; pergunta responde; decisão aprova; permissão não mostra atalho que não vale', () => {
    expect(main({ column: 'coding', stage: 'testing', flag: 'failed' })).toEqual(['retry'])
    expect(main({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'question' })).toEqual(['answer', 'retry'])
    expect(main({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'sensitive' })).toEqual(['approve', 'retry'])
    expect(main({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'pending' })).toEqual([])
    expect(main({ column: 'coding', stage: 'coding', flag: 'needs_you', hold: 'limit' })).toEqual(['resume'])
  })
  it('pausado ou interrompido retoma; assumido não oferece assumir de novo', () => {
    expect(main({ column: 'coding', stage: 'coding', flag: 'paused', hold: 'interrupted', worktree: '/w' })).toEqual(['resume', 'take_over'])
    expect(main({ column: 'coding', stage: 'coding', flag: 'paused', hold: 'taken_over', worktree: '/w' })).toEqual(['resume'])
  })
  it('esperando o dono: autoriza a review ou publica', () => {
    expect(main({ column: 'ready', stage: 'waiting_review', situation: 'review' })).toEqual(['review'])
    expect(main({ column: 'ready', stage: 'waiting_review', situation: 'queued' })).toEqual([])
    expect(main({ column: 'review', stage: 'waiting_publish', situation: 'publish', pr: { number: 1, url: 'https://x.y', state: 'merged' } })).toEqual(['publish'])
  })
  it('cancelar só antes do merge; arquivar sempre', () => {
    expect(actionsFor(card({ column: 'coding', stage: 'coding' })).more).toEqual(['cancel', 'archive'])
    expect(actionsFor(card({ column: 'review', stage: 'waiting_publish', pr: { number: 1, url: 'https://x.y', state: 'merged' } })).more).toEqual(['archive'])
    expect(actionsFor(card({ column: 'ideas' })).more).toEqual(['archive'])
  })
})

it('a decomposição do progresso mostra etapa, tarefas da IA, critérios e tentativa', () => {
  const acceptance = [{ text: 'a', done: true }, { text: 'b', done: false }]
  expect(progressFacts(card({ column: 'coding', stage: 'testing', acceptance, attempt: 2, maxAttempts: 3, progress: { percent: 60, done: 2, total: 4, label: '' } })))
    .toEqual(['Etapa: Testando', 'Tarefas da IA: 2 de 4', 'Critérios: 1 de 2', 'Tentativa 2 de 3'])
  // Sem lista de tarefas, done e total repetem os critérios: não viram "tarefas da IA".
  expect(progressFacts(card({ column: 'coding', stage: 'coding', acceptance, attempt: 1, progress: { percent: 20, done: 1, total: 2, label: '' } }))).toEqual(['Etapa: Em andamento', 'Critérios: 1 de 2'])
  expect(progressFacts(card({ origin: 'session', column: 'coding', stage: 'coding', attempt: 3, progress: { percent: 30, done: 1, total: 5, label: '' } }))).toEqual(['Tarefas da IA: 1 de 5'])
})

describe('falar com a IA', () => {
  it('diz quando a IA vai ler, conforme a resposta do relay', () => {
    expect(deliveryText({ delivered: 'now' }, card())).toBe('A IA recebeu agora.')
    expect(deliveryText({ delivered: 'next_round' }, card())).toMatch(/quando voltar a trabalhar/)
    expect(deliveryText({ delivered: 'reopened' }, card())).toMatch(/voltou para a IA/)
    expect(deliveryText({ delivered: 'next_round' }, card({ origin: 'session' }))).toMatch(/quando a máquina voltar/)
    // Com um pedido aberto a máquina está ligado: quem segura a mensagem é o pedido, não a máquina.
    expect(deliveryText({ delivered: 'next_round' }, card({ origin: 'session', situation: 'question' }))).toBe('Guardado na fila da conversa. A IA lê depois que você responder o pedido dela.')
    expect(deliveryText({}, card())).toMatch(/não foi avisada/)
  })
  it('card mesclado não recebe mensagem para a IA; card de conversa entregue recebe', () => {
    expect(messageBlocked(card({ column: 'delivered' }))).toMatch(/crie outro card/)
    expect(messageBlocked(card({ column: 'review', pr: { number: 1, url: 'https://x.y', state: 'merged' } }))).toMatch(/crie outro card/)
    const gitlab = { number: 1, url: 'https://gitlab.com/x/y/-/merge_requests/1', state: 'merged' as const }
    expect(messageBlocked(card({ column: 'review', pr: gitlab }))).toMatch(/^O MR deste card/)
    expect(moveBlocked(card({ column: 'review', pr: gitlab }), 'todo')).toMatch(/^O MR deste card/)
    expect(messageBlocked(card({ column: 'delivered', origin: 'session' }))).toBe('')
    expect(messageBlocked(card({ column: 'ready' }))).toBe('')
  })
  it('o print enviado com um comentário não aparece duas vezes', () => {
    const image = (id: string) => ({ id, width: 1, height: 1, mime: 'image/png' })
    const event = (seq: number, change: Partial<CardEvent>): CardEvent => ({ seq, card: 'c1', author: 'user', kind: 'comment', text: '', at: seq, important: false, ...change })
    const events = [event(1, { kind: 'evidence', images: [image('a')] }), event(2, { kind: 'evidence', images: [image('b')] }), event(3, { kind: 'evidence', author: 'coder', images: [image('c')] }), event(4, { images: [image('a'), image('c')] })]
    expect(mergeEvidence(events).map(e => e.seq)).toEqual([2, 3, 4])
  })
})

describe('ambiente de dev', () => {
  const base = { targetBranch: 'main', deployCommand: 'deployer up', url: 'https://app.exemplo.com/' }
  it('só liga com os três campos', () => {
    expect(devProblems({ ...base, dev: { enabled: false, branch: '' } })).toHaveLength(3)
    expect(devProblems({ ...base, dev: { enabled: false, branch: 'dev', deployCommand: 'deployer up --env dev', url: 'https://dev.exemplo.com/' } })).toEqual([])
  })
  it('nada pode ser igual à produção', () => {
    expect(devProblems({ ...base, dev: { enabled: true, branch: 'main', deployCommand: 'deployer up', url: 'https://app.exemplo.com' } })).toEqual([
      'A branch de dev precisa ser diferente da branch de destino.', 'O comando de dev precisa ser diferente do de produção.', 'O endereço de dev precisa ser diferente do de produção.'])
    expect(devProblems({ ...base, targetBranch: '', dev: { enabled: true, branch: 'main', deployCommand: 'x', url: 'dev.exemplo.com' } })).toEqual(['A branch de dev precisa ser diferente da branch de destino.', 'O endereço de dev precisa começar com https://.'])
  })
})
