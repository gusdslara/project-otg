import { useQuery } from '@tanstack/react-query'
import { CircleDot, ExternalLink, Pencil, Plus, Sparkles } from 'lucide-react'
import { useParams } from 'react-router'
import { Empty, Mono, PageHead, Skeletons } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { newSession } from '@/features/sessions/NewSession'
import { attempt, chooseDialog, textDialog } from '@/features/shell/feedback'
import { Page } from '@/features/shell/Shell'
import { safeUrl } from '@/lib/utils'
import { useDevice, useProjectName } from '@/live/hooks'
import { github } from './github'

interface Issue { number: number; title: string; url: string; repo?: string; labels?: { name: string }[] }

export default function IssuesPage() {
  const { pc = '', project = '' } = useParams()
  const device = useDevice(pc)
  const name = useProjectName(pc)(project)
  const call = <T,>(action: string, args: object = {}) => github<T>(action, { project, ...args }, device)
  const { data, error, isPending, refetch } = useQuery({ queryKey: ['issues', pc, project], enabled: Boolean(device), retry: false, queryFn: () => call<{ items: Issue[]; repo?: string; repos?: string[] }>('issues') })
  const repos = data?.repos ?? (data?.repo ? [data.repo] : [])
  const create = () => attempt(async () => {
    const repo = repos.length > 1 ? await chooseDialog('Em qual repositório?', repos, r => r) : repos[0]
    if (!repo) return
    const title = await textDialog({ title: 'Nova issue em ' + repo, label: 'Título', confirm: 'Criar issue' })
    if (title) { await call('create', { repo, title }); await refetch() }
  })
  return (
    <Page width="max-w-4xl">
      <PageHead title={'Issues · ' + name} subtitle={repos.join(' · ')}><LinkButton href="#/quadro">Quadro GitHub</LinkButton><Button variant="primary" icon={Plus} disabled={!data} onClick={() => void create()}>Nova issue</Button></PageHead>
      {isPending ? <Skeletons /> : error ? <Empty icon={CircleDot} title="Não foi possível carregar as issues" action={<Button onClick={() => void refetch()}>Tentar de novo</Button>}>{error.message}</Empty>
        : data.items.length ? <ul className="divide-y border-y">{data.items.map(issue => (
          <li key={(issue.repo ?? '') + issue.number} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-64"><strong className="font-medium">{issue.title}</strong><Mono className="block">{(repos.length > 1 ? issue.repo ?? '' : '') + ' #' + issue.number}{issue.labels?.length ? ' · ' + issue.labels.map(l => l.name).join(' · ') : ''}</Mono></div>
            <div className="flex gap-1.5">
              {safeUrl(issue.url) ? <LinkButton size="sm" variant="ghost" icon={ExternalLink} href={safeUrl(issue.url)} target="_blank" rel="noopener noreferrer">Abrir</LinkButton> : null}
              <Button size="sm" variant="ghost" icon={Pencil} onClick={() => void attempt(async () => { const title = await textDialog({ title: 'Renomear issue #' + issue.number, label: 'Título', value: issue.title, confirm: 'Salvar' }); if (title) { await call('update', { repo: issue.repo, number: issue.number, title }); await refetch() } })}>Renomear</Button>
              <Button size="sm" variant="tonal" icon={Sparkles} onClick={() => newSession({ pc, project, text: issue.title + ' ' + issue.url })}>Iniciar sessão</Button>
            </div>
          </li>))}</ul>
        : <Empty icon={CircleDot} title="Nenhuma issue aberta">Crie uma issue para começar uma sessão a partir dela.</Empty>}
    </Page>
  )
}
