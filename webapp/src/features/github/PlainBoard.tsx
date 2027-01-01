import { useQuery } from '@tanstack/react-query'
import { ArrowRightLeft, Plus, Sparkles, SquareKanban } from 'lucide-react'
import { useState } from 'react'
import { Empty, Heading, Mono, Select, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel } from '@/components/ui/menu'
import { newSession } from '@/features/sessions/NewSession'
import { bestPlace, choicesOf } from '@/features/sessions/places'
import { attempt, textDialog } from '@/features/shell/feedback'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import { useFleet } from '@/live/hooks'
import { useMachines } from '@/live/machines'
import { github } from '@/features/projects/github'

interface GhBoard { id?: string; number: number; owner: string; title: string }
interface GhCard { id: string; title: string; status?: string; repository?: string; content?: { url?: string; repository?: string; number?: number } }
const repoOf = (item: GhCard) => String(item.content?.repository || item.repository || '').replace(/^https:\/\/github\.com\//, '')

/** Os quadros sem o painel com banco: perguntados direto à máquina, sem ligação com os cards. Com o banco, quem aparece é BoardPage. */
export function PlainBoard() {
  const t = useT()
  const fleet = useFleet(true), { machines } = useMachines(), choices = choicesOf(fleet.projects)
  const [chosen, setChosen] = useState(() => saved.get('otg-board') ?? '')
  const [repo, setRepo] = useState('')
  const boards = useQuery({ queryKey: ['gh-boards'], retry: false, staleTime: 60_000, queryFn: () => github<{ items: GhBoard[] }>('boards') })
  const board = boards.data?.items.find(b => b.owner + '/' + b.number === chosen) ?? boards.data?.items[0]
  const args = board ? { board: board.number, owner: board.owner } : {}
  const cards = useQuery({ queryKey: ['gh-cards', board?.owner, board?.number], enabled: Boolean(board), retry: false, refetchInterval: 15_000, queryFn: () => github<{ items: GhCard[]; statuses: { id: string; name: string }[] }>('cards', args) })
  const repos = [...new Set((cards.data?.items ?? []).map(repoOf).filter(Boolean))].sort()
  const names = [...(cards.data?.statuses ?? []).map(s => s.name)]
  const none = t('Sem status')
  const shown = (cards.data?.items ?? []).filter(item => !repo || repoOf(item) === repo)
  if (shown.some(item => !item.status || !names.includes(item.status))) names.push(none)
  const start = (item: GhCard) => { const choice = choices.find(p => p.repo?.toLowerCase() === repoOf(item).toLowerCase()), project = choice ? bestPlace(choice, machines) : fleet.projects.find(p => p.repos?.includes(repoOf(item))); newSession({ pc: project?.pc, project: project?.id, text: (item.title + ' ' + (item.content?.url ?? '')).trim() }) }
  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3 lg:px-6">
        <div className="mr-1 min-w-0 empty:hidden"><Heading title={t('GitHub Projects')} subtitle={board ? board.title + ' · ' + board.owner : t('GitHub Projects da sua conta')} /></div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {repos.length > 1 ? <Select aria-label={t('Repositório')} className="w-auto max-w-52" value={repo} onChange={event => setRepo(event.target.value)}><option value="">{t('Todos os repositórios')}</option>{repos.map(r => <option key={r}>{r}</option>)}</Select> : null}
          {(boards.data?.items.length ?? 0) > 1 ? <Select aria-label={t('GitHub Projects')} className="w-auto max-w-52" value={board ? board.owner + '/' + board.number : ''} onChange={event => { setChosen(event.target.value); saved.set('otg-board', event.target.value); setRepo('') }}>{boards.data!.items.map(b => <option key={b.owner + b.number} value={b.owner + '/' + b.number}>{b.title} · {b.owner}</option>)}</Select> : null}
          {board ? <Button variant="primary" icon={Plus} onClick={() => void attempt(async () => { const title = await textDialog({ title: t('Novo card em {{title}}', { title: board.title }), label: t('Título'), confirm: t('Criar card') }); if (title) { await github('draft', { ...args, title }); await cards.refetch() } })}>{t('Novo card')}</Button> : null}
        </div>
      </header>
      {boards.error || cards.error ? <Empty icon={SquareKanban} title={t('Não deu para abrir os quadros')} action={<Button variant="primary" onClick={() => void (boards.error ? boards.refetch() : cards.refetch())}>{t('Tentar de novo')}</Button>}>{errorText(boards.error ?? cards.error)}</Empty>
        : boards.data && !board ? <Empty icon={SquareKanban} title={t('Nenhum quadro nesta conta')}>{t('Crie um GitHub Project na sua conta para acompanhar os projetos por aqui.')}</Empty>
        : !cards.data ? <div className="p-6"><Skeletons className="h-24" /></div>
        : <div className="flex min-h-0 flex-1 snap-x gap-3 overflow-x-auto px-4 py-4 lg:px-6">{names.map(name => {
          const list = shown.filter(item => (item.status && names.includes(item.status) ? item.status : none) === name)
          return <section key={name} aria-label={name} className="flex w-[min(18rem,82vw)] shrink-0 snap-start flex-col"><header className="flex min-h-9 items-center gap-2 px-1"><h2 className="text-sm">{name}</h2><Mono className="text-xs">{list.length}</Mono></header>
            <div className="grid min-h-24 flex-1 content-start gap-2 overflow-y-auto rounded-xl bg-side p-2">{list.map(item => (
              <article key={item.id} className="grid gap-1.5 rounded-xl border bg-surface p-3"><strong className="font-medium leading-snug">{item.title}</strong><Mono className="text-xs">{repoOf(item) ? repoOf(item) + (item.content?.number ? ' #' + item.content.number : '') : t('Rascunho')}</Mono>
                <div className="flex items-center justify-between"><Button size="sm" variant="tonal" icon={Sparkles} onClick={() => start(item)}>{t('Iniciar sessão')}</Button>
                  <Menu trigger={<IconButton icon={ArrowRightLeft} label={t('Mover {{title}}', { title: item.title })} />}><MenuLabel>{t('Mover para')}</MenuLabel>{cards.data.statuses.filter(s => s.name !== name).map(s => <MenuItem key={s.id} onSelect={() => void attempt(async () => { await github('move', { ...args, item: item.id, status: s.id }); await cards.refetch() })}>{s.name}</MenuItem>)}</Menu></div></article>
            ))}{list.length ? null : <p className="p-3 text-center text-sm text-muted">{t('Vazio')}</p>}</div></section>
        })}</div>}
    </div>
  )
}
