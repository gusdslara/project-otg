import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Problem } from '@/components/Problem'
import { Field, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { ROLES, type Group } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { useAdminSend, useGroups, useUsers } from './api'
import { GrantsEditor, isEmpty } from './GrantsEditor'
import { confirmName } from './InviteDialog'
import { SharedFiles } from './LinuxUser'

/** lado=grupo:<id>: quem está nele e o que ele dá a todos. */
export default function GroupSheet({ item, onClose }: SheetProps) {
  const t = useT()
  const groups = useGroups()
  const group = groups.data?.items.find(entry => entry.id === item)
  if (!group) return <Sheet title={t('Grupo')}>{groups.isLoading ? <Skeletons /> : <Problem error={groups.error} />}</Sheet>
  return <Editor key={JSON.stringify(group)} group={group} onClose={onClose} />
}
function Editor({ group, onClose }: { group: Group; onClose(): void }) {
  const t = useT()
  const send = useAdminSend()
  const users = useUsers()
  const [draft, setDraft] = useState({ name: group.name, members: group.members, grants: group.grants })
  const [busy, setBusy] = useState(false)
  const set = (part: Partial<typeof draft>) => setDraft(current => ({ ...current, ...part }))
  const dirty = JSON.stringify(draft) !== JSON.stringify({ name: group.name, members: group.members, grants: group.grants }), path = 'groups/' + encodeURIComponent(group.id)
  const save = () => attempt(async () => {
    setBusy(true)
    try { await send(path, { ...draft, name: draft.name.trim(), grants: draft.grants.filter(grant => !isEmpty(grant)) }, 'PATCH'); toast(tr('{{name}}: mudança salva.', { name: draft.name.trim() })) } finally { setBusy(false) }
  })
  const remove = () => attempt(async () => {
    if (!await confirmName(tr('Remover {{name}}?', { name: group.name }), group.name, tr('As pessoas continuam, sem o que este grupo dava a elas.'))) return
    await send(path, undefined, 'DELETE')
    onClose()
  })
  return (
    <Sheet title={group.name} footer={<><Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => void remove()}>{t('Remover')}</Button><Button variant="primary" busy={busy} disabled={!dirty || !draft.name.trim()} onClick={() => void save()}>{t('Salvar')}</Button></>}>
      <Field label={t('Nome do grupo')}><Input value={draft.name} maxLength={80} onChange={event => set({ name: event.target.value })} /></Field>
      <fieldset className="grid gap-1"><legend className="mb-1 font-semibold">{t('Pessoas')}</legend>
        {users.isLoading ? <Skeletons count={2} className="h-11" /> : users.data?.items.map(user => <label key={user.id} className="flex min-h-9 items-center gap-2.5 text-sm pointer-coarse:min-h-11"><input type="checkbox" className="size-4.5 shrink-0 accent-accent" checked={draft.members.includes(user.id)}
          onChange={event => set({ members: event.target.checked ? [...draft.members, user.id] : draft.members.filter(id => id !== user.id) })} /><span className="min-w-0 flex-1 truncate">{user.name}</span><span className="text-xs text-muted">{t(ROLES[user.role].label)}</span></label>)}
      </fieldset>
      <section className="grid gap-2" aria-label={t('O que o grupo alcança')}><h3>{t('O que o grupo alcança')}</h3><GrantsEditor value={draft.grants} onChange={grants => set({ grants })} /></section>
      <SharedFiles />
    </Sheet>
  )
}
