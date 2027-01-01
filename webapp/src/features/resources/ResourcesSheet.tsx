import { ChevronRight, ChevronsUp, Pause, Play, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Plate } from '@/components/Brand'
import { Bar } from '@/components/Meter'
import { Problem } from '@/components/Problem'
import { Elapsed } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Quiet } from '@/features/machines/MachineBlock'
import { Trouble, Waiting } from '@/features/machines/state'
import { attempt } from '@/features/shell/feedback'
import { chatPath } from '@/features/shell/nav'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { bytes, percent } from '@/lib/format'
import { useParentTitle } from '@/live/hooks'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { useMachine } from '@/live/machines'
import type { Readings, WorkItem } from '../../../../shared/resources'
import { cpuShare, gauges, holdNames, inTurn, pause, prefer, proceed, useResources } from './data'
import { PriorityButton } from './Priority'
import { RulesForm } from './RulesForm'

const TONE = { ok: 'muted', tight: 'warn', critical: 'danger' } as const

function Line({ pc, item, project, write, readings }: { pc: string; item: WorkItem; project?: string; write: boolean; readings: Readings }) {
  const t = useT(), cpu = cpuShare(item.cpu, readings), parent = useParentTitle(pc, item.parent)
  const what = item.hold ? (item.hold.started && item.hold.why !== 'person' ? t('Pausada') + ' · ' : '') + t(holdNames[item.hold.why]) : item.pausing ? t('Pausa no fim deste passo') : item.state === 'asking' ? t('Espera a sua resposta') : t('Em andamento')
  return (
    <li className={cn('grid gap-1.5 rounded-xl border bg-surface p-3', item.hold && 'border-dashed')}>
      <div className="flex min-w-0 items-start gap-2.5"><Plate id={item.agent} />
        <div className="min-w-0 flex-1"><Link to={chatPath(pc, item.id)} className="flex items-center font-medium leading-snug hover:underline pointer-coarse:min-h-11"><span className="line-clamp-2 [overflow-wrap:anywhere]">{item.title}</span></Link>
          <p className="flex flex-wrap gap-x-1.5 text-[0.8rem] text-muted"><span className="font-medium text-ink">{project ?? t('Conversa geral')}</span><span aria-hidden>·</span><span>{what}</span>{item.state === 'working' ? <Elapsed since={item.since} /> : null}</p>{item.parent ? <p className="truncate text-xs text-muted">{parent ? t('Subagente de {{title}}', { title: parent }) : t('Subagente')}</p> : null}</div></div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {item.progress === null ? null : <span className="tabular-nums">{t('{{percent}}% feito', { percent: item.progress })}</span>}
        {item.ram ? <span className="tabular-nums">{bytes(item.ram)}</span> : null}{cpu && cpu >= 0.5 ? <span className="tabular-nums">{t('CPU {{value}}', { value: percent(cpu) })}</span> : null}
        {item.card ? <span>{t('de um card')}</span> : null}
        {write ? <span className="-my-1 ml-auto flex items-center gap-1">
          <PriorityButton label={t('Prioridade de {{title}}', { title: item.title })} value={item.priority} own={item.project ? item.own : undefined} follow={Boolean(item.project)} onPick={value => void attempt(() => prefer(pc, value, { sessions: [item.id] }))} />
          {item.hold || item.pausing ? <IconButton icon={Play} label={t('Continuar agora: {{title}}', { title: item.title })} onClick={() => void attempt(() => proceed(pc, item.id))} />
            : item.card || item.state !== 'working' ? null : <IconButton icon={Pause} label={t('Pausar {{title}}', { title: item.title })} onClick={() => void attempt(() => pause(pc, item))} />}</span> : null}
      </div>
    </li>
  )
}

/** lado=recursos:<máquina>: o que a máquina tem, quem trabalha e quem espera, na ordem da vez, e os limites. */
export default function ResourcesSheet({ pc }: SheetProps) {
  const t = useT(), machine = useMachine(pc), { data, error, refetch } = useResources(pc), [limits, setLimits] = useState(false)
  const write = machine.can.includes('sessions.write'), names = new Map(data?.projects.map(item => [item.id, item.name]))
  const others = data?.projects.filter(item => item.priority !== 'normal') ?? [], working = data?.items.some(item => item.state !== 'held')
  const [all, setAll] = useState(false), listed = all ? data?.projects ?? [] : others
  return (
    <Sheet title={t('Vez e recursos')} pc={pc}>
      {machine.outdated || machine.state !== 'online' ? <Problem error={undefined} pc={pc} /> : error && !data ? <Trouble error={error} pc={pc} what={t('Não deu para ler o que a máquina faz agora.')} retry={refetch} /> : !data ? <Waiting /> : <div className="@container grid gap-6">
        <section aria-label={t('Recursos')} className="grid gap-3">
          <p data-tone={TONE[data.level]} className={cn('text-sm', data.level !== 'ok' && 'font-medium text-tone-ink')}>{!data.rules.on ? t('A proteção está desligada: tudo começa na hora e nada é pausado.') : data.level === 'critical' ? t('No limite: quem tem menos prioridade pausa até haver folga.') : data.level === 'tight' ? t('Apertada: quem trabalha continua, e nada novo começa.') : t('Com folga: tudo pode trabalhar.')}</p>
          {gauges(data.readings, data.rules).map(item => <div key={item.id} data-tone={TONE[item.level]} className="grid gap-1"><p className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm"><span className="font-medium">{item.label}</span><span className="tabular-nums text-muted">{item.value}</span></p><Bar percent={item.percent} /><p className="text-xs text-muted">{item.rule}</p></div>)}
          {data.readings.swap === false ? <p className="text-xs text-muted">{t('Esta máquina não tem swap: sem memória, o sistema encerra programas. Por isso a memória é vigiada a cada 3 segundos.')}</p> : null}
        </section>
        <section aria-label={t('A vez')} className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2"><h3 className="flex-1">{t('A vez')}</h3>{write && working ? <Button size="sm" icon={ChevronsUp} onClick={() => void attempt(() => prefer(pc, 'now', { working: true }))}>{t('Priorizar quem trabalha')}</Button> : null}</div>
          {data.items.length ? <ol className="grid gap-2">{inTurn(data.items).map(item => <Line key={item.id} pc={pc} readings={data.readings} item={item} project={item.project ? names.get(item.project) ?? item.project : undefined} write={write} />)}</ol> : <Quiet>{t('Ninguém trabalha nem espera nesta máquina.')}</Quiet>}
          {data.others ? <p className="text-xs text-muted">{t('Mais {{count}} conversas de outras pessoas.', { count: data.others })}</p> : null}
        </section>
        {data.projects.length ? <section aria-label={t('Prioridade dos projetos')} className="grid gap-1"><div className="flex items-center gap-2"><h3 className="flex-1">{t('Prioridade dos projetos')}</h3>{write ? <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('Mostrar menos') : t('Mudar')}</Button> : null}</div>
          {listed.length ? <ul className="grid">{listed.map(item => <li key={item.id} className="flex min-h-11 items-center gap-2"><span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>{write ? <PriorityButton label={t('Prioridade de {{title}}', { title: item.name })} value={item.priority} onPick={value => void attempt(() => prefer(pc, value, { projects: [item.id] }))} /> : null}</li>)}</ul>
            : <p className="text-sm text-muted">{t('Todos com a prioridade normal.')}</p>}</section> : null}
        <section className="grid gap-3 border-t pt-4">
          <button type="button" aria-expanded={limits} onClick={() => setLimits(!limits)} className="flex min-h-11 items-center gap-2 text-left font-medium"><SlidersHorizontal className="size-4 text-muted" aria-hidden /><span className="flex-1">{t('Limites')}</span><ChevronRight className={cn('size-4 text-muted transition-transform', limits && 'rotate-90')} aria-hidden /></button>
          {limits ? <>{machine.can.includes('machines.manage') ? null : <p className="text-sm text-muted">{t('Só quem administra a máquina muda os limites.')}</p>}<RulesForm pc={pc} rules={data.rules} disabled={!machine.can.includes('machines.manage')} /></> : null}
        </section>
      </div>}
    </Sheet>
  )
}
