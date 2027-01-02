import { ArrowRight, BellRing, CircleCheck, MessageCircle, PowerOff, Server, Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo } from 'react'
import { Link } from 'react-router'
import { Empty, Heading } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { isLit } from '@/features/cloud/moment'
import { useInbox } from '@/features/inbox/useInbox'
import { SetupCard } from '@/features/guide/SetupCard'
import { UpdateNotice } from '@/features/guide/UpdateNotice'
import { HomeStandings } from '@/features/kanban/Standings'
import { UsageBox } from '@/features/usage/UsagePanel'
import { InboxEntry, ListHead, MachineGrid, MachineWork, Quiet } from '@/features/machines/MachineBlock'
import { Waiting } from '@/features/machines/state'
import { newSession } from '@/features/sessions/NewSession'
import { SessionCard } from '@/features/sessions/SessionCard'
import { alarmed, Page } from '@/features/shell/Shell'
import { openSheet } from '@/features/shell/sheets'
import { useT, type Translate } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { isToday } from '@/lib/time'
import { cn } from '@/lib/utils'
import { pcFilter, useFleet } from '@/live/hooks'
import { useMachines, usePerson, type MachineView } from '@/live/machines'
import { NeedCard } from './NeedCard'
import { Overview, ProjectsSummary, useProjectsNow } from './ProjectsSummary'

/** Do segundo cartão em diante, só quando há largura para ele: o que não cabe está em "Ver os N". */
const fits = ['', '@max-[44rem]/page:hidden', '@max-[66rem]/page:hidden', '@max-[96rem]/page:hidden']

/** Quem caiu de verdade, para a queda não sumir do Painel com o cartão dela. */
const attention = (t: Translate, down: MachineView[]) => t('Atenção em {{machines}}', { machines: down.map(machine => machine.name).join(', ') })
/** O que não está à vista, num link só: as desligadas, com o aviso quando uma delas caiu, ou o filtro que deixou uma máquina só. */
function Elsewhere({ off, chosen }: { off: MachineView[]; chosen: boolean }) {
  const t = useT()
  const look = 'tap inline-flex items-center gap-1.5 rounded-lg px-1 text-[0.82rem] font-medium text-muted hover:text-ink hover:underline'
  // No computador quem desfaz o filtro é a barra lateral.
  if (chosen) return <button type="button" className={cn(look, 'lg:hidden')} onClick={() => pcFilter.set('')}>{t('Ver todas as máquinas')}</button>
  const down = off.filter(alarmed)
  return off.length ? <Link to="/maquinas" className={look}>{down.length ? <TriangleAlert className="size-4 shrink-0 text-danger" role="img" aria-label={attention(t, down)} /> : null}{t('{{count}} desligadas', { count: off.length })}<ArrowRight className="size-3.5 shrink-0" aria-hidden /></Link> : null
}

/** O Painel: 1) o resumo em números; 2) as máquinas ligadas, um cartão cada, em grade; 3) o que espera você; 4) os projetos: o que está no ar, o que não está e o que roda; 5) o trabalho de cada máquina; 6) o que terminou. */
export function HomePage() {
  const t = useT()
  const fleet = useFleet()
  const inbox = useInbox(fleet)
  const { machines: all, loading } = useMachines()
  const person = usePerson()
  const chosen = useStore(pcFilter)
  const machines = chosen ? all.filter(machine => machine.id === chosen) : all
  // A escolhida no filtro aparece mesmo desligada: foi a pessoa que a escolheu.
  const shown = chosen ? machines : machines.filter(isLit), off = machines.filter(machine => !shown.includes(machine))
  const down = off.filter(alarmed)
  const online = machines.filter(machine => machine.state === 'online').length
  const general = useMemo(() => fleet.sessions.filter(row => row.kind === 'general' && !row.archived), [fleet.sessions])
  const today = inbox.finished.filter(item => isToday(item.at))
  const ask = person.may('sessions.general') && machines.some(machine => machine.state === 'online' && !machine.outdated && machine.can.includes('sessions.general'))
  // Arquivo colado ou solto em qualquer ponto do Painel vira um pedido; sobre um bloco, vai para a máquina dele (MachineBlock).
  useEffect(() => {
    if (!ask) return
    const take = (event: Event, files: FileList | undefined) => { if (event.defaultPrevented || !files?.length || document.querySelector('[role=dialog]')) return; event.preventDefault(); newSession({ general: true, pc: chosen || undefined, files: [...files] }) }
    const paste = (event: ClipboardEvent) => take(event, event.clipboardData?.files)
    const over = (event: DragEvent) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault() }
    const drop = (event: DragEvent) => take(event, event.dataTransfer?.files)
    document.addEventListener('paste', paste); document.addEventListener('dragover', over); document.addEventListener('drop', drop)
    return () => { document.removeEventListener('paste', paste); document.removeEventListener('dragover', over); document.removeEventListener('drop', drop) }
  }, [ask, chosen])
  const running = inbox.working.length
  const projects = useProjectsNow(machines, fleet)
  const subtitle = [running ? t('{{count}} rodando', { count: running }) : '', machines.length ? t('{{online}} de {{count}} conectadas', { online, count: machines.length }) : '', projects.sum.down ? t('{{count}} fora do ar', { count: projects.sum.down }) : ''].filter(Boolean).join(' · ')
  const waitingFirst = loading || (fleet.loading && !fleet.inventories.size)
  return (
    <Page width="max-w-[104rem]" className="gap-4 max-sm:gap-3">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Heading title={t('Home')} subtitle={waitingFirst ? t('Carregando…') : subtitle} />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-lg:basis-full lg:justify-end">
          {waitingFirst || (!shown.length && !chosen) ? null : <Elsewhere off={off} chosen={Boolean(chosen)} />}
          {ask ? <Button icon={Sparkles} aria-label={t('Pedir algo: instalar, verificar, configurar…')} className="max-w-xl flex-1 justify-start max-sm:min-w-max max-sm:basis-auto sm:min-w-0 sm:basis-48 font-normal text-muted" onClick={() => newSession({ general: true, pc: chosen || undefined })}><span className="truncate sm:hidden">{t('Pedir algo')}</span><span className="truncate max-sm:hidden">{t('Pedir algo: instalar, verificar, configurar…')}</span></Button> : null}
        </div>
      </header>

      <SetupCard />
      <UpdateNotice />

      {waitingFirst || !machines.length ? null : <Overview needs={inbox.needs.length} running={running} today={today.length} online={online} machines={machines.length} sum={projects.sum} />}

      {waitingFirst ? <Waiting count={3} className="h-40" />
        : !machines.length ? <Empty icon={Server} title={t('Conecte a primeira máquina')} action={person.may('machines.manage') ? <Button variant="primary" onClick={() => openSheet('nova-maquina')}>{t('Adicionar máquina')}</Button> : null}>{t('Um comando no terminal dela instala o OTG e a traz para cá.')}</Empty>
        : !shown.length ? <Empty icon={down.length ? TriangleAlert : PowerOff} title={t('Nenhuma máquina ligada agora')} className="py-6" action={<LinkButton href="#/maquinas" icon={Server}>{t('Ver as máquinas')}</LinkButton>}>{t('Desligadas ou sem conexão, elas estão na página de máquinas.')}{down.length ? ' ' + attention(t, down) + '.' : ''}</Empty>
        : <MachineGrid machines={shown} fleet={fleet} />}

      {inbox.needs.length ? (
        <section data-tutorial="painel.espera" aria-label={t('Espera você')} className="grid gap-2.5">
          <ListHead icon={<BellRing className="size-4 text-warn" aria-hidden />} title={t('Espera você')} count={inbox.needs.length} to="/sessoes?situacao=voce" more={inbox.needs.length > 1 ? t('Ver os {{count}}', { count: inbox.needs.length }) : undefined} />
          <div className="grid items-start gap-3 @min-[44rem]/page:grid-cols-2 @min-[66rem]/page:grid-cols-3 @min-[96rem]/page:grid-cols-4">{inbox.needs.slice(0, 4).map((item, index) => <div key={item.key} className={cn('min-w-0', fits[index])}><NeedCard item={item} /></div>)}</div>
        </section>
      ) : waitingFirst ? null : <p role="status" data-tutorial="painel.espera" className="flex items-center gap-2 text-sm text-muted"><CircleCheck className="size-4 text-accent" aria-hidden />{t('Nada depende de você agora')}</p>}
      {inbox.stuck.length ? <p className="-mt-2 text-sm"><Link to="/sessoes?situacao=parou" className="hit text-muted underline hover:text-ink">{t('{{count}} pararam sem terminar', { count: inbox.stuck.length })}</Link></p> : null}

      {waitingFirst || !machines.length ? null : <ProjectsSummary now={projects} machines={machines} />}

      {waitingFirst ? null : <UsageBox pc={chosen || undefined} />}

      {waitingFirst || !shown.length ? null : <div className="flex flex-wrap items-start gap-3 [&>*]:grow [&>*]:basis-full @min-[56rem]/page:[&>*]:basis-[23.5rem]">
        {shown.map(machine => <MachineWork key={machine.id} machine={machine} fleet={fleet} inbox={inbox} />)}
      </div>}

      {waitingFirst ? null : <div className="grid items-start gap-5 @min-[56rem]/page:grid-cols-2 @min-[80rem]/page:grid-cols-[repeat(auto-fit,minmax(20rem,1fr))]">
        <div className="min-w-0 empty:hidden @min-[56rem]/page:col-span-2 @min-[80rem]/page:col-span-1"><HomeStandings pc={chosen || undefined} /></div>
        <section className="grid gap-2" aria-label={t('Terminou hoje')}>
          <ListHead icon={<CircleCheck className="size-4 text-muted" aria-hidden />} title={t('Terminou hoje')} count={today.length || undefined} to="/sessoes?situacao=concluida" more={t('Ver todas')} />
          {today.length ? today.slice(0, 3).map(item => <InboxEntry key={item.key} item={item} />) : <Quiet>{t('O que as IAs concluírem hoje aparece aqui.')}</Quiet>}
        </section>
        {ask || general.length ? <section className="grid gap-2" aria-label={t('Conversas gerais')}>
          <ListHead icon={<MessageCircle className="size-4 text-muted" aria-hidden />} title={t('Conversas gerais')} count={general.length || undefined} to="/sessoes?tipo=geral" more={general.length ? t('Ver todas') : undefined} />
          {general.length ? general.slice(0, 3).map(row => <SessionCard key={row.pc + row.id} row={row} offline={fleet.offline.has(row.pc)} />) : <Quiet>{t('Peça algo à máquina sem escolher um projeto. Não vira card.')}</Quiet>}
        </section> : null}
      </div>}
    </Page>
  )
}
