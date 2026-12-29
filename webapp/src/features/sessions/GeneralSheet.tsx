import { MessagesSquare, Search } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Empty, Input, Skeletons } from '@/components/ui/basics'
import { Origin } from '@/components/Origin'
import { Button } from '@/components/ui/button'
import { chatPath, NewSessionIcon } from '@/features/shell/nav'
import { useSessionSearch } from '@/features/shell/Palette'
import { Sheet } from '@/features/shell/Sheet'
import { useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { useFleet } from '@/live/hooks'
import { GENERAL_PROJECT } from '@/live/live'
import { usePerson } from '@/live/machines'
import { newSession } from './NewSession'
import { SessionCard } from './SessionCard'
import { pendingBySession } from './view'

/** lado=gerais: o histórico das conversas sem projeto, de todas as máquinas, com busca também no texto delas. */
export default function GeneralSheet() {
  const t = useT()
  const fleet = useFleet(true)
  const person = usePerson()
  const [term, setTerm] = useState('')
  const deferred = useDeferredValue(term.trim())
  const search = useSessionSearch(deferred)
  const asked = useMemo(() => pendingBySession(fleet.pending), [fleet.pending])
  const every = fleet.sessions.filter(row => row.kind === 'general' && !row.archived)
  const wanted = term.trim().toLocaleLowerCase()
  const rows = every.filter(row => !wanted || (row.title + ' ' + row.pcName).toLocaleLowerCase().includes(wanted))
  // O que a busca achou no texto, ou numa conversa arquivada ou antiga demais para estar na lista.
  const listed = new Set(rows.map(row => row.pc + '/' + row.id))
  const hits = deferred.length >= 2 ? (search.data ?? []).filter(hit => hit.project === GENERAL_PROJECT && !listed.has(hit.pc + '/' + hit.session)) : []
  const start = person.may('sessions.general') && person.may('sessions.write')
  return (
    <Sheet title={t('Conversas gerais')} footer={start ? <Button variant="primary" icon={NewSessionIcon} onClick={() => newSession({ general: true })}>{t('Nova conversa geral')}</Button> : null}>
      {every.length ? <label className="relative"><span className="sr-only">{t('Buscar nas conversas gerais')}</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input type="search" className="pl-9" placeholder={t('Buscar nas conversas gerais')} value={term} onChange={event => setTerm(event.target.value)} /></label> : null}
      {rows.length ? <div className="grid gap-2">{rows.map(row => <SessionCard key={row.pc + row.id} row={row} asked={asked.get(row.pc + '/' + row.id)} offline={fleet.offline.has(row.pc)} />)}</div> : null}
      {hits.length ? <section aria-label={t('No texto das conversas')} className="grid gap-1"><h3 className="text-sm">{t('No texto das conversas')}</h3>
        {hits.slice(0, 50).map(hit => <div key={hit.pc + hit.session} className="relative grid min-h-14 content-center gap-0.5 rounded-lg px-3 py-1.5 hover:bg-surface-2">
          <Link to={chatPath(hit.pc, hit.session)} className="truncate font-medium after:absolute after:inset-0 after:rounded-lg">{hit.title}</Link><span className="truncate text-sm text-muted">{[hit.at ? when(hit.at) : '', hit.snippet].filter(Boolean).join(' · ')}</span><Origin pc={hit.pc} /></div>)}
      </section> : null}
      {rows.length || hits.length ? null : fleet.loading ? <Skeletons /> : wanted ? <Empty icon={MessagesSquare} title={search.isFetching ? t('Procurando no histórico…') : t('Nada encontrado')}>{t('Nenhuma conversa com “{{term}}”.', { term: term.trim() })}</Empty>
        : <Empty icon={MessagesSquare} title={t('Nenhuma conversa geral ainda')}>{t('Peça para instalar, verificar ou configurar algo direto numa máquina, sem escolher projeto.')}</Empty>}
    </Sheet>
  )
}
