import { Copy, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Origin } from '@/components/Origin'
import { Badge, Hint, Input, Tabs, Toggle, type Tone } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { copy } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import { Output } from '@/features/tasks/Output'
import { said } from '@/lib/api'
import { msg, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { Trouble, Waiting } from '@/features/machines/state'
import type { CloudEvent } from '../../../../shared/cloud'
import { useProviderLog } from './data'

const actions: Record<string, string> = { start: msg('Ligar'), stop: msg('Parar'), restart: msg('Reiniciar') }
const results: Record<CloudEvent['result'], { label: string; tone: Tone }> = { ok: { label: msg('Feito'), tone: 'done' }, failed: { label: msg('Falhou'), tone: 'error' }, running: { label: msg('Em curso'), tone: 'busy' }, unknown: { label: msg('Sem confirmação'), tone: 'idle' } }

/** O que o provedor guarda desta máquina, também com ela parada: o console e as ações de lá, junto das que o OTG pediu. */
export function ProviderLog({ pc }: { pc: string }) {
  const t = useT(), { data, error, refetch, isFetching } = useProviderLog(pc)
  const [chosen, setTab] = useState<'console' | 'acoes'>(), [wrap, setWrap] = useState(true), [term, setTerm] = useState('')
  const text = data && 'text' in data.console ? data.console : undefined, tab = chosen ?? (data && !text ? 'acoes' : 'console')
  const wanted = term.trim().toLocaleLowerCase()
  const shown = useMemo(() => !text ? '' : !wanted ? text.text : text.text.split('\n').filter(line => line.toLocaleLowerCase().includes(wanted)).join('\n'), [text, wanted])
  return (
    <Sheet title={t('Log do provedor')} origin={<Origin pc={pc} />} footer={data ? <>
      <Button icon={RefreshCw} busy={isFetching} disabled={isFetching} onClick={() => void refetch()}>{t('Ler de novo')}</Button>
      {tab === 'console' && shown ? <Button icon={Copy} onClick={() => void copy(shown)}>{t('Copiar')}</Button> : null}
    </> : null}>
      {!data ? error ? <Trouble error={error} pc={pc} what={t('Não deu para ler o log do provedor.')} retry={refetch} /> : <Waiting count={1} className="h-72" /> : <>
        <Tabs<'console' | 'acoes'> label={t('Log do provedor')} value={tab} onChange={setTab} items={[{ id: 'console', label: t('Console') }, { id: 'acoes', label: t('Ações') }]} />
        {tab === 'acoes' ? <Events events={data.events} /> : !text ? <Hint role="status">{'missing' in data.console ? said(data.console.missing) : ''}</Hint> : <>
          <div className="grid gap-1"><Input type="search" value={term} onChange={event => setTerm(event.target.value)} aria-label={t('Buscar nos logs')} placeholder={t('Buscar nos logs')} /><Toggle label={t('Quebrar linha')} checked={wrap} onChange={setWrap} /></div>
          {shown ? <Output stamp={shown} wrap={wrap} className="max-h-[60dvh]">{shown}</Output> : <Hint role="status">{wanted ? t('Nenhuma linha com esse texto.') : t('Sem saída até agora.')}</Hint>}
          <div className="grid gap-0.5 text-xs text-muted">{text.at ? <p>{t('Gravado pelo provedor {{when}}.', { when: when(text.at) })}</p> : null}{text.kept ? <p>{t('Cópia guardada antes de a máquina parar. Some depois de 7 dias.')}</p> : null}{text.cut ? <p>{t('Só o fim: o console passa de 256 KB.')}</p> : null}</div>
        </>}
      </>}
    </Sheet>
  )
}
function Events({ events }: { events: CloudEvent[] }) {
  const t = useT()
  if (!events.length) return <Hint role="status">{t('Nenhuma ação registrada.')}</Hint>
  return <ul className="divide-y border-y text-sm">{events.map((event, index) => { const known = actions[event.action], result = results[event.result]; return (
    <li key={event.at + event.action + index} className="grid gap-0.5 py-2.5"><div className="flex items-center gap-2"><span className={known ? 'min-w-0 flex-1 font-medium' : 'min-w-0 flex-1 font-mono text-[0.8rem] [overflow-wrap:anywhere]'}>{known ? t(known) : event.action}</span><Badge tone={result.tone}>{t(result.label)}</Badge></div>
      <p className="text-[0.8rem] text-muted">{[when(event.at), event.by && t(event.by)].filter(Boolean).join(' · ')}</p>{event.what ? <p className="text-[0.82rem]">{said(event.what)}</p> : null}</li>
  ) })}</ul>
}
