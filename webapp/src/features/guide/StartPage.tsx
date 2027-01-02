import { ArrowLeft, ArrowRight, Check, CircleCheck, CircleDashed, GraduationCap, House, Laptop, MessageSquarePlus, MonitorCheck, Server, Smartphone, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { Hint, PageHead, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { MachineAccounts } from '@/features/accounts/AccountsPart'
import { addProject, canAdd } from '@/features/projects/AddProject'
import { newSession } from '@/features/sessions/NewSession'
import { Page } from '@/features/shell/Shell'
import { openSheet } from '@/features/shell/sheets'
import { useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { usePerson, type MachineView } from '@/live/machines'
import { administers, useGuide } from './api'
import { AIS, FORGES, onlyHere, READY, START, stepPath, useStart, type StartId } from './start'

/** #/comecar/<passo>: da conta criada à primeira conversa. Cada passo confere de verdade, e todos podem ficar para depois. */
export default function StartPage() {
  const t = useT(), navigate = useNavigate(), { passo } = useParams(), { guide, known, change } = useGuide(), start = useStart()
  const title = useRef<HTMLHeadingElement>(null), at = START.findIndex(step => step.id === passo), ready = passo === READY, saved = guide?.firstUse
  useEffect(() => { if (at >= 0 || ready) title.current?.focus() }, [at, ready])
  const opened = ready ? READY : START[at]?.id, skipped = saved?.skipped ?? []
  // O passo aberto fica guardado: quem fecha no meio volta a ele. Chegar ao fim conclui o guia.
  const keep = Boolean(saved && opened && saved.step !== opened)
  useEffect(() => { if (keep) void change({ firstUse: { step: opened, ...(opened === READY ? { state: 'done' } : {}) } }).catch(() => {}) }, [keep, opened]) // eslint-disable-line react-hooks/exhaustive-deps -- change é novo a cada desenho
  if (!opened) return known || guide ? <Navigate replace to={'/comecar/' + (START.find(step => step.id === saved?.step)?.id ?? START[0]!.id)} /> : <Page width="max-w-5xl"><Skeletons /></Page>
  const go = (to: number) => void navigate(to >= START.length ? stepPath(READY) : stepPath(START[Math.max(0, to)]!.id))
  const mark = (id: StartId, later: boolean) => { const next = later ? [...new Set([...skipped, id])] : skipped.filter(item => item !== id); if (saved && next.length !== skipped.length) void change({ firstUse: { skipped: next } }).catch(() => {}) }
  const step = START[at], finished = step ? start.done[step.id] : [], count = START.filter(item => start.done[item.id].length).length
  return (
    <Page width="max-w-5xl" className="gap-6">
      <PageHead title={t('Primeiros passos')} subtitle={t('{{done}} de {{total}} prontos. Dá para pular qualquer um e voltar depois.', { done: count, total: START.length })} />
      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
        <nav aria-label={t('Passos')}>
          <ol className="grid grid-cols-4 gap-1.5 lg:grid-cols-1 lg:gap-1">{START.map((item, index) => {
            const done = start.done[item.id].length > 0, now = item.id === opened
            return <li key={item.id}><button type="button" aria-current={now ? 'step' : undefined} onClick={() => go(index)}
              className={cn('grid min-h-14 w-full justify-items-center gap-1 rounded-lg px-1 py-2 text-center text-xs font-medium transition-colors lg:flex lg:min-h-11 lg:items-center lg:gap-3 lg:px-3 lg:text-left lg:text-sm', now ? 'bg-surface-2 text-ink' : 'text-muted hover:bg-surface-2 hover:text-ink')}>
              <span aria-hidden className={cn('grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums', done ? 'border-accent bg-accent text-accent-ink' : now ? 'border-accent text-accent-deep' : 'border-control')}>{done ? <Check className="size-3.5" /> : index + 1}</span>
              <span className="min-w-0 max-w-full max-sm:line-clamp-2 [overflow-wrap:anywhere]">{t(item.title)}</span><span className="sr-only">{done ? t('pronto') : skipped.includes(item.id) ? t('ficou para depois') : t('falta')}</span>
            </button></li>
          })}</ol>
        </nav>
        {step ? (
          <section key={step.id} aria-labelledby="passo" className="grid min-w-0 animate-pop content-start gap-5">
            <header className="grid gap-1.5">
              <p className="flex items-center gap-2 text-sm text-muted">{t('Passo {{index}} de {{total}}', { index: at + 1, total: START.length })}{step.essential ? <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-deep">{t('o essencial')}</span> : null}</p>
              <h2 id="passo" ref={title} tabIndex={-1} className="text-xl font-semibold outline-none">{t(step.title)}</h2>
              <p className="max-w-prose text-muted">{t(step.why)}</p>
            </header>
            {step.id === 'onde' ? <Where machines={start.machines} /> : step.id === 'ias' ? <Accounts machines={start.machines} only={AIS} /> : step.id === 'codigo' ? <Accounts machines={start.machines} only={FORGES} /> : <FirstProject machines={start.machines} />}
            <p role="status" data-done={finished.length > 0} className={cn('flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-sm', finished.length ? 'bg-accent-soft text-ink' : 'bg-surface-2 text-muted')}>
              {finished.length ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden /> : <CircleDashed className="mt-0.5 size-4 shrink-0" aria-hidden />}
              <span className="min-w-0 [overflow-wrap:anywhere]">{finished.length ? t('Conferido: {{names}}', { names: finished.slice(0, 4).join(', ') + (finished.length > 4 ? '…' : '') }) : start.loading ? t('Conferindo…') : t('Ainda falta. Esta linha muda sozinha quando der certo.')}</span>
            </p>
            <footer className="flex flex-wrap items-center gap-2 border-t pt-4">
              {at ? <Button variant="ghost" icon={ArrowLeft} className="-ml-2" onClick={() => go(at - 1)}>{t('Voltar')}</Button> : null}
              <span className="flex-1" />
              {finished.length ? <Button variant="primary" onClick={() => { mark(step.id, false); go(at + 1) }}>{t('Continuar')}<ArrowRight aria-hidden /></Button>
                : <Button onClick={() => { mark(step.id, true); go(at + 1) }}>{t('Pular este passo')}<ArrowRight aria-hidden /></Button>}
            </footer>
          </section>
        ) : <Ready done={start.done} open={id => void navigate(stepPath(id))} learn={() => { void change({ tutorial: { offered: true } }).catch(() => {}); void navigate('/tutorial') }} leave={() => void navigate('/')} />}
      </div>
    </Page>
  )
}

const Option = ({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) => (
  <li className="flex gap-3.5 py-3.5"><Icon className="mt-0.5 size-5 shrink-0 text-muted" strokeWidth={1.75} aria-hidden /><div className="grid min-w-0 gap-1"><strong className="font-medium">{title}</strong><p className="text-sm text-muted">{children}</p></div></li>
)
function Where({ machines }: { machines: MachineView[] }) {
  const t = useT(), person = usePerson(), here = onlyHere()
  return <>
    <ul className="divide-y border-y">
      <Option icon={MonitorCheck} title={t('Neste computador')}>{here ? t('É o caso de agora: o painel e a máquina rodam juntos aqui, e só este computador os abre. Nada mais é preciso.') : t('O instalador para Linux, Windows e macOS põe tudo num computador só, sem domínio. Está na página de versões do projeto.')}</Option>
      <Option icon={Laptop} title={t('Em outro computador')}>{t('O seu notebook ou o PC do escritório, com Linux, macOS ou Windows pelo WSL. Ele aparece aqui enquanto estiver ligado.')}</Option>
      <Option icon={Server} title={t('Em um servidor')}>{t('Uma VPS com Linux fica ligada sempre: as IAs continuam trabalhando com o seu computador desligado. 2 GB de memória bastam para começar.')}</Option>
      <Option icon={Smartphone} title={t('Em um celular Android')}>{t('Pelo Termux. Serve para testar e para tarefas leves; o sistema pode parar o serviço para poupar bateria.')}</Option>
    </ul>
    {here ? <Hint>{t('Para juntar outras máquinas, o painel precisa de um endereço que elas alcancem: instale-o em um servidor com um domínio.')}</Hint>
      : administers(person) ? <div className="flex flex-wrap items-center gap-3"><Button variant={machines.some(machine => machine.state === 'online') ? 'tonal' : 'primary'} icon={Server} onClick={() => openSheet('nova-maquina')}>{t('Adicionar máquina')}</Button><Hint className="min-w-0 flex-1 basis-52">{t('Mostra o comando para colar no terminal dela e um código que vale 10 minutos.')}</Hint></div> : null}
  </>
}
function Accounts({ machines, only }: { machines: MachineView[]; only: typeof AIS | typeof FORGES }) {
  const t = useT(), shown = machines.filter(machine => machine.state === 'online' && machine.can.includes('machines.view') && machine.can.includes('tools.manage'))
  return <>
    {shown.length ? <ul className="@container divide-y border-y">{shown.map(machine => <MachineAccounts key={machine.id} machine={machine} only={only} />)}</ul> : <NoMachine />}
    <Hint className="max-w-prose">{only === AIS ? t('Instalar e Conectar abrem ao lado, com o que vai rodar. Você entra na sua própria conta, pelo navegador, e ela fica guardada só naquela máquina.') : t('Conectar mostra um código para digitar no site do GitHub ou do GitLab. A conta fica guardada só naquela máquina.')}</Hint>
  </>
}
function FirstProject({ machines }: { machines: MachineView[] }) {
  const t = useT(), able = machines.filter(canAdd)
  return able.length ? <>
    <div className="flex flex-wrap gap-2"><Button variant="tonal" onClick={() => void addProject(able, 'clone')}>{t('Clonar um repositório')}</Button><Button onClick={() => void addProject(able, 'add')}>{t('Usar uma pasta')}</Button></div>
    <Hint className="max-w-prose">{t('Sem um projeto também dá para começar: uma conversa geral serve para perguntar e para cuidar da máquina.')}</Hint>
  </> : <NoMachine />
}
const NoMachine = () => { const t = useT(); return <Hint className="rounded-xl border border-dashed px-4 py-6 text-center">{t('Primeiro conecte uma máquina: é nela que isto acontece.')}</Hint> }

function Ready({ done, open, learn, leave }: { done: Record<StartId, string[]>; open(id: StartId): void; learn(): void; leave(): void }) {
  const t = useT(), person = usePerson(), missing = START.filter(step => !done[step.id].length)
  return (
    <section aria-labelledby="passo" className="grid min-w-0 animate-pop content-start gap-5">
      <header className="grid gap-1.5"><h2 id="passo" tabIndex={-1} className="text-xl font-semibold outline-none">{missing.length ? t('Dá para começar assim') : t('Tudo pronto')}</h2>
        <p className="max-w-prose text-muted">{done.ias.length ? t('Escreva o primeiro pedido, ou faça o tutorial antes: são passos curtos, e ele continua de onde você parar.') : t('Falta conectar uma IA. Sem ela as conversas não começam, mas o resto do painel já funciona.')}</p></header>
      <ul className="divide-y border-y">{START.map(step => { const names = done[step.id]; return (
        <li key={step.id} className="flex min-h-12 items-center gap-3 py-1.5 text-sm">{names.length ? <CircleCheck className="size-4 shrink-0 text-accent" aria-hidden /> : <CircleDashed className="size-4 shrink-0 text-muted" aria-hidden />}
          <span className="grid min-w-0 flex-1"><span className="font-medium">{t(step.title)}</span><span className="truncate text-muted">{names.length ? names.join(', ') : t('ficou para depois')}</span></span>
          {names.length ? null : <Button size="sm" aria-label={t('Fazer agora: {{step}}', { step: t(step.title) })} onClick={() => open(step.id)}>{t('Fazer agora')}</Button>}</li>
      ) })}</ul>
      <div className="flex flex-wrap gap-2">
        {done.ias.length && person.may('sessions.write') ? <Button variant="primary" icon={MessageSquarePlus} onClick={() => newSession()}>{t('Começar a primeira conversa')}</Button> : null}
        <Button variant={done.ias.length ? 'tonal' : 'primary'} icon={GraduationCap} onClick={learn}>{t('Fazer o tutorial')}</Button>
        <Button variant="ghost" icon={House} onClick={leave}>{t('Ir para a Home')}</Button>
      </div>
    </section>
  )
}
