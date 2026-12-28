import { ScrollText } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Problem } from '@/components/Problem'
import { Badge, Field, Hint, Section, Select, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { sheetLink } from '@/features/shell/sheets'
import type { AuditEntry } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { useMachines, usePerson } from '@/live/machines'
import { useAudit, useUsers, type AuditFilter } from './api'
import { actionLabel, results } from './labels'

/** Quem fez o quê, onde e com que resultado. O detalhe abre ao lado. */
export function AuditSection() {
  const t = useT()
  const location = useLocation()
  const people = usePerson().can('users.manage')
  const { machines } = useMachines()
  const users = useUsers()
  const [filter, setFilter] = useState<AuditFilter>({})
  const audit = useAudit(filter)
  const change = (part: AuditFilter) => setFilter(current => Object.fromEntries(Object.entries({ ...current, ...part }).filter(([, value]) => value)))
  const entries = audit.data?.pages.flatMap(page => page.items) ?? []
  return (
    <Section title={t('Registro')} icon={ScrollText}>
      <div role="group" aria-label={t('Filtrar o registro')} className="grid gap-3 sm:grid-cols-3">
        {people ? <Field label={t('Pessoa')}><Select value={filter.user ?? ''} onChange={event => change({ user: event.target.value })}><option value="">{t('Todas')}</option>{users.data?.items.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</Select></Field> : null}
        <Field label={t('Máquina')}><Select value={filter.machine ?? ''} onChange={event => change({ machine: event.target.value })}><option value="">{t('Todas')}</option>{machines.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)}</Select></Field>
        <Field label={t('Resultado')}><Select value={filter.result ?? ''} onChange={event => change({ result: event.target.value as AuditEntry['result'] })}><option value="">{t('Todos')}</option>{(Object.keys(results) as AuditEntry['result'][]).map(id => <option key={id} value={id}>{t(results[id].label)}</option>)}</Select></Field>
      </div>
      {audit.isLoading ? <Skeletons /> : audit.error ? <Problem error={audit.error} retry={audit.refetch} /> : entries.length ? <ul className="divide-y border-y">{entries.map(entry => {
        const known = actionLabel(entry.action)
        return (
          <li key={entry.id} className="relative flex min-h-14 min-w-0 items-center gap-3 py-2">
            <span className="grid min-w-0 flex-1">
              <Link {...sheetLink(location, 'registro', entry.id)} className="min-w-0 [overflow-wrap:anywhere] font-medium after:absolute after:inset-0">{known ? t(known) : <span className="font-mono text-[0.85rem]">{entry.action}</span>}{entry.target ? <span className="font-normal text-muted"> · {entry.target}</span> : null}</Link>
              <span className="text-sm text-muted">{[entry.user?.name ?? t('Sem conta'), entry.machine ? machines.find(machine => machine.id === entry.machine)?.name ?? entry.machine : '', when(entry.at)].filter(Boolean).join(' · ')}</span>
            </span>
            <Badge tone={results[entry.result].tone}>{t(results[entry.result].label)}</Badge>
          </li>
        )
      })}</ul> : <Hint>{Object.keys(filter).length ? t('Nada com este filtro.') : t('Nada registrado ainda.')}</Hint>}
      {audit.hasNextPage ? <Button className="justify-self-center" busy={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>{t('Ver mais antigos')}</Button> : null}
    </Section>
  )
}
