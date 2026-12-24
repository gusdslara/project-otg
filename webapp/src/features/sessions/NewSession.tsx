import { useNavigate } from 'react-router'
import { Dialog } from '@/components/ui/dialog'
import { chatPath } from '@/features/shell/nav'
import { createStore, useStore } from '@/lib/store'
import { StartComposer } from './StartComposer'

export interface NewSessionOptions { pc?: string; project?: string; agent?: string; text?: string; files?: File[] }
const request = createStore<NewSessionOptions | null>(null)
export const newSession = (options: NewSessionOptions = {}) => request.set(options)

export function NewSessionHost() {
  const options = useStore(request)
  const navigate = useNavigate()
  if (!options) return null
  return (
    <Dialog title="Nova sessão" wide onClose={() => request.set(null)}>
      <StartComposer {...options} autoFocus onStarted={(pc, id) => { request.set(null); void navigate(chatPath(pc, id)) }} />
    </Dialog>
  )
}
