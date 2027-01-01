import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Field, Hint, Input, Select } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useFirstFocus } from '@/features/ops/focus'
import { openDialog } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { ApiError, errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import { post } from './actions'
import type { ProjectView } from './ProjectRow'

/** "Publicar no GitLab": cria o projeto lá, liga a pasta a ele e envia a branch atual. Abre a tarefa ao lado. */
export const publishProject = (project: ProjectView, machine: MachineView) =>
  openDialog<null>(null, (finish, cancel) => <Form project={project} machine={machine} done={() => finish(null)} cancel={cancel} />)

/** O caminho que o GitLab aceita, a partir do nome que o projeto tem aqui. */
const slug = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').toLowerCase()

function Form({ project, machine, done, cancel }: { project: ProjectView; machine: MachineView; done(): void; cancel(): void }) {
  const t = useT()
  const [name, setName] = useState(slug(project.name))
  const [server, setServer] = useState('')
  const [group, setGroup] = useState('')
  const [visibility, setVisibility] = useState<'private' | 'public'>('private')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useFirstFocus<HTMLInputElement>()
  const places = useQuery({ queryKey: ['gitlab', machine.id, 'groups'], staleTime: 60_000, retry: false, queryFn: async () => (await post(machine.id, { action: 'gitlab', groups: true })).gitlab! })
  const servers = places.data?.servers ?? [], host = server || servers[0]
  const groups = (places.data?.groups ?? []).flatMap(item => host && item.startsWith(host + '/') ? [item.slice(host.length + 1)] : [])
  const ready = Boolean(host && name.trim())
  const send = async () => {
    setBusy(true); setError('')
    try {
      const { task } = await post(machine.id, { action: 'publish', project: project.id, host: host!, name: name.trim(), visibility, ...(group ? { group } : {}) })
      done()
      if (task) openSheet('tarefa', machine.id + '/' + task.id)
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.body.cancelled)) setError(errorText(failure))
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('Publicar {{name}} no GitLab', { name: project.name })} onClose={cancel}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (ready && !busy) void send() }}>
        <Hint>{t('Cria um projeto vazio no GitLab e envia a branch atual, com o que já tem commit. O que não tem commit fica só nesta máquina.')}</Hint>
        {servers.length > 1 ? <Field label={t('Servidor')}><Select value={host} onChange={event => { setServer(event.target.value); setGroup('') }}>{servers.map(item => <option key={item} value={item}>{item}</option>)}</Select></Field> : null}
        <Field label={t('Onde')}><Select value={group} disabled={places.isPending} onChange={event => setGroup(event.target.value)}><option value="">{t('Na minha conta')}</option>{groups.map(item => <option key={item} value={item}>{item}</option>)}</Select></Field>
        <Field label={t('Nome')} hint={host ? host + '/' + (group || '…') + '/' + (name.trim() || '…') : undefined}><Input ref={field} required maxLength={100} value={name} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={event => setName(event.target.value)} /></Field>
        <Field label={t('Visibilidade')} hint={visibility === 'public' ? t('Qualquer pessoa na internet vê o código e o histórico inteiro.') : undefined}><Select value={visibility} onChange={event => setVisibility(event.target.value as 'private' | 'public')}><option value="private">{t('Privado')}</option><option value="public">{t('Público')}</option></Select></Field>
        {error || places.error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger [overflow-wrap:anywhere]">{error || errorText(places.error)}</p> : null}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={cancel}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy} disabled={!ready}>{t('Publicar')}</Button></div>
      </form>
    </Dialog>
  )
}
