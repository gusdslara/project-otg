import { CircleAlert, CircleCheck, KeyRound } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { Brand } from '@/components/Brand'
import { MachineName } from '@/components/Origin'
import { Empty, Hint, Section } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { opsLock } from '@/features/machines/UnitRow'
import { runOp } from '@/features/ops/run'
import { sheetLink } from '@/features/shell/sheets'
import { forMe, heldBy, lapsed, needsLogin, serversText, type AgentId } from '@/features/tools/tools'
import type { Tool } from '@/lib/contract'
import { errorText } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { useMachines, usePerson, type MachineView } from '@/live/machines'
import { useTools } from '@/live/reads'
import { DriveSection } from './DriveSection'

const ACCOUNTS: { id: AgentId; name: string }[] = [{ id: 'claude', name: 'Claude Code' }, { id: 'antigravity', name: 'Antigravity' }, { id: 'codex', name: 'Codex' }, { id: 'github', name: 'GitHub' }, { id: 'gitlab', name: 'GitLab' }]

/** Todas as contas em um lugar: a de cada IA em cada máquina, e o Google Drive, que é um só para todas. */
export function AccountsPart() {
  const t = useT(), person = usePerson(), { machines } = useMachines()
  const shown = machines.filter(machine => machine.can.includes('machines.view') && machine.can.includes('tools.manage'))
  return <>
    <Section title={t('IAs, GitHub e GitLab')} icon={KeyRound}>
      <Hint>{t('Entre pelo navegador deste aparelho, em qualquer máquina. A conta fica guardada só nela.')}</Hint>
      {shown.length ? <ul className="divide-y border-y" data-tutorial="contas.ias">{shown.map(machine => <MachineAccounts key={machine.id} machine={machine} />)}</ul> : <Empty icon={KeyRound} title={t('Nenhuma máquina para conectar contas')} />}
    </Section>
    {person.me && !person.me.limited && person.role === 'admin' ? <DriveSection /> : null}
  </>
}

export function MachineAccounts({ machine, only }: { machine: MachineView; /** Só estas contas: o guia mostra uma parte de cada vez. */ only?: readonly AgentId[] }) {
  const t = useT(), { data, error } = useTools(machine.id), held = heldBy(machine), lock = opsLock(machine)
  return (
    <li className="grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]" aria-label={machine.name}>
      <span className="pt-1.5 text-sm font-medium"><MachineName machine={machine} /></span>
      {held || error ? <Hint className="py-1.5">{held ?? errorText(error)}</Hint> : !data ? <Hint className="py-1.5" aria-busy>{t('Lendo as contas…')}</Hint>
        : <ul className="grid">{ACCOUNTS.filter(item => !only || only.includes(item.id)).map(({ id, name }) => { const tool = data.items.find(item => item.id === id); return tool ? <AccountRow key={id} name={name} tool={forMe(tool, machine)} machine={machine} lock={lock} /> : null })}</ul>}
    </li>
  )
}
/** Uma conta em uma linha, com o próximo passo dela. O nome abre a ferramenta, onde também se entra com chave ou se sai. */
function AccountRow({ name, tool, machine, lock }: { name: string; tool: Tool; machine: MachineView; lock?: string }) {
  const t = useT(), location = useLocation(), agent = tool.id as AgentId, sheet = sheetLink(location, 'ferramenta', machine.id + '/' + tool.id), label = { name, machine: machine.name }
  const run = (op: 'tool.install' | 'agent.connect') => void runOp(machine, op, op === 'tool.install' ? { tool: agent } : { agent, method: 'account' })
  return (
    <li className="flex min-h-11 items-center gap-2.5 py-1 text-sm" data-account={agent}>
      <Brand id={tool.id} name={name} className="size-4 shrink-0" />
      <span className="grid min-w-0 flex-1 @sm:flex @sm:gap-3"><Link {...sheet} className="hit w-fit shrink-0 font-medium sm:w-28">{name}</Link>
        <span className="flex min-w-0 items-center gap-1.5 text-muted">{lapsed(tool.login) ? <CircleAlert className="size-3.5 shrink-0 text-warn" aria-hidden /> : tool.installed && !needsLogin(tool) ? <CircleCheck className="size-3.5 shrink-0 text-accent" aria-hidden /> : null}<span className="truncate">{!tool.installed ? t('não instalada') : tool.login ? serversText(tool.login) : ''}</span></span></span>
      {!tool.installed ? tool.actions.includes('tool.install') ? <Button size="sm" disabled={Boolean(lock)} title={lock} aria-label={t('Instalar {{name}} em {{machine}}', label)} onClick={() => run('tool.install')}>{t('Instalar')}</Button> : null
        : needsLogin(tool) && tool.actions.includes('agent.connect') ? <Button size="sm" variant="tonal" disabled={Boolean(lock)} title={lock} aria-label={t('Conectar {{name}} em {{machine}}', label)} onClick={() => run('agent.connect')}>{t('Conectar')}</Button>
        // No GitLab sempre cabe mais uma conta: a de outro servidor.
        : agent === 'gitlab' && tool.actions.includes('agent.connect') ? <Link {...sheet} className="tap inline-flex items-center px-2 text-[0.82rem] font-medium text-accent-deep hover:underline" aria-label={t('Contas do GitLab em {{machine}}', label)}>{t('Contas')}</Link> : null}
    </li>
  )
}
