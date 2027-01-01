import { HttpError, string, type Data } from './common.ts'
import { cardDrafts, createCardsTool } from './card-drafts.ts'
import type { MadeCard } from './host.ts'
import type { Access, Tool } from './engine/mcp.ts'
import type { OtgDomains } from './domain-tools.ts'
import { DOMAIN_TOOLS } from './domain-tools.ts'
import type { CardDraft } from '../shared/slash.ts'
import { PRIORITIES, type Priority, type ResourcesInput, type ResourcesReport } from '../shared/resources.ts'

const ids = (description: string) => ({ type: 'array', maxItems: 100, items: { type: 'string', maxLength: 240 }, description })
const PRIORITY_TOOL: Tool = {
  name: 'set_priority',
  description: 'Muda a prioridade do trabalho nesta máquina. Use quando a pessoa pedir, como em "quero esse projeto para agora", "dê prioridade a quem está trabalhando" ou "deixe isso para a noite". now: não espera e é a última a pausar. normal. later: só começa com folga e é a primeira a pausar. night: só trabalha à noite. inherit, só para conversas: volta a seguir o projeto. Diga em uma frase o que mudou.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['priority'], properties: {
    priority: { type: 'string', enum: [...PRIORITIES, 'inherit'] },
    projects: ids('Nomes ou ids de projetos: vale para todas as conversas deles que não têm prioridade própria.'), sessions: ids('Ids de conversas, de work_status.'),
    working: { type: 'boolean', description: 'true: todas as conversas que trabalham agora.' },
  } },
}
const STATUS_TOOL: Tool = {
  name: 'work_status', description: 'Mostra o que esta máquina faz agora: memória, processador e disco, as conversas que trabalham, esperam ou estão pausadas, na ordem da vez, com ids, prioridades e progresso, e os projetos. Chame antes de mudar prioridades ou pausar.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
}
const PAUSE_TOOL: Tool = { name: 'pause_work', description: 'Pausa conversas desta máquina no fim do passo em que estão, sem perder o que fizeram. Só quando a pessoa pedir. Elas ficam paradas até alguém continuar.', inputSchema: { type: 'object', additionalProperties: false, required: ['sessions'], properties: { sessions: ids('Ids de work_status.') } } }
const RESUME_TOOL: Tool = { name: 'continue_work', description: 'Continua agora conversas pausadas ou que esperam a vez, mesmo com a máquina apertada. Só quando a pessoa pedir.', inputSchema: { type: 'object', additionalProperties: false, required: ['sessions'], properties: { sessions: ids('Ids de work_status.') } } }
const openTool = (general: boolean): Tool => ({
  name: 'open_subsession',
  description: (general ? 'Abre uma conversa de trabalho em um projeto, ligada a esta. Use quando a pessoa pedir que algo seja feito em um projeto.' : 'Abre uma sub-sessão neste projeto, com uma IA própria, ligada a esta conversa. Use por conta própria quando o pedido, apesar de ser sobre o mesmo projeto, envolve outra frente de trabalho: outra área do código, outro objetivo ou algo que anda sozinho e encheria esta conversa. Não use para partes do mesmo trabalho (para isso há os subagentes), nem para algo que mexe nos mesmos arquivos que você está mudando: as duas trabalham na mesma pasta.')
    + ' Ela não vê esta conversa, então o pedido deve se bastar: objetivo, arquivos, decisões já tomadas e como saber que ficou pronto. Conte à pessoa o que abriu.',
  inputSchema: { type: 'object', additionalProperties: false, required: general ? ['project', 'title', 'prompt'] : ['title', 'prompt'], properties: {
    ...(general ? { project: { type: 'string', maxLength: 240, description: 'Nome ou id do projeto, de work_status.' } } : {}),
    title: { type: 'string', maxLength: 100, description: 'A frente de trabalho, em poucas palavras.' }, prompt: { type: 'string', maxLength: 30_000 },
    priority: { type: 'string', enum: [...PRIORITIES], description: 'Só quando a pessoa disser.' },
  } },
})
const READ_TOOL: Tool = { name: 'read_subsession', description: 'Diz como está uma sub-sessão aberta por esta conversa e a última resposta dela.', inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', maxLength: 100 } } } }

export type OtgPowers = {
  general: boolean
  /** Undefined when who spoke cannot do it. */
  cards?: (drafts: CardDraft[], sequence: boolean) => Promise<MadeCard[]>
  report?: () => ResourcesReport
  change?: (input: ResourcesInput) => void
  open?: (input: { project?: string; title: string; text: string; priority?: Priority }) => Promise<{ id: string; title: string; waits: boolean }>
  /** Only of who administers the panel. */
  domains?: OtgDomains
  read?: (id: string) => { title: string; state: string; answer: string }
}

const gb = (bytes: number) => (bytes / 1024 ** 3).toFixed(1).replace('.', ',') + ' GB'
/** What the AI reads of the machine. */
export function statusText({ readings: { ram, load, disk, swap }, level, items, others, projects, rules }: ResourcesReport): string {
  return JSON.stringify({
    maquina: { nivel: { ok: 'com folga', tight: 'apertada: nada novo começa', critical: 'no limite: pausando quem tem menos prioridade' }[level], ...(ram ? { memoria: gb(ram.used) + ' de ' + gb(ram.total) } : {}), ...(swap === undefined ? {} : { swap: swap ? 'tem' : 'não tem' }),
      ...(load ? { carga: load.one + ' em ' + load.cores + ' núcleos' } : {}), ...(disk ? { disco: gb(disk.free) + ' livres' } : {}), ...(rules.on ? {} : { controle: 'desligado em Ajustes' }) },
    conversas: items.map(item => ({ id: item.id, titulo: item.title, projeto: item.project, estado: item.hold ? (item.hold.started ? 'pausada' : 'esperando') + ': ' + item.hold.why : item.state === 'asking' ? 'esperando a pessoa' : 'trabalhando', prioridade: item.priority,
      ...(item.progress === null ? {} : { progresso: item.progress + '%' }), ...(item.ram ? { memoria: gb(item.ram) } : {}) })), ...(others ? { outras: others } : {}),
    projetos: projects.map(({ id, name, priority }) => ({ id, nome: name, prioridade: priority })),
  })
}

/** What an AI may do from a conversation, besides its own tools: only what the person who spoke may do too. */
export function otgAccess({ general, cards, report, change, open, read, domains }: OtgPowers): Access | undefined {
  const tools = [...(cards ? [createCardsTool] : []), ...(report ? [STATUS_TOOL] : []), ...(change ? [PRIORITY_TOOL, PAUSE_TOOL, RESUME_TOOL] : []), ...(open ? [openTool(general)] : []), ...(read ? [READ_TOOL] : []), ...(domains ? DOMAIN_TOOLS : [])]
  if (!tools.length) return
  const project = (name: unknown): string => {
    const wanted = String(name).trim().toLowerCase(), all = report?.().projects ?? [], exact = all.filter(item => item.id.toLowerCase() === wanted || item.name.toLowerCase() === wanted)
    const found = exact.length ? exact : all.filter(item => item.name.toLowerCase().includes(wanted))
    if (found.length !== 1 || !wanted) throw new HttpError(404, found.length > 1 ? 'Há mais de um projeto com esse nome: ' + found.map(item => item.name).join(', ') + '.' : 'Projeto não encontrado: ' + name + '. Veja os nomes em work_status.')
    return found[0]!.id
  }
  const calls: Record<string, (input: Data) => Promise<string>> = {
    ...domains,
    create_cards: async input => {
      const sequence = input.in_sequence === true, made = await cards!(cardDrafts(input.cards), sequence), list = made.map(card => '#' + card.number + ' ' + card.title).join('; ')
      if (!sequence || made.length < 2) return 'Criados em Ideias: ' + list
      return made.slice(1).every(card => card.after) ? 'Criados em Ideias, em sequência (cada um só começa quando o anterior for concluído): ' + list
        : 'Criados em Ideias: ' + list + '. A sequência não foi guardada, porque o painel é de uma versão sem a fila de cards: diga isso à pessoa.'
    },
    work_status: async () => statusText(report!()),
    set_priority: async input => {
      const projects = Array.isArray(input.projects) ? input.projects.map(project) : []
      change!({ action: 'priority', priority: input.priority === 'inherit' ? null : input.priority, projects, sessions: Array.isArray(input.sessions) ? input.sessions : [], working: input.working === true })
      return 'Prioridade mudada. Como ficou: ' + statusText(report!())
    },
    pause_work: async input => { change!({ action: 'pause', sessions: input.sessions }); return 'Pausando no fim do passo de cada uma.' },
    continue_work: async input => { change!({ action: 'continue', sessions: input.sessions }); return 'Continuando.' },
    open_subsession: async input => {
      const made = await open!({ ...(general ? { project: project(input.project) } : {}), title: string(input.title, 'Título', 100).replace(/\s+/g, ' ').trim(), text: string(input.prompt, 'Pedido', 30_000), ...(input.priority ? { priority: input.priority } : {}) })
      return 'Sub-sessão aberta: ' + made.title + ' (id ' + made.id + ').' + (made.waits ? ' Ela espera a máquina ter folga e começa sozinha.' : ' Ela já está trabalhando.')
    },
    read_subsession: async input => { const { title, state, answer } = read!(string(input.id, 'Id', 100)); return title + '\nEstado: ' + state + '\nÚltima resposta:\n' + (answer || '(nada ainda)') },
  }
  return { tools, call: (name, input) => calls[name]!(input) }
}
