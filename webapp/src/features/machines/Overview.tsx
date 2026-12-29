import { Gauge } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { openSheet } from '@/features/shell/sheets'
import { ReturnLine } from '@/features/always/ReturnLine'
import { isResting } from '@/features/cloud/moment'
import { useInbox } from '@/features/inbox/useInbox'
import { Holding } from '@/features/power/Holding'
import { Portrait, usePortrait } from '@/features/power/Portrait'
import { SessionCard } from '@/features/sessions/SessionCard'
import { RunningTasks } from '@/features/tasks/TaskList'
import { UsageBox } from '@/features/usage/UsagePanel'
import type { Unit } from '@/lib/contract'
import { heard } from '@/lib/heard'
import { useT } from '@/lib/i18n'
import { useFleet } from '@/live/hooks'
import type { MachineView } from '@/live/machines'
import { ago, useNow } from '@/lib/time'
import { AlertItem, AlertsAge } from './AlertItem'
import { useAlerts } from './alerts'
import { Consumers } from './Consumers'
import { Disks, Space } from './Disks'
import type { MachineTabProps } from './MachinesPage'
import { InboxEntry, itemMachine, ListHead, MachineMeters, Quiet } from './MachineBlock'
import { opsLock, UnitRow } from './UnitRow'
import { useUnitsNow } from './trail'
import { Trouble, Waiting } from './state'

/** A máquina inteira, sem cortes: medidas, todos os avisos, o que roda, o que está no ar, quem usa agora e o que ocupa o disco. */
export function Overview({ machine }: MachineTabProps) {
  const t = useT()
  const fleet = useFleet(true)
  const inbox = useInbox(fleet)
  const running = inbox.working.filter(item => itemMachine(item) === machine.id)
  const needs = inbox.needs.filter(item => itemMachine(item) === machine.id).length
  const recent = fleet.sessions.filter(row => row.pc === machine.id && !row.archived).slice(0, 5)
  const view = machine.can.includes('machines.view')
  const online = machine.state === 'online'
  // Fora do ar, vale o retrato que o painel guardou, com a hora dele. Só o que servia fica da lista que este navegador já leu: ela tem as portas e o endereço para copiar.
  const last = usePortrait(machine)
  const known = !machine.outdated && fleet.inventories.has(machine.id), v3 = online && known
  const listed = Boolean(useUnitsNow(known ? machine.id : '').data)
  return (
    <div className={view ? 'grid items-start gap-6 @min-[62rem]/page:grid-cols-[minmax(0,1fr)_22rem]' : 'grid gap-6'}>
      <div className="grid gap-5">
        {view && v3 ? <><section aria-label={t('Medidas')} className="grid gap-2 rounded-xl border bg-surface p-3"><MachineMeters machine={machine} wide /><Holding machine={machine} />{fleet.inventories.get(machine.id)?.resources && machine.can.includes('sessions.view') ? <Button size="sm" variant="ghost" icon={Gauge} className="justify-self-start" onClick={() => openSheet('recursos', machine.id)}>{t('Vez e recursos')}</Button> : null}</section><RunningTasks pc={machine.id} /></> : null}
        {v3 ? <ReturnLine machine={machine} /> : null}
        {view ? <Alerts machine={machine} /> : null}
        {needs ? <p className="text-sm"><Link to={'/sessoes?situacao=voce&maquina=' + encodeURIComponent(machine.id)} className="hit font-medium text-warn hover:underline">{t('{{count}} precisam de você', { count: needs })}</Link></p> : null}
        {last ? <Portrait machine={machine} last={last} listed={listed} /> : machine.can.includes('sessions.view') || running.length ? <section className="grid gap-2" aria-label={t('Rodando agora')}>
          <ListHead title={t('Rodando agora')} count={running.length} to={'/sessoes?maquina=' + encodeURIComponent(machine.id)} more={t('Todas as sessões')} />
          {running.length ? running.map(item => <InboxEntry key={item.key} item={item} offline={fleet.offline.has(machine.id)} />) : <><Quiet>{t('Nenhuma sessão rodando aqui.')}</Quiet>{recent.length ? <h4 className="mt-1 text-[0.8rem] font-medium text-muted">{t('Últimas conversas')}</h4> : null}{recent.map(row => <SessionCard key={row.id} row={row} offline={fleet.offline.has(row.pc)} />)}</>}
        </section> : null}
        {v3 ? <UsageBox pc={machine.id} /> : null}
        {known ? <Units machine={machine} /> : null}
      </div>
      {view && v3 ? <div className="grid gap-6"><Consumers machine={machine} /><Disks machine={machine} /><Space machine={machine} /></div> : null}
    </div>
  )
}

function Alerts({ machine }: MachineTabProps) {
  const t = useT()
  const alerts = useAlerts(machine)
  return alerts.length ? <div className="grid gap-1.5"><AlertsAge machine={machine} /><ul aria-label={t('Avisos')} className="grid gap-1.5">{alerts.map(alert => <AlertItem key={alert.id} machine={machine} alert={alert} />)}</ul></div> : null
}

type Kind = 'all' | 'container' | 'service' | 'ports'
/** Contêineres, serviços e processos numa lista só, por projeto; o que não é de projeto nenhum fica no fim. Se a máquina cai, fica a última lista lida, sem o que só ela poderia confirmar. */
function Units({ machine }: { machine: MachineView }) {
  const t = useT()
  const { data, dataUpdatedAt, error, isLoading, refetch } = useUnitsNow(machine.id)
  const now = useNow(30), online = machine.state === 'online'
  const [kind, setKind] = useState<Kind>('all')
  const names = new Map(useFleet(true).projects.filter(project => project.pc === machine.id).map(project => [project.id, project.name]))
  const items = data?.items ?? []
  const wanted = kind === 'all' ? items : kind === 'ports' ? items.filter(unit => unit.ports.length) : items.filter(unit => unit.kind === kind)
  const groups = new Map<string, Unit[]>()
  for (const unit of wanted) groups.set(unit.project ?? '', [...groups.get(unit.project ?? '') ?? [], unit])
  const order = [...groups].sort(([a], [b]) => Number(!a) - Number(!b) || (names.get(a) ?? a).localeCompare(names.get(b) ?? b))
  const count = (value: Unit['kind']) => items.filter(unit => unit.kind === value).length
  const lock = machine.can.includes('services.control') ? opsLock(machine) : undefined
  const docker = machine.features?.docker
  if (!online && !data) return null
  return (
    <section className="grid gap-2" aria-label={t('No ar e rodando')}>
      <div className="flex flex-wrap items-center justify-between gap-2"><ListHead title={t('No ar e rodando')} count={items.length} />
        {items.length ? <Tabs<Kind> label={t('Mostrar')} className="max-w-full" value={kind} onChange={setKind} items={[{ id: 'all', label: t('Tudo') }, ...(count('container') ? [{ id: 'container' as const, label: t('Contêineres') }] : []), ...(count('service') ? [{ id: 'service' as const, label: t('Serviços') }] : []), { id: 'ports', label: t('Portas') }]} /> : null}</div>
      {!online ? <Quiet>{isResting(machine.power) ? t('Parada. Lista lida {{when}}: as ações voltam quando ela ligar.', { when: ago(dataUpdatedAt, now) }) : t('Sem conexão. Lista lida {{when}}: as ações voltam quando ela conectar.', { when: ago(dataUpdatedAt, now) })}</Quiet> : error ? <Trouble error={error} pc={machine.id} what={t('Não deu para ler o que está rodando.')} retry={refetch} /> : null}
      {online && docker?.ready === false && docker.reason ? <Quiet>{t('O OTG não pode ver os contêineres.')} {heard(docker.reason)}</Quiet> : null}
      {online && lock ? <Quiet>{t('Só dá para ver nesta máquina: {{reason}}', { reason: lock })}</Quiet> : null}
      {isLoading ? <Waiting count={3} /> : kind === 'ports' ? <Ports units={wanted} /> : wanted.length ? order.map(([id, list]) => <div key={id}><h4 className="text-[0.8rem] font-medium text-muted">{id ? names.get(id) ?? id : t('Sem projeto')}</h4><ul className="divide-y">{list.map(unit => <UnitRow key={unit.id} unit={unit} pc={machine.id} />)}</ul></div>) : error ? null : <Quiet>{t('Nada no ar nesta máquina.')}</Quiet>}
    </section>
  )
}
/** Uma linha por porta: quem escuta e se ela responde de fora da máquina. */
function Ports({ units }: { units: Unit[] }) {
  const t = useT()
  const rows = units.flatMap(unit => unit.ports.map(port => ({ ...port, unit }))).sort((a, b) => Number.parseInt(a.port) - Number.parseInt(b.port))
  if (!rows.length) return <Quiet>{t('Nenhuma porta aberta pelo que está rodando.')}</Quiet>
  return <ul className="divide-y text-sm">{rows.map(({ port, address, public: open, unit }) => <li key={unit.id + port + address} className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-0.5 py-1.5"><span className="w-20 font-mono text-[0.8rem]">{port}</span><span className="min-w-0 flex-1 basis-32 font-medium [overflow-wrap:anywhere]">{unit.name}</span><span className={open ? 'text-[0.8rem] text-ink' : 'text-[0.8rem] text-muted'}>{open ? t('responde de fora') : t('só dentro da máquina')}</span></li>)}</ul>
}
