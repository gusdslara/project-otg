// Kanban: o quadro do relay.
import { Fail, Hub, type Part, type Pc, world } from '../core'
import { type Row, boardData, cardRow, releaseOf, situationOf } from '../data'
import { history, run } from './conversa'
import { addressByAi } from './dev'
import { onPower } from './maquina'
import { pictureSize } from '../png'

/** null em cada opção herda do projeto. */
export const inherit = (value: Row | undefined, owner: Row) => ({ automation: { review: value?.review ?? owner.autoReview, publish: value?.publish ?? owner.autoPublish }, review: value?.review == null, publish: value?.publish == null })
export const seen = (host: string) => world.pcs.get(host)?.online === true
export const owner = (card: Row): Row => world.board.projects.find((p: Row) => p.id === card.project.id) ?? card.project
export const facts = ({ signal: _signal, lease: _lease, released: _released, queued: _queued, afterId: _after, doing: _doing, ...rest }: Row): Row => rest
const context = () => ({ paused: world.board.controls.paused, reason: world.board.controls.reason, seen })
// O arquivado sai do quadro do simulador, mas continua contando para a ordem: fica aqui, com o que vinha antes dele.
const put = (id: string): Row | undefined => world.board.cards.find((c: Row) => c.id === id) ?? world.board.away?.get(id)
/** O card que vem antes, como o relay o escolhe: os arquivados sem concluir são pulados, e quem já começou não tem ninguém antes. */
export function beforeOf(card: Row): Row | null {
  if (!['ideas', 'todo'].includes(card.column)) return null
  let found = card.afterId ? put(card.afterId) : undefined
  while (found?.archivedAt && found.column !== 'delivered') found = found.afterId ? put(found.afterId) : undefined
  if (!found) return null
  const { id, name, host, path } = owner(found)
  return { id: found.id, number: found.number, title: found.title, column: found.column, situation: situationOf(found, owner(found), context(), beforeOf(found)).situation, project: { id, name, host, path } }
}
/** Recusa a ordem que o relay recusa (order em src/kanban/domain.ts) e escreve no histórico a que ele aceita. */
function order(card: Row, after: string | null) {
  if (card.origin === 'session') throw new Fail(409, FOLLOWS)
  if ((card.afterId ?? null) === after) return
  if (!['ideas', 'todo'].includes(card.column)) throw new Fail(409, 'A ordem só muda antes de a IA começar o card.')
  if (after === null) return note(card, 'user', 'state', 'Saiu da sequência.')
  const target = put(after)
  if (!target) throw new Fail(404, 'Card não encontrado.')
  if (target === card) throw new Fail(409, 'Um card não pode vir depois dele mesmo.')
  if (target.archivedAt) throw new Fail(409, 'O card #' + target.number + ' está arquivado.')
  for (let item: Row | undefined = target; item; item = item.afterId ? put(item.afterId) : undefined) if (item === card) throw new Fail(409, 'O card #' + target.number + ' já vem depois deste. A sequência daria a volta e nenhum dos dois começaria.')
  note(card, 'user', 'state', 'Vem depois do card #' + target.number + '.')
}
/** O card como o relay manda. O estado sai dos fatos do card a cada leitura; signal, lease, released, queued, afterId e doing ficam só aqui. */
export function view(card: Row, full = false): Row {
  const { spec, ...rest } = facts(card)
  const before = beforeOf(card), state = situationOf(card, owner(card), context(), before)
  const running = state.situation === 'working'
  return { ...rest, ...(full ? { spec: spec ?? '' } : { excerpt: String(spec ?? '').slice(0, 280) }), after: before, release: releaseOf(card, owner(card)), situation: state.situation, situationText: state.text, stoppedBy: state.situation === 'interrupted' ? card.stoppedBy ?? 'other' : null,
    now: running ? state.text : null, tests: card.tests?.state === 'running' && !running ? null : card.tests }
}
export let eventSeq = 100_000
export function note(card: Row, author: string, kind: string, text: string, important = false, extra: Row = {}) {
  const event = { seq: ++eventSeq, card: card.id, author, kind, text, important, at: Date.now(), ...extra };
  (world.board.events[card.id] ??= []).push(event)
  world.boardHub.publish('card.event', { card: card.id, event })
}
export function save(card: Row, change: Row) {
  const before = view(card).situation
  Object.assign(card, change, { version: card.version + 1, updatedAt: Date.now() })
  if (view(card).situation !== before) card.situationAt = Date.now()
  world.boardHub.publish('card', { card: view(card) })
  // Quem vem depois mostra por quem espera: o relay conta de novo esses cards, sem contar como mudança neles.
  for (const next of world.board.cards) if (next !== card && next.afterId && beforeOf(next)?.id === card.id) world.boardHub.publish('card', { card: view(next) })
  return { card: view(card, true) }
}
/** O valor do instante de um card com IA trabalhando; change sobrepõe o que o card tem, sem gravar nada. */
export function live(card: Row, change: Row = {}) {
  const now = { ...view(card), ...change }
  world.boardHub.pass('card.live', { card: card.id, percent: now.progress.percent, progress: now.progress, now: now.now, situation: now.situation, situationText: now.situationText, tests: now.tests, costUsd: now.costUsd })
}
export const place = (column: string, before?: string, self?: string) => {
  const list = world.board.cards.filter((c: Row) => c.column === column && c.id !== self).sort((a: Row, b: Row) => a.position - b.position)
  const at = before ? list.findIndex((c: Row) => c.id === before) : list.length
  const left = list[at - 1]?.position, right = list[at]?.position
  return left === undefined ? (right ?? 1) - 1 : right === undefined ? left + 1 : (left + right) / 2
}
export const nextNumber = () => Math.max(...world.board.cards.map((c: Row) => c.number)) + 1
/**
 * O card do Kanban que roda numa conversa acompanha os pedidos dela: com um pedido em aberto ele precisa de você
 * (permissão ou pergunta); respondido o último, a IA segue e o card volta a trabalhar.
 */
export function asked(pc: Pc, id: string) {
  const card = world.board.cards?.find((c: Row) => c.origin !== 'session' && c.session?.host === pc.id && c.session.id === id)
  if (!card) return
  const open = pc.data.pending.find((p: Row) => p.session === id)
  if (open) save(card, { flag: 'needs_you', hold: open.kind === 'question' ? 'question' : 'pending', flagReason: open.kind === 'question' ? open.title : 'A IA pede permissão: ' + open.summary })
  else if (card.hold === 'pending' || card.hold === 'question') { note(card, 'system', 'decision', 'Pedido respondido. A IA continua.'); save(card, { flag: null, flagReason: null, hold: null }) }
}
/** O card de uma conversa acompanha a conversa: estado, progresso e testes vêm dela, e ele nunca inicia nem para nada. */
export function follow(pc: Pc, row: Row) {
  const card = world.board.cards?.find((c: Row) => c.origin === 'session' && c.session.host === pc.id && c.session.id === row.id)
  if (!card || row.situation === 'idle') return
  const done = row.situation === 'done', column = done ? 'delivered' : 'coding'
  const facts = { signal: { situation: row.situation, text: row.situationText }, tests: row.tests, stoppedBy: row.stoppedBy,
    check: done ? { state: 'complete', items: [], at: Date.now() } : null,
    progress: done ? { ...row.progress, percent: 100, label: 'Concluído' } : { ...row.progress, percent: row.progress.total ? Math.min(95, row.progress.percent ?? 0) : null } }
  if (column === card.column && row.situation === card.signal?.situation) { Object.assign(card, facts); live(card); return }
  if (done) note(card, 'system', 'state', 'A IA terminou, e o OTG conferiu que nada ficou em aberto.', true)
  save(card, { ...facts, column, stage: done ? 'done' : 'coding' })
}
/** Uma conversa aberta direto ganha um card com nome próprio. Na máquina de verdade uma IA escreve o nome; aqui ele sai do começo do pedido. */
export function sessionCard(pc: Pc, row: Row, text: string) {
  if (pc.data.settings.autoCards === 'off') return
  const name = pc.data.projects.find((p: Row) => p.id === row.project)?.name ?? row.project
  let project = world.board.projects.find((p: Row) => p.host === pc.id && p.name === name)
  if (!project) { project = { ...world.board.projects[0], id: crypto.randomUUID(), name, repo: null, host: pc.id, path: '/home/demo/dev/' + row.project, enabled: false, url: null, urlDetected: false, failures: 0 }; world.board.projects.push(project); world.boardHub.publish('project', { project }) }
  const title = text.replace(/\s+/g, ' ').trim().replace(/[.!?:;].*$/, '').slice(0, 60) || 'Conversa'
  const card = cardRow(project, nextNumber(), Date.now(), { id: crypto.randomUUID(), version: 0, title, column: 'coding', stage: 'coding', position: place('coding'), origin: 'session', titleBy: 'ai', session: { host: pc.id, id: row.id },
    signal: { situation: 'working', text: 'Começando' }, coder: { agent: row.agent, model: row.model, effort: row.effort }, inherits: { coder: false, reviewer: true, review: true, publish: true }, edited: true, progress: { percent: null, done: 0, total: 0, label: '' } })
  world.board.cards.push(card); world.board.events[card.id] = []
  note(card, 'system', 'state', 'Card criado da conversa.')
  save(card, {})
  row.cardRef = { id: card.id, number: card.number, title }
}
/** Uma conversa geral vira card: ele nasce em Ideias, com o pedido dela, e a conversa continua onde está. */
export function cardFrom(pc: Pc, row: Row, project: string, said = 'Card criado de uma conversa geral.'): Row {
  const name = pc.data.projects.find((p: Row) => p.id === project)?.name
  const target = world.board.projects.find((p: Row) => p.host === pc.id && p.name === name) ?? world.board.projects.find((p: Row) => p.name === name) ?? world.board.projects[0]
  const card = cardRow(target, nextNumber(), Date.now(), { id: crypto.randomUUID(), version: 0, title: row.title, spec: history(pc, row.id)[0]?.text ?? '', column: 'ideas', stage: 'idle', position: place('ideas'), origin: 'user' })
  world.board.cards.push(card); world.board.events[card.id] = []
  note(card, 'user', 'state', said)
  save(card, {})
  return card
}
export const FOLLOWS = 'Este card acompanha uma conversa. Use Concluir, Reabrir ou Arquivar, ou escreva para a conversa.'
export const unflagged = { flag: null, flagReason: null, hold: null }
/** Para onde vai uma mensagem escrita no card, com as regras do relay (message em src/kanban/domain.ts): entregue ou recusada com o motivo, nunca perdida. */
export function deliver(card: Row, text: string): { delivered: 'now' | 'next_round' | 'reopened'; change: Row } {
  const project = owner(card), keep = (delivered: 'now' | 'next_round' | 'reopened', change: Row = {}) => ({ delivered, change })
  if (card.origin === 'session') {
    const pc = world.pcs.get(card.session.host)
    if (!pc?.online) return keep('next_round')
    const row = pc.data.sessions.find((s: Row) => s.id === card.session.id)
    if (row && !pc.stops.has(row.id)) void run(pc, row, text, [])
    return keep(card.column === 'delivered' ? 'reopened' : 'now')
  }
  if (card.column === 'delivered' || card.pr?.state === 'merged') throw new Fail(409, 'O PR deste card já foi mesclado. Crie outro card com o pedido.')
  if (['ideas', 'todo'].includes(card.column) || (card.flag === 'paused' && card.hold !== 'interrupted') || ['limit', 'quota'].includes(card.hold)) return keep('next_round')
  if (card.flag !== 'failed' && ['preparing', 'coding'].includes(card.stage)) {
    const ready = !world.board.controls.paused && project.enabled && seen(project.host)
    // Responder é o que a conversa esperava. Um pedido de permissão aberto se responde na própria conversa.
    return keep(ready ? 'now' : 'next_round', card.flag && !(card.hold === 'pending' && card.lease === 'live') ? { ...unflagged, ...(ready ? { lease: 'live' } : {}) } : {})
  }
  note(card, 'system', 'state', 'O card voltou para a IA por causa da sua mensagem.')
  return keep('reopened', { ...unflagged, column: 'coding', stage: 'coding', attempt: 0, lease: seen(project.host) ? 'live' : null, tests: null, review: null, progress: { ...card.progress, percent: 5, label: 'Em andamento' } })
}
/** Os campos de um projeto que rodam comando na máquina: mudar um deles pede a senha do site, como o relay faz. */
export const COMMANDS = [(p: Row) => p.testCommand, (p: Row) => p.deployCommand, (p: Row) => p.dev?.deployCommand]
export function kanban(method: string, path: string, body: Row, url: URL, token: string): { status?: number; body: Row } {
  if (world.kanbanOff) throw new Fail(503, 'O Kanban ainda não foi configurado no intermediador.')
  if (path === 'board') return { body: { cards: world.board.cards.map((card: Row) => view(card)), projects: world.board.projects, controls: world.board.controls, seq: world.boardHub.seq, epoch: world.boardHub.epoch } }
  if (path === 'controls') { Object.assign(world.board.controls, { paused: body.paused, reason: body.paused ? body.reason ?? null : null }); world.boardHub.publish('controls', { controls: { paused: body.paused, reason: world.board.controls.reason } }); return { body: { controls: world.board.controls } } }
  const picture = /^evidence\/([^/]+)$/.exec(path)
  if (picture) {
    const found = world.board.evidence.get(decodeURIComponent(picture[1]!)), size = url.searchParams.get('size') ?? 'full'
    if (!['thumb', 'full'].includes(size)) throw new Fail(400, 'Tamanho inválido.')
    if (!found) throw new Fail(404, 'Imagem não encontrada.')
    // Um print enviado pelo dono não tem miniatura aqui: vai inteiro, como o relay faz quando não consegue reduzir.
    const { data, width, height } = size === 'thumb' && found.thumb ? found.thumb : found
    // host: de que máquina é o projeto do card, como o relay manda (é por ele que o relay decide quem pode ver a imagem).
    const from = world.board.cards.find((card: Row) => card.id === found.card)
    return { body: { data: data.toString('base64'), mime: found.mime, width, height, host: (from && owner(from).host) ?? null } }
  }
  const project = /^projects\/([^/]+)(\/domain)?$/.exec(path)
  if (project) {
    const row = world.board.projects.find((p: Row) => p.id === project[1])
    if (!row) throw new Fail(404, 'Projeto não encontrado.')
    if (!project[2]) {
      if (COMMANDS.some(read => read(body) !== undefined && (read(body) || null) !== (read(row) || null)) && !world.elevated.has(token)) {
        throw new Fail(403, 'Os comandos de teste e de publicação rodam na máquina. Abra o Terminal, confirme a senha do site e salve de novo.', { elevate: true })
      }
      Object.assign(row, body); world.boardHub.publish('project', { project: row }); return { body: { project: row } }
    }
    if (body.addressByAi) return { body: addressByAi(row.id, body.addressByAi) }
    if (body.name === 'ocupado') throw new Fail(409, 'ocupado.' + body.domain + ' já aponta para 203.0.113.99. Ajuste no painel da Hostinger.')
    const url = 'https://' + (body.name === '@' ? '' : body.name + '.') + body.domain + '/', created = row.url !== url
    row.url = url
    return { status: created ? 201 : 200, body: { ok: true, created, fqdn: row.url.slice(8, -1), url: row.url, project: row } }
  }
  if (path === 'cards' && method === 'POST') {
    const project = world.board.projects.find((p: Row) => p.id === body.project)
    if (!body.title || !project) throw new Fail(400, 'Informe título e projeto.')
    const { automation, after = null, ...fields } = body
    delete fields.project
    const column = body.column ?? 'ideas'
    if (after && !put(after)) throw new Fail(404, 'Card não encontrado.')
    const card = cardRow(project, nextNumber(), Date.now(), { ...fields, queued: column === 'todo', id: crypto.randomUUID(), version: 0, column, position: place(column), coder: body.coder ?? project.coder, reviewer: body.reviewer ?? project.reviewer,
      automation: inherit(automation, project).automation, inherits: { coder: !body.coder, reviewer: !body.reviewer, review: inherit(automation, project).review, publish: inherit(automation, project).publish },
      // Com ambiente de dev ligado no projeto, o card nasce nele.
      environment: project.dev?.enabled ? 'dev' : 'main' })
    world.board.cards.push(card); world.board.events[card.id] = []
    note(card, 'user', 'state', 'Card criado.')
    if (after) order(card, after)
    return { status: 201, body: save(card, { afterId: after }) }
  }
  const one = /^cards\/([^/]+)(?:\/(move|comment|action|evidence))?$/.exec(path)
  const card = one && world.board.cards.find((c: Row) => c.id === one[1])
  if (!one || !card) throw new Fail(404, 'Card não encontrado.')
  if (method === 'GET') return { body: { card: view(card, true), events: world.board.events[card.id] ?? [] } }
  if ((method === 'PATCH' || one[2] === 'move') && body.version !== card.version) throw new Fail(409, 'O card mudou enquanto você editava.', { card: view(card, true) })
  if (method === 'PATCH') {
    const { project: moved, after, ...change } = body
    delete change.version
    if (card.origin === 'session' && (moved || ['coder', 'reviewer', 'automation'].some(key => change[key] !== undefined))) throw new Fail(409, FOLLOWS)
    if (after !== undefined) { order(card, after); change.afterId = after }
    const target = moved && world.board.projects.find((p: Row) => p.id === moved)
    return { body: save(card, { ...change, ...(target ? { project: { id: target.id, name: target.name, repo: target.repo, host: target.host, path: target.path } } : {}), coder: change.coder ?? card.coder, reviewer: change.reviewer ?? card.reviewer,
      automation: change.automation ? inherit(change.automation, owner(card)).automation : card.automation, ...(change.title && change.title !== card.title ? { titleBy: 'user' } : {}) }) }
  }
  if (one[2] === 'evidence') {
    // Print enviado pelo dono: guardado no relay, então funciona com a máquina desligada.
    const data = typeof body.data === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(body.data) ? Buffer.from(body.data, 'base64') : undefined
    if (!data?.length) throw new Fail(400, 'Imagem inválida.')
    if (data.length > 1_572_864) throw new Fail(413, 'A imagem passa do limite de 1,5 MB.')
    const size = pictureSize(data)
    if (!size) throw new Fail(400, 'O arquivo não é uma imagem PNG, JPEG, WebP ou GIF válida.')
    const image = { id: crypto.randomUUID(), width: size.width, height: size.height, caption: String(body.caption ?? body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || 'Imagem', mime: size.mime }
    world.board.evidence.set(image.id, { ...image, data, card: card.id })
    note(card, 'user', 'evidence', image.caption, false, { images: [image] })
    return { status: 201, body: { image } }
  }
  if (one[2] === 'comment') {
    const images = (body.images ?? []).map((id: string) => world.board.evidence.get(id)).filter(Boolean).map(({ id, width, height, caption, mime }: Row) => ({ id, width, height, caption, mime }))
    if (body.toSession !== true) { note(card, 'user', 'comment', body.text, false, images.length ? { images } : {}); return { status: 201, body: save(card, {}) } }
    const { delivered, change } = deliver(card, body.text)
    note(card, 'user', 'comment', body.text, false, images.length ? { images } : {})
    return { status: 201, body: { ...save(card, change), delivered } }
  }
  if (one[2] === 'move') {
    const [from, to] = [card.column, body.column]
    if (card.origin === 'session' && to !== from) throw new Fail(409, FOLLOWS)
    const ok = from === to || (from === 'ideas' && to === 'todo') || (to === 'ideas' && (from !== 'coding' || card.flag)) || (from === 'ready' && to === 'review' && !card.flag) || (['ready', 'review'].includes(from) && to === 'todo' && card.pr?.state !== 'merged')
    if (!ok) throw new Fail(409, 'Movimento não permitido.')
    if (from !== to) note(card, 'user', to === 'review' ? 'decision' : 'state', to === 'review' ? 'Review e merge autorizados.' : 'Card movido.')
    return { body: save(card, { column: to, position: from === to && body.before === undefined ? card.position : place(to, body.before, card.id), ...(from === to ? {} : { stage: to === 'review' ? 'waiting_review' : 'idle', queued: to === 'todo' && from === 'ideas', released: to === 'todo' && from !== 'ideas', ...unflagged, lease: null }) }) }
  }
  if (body.action === 'conclude' || body.action === 'reopen') {
    if (card.origin !== 'session') throw new Fail(409, 'Só cards de conversa são concluídos ou reabertos à mão.')
    const concluding = body.action === 'conclude'
    if (concluding === (card.column === 'delivered')) return { body: { card: view(card, true) } }
    if (concluding && body.force !== true && card.column === 'coding' && card.signal?.situation === 'working') throw new Fail(409, 'A última notícia desta conversa é que a IA estava trabalhando. Espere terminar, ou confirme para concluir mesmo assim.', { force: true })
    // Com pedido aberto na conversa o relay só conclui depois de o dono confirmar (force).
    const asked = card.signal?.situation
    if (concluding && body.force !== true && (asked === 'question' || asked === 'permission')) {
      throw new Fail(409, 'A conversa ainda espera ' + (asked === 'question' ? 'a resposta de uma pergunta' : 'uma permissão') + '. Responda antes, ou confirme para concluir mesmo assim.', { force: true })
    }
    if (concluding && body.force !== true && asked === 'done' && card.check?.state !== 'complete') throw new Fail(409, 'Ainda falta: ' + (card.check?.items ?? []).join(' ') + ' Olhe a conversa, ou confirme para concluir mesmo assim.', { force: true })
    note(card, 'user', 'state', concluding ? 'Concluído por você.' : 'Card reaberto.')
    return { body: save(card, concluding ? { ...unflagged, column: 'delivered', stage: 'done', progress: { ...card.progress, percent: 100, label: 'Concluído' } } : { column: 'ready', stage: 'waiting_review', progress: { ...card.progress, percent: 95, label: 'Falta você concluir' } }) }
  }
  if (card.origin === 'session' && body.action !== 'archive') throw new Fail(409, FOLLOWS)
  switch (body.action) {
    case 'start': note(card, 'user', 'state', 'Card liberado para a IA.'); return { body: save(card, { stage: 'queued', released: true }) }
    case 'pause': note(card, 'user', 'state', 'Card pausado.'); return { body: save(card, { flag: 'paused', flagReason: 'Pausado por você.', hold: 'paused', lease: null }) }
    case 'resume': note(card, 'user', 'state', 'Card retomado.'); return { body: save(card, { ...unflagged, lease: 'live' }) }
    case 'retry': note(card, 'user', 'state', 'Nova tentativa pedida.'); return { body: save(card, { ...unflagged, lease: 'live' }) }
    case 'take_over': note(card, 'user', 'state', 'Você assumiu o card.', true); return { body: save(card, { flag: 'paused', flagReason: 'Assumido por você.', hold: 'taken_over', lease: null }) }
    case 'cancel': note(card, 'user', 'state', 'Execução cancelada.', true); return { body: save(card, { ...unflagged, lease: null, column: 'ideas', stage: 'idle', queued: false, released: false }) }
    case 'publish': if (card.stage !== 'waiting_publish') throw new Fail(409, 'O card não está esperando publicação.'); note(card, 'system', 'publish', 'Publicação iniciada.', true); return { body: save(card, { stage: 'publishing', lease: 'live', progress: { ...card.progress, percent: 96, label: 'Publicando' } }) }
    case 'archive': { const result = save(card, { archivedAt: Date.now() }); world.board.cards = world.board.cards.filter((c: Row) => c !== card); (world.board.away ??= new Map()).set(card.id, card); for (const next of world.board.cards) if (next.afterId) world.boardHub.publish('card', { card: view(next) }); return { body: result } }
    default: throw new Fail(400, 'Ação inválida.')
  }
}

export const kanbans: Part = {
  control: {
    kanban: body => { world.kanbanOff = body.off === true; world.boardHub.drop() },
    card: body => { save(world.board.cards.find((c: Row) => c.number === body.number), body.change) },
    // {number, change}: um card.live com os valores dados, sem gravar nada.
    live: body => { live(world.board.cards.find((c: Row) => c.number === body.number), body.change) },
  },
  reset() { world.boardHub.drop(); world.board = boardData(); world.boardHub = new Hub(); world.kanbanOff = false },
}
// Os cards de uma máquina mudam de estado quando ela cai ou volta, e o quadro fica sabendo.
onPower(pc => { for (const card of world.board.cards) if ((card.session?.host ?? card.project.host) === pc.id) save(card, {}) })
