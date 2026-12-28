import { useNavigate } from 'react-router'
import { Tabs } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { usePerson } from '@/live/machines'
import { keepSessionsView } from './nav'

/** No celular o Kanban é o Quadro de Sessões. A escolha fica guardada: o item Sessões da barra abre como ficou. */
export function ListBoard({ value }: { value: 'lista' | 'quadro' }) {
  const t = useT()
  const navigate = useNavigate()
  const person = usePerson()
  if (!person.may('sessions.view') || !person.may('cards.view')) return null
  return <Tabs<'lista' | 'quadro'> label={t('Ver sessões em')} className="w-full sm:w-56 lg:hidden" value={value} items={[{ id: 'lista', label: t('Lista') }, { id: 'quadro', label: t('Quadro') }]}
    onChange={next => { keepSessionsView(next); void navigate(next === 'quadro' ? '/kanban' : '/sessoes') }} />
}
