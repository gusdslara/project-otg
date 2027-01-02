import { MAX_FRONTS, lookOf, type TeamView } from '../../shared/team.ts'
import { PRIORITIES } from '../../shared/resources.ts'
import { string, type Data } from '../common.ts'
import type { Tool } from '../engine/mcp.ts'

const AGENTS = ['claude', 'codex', 'antigravity'], EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
/** Where and by whom a front is done. Everything has a default, so a simple request stays simple. */
export const CHOICES = {
  machine: { type: 'string', maxLength: 128, description: 'Nome da máquina, quando a pessoa disser onde. Sem isto fica nesta, e vai sozinha para outra com o mesmo repositório se esta estiver cheia.' },
  agent: { type: 'string', enum: AGENTS, description: 'Sem isto, o desta conversa.' },
  model: { type: 'string', maxLength: 80, description: 'Id ou nome do modelo. Sem isto, o desta conversa. Um mais barato serve para trabalho mecânico.' },
  effort: { type: 'string', enum: EFFORTS, description: 'Sem isto, o desta conversa.' },
  priority: { type: 'string', enum: [...PRIORITIES], description: 'Só quando a pessoa disser.' },
}
const project = { type: 'string', maxLength: 240, description: 'Nome ou id do projeto, de work_status.' }

export const splitTool = (general: boolean): Tool => ({
  name: 'split_work',
  description: 'Divide um pedido em frentes que andam ao mesmo tempo. Cada uma é uma conversa com IA, card, branch e pasta (worktree) próprios, nesta máquina ou em outra. Use quando o pedido tem partes grandes e independentes, ou quando a pessoa pedir vários agentes, trabalho em paralelo ou em outra máquina. Não use em pedido simples, em partes que mexem nos mesmos arquivos nem em pesquisa curta: para isso, trabalhe direto ou com os seus subagentes.'
    + ' wait_for diz quem espera quem: a que espera só começa quando as outras terminam, e recebe o que elas entregaram. Se uma falhar, você é chamada para decidir. No fim de todas você também é chamada, com o resultado de cada uma: não fique esperando nem perguntando como estão, termine o seu turno. Quem junta tudo é você; para deixar isso a outra IA, marque uma frente com coordinator.'
    + ' Nenhuma vê esta conversa, então cada pedido deve se bastar: objetivo, arquivos, decisões já tomadas e como provar que ficou pronto. Conte à pessoa como dividiu.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['title', 'fronts'], properties: {
    title: { type: 'string', maxLength: 100, description: 'O trabalho inteiro, em poucas palavras.' },
    fronts: { type: 'array', minItems: 1, maxItems: MAX_FRONTS, items: { type: 'object', additionalProperties: false, required: [...(general ? ['project'] : []), 'name', 'title', 'prompt'], properties: {
      name: { type: 'string', maxLength: 40, description: 'Nome curto, para usar em wait_for.' }, title: { type: 'string', maxLength: 100 }, prompt: { type: 'string', maxLength: 30_000 }, ...(general ? { project } : {}),
      wait_for: { type: 'array', maxItems: MAX_FRONTS, items: { type: 'string', maxLength: 100 }, description: 'Nomes das frentes que precisam terminar antes.' },
      coordinator: { type: 'boolean', description: 'Esta junta o trabalho das outras. No máximo uma. Sem wait_for, espera todas.' }, ...CHOICES,
    } } },
  } },
})
export const openTool = (general: boolean): Tool => ({
  name: 'open_subsession',
  description: (general ? 'Abre uma conversa de trabalho em um projeto, ligada a esta. Use quando a pessoa pedir que algo seja feito em um projeto.' : 'Abre uma sub-sessão neste projeto, com uma IA própria, ligada a esta conversa, em uma branch e uma pasta (worktree) só dela. Use por conta própria quando o pedido, apesar de ser sobre o mesmo projeto, envolve outra frente de trabalho: outra área do código, outro objetivo ou algo que anda sozinho e encheria esta conversa. Não use para partes do mesmo trabalho: para isso há os subagentes. Quando ela terminar você é chamada com o resultado.')
    + ' Para várias de uma vez, ou que esperam umas pelas outras, use split_work. Ela não vê esta conversa, então o pedido deve se bastar: objetivo, arquivos, decisões já tomadas e como saber que ficou pronto. Conte à pessoa o que abriu.',
  inputSchema: { type: 'object', additionalProperties: false, required: general ? ['project', 'title', 'prompt'] : ['title', 'prompt'], properties: {
    ...(general ? { project } : {}), title: { type: 'string', maxLength: 100, description: 'A frente de trabalho, em poucas palavras.' }, prompt: { type: 'string', maxLength: 30_000 }, ...CHOICES,
    ...(general ? { call_me: { type: 'boolean', description: 'true: quando ela terminar, você é chamada com o resultado.' } } : {}),
  } },
})
export const TEAM_TOOL: Tool = { name: 'team_status', description: 'Mostra as frentes abertas por esta conversa: estado, máquina, branch, o que cada uma faz agora e por quem espera. Use quando a pessoa perguntar. Não chame em sequência para esperar: no fim você é chamada.', inputSchema: { type: 'object', additionalProperties: false, properties: {} } }
export const DECIDE_TOOL: Tool = {
  name: 'decide_front', description: 'Decide sobre uma frente. retry: uma que parou começa de novo, com outra IA; mande prompt se o pedido precisa mudar. without: as que a esperavam seguem sem ela. cancel: uma que não começou não começa mais, e as que a esperavam seguem. stop: para uma que trabalha, só quando a pessoa pedir.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['front', 'decision'], properties: { front: { type: 'string', maxLength: 100, description: 'Id ou nome da frente, de team_status.' }, decision: { type: 'string', enum: ['retry', 'without', 'cancel', 'stop'] }, prompt: { type: 'string', maxLength: 30_000 } } },
}
export const REPORT_TOOL: Tool = {
  name: 'report_front', description: 'Diz como acabou a sua frente do trabalho. Chame uma vez, no fim. Quem espera por ela começa com o que está em summary.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['ok', 'summary'], properties: { ok: { type: 'boolean', description: 'true: entregou o que foi pedido. false: não deu para terminar.' }, summary: { type: 'string', maxLength: 12_000, description: 'O que entregou, onde ficou (branch, commit, arquivos), o que foi provado e o que falta.' } } },
}

const STATE: Record<ReturnType<typeof lookOf>, string> = { waiting: 'esperando outras', blocked: 'impedida: uma das que espera parou', ready: 'vai começar', starting: 'começando', running: 'trabalhando', asking: 'esperando a pessoa', paused: 'pausada', done: 'terminou', failed: 'falhou', stopped: 'parada pela pessoa', cancelled: 'cancelada' }
/** What the AI reads of its fronts. */
export const teamText = (team: TeamView): string => JSON.stringify({ trabalho: team.title, ...(team.ended ? { acabou: true } : {}), frentes: team.fronts.map(front => ({
  id: front.id, titulo: front.title, estado: STATE[lookOf(front)], maquina: front.machine?.name ?? 'a escolher', ...(front.session ? { conversa: front.session } : {}), ...(front.branch ? { branch: front.branch } : {}), ...(front.role === 'coordinator' ? { coordena: true } : {}),
  ...(front.text ? { agora: front.text } : {}), ...(front.why ? { motivo: front.why } : {}), ...(front.waits.length ? { espera: front.waits.map(id => team.fronts.find(item => item.id === id)?.title) } : {}), ...(front.result ? { resultado: front.result } : {}),
})) })

export interface TeamPowers {
  split: (input: { title: string; fronts: unknown }) => Promise<TeamView>
  open: (input: Data) => Promise<{ id: string; title: string; session: string | null; waits: string | null; machine: string | null }>
  status: () => TeamView | null
  decide: (front: string, decision: string, prompt?: string) => Promise<TeamView>
}
export function teamCalls(powers: TeamPowers, projectOf: (name: unknown) => string, general: boolean): Record<string, (input: Data) => Promise<string>> {
  return {
    split_work: async input => {
      const fronts = general && Array.isArray(input.fronts) ? input.fronts.map((front: Data) => ({ ...front, project: projectOf(front?.project) })) : input.fronts
      return 'Dividido. As que não esperam ninguém já vão começar. Você será chamada se uma falhar e no fim de todas: conte à pessoa como dividiu e termine o turno.\n' + teamText(await powers.split({ title: string(input.title, 'Título', 100).replace(/\s+/g, ' ').trim(), fronts }))
    },
    open_subsession: async input => {
      const made = await powers.open({ ...input, ...(general ? { project: projectOf(input.project) } : {}), prompt: string(input.prompt, 'Pedido', 30_000) })
      return made.session ? 'Sub-sessão aberta: ' + made.title + ' (id ' + made.session + ')' + (made.machine ? ', em ' + made.machine : '') + '. ' + (made.waits ?? 'Ela já está trabalhando.') : 'Sub-sessão na fila: ' + made.title + ' (id ' + made.id + '). ' + (made.waits ?? 'Ela começa sozinha.')
    },
    team_status: async () => { const team = powers.status(); return team ? teamText(team) : 'Esta conversa não abriu nenhuma frente.' },
    decide_front: async input => teamText(await powers.decide(string(input.front, 'Frente', 100), string(input.decision, 'Decisão', 20), input.prompt === undefined ? undefined : string(input.prompt, 'Pedido', 30_000))),
  }
}
