import { ListChecks } from 'lucide-react'
import { LinkButton } from '@/components/ui/button'
import { useT } from '@/lib/i18n'
import { usePerson } from '@/live/machines'
import { administers, useGuide } from './api'

/** Quem parou o guia no meio o acha na Home, até terminar. */
export function SetupCard() {
  const t = useT(), person = usePerson(), { guide } = useGuide()
  if (guide?.firstUse.state !== 'pending' || !administers(person)) return null
  return <section aria-label={t('Primeiros passos')} className="flex flex-wrap items-center gap-3 rounded-xl border border-accent/40 bg-accent-soft px-4 py-3">
    <ListChecks className="size-5 shrink-0 text-accent-deep" aria-hidden /><p className="min-w-0 flex-1 basis-56 text-sm"><strong className="font-semibold">{t('Falta terminar a configuração')}</strong><span className="block text-muted">{t('Conecte as IAs, o GitHub e o primeiro projeto. Cada passo confere se deu certo.')}</span></p>
    <LinkButton href="#/comecar" variant="primary">{t('Continuar')}</LinkButton>
  </section>
}
