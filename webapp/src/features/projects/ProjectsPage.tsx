import { CircleDot, FolderGit2, FolderX, Plus, Search, SlidersHorizontal, SquareKanban } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Badge, Empty, Input, Mono, PageHead, Skeletons } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { useBoard } from '@/features/kanban/api'
import { tally } from '@/features/kanban/model'
import { newSession } from '@/features/sessions/NewSession'
import { Page, PcFilter } from '@/features/shell/Shell'
import { busy } from '@/lib/agents'
import { ago } from '@/lib/time'
import { plural } from '@/lib/utils'
import { useFleet } from '@/live/hooks'

export default function ProjectsPage() {
  const fleet = useFleet()
  const board = useBoard()
  const [term, setTerm] = useState('')
  const stats = useMemo(() => {
    const map = new Map<string, { count: number; active: number; last: number }>()
    for (const row of fleet.sessions) {
      const key = row.pc + '/' + row.project
      const item = map.get(key) ?? { count: 0, active: 0, last: 0 }
      item.count++; if (busy(row)) item.active++; item.last = Math.max(item.last, Number(row.updated ?? 0))
      map.set(key, item)
    }
    return map
  }, [fleet.sessions])
  const wanted = term.trim().toLocaleLowerCase()
  const projects = fleet.projects.filter(p => !wanted || (p.name + ' ' + (p.repos ?? []).join(' ')).toLocaleLowerCase().includes(wanted))
    .sort((a, b) => (stats.get(b.pc + '/' + b.id)?.last ?? 0) - (stats.get(a.pc + '/' + a.id)?.last ?? 0) || a.name.localeCompare(b.name))
  const repos = new Set(fleet.projects.flatMap(p => p.repos ?? []))
  return (
    <Page width="max-w-5xl">
      <PageHead title="Projetos" subtitle={plural(fleet.projects.length, 'projeto', 'projetos') + ' · ' + plural(repos.size, 'repositório', 'repositórios')}><div className="lg:hidden"><PcFilter fleet={fleet} /></div><LinkButton href="#/quadro" icon={SquareKanban}>Quadro GitHub</LinkButton></PageHead>
      <label className="relative"><span className="sr-only">Buscar projeto ou repositório</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><Input type="search" className="pl-9" placeholder="Buscar projeto ou repositório" value={term} onChange={event => setTerm(event.target.value)} /></label>
      {fleet.loading && !projects.length ? <Skeletons /> : projects.length ? (
        <ul className="divide-y border-y">{projects.map(project => {
          const item = stats.get(project.pc + '/' + project.id)
          const kanbanId = board.data?.projects.find(p => p.id === project.id || project.repos?.includes(p.repo ?? ''))?.id
          const cards = tally(board.data?.cards.filter(c => c.project.id === project.id || project.repos?.includes(c.project.repo ?? '')) ?? [])
          const gone = project.available === false
          const boardHref = '#/kanban?projeto=' + encodeURIComponent(kanbanId ?? '')
          return (
            <li key={project.pc + project.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
              <Link to={'/sessoes?busca=' + encodeURIComponent(project.name)} className="group min-w-0 flex-1 basis-64">
                <span className="flex items-center gap-2 font-medium group-hover:underline"><span className={gone ? 'truncate text-muted' : 'truncate'}>{project.name}</span>{gone ? <Badge tone="error"><FolderX aria-hidden />Indisponível</Badge> : null}{item?.active ? <Badge tone="busy">{plural(item.active, 'ativa', 'ativas')}</Badge> : null}</span>
                <Mono className="block truncate">{project.repos?.length ? project.repos.join(' · ') : 'Sem repositório GitHub'}</Mono>
                <span className="text-xs text-muted">{[fleet.devices.length > 1 ? project.pcName : '', plural(item?.count ?? 0, 'sessão', 'sessões'), item?.last ? ago(item.last) : ''].filter(Boolean).join(' · ')}</span>
                {gone ? <span className="block text-xs text-danger">{project.reason || 'A pasta deste projeto não pode ser lida neste PC.'}</span> : null}
              </Link>
              <div className="flex flex-wrap gap-1.5">
                {kanbanId ? <LinkButton size="sm" variant="ghost" href={boardHref} icon={SquareKanban}>{cards.open ? plural(cards.open, 'card', 'cards') : 'Kanban'}{cards.you ? <Badge tone="warn">{cards.you === 1 ? '1 precisa de você' : cards.you + ' precisam de você'}</Badge> : cards.working ? <Badge tone="busy">{plural(cards.working, 'andando', 'andando')}</Badge> : null}</LinkButton> : null}
                {kanbanId ? <LinkButton size="sm" variant="ghost" href={boardHref + '&ajustes=' + encodeURIComponent(kanbanId)} icon={SlidersHorizontal}>Ajustes</LinkButton> : null}
                {project.repos?.length ? <LinkButton size="sm" variant="ghost" href={'#/issues/' + encodeURIComponent(project.pc) + '/' + encodeURIComponent(project.id)} icon={CircleDot}>Issues</LinkButton> : null}
                <Button size="sm" variant="tonal" icon={Plus} disabled={gone} title={gone ? 'Projeto indisponível neste PC' : undefined} onClick={() => newSession({ pc: project.pc, project: project.id })}>Nova sessão</Button>
              </div>
            </li>
          )
        })}</ul>
      ) : <Empty icon={FolderGit2} title={wanted ? 'Nenhum projeto encontrado' : 'Nenhum projeto cadastrado'}>{wanted ? 'Tente outro nome ou repositório.' : 'Cadastre pastas no host.json do PC (ou use --dir no setup) para elas aparecerem aqui.'}</Empty>}
    </Page>
  )
}
