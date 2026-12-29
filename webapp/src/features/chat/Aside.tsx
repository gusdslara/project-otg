import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUp, CircleAlert, CornerDownLeft, LoaderCircle, MessageCircleQuestionMark, Plus, Reply, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Aside } from '../../../../shared/slash'
import { Empty, Skeletons, Textarea } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { attempt } from '@/features/shell/feedback'
import { errorText, request } from '@/lib/api'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { when } from '@/lib/time'
import { keys } from '@/live/live'
import { CopyButton } from './CodeBlock'
import { Markdown } from './Markdown'

export const putAside = (list: Aside[] | undefined, item: Aside): Aside[] => {
  const at = list?.findIndex(row => row.id === item.id) ?? -1
  return !list ? [item] : at < 0 ? [...list, item] : list.with(at, item)
}

/** As perguntas à parte desta conversa. known false: a máquina ainda não tem isto. */
export function useAsides(device: Device, session: string, enabled: boolean) {
  const { data, isPending } = useQuery({
    queryKey: keys.asides(device.id, session), enabled, retry: false, staleTime: 30_000,
    queryFn: async ({ signal }) => { const { items } = await request<{ items?: Aside[] }>(device, 'sessions/' + encodeURIComponent(session) + '?asides=1', undefined, { signal }); return Array.isArray(items) ? items : null },
    // Os eventos trazem a resposta; isto cobre a conexão que caiu enquanto ela vinha.
    refetchInterval: query => query.state.data?.some(item => item.state === 'asking') ? 4000 : false,
  })
  return { items: data ?? [], pending: isPending && enabled, known: data !== null }
}

/** Perguntar a qualquer hora, também com a IA trabalhando: a resposta vem de quem conhece a conversa, e nada disto entra nela. */
export function AsideDialog({ device, session, items, pending, known, first, onUse, onClose }: {
  device: Device; session: string; items: Aside[]; pending: boolean; known: boolean; /** Veio de /btw: já escrito. */ first?: string; onUse(text: string): void; onClose(): void
}) {
  const t = useT(), queries = useQueryClient(), key = keys.asides(device.id, session)
  const [text, setText] = useState(first ?? ''), [error, setError] = useState(''), [sending, setSending] = useState(false)
  /** A conversa à parte que a próxima pergunta continua; null começa outra. */
  const [thread, setThread] = useState<string | null | undefined>(undefined)
  const last = items.at(-1), current = thread === undefined ? last?.thread ?? null : thread, following = current ? items.findLast(item => item.thread === current) : undefined
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [items.length, last?.state])
  const ask = async () => {
    const question = text.trim()
    if (!question || sending) return
    setSending(true); setError(''); setText('')
    try {
      const { aside } = await request<{ aside: Aside }>(device, 'session', { session, action: 'ask', question, ...(following ? { after: following.id } : {}) })
      queries.setQueryData<Aside[] | null>(key, list => list?.some(item => item.id === aside.id) ? list : putAside(list ?? undefined, aside))
      setThread(aside.thread)
    } catch (failure) { setText(question); setError(errorText(failure)) } finally { setSending(false) }
  }
  const forget = (id: string) => void attempt(async () => {
    await request(device, 'session', { session, action: 'forget-asides', thread: id })
    queries.setQueryData<Aside[] | null>(key, list => list && list.filter(item => item.thread !== id))
    setThread(undefined)
  })
  const threads = [...new Set(items.map(item => item.thread))].map(id => [id, items.filter(item => item.thread === id)] as const)
  return (
    <Dialog title={t('Perguntar à parte')} description={t('A IA responde com o que já sabe desta conversa. O trabalho não para, e nada daqui entra nela.')} onClose={onClose} className="sm:h-[min(80dvh,44rem)] sm:max-w-xl"
      footer={known ? <form className="grid w-full gap-2" onSubmit={event => { event.preventDefault(); void ask() }}>
        {error ? <p role="alert" className="flex items-start gap-2 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{heard(error)}</p> : null}
        {following ? <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted"><Reply className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate">{t('Continua: {{question}}', { question: following.question })}</span>
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setThread(null)}>{t('Outra pergunta')}</Button></p> : null}
        <div className="flex items-end gap-2"><Textarea autoFocus rows={2} maxLength={4000} value={text} aria-label={t('Pergunta')} placeholder={t('Por que você escolheu este caminho?')} className="max-h-40 flex-1 resize-none" onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask() } }} />
          <IconButton type="submit" icon={ArrowUp} variant="primary" className="rounded-xl" label={t('Perguntar')} busy={sending} disabled={!text.trim()} /></div>
      </form> : undefined}>
      {!known ? <p className="text-sm text-muted">{t('Atualize o OTG desta máquina para usar.')}</p> : pending ? <Skeletons /> : !items.length ? <Empty icon={MessageCircleQuestionMark} title={t('Nenhuma pergunta ainda')}>{t('Tire uma dúvida sem interromper: o que ela está fazendo, por que escolheu assim, o que falta.')}</Empty>
        : <div className="grid gap-5">{threads.map(([id, list]) => (
          <section key={id} aria-label={list[0]!.question} className="grid gap-3 border-b pb-4 last:border-b-0 last:pb-0">
            {list.map(item => <div key={item.id} className="grid min-w-0 gap-2">
              <p className="ml-auto max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-user px-3.5 py-2 text-sm [overflow-wrap:anywhere]">{item.question}</p>
              {item.state === 'asking' ? <p role="status" className="flex items-center gap-2 text-sm text-muted"><LoaderCircle className="size-4 animate-spin text-busy" aria-hidden />{t('Respondendo…')}</p>
                : item.state === 'error' ? <p className="flex items-start gap-2 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{heard(item.reason ?? '')}</p>
                : <div className="min-w-0 text-sm"><Markdown text={item.answer ?? ''} />{item.reason ? <p className="mt-1 text-xs text-warn">{heard(item.reason)}</p> : null}</div>}
              {item.state === 'done' ? <div className="flex flex-wrap items-center gap-1 text-xs text-muted"><time className="mr-1 max-sm:hidden">{when(item.endedAt ?? item.at)}</time>
                <Button size="sm" variant="ghost" icon={CornerDownLeft} onClick={() => onUse(t('Sobre a pergunta “{{question}}”, você respondeu: {{answer}}', { question: item.question, answer: item.answer ?? '' }) + '\n\n')}>{t('Levar para a conversa')}</Button>
                <CopyButton text={item.answer ?? ''} label={t('Copiar resposta')} /></div> : null}
            </div>)}
            {list.some(item => item.state === 'asking') ? null : <div className="flex flex-wrap gap-1">{id === current ? null : <Button size="sm" variant="ghost" icon={Reply} onClick={() => setThread(id)}>{t('Continuar esta')}</Button>}
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => forget(id)}>{t('Apagar')}</Button></div>}
          </section>
        ))}<div ref={end} /></div>}
    </Dialog>
  )
}
