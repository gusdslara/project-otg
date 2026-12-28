import { Link2, Trash2, UserRoundCheck, UserRoundX } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Problem } from '@/components/Problem'
import { Badge, Facts, Field, Hint, Input, Select, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { attempt, confirmDialog, openDialog, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import { sheetLink, type SheetProps } from '@/features/shell/sheets'
import { ROLES, type Group, type Role, type User, type UserInput } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { useMachines, usePerson } from '@/live/machines'
import { useAdminSend, useGroups, useUsers } from './api'
import { GrantsEditor, isEmpty, useReach } from './GrantsEditor'
import { confirmName, GroupChoice, LinkBox, RoleHint, RoleOptions } from './InviteDialog'
import { userStates } from './labels'
import { LinuxUser } from './LinuxUser'

/** lado=usuario:<id>: quem é, o papel, os grupos, onde trabalha e a conta dela. */
export default function UserSheet({ item, onClose }: SheetProps) {
  const t = useT()
  const users = useUsers(), groups = useGroups()
  const user = users.data?.items.find(entry => entry.id === item)
  if (!user) return <Sheet title={t('Usuário')}>{users.isLoading ? <Skeletons /> : <Problem error={users.error} />}</Sheet>
  // O formulário recomeça quando o que está salvo muda, e só então: a hora do último acesso não apaga o que se digita.
  return <Editor key={user.id + JSON.stringify([user.name, user.email, user.role, user.groups, user.grants, user.state])} user={user} groups={groups.data?.items ?? []} onClose={onClose} />
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
function Editor({ user, groups, onClose }: { user: User; groups: Group[]; onClose(): void }) {
  const t = useT()
  const send = useAdminSend()
  const self = usePerson().me?.user.id === user.id
  const [draft, setDraft] = useState({ name: user.name, email: user.email ?? '', role: user.role, groups: user.groups, grants: user.grants })
  const [busy, setBusy] = useState(false)
  const set = (part: Partial<typeof draft>) => setDraft(current => ({ ...current, ...part }))
  const admin = draft.role === 'admin', path = 'users/' + encodeURIComponent(user.id)
  const change: Partial<UserInput> = {
    ...draft.name.trim() !== user.name ? { name: draft.name.trim() } : {}, ...draft.email.trim() !== (user.email ?? '') ? { email: draft.email.trim() || null } : {},
    ...draft.role !== user.role ? { role: draft.role } : {}, ...same(draft.groups, user.groups) ? {} : { groups: draft.groups }, ...same(draft.grants, user.grants) ? {} : { grants: draft.grants.filter(grant => !isEmpty(grant)) },
  }
  const dirty = Object.keys(change).length > 0
  const save = () => attempt(async () => {
    const rule = ROLES[draft.role]
    // Um papel menor não aceita todos os extras: eles saem junto, e a pessoa que muda fica sabendo antes.
    const grants = draft.grants.filter(grant => !isEmpty(grant)).map(grant => ({ ...grant, extras: grant.extras.filter(extra => rule.grantable.includes(extra)) }))
    if (user.role === 'admin' && !admin && !await confirmDialog(tr('Tirar {{name}} da administração?', { name: user.name }), tr('Ela passa a ver só as máquinas e os projetos marcados aqui. O que ela tem aberto muda na hora.'), tr('Mudar o papel'), true)) return
    setBusy(true)
    try { await send(path, { ...change, ...change.role || change.grants ? { grants } : {} }, 'PATCH'); toast(tr('{{name}}: mudança salva.', { name: draft.name.trim() })) } finally { setBusy(false) }
  })
  const link = () => attempt(async () => {
    if (user.state === 'active' && !await confirmDialog(tr('Gerar um link para {{name}} trocar a senha?', { name: user.name }), tr('Quem abrir o link cria uma senha nova e sai dos outros aparelhos. O segundo fator continua valendo.'), tr('Gerar o link'))) return
    const { inviteUrl, expiresAt } = await send<{ inviteUrl: string; expiresAt: number }>(path + '/invite', {})
    await openDialog(null, (_finish, cancel) => <Dialog title={tr('Link de {{name}}', { name: user.name })} onClose={cancel}><LinkBox url={inviteUrl} until={expiresAt} /></Dialog>)
  })
  const turn = (state: 'active' | 'disabled') => attempt(async () => {
    if (state === 'disabled' && !await confirmDialog(tr('Desativar {{name}}?', { name: user.name }), tr('Ela sai de todos os aparelhos na hora e não entra mais. O que ela fez continua no registro.'), tr('Desativar'), true)) return
    await send(path, { state }, 'PATCH')
  })
  const remove = () => attempt(async () => {
    if (!await confirmName(tr('Remover {{name}}?', { name: user.name }), user.name, tr('Ela perde o acesso na hora. Os cards e o registro ficam, com o nome dela.'))) return
    await send(path, undefined, 'DELETE')
    onClose()
    toast(tr('{{name}} saiu do OTG.', { name: user.name }))
  })
  return (
    <Sheet title={user.name} footer={<><Button variant="danger" icon={Trash2} className="mr-auto" disabled={self} title={self ? t('Outro administrador precisa remover a sua conta.') : undefined} onClick={() => void remove()}>{t('Remover')}</Button><Button variant="primary" busy={busy} disabled={!dirty || !draft.name.trim()} onClick={() => void save()}>{t('Salvar')}</Button></>}>
      <div className="grid gap-2">
        <Badge tone={userStates[user.state].tone} className="justify-self-start">{t(userStates[user.state].label)}</Badge>
        <Facts items={[[t('Segundo fator'), user.secondFactor ? t('ligado') : t('desligado')], [t('Último acesso'), user.lastSeenAt ? when(user.lastSeenAt) : ''], [t('Convite'), user.state === 'invited' && user.inviteExpiresAt ? t('vale até {{when}}', { when: when(user.inviteExpiresAt) }) : '']]} />
      </div>
      <div className="grid gap-3">
        <Field label={t('Nome')}><Input value={draft.name} maxLength={80} onChange={event => set({ name: event.target.value })} /></Field>
        <Field label={t('E-mail ou usuário')}><Input value={draft.email} maxLength={254} autoCapitalize="none" spellCheck={false} onChange={event => set({ email: event.target.value })} /></Field>
        <Field label={t('Papel')} hint={self ? t('Ninguém muda o próprio papel. Peça a outro administrador.') : <RoleHint role={draft.role} />}><Select value={draft.role} disabled={self} onChange={event => set({ role: event.target.value as Role })}><RoleOptions /></Select></Field>
      </div>
      {admin ? <Hint>{t('Um administrador alcança todas as máquinas e projetos. Não há o que escolher aqui.')}</Hint> : <>
        <GroupChoice value={draft.groups} onChange={next => set({ groups: next })} />
        <From groups={groups.filter(group => draft.groups.includes(group.id))} />
        <section className="grid gap-2" aria-label={t('O que alcança')}><h3>{t('O que alcança')}</h3><GrantsEditor value={draft.grants} role={draft.role} onChange={grants => set({ grants })} /></section>
        <LinuxUser user={user} dirty={dirty} />
      </>}
      {self ? null : <section className="grid justify-items-start gap-2" aria-label={t('Conta')}><h3>{t('Conta')}</h3>
        {user.state === 'disabled' ? <Button icon={UserRoundCheck} onClick={() => void turn('active')}>{t('Ativar de novo')}</Button> : <>
          <Button icon={Link2} onClick={() => void link()}>{user.state === 'invited' ? t('Gerar outro convite') : t('Gerar link para trocar a senha')}</Button>
          <Button variant="danger" icon={UserRoundX} onClick={() => void turn('disabled')}>{t('Desativar')}</Button></>}
      </section>}
    </Sheet>
  )
}
/** O que a pessoa soma por estar nos grupos. Muda no grupo, não aqui. */
function From({ groups }: { groups: Group[] }) {
  const t = useT()
  const location = useLocation()
  const reach = useReach()
  const { machines } = useMachines()
  const giving = groups.filter(group => group.grants.length)
  if (!giving.length) return null
  return (
    <section className="grid gap-2" aria-label={t('O que vem dos grupos')}><h3>{t('O que vem dos grupos')}</h3>
      <ul className="grid gap-2 text-sm">{giving.map(group => <li key={group.id} className="rounded-lg bg-side px-3 py-2">
        <span>{t('De onde vem:')} <Link {...sheetLink(location, 'grupo', group.id)} className="hit font-medium underline">{group.name}</Link></span>
        <ul className="text-muted">{group.grants.map(grant => <li key={grant.machine}>{machines.find(machine => machine.id === grant.machine)?.name ?? grant.machine}: {reach(grant)}</li>)}</ul></li>)}</ul>
    </section>
  )
}
