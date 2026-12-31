import { useNavigate } from 'react-router'
import { Dialog } from '@/components/ui/dialog'
import { chatPath } from '@/features/shell/nav'
import { useT } from '@/lib/i18n'
import { createStore, useStore } from '@/lib/store'
import { StartComposer } from './StartComposer'

/** general: conversa sem projeto, direto na máquina. on: a máquina em que começar, quando não é a do projeto pedido. */
export interface NewSessionOptions { pc?: string; project?: string; on?: string; general?: boolean; agent?: string; text?: string; files?: File[] }
const request = createStore<NewSessionOptions | null>(null)
export const newSession = (options: NewSessionOptions = {}) => request.set(options)

export function NewSessionHost() {
  const t = useT()
  const options = useStore(request)
  const navigate = useNavigate()
  if (!options) return null
  return (
    <Dialog title={options.general ? t('Pedir algo') : t('Nova sessão')} wide onClose={() => request.set(null)}>
      <StartComposer {...options} autoFocus onLeave={() => request.set(null)} onStarted={(pc, id) => { request.set(null); void navigate(chatPath(pc, id)) }} />
    </Dialog>
  )
}
