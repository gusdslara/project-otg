// Um pedido dividido em frentes: três trabalham, duas na produção e uma aqui, e a coordenadora espera as três.
// Não existe no começo: o controle "team" cria o trabalho, para as contagens das outras telas não mudarem. "team-end" termina uma frente, e quem só esperava por ela começa.
import { isOver, stuck, type FrontView, type TeamView } from '../../../shared/team'
import { Fail, world, type Part, type Pc } from '../core'
import { progressOf, sessionRow, type Row } from '../data'
import { append } from './conversa'
import { sessionCard } from './kanban'
import { session, situate, touch } from './sessoes'

const MIN = 60_000, LEAD = 's-equipe', HOME = 'casa', FAR = 'vps'
const here = { id: HOME, name: 'Desktop de casa', here: true }, far = { id: FAR, name: 'VPS de produção', here: false }
const home = () => world.pcs.get(HOME)!, lead = () => home().data.sessions.find((row: Row) => row.id === LEAD) as (Row & { team: TeamView }) | undefined
const say = () => { const row = lead()!; touch(home(), row, { team: { ...row.team } }) }
const talkOf = (front: FrontView): [Pc, Row] | undefined => { const pc = front.machine && world.pcs.get(front.machine.id), row = pc && pc.data.sessions.find((item: Row) => item.id === front.session); return pc && row ? [pc, row] : undefined }

function talk(pc: Pc, front: FrontView, text: string, started: number): Row {
  const row = sessionRow(Date.now(), { id: front.session, project: 'p-loja', agent: front.agent, title: front.title, situation: 'working', situationText: front.text ?? 'Lendo o projeto', updated: Date.now() - 20_000, situationAt: started, model: front.model, effort: front.effort, mode: 'acceptEdits',
    parent: pc.id === HOME ? LEAD : null, branch: front.branch, activity: { phase: 'tool', label: front.text ?? '', since: Date.now() - 20_000 }, progress: progressOf([{ text: 'Ler o projeto', state: 'completed' }, { text: 'Escrever e testar', state: 'in_progress' }]),
    front: { id: front.id, team: 'team-1', title: front.title, branch: front.branch, origin: { machine: HOME, machineName: here.name, session: LEAD, title: lead()!.title } } })
  pc.data.sessions.unshift(row)
  append(pc, row.id, { role: 'user', text, at: started })
  sessionCard(pc, row, front.title)
  pc.hub.publish('session', { session: row })
  return row
}
const front = (id: string, title: string, change: Partial<FrontView>): FrontView => ({ id, title, role: 'work', state: 'running', machine: here, session: 's-' + id, project: 'p-loja', agent: 'claude', model: 'claude-opus-5-6', effort: 'high', waits: [], blocked: [], why: null, text: null, situation: 'working', progress: 50, paused: false, branch: 'otg/' + id + '-4f2a91', started: null, ended: null, result: null, ...change })

function create(): Row {
  const now = Date.now(), pc = home()
  if (lead()) return lead()!
  const row = sessionRow(now, { id: LEAD, project: 'p-loja', agent: 'claude', title: 'Loja com pagamento, busca e app', titleBy: 'ai', situation: 'done', situationText: 'Dividi em quatro frentes. Volto quando a última terminar.', updated: now - 11 * MIN, finished: now - 11 * MIN, answered: now - 11 * MIN, model: 'claude-opus-5-6', effort: 'high', subagentsCount: 1 })
  row.team = { id: 'team-1', title: 'Loja com pagamento, busca e app', created: now - 12 * MIN, ended: null, most: 3, fronts: [
    front('pagamento', 'Pagamento por Pix', { machine: far, text: 'Executando bun test', started: now - 11 * MIN, progress: 60 }),
    front('busca', 'Busca de produtos', { machine: far, agent: 'codex', model: 'gpt-5.6-codex', effort: 'medium', text: 'Editando src/busca.ts', started: now - 10 * MIN, progress: 35 }),
    front('app', 'Tela do app', { text: 'Conferindo a tela no celular', started: now - 9 * MIN, progress: 50 }),
    front('junta', 'Juntar e testar tudo', { role: 'coordinator', state: 'waiting', session: null, branch: null, situation: null, progress: null, waits: ['pagamento', 'busca', 'app'] }),
  ] } satisfies TeamView
  pc.data.sessions.unshift(row)
  pc.data.subagents[LEAD] = [{ id: 'e1', role: 'Mapear o projeto', status: 'done', model: 'claude-haiku-5-5', summary: 'O pagamento, a busca e o app não dividem arquivos.', startedAt: now - 13 * MIN, endedAt: now - 12 * MIN, actions: 6 }]
  append(pc, LEAD, { role: 'user', text: 'Quero a loja com pagamento por Pix, busca e a tela do app. Use vários agentes, dois deles na VPS de produção, e no fim junte e teste tudo.', at: now - 14 * MIN })
  append(pc, LEAD, { role: 'assistant', text: 'Dividi em quatro frentes: **Pagamento por Pix** e **Busca de produtos** na VPS de produção, **Tela do app** aqui, e **Juntar e testar tudo**, que espera as três.', at: now - 11 * MIN })
  sessionCard(pc, row, row.title)
  for (const item of row.team.fronts) if (item.session) talk(world.pcs.get(item.machine.id)!, item, 'Faça a frente “' + item.title + '”.', item.started)
  pc.hub.publish('session', { session: row })
  return row
}
/** As que não esperam mais ninguém começam; com a última, a conversa que dividiu é chamada, uma vez. */
function advance() {
  const row = lead()!, { team } = row, pc = home()
  for (const item of team.fronts) {
    item.blocked = item.state === 'waiting' ? item.waits.filter(id => team.fronts.some(other => other.id === id && stuck(other.state))) : []
    if (item.state !== 'waiting' || item.paused || item.waits.some(id => team.fronts.find(other => other.id === id)?.state !== 'done')) continue
    Object.assign(item, { state: 'running', session: 's-' + item.id, branch: 'otg/' + item.id + '-4f2a91', started: Date.now(), situation: 'working', text: 'Juntando as branches', progress: 10 })
    talk(pc, item, 'Junte as branches e teste tudo.', Date.now())
  }
  if (!team.ended && team.fronts.every(item => isOver(item.state))) {
    team.ended = Date.now()
    append(pc, LEAD, { role: 'user', how: 'plain', text: 'Aviso do OTG, não da pessoa: as frentes de “' + team.title + '” acabaram. Este aviso vem uma vez só.' })
    append(pc, LEAD, { role: 'assistant', text: 'As quatro frentes terminaram e está tudo junto na branch `otg/junta-4f2a91`.' })
  }
  say()
}
function end(item: FrontView, state: 'done' | 'failed' | 'stopped', text: string) {
  Object.assign(item, { state, ended: Date.now(), text: null, why: state === 'done' ? null : text, result: state === 'done' ? text : null, progress: state === 'done' ? 100 : item.progress, paused: false })
  const found = talkOf(item)
  if (found) situate(...found, state === 'done' ? 'done' : state === 'failed' ? 'error' : 'interrupted', text, { finished: Date.now() })
}
const named = (id: unknown) => { const item = lead()?.team.fronts.find(one => one.id === id); if (!item) throw new Fail(404, 'Frente não encontrada neste trabalho.'); return item }

export const equipe: Part = {
  host: {
    'POST team': ({ pc, body }) => {
      const row = session(pc, body.session), team = row.team as TeamView | null
      if (!team) throw new Fail(404, 'Esta conversa não dividiu nenhum trabalho.')
      const chosen = body.front === undefined ? team.fronts.filter(item => !isOver(item.state)) : [named(body.front)]
      if (body.action === 'pause' || body.action === 'continue') for (const item of chosen) item.paused = body.action === 'pause'
      else if (body.action === 'stop') for (const item of chosen) if (item.state === 'running') end(item, 'stopped', 'Você interrompeu a IA.'); else item.state = 'cancelled'
      else if (body.action === 'retry') Object.assign(chosen[0]!, { state: 'running', why: null, started: Date.now(), ended: null, text: 'Começando de novo', situation: 'working', progress: null })
      else if (body.action === 'move') {
        const rest = team.fronts.filter(item => item !== chosen[0]), at = rest.findIndex(item => item.id === body.before)
        rest.splice(at < 0 ? rest.length : at, 0, chosen[0]!)
        team.fronts = rest
      } else for (const item of team.fronts) { item.waits = item.waits.filter(id => id !== body.front); if (body.action === 'cancel' && item === chosen[0]) item.state = 'cancelled' }
      advance()
      return { team: row.team }
    },
  },
  control: {
    team: () => { create() },
    'team-end': body => { end(named(body.front), body.failed ? 'failed' : 'done', body.failed ? 'A IA parou com erro.' : 'Entregue e testado.'); advance() },
  },
}
