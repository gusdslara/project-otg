import { useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/basics'
import { errorText } from '@/lib/api'
import { native } from '@/lib/native'
import { useStore } from '@/lib/store'
import { access, loadAccess, login, pair, unlock } from './access'

/** O que um pareamento dá, dito antes de parear e na lista de aparelhos, com as mesmas palavras. */
export const PAIRED_ACCESS = 'Um aparelho pareado tem acesso total aos projetos deste PC. Para ver o quadro de todos os PCs, o aparelho entra com a senha do site.'

function AuthForm({ title, action, submit, children, extra }: { title: string; action: string; submit(data: FormData): Promise<void>; children: ReactNode; extra?: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true); setError('')
    try { await submit(new FormData(form)) }
    catch (failure) { setError(errorText(failure)); form.querySelector<HTMLInputElement>('input[type=password]')?.select() }
    finally { setBusy(false) }
  }
  return (
    <form className="grid gap-4" onSubmit={event => void onSubmit(event)}>
      <h1>{title}</h1>
      {children}
      {error ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
      <div className="flex gap-2"><Button type="submit" variant="primary" busy={busy} className="flex-1">{action}</Button>{extra}</div>
    </form>
  )
}

export function AuthPage() {
  const state = useStore(access)
  const [direct, setDirect] = useState(false)
  const text = (data: FormData, key: string) => String(data.get(key) ?? '')
  const firstPair = !state.devices.length
  return (
    <main className="grid h-full place-items-center overflow-y-auto p-4">
      <div className="grid w-full max-w-sm gap-7">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" width={40} height={40} className="rounded-xl" />
          <div><strong className="block font-semibold leading-tight">Project OTG</strong><span className="text-sm text-muted">Sessões de IA nos seus PCs</span></div>
        </div>
        {state.notice ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{state.notice}{state.notice.startsWith('Sem conexão') ? <Button variant="link" size="sm" onClick={() => void loadAccess()}>Tentar de novo</Button> : null}</p> : null}
        {native() ? <Button variant="primary" onClick={() => void loadAccess()}>Tentar de novo</Button> : state.passwordLogin ? (
          <AuthForm title="Entrar" action="Entrar" submit={data => login(text(data, 'password'))}>
            <Field label="Senha de acesso"><Input name="password" type="password" autoComplete="current-password" required autoFocus /></Field>
          </AuthForm>
        ) : state.locked && firstPair ? (
          <AuthForm key="unlock" title="Desbloquear este navegador" action="Desbloquear" submit={data => unlock(text(data, 'password'))}>
            <Field label="Senha do OTG"><Input name="password" type="password" autoComplete="current-password" required autoFocus /></Field>
          </AuthForm>
        ) : (
          <AuthForm key="pair" title="Parear um PC" action="Parear" submit={data => pair({ direct, machine: text(data, 'machine'), code: text(data, 'code').trim(), password: text(data, 'password') })}
            extra={state.adding ? <Button variant="ghost" onClick={() => access.set(s => ({ ...s, adding: false }))}>Cancelar</Button> : null}>
            <label className="flex min-h-11 items-center gap-2.5 text-sm"><input type="checkbox" className="size-4.5 accent-accent" checked={direct} onChange={event => setDirect(event.target.checked)} /> Estou usando o endereço direto do PC</label>
            {direct ? null : <Field label="ID do PC"><Input name="machine" pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,127}" placeholder="casa" required /></Field>}
            <Field label="Código de pareamento"><Input name="code" className="font-mono" pattern="[A-Fa-f0-9]{12}" maxLength={12} autoComplete="one-time-code" required /></Field>
            {firstPair ? <Field label="Crie uma senha para este navegador" hint="Ela cifra o acesso guardado aqui. Mínimo de 8 caracteres."><Input name="password" type="password" minLength={8} autoComplete="new-password" required /></Field> : null}
            <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{PAIRED_ACCESS}</p>
          </AuthForm>
        )}
      </div>
    </main>
  )
}
