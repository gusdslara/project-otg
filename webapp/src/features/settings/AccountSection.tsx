import { useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogOut, MonitorSmartphone, ShieldCheck, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Badge, Field, Hint, Input, Section, Skeletons, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { access } from '@/features/auth/access'
import { text } from '@/features/auth/AuthForm'
import { NewPassword } from '@/features/auth/NewPassword'
import { SecondFactor } from '@/features/auth/SecondFactor'
import { attempt, confirmDialog, textDialog, toast } from '@/features/shell/feedback'
import { rootRequest } from '@/lib/api'
import type { RelayReply, SignIn } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { ago } from '@/lib/time'
import type { Device } from '@/lib/types'
import { usePerson } from '@/live/machines'
import { organizationOf, type MyChange, type MyChanged } from './account'

/** Um formulário curto que trava enquanto salva e mostra a falha como aviso. Verdadeiro em save: deu certo. */
function useSave() {
  const [busy, setBusy] = useState(false)
  const submit = (save: (data: FormData, form: HTMLFormElement) => Promise<void>) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    void attempt(() => save(new FormData(form), form)).finally(() => setBusy(false))
  }
  return { busy, submit }
}
/** O que é da pessoa, e vale em qualquer aparelho: nome, senha, segundo fator e onde ela está conectada. */
export function AccountSection() {
  const device = useStore(access).devices[0]
  const me = usePerson().me
  return device && me ? <><Profile device={device} /><Password device={device} /><Factor device={device} /><Logins device={device} /></> : <Skeletons />
}
function Profile({ device }: { device: Device }) {
  const t = useT()
  const queries = useQueryClient()
  const { me, role } = usePerson()
  const { busy, submit } = useSave()
  if (!me) return null
  const organization = organizationOf(me), admin = role === 'admin'
  const save = submit(async data => {
    const typed = { name: text(data, 'name').trim(), email: text(data, 'email').trim(), organization: text(data, 'organization').trim() }
    const change: MyChange = { ...typed.name !== me.user.name ? { name: typed.name } : {}, ...typed.email !== (me.user.email ?? '') ? { email: typed.email } : {}, ...admin && typed.organization !== organization ? { organization: typed.organization } : {} }
    if (!Object.keys(change).length) { toast(tr('Nada mudou.')); return }
    const { user } = await rootRequest<MyChanged>(device, 'me', change, { method: 'PATCH' })
    access.set(current => ({ ...current, user: { name: user.name, role: user.role } }))
    await Promise.all([['me'], ['users']].map(queryKey => queries.invalidateQueries({ queryKey })))
    toast(tr('Conta salva.'))
  })
  return (
    <Section title={t('Perfil')} icon={UserRound}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={save}>
        <Field label={t('Nome')}><Input name="name" required maxLength={80} autoComplete="name" defaultValue={me.user.name} /></Field>
        <Field label={t('E-mail ou usuário')} hint={me.user.email ? t('É com ele que você entra.') : t('Falta escolher. Com mais de uma pessoa, a senha sozinha não entra.')}><Input name="email" required={Boolean(me.user.email)} maxLength={254} autoComplete="username" autoCapitalize="none" spellCheck={false} defaultValue={me.user.email ?? ''} /></Field>
        {admin ? <Field label={t('Nome da organização')} className="sm:col-span-2"><Input name="organization" required={Boolean(organization)} maxLength={80} autoComplete="organization" defaultValue={organization} /></Field> : null}
        <Button type="submit" busy={busy} className="justify-self-start">{t('Salvar')}</Button>
      </form>
    </Section>
  )
}
/** Onde a pessoa está conectada. A troca de senha e a lista leem a mesma resposta. */
const useLogins = (device: Device) => useQuery({ queryKey: ['logins'], retry: false, queryFn: ({ signal }) => rootRequest<RelayReply['GET me/logins']>(device, 'me/logins', undefined, { signal }) })
function Password({ device }: { device: Device }) {
  const t = useT()
  const { busy, submit } = useSave()
  const logins = useLogins(device)
  const [turn, setTurn] = useState(0)
  const [everything, setEverything] = useState(false)
  const paired = (logins.data?.items ?? []).filter(item => item.kind === 'device' && !item.current)
  const save = submit(async data => {
    const devices = everything && paired.length > 0
    await rootRequest(device, 'me/password', { current: text(data, 'current'), next: text(data, 'next'), ...devices ? { devices } : {} })
    setTurn(value => value + 1)
    setEverything(false)
    toast(devices ? tr('Senha trocada. Os outros navegadores e os aparelhos saíram da sua conta.') : tr('Senha trocada. Os outros navegadores saíram da sua conta.'))
    await logins.refetch()
  })
  return (
    <Section title={t('Senha')} icon={KeyRound}>
      <form key={turn} className="grid gap-4 sm:grid-cols-2" onSubmit={save}>
        <Field label={t('Senha atual')}><Input name="current" type="password" autoComplete="current-password" required /></Field>
        <NewPassword name="next" label={t('Senha nova')} />
        {paired.length ? <div className="sm:col-span-2"><Toggle label={t('Encerrar também os aparelhos')} hint={everything ? t('Eles perdem o acesso e precisam ser pareados de novo.') : t('Continuam com acesso: {{names}}.', { names: paired.map(item => item.name).join(', ') })} checked={everything} onChange={setEverything} /></div> : null}
        <Button type="submit" busy={busy} className="justify-self-start">{t('Trocar a senha')}</Button>
      </form>
    </Section>
  )
}
function Factor({ device }: { device: Device }) {
  const t = useT()
  const queries = useQueryClient()
  const { me } = usePerson()
  const [open, setOpen] = useState(false)
  const again = () => Promise.all([['me'], ['users'], ['logins']].map(queryKey => queries.invalidateQueries({ queryKey })))
  const on = me?.user.secondFactor === true
  const remove = () => attempt(async () => {
    const code = await textDialog({ title: tr('Desligar o segundo fator?'), label: tr('Código do aplicativo autenticador'), hint: tr('Ou um dos seus códigos de reserva. Depois disto, só a senha abre a conta.'), confirm: tr('Desligar') })
    if (!code) return
    await rootRequest(device, 'me/totp', { step: 'remove', code })
    await again()
    toast(tr('Segundo fator desligado.'))
  })
  return (
    <Section title={t('Segundo fator')} icon={ShieldCheck}>
      {open ? <SecondFactor device={device} done={() => { setOpen(false); void again() }} cancel={() => setOpen(false)} cancelLabel={t('Cancelar')} />
        : <div className="flex flex-wrap items-center justify-between gap-3">
          <Hint className="min-w-0 flex-1 basis-64">{on ? t('Ligado. Para entrar, além da senha, você digita o código do aplicativo.') : t('Desligado. Com ele, quem descobrir a sua senha ainda não entra.')}</Hint>
          {on ? <Button variant="danger" onClick={() => void remove()}>{t('Desligar')}</Button> : <Button variant="tonal" onClick={() => setOpen(true)}>{t('Ligar')}</Button>}</div>}
    </Section>
  )
}
function Logins({ device }: { device: Device }) {
  const t = useT()
  const list = useLogins(device)
  const end = (item: SignIn) => attempt(async () => {
    if (!await confirmDialog(tr('Encerrar {{name}}?', { name: item.name }), item.kind === 'device' ? tr('O aparelho perde o acesso na hora e precisa ser pareado de novo.') : tr('Esse navegador volta para a tela de entrar.'), tr('Encerrar'), true)) return
    await rootRequest(device, 'me/logins/' + encodeURIComponent(item.id), undefined, { method: 'DELETE' })
    await list.refetch()
  })
  return (
    <Section title={t('Onde você está conectado')} icon={MonitorSmartphone} count={list.data?.items.length}>
      {list.isPending ? <Skeletons count={2} /> : list.error ? <Problem error={list.error} retry={list.refetch} /> : <ul className="divide-y border-y">{list.data.items.map(item => (
        <li key={item.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <span className="grid min-w-0 flex-1 basis-48"><span className="flex min-w-0 items-center gap-2 font-medium"><span className="truncate">{item.name}</span>{item.current ? <Badge tone="done">{t('este')}</Badge> : null}</span>
            <span className="text-xs text-muted">{[item.kind === 'device' ? t('aparelho') : t('navegador'), item.ip, ago(item.seenAt)].filter(Boolean).join(' · ')}</span>{item.machine ? <Origin pc={item.machine} /> : null}</span>
          {item.current ? null : <Button size="sm" variant="danger" icon={LogOut} onClick={() => void end(item)}>{t('Encerrar')}</Button>}
        </li>))}</ul>}
    </Section>
  )
}
