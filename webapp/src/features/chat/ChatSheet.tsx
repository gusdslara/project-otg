import { Maximize2 } from 'lucide-react'
import { useNavigate } from 'react-router'
import { LinkButton } from '@/components/ui/button'
import { chatPath } from '@/features/shell/nav'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { useFleet } from '@/live/hooks'
import { ChatView } from './ChatView'

/** lado=conversa:<máquina>/<conversa>: a conversa sem sair da tela, com o caminho para a tela cheia. */
export default function ChatSheet({ pc, item, onClose }: SheetProps) {
  const t = useT()
  const navigate = useNavigate()
  const title = useFleet(true).sessions.find(row => row.pc === pc && row.id === item)?.title
  return (
    <Sheet flush title={title ?? t('Conversa')} pc={pc} footer={<LinkButton variant="ghost" icon={Maximize2} href={'#' + chatPath(pc, item)}>{t('Abrir inteira')}</LinkButton>}>
      <ChatView pc={pc} id={item} several={false} bare onClose={onClose} onReplaced={next => void navigate(chatPath(pc, next))} />
    </Sheet>
  )
}
