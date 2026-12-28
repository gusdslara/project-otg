import { SquareTerminal } from 'lucide-react'
import { useState } from 'react'
import { Field, Hint, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { access } from '@/features/auth/access'
import { awayLabel } from '@/features/cloud/moment'
import { runOp } from '@/features/ops/run'
import { attempt, openDialog, toast } from '@/features/shell/feedback'
import { rootRequest } from '@/lib/api'
import type { Enrollment, Grant, NewMachine, User } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { useMachines, usePerson, type MachineView } from '@/live/machines'
import { useAdminSend } from './api'

/** Fica sempre à vista onde se dá acesso, na pessoa e no grupo. */
export function SharedFiles() {
  const t = useT()
  return <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{t('Papel não separa arquivos. Quem usa o mesmo usuário Linux lê tudo que ele lê e alcança os terminais abertos nele. Para separar, dê um usuário próprio em cada máquina.')}</p>
}
/** A mesma regra de src/system/operation.ts: o usuário Linux de um grupo próprio, "otg-<login>", tem de caber em 32 letras. */
const LOGIN = /^[a-z][a-z0-9_-]{0,27}$/
const loginFor = (user: User) => (user.email && !user.email.includes('@') ? user.email : user.name.split(/\s+/)[0]!).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]/g, '').replace(/^[^a-z]+/, '').slice(0, 28)
/**
 * Papel não separa arquivos: quem usa o mesmo usuário Linux lê tudo que ele lê. Aqui a pessoa ganha um usuário só dela, com um OTG só dela.
 * O usuário novo aparece como outra máquina, dentro da mesma, e a pessoa recebe acesso a ela.
 */
export function LinuxUser({ user, dirty }: { user: User; /** Há mudança sem salvar no painel: criar agora a perderia. */ dirty: boolean }) {
  const t = useT()
  const person = usePerson()
  const { machines } = useMachines()
  const send = useAdminSend()
  const reached = new Set(user.grants.map(grant => grant.machine))
  const hosts = machines.filter(machine => !machine.parent && machine.role !== 'phone' && person.can('machines.manage', machine.id))
  const own = (machine: MachineView) => machines.find(item => item.parent === machine.id && reached.has(item.id))
  const create = (machine: MachineView) => attempt(async () => {
    const login = await openDialog<string | null>(null, (finish, cancel) => <Ask machine={machine.name} person={user.name} value={loginFor(user)} finish={finish} cancel={cancel} />)
    const device = access.get().devices[0]
    if (!login || !device) return
    const made: NewMachine = { id: (machine.id + '-' + login).slice(0, 120), name: machine.name.slice(0, 60 - login.length - 3) + ' · ' + login, role: machine.role, parent: machine.id }
    const { hostId, code } = await rootRequest<Enrollment>(device, 'machines', made)
    // O código só vai no pedido que executa: runOp o deixa fora da prévia e do que este navegador lembra.
    const task = await runOp(machine, 'machine.user', { login, machine: hostId, code })
    if (!task) { await send('machines/' + encodeURIComponent(hostId), undefined, 'DELETE'); return }
    const grants: Grant[] = [...user.grants, { machine: hostId, projects: '*', folders: [], extras: [] }]
    await send('users/' + user.id, { grants }, 'PATCH')
    toast(tr('{{name}} alcança {{machine}} assim que a instalação terminar.', { name: user.name, machine: made.name }))
  })
  if (!hosts.length) return <SharedFiles />
  return (
    <section className="grid gap-2" aria-label={t('Usuário Linux próprio')}>
      <h3>{t('Usuário Linux próprio')}</h3>
      <SharedFiles />
      <ul className="divide-y border-y text-sm">{hosts.map(machine => {
        const mine = own(machine), why = machine.state !== 'online' ? t(awayLabel(machine)) : machine.outdated ? t('Atualize o OTG dela antes.') : dirty ? t('Salve as mudanças antes.') : ''
        return <li key={machine.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-1.5"><span className="grid min-w-0"><span>{machine.name}</span>{mine ? <span className="text-xs text-muted">{t('tem o próprio: {{name}}', { name: mine.name })}</span> : why ? <span className="text-xs text-muted">{why}</span> : null}</span>
          {mine ? null : <Button size="sm" icon={SquareTerminal} disabled={Boolean(why)} aria-label={t('Criar usuário em {{machine}}', { machine: machine.name })} onClick={() => void create(machine)}>{t('Criar usuário')}</Button>}</li>
      })}</ul>
      <Hint className="text-xs">{t('Depois de criar, tire o acesso ao usuário compartilhado, se a pessoa não precisar mais dele.')}</Hint>
    </section>
  )
}
function Ask({ machine, person, value, finish, cancel }: { machine: string; person: string; value: string; finish(login: string): void; cancel(): void }) {
  const t = useT()
  const [login, setLogin] = useState(value)
  const good = LOGIN.test(login)
  return (
    <Dialog title={t('Criar usuário em {{machine}}', { machine })} description={t('{{name}} ganha uma conta no sistema e um OTG próprio, que aparece como outra máquina. Ela não lê os arquivos dos outros usuários.', { name: person })} onClose={cancel}>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (good) finish(login) }}>
        <Field label={t('Nome do usuário Linux')} hint={t('Letras minúsculas, números, traço e sublinhado, começando por letra.')}><Input value={login} autoFocus required maxLength={28} autoCapitalize="none" spellCheck={false} className="font-mono" onChange={event => setLogin(event.target.value)} /></Field>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={cancel}>{t('Cancelar')}</Button><Button type="submit" variant="primary" disabled={!good}>{t('Ver o que será feito')}</Button></div>
      </form>
    </Dialog>
  )
}
