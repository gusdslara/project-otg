import { IconButton } from '@/components/ui/button'
import { newSession } from '@/features/sessions/NewSession'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { usePerson } from '@/live/machines'
import { NewSessionIcon } from './nav'

/** Nova sessão no canto direito do topo, em toda tela do celular, também na conversa, no terminal e na área de trabalho. No computador ela está na barra lateral. */
export function NewButton({ className }: { className?: string }) {
  const t = useT(), person = usePerson()
  return person.may('sessions.write') ? <IconButton data-tutorial="nova" icon={NewSessionIcon} variant="primary" label={t('Nova')} className={cn('shrink-0 lg:hidden', className)} onClick={() => newSession()} /> : null
}
