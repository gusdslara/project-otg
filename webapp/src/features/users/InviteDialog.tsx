import { useState } from 'react'
import { Field, Hint, Input, Select, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { attempt, copy, openDialog, textDialog } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { ROLES, type Group, type Role, type User, type UserInput } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { useAdminSend, useGroups } from './api'

/** O que cada papel faz, dito antes de escolher. */
export function RoleHint({ role }: { role: Role }) {
  const t = useT()
  return <>{role === 'admin' ? t('Faz tudo em todas as máquinas, e administra as pessoas.') : role === 'dev' ? t('Conversa com a IA, mexe nos arquivos e nos cards do que você liberar.') : role === 'qa' ? t('Lê as conversas, roda os testes e comenta nos cards do que você liberar.')
    : role === 'support' ? t('Lê as conversas e comenta nos cards do que você liberar.') : t('Vê o que está no ar e faz pedidos no Kanban do que você liberar.')}</>
}
export const RoleOptions = () => { const t = useT(); return <>{(Object.keys(ROLES) as Role[]).map(role => <option key={role} value={role}>{t(ROLES[role].label)}</option>)}</> }
export function GroupChoice({ value, onChange }: { value: string[]; onChange(next: string[]): void }) {
  const t = useT()
  const groups = useGroups()
  if (groups.isLoading) return <Skeletons count={1} className="h-11" />
  if (!groups.data?.items.length) return null
  return (
    <fieldset className="grid gap-1"><legend className="mb-1 text-sm font-medium text-muted">{t('Grupos')}</legend>
      {groups.data.items.map(group => <label key={group.id} className="flex min-h-9 items-center gap-2.5 text-sm pointer-coarse:min-h-11"><input type="checkbox" className="size-4.5 shrink-0 accent-accent" checked={value.includes(group.id)} onChange={event => onChange(event.target.checked ? [...value, group.id] : value.filter(id => id !== group.id))} />{group.name}</label>)}
    </fieldset>
  )
}
/** O link de uma pessoa, para mandar por onde quiser. O OTG não manda e-mail. */
export function LinkBox({ url, until }: { url: string; until?: number }) {
  const t = useT()
  return (
    <div className="grid gap-2">
      <Field label={t('Link de acesso')}><Input readOnly className="font-mono text-xs" value={url} onFocus={event => event.target.select()} /></Field>
      <div className="flex flex-wrap items-center gap-3"><Button variant="primary" onClick={() => void copy(url, tr('Link copiado.'))}>{t('Copiar o link')}</Button><Hint className="min-w-0 flex-1 basis-48">{until ? t('Vale uma vez, até {{when}}.', { when: when(until) }) : t('Vale uma vez, por 3 dias.')}</Hint></div>
    </div>
  )
}

/** Convidar: quem é, o papel e os grupos. O que a pessoa alcança se escolhe em seguida, no painel dela. */
export const invite = () => openDialog(null, (_finish, cancel) => <InviteDialog close={cancel} />)
function InviteDialog({ close }: { close(): void }) {
  const t = useT()
  const send = useAdminSend()
  const [role, setRole] = useState<Role>('dev')
  const [groups, setGroups] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ user: User; inviteUrl: string }>()
  if (done) return (
    <Dialog title={t('Convite de {{name}}', { name: done.user.name })} description={t('Mande este link por onde quiser. É nele que a pessoa cria a senha.')} onClose={close} footer={<>
      <Button variant="ghost" onClick={close}>{t('Fechar')}</Button>{role === 'admin' ? null : <Button onClick={() => { close(); openSheet('usuario', done.user.id) }}>{t('Escolher o que ela alcança')}</Button>}</>}>
      <LinkBox url={done.inviteUrl} until={done.user.inviteExpiresAt} />
    </Dialog>
  )
  const create = (data: FormData) => attempt(async () => {
    setBusy(true)
    const body: UserInput = { name: String(data.get('name')).trim(), email: String(data.get('email')).trim(), role, groups: role === 'admin' ? [] : groups, grants: [] }
    try { setDone(await send('users', body)) } finally { setBusy(false) }
  })
  return (
    <Dialog title={t('Convidar pessoa')} onClose={close}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void create(new FormData(event.currentTarget)) }}>
        <Field label={t('Nome')}><Input name="name" required maxLength={80} autoComplete="off" autoFocus /></Field>
        <Field label={t('E-mail ou usuário')} hint={t('É com ele que a pessoa entra. O OTG não manda e-mail: você copia o link.')}><Input name="email" required maxLength={254} autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>
        <Field label={t('Papel')} hint={<RoleHint role={role} />}><Select value={role} onChange={event => setRole(event.target.value as Role)}><RoleOptions /></Select></Field>
        {role === 'admin' ? null : <GroupChoice value={groups} onChange={setGroups} />}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy}>{t('Gerar o convite')}</Button></div>
      </form>
    </Dialog>
  )
}

export const newGroup = () => openDialog(null, (_finish, cancel) => <NewGroup close={cancel} />)
function NewGroup({ close }: { close(): void }) {
  const t = useT()
  const send = useAdminSend()
  const [busy, setBusy] = useState(false)
  const create = (name: string) => attempt(async () => {
    setBusy(true)
    try { const { group } = await send<{ group: Group }>('groups', { name, members: [], grants: [] }); close(); openSheet('grupo', group.id) } finally { setBusy(false) }
  })
  return (
    <Dialog title={t('Novo grupo')} onClose={close}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void create(String(new FormData(event.currentTarget).get('name')).trim()) }}>
        <Field label={t('Nome do grupo')} hint={t('Em seguida você escolhe as pessoas e o que o grupo alcança.')}><Input name="name" required maxLength={80} autoComplete="off" autoFocus /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy}>{t('Criar grupo')}</Button></div>
      </form>
    </Dialog>
  )
}
/** Remover pede o nome escrito: não tem volta. */
export async function confirmName(title: string, name: string, hint: string): Promise<boolean> {
  for (let said = hint;;) {
    const typed = await textDialog({ title, label: tr('Digite {{name}} para confirmar', { name }), hint: said, confirm: tr('Remover') })
    if (typed === null) return false
    if (typed.trim() === name.trim()) return true
    said = tr('O nome não confere.')
  }
}
