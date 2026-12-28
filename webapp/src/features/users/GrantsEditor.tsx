import { FolderPlus, TriangleAlert, X } from 'lucide-react'
import { useId, useState } from 'react'
import { MachineName, Origin } from '@/components/Origin'
import { Hint, Input, Select } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { ROLES, type Capability, type Grant, type Role } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { useMachines, type MachineView } from '@/live/machines'
import { useProjectInfos } from '@/live/reads'
import { extras } from './labels'

const EXAMPLE = '/srv/loja'
const everyExtra = [...new Set(Object.values(ROLES).flatMap(rule => rule.grantable))]
/** O que uma concessão alcança, numa linha: serve às listas e ao "De onde vem". */
export function useReach() {
  const t = useT()
  return (grant: Grant) => grant.projects === '*' ? t('máquina inteira') : [grant.projects.length ? t('{{count}} projetos', { count: grant.projects.length }) : '', grant.folders.length ? t('{{count}} pastas', { count: grant.folders.length }) : ''].filter(Boolean).join(', ') || t('nada ainda')
}
/** A concessão não alcança nada: nem projeto, nem pasta. */
export const isEmpty = (grant: Grant) => grant.projects !== '*' && !grant.projects.length && !grant.folders.length

/**
 * Onde a pessoa ou o grupo trabalha: máquina, projetos e pastas, e o que se soma ao papel ali.
 * role: o papel da pessoa, que diz o que dá para somar. Um grupo não tem papel: cada pessoa dele aproveita o que o papel dela aceita.
 */
export function GrantsEditor({ value, onChange, role }: { value: Grant[]; onChange(next: Grant[]): void; role?: Role }) {
  const t = useT()
  const { machines } = useMachines()
  const known = new Set(machines.map(machine => machine.id)), gone = value.filter(grant => !known.has(grant.machine))
  const set = (machine: string, grant?: Grant) => onChange(grant ? value.some(item => item.machine === machine) ? value.map(item => item.machine === machine ? grant : item) : [...value, grant] : value.filter(item => item.machine !== machine))
  return (
    <div className="grid divide-y border-y">
      {machines.filter(machine => machine.role !== 'phone').map(machine => <OnMachine key={machine.id} machine={machine} grant={value.find(grant => grant.machine === machine.id)} set={grant => set(machine.id, grant)} admitted={role ? ROLES[role].grantable : everyExtra} group={!role} role={role} />)}
      {gone.map(grant => <div key={grant.machine} className="flex items-center justify-between gap-3 py-2 text-sm"><span>{t('{{machine}} saiu do cadastro', { machine: grant.machine })}</span><Button size="sm" onClick={() => set(grant.machine)}>{t('Tirar')}</Button></div>)}
    </div>
  )
}
/** Com o que a pessoa roda programas como o usuário Linux do OTG, que é quem o ajudante com root atende. */
const RUNS: readonly Capability[] = ['sessions.write', 'runtime.run', 'terminal.open', 'desktop.open']
function OnMachine({ machine, grant, set, admitted, group, role }: { machine: MachineView; grant?: Grant; set(next?: Grant): void; admitted: readonly Capability[]; group: boolean; role?: Role }) {
  const t = useT()
  const id = useId()
  // Num grupo entra quem é desenvolvedor.
  const can = grant ? [...ROLES[role ?? 'dev'].can, ...grant.extras.filter(extra => admitted.includes(extra))] : []
  const rooted = machine.features?.admin.ready === true && RUNS.some(item => can.includes(item)) && !can.includes('system.manage')
  return (
    <fieldset className="grid min-w-0 gap-3 py-2">
      <legend className="sr-only">{machine.name}</legend>
      <div className="flex min-h-11 items-center gap-3">
        {/* O nome fica fora do rótulo da caixa porque leva o botão de copiar; a caixa tem a própria área de toque. */}
        <label className="-m-3 grid size-11 shrink-0 cursor-pointer place-items-center"><input id={id} type="checkbox" className="size-4.5 accent-accent" checked={Boolean(grant)} onChange={event => set(event.target.checked ? { machine: machine.id, projects: [], folders: [], extras: [] } : undefined)} /></label>
        <label htmlFor={id} className="@container min-w-0 flex-1 cursor-pointer text-sm">{grant ? <MachineName machine={machine} /> : <Origin machine={machine} />}</label>
      </div>
      {rooted ? <p role="note" className="flex items-start gap-3 rounded-lg bg-warn-soft px-3 py-2 text-sm"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0">{t('O ajudante com root desta máquina atende qualquer programa do usuário Linux do OTG. Quem usa a IA ou o terminal aqui consegue mudar o sistema mesmo sem “Mudar o sistema”, e isso não pede senha nem fica no registro. Para evitar, dê um usuário Linux próprio à pessoa ou deixe o ajudante só com a leitura.')}</span></p> : null}
      {grant ? <Reach machine={machine} grant={grant} set={set} admitted={admitted} group={group} /> : null}
    </fieldset>
  )
}
function Reach({ machine, grant, set, admitted, group }: { machine: MachineView; grant: Grant; set(next: Grant): void; admitted: readonly Capability[]; group: boolean }) {
  const t = useT()
  const list = useProjectInfos(machine.id)
  const [folder, setFolder] = useState('')
  const [wrong, setWrong] = useState(false)
  const whole = grant.projects === '*', chosen = grant.projects === '*' ? [] : grant.projects
  const offered = (list.data?.items ?? []).flatMap(project => project.path ? [{ id: project.id, name: project.name, path: project.path }] : [])
  // Um projeto concedido continua na lista com a máquina desligada, ou depois de sair do painel dela.
  const items = [...offered, ...chosen.filter(project => !offered.some(item => item.id === project.id)).map(project => ({ ...project, name: project.path.split('/').filter(Boolean).pop() ?? project.id }))]
  const add = () => {
    const path = folder.trim().replace(/(?!^)\/+$/, '')
    if (!/^\/[^/]/.test(path) || path.split('/').includes('..')) { setWrong(true); return }
    setWrong(false); setFolder('')
    if (!grant.folders.includes(path)) set({ ...grant, folders: [...grant.folders, path] })
  }
  return (
    <div className="grid min-w-0 gap-4 pb-2 pl-7.5">
      <Select aria-label={t('O que alcança em {{machine}}', { machine: machine.name })} value={whole ? 'whole' : 'some'} onChange={event => set({ ...grant, projects: event.target.value === 'whole' ? '*' : [], folders: event.target.value === 'whole' ? [] : grant.folders })}>
        <option value="some">{t('Projetos e pastas escolhidos')}</option><option value="whole">{t('A máquina inteira')}</option>
      </Select>
      {whole ? <Hint>{t('Todos os projetos, os de agora e os que chegarem, e também o que não é de projeto nenhum.')}</Hint> : <>
        <div role="group" aria-label={t('Projetos em {{machine}}', { machine: machine.name })} className="grid gap-1">
          <span className="text-xs font-semibold text-muted">{t('Projetos')}</span>
          {items.map(project => <label key={project.id} className="flex min-h-9 items-center gap-2.5 text-sm pointer-coarse:min-h-11"><input type="checkbox" className="size-4.5 shrink-0 accent-accent" checked={chosen.some(item => item.id === project.id)}
            onChange={event => set({ ...grant, projects: event.target.checked ? [...chosen, { id: project.id, path: project.path }] : chosen.filter(item => item.id !== project.id) })} /><span className="grid min-w-0"><span>{project.name}</span><span className="truncate font-mono text-xs text-muted">{project.path}</span></span></label>)}
          {offered.length ? null : <Hint>{list.isLoading ? t('Lendo os projetos…') : !list.data && machine.state === 'online' && !machine.outdated ? t('Não deu para ler os projetos desta máquina. Dá para liberar uma pasta.') : machine.state === 'online' && !machine.outdated ? t('Nenhum projeto nesta máquina ainda. Dá para liberar uma pasta.') : t('Sem falar com a máquina não dá para listar os projetos dela. Dá para liberar uma pasta.')}</Hint>}
        </div>
        <div role="group" aria-label={t('Pastas em {{machine}}', { machine: machine.name })} className="grid gap-1.5">
          <span className="text-xs font-semibold text-muted">{t('Pastas')}</span>
          {grant.folders.map(path => <span key={path} className="flex min-w-0 items-center gap-1 rounded-lg bg-surface-2 pl-2.5 text-sm"><span className="min-w-0 flex-1 truncate font-mono text-xs" title={path}>{path}</span><IconButton icon={X} label={t('Tirar {{name}}', { name: path })} onClick={() => set({ ...grant, folders: grant.folders.filter(item => item !== path) })} /></span>)}
          <div className="flex gap-2"><Input aria-label={t('Pasta para liberar em {{machine}}', { machine: machine.name })} aria-invalid={wrong || undefined} className="min-w-0 flex-1 font-mono text-xs" placeholder={EXAMPLE} maxLength={4096} autoCapitalize="none" spellCheck={false} value={folder} onChange={event => { setFolder(event.target.value); setWrong(false) }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add() } }} /><Button icon={FolderPlus} disabled={!folder.trim()} onClick={add}>{t('Liberar')}</Button></div>
          <span role={wrong ? 'alert' : undefined} className={wrong ? 'text-xs text-danger' : 'text-xs text-muted'}>{wrong ? t('Escreva a pasta com o caminho inteiro, como /home/ana/loja.') : t('Vale para todo projeto e toda conversa dentro dela.')}</span>
        </div>
      </>}
      {admitted.length ? <div role="group" aria-label={t('Extras em {{machine}}', { machine: machine.name })} className="grid gap-1">
        <span className="text-xs font-semibold text-muted">{t('Extras')}</span>{group ? <Hint className="text-xs">{t('Só valem para quem tem o papel Desenvolvedor.')}</Hint> : null}
        {admitted.map(id => { const text = extras[id]; return text ? <label key={id} className="flex min-h-9 items-start gap-2.5 py-1 text-sm pointer-coarse:min-h-11"><input type="checkbox" className="mt-0.5 size-4.5 shrink-0 accent-accent" checked={grant.extras.includes(id)}
          onChange={event => set({ ...grant, extras: event.target.checked ? [...grant.extras, id] : grant.extras.filter(item => item !== id) })} /><span className="grid min-w-0"><span>{t(text.label)}</span><span className="text-xs text-muted">{t(text.hint)}</span></span></label> : null })}
      </div> : null}
    </div>
  )
}
