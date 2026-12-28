import type { ReactNode } from 'react'
import { Origin } from '@/components/Origin'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { openDialog } from '@/features/shell/feedback'
import { useT } from '@/lib/i18n'
import { useFirstFocus } from './focus'

interface Light { /** Verbo e alvo: "Parar Migrar o cadastro?". */ title: string; /** O verbo, no botão. */ verb: string; /** De onde é o alvo. Sem máquina (Parada geral), o texto diz onde vale. */ pc?: string; children?: ReactNode; /** Vem escrito quando não há mais nada a mostrar. */ message?: string }
/**
 * A confirmação simples (nível 1): parar uma sessão, Parada geral. Diz o verbo, o alvo e de onde ele é; o foco começa em Cancelar.
 *
 *   if (await confirmLight({ title: t('Parar {{title}}?', { title }), verb: t('Parar'), pc, message: … })) …
 *
 * O que muda a máquina não passa por aqui: é do catálogo, com prévia (runOp).
 */
export const confirmLight = (ask: Light) => openDialog(false, (finish, cancel) => <Question {...ask} finish={() => finish(true)} cancel={cancel} />)

function Question({ title, verb, pc, message, children, finish, cancel }: Light & { finish(): void; cancel(): void }) {
  const t = useT()
  const first = useFirstFocus<HTMLButtonElement>()
  return (
    <Dialog title={title} description={message} onClose={cancel} footer={<><Button ref={first} autoFocus onClick={cancel}>{t('Cancelar')}</Button><Button variant="solidDanger" onClick={finish}>{verb}</Button></>}>
      {pc || children ? <div className="grid gap-3 text-sm">{pc ? <Origin pc={pc} /> : null}{children}</div> : null}
    </Dialog>
  )
}
