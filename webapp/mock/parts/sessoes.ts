// Sessões: a lista de cada máquina, começar, retomar, arquivar e responder pedidos.
import { beside, priced } from './comandos'
import { Fail, type Part, type Pc, Reply, isOld, world } from '../core'
import { legacy, machineData, sessionRow, type Row, type Situation } from '../data'
import { append, attached, capabilities, history, inEffect, run, setQueue } from './conversa'
import { asked, cardFrom, follow, sessionCard } from './kanban'
import { mayReach } from './contas'
import { alertsOf, infoOf } from './maquina'
import { brief } from './recursos'

export const session = (pc: Pc, id: string): Row => { const row = pc.data.sessions.find((s: Row) => s.id === id); if (!row) throw new Fail(404, 'Sessão não encontrada.'); return row }
export const line = (row: Row): Row => { const seen: Row = { ...row, used: row.used !== undefined ? row.used : row.model ? { model: row.model, label: null, effort: row.effort, at: row.finished ?? row.updated } : null }; delete seen.draft; delete seen.was; delete seen.folderProblem; return seen }
export const touch = (pc: Pc, row: Row, change: Row) => { Object.assign(row, change, { updated: Date.now() }); pc.hub.publish('session', { session: { ...line(row), askedAt: history(pc, row.id).findLast(m => m.role === 'user')?.at ?? null } }); follow(pc, row) }
/** Muda o estado da sessão, com os campos antigos (status, state) junto, como a máquina manda. */
export const situate = (pc: Pc, row: Row, situation: Situation, text: string, more: Row = {}) =>
  touch(pc, row, { ...legacy(situation), situation, situationText: text, ...(row.situation === situation ? {} : { situationAt: Date.now() }), ...more })

/** Uma conversa nova: num projeto ou, com kind general, solta na máquina. */
export function begin(pc: Pc, body: Row, source?: Row): Reply {
  const attachments = attached(body.attachments)
  const general = body.kind === 'general' || source?.kind === 'general'
  if (general && isOld(pc)) throw new Fail(400, 'Projeto inválido.')
  const row = sessionRow(Date.now(), { id: 's-' + crypto.randomUUID().slice(0, 8), project: general ? 'geral' : source?.project ?? body.project, agent: source?.agent ?? body.agent, title: (body.fork ? 'Cópia · ' : '') + (source?.title ?? (String(body.text).slice(0, 100) || 'Claude Code')),
    model: body.model ?? null, effort: body.effort ?? null, mode: body.mode ?? null, cwd: general ? '/home/devops' : '/home/demo/dev/project-otg', owner: world.me, parent: body.parent ?? null, priority: body.priority ?? 'normal', ownPriority: body.priority ?? null, ...(general ? { kind: 'general' } : {}) })
  pc.data.sessions.unshift(row)
  if (!general) pc.data.branches[row.id] = 'main'
  if (source) pc.data.messages[row.id] = history(pc, source.id).map(m => ({ ...m }))
  // Conversa aberta direto, sem card: ganha um sozinha (Ajustes: autoCards). A geral nunca vira card.
  if (!source && !general && body.text) sessionCard(pc, row, String(body.text))
  if (body.text || attachments.length) void run(pc, row, body.text ?? '', attachments, body.voice)
  if (body.moved) append(pc, row.id, { role: 'system', text: 'Este pedido era para outra máquina, que estava cheia: ' + body.moved + '. O projeto aqui já estava em dia.' })
  return new Reply(201, { session: line(row) })
}
/** O 0.3.1 não diz de quem é a conversa nem se ela é geral. */
const bare = (row: Row): Row => { for (const field of ['kind', 'owner', 'used', 'retry', 'silentSince', 'askedAt', 'openAt', 'dismissed', 'priority', 'ownPriority', 'hold', 'pausing', 'parent', 'team', 'front']) delete row[field]; return row }
/** O 0.3.1 lista os modelos sem dizer o que cada um aceita. */
const bareAgent = ({ switching: _switching, modelsReason: _reason, listing: _listing, ...agent }: Row): Row => ({ ...agent, models: agent.models.map(({ id, label }: Row) => ({ id, label })) })
const visible = (pc: Pc, row: Row) => mayReach(pc.id, { project: row.project, owner: row.owner, general: row.kind === 'general' })
const CHANGES = (body: Row): Row => ({ rename: { title: body.title }, archive: { archived: true }, unarchive: { archived: false }, pin: { pinned: true }, unpin: { pinned: false } })
export const sessoes: Part = {
  host: {
    'GET inventory': ({ pc }) => ({ ...(isOld(pc) ? {} : { protocol: pc.data.protocol, resources: brief(pc), alerts: alertsOf(pc) }), machine: isOld(pc) ? pc.data.machine : { ...pc.data.machine, ...infoOf(pc) }, settings: { ...pc.data.settings, effective: inEffect(pc) }, agents: isOld(pc) ? pc.data.agents.map(bareAgent) : pc.data.agents, capabilities: capabilities(pc), projects: [...pc.data.projects.filter((item: Row) => mayReach(pc.id, { project: item.id })), ...(pc.data.sessions.some((row: Row) => row.kind === 'general' && visible(pc, row)) ? [{ id: 'geral', name: 'Conversa geral', repos: [], available: true, reason: null }] : [])],
      pending: pc.data.pending.filter((item: Row) => visible(pc, session(pc, item.session))), sessions: pc.data.sessions.filter((row: Row) => visible(pc, row)).map((row: Row) => isOld(pc) ? bare(line(row)) : { ...line(row), askedAt: history(pc, row.id).findLast(m => m.role === 'user')?.at ?? null, ...(pc.data.usage?.[row.id] ? { usage: pc.data.usage[row.id] } : {}) }), sessionsTotal: pc.data.sessions.length + (pc.id === 'casa' ? 120 : 0), now: Date.now(), discovering: false }),
    // Perguntar de novo ao agente: aqui a lista de verdade sempre volta.
    'POST agents': ({ pc, body }) => {
      const agent = pc.data.agents.find((item: Row) => item.id === body.agent), fresh = machineData(pc.id).agents.find((item: Row) => item.id === body.agent)
      if (isOld(pc)) throw new Fail(404, 'Operação desconhecida.')
      if (body.action !== 'models' || !agent) throw new Fail(400, 'Agente inválido.')
      if (fresh.available) Object.assign(agent, { models: fresh.models, modelsReason: fresh.modelsReason, listing: { ...fresh.listing, at: Date.now() } })
      return { agent: agent.id, listing: agent.listing }
    },
    'GET search': ({ pc, url }) => { const q = url.searchParams.get('q')!.toLowerCase(); return { items: pc.data.sessions.filter((s: Row) => visible(pc, s)).filter((s: Row) => s.title.toLowerCase().includes(q) || history(pc, s.id).some(m => m.text.toLowerCase().includes(q))).slice(0, 20)
      .map((s: Row) => ({ session: s.id, title: s.title, project: s.project, agent: s.agent, at: s.updated, snippet: history(pc, s.id).find(m => m.text.toLowerCase().includes(q))?.text.slice(0, 120) ?? '' })) } },
    'POST start': ({ pc, body }) => { priced(body.agent, body); return begin(pc, body) },
    'POST resume': ({ pc, body }) => begin(pc, body, session(pc, body.session)),
    'POST session': ({ pc, body }) => {
      const row = session(pc, body.session)
      if (body.action === 'to-card') {
        if (isOld(pc)) throw new Fail(400, 'Ação inválida.')
        if (row.kind !== 'general') throw new Fail(409, 'Só uma conversa geral vira card por aqui.')
        // Uma conversa, um card: pedir de novo devolve o mesmo.
        if (!row.cardRef) { const { id, number, title } = cardFrom(pc, row, body.project); touch(pc, row, { cardRef: { id, number, title } }) }
        return { card: row.cardRef }
      }
      if (['ask', 'forget-asides', 'make-cards', 'suggest-cards'].includes(body.action)) {
        if (isOld(pc)) throw new Fail(400, 'Ação de sessão desconhecida.')
        return beside(pc, row, body)
      }
      if (body.action === 'compact' || body.action === 'compact-at') {
        if (isOld(pc)) throw new Fail(400, 'Ação de sessão desconhecida.')
        if (body.action === 'compact-at') {
          if (row.agent === 'antigravity') throw new Fail(409, 'O Antigravity não deixa escolher quando a conversa se compacta sozinha.')
          row.compactAt = body.at; return { session: line(row) } }
        const text = '/compact' + (body.keep ? ' ' + body.keep : '')
        if (!pc.stops.has(row.id)) { void run(pc, row, text, []); return { session: line(row) } }
        if (pc.queue.get(row.id)?.some(item => item.text.startsWith('/compact'))) throw new Fail(409, 'Já há um pedido para compactar na fila.')
        setQueue(pc, row.id, [...(pc.queue.get(row.id) ?? []), { id: crypto.randomUUID(), text, attachments: [], created: Date.now() }])
        return new Reply(202, { session: line(row), queued: true })
      }
      // Depois de uma queda: seguir agora (a que espera ou a que não dá sinal) e trocar a pasta que sumiu.
      if (body.action === 'continue') {
        if (!row.retry && !row.silentSince) throw new Fail(409, 'Esta conversa não está esperando para continuar.')
        append(pc, row.id, { role: 'system', resumed: true, text: row.silentSince ? 'O turno estava sem sinal. A IA continuou de onde parou.' : 'A IA tinha ficado sem rede. Ela continuou de onde parou.' })
        situate(pc, row, 'working', 'Continuando de onde parou.', { retry: null, silentSince: null })
        return { session: line(row) }
      }
      if (body.action === 'folder') {
        if (!row.folderProblem) throw new Fail(409, 'A pasta desta conversa continua no lugar.')
        const project = pc.data.projects.find((item: Row) => item.id === body.project)
        if (!project) throw new Fail(404, 'Projeto não encontrado.')
        append(pc, row.id, { role: 'system', resumed: true, text: row.folderProblem + ' A IA recebe um resumo do que foi dito até aqui.' })
        delete row.folderProblem
        touch(pc, row, { project: project.id })
        return { session: line(row) }
      }
      if (body.action === 'dismiss' || body.action === 'restore') {
        if (isOld(pc)) throw new Fail(400, 'Ação de sessão desconhecida.')
        if (body.action === 'restore') { const was = row.was; delete row.was; if (was) situate(pc, row, was.situation, was.situationText, { situationAt: was.situationAt, dismissed: false }); return { session: line(row) } }
        if (row.situation === 'working' && body.interrupt !== true) throw new Fail(409, 'A IA ainda trabalha nesta conversa. Encerrar agora interrompe o que ela faz.', { force: true })
        const was = { situation: row.situation, situationText: row.situationText, situationAt: row.situationAt }
        situate(pc, row, 'idle', 'Você disse que já terminou.', { dismissed: true, retry: null, situationAt: was.situationAt })
        row.was = was
        return { session: line(row) }
      }
      touch(pc, row, CHANGES(body)[body.action])
      return { session: line(row) }
    },
    'POST decision': ({ pc, body }) => {
      const item = pc.data.pending.find((p: Row) => p.id === body.pending)
      if (!item) throw new Fail(409, 'Este pedido não existe mais.')
      pc.data.pending = pc.data.pending.filter((p: Row) => p !== item)
      pc.hub.publish('pending.done', { id: item.id, session: item.session })
      const row = session(pc, item.session)
      const answer = 'Resposta recebida: ' + (body.option ?? (body.cancelled ? 'negado' : JSON.stringify(body.answers)))
      delete row.activity
      append(pc, row.id, { role: 'assistant', text: answer })
      situate(pc, row, 'done', answer, { finished: Date.now(), answered: Date.now() })
      asked(pc, item.session)
      return { ok: true }
    },
    'POST revoke': () => ({ ok: true }),
  },
  control: {
    pending: (body, pc) => { pc.data.pending.push(body.pending); pc.hub.publish('pending', { pending: body.pending }); asked(pc, body.pending.session) },
    // {pc, session, change}: muda uma conversa como a máquina faria (situation, progress, tests...), e o card dela acompanha.
    session: (body, pc) => { const row = session(pc, body.session); if (body.change.situation) situate(pc, row, body.change.situation, body.change.situationText ?? row.situationText, body.change); else touch(pc, row, body.change) },
    // {pc, agent, listing}: a lista de modelos não veio do agente. Com from known, só chega o Padrão e o que a máquina conhece dele.
    models: (body, pc) => { const agent = pc.data.agents.find((item: Row) => item.id === body.agent); Object.assign(agent, { listing: { at: null, error: null, asking: false, ...body.listing }, ...(body.listing.from === 'known' ? { models: [{ id: 'default', label: 'Padrão' }], modelsReason: 'O agente não informou quais modelos tem.' } : {}) }) },
  },
}
