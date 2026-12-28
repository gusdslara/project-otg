import { Boxes } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Brand } from '@/components/Brand'
import { Meter } from '@/components/Meter'
import { SituationChip } from '@/components/Situation'
import { Button } from '@/components/ui/button'
import { isAsleep } from '@/features/cloud/moment'
import { stamp, awaiting, whileAway } from '@/features/sessions/view'
import { chatPath } from '@/features/shell/nav'
import { openSheet } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { MEASURES } from '@/lib/measures'
import { situationInfo } from '@/lib/situations'
import { ago, useNow, when } from '@/lib/time'
import type { Situation } from '@/lib/types'
import { safeUrl } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import type { LastSeen, LastSession } from '../../../../shared/power'
import { useLast } from './data'

/** Só fora do ar há o que mostrar do que ficou guardado. Um painel sem banco não guarda nada, e aí a máquina vem sem power. */
export const usePortrait = (machine: MachineView): LastSeen | undefined => { const wanted = machine.state === 'offline' && Boolean(machine.power) && machine.can.includes('machines.view'), { data } = useLast(machine.id, wanted); return wanted ? data : undefined }

/** Como a máquina estava quando saiu do ar, para o painel seguir útil com ela desligada: as medidas, as conversas por título e o que servia. few: no bloco do Painel; listed: a página já mostra o que servia. */
export function Portrait({ machine, last, few, listed }: { machine: MachineView; last: LastSeen; few?: boolean; listed?: boolean }) {
  const t = useT(), now = useNow(60), [all, setAll] = useState(false), names = new Map(last.projects.map(project => [project.id, project.name])), asleep = isAsleep(machine)
  const units = (listed ? [] : last.units).filter(unit => unit.state !== 'stopped').sort((a, b) => Number(b.urls.length > 0) - Number(a.urls.length > 0) || a.name.localeCompare(b.name))
  const limit = all ? Infinity : few ? 3 : 8, more = Math.max(last.sessions.length, units.length) > limit
  return (
    <section aria-label={t('Como ela estava')} data-portrait={machine.id} className="@container grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3>{t('Como ela estava')}</h3><p className="text-[0.8rem] text-muted">{t('visto {{when}}', { when: when(last.at) })}</p></div>
      {asleep && machine.metrics ? <div className="grid gap-1"><div className="-mx-1 grid grid-cols-3 gap-x-1 gap-y-1.5 @min-[44rem]:grid-cols-6">{MEASURES.map(kind => <Meter key={kind} kind={kind} metrics={machine.metrics!} limits={machine.limits} onOpen={() => openSheet('medida', machine.id + '/' + kind)} />)}</div><p className="px-1 text-xs text-muted">{t('Medido {{when}}', { when: ago(machine.metrics.at, now) })}</p></div>
        : <Button size="sm" className="justify-self-start" onClick={() => openSheet('medida', machine.id + '/cpu')}>{t('Ver os gráficos')}</Button>}
      {last.sessions.length ? <div className="grid gap-1.5"><h4 className="text-[0.8rem] font-medium text-muted">{t('Últimas conversas')}</h4>
        <ul className="divide-y rounded-xl border bg-surface">{last.sessions.slice(0, limit).map(session => <Talk key={session.id} pc={machine.id} session={session} project={session.project ? names.get(session.project) ?? session.project : t('Conversa geral')} asleep={asleep} />)}</ul></div> : null}
      {units.length ? <div className="grid gap-1.5"><h4 className="text-[0.8rem] font-medium text-muted">{t('O que servia')}</h4>
        <ul className="divide-y rounded-xl border bg-surface">{units.slice(0, limit).map(unit => { const url = safeUrl(unit.urls[0]); return (
          <li key={unit.id} className="flex min-h-11 min-w-0 items-center gap-2.5 px-3 py-2 text-sm">{unit.brand ? <Brand id={unit.brand} title="" className="size-4.5" /> : <Boxes className="size-4.5 shrink-0 text-muted" aria-hidden />}
            <span className="grid min-w-0 flex-1"><span className="truncate">{unit.name}</span>{url ? <span className="truncate font-mono text-[0.76rem] text-muted">{url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span> : null}</span>
            {unit.state === 'failed' ? <span className="shrink-0 text-[0.8rem] text-danger">{t('caiu')}</span> : null}</li>
        ) })}</ul></div> : null}
      {more && !few ? <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setAll(true)}>{t('Ver tudo')}</Button> : null}
    </section>
  )
}
/** O título e o estado que o painel guardou. Aberta, a conversa diz que volta com a máquina e aceita a próxima mensagem. */
function Talk({ pc, session, project, asleep }: { pc: string; session: LastSession; project: string; asleep: boolean }) {
  const state = whileAway(session.state as Situation)
  return (
    <li><Link to={chatPath(pc, session.id)} className="flex min-h-11 min-w-0 items-center gap-2.5 px-3 py-2 text-sm hover:bg-surface-2"><Brand id={session.agent} title="" className="size-4.5" />
      <span className="grid min-w-0 flex-1"><span className="truncate">{session.title}</span><span className="truncate text-xs text-muted">{project} · {stamp(session.updatedAt)}</span></span>
      <SituationChip value={state} info={state === 'offline' && asleep ? awaiting : situationInfo(state)} short iconOnly /></Link></li>
  )
}
