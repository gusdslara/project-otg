import { Field, Input } from '@/components/ui/basics'
import { language, useT } from '@/lib/i18n'
import { activate } from './access'
import { AuthForm, text } from './AuthForm'
import { NewPassword } from './NewPassword'

/** O e-mail ou nome de usuário com que se entra. Um só campo: o servidor aceita os dois. */
export function SignInName({ required = true, value, autoFocus, hint }: { required?: boolean; value?: string | null; autoFocus?: boolean; hint?: string }) {
  const t = useT()
  return <Field label={t('E-mail ou usuário')} hint={hint}><Input name="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} required={required} defaultValue={value ?? ''} autoFocus={autoFocus} /></Field>
}
/** A primeira conta deste OTG. code vem do link que o instalador mostrou; sem ele, a pessoa digita. */
export function Setup({ code }: { code: string }) {
  const t = useT()
  return (
    <AuthForm title={t('Crie a conta do administrador')} lead={t('É a primeira conta deste OTG. Ela administra as máquinas e convida as outras pessoas.')} action={t('Ativar')}
      submit={data => activate({ code: text(data, 'code').trim(), organization: text(data, 'organization').trim(), name: text(data, 'name').trim(), email: text(data, 'email').trim(), password: text(data, 'password'), language: language() })}>
      <Field label={t('Código de ativação')} hint={t('Apareceu no terminal do servidor na instalação. Vale uma vez.')}><Input key={code} name="code" className="font-mono" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={40} defaultValue={code} autoFocus={!code} /></Field>
      <Field label={t('Nome da organização')} hint={t('A empresa ou a equipe que usa este OTG. Aparece para quem você convidar.')}><Input name="organization" autoComplete="organization" required maxLength={80} autoFocus={Boolean(code)} /></Field>
      <Field label={t('Seu nome')}><Input name="name" autoComplete="name" required maxLength={80} /></Field>
      <SignInName hint={t('É com ele que você entra.')} />
      <NewPassword label={t('Senha')} />
    </AuthForm>
  )
}
/** Sem conta e sem código na mão: como pedir outro. */
export function SetupHelp() {
  const t = useT()
  return (
    <details className="rounded-lg border px-3 py-2 text-sm"><summary className="min-h-8 cursor-pointer content-center font-medium pointer-coarse:min-h-11">{t('Perdi o código ou ele venceu')}</summary>
      <p className="py-1 text-muted">{t('Gere outro no servidor, na pasta do OTG:')}</p><code className="block overflow-x-auto rounded-md bg-surface-2 p-2 font-mono text-xs" tabIndex={0}>node src/access/activate.ts</code>
    </details>
  )
}
