import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, FoldVertical } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { ContextPart, SessionContext } from '../../../../shared/usage'
import { Textarea } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { said } from '@/lib/heard'
import type { Device } from '@/lib/types'
import { compact, percent } from '@/lib/format'
import { msg, tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { cn } from '@/lib/utils'

export type Compacting = 'now' | 'queued' | null

/** A cor segue a parte, e não o tamanho dela. A ordem é a da barra. */
const parts: Record<ContextPart['id'], { label: string; color: string }> = {
  messages: { label: msg('Conversa'), color: 'bg-part-1' },
  system: { label: msg('Instruções e ferramentas do agente'), color: 'bg-part-2' },
  mcp: { label: msg('Ferramentas MCP'), color: 'bg-part-3' },
  memory: { label: msg('Arquivos de memória'), color: 'bg-part-4' },
  skills: { label: msg('Skills e subagentes'), color: 'bg-part-5' },
}
const talk: Record<string, string> = { user: msg('O que você escreveu'), assistant: msg('Respostas da IA'), calls: msg('Pedidos de ferramentas'), results: msg('Resultados de ferramentas') }

/** Os maiores de uma parte. Na conversa, o que sobra são os avisos que o próprio agente põe nela. */
export function itemsOf(part: ContextPart): { name: string; tokens: number }[] {
  const items = part.items ?? []
  if (part.id !== 'messages' || !items.length) return items
  const rest = part.tokens - items.reduce((sum, item) => sum + item.tokens, 0)
  return [...items.map(item => ({ ...item, name: talk[item.name] ? tr(talk[item.name]!) : item.name })), ...(rest > 0 ? [{ name: tr('Avisos do agente e anexos'), tokens: rest }] : [])].sort((a, b) => b.tokens - a.tokens)
}
const share = (tokens: number, total: number) => { const value = total ? tokens / total * 100 : 0; return value > 0 && value < 1 ? '<1%' : percent(Math.round(value)) }

function Bar({ context }: { context: SessionContext }) {
  const t = useT(), { window, auto } = context
  const at = (tokens: number) => Math.min(100, tokens / window * 100) + '%'
  return (
    <div className="relative pb-1.5 pt-1.5" role="img" aria-label={context.parts.map(part => t(parts[part.id].label) + ' ' + share(part.tokens, window)).join(', ')}>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded bg-surface-2">
        {context.parts.map(part => <span key={part.id} title={t(parts[part.id].label) + ': ' + t('{{total}} tokens', { total: compact(part.tokens) })} className={cn('h-full min-w-0.5 transition-[width] last:rounded-r', parts[part.id].color)} style={{ width: at(part.tokens) }} />)}
      </div>
      {typeof auto === 'number' ? <span data-mark title={t('Compacta sozinho em {{total}} tokens', { total: compact(auto) })} className="absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full bg-ink ring-2 ring-surface" style={{ left: at(auto) }} /> : null}
    </div>
  )
}

const rowClass = 'grid grid-cols-[auto_minmax(0,1fr)_auto_2.75rem] items-center gap-x-2 text-[0.82rem]'
function Values({ tokens, window }: { tokens: number; window: number }) {
  return <><span className="font-mono text-xs">{compact(tokens)}</span><span className="text-right font-mono text-xs text-muted">{share(tokens, window)}</span></>
}
function Part({ part, window }: { part: ContextPart; window: number }) {
  const t = useT(), items = itemsOf(part), { label, color } = parts[part.id]
  const swatch = <span aria-hidden className={cn('size-2.5 rounded-[3px]', color)} />
  if (!items.length) return <li className={cn(rowClass, 'min-h-7')}>{swatch}<span>{t(label)}</span><Values tokens={part.tokens} window={window} /></li>
  return (
    <li><details className="group">
      <summary className={cn(rowClass, 'min-h-7 rounded-md hover:text-accent pointer-coarse:min-h-11')}>{swatch}<span className="flex min-w-0 items-center gap-1">{t(label)}<ChevronDown className="size-3.5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden /></span><Values tokens={part.tokens} window={window} /></summary>
      <ul className="mb-1.5 ml-1 grid gap-1 border-l pl-3.5 text-xs text-muted">{items.map(item => <li key={item.name} className="flex justify-between gap-3"><span className="min-w-0 truncate" title={item.name}>{item.name}</span><span className="shrink-0 font-mono">{compact(item.tokens)}</span></li>)}</ul>
    </details></li>
  )
}

/** Quando a conversa se compacta sozinha. Vale assim que é escolhido. */
function When({ context, choose, disabled }: { context: SessionContext; choose(at: SessionContext['chosen']): void; disabled: boolean }) {
  const t = useT(), name = useId(), { chosen, window } = context, { at, off } = context.can
  const [moving, setMoving] = useState<number | null>(null)
  if (!at) return null
  const kind = chosen === null ? 'default' : chosen === 'off' ? 'off' : 'at'
  // Oito décimos do espaço: cedo o bastante para a pessoa notar a diferença do padrão.
  const first = Math.min(at.max, Math.max(at.min, at.min + Math.round((window * 0.8 - at.min) / 5000) * 5000))
  const value = moving ?? (typeof chosen === 'number' ? Math.min(at.max, Math.max(at.min, chosen)) : first)
  const save = () => { if (moving !== null && moving !== chosen) choose(moving); setMoving(null) }
  const options = [{ id: 'default', label: t('Padrão'), pick: null }, { id: 'at', label: t('Escolher'), pick: first }, ...(off ? [{ id: 'off', label: t('Nunca'), pick: 'off' as const }] : [])]
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="mb-1.5 text-[0.82rem] font-medium">{t('Compactar sozinho')}</legend>
      <div className="flex gap-0.5 rounded-lg bg-surface-2 p-0.5">
        {options.map(option => <label key={option.id} className={cn('flex min-h-8 flex-1 cursor-pointer items-center justify-center rounded-md px-2 text-[0.82rem] text-muted has-focus-visible:outline-2 has-focus-visible:outline-accent pointer-coarse:min-h-11', kind === option.id && 'bg-surface font-medium text-ink shadow-xs', disabled && 'cursor-default')}>
          <input type="radio" name={name} className="sr-only" checked={kind === option.id} onChange={() => choose(option.pick)} />{option.label}</label>)}
      </div>
      {kind === 'at' ? <div className="grid gap-1">
        <input type="range" className="h-8 w-full accent-accent pointer-coarse:h-11" aria-label={t('Compactar quando chegar a')} aria-valuetext={t('{{total}} tokens', { total: compact(value) })} min={at.min} max={at.max} step={5000} value={value}
          onChange={event => setMoving(Number(event.target.value))} onPointerUp={save} onKeyUp={save} onBlur={save} />
        <p className="flex justify-between gap-3 text-xs text-muted"><span>{compact(at.min)}</span><strong className="font-medium text-ink">{t('em {{total}} tokens ({{share}})', { total: compact(value), share: share(value, window) })}</strong><span>{compact(at.max)}</span></p>
        {value <= context.total ? <p className="text-xs text-warn">{t('A conversa já passou deste ponto: ela compacta na próxima mensagem.')}</p> : null}
      </div> : <p className={cn('text-xs', kind === 'off' ? 'text-warn' : 'text-muted')}>{kind === 'off' ? t('Quando o espaço acabar, a IA para até você compactar.') : typeof context.auto === 'number' ? t('O agente decide: em {{total}} tokens ({{share}}).', { total: compact(context.auto), share: share(context.auto, window) }) : t('O agente decide quando.')}</p>}
    </fieldset>
  )
}

/** Do que o contexto é feito, e o que dá para fazer com ele. Só é buscado quando alguém abre; numa máquina antiga nada aparece. */
export function ContextPanel({ device, session, size, compacting, write }: { device: Device; session: string; /** O tamanho de agora: quando muda, conta de novo. */ size?: number; compacting: Compacting; write: boolean }) {
  const t = useT(), queries = useQueryClient(), key = ['session-context', device.id, session]
  const [keep, setKeep] = useState(''), [sending, setSending] = useState(false), [saving, setSaving] = useState(false)
  const { data, isPending } = useQuery({ queryKey: key, queryFn: ({ signal }) => request<Partial<SessionContext>>(device, 'sessions/' + encodeURIComponent(session) + '?context=1', undefined, { signal }), retry: false, staleTime: 5000 })
  // O id da conversa e a máquina vêm na chave; refazer a conta não apaga a que está na tela.
  useEffect(() => { void queries.invalidateQueries({ queryKey: ['session-context', device.id, session] }) }, [queries, device.id, session, size, compacting])
  if (isPending) return <p className="text-xs text-muted" role="status">{t('Contando o contexto…')}</p>
  if (!data?.can || !data.parts) return null
  const context = data as SessionContext, { can, window, total } = context
  const free = Math.max(0, window - total)
  const send = () => void attempt(async () => {
    setSending(true)
    try { await request(device, 'session', { session, action: 'compact', ...(keep.trim() ? { keep: keep.trim() } : {}) }); setKeep('') } finally { setSending(false) }
  })
  const choose = (at: SessionContext['chosen']) => void attempt(async () => {
    setSaving(true)
    try {
      await request(device, 'session', { session, action: 'compact-at', at })
      queries.setQueryData<SessionContext>(key, old => old && { ...old, chosen: at, auto: at ?? null })
      await queries.invalidateQueries({ queryKey: key })
    } finally { setSaving(false) }
  })
  return (
    <div className="grid gap-3.5">
      {context.known && window ? <section aria-label={t('Do que o contexto é feito')} className="grid gap-1.5">
        <Bar context={context} />
        <ul>{context.parts.map(part => <Part key={part.id} part={part} window={window} />)}
          <li className={cn(rowClass, 'min-h-7')}><span aria-hidden className="size-2.5 rounded-[3px] border border-control" /><span>{t('Livre')}</span><Values tokens={free} window={window} /></li></ul>
        {context.later ? <p className="text-xs text-muted">{t('Mais {{total}} tokens de ferramentas só entram se a IA precisar.', { total: compact(context.later) })}</p> : null}
      </section> : context.why ? <p className="text-xs text-muted">{said(context.why)}</p> : null}
      {can.why && !can.now ? <p className="border-t pt-3 text-xs text-muted">{said(can.why)}</p> : write ? <>
        <section className="grid gap-2 border-t pt-3">
          {can.keep ? <label className="grid gap-1 text-[0.82rem]"><span className="font-medium">{t('O que não pode ser esquecido')} <span className="font-normal text-muted">{t('(opcional)')}</span></span>
            <Textarea rows={2} maxLength={2000} value={keep} onChange={event => setKeep(event.target.value)} placeholder={t('Ex.: as decisões sobre o banco e o que falta testar')} className="text-sm" /></label> : null}
          <Button variant="primary" icon={FoldVertical} busy={sending || compacting === 'now'} disabled={!can.now || compacting === 'queued'} onClick={send}>{compacting === 'now' ? t('Compactando…') : compacting === 'queued' ? t('Na fila para compactar') : t('Compactar agora')}</Button>
          <p className="text-xs text-muted" role="status">{!can.now ? t('A conversa ainda não começou.') : compacting === 'queued' ? t('Compacta assim que a IA terminar o que está fazendo.') : t('A IA troca a conversa por um resumo e libera espaço. As mensagens continuam aqui.')}{context.compactedAt ? ' ' + t('Última vez: {{when}}.', { when: when(context.compactedAt) }) : ''}</p>
        </section>
        <div className="border-t pt-3">{can.why ? <p className="text-xs text-muted">{said(can.why)}</p> : <When context={context} choose={choose} disabled={saving} />}</div>
      </> : null}
    </div>
  )
}
