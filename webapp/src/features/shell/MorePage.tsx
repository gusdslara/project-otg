import { ChevronRight, Mic, Search, SquareKanban } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { PageHead } from '@/components/ui/basics'
import { useBoard } from '@/features/kanban/api'
import { StopAll } from '@/features/kanban/StopAll'
import { useFleet } from '@/live/hooks'
import { runCommand } from './command'
import { attempt } from './feedback'
import { navItems } from './nav'
import { paletteOpen } from './Palette'
import { Page, PcFilter } from './Shell'

export default function MorePage() {
  const fleet = useFleet()
  const board = useBoard()
  const navigate = useNavigate()
  const row = 'flex min-h-13 w-full items-center gap-3 px-1 text-left font-medium [&_svg]:size-5 [&_svg]:text-muted'
  const line = (icon: ReactNode, label: string) => <>{icon}<span className="flex-1">{label}</span><ChevronRight aria-hidden /></>
  return (
    <Page width="max-w-xl">
      <PageHead title="Mais"><PcFilter fleet={fleet} /></PageHead>
      <nav className="divide-y border-y" aria-label="Mais seções">
        {navItems.slice(3).map(({ to, label, icon: Icon }) => <Link key={to} to={to} className={row}>{line(<Icon aria-hidden />, label)}</Link>)}
        <Link to="/quadro" className={row}>{line(<SquareKanban aria-hidden />, 'Quadro GitHub')}</Link>
        <button type="button" className={row} onClick={() => paletteOpen.set(true)}>{line(<Search aria-hidden />, 'Buscar')}</button>
        <button type="button" className={row} onClick={() => void attempt(() => runCommand('', path => void navigate(path)))}>{line(<Mic aria-hidden />, 'Comando rápido')}</button>
      </nav>
      {board.data ? <StopAll controls={board.data.controls} /> : null}
    </Page>
  )
}
