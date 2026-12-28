import { ArrowUp, Check, Pencil, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { IconButton } from '@/components/ui/button'
import { Textarea } from '@/components/ui/basics'
import { attempt } from '@/features/shell/feedback'
import { request } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { Device, QueueItem, SessionDetail } from '@/lib/types'
import { keys } from '@/live/live'
import { changeQueue, type QueueChange } from './queue'

export function QueueList({ pc, device, session, items, runOf }: { pc: string; device: Device; session: string; items: QueueItem[]; /** O modelo da mensagem, quando não é o da resposta em andamento. */ runOf?(item: QueueItem): string | undefined }) {
  const t = useT()
  const queries = useQueryClient()
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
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
      <h2 className="px-3 pt-2 text-xs font-medium text-muted">{t('{{count}} mensagens na fila', { count: items.length })}</h2>
      <ol className="max-h-56 overflow-y-auto p-1">{items.map((item, index) => { const run = runOf?.(item); return editing?.id === item.id ? (
        <li key={item.id}><form className="flex items-end gap-1 p-1" onSubmit={event => { event.preventDefault(); if (editing.text.trim()) { void apply({ action: 'edit', id: item.id, text: editing.text.trim() }); setEditing(null) } }}>
          <Textarea rows={2} autoFocus aria-label={t('Editar mensagem da fila')} value={editing.text} onChange={event => setEditing({ id: item.id, text: event.target.value })} onKeyDown={event => { if (event.key === 'Escape') setEditing(null) }} />
          <IconButton type="submit" icon={Check} variant="primary" label={t('Salvar')} /><IconButton icon={X} label={t('Cancelar')} onClick={() => setEditing(null)} /></form></li>
      ) : (
        <li key={item.id} className="flex items-center gap-0.5 rounded-lg pl-2 hover:bg-surface-2">
          <span className="min-w-0 flex-1 text-sm"><span className="block truncate">{item.text}{item.attachments?.length ? <span className="text-muted"> · {t('{{count}} anexos', { count: item.attachments.length })}</span> : null}</span>{run ? <span className="block truncate text-xs text-muted">{run}</span> : null}</span>
          {index ? <IconButton icon={ArrowUp} label={t('Subir na fila')} onClick={() => void apply({ action: 'move', id: item.id, before: items[index - 1]!.id })} /> : null}
          <IconButton icon={Pencil} label={t('Editar mensagem')} onClick={() => setEditing({ id: item.id, text: item.text })} />
          <IconButton icon={Trash2} label={t('Tirar da fila')} onClick={() => void apply({ action: 'remove', id: item.id })} />
        </li>
      ) })}</ol>
    </section>
  )
}
