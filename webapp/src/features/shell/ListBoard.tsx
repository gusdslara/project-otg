import { Armchair, List, SquareKanban } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Tabs } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { usePerson } from '@/live/machines'
import { keepSessionsView, viewPath, type SessionsView } from './nav'

/** As três formas de ver o mesmo trabalho: a lista das sessões, o quadro dos cards e a sala de quem está trabalhando. A escolha fica guardada: no celular, o item Sessões da barra abre como ficou. */
export function ListBoard({ value }: { value: SessionsView }) {
  const t = useT()
  const navigate = useNavigate()
  const person = usePerson()
  if (!person.may('sessions.view')) return null
  return <Tabs<SessionsView> label={t('Ver sessões em')} className="w-full sm:w-auto" value={value}
    items={[{ id: 'lista', label: <><List aria-hidden />{t('Lista')}</> }, ...(person.may('cards.view') ? [{ id: 'quadro' as const, label: <><SquareKanban aria-hidden />{t('Quadro')}</> }] : []), { id: 'sala', label: <><Armchair aria-hidden />{t('Sala')}</> }]}
    onChange={next => { keepSessionsView(next); void navigate(viewPath[next]) }} />
}
