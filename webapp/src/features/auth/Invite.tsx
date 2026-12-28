import { useEffect, useState } from 'react'
import { Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/api'
import { language, msg, useT } from '@/lib/i18n'
import { acceptInvite, access, readInvite } from './access'
import { AuthForm, text } from './AuthForm'
import { NewPassword } from './NewPassword'

/** #/convite/<token>: serve ao convidado e a quem perdeu a senha. O link vale uma vez. */
export function Invite({ token, leave }: { token: string; leave(): void }) {
  const t = useT()
  const [guest, setGuest] = useState<{ name: string; email: string | null }>()
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let gone = false
    void readInvite(token).then(found => { if (!gone) setGuest(found) }, (error: unknown) => { if (!gone) setFailed(errorText(error)) })
    return () => { gone = true }
  }, [token])
  if (failed) return <div className="grid gap-4"><h1>{t('Convite')}</h1><p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{failed}</p><Button onClick={leave}>{t('Ir para Entrar')}</Button></div>
  if (!guest) return <Skeletons count={2} />
  return (
    <AuthForm title={t('Olá, {{name}}', { name: guest.name })} lead={guest.email ? t('Crie a senha com que você vai entrar. O seu usuário é {{email}}.', { email: guest.email }) : t('Crie a senha com que você vai entrar.')} action={t('Entrar')}
      submit={async data => {
        if (await acceptInvite(token, text(data, 'password'), language())) { leave(); return }
        access.set(current => ({ ...current, notice: msg('Senha trocada. Entre com ela e com o código do segundo fator.') }))
        leave()
      }}>
      {/* O gerenciador de senhas guarda a senha com o usuário certo. */}
      <input type="text" name="username" autoComplete="username" readOnly hidden value={guest.email ?? ''} />
      <NewPassword label={t('Senha')} autoFocus />
    </AuthForm>
  )
}
