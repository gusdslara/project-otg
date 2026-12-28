import { useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/basics'
import { ApiError } from '@/lib/api'
import { LANGUAGES, msg, setLanguage, useLanguage, useT } from '@/lib/i18n'
import { native } from '@/lib/native'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { access, goOn, loadAccess, login, pair, unlock } from './access'
import { AuthForm, text } from './AuthForm'
import { FirstMachine } from './FirstMachine'
import { Invite } from './Invite'
import { SecondFactor } from './SecondFactor'
import { Setup, SetupHelp, SignInName } from './Setup'

/** O que um pareamento dá, dito antes de parear e na lista de aparelhos, com as mesmas palavras. */
export const PAIRED_ACCESS = msg('Um aparelho pareado tem acesso total aos projetos desta máquina. Para ver o quadro de todas as máquinas, o aparelho entra com a senha do site.')

/** O idioma se troca antes de entrar. */
function LanguagePicker() {
  const t = useT()
  const current = useLanguage()
  return <div role="group" aria-label={t('Idioma')} className="flex flex-wrap justify-center gap-1">{LANGUAGES.map(item => <button key={item.id} type="button" lang={item.id} aria-pressed={item.id === current} className={cn('hit min-h-8 rounded-lg px-2.5 text-sm text-muted hover:text-ink pointer-coarse:min-h-11', item.id === current && 'bg-surface-2 font-medium text-ink')} onClick={() => void setLanguage(item.id)}>{item.name}</button>)}</div>
}

/** #/ativar/<código> e #/convite/<token>. O segredo vem depois do #, que não chega a servidor nenhum, e sai do endereço quando foi usado. */
const linkIn = (hash: string) => { const found = /^#\/(ativar|convite)\/([^/?]+)/.exec(hash); return found ? { kind: found[1] as 'ativar' | 'convite', value: decodeURIComponent(found[2]!) } : undefined }
const onHash = (listener: () => void) => { window.addEventListener('hashchange', listener); return () => window.removeEventListener('hashchange', listener) }
const clean = () => { location.hash = '#/' }

/** Entrar com a conta, ou só com a senha enquanto não houver contas. O código só aparece quando o servidor o pede. */
function Login({ email }: { email?: 'hidden' | 'optional' | 'required' }) {
  const t = useT()
  const [code, setCode] = useState(false)
  return (
    <AuthForm title={t('Entrar')} action={t('Entrar')} submit={async data => {
      const name = text(data, 'email').trim(), typed = text(data, 'code').trim()
      try { await login(text(data, 'password'), { ...name ? { email: name } : {}, ...typed ? { code: typed } : {} }) }
      catch (error) {
        // A senha confere e falta o código: o campo aparece, e o erro só é dito quando já havia um código digitado.
        if (error instanceof ApiError && error.body.needsCode) { setCode(true); if (!typed) return }
        throw error
      }
    }}>
      {email && email !== 'hidden' ? <SignInName required={email === 'required'} autoFocus /> : null}
      <Field label={t('Senha de acesso')}><Input name="password" type="password" autoComplete="current-password" required autoFocus={!email || email === 'hidden'} /></Field>
      {code ? <Field label={t('Código do aplicativo autenticador')} hint={t('Ou um dos seus códigos de reserva.')}><Input name="code" className="font-mono" autoComplete="one-time-code" required maxLength={40} autoFocus /></Field> : null}
    </AuthForm>
  )
}

export function AuthPage() {
  const t = useT()
  const state = useStore(access)
  const [direct, setDirect] = useState(false)
  const link = linkIn(useSyncExternalStore(onHash, () => location.hash))
  const firstPair = !state.devices.length
  return (
    <main className="grid h-full place-items-center overflow-y-auto p-4">
      <div className="grid w-full max-w-sm gap-7">
        <div className="flex items-center gap-3">
          <img src="/favicon.svg" alt="" width={40} height={40} className="rounded-xl" />
          <div><strong className="block font-semibold leading-tight">Project OTG</strong><span className="text-sm text-muted">{t('Suas máquinas, sessões e projetos')}</span></div>
        </div>
        {state.notice ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{t(state.notice)}{state.lost ? <Button variant="link" size="sm" onClick={() => void loadAccess()}>{t('Tentar de novo')}</Button> : null}</p> : null}
        {native() ? <Button variant="primary" onClick={() => void loadAccess()}>{t('Tentar de novo')}</Button> : state.waiting?.step === 'factor' ? (
          <div className="grid gap-4">
            <div className="grid gap-1"><h1>{t('Ligue o segundo fator')}</h1><p className="text-sm text-muted">{t('Com ele, a senha sozinha não abre as suas máquinas. Dá para ligar depois, em Minha conta.')}</p></div>
            <SecondFactor device={state.waiting.device} done={goOn} cancel={goOn} cancelLabel={t('Agora não')} />
          </div>
        ) : state.waiting ? <FirstMachine waiting={state.waiting} /> : state.setup ? <><Setup code={link?.kind === 'ativar' ? link.value : ''} /><SetupHelp /></>
        : link?.kind === 'convite' && state.accounts ? <Invite key={link.value} token={link.value} leave={clean} /> : state.passwordLogin ? <>
          {link ? <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{link.kind === 'ativar' ? t('Este OTG já foi ativado. Entre com a sua conta.') : t('Este OTG não usa convites. Entre com a senha.')}</p> : null}
          <Login email={state.email} />
        </> : state.locked && firstPair ? (
          <AuthForm key="unlock" title={t('Desbloquear este navegador')} action={t('Desbloquear')} submit={data => unlock(text(data, 'password'))}>
            <Field label={t('Senha do OTG')}><Input name="password" type="password" autoComplete="current-password" required autoFocus /></Field>
          </AuthForm>
        ) : (
          <AuthForm key="pair" title={t('Parear uma máquina')} action={t('Parear')} submit={data => pair({ direct, machine: text(data, 'machine'), code: text(data, 'code').trim(), password: text(data, 'password') })}
            extra={state.adding ? <Button variant="ghost" onClick={() => access.set(s => ({ ...s, adding: false }))}>{t('Cancelar')}</Button> : null}>
            <label className="flex min-h-11 items-center gap-2.5 text-sm"><input type="checkbox" className="size-4.5 accent-accent" checked={direct} onChange={event => setDirect(event.target.checked)} /> {t('Estou usando o endereço direto da máquina')}</label>
            {direct ? null : <Field label={t('ID da máquina')}><Input name="machine" pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,127}" placeholder={t('casa')} required /></Field>}
            <Field label={t('Código de pareamento')}><Input name="code" className="font-mono" pattern="[A-Fa-f0-9]{12}" maxLength={12} autoComplete="one-time-code" required /></Field>
            {firstPair ? <Field label={t('Crie uma senha para este navegador')} hint={t('Ela cifra o acesso guardado aqui. Mínimo de 8 caracteres.')}><Input name="password" type="password" minLength={8} autoComplete="new-password" required /></Field> : null}
            <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{t(PAIRED_ACCESS)}</p>
          </AuthForm>
        )}
        <LanguagePicker />
      </div>
    </main>
  )
}
