import { ChevronRight, MessagesSquare, Plus, Search } from 'lucide-react'
import { useDeferredValue, useMemo } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Badge, Empty, Hint, Input, Mono, PageHead, Select, Skeletons, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { chatPath } from '@/features/shell/nav'
import { useSessionSearch } from '@/features/shell/Palette'
import { Page, PcFilter } from '@/features/shell/Shell'
import { agentNames, busy } from '@/lib/agents'
import { createStore, useStore } from '@/lib/store'
import { when } from '@/lib/time'
import { cn, plural } from '@/lib/utils'
import { useFleet, type Row } from '@/live/hooks'
import { newSession } from './NewSession'
import { SessionRow } from './SessionRow'

// Fora do componente: voltar de uma conversa encontra os mesmos grupos abertos e a mesma rolagem.
const groupOpen = createStore(new Map<string, boolean>())
const groupLimit = createStore(new Map<string, number>())

export function SessionsPage() {
  const fleet = useFleet()
  const [params, setParams] = useSearchParams()
  const term = params.get('busca') ?? ''
  const agent = params.get('agente') ?? 'all'
  const show = params.get('ver') ?? 'ativas'
  const set = (key: string, value: string) => setParams(current => { const next = new URLSearchParams(current); if (value) next.set(key, value); else next.delete(key); return next }, { replace: true })
  const deferred = useDeferredValue(term.trim())
  const search = useSessionSearch(deferred)
  const opened = useStore(groupOpen)
  const limits = useStore(groupLimit)
  const names = useMemo(() => new Map(fleet.projects.map(p => [p.pc + '/' + p.id, p.name])), [fleet.projects])
  const nameOf = (row: { pc: string; project: string }) => names.get(row.pc + '/' + row.project) ?? row.project
  const waiting = new Set(fleet.pending.map(p => p.pc + '/' + p.session))
  const isWaiting = (row: Row) => waiting.has(row.pc + '/' + row.id) || row.status === 'aguardando'

  const wanted = term.trim().toLocaleLowerCase()
  const rows = fleet.sessions.filter(row => (agent === 'all' || row.agent === agent) && Boolean(row.archived) === (show === 'arquivadas')
    && (!wanted || (row.title + ' ' + nameOf(row) + ' ' + (agentNames[row.agent] ?? '')).toLocaleLowerCase().includes(wanted)))
  const pinned = rows.filter(row => row.pinned)
  const groups = new Map<string, Row[]>()
  for (const row of rows) if (!row.pinned) { const key = row.pc + '/' + row.project; const list = groups.get(key); if (list) list.push(row); else groups.set(key, [row]) }
  const listed = new Set(rows.map(row => row.pc + row.id))
  const elsewhere = (search.data ?? []).filter(hit => !listed.has(hit.pc + hit.session) && (agent === 'all' || hit.agent === agent))
  const agents = [...new Set(fleet.sessions.map(s => s.agent))]
  const total = fleet.sessions.length + fleet.hidden

  return (
    <Page width="max-w-4xl">
      <PageHead title="Sessões" subtitle={fleet.loading && !total ? 'Carregando…' : plural(total, 'conversa', 'conversas') + ' em ' + plural(fleet.devices.length - fleet.offline.size, 'PC online', 'PCs online')}>
        <div className="lg:hidden"><PcFilter fleet={fleet} /></div>
        <Button variant="primary" icon={Plus} className="max-lg:hidden" onClick={() => newSession()}>Nova sessão</Button>
      </PageHead>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <label className="relative"><span className="sr-only">Buscar sessão ou projeto</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" className="pl-9" placeholder="Buscar sessão ou projeto" value={term} onChange={event => set('busca', event.target.value)} /></label>
        <Tabs label="Agente" value={agent} onChange={value => set('agente', value === 'all' ? '' : value)} items={[{ id: 'all', label: 'Todas' }, ...agents.map(id => ({ id: String(id), label: agentNames[id] ?? id }))]} />
        <Select aria-label="Mostrar" value={show} onChange={event => set('ver', event.target.value === 'ativas' ? '' : event.target.value)}><option value="ativas">Ativas</option><option value="arquivadas">Arquivadas</option></Select>
      </div>
      {fleet.loading && !rows.length ? <Skeletons count={6} className="h-14" /> : null}
      {pinned.length ? <section aria-label="Fixadas" className="grid gap-1"><h2 className="px-1">Fixadas</h2><div>{pinned.map(row => <SessionRow key={row.pc + row.id} row={row} waiting={isWaiting(row)} showPc={fleet.devices.length > 1} />)}</div></section> : null}
      <div className="grid gap-2">
        {[...groups].map(([key, list], index) => {
          const score = (row: Row) => isWaiting(row) ? 2 : busy(row) ? 1 : 0
          list.sort((a, b) => score(b) - score(a) || Number(b.updated ?? 0) - Number(a.updated ?? 0))
          const open = Boolean(wanted) || (opened.get(key) ?? (index < 3 || list.some(row => score(row) > 0)))
          const limit = limits.get(key) ?? 5
          const attention = list.filter(isWaiting).length
          const working = list.filter(row => busy(row) && !isWaiting(row)).length
          return (
            <section key={key} aria-label={nameOf(list[0]!)} className="border-b pb-2 last:border-0">
              <button type="button" aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left" onClick={() => groupOpen.set(map => new Map(map).set(key, !open))}>
                <ChevronRight className={cn('size-4 text-muted transition-transform', open && 'rotate-90')} aria-hidden />
                <span className="min-w-0 truncate font-semibold">{nameOf(list[0]!)}</span>{fleet.devices.length > 1 ? <Mono className="shrink-0">{list[0]!.pcName}</Mono> : null}
                <span className="ml-auto flex items-center gap-1.5">{attention ? <Badge tone="warn">{attention}</Badge> : null}{working ? <Badge tone="busy">{working}</Badge> : null}<Mono>{list.length}</Mono></span>
              </button>
              {open ? <div>{list.slice(0, limit).map(row => <SessionRow key={row.pc + row.id} row={row} waiting={isWaiting(row)} />)}
                {list.length > limit ? <Button variant="link" size="sm" className="ml-3" onClick={() => groupLimit.set(map => new Map(map).set(key, limit + 10))}>Mostrar mais {Math.min(10, list.length - limit)}</Button> : null}</div> : null}
            </section>
          )
        })}
      </div>
      {deferred.length >= 2 && elsewhere.length ? (
        <section aria-label="Em todo o histórico" className="grid gap-1"><h2 className="px-1">Em todo o histórico</h2>
          {elsewhere.slice(0, 50).map(hit => (
            <Link key={hit.pc + hit.session} to={chatPath(hit.pc, hit.session)} className="grid min-h-14 content-center rounded-lg px-3 py-1.5 hover:bg-surface-2">
              <span className="truncate font-medium">{hit.title}</span><span className="truncate text-sm text-muted">{[nameOf(hit), hit.at ? when(hit.at) : '', hit.snippet].filter(Boolean).join(' · ')}</span>
            </Link>
          ))}
        </section>
      ) : null}
      {!rows.length && !fleet.loading && !elsewhere.length ? (
        <Empty icon={MessagesSquare} title={wanted ? (search.isFetching ? 'Procurando no histórico…' : 'Nada encontrado') : show === 'arquivadas' ? 'Nada arquivado' : 'Nenhuma sessão ainda'} action={wanted || show === 'arquivadas' ? null : <Button variant="primary" icon={Plus} onClick={() => newSession()}>Nova sessão</Button>}>
          {wanted ? 'Nenhuma conversa com “' + term.trim() + '”.' : 'As conversas dos seus PCs aparecem aqui.'}
        </Empty>
      ) : null}
      {fleet.hidden > 0 && !wanted ? <Hint className="text-center">Mostrando as {fleet.sessions.length} mais recentes de {total}. Busque para encontrar as outras {fleet.hidden}.</Hint> : null}
    </Page>
  )
}
