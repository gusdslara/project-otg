import { ChevronDown, Plus, PowerOff, Server, Unplug } from 'lucide-react'
import { lazy, Suspense, use, useEffect, useRef } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { iconOf, machineRoles } from '@/components/Origin'
import { Empty, Heading, PageHead, Skeletons, Tabs, TopSlot } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { awayLabel, isAsleep } from '@/features/cloud/moment'
import { MachineCost } from '@/features/finance/MachineCost'
import { Astray, WakePanel } from '@/features/power/Jobs'
import { keepMachine, lastMachine, machinePath, type MachineTab } from '@/features/shell/nav'
import { Page } from '@/features/shell/Shell'
import { openSheet } from '@/features/shell/sheets'
import { msg, useT } from '@/lib/i18n'
import { useFleet } from '@/live/hooks'
import { useMachines, usePerson, type MachineView } from '@/live/machines'
import { MachineActions, MachineGap, MachineGrid, MachineHead } from './MachineBlock'
import { Overview } from './Overview'

const Tools_ = lazy(() => import('./tabs/Tools'))
const Security = lazy(() => import('./tabs/Security'))
const Network = lazy(() => import('./tabs/Network'))
const Adjust = lazy(() => import('./tabs/Adjust'))
/** O que cada aba recebe. As quatro últimas são de outro pacote e ficam cada uma no seu arquivo, em tabs/. */
export interface MachineTabProps { machine: MachineView }
const tabs: { id: MachineTab; label: string }[] = [
  { id: 'visao', label: msg('Visão geral') }, { id: 'ferramentas', label: msg('Ferramentas') }, { id: 'seguranca', label: msg('Segurança') }, { id: 'rede', label: msg('Rede') }, { id: 'ajustes', label: msg('Ajustes') },
]

/** #/maquinas lista todas, ligadas e desligadas (com uma só, abre ela; com ?aba=, que vem de links antigos, a última vista); #/maquinas/<id>?aba=ferramentas abre a máquina na aba. */
export default function MachinesPage() {
  const t = useT()
  const { pc } = useParams()
  const [params] = useSearchParams()
  const { machines, loading } = useMachines()
  const person = usePerson()
  const navigate = useNavigate()
  const machine = machines.find(item => item.id === pc), top = use(TopSlot) !== undefined
  useEffect(() => { if (machine) keepMachine(machine.id) }, [machine])
  // No celular as abas rolam para o lado: a escolhida fica à vista.
  const wanted = params.get('aba')
  const tab = tabs.find(item => item.id === wanted)?.id ?? 'visao'
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => { const row = strip.current, here = row?.querySelector<HTMLElement>('[aria-selected=true]'); if (row && here) row.scrollLeft = here.offsetLeft - (row.clientWidth - here.offsetWidth) / 2 }, [tab, machine?.id])
  if (!machines.length) return <Page><Astray />{loading ? <Skeletons /> : <Empty icon={Server} title={t('Conecte a primeira máquina')} action={person.may('machines.manage') ? <Button variant="primary" onClick={() => openSheet('nova-maquina')}>{t('Adicionar máquina')}</Button> : null}>{t('Um comando no terminal dela instala o OTG e a traz para cá.')}</Empty>}</Page>
  if (!pc && !wanted && (loading || machines.length > 1)) return <Everyone machines={machines} loading={loading} add={person.may('machines.manage')} />
  if (!pc) return <Navigate replace to={machinePath((machines.find(item => item.id === lastMachine()) ?? machines[0]!).id) + (params.toString() ? '?' + params : '')} />
  if (!machine) return <Page><Astray />{loading ? <Skeletons /> : <Empty icon={Unplug} title={t('Máquina não encontrada')} action={<Button onClick={() => void navigate('/maquinas')}>{t('Ver as máquinas')}</Button>}>{t('Ela pode ter sido removida ou não estar no seu acesso.')}</Empty>}</Page>
  const Body = tab === 'ferramentas' ? Tools_ : tab === 'seguranca' ? Security : tab === 'rede' ? Network : tab === 'ajustes' ? Adjust : Overview
  const picker = <Picker machine={machine} machines={machines} add={person.may('machines.manage')} tab={tab} brief={top ? machine.state === 'online' ? t('conectada') : t(awayLabel(machine)) : undefined} />
  return (
    <Page width="max-w-[92rem]" className="gap-4">
      <Astray />
      {top ? <Heading title={<span className="-ml-1.5 inline-flex max-w-full">{picker}</span>} /> : null}
      <MachineHead machine={machine} title={top ? <></> : <h1 className="-ml-1.5 min-w-0 max-w-full">{picker}</h1>} />
      <MachineCost pc={machine.id} />
      {machine.state === 'online' ? <MachineActions machine={machine} /> : null}
      <MachineGap machine={machine} />
      <WakePanel machine={machine} />
      <div ref={strip} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"><Tabs<MachineTab> label={t('Partes da máquina')} className="w-max min-w-full sm:min-w-0" value={tab} onChange={next => void navigate(machinePath(machine.id, next), { replace: true })} items={tabs.map(item => ({ id: item.id, label: t(item.label) }))} /></div>
      <Suspense fallback={<Skeletons />}><Body key={machine.id} machine={machine} /></Suspense>
    </Page>
  )
}

/** Todas as máquinas, no mesmo cartão do Painel: as ligadas primeiro, as outras com o estado e o botão que resolve. */
function Everyone({ machines, loading, add }: { machines: MachineView[]; loading: boolean; add: boolean }) {
  const t = useT(), fleet = useFleet(true)
  return (
    <Page width="max-w-[104rem]" className="gap-4 max-sm:gap-3">
      <PageHead title={t('Máquinas')} subtitle={loading ? t('Carregando…') : t('{{online}} de {{count}} conectadas', { online: machines.filter(machine => machine.state === 'online').length, count: machines.length })}>
        {add ? <Button variant="primary" data-tutorial="maquinas.adicionar" icon={Plus} onClick={() => openSheet('nova-maquina')}>{t('Adicionar máquina')}</Button> : null}
      </PageHead>
      <Astray />
      {loading ? <Skeletons /> : <MachineGrid machines={machines} fleet={fleet} />}
    </Page>
  )
}

/** O título é o seletor de máquina. */
function Picker({ machine, machines, add, tab, brief }: { machine: MachineView; machines: MachineView[]; add: boolean; tab: MachineTab; /** Embaixo do nome, no topo do celular: o toque pega as duas linhas. */ brief?: string }) {
  const t = useT()
  const navigate = useNavigate()
  return (
    <Menu align="start" label={t('Escolher máquina')} trigger={<button type="button" aria-label={t('{{machine}}, trocar de máquina', { machine: machine.name })} className="tap inline-flex max-w-full items-center gap-1.5 rounded-lg px-1.5 text-left hover:bg-surface-2">{brief ? <span className="grid min-w-0 gap-0.5"><span className="truncate">{machine.name}</span><span className="truncate text-xs font-normal tracking-normal text-muted">{brief}</span></span> : <span className="line-clamp-2 [overflow-wrap:anywhere]">{machine.name}</span>}<ChevronDown className="size-4 shrink-0 text-muted" aria-hidden /></button>}>
      {machines.map(item => <MenuItem key={item.id} icon={item.state === 'online' ? iconOf(item) : isAsleep(item) ? PowerOff : Unplug} checked={item.id === machine.id} hint={item.state === 'online' ? t(machineRoles[item.role]?.label ?? machineRoles.other.label) : t(awayLabel(item))} onSelect={() => void navigate(machinePath(item.id, tab))}>{item.name}</MenuItem>)}
      {add ? <><MenuSeparator /><MenuItem icon={Plus} onSelect={() => openSheet('nova-maquina')}>{t('Adicionar máquina')}</MenuItem></> : null}
    </Menu>
  )
}
