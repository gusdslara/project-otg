import { useQuery } from '@tanstack/react-query'
import { CircleDot, Copy as CopyIcon, Ellipsis, ExternalLink, FlaskConical, FolderMinus, Link2, Link2Off, PanelRight, SlidersHorizontal, Square, SquareKanban, SquareTerminal, Upload } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router'
import { IconButton } from '@/components/ui/button'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { mayCommand, openCommands } from '@/features/commands/commands'
import { useBoard } from '@/features/kanban/api'
import { opsLock } from '@/features/machines/UnitRow'
import { confirmLight } from '@/features/ops/confirm'
import { runOp } from '@/features/ops/run'
import { newSession } from '@/features/sessions/NewSession'
import { attempt, chooseDialog, copy, toast } from '@/features/shell/feedback'
import { openSheet, sheetLink } from '@/features/shell/sheets'
import { request } from '@/lib/api'
import type { Dependency, HostInput, HostReply, Severity } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import { known } from '@/lib/measures'
import { useDevice, useFleet } from '@/live/hooks'
import { keys } from '@/live/live'
import { useMachine, useMachines, usePerson, type MachineView } from '@/live/machines'
import type { ProjectView } from './ProjectRow'
import { providerOf, webOf } from '../../../../shared/forge'
import { publishProject } from './PublishProject'

/** O projeto inteiro, com as dependências uma a uma. A chave começa como a da lista: o evento que manda reler uma relê os dois. */
export function useProjectDetail(pc: string, id: string, enabled = true) {
  const device = useDevice(pc)
  const machine = useMachine(pc)
  return useQuery({
    queryKey: [...keys.machine(pc, 'projects'), id], enabled: enabled && Boolean(device) && machine.state === 'online' && !machine.outdated, staleTime: 15_000, retry: false,
    queryFn: ({ signal }) => request<HostReply['GET projects/:id']>(device!, 'projects/' + encodeURIComponent(id), undefined, { signal }).then(reply => reply.project),
    // O evento do fim pode se perder se a máquina reiniciar no meio.
    refetchInterval: query => query.state.data?.checks?.busy.length ? 5000 : false,
  })
}
export function post(pc: string, body: HostInput['POST projects']): Promise<HostReply['POST projects']> {
  const live = liveFor(pc)
  if (!live) return Promise.reject(new Error(tr('Máquina sem conexão.')))
  return request<HostReply['POST projects']>(live.device, 'projects', body)
}

/** Uma ação que vira tarefa na máquina: o andamento abre ao lado. */
export const runTests = (project: ProjectView) => attempt(async () => { const { task } = await post(project.machine, { action: 'test', project: project.id }); if (task) openSheet('tarefa', project.machine + '/' + task.id) })

// ---------- pedir a correção ----------

export const severityName: Record<Severity, string> = { low: msg('baixa'), medium: msg('média'), high: msg('alta'), critical: msg('crítica') }
/** A menor versão que corrige todas as falhas de uma dependência; sem uma que corrija todas, nenhuma. */
export function fixedIn(item: Dependency): string | undefined {
  const all = item.issues ?? []
  if (!all.length || all.some(issue => !issue.fixedIn)) return
  return all.map(issue => issue.fixedIn!).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
}
/** O pedido que vai para a sessão nova: a lista inteira, para a IA não ter de descobrir de novo. */
export function fixRequest(items: Dependency[]): string {
  const lines = items.filter(item => item.issues?.length).map(item => {
    const to = fixedIn(item)
    return '- ' + item.name + ' ' + item.current + ' (' + item.ecosystem + '): ' + [to ? tr('corrigida na {{version}}', { version: to }) : tr('sem versão que corrija tudo'), ...item.issues!.map(issue => issue.id + ' ' + tr(severityName[issue.severity]))].join(', ')
  })
  return [tr('Estas dependências deste projeto têm falha de segurança conhecida:'), lines.join('\n'), tr('Atualize só elas, para a menor versão que corrige, rode os testes e explique o que mudou. Se alguma não puder subir sem quebrar algo, diga qual e por quê.')].join('\n\n')
}
/** Onde se mexe no código deste projeto: a correção vai para a máquina em que ele é desenvolvido, não para a que o serve. */
export function workPlace(project: ProjectView, machines: MachineView[], write: boolean): { machine: string; project: string } | undefined {
  const here = { machine: project.machine, project: project.id }
  return [here, ...(project.links ?? [])].find(place => { const found = machines.find(item => item.id === place.machine); return found && found.role !== 'deploy' && found.state === 'online' && found.can.includes('sessions.write') }) ?? (write ? here : undefined)
}
export async function askForFix(project: ProjectView, where: { machine: string; project: string }, items?: Dependency[]) {
  await attempt(async () => {
    const device = liveFor(project.machine)?.device
    const list = items ?? known((await request<HostReply['GET projects/:id']>(device!, 'projects/' + encodeURIComponent(project.id))).project.dependencies) ?? []
    if (!list.some(item => item.issues?.length)) { toast(tr('Nenhuma dependência vulnerável agora.')); return }
    newSession({ pc: where.machine, project: where.project, text: fixRequest(list) })
  })
}

// ---------- o menu ----------

/** O que dá para fazer com um projeto, além do que já está à vista. */
export function ProjectMenu({ project, sheet = true }: { project: ProjectView; /** Fora do painel do próprio projeto. */ sheet?: boolean }) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const machine = useMachine(project.machine)
  const { machines } = useMachines()
  const fleet = useFleet(true)
  const person = usePerson()
  const board = useBoard()
  const label = t('Ações de {{title}}', { title: project.name })
  const repo = webOf(project.repo), online = machine.state === 'online' && !machine.outdated
  const { to, ...history } = sheetLink(location, 'projeto', project.machine + '/' + project.id)
  const kanban = board.data?.projects.find(item => item.id === project.id || (item.repo && item.repo === project.repo))?.id
  const manage = online && project.state !== undefined && machine.can.includes('projects.manage')
  const lock = opsLock(machine)
  const stoppable = online && machine.can.includes('services.control') ? project.units?.filter(unit => unit.actions.includes('stop') && unit.state !== 'stopped') ?? [] : []
  const others = fleet.projects.filter(item => item.pc !== project.machine && !project.links?.some(link => link.machine === item.pc && link.project === item.id))
  const manual = project.links?.filter(link => link.manual) ?? []

  const stop = async () => {
    const unit = stoppable.length > 1 ? await chooseDialog(t('Parar qual serviço de {{name}}?', { name: project.name }), stoppable, item => item.name) : stoppable[0]
    if (unit) await runOp(machine, 'unit.stop', { unit: unit.id })
  }
  /** As duas máquinas guardam o vínculo. A outra pode estar fora: o de um lado já basta para juntar. */
  const tie = (machineId: string, other: string, on: boolean) => attempt(async () => {
    await post(project.machine, { action: 'link', project: project.id, machine: machineId, other: on ? other : null })
    const there = machines.find(item => item.id === machineId)
    if (there?.state === 'online' && !there.outdated && there.can.includes('projects.manage')) await post(machineId, { action: 'link', project: other, machine: project.machine, other: on ? project.id : null })
    toast(on ? t('Agora são o mesmo projeto.') : t('Voltaram a ser projetos separados.'))
  })
  const link = async () => {
    const other = await chooseDialog(t('{{name}} é o mesmo projeto que…', { name: project.name }), others, item => item.name + ' · ' + item.pcName)
    if (other) await tie(other.pc, other.id, true)
  }
  const remove = async () => {
    if (!await confirmLight({ title: t('Tirar {{name}} do painel?', { name: project.name }), verb: t('Tirar do painel'), pc: project.machine, message: t('Nenhum arquivo é apagado e o que está no ar continua. A pasta pode voltar ao painel quando você quiser.') })) return
    await attempt(async () => { await post(project.machine, { action: 'remove', project: project.id }); toast(t('{{name}} saiu do painel.', { name: project.name })) })
  }
  return (
    <Menu label={label} trigger={<IconButton icon={Ellipsis} label={label} />}>
      {sheet ? <MenuItem icon={PanelRight} onSelect={() => void navigate(to, history)}>{t('Abrir o projeto')}</MenuItem> : null}
      {repo ? <><MenuItem icon={ExternalLink} onSelect={() => window.open(repo, '_blank', 'noopener,noreferrer')}>{providerOf(project.repo) === 'gitlab' ? t('Abrir no GitLab') : t('Abrir no GitHub')}</MenuItem>
        {online ? <MenuItem icon={CircleDot} onSelect={() => void navigate('/issues/' + encodeURIComponent(project.machine) + '/' + encodeURIComponent(project.id))}>{t('Issues')}</MenuItem> : null}
        {kanban && providerOf(project.repo) === 'github' && person.can('cards.view') ? <MenuItem icon={SquareKanban} onSelect={() => void navigate('/quadro?projeto=' + encodeURIComponent(kanban))}>{t('GitHub Projects')}</MenuItem> : null}</> : null}
      {manage && !project.repo && !project.root && project.path && machine.features?.gitlab?.ready ? <MenuItem icon={Upload} disabled={Boolean(lock)} hint={lock} onSelect={() => void publishProject(project, machine)}>{t('Publicar no GitLab')}</MenuItem> : null}
      {person.can('cards.view') ? <MenuItem icon={SquareKanban} onSelect={() => void navigate('/kanban?projeto=' + encodeURIComponent(kanban ?? project.id))}>{t('Kanban do projeto')}</MenuItem> : null}
      {kanban && person.can('cards.manage') ? <MenuItem icon={SlidersHorizontal} onSelect={() => void navigate('/kanban?projeto=' + encodeURIComponent(kanban) + '&ajustes=' + encodeURIComponent(kanban))}>{t('Ajustes e domínio')}</MenuItem> : null}
      {project.path ? <MenuItem icon={CopyIcon} onSelect={() => void copy(project.path!)}>{t('Copiar caminho')}</MenuItem> : null}
      {mayCommand(machine) ? <MenuItem icon={SquareTerminal} onSelect={() => openCommands(project.machine, { project: project.id })}>{t('Comandos para o terminal')}</MenuItem> : null}
      {online && project.canTest && machine.can.includes('tests.run') ? <MenuItem icon={FlaskConical} disabled={Boolean(lock)} hint={lock} onSelect={() => void runTests(project)}>{t('Rodar os testes')}</MenuItem> : null}
      {stoppable.length || manage ? <MenuSeparator /> : null}
      {stoppable.length ? <MenuItem icon={Square} disabled={Boolean(lock)} hint={lock} onSelect={() => void stop()}>{stoppable.length > 1 ? t('Parar um serviço') : t('Parar')}</MenuItem> : null}
      {manage && others.length ? <MenuItem icon={Link2} onSelect={() => void link()}>{t('É o mesmo projeto que…')}</MenuItem> : null}
      {manage ? manual.map(item => <MenuItem key={item.machine + item.project} icon={Link2Off} onSelect={() => void tie(item.machine, item.project, false)}>{t('Separar do projeto em {{machine}}', { machine: machines.find(other => other.id === item.machine)?.name ?? item.machine })}</MenuItem>) : null}
      {manage ? <MenuItem icon={FolderMinus} danger onSelect={() => void remove()}>{t('Tirar do painel')}</MenuItem> : null}
    </Menu>
  )
}
