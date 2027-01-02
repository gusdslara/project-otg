import { ArrowLeft, ArrowRight, Award, Check, Circle, MonitorPlay, PartyPopper, Play, RotateCcw } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { ProgressBar, ProgressRing } from '@/components/Progress'
import { Hint, PageHead, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { confirmDialog, toast } from '@/features/shell/feedback'
import { Page } from '@/features/shell/Shell'
import { errorText } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { usePerson } from '@/live/machines'
import { useGuide, type Guide } from './api'
import { courseFor, type Step } from './course'
import { courseOf, type Course, type Standing } from './progress'
import { entryOf, screensFor, taughtBy } from './spot/screens'
import { returned } from './spot/tour'
import { showStep } from './stage'

const stepLink = (step: Step) => '/tutorial/' + step.id
const progress = (done: number, total: number) => ({ percent: total ? Math.floor(done / total * 100) : 0, done, total, label: '' })

/** #/tutorial: o curso inteiro; #/tutorial/<passo>: uma lição. O progresso é da conta, e é o mesmo em todo aparelho. */
export default function TutorialPage() {
  const person = usePerson(), { passo } = useParams(), guide = useGuide()
  if (!person.me && !guide.known) return <Page width="max-w-5xl"><Skeletons /></Page>
  if (person.me?.limited || person.me === undefined) return <Navigate replace to="/" />
  if (!guide.guide) return <Page width="max-w-5xl">{guide.known ? <Unread /> : <Skeletons />}</Page>
  const course = courseOf(courseFor(person.may), guide.guide.tutorial), at = course.steps.findIndex(({ step }) => step.id === passo)
  if (passo && at < 0) return <Navigate replace to="/tutorial" />
  return at < 0 ? <Overview course={course} guide={guide} /> : <Lesson key={passo} course={course} at={at} guide={guide} />
}
const Unread = () => { const t = useT(); return <Hint role="alert">{t('O seu progresso não pôde ser lido agora. Tente de novo em instantes.')}</Hint> }
const failed = (error: unknown) => toast(errorText(error), 'error')

function Overview({ course, guide }: { course: Course; guide: Guide }) {
  const t = useT(), navigate = useNavigate(), { next, seen, total, done } = course, earned = course.modules.filter(item => item.done)
  // As telas com destaque, na ordem; o passeio começa na primeira que ainda tem o que ensinar.
  const person = usePerson(), modules = course.modules.map(item => item.module), tourButton = useRef<HTMLButtonElement>(null)
  const screens = screensFor(person.may).filter(screen => entryOf(screen, modules)), known = new Set(guide.guide!.tutorial.seen)
  const first = screens.find(screen => taughtBy(screen, modules).some(id => !known.has(id))) ?? screens[0]
  useEffect(() => { void import('./demo/answer'); if (returned.get()) { returned.set(false); tourButton.current?.focus() } }, [])
  const restart = async () => { if (await confirmDialog(tr('Recomeçar o tutorial?'), tr('Os passos voltam a aparecer como não vistos. Nada mais muda.'), tr('Recomeçar'))) await guide.change({ tutorial: { restart: true } }).catch(failed) }
  return (
    <Page width="max-w-5xl" className="gap-6">
      <PageHead title={t('Tutorial')} subtitle={t('Como usar cada parte do OTG, em passos curtos.')} />
      <section aria-label={t('Seu progresso')} className="grid gap-4 rounded-2xl border bg-surface p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          {done ? <PartyPopper className="size-9 shrink-0 animate-pop text-accent" strokeWidth={1.5} aria-hidden /> : <ProgressRing progress={progress(seen, total)} tone="ok" className="size-14 scale-110" label={t('Progresso do tutorial')} text={t('{{done}} de {{count}} passos', { done: seen, count: total })} />}
          <div className="min-w-0 flex-1 basis-52"><h2 className="font-semibold">{done ? t('Curso concluído') : seen ? t('Continue de onde parou') : t('Comece pelo começo')}</h2>
            <p className="text-sm text-muted">{done ? t('Você viu os {{count}} passos. Reveja qualquer um quando precisar.', { count: total }) : next ? t(next.title) + ' · ' + t('{{done}} de {{count}} passos', { done: seen, count: total }) : ''}</p></div>
          {next ? <Button variant="primary" icon={Play} onClick={() => void navigate(stepLink(next))}>{seen ? t('Continuar') : t('Começar')}</Button> : null}
          {first ? <Button ref={tourButton} variant={next ? 'tonal' : 'primary'} icon={MonitorPlay} title={t('O fundo escurece e os botões principais de cada tela aparecem de uma vez, com dados de exemplo.')} onClick={() => showStep(entryOf(first, modules)!)}>{t('Conhecer as telas')}</Button> : null}
          {seen ? <Button variant="ghost" icon={RotateCcw} onClick={() => void restart()}>{t('Recomeçar')}</Button> : null}
        </div>
        <div className="grid gap-2 border-t pt-4"><h3 className="text-sm font-medium">{t('Conquistas')} <span className="font-normal tabular-nums text-muted">{earned.length}/{course.modules.length}</span></h3>
          <ul className="flex flex-wrap gap-1.5">{course.modules.map(({ module, done: got }) => <li key={module.id} data-badge={module.id} data-earned={got} className={cn('inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium', got ? 'bg-accent-soft text-accent-deep' : 'border border-dashed text-muted')}>{got ? <Award className="size-3.5" aria-hidden /> : <Circle className="size-3" aria-hidden />}{t(module.badge)}<span className="sr-only">{got ? t('conquistada') : t('falta')}</span></li>)}</ul></div>
      </section>
      <ol className="grid gap-x-8 gap-y-7 md:grid-cols-2">{course.modules.map(item => <ModuleBlock key={item.module.id} item={item} seen={guide.guide!.tutorial.seen} />)}</ol>
    </Page>
  )
}
function ModuleBlock({ item: { module, seen: count, total, done }, seen }: { item: Standing; seen: string[] }) {
  const t = useT(), Icon = module.icon
  return (
    <li className="grid content-start gap-2.5" data-module={module.id}>
      <div className="flex items-start gap-3"><span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', done ? 'bg-accent-soft text-accent-deep' : 'bg-surface-2 text-muted')}><Icon className="size-4.5" aria-hidden /></span>
        <div className="min-w-0 flex-1"><h2 className="font-semibold leading-tight">{t(module.title)}</h2><p className="text-sm text-muted">{t(module.about)}</p></div></div>
      <ProgressBar progress={{ ...progress(count, total) }} tone="ok" waiting={false} label={t('Progresso de {{module}}', { module: t(module.title) })} text={count + '/' + total} />
      <StepList steps={module.steps} seen={seen} />
    </li>
  )
}
function StepList({ steps, seen, now }: { steps: readonly Step[]; seen: string[]; now?: string }) {
  const t = useT()
  return <ol className="grid">{steps.map(step => { const done = seen.includes(step.id); return (
    <li key={step.id}><Link to={stepLink(step)} aria-current={step.id === now ? 'step' : undefined} className={cn('flex min-h-10 items-center gap-2.5 rounded-lg px-2 text-sm transition-colors hover:bg-surface-2 pointer-coarse:min-h-11', step.id === now ? 'bg-surface-2 font-medium' : done ? 'text-muted' : '')}>
      {done ? <Check className="size-4 shrink-0 text-accent" aria-hidden /> : <Circle className="size-4 shrink-0 text-control" aria-hidden />}<span className="min-w-0 flex-1">{t(step.title)}</span><span className="sr-only">{done ? t('visto') : t('por ver')}</span></Link></li>
  ) })}</ol>
}

function Lesson({ course, at, guide }: { course: Course; at: number; guide: Guide }) {
  const t = useT(), navigate = useNavigate(), { step, module } = course.steps[at]!, before = course.steps[at - 1]?.step, after = course.steps[at + 1]?.step, title = useRef<HTMLHeadingElement>(null)
  const { seen, last } = guide.guide!.tutorial, inside = module.steps.indexOf(step), known = seen.includes(step.id)
  useEffect(() => { returned.set(false); void import('./demo/answer'); title.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { if (last !== step.id) void guide.change({ tutorial: { last: step.id } }).catch(() => {}) }, [step.id]) // eslint-disable-line react-hooks/exhaustive-deps -- só ao abrir a lição
  const learn = () => {
    const now = courseOf(course.modules.map(item => item.module), { seen: [...seen, step.id], last }), got = !known && now.modules.find(item => item.module.id === module.id)?.done
    void guide.change({ tutorial: { see: [step.id], ...(now.done ? { finished: true } : {}) } }).catch(failed)
    if (got) toast(t('Conquista: {{badge}}', { badge: t(module.badge) }))
    void navigate(now.done && !course.done || !after ? '/tutorial' : stepLink(after))
  }
  return (
    <Page width="max-w-5xl" className="gap-5">
      <PageHead title={t('Tutorial')} subtitle={t(module.title)} />
      <div className="grid gap-3"><Link to="/tutorial" className="tap inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" aria-hidden />{t('Todos os módulos')}</Link>
        <ProgressBar progress={progress(course.seen, course.total)} tone="ok" label={t('Progresso do tutorial')} text={t('{{done}} de {{count}} passos', { done: course.seen, count: course.total })} /></div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_16rem] lg:gap-10">
        <article aria-labelledby="licao" className="grid animate-pop content-start gap-5">
          <header className="grid gap-1.5"><p className="flex items-center gap-2 text-sm text-muted"><module.icon className="size-4 shrink-0" aria-hidden />{t(module.title)} · {t('Passo {{index}} de {{total}}', { index: inside + 1, total: module.steps.length })}</p>
            <h2 id="licao" ref={title} tabIndex={-1} className="text-xl font-semibold outline-none">{t(step.title)}</h2></header>
          <div className="grid max-w-prose gap-3 leading-relaxed">{step.text.map(text => <p key={text}>{t(text)}</p>)}</div>
          <Button icon={MonitorPlay} variant="tonal" className="justify-self-start" onClick={() => showStep(step)}>{t('Ver na tela')}</Button>
          <footer className="flex flex-wrap items-center gap-2 border-t pt-4">
            {before ? <Button variant="ghost" icon={ArrowLeft} className="-ml-2" onClick={() => void navigate(stepLink(before))}>{t('Anterior')}</Button> : null}<span className="flex-1" />
            {known ? <Button variant="ghost" onClick={() => void guide.change({ tutorial: { unsee: [step.id] } }).catch(failed)}>{t('Marcar como não visto')}</Button> : null}
            <Button variant="primary" onClick={learn}>{!after ? t('Concluir') : known ? t('Próximo') : t('Entendi, próximo')}<ArrowRight aria-hidden /></Button>
          </footer>
        </article>
        <nav aria-label={t('Passos deste módulo')} className="lg:border-l lg:pl-5"><StepList steps={module.steps} seen={seen} now={step.id} /></nav>
      </div>
    </Page>
  )
}
