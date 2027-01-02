import { ArrowRight, ArrowRightLeft, Columns3Cog, Ellipsis, Plus, RefreshCw, SquareKanban, SquarePlus } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import type { BoardItem, BoardView } from '../../../../shared/github'
import { Badge, Empty, Heading, Mono, Select, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel } from '@/components/ui/menu'
import { kanbanDevice } from '@/features/auth/access'
import { columnLabel } from '@/features/kanban/model'
import { chooseDialog, textDialog, toast } from '@/features/shell/feedback'
import { useAddressParams } from '@/features/shell/nav'
import { sheetLink } from '@/features/shell/sheets'
import { ApiError } from '@/lib/api'
import { heard } from '@/lib/heard'
import { tr, useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import { ago, clock } from '@/lib/time'
import { cn } from '@/lib/utils'
import { problemKind, projectText, useBoardView, useBusy, useGithub, useGithubHome, type BoardAt } from './api'
import { ColumnsDialog } from './ColumnsDialog'
import { CardChip, GithubTrouble, Notice, SourceLink, troubleOf } from './parts'
import { PlainBoard } from './PlainBoard'

/** O servidor sem banco, ou o acesso direto a uma máquina: os quadros continuam, sem ligação com os cards. */
const noDatabase = (error: unknown) => error instanceof ApiError && error.status === 503 && !problemKind(error)

/** Traz itens para o Kanban. Sem um projeto só para o repositório dele, a pessoa escolhe. Devolve quantos vieram. */
export async function bringItems(send: ReturnType<typeof useGithub>['send'], board: BoardAt, view: Pick<BoardView, 'projects'>, items: Pick<BoardItem, 'id' | 'title' | 'projects'>[]): Promise<number> {
  const chosen: { id: string; project: string }[] = []
  for (const item of items) {
    const options = item.projects.length ? view.projects.filter(project => item.projects.includes(project.id)) : view.projects
    if (!options.length) throw new Error(tr('Nenhum projeto do OTG está ao seu alcance para receber este item.'))
    const project = options.length === 1 && item.projects.length ? options[0]! : await chooseDialog(tr('Em qual projeto entra “{{title}}”?', { title: item.title }), options, option => projectText(option, view.projects))
    if (!project) return 0
    chosen.push({ id: item.id, project: project.id })
  }
  await send({ route: 'POST github/items', body: { owner: board.owner, number: board.number, action: 'import', items: chosen } })
  return chosen.length
}

/** GitHub Projects: o quadro como está lá, com as colunas e os itens de todos os repositórios, ligado aos cards daqui. */
export default function BoardPage() {
  const home = useGithubHome()
  const [params, set] = useAddressParams()
  const [kept] = useState(() => saved.get('otg-board') ?? '')
  const wanted = params.get('quadro') ?? kept, boards = home.data?.boards ?? []
  const board = boards.find(item => item.owner + '/' + item.number === wanted) ?? boards[0]
  const view = useBoardView(board && { owner: board.owner, number: board.number })
  const t = useT()
  if (!kanbanDevice() || noDatabase(home.error) || noDatabase(view.error)) return <PlainBoard />
  const problems = home.error ? [troubleOf(home.error)] : home.data && !boards.length && home.data.problems.length ? home.data.problems : view.error && !view.data ? [troubleOf(view.error)] : undefined
  const retry = async () => { await home.refetch(); if (board) await view.refetch() }
  if (problems) return <div className="h-full overflow-y-auto"><header className="px-4 pt-5 empty:hidden lg:px-6"><Heading title={t('GitHub Projects')} /></header><GithubTrouble problems={problems} retry={retry} /></div>
  if (home.data && !board) return <><header className="px-4 pt-5 empty:hidden lg:px-6"><Heading title={t('GitHub Projects')} /></header><Empty icon={SquareKanban} title={t('Nenhum quadro nesta conta')}>{t('Crie um GitHub Project na sua conta para acompanhar os projetos por aqui.')}</Empty></>
  if (!view.data) return <><header className="px-4 pt-5 empty:hidden lg:px-6"><Heading title={t('GitHub Projects')} subtitle={board?.title} /></header><div className="p-4 lg:p-6"><Skeletons className="h-24" /></div></>
  return <Board key={view.data.id} view={view.data} error={view.error} boards={boards} pick={value => { saved.set('otg-board', value); set('quadro', value) }} />
}

function Board({ view, boards, pick, error }: { view: BoardView; boards: { owner: string; number: number; title: string }[]; pick(value: string): void; error: unknown }) {
  const t = useT(), location = useLocation(), { send } = useGithub(), { busy, run } = useBusy()
  const [params, set] = useAddressParams()
  const [columns, setColumns] = useState(false)
  const at = { owner: view.owner, number: view.number }, { settings } = view, options = view.field?.options ?? []
  const project = params.get('projeto') ?? '', repo = params.get('repo') ?? ''
  const repos = [...new Set(view.items.flatMap(item => item.repo ?? []))].sort()
  const shown = view.items.filter(item => (!project || item.card?.project === project || item.projects.includes(project)) && (!repo || item.repo === repo))
  const lanes = [...options.map(({ id, name }) => ({ id: id as string | null, name, to: settings.confirmed ? settings.mapping[id] : undefined })), { id: null, name: t('Sem status'), to: undefined }]
    .map(lane => ({ ...lane, items: shown.filter(item => (options.some(option => option.id === item.option) ? item.option : null) === lane.id) })).filter(lane => lane.id !== null || lane.items.length)
  const missing = view.items.filter(item => !item.card && item.projects.length === 1 && item.state === 'open'), few = missing.slice(0, 50), { problem } = settings
  const trouble = error ? troubleOf(error) : problem
  const bring = (items: BoardItem[], name: string) => run(name, async () => { const count = await bringItems(send, at, view, items); if (count) toast(t('{{count}} itens entraram no Kanban, parados até você liberar.', { count })) })
  const draft = async () => { const title = await textDialog({ title: t('Novo item em {{title}}', { title: view.title }), label: t('Título'), confirm: t('Criar no GitHub'), hint: t('Entra no quadro do GitHub como rascunho.') }); if (title) run('draft', () => send({ route: 'POST github/items', body: { ...at, action: 'draft', title } })) }
  const move = (item: BoardItem, option: string) => run(item.id, () => send({ route: 'POST github/items', body: { ...at, action: 'move', item: item.id, option } }))
  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3 lg:px-6">
        <div className="mr-1 min-w-0 empty:hidden"><Heading title={t('GitHub Projects')} subtitle={view.title + ' · ' + view.owner} /></div>
        {boards.length > 1 ? <Select aria-label={t('Quadro do GitHub')} className="w-auto min-w-0 max-w-60 max-sm:max-w-none max-sm:flex-1 max-sm:basis-36" value={view.owner + '/' + view.number} onChange={event => pick(event.target.value)}>{boards.map(item => <option key={item.owner + item.number} value={item.owner + '/' + item.number}>{item.title} · {item.owner}</option>)}</Select> : null}
        {view.projects.length > 1 ? <Select aria-label={t('Projeto')} className="w-auto min-w-0 max-w-52 max-sm:max-w-none max-sm:flex-1 max-sm:basis-36" value={project} onChange={event => set('projeto', event.target.value)}><option value="">{t('Todos os projetos')}</option>{view.projects.map(item => <option key={item.id} value={item.id}>{projectText(item, view.projects)}</option>)}</Select> : null}
        {repos.length > 1 ? <Select aria-label={t('Repositório')} className="w-auto min-w-0 max-w-52 max-lg:hidden" value={repo} onChange={event => set('repo', event.target.value)}><option value="">{t('Todos os repositórios')}</option>{repos.map(name => <option key={name}>{name}</option>)}</Select> : null}
        <div className="ml-auto flex items-center gap-2 max-sm:w-full max-sm:justify-end">
          {settings.confirmed && !trouble ? <span className="hidden text-xs text-muted xl:inline">{settings.sync ? settings.syncedAt ? t('Em sincronia, conferido {{when}}', { when: ago(settings.syncedAt) }) : t('Em sincronia') : t('Sincronia desligada')}</span> : null}
          {view.canManage ? <>
            {view.field ? <Button icon={Columns3Cog} onClick={() => setColumns(true)}>{t('Colunas')}</Button> : null}
            <Button variant="primary" icon={Plus} busy={busy === 'draft'} onClick={() => void draft()}>{t('Novo item')}</Button>
            {missing.length ? <Menu label={t('Mais ações')} trigger={<IconButton icon={Ellipsis} label={t('Mais ações')} busy={busy === 'all'} />}><MenuItem icon={SquarePlus} hint={t('Entram parados. Nada começa sozinho.')} onSelect={() => bring(few, 'all')}>{t('Trazer {{count}} itens para o Kanban', { count: few.length })}</MenuItem></Menu> : null}
          </> : null}
        </div>
      </header>
      <div className="grid gap-2 px-4 pt-3 empty:hidden lg:px-6">
        {trouble ? <Notice><span className="min-w-0 flex-1">{heard(trouble.text)} {trouble.retryAt ? t('O que mudou aqui espera e vai depois das {{time}}.', { time: clock(trouble.retryAt) }) : t('O que mudou aqui espera e vai quando der.')}</span><Button size="sm" icon={RefreshCw} busy={busy === 'again'} onClick={() => run('again', () => send({ route: 'POST github/items', body: { ...at, action: 'sync' } }))}>{t('Tentar de novo')}</Button></Notice> : null}
        {!view.field ? <Notice tone="info">{t('Este quadro não tem o campo Status, que faz as colunas do GitHub. Os itens aparecem, mas não há o que ligar às colunas daqui.')}</Notice>
          : !settings.confirmed ? <Notice tone="info"><span className="min-w-0 flex-1 basis-64">{t('As colunas deste quadro ainda não estão ligadas às do Kanban. Até você confirmar, o que vier entra parado em Ideias e nada se move dos dois lados.')}</span>{view.canManage ? <Button size="sm" variant="tonal" onClick={() => setColumns(true)}>{t('Ligar as colunas')}</Button> : null}</Notice> : null}
        {settings.confirmed && options.some(option => settings.mapping[option.id] === undefined) ? <Notice><span className="min-w-0 flex-1">{t('Há coluna nova no GitHub sem correspondência aqui.')}</span>{view.canManage ? <Button size="sm" onClick={() => setColumns(true)}>{t('Conferir')}</Button> : null}</Notice> : null}
        {view.truncated ? <Notice tone="info">{t('O quadro tem mais de {{count}} itens. Aqui aparecem os primeiros.', { count: view.items.length })}</Notice> : null}
      </div>
      <div className="flex min-h-0 flex-1 snap-x scroll-px-4 gap-3 overflow-x-auto px-4 py-4 lg:px-6">{lanes.map(lane => (
        <section key={lane.id ?? '-'} aria-label={lane.name} className="flex w-[min(19rem,84vw)] shrink-0 snap-start flex-col">
          <header className="flex min-h-9 min-w-0 items-center gap-2 px-1"><h2 className="truncate text-sm">{lane.name}</h2><Mono className="text-xs">{lane.items.length}</Mono>{lane.to !== undefined ? <span className="ml-auto inline-flex min-w-0 items-center gap-1 text-xs text-muted"><ArrowRight className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{lane.to ? columnLabel(lane.to) : t('Não acompanha')}</span></span> : null}</header>
          <div className="grid min-h-24 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto overscroll-contain rounded-xl bg-side p-2">{lane.items.map(item => (
            <article key={item.id} aria-label={item.title} className={cn('relative grid min-w-0 gap-2 rounded-xl border bg-surface p-3 transition-colors hover:border-line-strong', item.state !== 'open' && 'text-muted')}>
              <Link {...sheetLink(location, 'github', view.owner + '/' + view.number + '/' + item.id)} className="rounded font-medium leading-snug [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl">{item.title}</Link>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-muted"><SourceLink source={{ ...item, board: view }} full plain className="max-w-full font-mono" />{item.state !== 'open' ? <Badge>{item.state === 'merged' ? t('Mergeado') : t('Fechado')}</Badge> : null}{item.labels.slice(0, 2).map(label => <Badge key={label} className="max-w-28"><span className="truncate">{label}</span></Badge>)}</div>
              {item.card?.note ? <p className="text-xs leading-5 text-muted">{heard(item.card.note)}</p> : null}
              <div className="flex min-w-0 items-center justify-between gap-2">{item.card ? <CardChip card={item.card} /> : view.canManage ? <Button size="sm" variant="tonal" icon={SquarePlus} className="relative z-1" busy={busy === item.id} onClick={() => bring([item], item.id)}>{t('Trazer para o Kanban')}</Button> : <span />}
                {view.canManage && options.length > 1 ? <span className="relative z-1 -mb-1 -mr-1"><Menu trigger={<IconButton icon={ArrowRightLeft} label={t('Mover {{title}}', { title: item.title })} />}><MenuLabel>{t('Mover no GitHub para')}</MenuLabel>{options.filter(option => option.id !== item.option).map(option => <MenuItem key={option.id} onSelect={() => move(item, option.id)}>{option.name}</MenuItem>)}</Menu></span> : null}</div>
            </article>
          ))}{lane.items.length ? null : <p className="p-3 text-center text-sm text-muted">{t('Vazio')}</p>}</div>
        </section>
      ))}</div>
      {columns ? <ColumnsDialog view={view} onClose={() => setColumns(false)} /> : null}
    </div>
  )
}
