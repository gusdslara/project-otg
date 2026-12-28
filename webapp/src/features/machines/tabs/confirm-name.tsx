import { useState, type ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { Field, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useFirstFocus } from '@/features/ops/focus'
import { openDialog } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'

interface Ask { title: string; /** O verbo, no botão. */ verb: string; /** O que a pessoa precisa escrever. */ name: string; pc: string; children: ReactNode }
/**
 * A confirmação de nível 3 do que não passa pelo catálogo de operações: o botão só liga com o nome escrito igual.
 *
 *   if (await confirmName({ title: tr('Remover {{name}}?', { name }), verb: tr('Remover'), name, pc, children: … })) …
 */
export const confirmName = (ask: Ask) => openDialog(false, (finish, cancel) => <Question {...ask} finish={() => finish(true)} cancel={cancel} />)

function Question({ title, verb, name, pc, children, finish, cancel }: Ask & { finish(): void; cancel(): void }) {
  const t = useT()
  const [typed, setTyped] = useState('')
  const field = useFirstFocus<HTMLInputElement>()
  const sure = typed.trim() === name.trim()
  return (
    <Dialog title={title} onClose={cancel} footer={<><Button onClick={cancel}>{t('Cancelar')}</Button><Button variant="solidDanger" disabled={!sure} onClick={finish}>{verb}</Button></>}>
      <form className="grid gap-4 text-sm" onSubmit={event => { event.preventDefault(); if (sure) finish() }}>
        <Origin pc={pc} />
        <div className="grid gap-2">{children}</div>
        <Field label={t('Digite {{name}} para confirmar', { name })}><Input ref={field} autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={event => setTyped(event.target.value)} /></Field>
      </form>
    </Dialog>
  )
}
