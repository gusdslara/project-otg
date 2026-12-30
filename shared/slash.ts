/**
 * Os comandos de barra dos agentes. Cada agente diz os que tem; aqui fica só o que o OTG precisa saber deles: quais só existem na tela do programa
 * e, por isso, abrem a tela equivalente do OTG, quais custam à parte e em que grupo cada um aparece.
 */
export interface SlashCommand {
  name: string
  /** Nas palavras do agente. Os que o OTG conhece têm texto próprio na tela. */
  description?: string
  /** O que se escreve depois do nome. */
  hint?: string
  aliases?: string[]
  /** Veio da pessoa ou do projeto (skill, comando próprio), e não do programa. */
  own?: boolean
}
/** GET sessions/:id?commands=1 e GET sessions/commands?project=&agent=. known false: o agente não respondeu, e a lista é a que o OTG conhece. */
export interface SlashReport { agent: string; known: boolean; items: SlashCommand[] }

/** O que a tela faz no lugar do comando. */
export type SlashScreen = 'aside' | 'plan' | 'run' | 'rename' | 'new' | 'context' | 'usage' | 'changes' | 'agents' | 'tasks' | 'sessions' | 'machine' | 'settings' | 'copy' | 'help' | 'fork'
export type SlashGroup = 'review' | 'work' | 'talk' | 'own' | 'terminal'
/** agent: vai como mensagem. screen: abre uma tela do OTG. terminal: só existe no programa, aberto num terminal. */
export type SlashRun = { by: 'agent' } | { by: 'screen'; screen: SlashScreen } | { by: 'terminal' }
export type Slash = SlashCommand & { group: SlashGroup; run: SlashRun; /** Cobrado à parte do plano: a tela pede confirmação. */ paid?: boolean }

const SCREENS: Record<string, SlashScreen> = {
  btw: 'aside', plan: 'plan', model: 'run', effort: 'run', fast: 'run', rename: 'rename', clear: 'new', new: 'new', reset: 'new', context: 'context', autocompact: 'context',
  usage: 'usage', cost: 'usage', stats: 'usage', status: 'usage', diff: 'changes', agents: 'agents', tasks: 'agents', bashes: 'agents', todos: 'tasks', resume: 'sessions',
  permissions: 'run', approvals: 'run', config: 'settings', settings: 'settings', copy: 'copy', help: 'help', fork: 'fork', branch: 'fork',
}
/** Do programa aberto num terminal. Como mensagem, o agente responde que não estão disponíveis, ou valem só para um turno. */
const TERMINAL = ['add-dir', 'background', 'cd', 'chrome', 'color', 'desktop', 'exit', 'export', 'feedback', 'focus', 'hooks', 'ide', 'install-github-app', 'install-slack-app', 'keybindings', 'login', 'logout', 'memory', 'mobile',
  'output-style', 'plugin', 'privacy-settings', 'release-notes', 'remote-control', 'remote-env', 'rewind', 'sandbox', 'skills', 'statusline', 'terminal-setup', 'theme', 'vim', 'voice', 'workflows', 'mention', 'quit', 'doctor', 'upgrade']
const REVIEW = ['code-review', 'review', 'ultrareview', 'security-review', 'simplify', 'verify', 'big-bets', 'deep-research', 'grill-me']
const TALK = ['compact', 'recap', 'insights', 'mcp', 'init', 'learn']
/** Peças internas que o agente também lista, e nomes que ele mesmo diz que mudaram. */
const hidden = (command: SlashCommand) => /^_|-exec$/.test(command.name) || /^\(?(removed|renamed|deprecated)\b|\((removed|renamed)/i.test(command.description ?? '')

/** O nome sem a barra, e o que veio depois. Undefined quando o texto não é um comando. */
export function slashOf(text: string): { name: string; args: string } | undefined {
  const found = /^\/([a-z0-9][\w:.-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim())
  return found ? { name: found[1]!.toLowerCase(), args: (found[2] ?? '').trim() } : undefined
}

/** Com a barra digitada só valem as formas exatas; dita por extenso, também o que o reconhecedor costuma escrever no lugar. */
const HEARD = new RegExp('^\\s*(?:\\/\\s*(?:btw|by[\\s-]*the[\\s-]*way)|(?:barras?|bara|parra|barba|slash)[\\s,.:;-]+(?:' + [
  // btw, letra por letra.
  'b\\.?\\s?t\\.?\\s?w\\.?',
  // by the way, bai de uei, baidaway, by de oi.
  'b\\s?(?:ye?|i[ey]?|a[iy]?|uy|ea?)[\\s-]*(?:the|d[aeiyâã]?)[\\s-]*(?:w[ae]y|we?i|u[eê]?i|uai|ei|oi)',
  // Com V: vai de way.
  'vai[\\s-]*d[aeiyâã]?[\\s-]*(?:w[ae]y|wei|u[eê]i)',
  // As mesmas sílabas coladas, sem o "the": beway, bieway.
  'b\\s?(?:ye?|i[ey]?|a[iy]?|uy|ea?)[\\s-]*(?:w[ae]y|wei|u[eê]i)',
  // Cortado no meio: "barra by, ...", "barra by joy". Nenhuma frase em português começa assim.
  'by(?:\\s+joy)?',
].join('|') + ')|barb[eê]\\s?t\\.?\\s?w|barrab[aá]s?\\s+d[aeo]\\s+(?:way|wei|uei|rio))(?![\\p{L}\\p{N}])[\\s,.:;–-]*([\\s\\S]*)$', 'iu')

/**
 * O pedido de pergunta à parte, escrito (/btw) ou falado. Quem dita diz "barra by the way", e cada reconhecedor escreve o que ouviu: "Barra By The Way",
 * "barra btw", "Barra Bideway", "Barrabás do Rio". Dá a pergunta, vazia quando só veio o comando; undefined quando o texto é outra coisa. Sem a barra,
 * "by the way" é uma frase comum.
 */
export function asideOf(text: string): string | undefined {
  const found = HEARD.exec(text)
  return found?.[1]!.trim()
}

export function slashRun(name: string): SlashRun {
  return name in SCREENS ? { by: 'screen', screen: SCREENS[name]! } : TERMINAL.includes(name) ? { by: 'terminal' } : { by: 'agent' }
}

/** Revisão na nuvem do Claude Code: cada uma é cobrada fora do plano. */
export const isPaid = (text: string) => { const found = slashOf(text); return found?.name === 'ultrareview' || (['code-review', 'review'].includes(found?.name ?? '') && /^ultra\b/i.test(found!.args)) }
/** Procura problemas no código: o que ela achar pode virar card. */
export const isReview = (text: string) => ['code-review', 'review', 'ultrareview', 'security-review', 'big-bets'].includes(slashOf(text)?.name ?? '')

/** A lista como a tela mostra. O que só o OTG oferece entra mesmo que o agente não diga. */
export function arrange(agent: string, items: SlashCommand[]): Slash[] {
  const own: SlashCommand[] = [{ name: 'btw' }, { name: 'plan' }, { name: 'model' }, { name: 'context' }, { name: 'usage' }, { name: 'rename' }, { name: 'new' }, { name: 'help' }]
  const seen = new Set<string>(), out: Slash[] = []
  for (const item of [...items, ...own]) {
    const name = item.name.replace(/^\//, '')
    if (!name || seen.has(name.toLowerCase()) || hidden({ ...item, name })) continue
    seen.add(name.toLowerCase())
    for (const alias of item.aliases ?? []) seen.add(alias.toLowerCase())
    const run: SlashRun = item.own ? { by: 'agent' } : slashRun(name.toLowerCase())
    const group: SlashGroup = item.own ? 'own' : run.by === 'terminal' ? 'terminal' : run.by === 'screen' || TALK.includes(name) ? 'talk' : REVIEW.includes(name) ? 'review' : 'work'
    out.push({ ...item, name, group, run, ...(agent === 'claude' && name === 'ultrareview' ? { paid: true } : {}) })
  }
  const order: SlashGroup[] = ['review', 'work', 'talk', 'own', 'terminal']
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
}

/** Uma pergunta feita ao lado da conversa: a IA responde com o que já sabe dela, sem parar o trabalho e sem que isto entre no contexto. */
export interface Aside {
  id: string; session: string
  /** Perguntas que continuam uma à outra têm o mesmo. */
  thread: string
  question: string; answer: string | null; state: 'asking' | 'done' | 'error'
  /** Por que não houve resposta. */
  reason?: string
  at: number; endedAt?: number
}

/** Um problema achado por uma revisão. card: o que já foi criado a partir dele. */
export interface Finding {
  file?: string; line?: number; title: string; detail?: string; scenario?: string
  severity?: 'important' | 'pre_existing' | 'nit'; verdict?: 'CONFIRMED' | 'PLAUSIBLE'; outcome?: 'fixed' | 'skipped' | 'no_change_needed'; category?: string
  card?: { id: string; number: number }
}
export interface Review { level?: string; findings: Finding[] }
/** Um card pronto para criar, vindo de um achado ou do texto de uma resposta. */
export interface CardDraft { title: string; spec: string; acceptance?: string[]; priority?: 'low' | 'normal' | 'high' }
