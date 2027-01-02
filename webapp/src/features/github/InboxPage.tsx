import { Ban, CircleAlert, CircleDot, Inbox as InboxIcon, LoaderCircle, Search, SlidersHorizontal, Sparkles, SquarePlus } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import type { InboxIssue, InboxProject } from '../../../../shared/github'
import { Badge, Empty, Hint, Input, PageHead, Select, Skeletons, Tabs, Toggle } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { kanbanDevice } from '@/features/auth/access'
import { AgentPicker, pickBody } from '@/features/kanban/AgentPicker'
import { useAddressParams } from '@/features/shell/nav'
import { Page } from '@/features/shell/Shell'
import { sheetLink } from '@/features/shell/sheets'
import { errorText } from '@/lib/api'
import { heard } from '@/lib/heard'
import { msg, useT } from '@/lib/i18n'
import { ago } from '@/lib/time'
import { cn } from '@/lib/utils'
import { projectText, useBusy, useGithub, useIssues, waiting } from './api'
import { useDecide } from './decide'
import { kinds, verdicts } from './labels'
import { CardChip, GithubTrouble, Notice, SourceLink } from './parts'

const tabs = [{ id: 'decidir', label: msg('A decidir') }, { id: 'cards', label: msg('Viraram card') }, { id: 'ignoradas', label: msg('Ignoradas') }, { id: 'fechadas', label: msg('Fechadas') }] as const
type Tab = (typeof tabs)[number]['id']
const tabOf = (issue: InboxIssue): Tab => issue.decision === 'card' ? 'cards' : issue.decision === 'ignored' ? 'ignoradas' : issue.decision === 'closed' || issue.state !== 'open' ? 'fechadas' : 'decidir'
const noneText: Record<Tab, string> = { decidir: msg('Nenhuma issue esperando decisão.'), cards: msg('Nenhuma issue virou card ainda.'), ignoradas: msg('Nenhuma issue ignorada.'), fechadas: msg('Nenhuma issue fechada por aqui.') }

/** As issues do GitHub antes de virarem trabalho: a pessoa decide, com a opinião da IA se quiser. */
export default function InboxPage() {
  const t = useT(), location = useLocation(), query = useIssues()
  const [params, set] = useAddressParams()
  const [term, setTerm] = useState(''), [settings, setSettings] = useState(false)
  const project = params.get('projeto') ?? '', kind = params.get('tipo') ?? '', tab = tabs.find(item => item.id === params.get('aba'))?.id ?? 'decidir'
  const { data } = query, words = term.trim().toLocaleLowerCase()
  const head = (subtitle?: string) => (
    <PageHead title={t('Entrada')} subtitle={subtitle ?? t('Issues do GitHub esperando uma decisão sua')}>
      {data?.canManage && data.projects.length ? <Button icon={SlidersHorizontal} onClick={() => setSettings(true)}>{t('Análise automática')}</Button> : null}
    </PageHead>
  )
  if (!kanbanDevice()) return <Page width="max-w-4xl">{head()}<Empty icon={InboxIcon} title={t('A entrada precisa do painel')}>{t('Abra pelo endereço do painel, que guarda o que foi decidido em cada issue.')}</Empty></Page>
  if (!data) return <Page width="max-w-4xl">{head()}{query.error ? <Empty icon={CircleAlert} title={t('Não deu para abrir a entrada')} action={<Button variant="primary" onClick={() => void query.refetch()}>{t('Tentar de novo')}</Button>}>{errorText(query.error)}</Empty> : <Skeletons className="h-20" />}</Page>
  const scoped = data.issues.filter(issue => (!project || issue.project === project) && (!kind || (kind === 'sem' ? !issue.analysis?.result : issue.analysis?.result?.kind === kind)) && (!words || (issue.title + ' ' + issue.repo + ' #' + issue.number).toLocaleLowerCase().includes(words)))
  const shown = scoped.filter(issue => tabOf(issue) === tab), failed = data.projects.filter(item => item.problem && (!project || item.id === project)), filtering = Boolean(project || kind || words)
  const sign = data.projects.length > 0 && data.projects.every(item => item.problem?.kind === 'login' || item.problem?.kind === 'scope')
  return (
    <Page width="max-w-4xl" className="gap-4">
      {head(t('{{count}} issues esperando decisão', { count: waiting(data).length }))}
      {!data.projects.length ? <Empty icon={CircleDot} title={t('Nenhum projeto com repositório no GitHub')}>{t('As issues aparecem aqui quando uma máquina sua tiver a pasta de um repositório do GitHub.')}</Empty>
        : sign ? <GithubTrouble problems={[{ machine: null, kind: 'login', text: data.projects[0]!.problem!.text }]} retry={query.refetch} /> : <>
        <Tabs label={t('Situação das issues')} value={tab} onChange={value => set('aba', value === 'decidir' ? null : value)} items={tabs.map(item => { const count = scoped.filter(issue => tabOf(issue) === item.id).length; return { id: item.id, label: <>{t(item.label)}{count ? <span className="font-mono text-xs text-muted">{count}</span> : null}</> } })} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-56"><span className="sr-only">{t('Buscar issue')}</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><Input type="search" className="pl-9" placeholder={t('Buscar issue')} value={term} onChange={event => setTerm(event.target.value)} /></label>
          {data.projects.length > 1 || project ? <Select aria-label={t('Projeto')} className="w-auto min-w-0 flex-1 basis-36 sm:max-w-52" value={project} onChange={event => set('projeto', event.target.value)}><option value="">{t('Todos os projetos')}</option>{data.projects.map(item => <option key={item.id} value={item.id}>{projectText(item, data.projects)}</option>)}</Select> : null}
          <Select aria-label={t('Opinião da IA')} className="w-auto min-w-0 flex-1 basis-36 sm:max-w-48" value={kind} onChange={event => set('tipo', event.target.value)}><option value="">{t('Qualquer tipo')}</option>{Object.entries(kinds).map(([id, item]) => <option key={id} value={id}>{t(item.label)}</option>)}<option value="sem">{t('Sem análise')}</option></Select>
        </div>
        {query.error ? <Notice><span className="min-w-0 flex-1">{t('Mostrando o que foi lido antes.')} {errorText(query.error)}</span><Button size="sm" onClick={() => void query.refetch()}>{t('Tentar de novo')}</Button></Notice> : null}
        {failed.map(item => <Notice key={item.id}><span className="min-w-0 flex-1"><strong className="font-medium">{projectText(item, data.projects)}</strong>: {heard(item.problem!.text)}</span></Notice>)}
        {shown.length ? <ul className="grid gap-2">{shown.map(issue => <Row key={issue.contentId} issue={issue} projects={data.projects} manage={data.canManage && tab === 'decidir'} to={sheetLink(location, 'issue', issue.project + '/' + issue.contentId)} />)}</ul>
          : <Empty icon={InboxIcon} title={filtering ? t('Nada com estes filtros') : t(noneText[tab])} action={filtering ? <Button onClick={() => { setTerm(''); set('projeto', null); set('tipo', null) }}>{t('Limpar filtros')}</Button> : undefined}>{!filtering && tab === 'decidir' ? t('Quando alguém abrir uma issue nos seus repositórios, ela aparece aqui.') : undefined}</Empty>}
        {tab === 'decidir' && data.projects.some(item => item.truncated) ? <Hint className="text-center">{t('Há mais issues no GitHub. Aqui entram as 100 mexidas por último em cada repositório.')}</Hint> : null}
      </>}
      {settings ? <AutoDialog projects={data.projects} onClose={() => setSettings(false)} /> : null}
    </Page>
  )
}

function Row({ issue, projects, manage, to }: { issue: InboxIssue; projects: InboxProject[]; manage: boolean; to: ReturnType<typeof sheetLink> }) {
  const t = useT(), { busy, decide } = useDecide(issue), project = projects.find(item => item.id === issue.project), { analysis } = issue
  const verdict = analysis?.result && verdicts[analysis.result.verdict], Kind = analysis?.result && kinds[analysis.result.kind].icon
  return (
    <li className="@container relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-xl border bg-surface p-3 transition-colors hover:border-line-strong sm:px-4">
      <div className="grid min-w-0 gap-1.5">
        <Link {...to} className="line-clamp-2 rounded font-medium leading-snug [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl">{issue.title}</Link>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted"><SourceLink source={{ ...issue, board: null }} full plain className="max-w-full font-mono" />{project && project.repo?.split('/')[1] !== project.name ? <span>{project.name}</span> : null}{issue.author ? <span>{issue.author}</span> : null}<span>{ago(issue.updatedAt)}</span>{issue.labels.slice(0, 2).map(label => <Badge key={label} className="max-w-28"><span className="truncate">{label}</span></Badge>)}</div>
        {issue.card || analysis ? <div className="flex min-w-0 flex-wrap items-center gap-2">
          {issue.card ? <CardChip card={issue.card} /> : null}
          {analysis?.state === 'running' || analysis?.state === 'queued' ? <Badge tone="busy"><LoaderCircle className="animate-spin" aria-hidden />{t('IA lendo')}</Badge> : analysis?.state === 'failed' ? <Badge>{t('A análise falhou')}</Badge> : null}
          {verdict && Kind ? <span data-tone={verdict.tone} className={cn('inline-flex min-h-5 items-center gap-1 rounded-full bg-tone-soft px-2 text-[0.72rem] font-semibold text-tone-ink', analysis.stale && 'opacity-70')}><Kind className="size-3" aria-hidden />{t(verdict.label)}{analysis.stale ? ' · ' + t('desatualizada') : ''}</span> : null}
        </div> : null}
      </div>
      {manage ? <div className="relative z-1 flex items-center gap-1 max-sm:hidden"><Button size="sm" variant="tonal" icon={SquarePlus} busy={busy === 'card'} onClick={() => decide('card')}>{t('Virar card')}</Button><IconButton icon={Ban} label={t('Ignorar {{title}}', { title: issue.title })} busy={busy === 'ignore'} onClick={() => decide('ignore')} /></div> : null}
    </li>
  )
}

/** Por projeto, desligada até alguém ligar: gasta a cota de quem é dono da máquina. */
function AutoDialog({ projects, onClose }: { projects: InboxProject[]; onClose(): void }) {
  const t = useT(), { send } = useGithub(), { busy, run } = useBusy()
  const change = (project: InboxProject, body: { analyze?: boolean; agent?: ReturnType<typeof pickBody> }) => run(project.id, () => send({ route: 'PATCH github/projects/:id', id: project.id, body: body as { analyze?: boolean } }))
  return (
    <Dialog wide title={t('Análise automática')} description={t('A IA lê as issues novas e dá uma opinião, sem mudar nada no código nem no GitHub.')} onClose={onClose}>
      <div className="grid gap-5">
        <p className="flex gap-2 text-sm text-muted"><Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{t('Só entram issues abertas depois de ligar, até 10 por dia em cada projeto, uma por vez. Cada análise usa o agente conectado na máquina do projeto e gasta a cota dele.')}</span></p>
        <ul className="grid gap-4">{projects.map(project => (
          <li key={project.id} className="grid gap-3 border-t pt-4 first:border-t-0 first:pt-0">
            <Toggle label={projectText(project, projects)} hint={project.repo ?? undefined} checked={project.analyze} disabled={busy === project.id} onChange={analyze => change(project, { analyze })} />
            {project.analyze ? <AgentPicker label={t('Quem analisa')} role="reviewer" host={project.host} repo={project.repo ?? undefined} value={project.agent as never} empty={{ text: t('O revisor do projeto'), hint: t('Sem escolher, quem analisa é o revisor do projeto.') }} onChange={pick => change(project, { agent: pickBody(pick) })} /> : null}
          </li>
        ))}</ul>
      </div>
    </Dialog>
  )
}
