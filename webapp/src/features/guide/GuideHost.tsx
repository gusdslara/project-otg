import { GraduationCap } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Hint } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { usePerson } from '@/live/machines'
import { administers, useGuide } from './api'
import { example } from './demo/state'
import { SpotHost } from './spot/SpotHost'
import { TourCard } from './TourCard'

/**
 * O que o guia faz sozinho, sempre a partir da Home e uma vez só: levar quem acabou de criar este OTG aos primeiros passos e, com tudo
 * configurado, oferecer o tutorial. Um link que abriu outra tela (uma notificação, uma conversa) nunca é interrompido.
 */
export function GuideHost() {
  const { pathname, search } = useLocation(), navigate = useNavigate(), person = usePerson(), { guide, change } = useGuide(), led = useRef(false), shown = useStore(example)
  // Com os exemplos do tutorial na tela, o guia não chama para nada.
  const home = pathname === '/' && !search && !shown, admin = administers(person), setting = guide?.firstUse.state === 'pending' && admin
  const lead = home && setting && guide.firstUse.step === null
  useEffect(() => { if (lead && !led.current) { led.current = true; void navigate('/comecar') } }, [lead, navigate])
  const offer = home && guide && !setting && !guide.tutorial.offered
  const answer = (go: boolean) => { void change({ tutorial: { offered: true } }).catch(() => {}); if (go) void navigate('/tutorial') }
  return <><TourCard /><SpotHost />{offer ? <Offer answer={answer} /> : null}</>
}
function Offer({ answer }: { answer(go: boolean): void }) {
  const t = useT()
  return (
    <Dialog title={t('Quer conhecer o OTG?')} onClose={() => answer(false)} footer={<><Button variant="ghost" onClick={() => answer(false)}>{t('Agora não')}</Button><Button variant="primary" icon={GraduationCap} onClick={() => answer(true)}>{t('Começar o tutorial')}</Button></>}>
      <div className="grid gap-2"><p>{t('O tutorial mostra como usar cada parte, em passos curtos. Você para quando quiser, e ele continua de onde parou.')}</p><Hint>{t('Ele fica sempre no menu da sua conta, em Tutorial.')}</Hint></div>
    </Dialog>
  )
}
