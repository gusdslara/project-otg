import { ArrowRight, X } from 'lucide-react'
import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Button, IconButton } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { usePerson } from '@/live/machines'
import { useGuide } from './api'
import { courseFor } from './course'
import { courseOf } from './progress'
import { screenOf } from './spot/screens'
import { endTour, showStep, tour } from './stage'

/** O passo do tutorial por cima da tela de que ele fala. Não cobre nem trava nada: a pessoa usa a tela enquanto lê. */
export function TourCard() {
  const t = useT(), navigate = useNavigate(), { pathname } = useLocation(), { step } = useStore(tour), person = usePerson(), { guide, change } = useGuide()
  const inCourse = pathname.startsWith('/tutorial')
  useEffect(() => { if (inCourse) endTour() }, [inCourse])
  // A tela que tem destaque (spot/) mostra tudo de uma vez, no lugar deste cartão.
  if (!step || inCourse || screenOf(step.route)) return null
  const { steps } = courseOf(courseFor(person.may), guide?.tutorial ?? { seen: [], last: null }), at = steps.findIndex(item => item.step.id === step.id), next = steps[at + 1]?.step
  const back = () => { endTour(); void navigate('/tutorial/' + step.id) }
  const forward = () => {
    void change({ tutorial: { see: [step.id], ...(next ? { last: next.id } : {}) } }).catch(() => {})
    if (next) showStep(next); else { endTour(); void navigate('/tutorial') }
  }
  return (
    <section aria-label={t('Tutorial')} data-tour={step.id} className="fixed inset-x-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 mx-auto grid max-w-md animate-sheet gap-2 rounded-2xl border bg-surface p-4 shadow-lift lg:bottom-5 lg:left-auto lg:right-5 lg:mx-0 lg:w-96">
      <div className="flex items-start gap-2"><p className="min-w-0 flex-1" role="status"><span className="block text-xs text-muted">{t('Passo {{index}} de {{total}}', { index: at + 1, total: steps.length })}</span><strong className="font-semibold">{t(step.title)}</strong></p><IconButton icon={X} label={t('Fechar o tutorial')} className="-mr-2 -mt-1.5" onClick={endTour} /></div>
      <div className="grid max-h-[30dvh] gap-2 overflow-y-auto text-sm text-muted" tabIndex={0} role="group" aria-label={t('O que este passo ensina')}>{step.text.map(text => <p key={text}>{t(text)}</p>)}</div>
      <div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="ghost" onClick={back}>{t('Voltar ao curso')}</Button><Button size="sm" variant="primary" onClick={forward}>{next ? t('Próximo') : t('Concluir')}<ArrowRight aria-hidden /></Button></div>
    </section>
  )
}
