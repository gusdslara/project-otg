import { Boxes, Ellipsis, ExternalLink, RotateCw, ScrollText, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Brand } from '@/components/Brand'
import { Bar } from '@/components/Meter'
import { Tabs } from '@/components/ui/basics'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { runOp } from '@/features/ops/run'
import { newSession } from '@/features/sessions/NewSession'
import { NewSessionIcon } from '@/features/shell/nav'
import { openSheet } from '@/features/shell/sheets'
import { askAi, mayAsk } from '@/features/tasks/ask'
import type { Consumer } from '@/lib/contract'
import { bytes, percent, traffic } from '@/lib/format'
import { useT } from '@/lib/i18n'
import type { MachineView } from '@/live/machines'
import { useRead } from '@/live/reads'
import { Quiet } from './MachineBlock'
import { Trouble, Waiting } from './state'

type Of = 'ram' | 'cpu' | 'net'
const LIMIT = 5
const amount = (item: Consumer, of: Of) => { const value = item[of]; return value === null || value === undefined ? '–' : of === 'ram' ? bytes(value) : of === 'cpu' ? percent(value) : traffic(value) + ' MB/s' }
/** O id de uma entrada diz o que ela é: project:<id>, agent:<id>, unit:<id da unidade> ou pid:<n>. */
const target = (item: Consumer) => item.id.replace(/^(project|agent|unit):/, '')

/** Quem usa a memória, o processador ou a rede agora: agentes com o logo, projetos, contêineres e processos. Até 5, e o resto em "Outros". */
export function Consumers({ machine, of }: { machine: MachineView; /** Sem isto, a pessoa escolhe a medida ali. */ of?: Of }) {
  const t = useT()
  const [picked, setPicked] = useState<Of>('ram')
  const measure = of ?? picked
  const { data, error, isLoading, refetch } = useRead('GET machine/consumers', machine.id, 'consumers/' + measure, 'machine/consumers?of=' + measure, { every: 15_000 })
  const all = [...(data?.items ?? [])].sort((a, b) => (b[measure] ?? 0) - (a[measure] ?? 0))
  const named = all.filter(item => item.kind !== 'others'), others = all.find(item => item.kind === 'others')
  const items = [...named.slice(0, LIMIT), ...(others ? [others] : [])]
  const top = Math.max(...items.map(item => item[measure] ?? 0), 1)
  return (
    <section className="grid gap-2" aria-label={t('Quem usa agora')}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h3>{t('Quem usa agora')}</h3>{of ? null : <Tabs<Of> label={t('Medida')} value={picked} onChange={setPicked} items={[{ id: 'ram', label: t('RAM') }, { id: 'cpu', label: t('CPU') }, { id: 'net', label: t('Rede') }]} />}</div>
      {error ? <Trouble error={error} pc={machine.id} what={t('Não deu para ler quem usa a máquina.')} retry={refetch} /> : null}
      {isLoading ? <Waiting count={3} className="h-9" /> : items.length ? <ul className="grid gap-1">{items.map(item => (
        <li key={item.id} className="grid min-h-9 grid-cols-[1rem_minmax(0,1fr)_2.25rem] items-center gap-x-2 text-sm pointer-coarse:grid-cols-[1rem_minmax(0,1fr)_2.75rem]">
          {item.kind === 'others' ? <Boxes className="size-4 text-muted" aria-hidden /> : <Brand id={item.brand ?? (item.kind === 'agent' ? target(item) : 'folder')} />}
          <div className="grid min-w-0 gap-1"><span className="flex min-w-0 items-baseline justify-between gap-3"><span className="min-w-0 truncate">{item.kind === 'others' ? t('Outros') : item.name}{item.sessions ? ', ' + t('{{count}} sessões', { count: item.sessions }) : ''}</span><span className="shrink-0 tabular-nums">{amount(item, measure)}</span></span><Bar percent={(item[measure] ?? 0) / top * 100} /></div>
          {item.kind === 'others' ? null : <RowMenu item={item} machine={machine} />}
        </li>
      ))}</ul> : error ? null : <Quiet>{t('Sem medida ainda.')}</Quiet>}
    </section>
  )
}
/** O que dá para fazer com quem está usando. "Outros" não tem menu: junta o que a pessoa não alcança. */
function RowMenu({ item, machine }: { item: Consumer; machine: MachineView }) {
  const t = useT()
  const navigate = useNavigate()
  const id = target(item), pc = machine.id
  const label = t('Ações de {{title}}', { title: item.name })
  const ask = mayAsk(machine) ? <MenuItem icon={Sparkles} onSelect={() => askAi(pc, t('Por que {{name}} está usando tanto desta máquina agora? Explique e diga o que dá para fazer. Não mude nada sem perguntar.', { name: item.name }))}>{t('Perguntar a uma IA')}</MenuItem> : null
  const own = item.kind === 'project' ? <>
      <MenuItem icon={ExternalLink} onSelect={() => openSheet('projeto', pc + '/' + id)}>{t('Abrir o projeto')}</MenuItem>
      {machine.can.includes('sessions.write') ? <MenuItem icon={NewSessionIcon} onSelect={() => newSession({ pc, project: id })}>{t('Nova sessão')}</MenuItem> : null}
    </> : item.kind === 'agent' && machine.can.includes('sessions.view') ? <MenuItem icon={ExternalLink} onSelect={() => void navigate('/sessoes?maquina=' + encodeURIComponent(pc) + '&agente=' + encodeURIComponent(id))}>{t('Ver as sessões')}</MenuItem>
    : item.kind === 'unit' ? <>
      <MenuItem icon={ScrollText} onSelect={() => openSheet('logs', pc + '/' + id)}>{t('Logs')}</MenuItem>
      {machine.can.includes('services.control') && machine.features?.ops.ready !== false ? <MenuItem icon={RotateCw} onSelect={() => void runOp(machine, 'unit.restart', { unit: id })}>{t('Reiniciar')}</MenuItem> : null}
    </> : null
  if (!own && !ask) return null
  return <Menu label={label} trigger={<IconButton icon={Ellipsis} label={label} />}>{own}{ask}</Menu>
}
