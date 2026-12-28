import { LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { offText } from '@/features/cloud/moment'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { safeUrl } from '@/lib/utils'
import { useMachine } from '@/live/machines'
import { useDevAct } from './data'

/**
 * ?abrir=<servidor>: o porteiro mandou para cá quem abriu um endereço de dev sem entrada. Com a pessoa já dentro do painel, ela volta
 * para o endereço com uma entrada de uso único. O servidor confere de novo se ela alcança o projeto.
 */
export function GateVisit({ pc }: { pc: string }) {
  const id = new URLSearchParams(useLocation().search).get('abrir')
  return id ? <Visit key={id} pc={pc} id={id} /> : null
}
function Visit({ pc, id }: { pc: string; id: string }) {
  const t = useT()
  const machine = useMachine(pc), online = machine.state === 'online'
  const act = useDevAct(pc)
  const [failed, setFailed] = useState<string>()
  const asked = useRef(false)
  const go = async () => {
    setFailed(undefined)
    try {
      const reply = await act({ action: 'ticket', id }), url = 'url' in reply ? safeUrl(reply.url) : undefined
      if (url) location.replace(url); else setFailed('')
    } catch (failure) { setFailed(errorText(failure)) }
  }
  useEffect(() => { if (online && !asked.current) { asked.current = true; void go() } })
  if (failed !== undefined) return <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2 text-sm"><p className="min-w-0 flex-1 basis-48">{t('Não deu para abrir o servidor de dev.')} {failed}</p><Button size="sm" onClick={() => void go()}>{t('Tentar de novo')}</Button></div>
  if (!online) return <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{offText(machine)} {t('O servidor de dev abre quando ela voltar.')}</p>
  return <p role="status" className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm"><LoaderCircle className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{t('Abrindo o servidor de dev…')}</p>
}
