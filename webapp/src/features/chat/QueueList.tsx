import { ArrowUp, Check, CirclePause, GitFork, Pencil, Play, SendHorizontal, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button, IconButton } from '@/components/ui/button'
import { Textarea } from '@/components/ui/basics'
import { attempt } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { Device, QueueItem, Session, SessionDetail } from '@/lib/types'
import { keys } from '@/live/live'
import { Attachments } from './AttachmentView'
import { changeQueue, type QueueChange } from './queue'

export function QueueList({ pc, device, session, items, stopped, runOf, onBranch }: { /** Tira o pedido da fila e o abre em outra conversa, ligada a esta. */ onBranch?(item: QueueItem): Promise<unknown>; pc: string; device: Device; session: string; items: QueueItem[]; /** Ninguém trabalha: a fila só anda quando a pessoa manda. */ stopped?: boolean; /** O modelo da mensagem, quando não é o da resposta em andamento. */ runOf?(item: QueueItem): string | undefined }) {
  const t = useT()
  const queries = useQueryClient()
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [sending, setSending] = useState<string | null>(null)
  const [branching, setBranching] = useState<string | null>(null)
  /** Solta a fila parada, ou manda uma das mensagens antes de tudo, também com a IA trabalhando. */
  const release = (id?: string) => {
    setSending(id ?? 'all')
    void attempt(async () => {
      const key = keys.session(pc, session)
      const result = await request<{ queue?: QueueItem[]; session?: Session }>(device, 'queue', { session, action: id ? 'send' : 'continue', ...(id ? { id } : {}) })
      if (result.queue) queries.setQueryData<SessionDetail>(key, d => d && { ...d, queue: result.queue!, ...(result.session ? { session: { ...d.session, ...result.session } } : {}) })
      await queries.invalidateQueries({ queryKey: key })
    }).finally(() => setSending(null))
  }
  const apply = (change: QueueChange) => attempt(async () => {
    const key = keys.session(pc, session)
    queries.setQueryData<SessionDetail>(key, d => d && { ...d, queue: changeQueue(d.queue, change) })
    try {
      const result = await request<{ queue?: QueueItem[] }>(device, 'queue', { session, ...change })
      if (result.queue) queries.setQueryData<SessionDetail>(key, d => d && { ...d, queue: result.queue! })
    } catch (error) { void queries.invalidateQueries({ queryKey: key }); throw error }
  })
  return (
    <section aria-label={t('Fila de mensagens')} className="rounded-xl border bg-side">
      <div className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-1 border-b py-1 pl-3 pr-1.5">
        <h2 className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-muted">{stopped ? <CirclePause className="size-3.5 shrink-0 text-warn" aria-hidden /> : null}<span>{stopped ? t('Fila parada: {{count}} mensagens', { count: items.length }) : t('{{count}} mensagens na fila', { count: items.length })}</span></h2>
        {stopped ? <Button size="sm" variant="primary" icon={Play} busy={sending === 'all'} disabled={sending !== null && sending !== 'all'} onClick={() => release()}>{t('Continuar a fila')}</Button> : null}
      </div>
      <ol className="max-h-56 overflow-y-auto p-1">{items.map((item, index) => { const run = runOf?.(item); return editing?.id === item.id ? (
        <li key={item.id}><form className="flex items-end gap-1 p-1" onSubmit={event => { event.preventDefault(); if (editing.text.trim()) { void apply({ action: 'edit', id: item.id, text: editing.text.trim() }); setEditing(null) } }}>
          <Textarea rows={2} autoFocus aria-label={t('Editar mensagem da fila')} value={editing.text} onChange={event => setEditing({ id: item.id, text: event.target.value })} onKeyDown={event => { if (event.key === 'Escape') setEditing(null) }} />
          <IconButton type="submit" icon={Check} variant="primary" label={t('Salvar')} /><IconButton icon={X} label={t('Cancelar')} onClick={() => setEditing(null)} /></form></li>
      ) : (
        <li key={item.id} className="flex flex-wrap items-center gap-x-0.5 rounded-lg pl-2 hover:bg-surface-2">
          <span className="min-w-0 flex-1 basis-56 text-sm max-sm:pt-1.5"><span className="block truncate">{item.text}</span>{item.attachments?.length ? <Attachments items={item.attachments} device={device} label={t('Anexos')} className="py-1" /> : null}{run ? <span className="block truncate text-xs text-muted">{run}</span> : null}</span>
          {/* Numa largura pequena os botões descem inteiros para a linha de baixo, e o texto fica com a largura toda. */}
          <span className="ml-auto flex shrink-0 items-center gap-0.5 max-sm:py-1.5">
          <Button size="sm" variant="outline" icon={SendHorizontal} busy={sending === item.id} disabled={sending !== null} aria-label={t('Enviar agora: {{text}}', { text: item.text })} title={stopped ? undefined : t('Interrompe o que a IA está fazendo e manda esta mensagem')} onClick={() => release(item.id)}>{t('Enviar agora')}</Button>
          {onBranch && !item.attachments?.length && !item.text.startsWith('/') ? <IconButton icon={GitFork} label={t('Abrir em uma sub-sessão')} disabled={branching !== null} onClick={() => { setBranching(item.id); void onBranch(item).finally(() => setBranching(null)) }} /> : null}
          {index ? <IconButton icon={ArrowUp} label={t('Subir na fila')} onClick={() => void apply({ action: 'move', id: item.id, before: items[index - 1]!.id })} /> : null}
          <IconButton icon={Pencil} label={t('Editar mensagem')} onClick={() => setEditing({ id: item.id, text: item.text })} />
          <IconButton icon={Trash2} label={t('Tirar da fila')} onClick={() => void apply({ action: 'remove', id: item.id })} /></span>
        </li>
      ) })}</ol>
    </section>
  )
}
