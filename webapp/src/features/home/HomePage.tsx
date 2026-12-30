import { BellRing, CircleCheck, MessageCircle, Server, Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Empty, Hint, Tools } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { MachineName } from '@/components/Origin'
import { awayLabel } from '@/features/cloud/moment'
import { useInbox } from '@/features/inbox/useInbox'
import { HomeStandings } from '@/features/kanban/Standings'
import { UsageBox } from '@/features/usage/UsagePanel'
import { InboxEntry, itemMachine, ListHead, MachineStrip, MachineWork, Quiet } from '@/features/machines/MachineBlock'
import { Waiting } from '@/features/machines/state'
import { newSession } from '@/features/sessions/NewSession'
import { SessionCard } from '@/features/sessions/SessionCard'
import { keepMachine, lastMachine, sessionViews, viewPath } from '@/features/shell/nav'
import { useMedia } from '@/features/shell/media'
import { alarmed, Page, PcFilter } from '@/features/shell/Shell'
import { openSheet } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { isToday } from '@/lib/time'
import { cn } from '@/lib/utils'
import { pcFilter, useFleet } from '@/live/hooks'
import { useMachines, usePerson } from '@/live/machines'
import { NeedCard } from './NeedCard'

/** Do segundo cartão em diante, só quando há largura para ele: o que não cabe está em "Ver os N". */
const fits = ['', '@max-[44rem]/page:hidden', '@max-[66rem]/page:hidden', '@max-[96rem]/page:hidden']

/** Atalhos para o mesmo trabalho em lista, em quadro ou no escritório. São links, não abas: no Painel nenhum está escolhido. */
function Views() {
  const t = useT(), person = usePerson()
  if (!person.may('sessions.view')) return null
  return (
    <nav aria-label={t('Ver sessões em')} className="flex min-w-0 gap-1.5 max-lg:basis-full">
      {sessionViews.filter(view => !view.needs || person.may(view.needs)).map(({ id, label, icon: Icon }) => (
        <Link key={id} to={viewPath[id]} className="inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded-lg border bg-surface px-2.5 text-[0.82rem] font-medium text-muted transition-colors hover:border-line-strong hover:text-ink pointer-coarse:min-h-11 max-sm:flex-1"><Icon className="size-4 shrink-0" aria-hidden /><span className="truncate">{t(label)}</span></Link>
      ))}
    </nav>
  )
}

/** O Painel: 1) as máquinas, um cartão cada, em grade; 2) o que espera você; 3) o que roda e o que está no ar, por máquina; 4) o que terminou. */
export function HomePage() {
  const t = useT()
  const fleet = useFleet()
  const inbox = useInbox(fleet)
  const { machines: all, loading } = useMachines()
  const person = usePerson()
  const chosen = useStore(pcFilter)
  const [tab, setTab] = useState(lastMachine)
  const machines = chosen ? all.filter(machine => machine.id === chosen) : all
  // Sem escolha guardada vale a primeira, e ela fica: a ordem muda quando uma máquina cai, e a que está à vista não pode trocar sozinha.
  const [first, setFirst] = useState<string>()
  if (!first && all[0]) setFirst(all[0].id)
  const current = machines.find(machine => machine.id === tab) ?? machines.find(machine => machine.id === first) ?? machines[0]
  // Janela menor que 56rem nunca mostra duas máquinas: as outras nem são montadas, para não consultar o que não está à vista.
  // Acima disso quem esconde é o CSS, porque a página estreita e alarga com o painel lateral, e o cartão aberto tem de estar lá na volta.
  const room = useMedia('(min-width: 56rem)')
  const shown = room || !current ? machines : [current]
  const hidden = (id: string) => id !== current?.id && '@max-[56rem]/page:hidden'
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
  const subtitle = [running ? t('{{count}} rodando', { count: running }) : '', machines.length ? t('{{online}} de {{count}} conectadas', { online, count: machines.length }) : ''].filter(Boolean).join(' · ')
  const waitingFirst = loading || (fleet.loading && !fleet.inventories.size)
  return (
    <Page width="max-w-[104rem]" className="gap-4 max-sm:gap-3">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex min-w-0 items-center gap-2 max-lg:basis-full"><div className="min-w-0 flex-1"><h1>{t('Painel')}</h1><Hint className="mt-0.5">{waitingFirst ? t('Carregando…') : subtitle}</Hint></div><Tools /></div>
        <Views />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-lg:basis-full lg:justify-end">
          <div className="-ml-3 max-w-full lg:hidden"><PcFilter fleet={fleet} /></div>
          {ask ? <Button icon={Sparkles} aria-label={t('Pedir algo: instalar, verificar, configurar…')} className="max-w-xl flex-1 justify-start max-sm:min-w-max max-sm:basis-auto sm:min-w-0 sm:basis-48 font-normal text-muted" onClick={() => newSession({ general: true, pc: chosen || undefined })}><span className="truncate sm:hidden">{t('Pedir algo')}</span><span className="truncate max-sm:hidden">{t('Pedir algo: instalar, verificar, configurar…')}</span></Button> : null}
        </div>
      </header>

      {waitingFirst ? <Waiting count={3} className="h-40" />
        : !machines.length ? <Empty icon={Server} title={t('Conecte a primeira máquina')} action={person.may('machines.manage') ? <Button variant="primary" onClick={() => openSheet('nova-maquina')}>{t('Adicionar máquina')}</Button> : null}>{t('Um comando no terminal dela instala o OTG e a traz para cá.')}</Empty>
        : <>
          {machines.length > 1 ? (
            <div role="group" aria-label={t('Máquinas')} onFocus={event => event.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 @min-[56rem]/page:hidden sm:-mx-6 sm:px-6">
              {machines.map(machine => {
                const here = machine.id === current?.id
                const count = inbox.working.filter(item => itemMachine(item) === machine.id).length
                return (
                  <button key={machine.id} type="button" aria-pressed={here} onClick={() => { setTab(machine.id); keepMachine(machine.id) }} className={cn('grid min-h-13 w-max min-w-32 max-w-[70vw] shrink-0 grow content-center gap-0.5 rounded-xl border px-3 py-1.5 text-left transition-colors', here ? 'border-accent bg-accent-soft' : 'bg-surface hover:border-line-strong')}>
                    <span className="flex min-w-0 items-center gap-1.5 text-sm"><MachineName machine={{ ...machine, state: 'online' }} className="min-w-0 shrink" />{alarmed(machine) || machine.alerts?.length ? <TriangleAlert className={cn('ml-auto size-3.5 shrink-0', alarmed(machine) ? 'text-danger' : 'text-warn')} role="img" aria-label={t('Atenção')} /> : null}</span>
                    <span className="truncate text-xs text-muted">{machine.state !== 'online' ? t(awayLabel(machine)) : count ? t('{{count}} rodando', { count }) : t('conectada')}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
          <section aria-label={t('Máquinas')} className="grid gap-3 @min-[56rem]/page:grid-cols-[repeat(auto-fit,minmax(23.5rem,1fr))]">
            {shown.map(machine => <MachineStrip key={machine.id} machine={machine} known={fleet.inventories.has(machine.id)} className={hidden(machine.id) || undefined} />)}
          </section>
        </>}

      {inbox.needs.length ? (
        <section aria-label={t('Precisa de você')} className="grid gap-2.5">
          <ListHead icon={<BellRing className="size-4 text-warn" aria-hidden />} title={t('Precisa de você')} count={inbox.needs.length} to="/sessoes?situacao=voce" more={inbox.needs.length > 1 ? t('Ver os {{count}}', { count: inbox.needs.length }) : undefined} />
          <div className="grid items-start gap-3 @min-[44rem]/page:grid-cols-2 @min-[66rem]/page:grid-cols-3 @min-[96rem]/page:grid-cols-4">{inbox.needs.slice(0, 4).map((item, index) => <div key={item.key} className={cn('min-w-0', fits[index])}><NeedCard item={item} /></div>)}</div>
        </section>
      ) : waitingFirst ? null : <p role="status" className="flex items-center gap-2 text-sm text-muted"><CircleCheck className="size-4 text-accent" aria-hidden />{t('Nada depende de você agora')}</p>}
      {inbox.stuck.length ? <p className="-mt-2 text-sm"><Link to="/sessoes?situacao=parou" className="hit text-muted underline hover:text-ink">{t('{{count}} pararam sem terminar', { count: inbox.stuck.length })}</Link></p> : null}

      {waitingFirst ? null : <UsageBox pc={chosen || undefined} />}

      {waitingFirst || !machines.length ? null : <div className="grid items-start gap-3 @min-[56rem]/page:grid-cols-[repeat(auto-fit,minmax(23.5rem,1fr))]">
        {shown.map(machine => <MachineWork key={machine.id} machine={machine} fleet={fleet} inbox={inbox} className={hidden(machine.id) || undefined} />)}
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
