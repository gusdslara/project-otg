import { Check, ChevronDown, CircleCheck, ScanSearch, SquareKanban, Wrench } from 'lucide-react'
import { use, useState } from 'react'
import type { Finding, Review } from '../../../../shared/slash'
import { CardLink } from '@/components/CardLink'
import { Badge, type Tone } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { msg, useT } from '@/lib/i18n'
import type { Message } from '@/lib/types'
import { cn } from '@/lib/utils'
import { draftOf, placeOf, reviewCards, Talk } from './makeCards'

const severities: Record<NonNullable<Finding['severity']>, { label: string; tone: Tone }> = { important: { label: msg('Importante'), tone: 'error' }, pre_existing: { label: msg('Já existia'), tone: 'idle' }, nit: { label: msg('Detalhe'), tone: 'idle' } }
const outcomes: Record<NonNullable<Finding['outcome']>, string> = { fixed: msg('Corrigido'), skipped: msg('Deixado de lado'), no_change_needed: msg('Não precisa mudar') }

/** O que uma revisão achou, com o caminho para virar card ou correção. */
export function ReviewCard({ message, review }: { message: Message; review: Review }) {
  const t = useT(), talk = use(Talk), { findings } = review
  const [picked, setPicked] = useState<Set<number>>(() => new Set())
  const open = findings.map((item, at) => ({ item, at })).filter(({ item }) => !item.card && item.outcome !== 'fixed' && item.outcome !== 'no_change_needed')
  const chosen = open.filter(({ at }) => !picked.size || picked.has(at)), some = picked.size > 0
  const toggle = (at: number) => setPicked(set => { const next = new Set(set); if (!next.delete(at)) next.add(at); return next })
  const fix = () => talk?.write?.(t('Corrija estes problemas que a revisão achou, um de cada vez, com um teste para cada um:') + '\n' + chosen.map(({ item }) => '- ' + [placeOf(item), item.title].filter(Boolean).join(': ')).join('\n'))
  return (
    <section aria-label={t('Resultado da revisão')} className="min-w-0 overflow-hidden rounded-xl border bg-surface">
      <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b bg-side px-3.5 py-2.5"><ScanSearch className="size-4 shrink-0 text-accent" aria-hidden /><h3 className="text-sm font-semibold">{t('Revisão')}</h3>
        <span className="text-sm text-muted">{findings.length ? t('{{count}} problemas achados', { count: findings.length }) : t('Nenhum problema achado')}</span></header>
      {findings.length ? <ul>{findings.map((item, at) => {
        const selectable = Boolean(talk?.cards || talk?.write) && open.some(row => row.at === at), severity = item.severity && severities[item.severity]
        return (
          <li key={at} className="flex items-start gap-1 border-b px-2 py-1.5 last:border-b-0">
            {selectable ? <label className="grid size-9 shrink-0 cursor-pointer place-items-center pointer-coarse:size-11"><input type="checkbox" className="size-4 accent-accent" checked={picked.has(at)} onChange={() => toggle(at)} aria-label={t('Escolher “{{title}}”', { title: item.title })} /></label>
              : <span className="grid size-9 shrink-0 place-items-center text-done pointer-coarse:size-11">{item.card || item.outcome === 'fixed' ? <Check className="size-4" aria-hidden /> : null}</span>}
            <details className="group min-w-0 flex-1"><summary className="flex min-h-9 cursor-pointer items-start gap-2 py-1.5 pointer-coarse:min-h-11">
              <span className="grid min-w-0 flex-1 gap-0.5"><span className="text-sm font-medium [overflow-wrap:anywhere]">{item.title}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">{severity ? <Badge tone={severity.tone}>{t(severity.label)}</Badge> : null}{item.outcome ? <Badge tone={item.outcome === 'fixed' ? 'done' : 'idle'}>{t(outcomes[item.outcome])}</Badge> : null}
                  {placeOf(item) ? <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{placeOf(item)}</span> : null}{item.verdict === 'PLAUSIBLE' ? <span>{t('Provável, não confirmado')}</span> : null}</span></span>
              <ChevronDown className="mt-1 size-3.5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden /></summary>
              <div className="grid gap-2 pb-2 pr-2 text-sm text-muted [overflow-wrap:anywhere]">{item.detail ? <p>{item.detail}</p> : null}{item.scenario ? <p><span className="font-medium text-ink">{t('Como acontece')}:</span> {item.scenario}</p> : null}</div>
            </details>
            {item.card ? <CardLink card={{ ...item.card, title: item.title }} compact className="shrink-0" /> : null}
          </li>
        )
      })}</ul> : <p className="flex items-center gap-2 px-3.5 py-3 text-sm text-muted"><CircleCheck className="size-4 text-done" aria-hidden />{t('A revisão terminou sem apontar nada.')}</p>}
      {open.length && (talk?.cards || talk?.write) ? <footer className={cn('flex flex-wrap items-center gap-2 border-t px-3.5 py-2.5')}>
        {talk.cards ? <Button size="sm" variant="primary" icon={SquareKanban} onClick={() => void reviewCards(talk, message.sequence, chosen.map(({ item, at }) => draftOf(item, at)))}>{some ? t('Criar {{count}} cards', { count: chosen.length }) : t('Criar cards de todos')}</Button> : null}
        {talk.write ? <Button size="sm" icon={Wrench} onClick={fix}>{some ? t('Pedir correção dos escolhidos') : t('Pedir correção de todos')}</Button> : null}
      </footer> : null}
    </section>
  )
}
