import { useState } from 'react'
import { MachineName } from '@/components/Origin'
import { Field, Input, Select, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { opsLock } from '@/features/machines/UnitRow'
import { useFirstFocus } from '@/features/ops/focus'
import { openDialog, toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { ApiError, errorText } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import { post } from './actions'
import { GitlabPick } from './GitlabPick'

export type How = 'clone' | 'add'
const EXAMPLE = { repo: 'exemplo/lojamodelo', parent: '/home/devops/dev', path: '/home/devops/dev/lojamodelo' }
/** Onde esta pessoa pode pôr um projeto: máquina v3 conectada, com a permissão. */
export const canAdd = (machine: MachineView) => machine.state === 'online' && !machine.outdated && machine.can.includes('projects.manage')

/** "+ Projeto": baixar do GitHub, do GitLab ou de outro servidor, ou usar uma pasta que já existe. O que demora vira tarefa e abre ao lado. */
export async function addProject(machines: MachineView[], how: How = 'clone', pc?: string) {
  const able = machines.filter(canAdd)
  if (able.length) await openDialog<null>(null, (finish, cancel) => <Form machines={able} first={how} pc={able.find(item => item.id === pc)?.id ?? able[0]!.id} done={() => finish(null)} cancel={cancel} />)
}

function Form({ machines, first, pc: start, done, cancel }: { machines: MachineView[]; first: How; pc: string; done(): void; cancel(): void }) {
  const t = useT()
  const [how, setHow] = useState(first)
  const [pc, setPc] = useState(start)
  const [repo, setRepo] = useState('')
  const [parent, setParent] = useState('')
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const field = useFirstFocus<HTMLInputElement>()
  const machine = machines.find(item => item.id === pc) ?? machines[0]!
  // Baixar roda um programa na máquina; usar uma pasta que já existe, não.
  const lock = how === 'clone' ? opsLock(machine) : undefined
  const ready = !lock && Boolean((how === 'clone' ? repo : path).trim())
  const send = async () => {
    setBusy(true); setError('')
    try {
      const reply = await post(machine.id, how === 'clone' ? { action: 'clone', repo: repo.trim(), ...(parent.trim() ? { parent: parent.trim() } : {}) } : { action: 'add', path: path.trim(), ...(name.trim() ? { name: name.trim() } : {}) })
      done()
      if (reply.task) openSheet('tarefa', machine.id + '/' + reply.task.id)
      else if (reply.project) { toast(tr('{{name}} está no painel.', { name: reply.project.name })); openSheet('projeto', machine.id + '/' + reply.project.id) }
    } catch (failure) {
      // Desistir da senha não é erro: o que foi digitado continua aqui.
      if (!(failure instanceof ApiError && failure.body.cancelled)) setError(errorText(failure))
      setBusy(false)
    }
  }
  return (
    <Dialog title={t('Pôr um projeto no painel')} onClose={cancel}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (ready && !busy) void send() }}>
        <Tabs<How> label={t('De onde vem')} value={how} onChange={next => { setHow(next); setError('') }} items={[{ id: 'clone', label: t('Clonar um repositório') }, { id: 'add', label: t('Usar uma pasta') }]} />
        {machines.length > 1 ? <Field label={t('Máquina')}><Select value={machine.id} onChange={event => { setPc(event.target.value); setError('') }}>{machines.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
          : <p className="text-sm"><MachineName machine={machine} /></p>}
        {how === 'clone' ? <>
          <Field label={t('Repositório')} hint={t('dono/repositório no GitHub, ou o endereço https de qualquer servidor. Os privados usam a conta desta máquina.')}><Input ref={field} value={repo} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={EXAMPLE.repo} onChange={event => setRepo(event.target.value)} /></Field>
          {machine.features?.gitlab?.ready ? <GitlabPick machine={machine} typed={repo} onPick={setRepo} /> : null}
          <Field label={t('Dentro da pasta (opcional)')} hint={t('Vazio: junto dos outros projetos.')}><Input value={parent} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={EXAMPLE.parent} onChange={event => setParent(event.target.value)} /></Field>
        </> : <>
          <Field label={t('Caminho completo da pasta')} hint={t('A pasta fica onde está. O OTG só passa a mostrá-la.')}><Input ref={field} value={path} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={EXAMPLE.path} onChange={event => setPath(event.target.value)} /></Field>
          <Field label={t('Nome (opcional)')} hint={t('Vazio: o nome da pasta. Um repositório usa sempre o nome dele.')}><Input value={name} maxLength={80} onChange={event => setName(event.target.value)} /></Field>
        </>}
        {lock || error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger [overflow-wrap:anywhere]">{lock || error}</p> : null}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={cancel}>{t('Cancelar')}</Button><Button type="submit" variant="primary" busy={busy} disabled={!ready}>{how === 'clone' ? t('Clonar') : t('Pôr no painel')}</Button></div>
      </form>
    </Dialog>
  )
}
