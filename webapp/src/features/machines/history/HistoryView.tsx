import { useQueries } from '@tanstack/react-query'
import { ChartLine, Sparkles, Table2 } from 'lucide-react'
import { lazy, Suspense, useMemo, useState } from 'react'
import { Problem } from '@/components/Problem'
import { Hint, Skeletons, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { isResting } from '@/features/cloud/moment'
import { askAi, mayAsk } from '@/features/tasks/ask'
import { request, rootRequest, said } from '@/lib/api'
import { HISTORY, type History, type Range, type Series } from '@/lib/contract'
import { msg, useT } from '@/lib/i18n'
import { measureLabel, type Measure } from '@/lib/measures'
import { ago, clock, dayName, isToday, when } from '@/lib/time'
import { useDevice } from '@/live/hooks'
import { keys } from '@/live/live'
import type { MachineView } from '@/live/machines'
import { LATE, useMachineClock } from '../trail'
import { broken, moments, rangeLabel, scaleOf, seriesName, seriesOf, summary, type Moment } from './model'
import { useWindow } from './window'

const Chart = lazy(() => import('./Chart'))
const TINT = ['bg-accent', 'bg-[var(--tok-key)]']

/** A última leitura ao vivo: quando a máquina a fez e o que ela diz, já escrito, um texto por linha do gráfico. */
export interface Now { at: number; texts: (string | undefined)[] }

/** Lê o histórico de uma medida, da máquina ou de um projeto dela. A rede são duas leituras. Com ela fora do ar, quem responde é o painel, que guardou as medidas da máquina inteira. */
export function useHistory(machine: Pick<MachineView, 'id' | 'state' | 'outdated' | 'power'>, kind: Measure, range: Range, project?: string) {
  const device = useDevice(machine.id)
  const online = machine.state === 'online', kept = !online && Boolean(machine.power) && !project, enabled = Boolean(device) && !machine.outdated && (online || kept)
  const read = (series: Series) => ({
    queryKey: keys.machine(machine.id, ['history', series, range, project ?? ''].join('/')), enabled, staleTime: 30_000, retry: false, refetchInterval: range === '1h' ? 30_000 : 60_000,
    queryFn: ({ signal }: { signal: AbortSignal }) => kept ? rootRequest<History>(device!, 'machines/' + encodeURIComponent(machine.id) + '/history?series=' + series + '&range=' + range, undefined, { signal, keepSession: true })
      : request<History>(device!, 'machine/history?series=' + series + '&range=' + range + (project ? '&project=' + encodeURIComponent(project) : ''), undefined, { signal }),
  })
  return useQueries({ queries: seriesOf(kind).map(read) })
}

/**
 * O histórico de uma medida: a janela, agora, média e pico, o gráfico (ou a tabela com os mesmos números) e o que o OTG fez no período.
 * Serve à máquina e a um projeto: com project, valem as séries e as janelas que se guardam por projeto.
 *
 *   <HistoryView machine={machine} kind="ram" now={{ at: metrics.at, texts: ['16,1 GB'] }} />
 *   <HistoryView machine={machine} kind="cpu" project={project.id} name={project.name} />
 *
 * "Agora" é só a leitura ao vivo e recente. A que parou diz há quanto tempo; sem nenhuma, fica a última média guardada, com a hora dela.
 * Se a máquina cai com ele aberto, o que já foi lido continua na tela.
 *
 * A janela fica no endereço (&janela=7d). Os botões de tabela e de perguntar vêm junto; num painel lateral, use footer para levá-los ao rodapé.
 */
export function HistoryView({ machine, kind, project, name, now, children }: {
  machine: MachineView; kind: Measure; project?: string; /** O nome do projeto, para a pergunta à IA. */ name?: string
  now?: Now; /** Entre o gráfico e os botões. */ children?: React.ReactNode
}) {
  const t = useT()
  const scope = project ? 'project' : 'machine'
  const [range, setRange] = useWindow(scope)
  const [table, setTable] = useState(false)
  const found = useHistory(machine, kind, range, project)
  const lists = found.map(result => result.data)
  const ready = lists.every(Boolean)
  const clockThere = useMachineClock(machine.id, 5)
  const away = machine.state !== 'online'
  // Os dados de cada série só trocam de objeto quando chega leitura nova: o gráfico não é refeito a cada medida ao vivo.
  const [first, second] = lists
  const view = useMemo(() => {
    const all = [first, second].filter(item => item !== undefined)
    if (!all.length) return
    const list = moments(all), stepMs = all[0]!.stepMs
    const highest = Math.max(0, ...list.flatMap(moment => moment.values.map(value => value ? Math.max(value[0], value[1]) : 0)))
    return { list, drawn: broken(list, stepMs), scale: scaleOf(kind, highest, all[0]!.limit, Boolean(project)), since: all[0]!.since, stepMs, marks: all[0]!.marks, times: all[0]!.marks.map(mark => mark.at) }
  }, [first, second, kind, project])
  const label = t(measureLabel[kind])
  const names = useMemo(() => seriesOf(kind).map(seriesName), [kind])
  const error = found.find(result => result.error)?.error
  const start = view?.list[0]?.at
  const drawn = Boolean(view && ready && !machine.outdated && view.list.length > 1)
  const late = view && start !== undefined && start - view.since > view.stepMs * 3
  const sums = view ? names.map((_, index) => summary(view.list, index)) : []
  const peakTime = (at: number) => isToday(at) ? clock(at) : when(at)
  /** O primeiro número da linha: a leitura ao vivo ou, sem ela, a última média, nunca uma com o nome da outra. */
  const latest = (index: number) => {
    const text = now?.texts[index]
    if (now && text !== undefined) return clockThere - now.at > LATE || away ? <Figure name={t('Última medida')} value={text} hint={ago(now.at, clockThere)} /> : <Figure name={t('Agora')} value={text} />
    const last = view?.list.findLast(moment => moment.values[index])
    return last ? <Figure name={t('Última média')} value={view!.scale.text(last.values[index]![0])} hint={when(last.at)} /> : <Figure name={t('Agora')} value="–" />
  }
  const ask = () => {
    const what = names.map((series, index) => { const sum = sums[index]; return sum && view ? t('{{measure}}: média {{average}}, pico {{peak}} em {{when}}', { measure: series || label, average: view.scale.text(sum.average), peak: view.scale.text(sum.peak), when: when(sum.peakAt) }) : '' }).filter(Boolean).join('\n')
    askAi(machine.id, (name ? t('Veja o uso de {{measure}} do projeto {{name}} nesta máquina ({{range}}) e diga o que explica estes números. Não mude nada sem perguntar.', { measure: label, name, range: t(rangeLabel[range]) }) : t('Veja o uso de {{measure}} desta máquina ({{range}}) e diga o que explica estes números. Não mude nada sem perguntar.', { measure: label, range: t(rangeLabel[range]) })) + '\n\n' + what)
  }
  return (
    <div className="@container grid gap-4">
      <Tabs<Range> label={t('Período')} value={range} onChange={setRange} items={HISTORY[scope].ranges.map(id => ({ id, label: t(rangeLabel[id]) }))} />
      {error && !ready ? <Problem error={error} pc={machine.id} retry={() => Promise.all(found.map(result => result.refetch()))} />
        : machine.outdated || (away && !ready && (project || !machine.power)) ? <Problem error={undefined} pc={machine.id} />
        : !view || !ready ? <Skeletons count={1} className="h-52" />
        : view.list.length < 2 ? <Hint>{t('Ainda não há histórico para esta janela. A medida começa a ser guardada quando a máquina conecta.')}</Hint> : <>
          {away ? <Hint role="status">{t(isResting(machine.power) ? msg('Parada. Medidas lidas até {{when}}.') : msg('Sem conexão. Medidas lidas até {{when}}.'), { when: when(view.list.at(-1)!.at) })}</Hint> : null}
          <dl className="grid gap-2.5">{names.map((series, index) => { const sum = sums[index]; return sum ? (
            <div key={series} className="grid grid-cols-3 gap-x-3 text-sm">
              {series ? <div className="col-span-3 flex items-center gap-2 text-[0.8rem] font-medium"><i aria-hidden className={'h-0.5 w-4 rounded-full ' + TINT[index]} />{series}</div> : null}
              {latest(index)}<Figure name={t('Média')} value={view.scale.text(sum.average)} /><Figure name={t('Pico')} value={view.scale.text(sum.peak)} hint={peakTime(sum.peakAt)} />
            </div>
          ) : null })}</dl>
          {table ? <Table list={view.list} names={names} text={view.scale.text} label={t('Histórico de {{measure}}', { measure: label })} />
            : <figure className="grid gap-1.5"><Suspense fallback={<Skeletons count={1} className="h-52" />}><Chart label={t('Histórico de {{measure}}', { measure: label }) + ', ' + t(rangeLabel[range])} names={names} list={view.drawn} scale={view.scale} range={range} since={view.since} marks={view.times} /></Suspense>
              <figcaption className="flex flex-wrap justify-between gap-x-3 text-xs text-muted"><span>{[view.scale.unit ? t('Em {{unit}}', { unit: view.scale.unit }) : '', names.length === 1 ? t('linha: média; faixa: pico do intervalo') : ''].filter(Boolean).join(' · ')}</span>{late ? <span>{t('Medindo desde {{when}}', { when: dayName(start) })}</span> : null}</figcaption></figure>}
          {view.marks.length ? <section aria-label={t('O que o OTG fez no período')} className="grid gap-1 text-sm"><h3 className="text-sm">{t('O que o OTG fez no período')}</h3><ul className="grid gap-0.5">{view.marks.map((mark, index) => <li key={index}><span className="text-muted">{when(mark.at)}</span> · {said(mark.what)}</li>)}</ul></section> : null}
        </>}
      {children}
      {drawn ? <div className="flex flex-wrap gap-2"><Button size="sm" icon={table ? ChartLine : Table2} onClick={() => setTable(!table)}>{table ? t('Ver em gráfico') : t('Ver em tabela')}</Button>{mayAsk(machine) ? <Button size="sm" icon={Sparkles} onClick={ask}>{t('Perguntar a uma IA')}</Button> : null}</div> : null}
    </div>
  )
}
const Figure = ({ name, value, hint }: { name: string; value: string; hint?: string }) => <div className="min-w-0"><dt className="text-[0.8rem] text-muted">{name}</dt><dd className="font-semibold">{value}{hint ? <span className="block text-xs font-normal text-muted">{hint}</span> : null}</dd></div>

/** Só a rede desenha duas séries. */
const UNIT = 'MB/s'
/** Os mesmos pontos do gráfico, do mais novo para o mais velho. */
function Table({ list, names, text, label }: { list: Moment[]; names: string[]; text(value: number): string; label: string }) {
  const t = useT()
  const two = names.length > 1
  const head = 'px-2 py-1.5 text-right font-medium first:text-left'
  // Com duas séries a unidade sobe para o cabeçalho: em 390 px cinco colunas com "MB/s" quebrariam.
  const cell = (value: number) => two ? text(value).replace(' ' + UNIT, '') : text(value)
  return (
    <div tabIndex={0} role="region" aria-label={label} className="max-h-80 overflow-auto rounded-xl border">
      <table className="w-full text-[0.8rem] tabular-nums"><thead className="sticky top-0 bg-surface text-muted">
        {two ? <tr><td />{names.map(name => <th key={name} scope="colgroup" colSpan={2} className="px-2 pt-1.5 text-right font-medium text-ink">{name} ({UNIT})</th>)}</tr> : null}
        <tr><th scope="col" className={head}>{t('Hora')}</th>{names.flatMap(name => [<th key={name + 'a'} scope="col" className={head}>{t('Média')}</th>, <th key={name + 'p'} scope="col" className={head}>{t('Pico')}</th>])}</tr></thead>
        <tbody>{[...list].reverse().map(moment => <tr key={moment.at} className="border-t"><th scope="row" className="whitespace-nowrap px-2 py-1 text-left font-normal text-muted">{when(moment.at)}</th>{moment.values.flatMap((value, index) => [<td key={index + 'a'} className="whitespace-nowrap px-2 py-1 text-right">{value ? cell(value[0]) : '–'}</td>, <td key={index + 'p'} className="whitespace-nowrap px-2 py-1 text-right">{value ? cell(value[1]) : '–'}</td>])}</tr>)}</tbody></table>
    </div>
  )
}
