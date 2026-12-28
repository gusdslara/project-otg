import { Plus, UserPlus, UserRound, UsersRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Problem } from '@/components/Problem'
import { Badge, Empty, Hint, Input, Section, Skeletons, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Avatar } from '@/features/shell/AccountMenu'
import { sheetLink } from '@/features/shell/sheets'
import { ROLES, type Grant, type User } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { useNow, when } from '@/lib/time'
import { useMachines, usePerson } from '@/live/machines'
import { useGroups, useUsers } from './api'
import { invite, newGroup } from './InviteDialog'
import { userStates } from './labels'

const line = 'relative flex min-h-14 min-w-0 items-center gap-3 py-2'
const cover = 'min-w-0 truncate font-medium after:absolute after:inset-0'
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const DAY = 86_400_000
/** Quem entra, em que grupos e onde trabalha. Tocar abre a pessoa ou o grupo ao lado, onde se muda tudo. */
export function UsersSection() {
  const t = useT()
  const location = useLocation()
  const me = usePerson().me?.user.id
  const users = useUsers(), groups = useGroups()
  const { machines } = useMachines()
  const now = useNow()
  const [part, setPart] = useState<'pessoas' | 'grupos'>('pessoas')
  const [search, setSearch] = useState('')
  const wanted = plain(search.trim()), fits = (...texts: (string | null)[]) => !wanted || texts.some(text => plain(text ?? '').includes(wanted))
  const people = users.data?.items ?? [], teams = groups.data?.items ?? []
  const name = (id: string) => machines.find(machine => machine.id === id)?.name ?? id
  const where = (grants: Grant[]) => { const ids = [...new Set(grants.map(grant => grant.machine))]; return ids.length > 2 ? t('{{count}} máquinas', { count: ids.length }) : ids.map(name).join(', ') || t('sem máquina ainda') }
  const reachOf = (user: User) => user.role === 'admin' ? t('todas as máquinas') : where([...user.grants, ...teams.filter(group => user.groups.includes(group.id)).flatMap(group => group.grants)])
  const state = (user: User) => {
    if (user.state !== 'invited' || !user.inviteExpiresAt) return ''
    const left = Math.ceil((user.inviteExpiresAt - now) / DAY)
    return left > 0 ? t('o convite vence em {{count}} dias', { count: left }) : t('o convite venceu')
  }
  const listed = people.filter(user => fits(user.name, user.email)), found = teams.filter(group => fits(group.name))
  return (
    <Section title={t('Usuários e grupos')} icon={UsersRound} action={part === 'pessoas' ? <Button size="sm" variant="primary" icon={UserPlus} onClick={() => void invite()}>{t('Convidar')}</Button> : <Button size="sm" variant="primary" icon={Plus} onClick={() => void newGroup()}>{t('Novo grupo')}</Button>}>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs<'pessoas' | 'grupos'> label={t('Pessoas ou grupos')} className="max-sm:w-full" value={part} onChange={setPart} items={[{ id: 'pessoas', label: t('Pessoas') + (users.data ? ' ' + people.length : '') }, { id: 'grupos', label: t('Grupos') + (groups.data ? ' ' + teams.length : '') }]} />
        <Input type="search" className="min-w-0 flex-1 basis-48" aria-label={t('Buscar pessoa ou grupo')} placeholder={t('Buscar')} value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      {part === 'pessoas' ? users.isLoading ? <Skeletons /> : users.error ? <Problem error={users.error} retry={users.refetch} />
        : listed.length ? <ul className="divide-y border-y">{listed.map(user => (
          <li key={user.id} className={line}><Avatar name={user.name} /><span className="grid min-w-0 flex-1"><Link {...sheetLink(location, 'usuario', user.id)} className={cover}>{user.name}</Link>
            <span className="truncate text-sm text-muted">{[t(ROLES[user.role].label), reachOf(user)].join(' · ')}</span>
            <span className="truncate text-xs text-muted">{state(user) || (user.lastSeenAt ? t('visto {{when}}', { when: when(user.lastSeenAt) }) : '')}</span></span>
            {user.id === me ? <span className="text-sm text-muted">{t('você')}</span> : user.state === 'active' ? null : <Badge tone={userStates[user.state].tone}>{t(userStates[user.state].label)}</Badge>}</li>
        ))}</ul> : <Hint>{t('Ninguém com este nome.')}</Hint>
      : groups.isLoading ? <Skeletons count={2} /> : groups.error ? <Problem error={groups.error} retry={groups.refetch} />
        : found.length ? <ul className="divide-y border-y">{found.map(group => (
          <li key={group.id} className={line}><UsersRound className="size-5 shrink-0 text-muted" aria-hidden /><span className="grid min-w-0 flex-1"><Link {...sheetLink(location, 'grupo', group.id)} className={cover}>{group.name}</Link><span className="truncate text-sm text-muted">{[t('{{count}} pessoas', { count: group.members.length }), where(group.grants)].join(' · ')}</span></span></li>
        ))}</ul> : teams.length ? <Hint>{t('Nenhum grupo com este nome.')}</Hint> : <Empty icon={UserRound} title={t('Nenhum grupo ainda.')}>{t('Um grupo dá os mesmos projetos e pastas a várias pessoas de uma vez.')}</Empty>}
    </Section>
  )
}
