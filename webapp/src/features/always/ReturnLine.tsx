import { PlugZap, X } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { useMachineClock } from '@/features/machines/trail'
import { useT } from '@/lib/i18n'
import { createStore, saved, useStore } from '@/lib/store'
import { duration, when } from '@/lib/time'
import type { MachineView } from '@/live/machines'
import { useAlways } from './data'

const DAY = 24 * 3_600_000, MINUTE = 60_000
const keyOf = (pc: string) => 'otg-return/' + pc
/** Qual partida já foi vista, por máquina: o bloco e a Visão geral somem juntos, e só neste navegador. */
const seen = createStore<Record<string, string>>({})
function see(pc: string, boot: string) { saved.set(keyOf(pc), boot); seen.set(all => ({ ...all, [pc]: boot })) }

/** Depois de um reinício: "Voltou hoje às 09:12. OTG em 40 s · 6 de 6 serviços · 3 conversas retomadas". Some quando a pessoa fecha ou em 24 h. */
export function ReturnLine({ machine }: { machine: MachineView }) {
  const t = useT()
  const now = useMachineClock(machine.id, 60)
  const recent = Boolean(machine.bootedAt) && now - machine.bootedAt! < DAY
  const { data } = useAlways(machine, recent)
  const closed = useStore(seen)[machine.id] ?? saved.get(keyOf(machine.id))
  const boot = data?.boot
  if (!recent || !boot || now - boot.machineAt >= DAY || closed === String(boot.machineAt)) return null
  const { units, sessions, cards } = boot, missing = units?.missing.filter(item => !item.unsure) ?? [], unsure = units?.missing.filter(item => item.unsure) ?? []
  const facts = [
    t('OTG em {{time}}', { time: duration(boot.otgAt - boot.machineAt) }),
    units ? t('{{back}} de {{count}} serviços', { back: units.back, count: units.total }) : '',
    sessions ? t('{{count}} conversas retomadas', { count: sessions }) : '',
    cards?.back ? t('{{count}} cards continuaram', { count: cards.back }) : '', cards?.asking ? t('{{count}} cards esperam você', { count: cards.asking }) : '',
    // A conferência leva até 5 min. Se ela nunca terminou, a linha não promete para sempre.
    !boot.checkedAt && now - boot.otgAt < 6 * MINUTE ? t('conferindo o que voltou') : '',
  ].filter(Boolean)
  return (
    <div role="status" data-return data-tone={missing.length ? 'danger' : unsure.length ? 'warn' : 'ok'} className="flex min-w-0 items-start gap-2.5 rounded-lg bg-surface-2 py-2 pl-3 pr-1 text-sm">
      <PlugZap className="mt-0.5 size-4 shrink-0 text-tone" aria-hidden />
      <div className="grid min-w-0 flex-1 gap-0.5"><p><span className="font-medium">{t('Voltou {{when}}.', { when: when(boot.otgAt) })}</span> <span className="text-muted">{facts.join('\xa0· ')}</span></p>
        {missing.length ? <p className="[overflow-wrap:anywhere]">{t('Não voltou: {{names}}', { names: missing.map(item => item.name).join(', ') })}</p> : null}
        {unsure.length ? <p className="[overflow-wrap:anywhere]">{t('Não deu para conferir: {{names}}', { names: unsure.map(item => item.name).join(', ') })}</p> : null}</div>
      <IconButton icon={X} label={t('Fechar o aviso da volta')} className="-my-1 size-8 shrink-0" onClick={() => see(machine.id, String(boot.machineAt))} />
    </div>
  )
}
