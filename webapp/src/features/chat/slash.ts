import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { arrange, isPaid, slashRun, type Slash, type SlashGroup, type SlashReport } from '../../../../shared/slash'
import { confirmDialog } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { msg, tr } from '@/lib/i18n'
import type { Device } from '@/lib/types'

export { asideOf, isPaid, isReview, slashOf, slashRun, type Slash } from '../../../../shared/slash'

export const groupNames: Record<SlashGroup, string> = { review: msg('Revisar e investigar'), work: msg('Trabalhar'), talk: msg('Esta conversa'), own: msg('Seus e do projeto'), terminal: msg('Só no terminal') }

/** O que cada comando conhecido faz, no idioma da tela. O agente descreve os dele em inglês. */
const KNOWN: Record<string, string> = {
  'code-review': msg('Revisa as mudanças e lista os problemas achados'), review: msg('Revisa as mudanças e lista os problemas achados'),
  ultrareview: msg('Revisão profunda na nuvem, com vários agentes. Cobrada à parte'), 'security-review': msg('Procura falhas de segurança nas mudanças'),
  'big-bets': msg('Procura as mudanças de maior impacto para o projeto'), simplify: msg('Simplifica o código que mudou'), verify: msg('Confere na prática se a mudança funciona'),
  'deep-research': msg('Pesquisa a fundo, em várias fontes'), 'grill-me': msg('Questiona o seu plano até ele ficar firme'),
  goal: msg('Trabalha até cumprir o objetivo que você disser'), loop: msg('Repete um pedido de tempos em tempos'), schedule: msg('Agenda trabalho para depois'), batch: msg('Divide uma mudança grande em partes paralelas'),
  teamwork: msg('Põe vários agentes para trabalhar juntos'), swarm: msg('Solta muitos agentes ao mesmo tempo'), boost: msg('Usa mais raciocínio neste pedido'), browser: msg('Usa o navegador'), 'run-workflow': msg('Executa um fluxo de trabalho salvo'),
  compact: msg('Troca a conversa por um resumo e libera espaço'), recap: msg('Resume o que foi feito até aqui'), init: msg('Escreve as instruções do projeto para a IA'), mcp: msg('Mostra as conexões da IA com outras ferramentas'), learn: msg('Guarda o que a IA aprendeu aqui'),
  btw: msg('Pergunta à parte, sem parar o trabalho'), plan: msg('Muda para o modo de plano'), model: msg('Troca o modelo'), effort: msg('Troca o esforço'), fast: msg('Troca o modelo ou o esforço'), permissions: msg('Troca o modo de permissão'), approvals: msg('Troca o modo de permissão'),
  rename: msg('Muda o título da conversa'), clear: msg('Começa uma conversa nova'), new: msg('Começa uma conversa nova'), reset: msg('Começa uma conversa nova'), context: msg('Mostra do que o contexto é feito'), autocompact: msg('Escolhe quando compactar sozinho'),
  usage: msg('Mostra o uso e o custo da conversa'), cost: msg('Mostra o uso e o custo da conversa'), stats: msg('Mostra o uso e o custo da conversa'), status: msg('Mostra o uso e o custo da conversa'), diff: msg('Mostra as mudanças na pasta'),
  agents: msg('Mostra os subagentes'), tasks: msg('Mostra os subagentes'), bashes: msg('Mostra os subagentes'), todos: msg('Mostra as tarefas da IA'), resume: msg('Abre as outras conversas'), config: msg('Abre os ajustes'), settings: msg('Abre os ajustes'),
  copy: msg('Copia a última resposta'), help: msg('Mostra todos os comandos'), fork: msg('Continua em uma cópia desta conversa'), branch: msg('Continua em uma cópia desta conversa'),
}
export const describe = (item: Slash) => !item.own && KNOWN[item.name] ? tr(KNOWN[item.name]!) : item.description ?? ''

/** Os comandos do agente nesta pasta. Uma máquina antiga responde outra coisa, e vale a lista que o OTG conhece. */
export function useSlash(device: Device | undefined, agent: string | undefined, from: { session: string } | { project?: string }, enabled = true): Slash[] {
  const session = 'session' in from ? from.session : undefined, project = 'session' in from ? undefined : from.project
  const path = session ? 'sessions/' + encodeURIComponent(session) + '?commands=1' : 'sessions/commands?agent=' + agent + (project ? '&project=' + encodeURIComponent(project) : '')
  const { data } = useQuery({
    queryKey: ['slash', device?.id, agent, session ?? project ?? ''], enabled: Boolean(device && agent && enabled), retry: false, staleTime: 300_000,
    queryFn: ({ signal }) => request<Partial<SlashReport>>(device!, path, undefined, { signal }),
  })
  return useMemo(() => agent ? arrange(agent, Array.isArray(data?.items) ? data.items : []) : [], [agent, data])
}
/** O agente pode não listar os que só o terminal dele tem (/cost, /theme); como mensagem eles não fariam nada. */
export function findSlash(items: Slash[], name: string): Slash | undefined {
  const listed = items.find(item => item.name.toLowerCase() === name || item.aliases?.some(alias => alias.toLowerCase() === name)), run = slashRun(name)
  return listed ?? (run.by === 'agent' ? undefined : { name, run, group: run.by === 'terminal' ? 'terminal' : 'talk' })
}

/** Uma revisão cobrada fora do plano só vai depois de a pessoa ver o preço. Null: ela desistiu. */
export async function payFor(agent: string, text: string): Promise<{ paid?: true } | null> {
  if (agent !== 'claude' || !isPaid(text)) return {}
  return await confirmDialog(tr('Fazer a revisão profunda?'), tr('Ela roda na nuvem do Claude, leva de 5 a 15 minutos e custa de US$ 5 a 25, cobrados fora do seu plano. O código das mudanças é enviado para lá.'), tr('Fazer e aceitar o custo')) ? { paid: true } : null
}
