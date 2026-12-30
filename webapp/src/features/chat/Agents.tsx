import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Bot, ChevronRight, Split } from 'lucide-react'
import { useMemo } from 'react'
import { Badge, Elapsed, Empty, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { liveFor } from '@/features/auth/access'
import { textDialog } from '@/features/shell/feedback'
import { modelLabel } from '@/lib/agents'
import { errorText, request } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { duration } from '@/lib/time'
import type { Device, Message, Subagent } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Markdown } from './Markdown'
import { buildTimeline } from './timeline'
import { ToolGroup } from './ToolView'

/** O subagente aberto: pelo nome dele ou pela ação da conversa que o criou. */
export type AgentPick = { id?: string; tool?: string } | null
export interface Line extends Subagent { id: string; tool?: string; actions?: number; endedAt?: number }

const working = new Set(['running', 'busy', 'working', 'em execução', 'active', 'pending'])
const stateOf = (item: Subagent) => String(item.status ?? item.state ?? '').toLowerCase()
export const isBusy = (item: Subagent) => working.has(stateOf(item))
function State({ item, pc }: { item: Line | Subagent; pc: string }) {
  const t = useT(), busy = isBusy(item), state = stateOf(item), failed = ['error', 'erro', 'failed'].includes(state), stopped = state === 'stopped'
  const since = item.startedAt ?? item.since, end = 'endedAt' in item ? item.endedAt : undefined
  return <span className="ml-auto flex shrink-0 items-center gap-2">
    {busy && since ? <Elapsed since={since} skew={liveFor(pc)?.skew} /> : since && end ? <span className="font-mono text-xs text-muted">{duration(end - since)}</span> : null}
    <Badge tone={busy ? 'busy' : failed ? 'error' : stopped ? 'warn' : 'done'}>{busy ? t('Em andamento') : failed ? t('Falhou') : stopped ? t('Parou no meio') : t('Concluído')}</Badge></span>
}

/** Uma linha por subagente: quem é, o que faz, há quanto tempo. Com onPick, cada uma abre a conversa inteira dele. */
export function AgentRows({ pc, items, compact, onPick }: { pc: string; items: (Line | Subagent)[]; compact?: boolean; onPick?(pick: AgentPick): void }) {
  const t = useT(), look = cn('grid min-w-0 gap-1 rounded-xl border bg-surface', compact ? 'p-2.5 text-sm' : 'p-3')
  return (
    <ul className={cn('grid', compact ? 'gap-1.5' : 'gap-2')}>{items.map((item, index) => {
      const text = item.summary ?? item.prompt ?? item.task ?? item.description ?? item.result
      const body = <>
        <span className="flex min-w-0 items-center gap-2"><span className="min-w-0 truncate font-medium">{item.role ?? item.name ?? item.type ?? t('Subagente')}</span><State item={item} pc={pc} />{onPick ? <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden /> : null}</span>
        {text ? <span className={cn('text-muted [overflow-wrap:anywhere]', compact ? 'text-xs' : 'text-sm', onPick ? 'line-clamp-2' : 'whitespace-pre-wrap')}>{text}</span> : null}
        <span className="flex flex-wrap gap-x-2 text-xs text-muted">{item.model ? <span>{modelLabel(item.model)}</span> : null}{'actions' in item && item.actions ? <span>{t('{{count}} ações', { count: item.actions })}</span> : null}</span>
      </>
      return <li key={item.id ?? index} className="min-w-0">{onPick
        ? <button type="button" onClick={() => onPick({ id: item.id })} className={cn(look, 'w-full text-left transition-colors hover:border-line-strong hover:bg-surface-2')}>{body}</button>
        : <div className={look}>{body}</div>}</li>
    })}</ul>
  )
}

/** Pergunta as tarefas e devolve o pedido pronto: um subagente para cada linha, ao mesmo tempo. */
export async function askForAgents(send: (text: string) => Promise<unknown>) {
  const said = await textDialog({ title: tr('Dividir entre subagentes'), label: tr('Uma tarefa por linha'), hint: tr('Cada linha vira um subagente, e eles trabalham ao mesmo tempo. Se a IA estiver ocupada, o pedido espera na fila.'), placeholder: tr('Revisar os testes do carrinho'), multiline: true, confirm: tr('Criar subagentes') })
  const tasks = said?.split('\n').map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean) ?? []
  if (!tasks.length) return
  await send(tr('Divida o trabalho abaixo entre subagentes: um subagente para cada tarefa, todos ao mesmo tempo. Se duas tarefas mexerem nos mesmos arquivos, faça uma depois da outra. Espere todos terminarem antes de encerrar, confira o resultado de cada um e diga, por tarefa, o que foi feito e o que faltou.') + '\n\n' + tasks.map((task, index) => index + 1 + '. ' + task).join('\n'))
}

/** Os subagentes da conversa, com o que cada um faz agora; um toque abre a conversa inteira dele, ao vivo. */
export function Agents({ pc, device, session, running, known, pick, onPick, onAsk }: { pc: string; device: Device; session: string; running: boolean; /** O que a própria conversa conta, para os agentes que não guardam a conversa de cada um. */ known: Subagent[]; pick: AgentPick; onPick(pick: AgentPick): void; onAsk?(): void }) {
  const t = useT()
  const path = 'sessions/' + encodeURIComponent(session)
  const { data, isPending } = useQuery({
    queryKey: ['subagents', pc, session], retry: false, staleTime: 1000,
    queryFn: ({ signal }) => request<{ known?: boolean; items?: Line[] }>(device, path + '?agents=1', undefined, { signal }),
    refetchInterval: query => running || query.state.data?.items?.some(isBusy) ? 2500 : false,
  })
  // Uma máquina que ainda não atualizou responde com a conversa, sem a lista.
  const items = data?.known ? data.items ?? [] : undefined
  const open = pick && (pick.id ?? items?.find(item => item.tool === pick.tool)?.id)
  if (open) return <Talk key={open} pc={pc} device={device} path={path} session={session} id={open} onBack={() => onPick(null)} />
  if (isPending) return <div className="p-4"><Skeletons /></div>
  const list: (Line | Subagent)[] = items?.length ? items : known
  const ask = onAsk ? <Button size="sm" variant={list.length ? 'outline' : 'primary'} icon={Split} onClick={onAsk}>{t('Dividir entre subagentes')}</Button> : null
  if (!list.length) return <Empty icon={Bot} title={t('Nenhum subagente')} action={ask}>{t('Quando o agente dividir o trabalho, cada subagente aparece aqui com o seu estado.')}</Empty>
  const busy = list.filter(isBusy).length
  return (
    <div className="grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted">{busy ? t('{{busy}} de {{total}} trabalhando', { busy, total: list.length }) : t('{{count}} subagentes', { count: list.length })}</p>{ask}</div>
      <AgentRows pc={pc} items={list} onPick={items?.length ? onPick : undefined} />
      {data?.known ? null : <p className="text-xs text-muted">{t('Só o Claude Code guarda a conversa de cada subagente. Aqui aparece o que a conversa principal conta deles.')}</p>}
    </div>
  )
}

function Talk({ pc, device, path, session, id, onBack }: { pc: string; device: Device; path: string; session: string; id: string; onBack(): void }) {
  const t = useT()
  const { data, error, refetch } = useQuery({
    queryKey: ['subagents', pc, session, id], retry: false, staleTime: 1000,
    queryFn: ({ signal }) => request<{ agent: Line; messages: Message[]; cut?: boolean }>(device, path + '?agent=' + encodeURIComponent(id), undefined, { signal }),
    refetchInterval: query => query.state.data && isBusy(query.state.data.agent) ? 2000 : false,
  })
  const { items, children } = useMemo(() => buildTimeline(data?.messages ?? []), [data])
  const agent = data?.agent, first = data?.messages[0]
  return (
    <section aria-label={agent?.role ?? t('Subagente')} className="grid min-w-0 content-start">
      <div className="sticky top-0 z-1 flex min-w-0 items-center gap-1 border-b bg-bg px-2 py-1.5"><IconButton icon={ArrowLeft} label={t('Todos os subagentes')} onClick={onBack} />
        <span className="grid min-w-0"><strong className="truncate font-medium">{agent?.role ?? t('Subagente')}</strong>{agent?.model ? <span className="truncate text-xs text-muted">{modelLabel(agent.model)}</span> : null}</span>{agent ? <State item={agent} pc={pc} /> : null}</div>
      {!data ? error ? <Empty icon={Bot} title={t('Não foi possível abrir o subagente')} action={<Button onClick={() => void refetch()}>{t('Tentar de novo')}</Button>}>{errorText(error)}</Empty> : <div className="p-4"><Skeletons /></div> : (
        <div className="grid min-w-0 gap-4 p-4" role="log" aria-label={t('O que o subagente fez')}>
          {items.map(item => item.kind === 'day' ? null
            : item.kind === 'tools' ? <ToolGroup key={item.key} messages={item.messages} nested={children} pc={pc} device={device} live={isBusy(data.agent)} />
            : item.message.role === 'user' ? <div key={item.key} className="grid gap-1 rounded-xl border bg-side px-3.5 py-2.5 text-sm"><span className="text-xs font-medium text-muted">{item.message === first ? t('O que foi pedido a ele') : t('Mensagem')}</span><p className="max-h-60 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0}>{item.message.text}</p>{item.message === first && data.cut ? <span className="text-xs text-muted">{t('Parte do meio não aparece aqui, porque a conversa dele é longa.')}</span> : null}</div>
            : <div key={item.key} className="min-w-0"><Markdown text={item.message.text} /></div>)}
        </div>
      )}
    </section>
  )
}
