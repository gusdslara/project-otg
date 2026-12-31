import { useNavigate } from 'react-router'
import { Tabs } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { usePerson } from '@/live/machines'
import { useMedia, WIDE } from './media'
import { sessionViews, viewPath, type SessionsView } from './nav'

/** As três formas de ver o mesmo trabalho: a lista das sessões, o quadro dos cards e o escritório de quem está trabalhando. No celular cada uma é um item da barra de baixo, e isto não aparece. */
export function ListBoard({ value }: { value: SessionsView }) {
  const t = useT()
  const navigate = useNavigate()
  const person = usePerson(), wide = useMedia(WIDE)
  if (!wide || !person.may('sessions.view')) return null
  return <Tabs<SessionsView> label={t('Ver sessões em')} className="w-full sm:w-auto" value={value}
    items={sessionViews.filter(item => !item.needs || person.may(item.needs)).map(({ id, label, icon: Icon }) => ({ id, label: <><Icon aria-hidden />{t(label)}</> }))}
    onChange={next => void navigate(viewPath[next])} />
}
