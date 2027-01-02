import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useStore } from '@/lib/store'
import { usePerson } from '@/live/machines'
import { useGuide } from '../api'
import { courseFor } from '../course'
import { example } from '../demo/state'
import { courseOf } from '../progress'
import { endTour, showStep, tour } from '../stage'
import { entryOf, screenOf, screensFor, taughtBy } from './screens'
import { Spotlight } from './Spotlight'
import { origin, returned } from './tour'

/** O destaque da tela do passo em curso, quando ela tem um. "Entendi" marca o que a tela ensinou e segue para a próxima; sair volta ao curso. */
export function SpotHost() {
  const { step } = useStore(tour), on = useStore(example), person = usePerson(), { guide, change } = useGuide(), navigate = useNavigate(), { pathname } = useLocation()
  const screen = screenOf(step?.route), arrived = useRef('')
  // Voltar do navegador, ou um endereço digitado, tira a pessoa da tela do destaque: o tutorial acaba ali, com tudo de volta ao que é dela.
  useEffect(() => {
    if (!screen || !on) { arrived.current = ''; return }
    if (pathname === screen.route) arrived.current = screen.id
    else if (arrived.current === screen.id) endTour()
  }, [screen, on, pathname])
  if (!step || !screen || !on || pathname !== screen.route) return null
  const modules = courseFor(person.may), screens = screensFor(person.may).filter(item => entryOf(item, modules)), at = Math.max(0, screens.indexOf(screen)), after = screens[at + 1]
  const exit = () => { const back = origin.get(); returned.set(true); endTour(); void navigate(back) }
  const forward = () => {
    const see = taughtBy(screen, modules), entry = after && entryOf(after, modules)
    const done = courseOf(modules, { seen: [...guide?.tutorial.seen ?? [], ...see], last: null }).done
    if (see.length) void change({ tutorial: { see, ...(entry ? { last: entry.id } : {}), ...(done ? { finished: true } : {}) } }).catch(() => {})
    if (entry) showStep(entry); else { returned.set(true); endTour(); void navigate('/tutorial') }
  }
  return <Spotlight key={screen.id} screen={screen} focus={step.target} at={at} total={screens.length} onNext={forward} onExit={exit} />
}
