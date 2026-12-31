import { useQueryClient } from '@tanstack/react-query'
import { Info, Timer, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button, IconButton, LinkButton } from '@/components/ui/button'
import { access } from '@/features/auth/access'
import { useCloudSend, useWatch } from '@/features/cloud/data'
import { useMachineClock } from '@/features/machines/trail'
import { usePowerDialog } from '@/features/ops/PowerPreview'
import { attempt, toast } from '@/features/shell/feedback'
import { machinePath } from '@/features/shell/nav'
import { errorText, said } from '@/lib/api'
import { msg, tr, useT } from '@/lib/i18n'
import { clock, remaining } from '@/lib/time'
import { machinesKey, useMachines, type MachineView } from '@/live/machines'
import { hourOf, postpone } from './data'

export const isWarned = ({ state, power }: Pick<MachineView, 'state' | 'power'>) => state === 'online' && power?.idle?.phase === 'warning'
/** Por que o botão da notificação abriu o painel em vez de adiar (public/sw.js). */
const NOTICES: Record<string, string> = {
  'nao-adiou': msg('Nada foi adiado: o botão do aviso só funciona com o painel aberto e com a sua conta. Adie por aqui, se ainda for preciso.'),
  passou: msg('Nada foi adiado: o prazo deste aviso já tinha passado.'),
}

const STALE = 5000
/** A contagem de cada máquina que vai parar sozinha, em qualquer tela. Quem não trabalha nela só lê. */
export function Strip() {
  const t = useT(), { machines } = useMachines(), warned = machines.filter(isWarned)
  const [params, setParams] = useSearchParams(), notice = NOTICES[params.get('aviso') ?? '']
  usePushButtons(machines)
  useFallen(machines)
  // "Parar agora", no aviso do sistema, só abre a confirmação de sempre.
  const ask = usePowerDialog(), stopping = machines.find(item => item.id === params.get('parar')), latest = useRef(ask)
  useEffect(() => { latest.current = ask })
  useEffect(() => { if (!stopping) return; setParams(old => { old.delete('parar'); return old }, { replace: true }); const stop = stopping.power?.can.stop; if (stop?.ready) void latest.current(stopping, 'stop'); else toast(tr('{{machine}} não foi parada: {{why}}', { machine: stopping.name, why: stop?.reason || tr('seu acesso não permite parar esta máquina.') }), 'warn') }, [stopping, setParams])
  // Uma conversa que começa cancela o aviso: a faixa sai em segundos, e não na próxima leitura.
  useWatch(warned.length > 0)
  if (!warned.length && !notice) return null
  return (
    <section aria-label={warned.some(({ power }) => power!.idle!.asleep) ? t('Vai desligar sozinha') : t('Vai parar por falta de uso')} className="grid shrink-0 divide-y divide-line-strong/50 border-b bg-warn-soft">
      {notice ? <div className="flex items-center gap-2.5 px-3 py-1 text-sm sm:px-4"><Info className="size-4 shrink-0 text-warn" aria-hidden /><p role="alert" className="min-w-0 flex-1 py-1">{t(notice)}</p><IconButton icon={X} label={t('Fechar o aviso')} onClick={() => setParams(old => { old.delete('aviso'); return old }, { replace: true })} /></div> : null}
      {warned.map(machine => <Counting key={machine.id} machine={machine} />)}
    </section>
  )
}

function Counting({ machine }: { machine: MachineView }) {
  const t = useT(), send = useCloudSend(), ask = usePowerDialog(), now = useMachineClock(machine.id), { until = now, why, asleep } = machine.power!.idle!, left = until - now
  const [open, setOpen] = useState(false), [busy, setBusy] = useState<'delay' | 'today'>()
  const put = (action: 'delay' | 'today') => attempt(async () => { setBusy(action); try { toast(await postpone(send, machine, action)) } finally { setBusy(undefined) } })
  const works = machine.can.includes('sessions.write'), stop = machine.power!.can.stop
  return (
    <div data-strip={machine.id} className="grid gap-1 px-3 py-2 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-2.5 text-sm"><Timer className="size-4 shrink-0 text-warn" aria-hidden />
          <p role="status" className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="font-medium">{asleep ? left > 0 ? t('{{machine}} desliga às {{time}}, no horário programado.', { machine: machine.name, time: clock(until) }) : t('{{machine}} vai desligar agora, no horário programado.', { machine: machine.name })
            : left > 0 ? t('{{machine}} para às {{time}} por falta de uso.', { machine: machine.name, time: clock(until) }) : t('{{machine}} vai parar agora por falta de uso.', { machine: machine.name })}</span>{' '}
            <button type="button" aria-expanded={open} className="hit text-muted underline hover:text-ink" onClick={() => setOpen(!open)}>{t('Por quê?')}</button></p>
          {left > 0 ? <span aria-hidden className="shrink-0 font-mono text-base font-semibold tabular-nums">{remaining(until, now)}</span> : null}</div>
        {works || stop.ready ? <div className="flex flex-wrap gap-2">
          {works ? <><Button size="sm" variant="primary" busy={busy === 'delay'} disabled={Boolean(busy)} onClick={() => void put('delay')}>{t('Adiar 1 h')}</Button><Button size="sm" busy={busy === 'today'} disabled={Boolean(busy)} onClick={() => void put('today')}>{t('Hoje não')}</Button></> : null}
          {stop.ready ? <Button size="sm" variant="ghost" onClick={() => void ask(machine, 'stop')}>{t('Parar agora')}</Button> : null}
        </div> : null}
      </div>
      {open ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-6.5 text-[0.82rem] text-muted"><p className="min-w-0">{why ? said(why) + ' ' : ''}{asleep ? t('Ela fica desligada até {{time}}. Se ainda precisar dela, adie por aqui.', { time: hourOf(asleep) }) : t('Qualquer conversa, card, terminal ou pessoa usando a máquina cancela a parada.')}</p>{machine.can.includes('machines.manage') ? <LinkButton size="sm" variant="link" href={'#' + machinePath(machine.id, 'ajustes')}>{t('Ver a regra')}</LinkButton> : null}</div> : null}
    </div>
  )
}

/** A conexão cai segundos antes da próxima leitura da lista, e é a lista que sabe se a máquina foi parada: sem isto a tela diria "sem conexão" até lá. */
function useFallen(machines: MachineView[]) {
  const queries = useQueryClient(), away = machines.filter(({ state, power }) => power && state === 'offline').map(machine => machine.id).join()
  useEffect(() => { if (away) void queries.invalidateQueries({ queryKey: machinesKey }) }, [away, queries])
}

/** A notificação do sistema não tem credencial: quem adia é uma tela aberta, e ela responde ao service worker o que aconteceu. */
function usePushButtons(machines: MachineView[]) {
  const send = useCloudSend(), latest = useRef({ machines, send })
  useEffect(() => { latest.current = { machines, send } })
  useEffect(() => {
    const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined
    if (!worker) return
    const answer = (event: MessageEvent<{ type?: string; machine?: string; action?: string; at?: number }>) => {
      const { type, machine: id, action, at = 0 } = event.data ?? {}, port = event.ports[0]
      if (type !== 'power' || !port || !id || (action !== 'delay' && action !== 'today') || !access.get().devices.length) return
      // Uma aba congelada só lê o pedido quando acorda: quem tocou já soube que nada foi adiado.
      if (Date.now() - at > STALE) return
      port.postMessage({ taken: true })
      const { machines, send } = latest.current
      postpone(send, { id, name: machines.find(item => item.id === id)?.name ?? id }, action).then(body => port.postMessage({ done: true, title: tr('Parada adiada'), body }), (error: unknown) => { port.postMessage({ done: false }); toast(tr('Nada foi adiado: {{reason}}', { reason: errorText(error) }), 'error') })
    }
    worker.addEventListener('message', answer)
    return () => worker.removeEventListener('message', answer)
  }, [])
}
