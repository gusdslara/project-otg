import { useNavigate } from 'react-router'
import { Tabs } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { usePerson } from '@/live/machines'
import { keepSessionsView, sessionViews, viewPath, type SessionsView } from './nav'

/** As três formas de ver o mesmo trabalho: a lista das sessões, o quadro dos cards e o escritório de quem está trabalhando. A escolha fica guardada: no celular, o item Sessões da barra abre como ficou. */
export function ListBoard({ value }: { value: SessionsView }) {
  const t = useT()
  const navigate = useNavigate()
  const person = usePerson()
  if (!person.may('sessions.view')) return null
  return <Tabs<SessionsView> label={t('Ver sessões em')} className="w-full sm:w-auto" value={value}
    items={sessionViews.filter(item => !item.needs || person.may(item.needs)).map(({ id, label, icon: Icon }) => ({ id, label: <><Icon aria-hidden />{t(label)}</> }))}
    onChange={next => { keepSessionsView(next); void navigate(viewPath[next]) }} />
}
