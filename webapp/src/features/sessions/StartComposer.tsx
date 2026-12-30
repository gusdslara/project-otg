import { useQueryClient } from '@tanstack/react-query'
import { payFor, useSlash } from '@/features/chat/slash'
import { DownloadCloud, FolderGit2, MessageCircle, SquareKanban, SquareTerminal } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Hint, Tabs } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Origin } from '@/components/Origin'
import { Composer } from '@/features/chat/Composer'
import { agentIn, newRun, type Pick } from '@/features/chat/model'
import { AgentMenu, ModeMenu, RunMenu } from '@/features/chat/RunMenu'
import { useCloudSend } from '@/features/cloud/data'
import { isAway } from '@/features/cloud/moment'
import { JobCard, useGiveBack } from '@/features/power/Jobs'
import { askWake, turnOn, useAsleep, useWaiting, waysOf, type Way } from '@/features/power/wake'
import { PriorityButton } from '@/features/resources/Priority'
import { isFull, MovedNotice, roomier } from '@/features/resources/roomier'
import { machinePath, terminalPath } from '@/features/shell/nav'
import { toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { request } from '@/lib/api'
import { agentChoice as choiceOf, initialAgent, resolveAgents, modesFor, usualMode } from '@/lib/agents'
import { heard } from '@/lib/heard'
import { msg, tr, useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { AgentInfo, Device, Inventory, Mode, Session } from '@/lib/types'
import type { Task } from '../../../../shared/contract'
import { wasSpoken } from '@/lib/spokenText'
import type { Priority } from '../../../../shared/resources'
import type { WakeJob } from '../../../../shared/power'
import { pcFilter, useDevice, useFleet, type ProjectRow } from '@/live/hooks'
import { useMachines, usePerson, type MachineView } from '@/live/machines'
import { keys } from '@/live/live'
import { acceptsOf, capabilityNote } from './capabilities'
import { TargetPicker, type Target, type TargetGroup } from './TargetPicker'

/** Sem pedido guardado não há de quem ler a lista. */
const NOWHERE: MachineView = { id: '', name: '', role: 'other', state: 'waiting', can: [], seenAt: null, outdated: false }
/** O destino "Conversa geral" de uma máquina, no mesmo campo dos projetos. Nenhum id de projeto começa com "~". */
const GENERAL = '~geral'
/** O último destino, um para cada tipo: quem alterna entre os dois volta ao lugar de antes em cada um. */
const LAST_PROJECT = 'otg-last-project', LAST_GENERAL = 'otg-last-general'
/** Até a 0.3.1 havia um destino só, e ele era de projeto. */
/** Máquina ocupada demora a responder que a conversa começou. Desistir cedo devolvia o pedido ao rascunho com a conversa já criada. */
const START_PATIENCE = 120_000
/** Um projeto que a máquina ainda não tem: o id leva o repositório, e nenhum projeto de verdade começa assim. */
const BRING = '+'
interface Bring extends ProjectRow { bring: string }
const repoOf = (project: { repos?: string[] }) => project.repos?.length === 1 ? project.repos[0]!.toLowerCase() : undefined
const TAKES = 10 * 60_000
/** Baixa o repositório na máquina, espera a tarefa terminar e devolve o projeto que nasceu dela. */
async function bring(device: Device, repo: string, name: string, machine: string): Promise<string> {
  toast(tr('Baixando {{project}} em {{machine}}…', { project: name, machine }))
  const { task } = await request<{ task: Task }>(device, 'projects', { action: 'clone', repo })
  for (const until = Date.now() + TAKES; ;) {
    const now = await request<Task>(device, 'tasks/' + encodeURIComponent(task.id))
    if (now.state === 'done') break
    if (now.state === 'failed' || now.state === 'cancelled') throw new Error(now.error ? tr(now.error.text, now.error.params) : tr('Não deu para baixar o repositório nesta máquina.'))
    if (Date.now() > until) throw new Error(tr('O repositório ainda está sendo baixado. Acompanhe em Tarefas e tente de novo quando terminar.'))
    await new Promise(resolve => setTimeout(resolve, 1500))
  }
  const found = (await request<Inventory>(device, 'inventory')).projects.find(project => project.repos?.some(item => item.toLowerCase() === repo))
  if (!found) throw new Error(tr('O repositório foi baixado, mas o projeto não apareceu na máquina. Confira em Projetos.'))
  return found.id
}
/** Os projetos das outras máquinas que cada máquina ligada ainda não tem, uma vez por repositório. Só para quem pode pôr projeto nela. */
function absentOf(machines: MachineView[], everywhere: ProjectRow[], inventories: ReadonlyMap<string, Inventory>): Bring[] {
  return machines.filter(item => item.role !== 'phone' && item.state === 'online' && !item.outdated && item.can.includes('sessions.write') && item.can.includes('projects.manage') && inventories.has(item.id)).flatMap(item => {
    const here = new Set(everywhere.filter(p => p.pc === item.id).flatMap(p => p.repos ?? []).map(repo => repo.toLowerCase())), seen = new Set<string>()
    return everywhere.flatMap((p): Bring[] => { const repo = repoOf(p); if (!repo || p.pc === item.id || p.available === false || here.has(repo) || seen.has(repo)) return []; seen.add(repo); return [{ id: BRING + repo, name: p.name, repos: [repo], pc: item.id, pcName: inventories.get(item.id)?.machine.name ?? item.name, bring: repo }] })
  })
}
const lastProject = () => saved.get(LAST_PROJECT) ?? saved.get('otg-last-target') ?? ''
const SUGGESTIONS = [msg('Verificar se o Java está instalado'), msg('Configurar swap'), msg('Ver o que ocupa o disco')]

/**
 * Escolhe projeto (ou conversa geral, sem projeto), agente, modelo, esforço e modo, e começa uma conversa em qualquer máquina.
 * Só oferece o que a máquina informa que funciona; o que não funciona aparece desligado, com o motivo.
 * onLeave: a pessoa foi resolver algo em outra tela (instalar o agente, abrir o terminal). O que ela escreveu fica no rascunho.
 */
export function StartComposer({ pc: wantedPc, project: wantedProject, general: wantedGeneral, agent: wantedAgent, text, files, autoFocus, onStarted, onLeave }: {
  pc?: string; project?: string; general?: boolean; agent?: string; text?: string; files?: File[]; autoFocus?: boolean; onStarted(pc: string, id: string): void; onLeave?(): void
}) {
  const t = useT()
  const fleet = useFleet(true)
  const { machines } = useMachines()
  const person = usePerson()
  const queries = useQueryClient()
  const [chosenKind, setKind] = useState<'project' | 'general' | undefined>(wantedGeneral ? 'general' : wantedProject ? 'project' : undefined)
  // O que a pessoa escolheu agora, um para cada tipo.
  const [projectKey, setProject] = useState(wantedProject ? (wantedPc ?? '') + '|' + wantedProject : '')
  const [generalPc, setGeneral] = useState(wantedPc)
  const [agentChoice, setAgent] = useState(wantedAgent)
  const [model, setModel] = useState<string>()
  const [effort, setEffort] = useState<string>()
  const [chosenMode, setMode] = useState<Mode>()
  const [priority, setPriority] = useState<Priority>('normal')
  /** A máquina cheia em que a pessoa preferiu ficar. */
  const [staying, stay] = useState<string>()
  const [suggested, setSuggested] = useState(false)
  // Há algo escrito, anexado ou em gravação: daqui em diante o destino só muda pela mão da pessoa.
  const [filled, setFilled] = useState(false)
  // O projeto em uso, com o nome: se a máquina dele sai do ar, ele continua no campo, com o motivo, e nada vai para outro lugar.
  const [held, hold] = useState<{ id: string; pc: string; name: string }>()
  const fill = useRef<((files: Iterable<File>, text?: string) => void) | null>(null)
  const onReady = useCallback((add: (files: Iterable<File>, text?: string) => void) => { fill.current = add }, [])

  // Máquina sem conexão aparece desligada, com o motivo: a conversa não teria onde começar.
  // A que dá para ligar, ou que pode receber depois, entra na lista com o que o painel guardou dela.
  const asleep = machines.filter(item => waysOf(item).length), kept = useAsleep(asleep)
  const inventories = new Map([...kept, ...fleet.inventories]), waits = (id: string) => inventories.has(id) && asleep.some(item => item.id === id)
  const away = (id: string) => { const machine = machines.find(item => item.id === id); return waits(id) ? undefined : fleet.offline.has(id) || machine?.state === 'offline' ? machine && isAway(machine) ? t('Esta máquina não está ligada agora.') : t('Sem conexão com esta máquina agora.') : machine?.state === 'waiting' ? t('Esta máquina ainda não tem o OTG.') : undefined }
  // Uma máquina sem conexão não responde o que tem: esperar por ela deixaria a tela "carregando" para sempre.
  const loading = fleet.loading && fleet.devices.some(item => !away(item.id) && !inventories.has(item.id))
  const everywhere: ProjectRow[] = [...fleet.projects, ...[...kept].flatMap(([pc, item]) => fleet.inventories.has(pc) ? [] : item.projects.map(project => ({ ...project, pc, pcName: item.machine.name })))]
  // O projeto de uma máquina também pode começar em outra que ainda não o tem: escolher essa linha baixa o repositório lá ao iniciar.
  const absent = absentOf(machines, everywhere, inventories)
  // As ligadas primeiro: a escolha automática não liga uma máquina à toa.
  const projects = [...everywhere, ...absent].filter(p => !away(p.pc)).sort((a, b) => Number(waits(a.pc)) - Number(waits(b.pc)) || a.name.localeCompare(b.name))
  const open = projects.filter(p => p.available !== false && !('bring' in p))
  const find = (from: typeof projects, key: string) => from.find(p => p.pc + '|' + p.id === key || (key.startsWith('|') && key.slice(1) === p.id))
  // Conversa geral: só em máquina v3, e para quem recebeu essa permissão nela.
  const allowed = machines.filter(machine => machine.role !== 'phone' && machine.can.includes('sessions.general') && machine.can.includes('sessions.write'))
  const anywhere = allowed.filter(machine => !away(machine.id) && !machine.outdated && inventories.has(machine.id)).sort((a, b) => Number(waits(a.id)) - Number(waits(b.id))).map(machine => machine.id)
  // Quem pediu um projeto de uma máquina que não respondeu, ou está sem conexão, espera por ela: a conversa não vai calada para outra.
  const unread = wantedPc && wantedProject && fleet.devices.some(item => item.id === wantedPc) && (away(wantedPc) || !inventories.has(wantedPc))
  const asked = held ?? (unread ? { id: wantedProject, pc: wantedPc, name: away(wantedPc) ? wantedProject : t('Carregando projetos…') } : undefined)
  const kind = chosenKind ?? (!projects.length && !loading && anywhere.length ? 'general' : 'project')
  // Quem abriu por uma máquina quer aquela: se ela não puder agora, o motivo aparece em vez de a conversa ir para outra.
  const general = kind === 'project' ? undefined : generalPc ?? [saved.get(LAST_GENERAL), pcFilter.get()].find(id => id && anywhere.includes(id)) ?? anywhere[0] ?? allowed[0]?.id
  // O projeto pedido aparece mesmo indisponível, para o motivo ficar à vista; a escolha automática só usa os disponíveis.
  // Quem pediu uma máquina e não disse o projeto recebe um projeto dela, não o último usado em outra.
  const near = wantedPc && !wantedProject ? open.filter(p => p.pc === wantedPc) : open
  const missing = asked && { ...asked, pcName: '', available: false, reason: loading || !inventories.has(asked.pc) ? t('Carregando projetos…') : t('este projeto não está mais nesta máquina.') }
  const wanted = kind === 'general' ? undefined : asked ? find([...everywhere, ...absent], asked.pc + '|' + asked.id) ?? missing : find(projects, projectKey) ?? find(near, lastProject()) ?? near.find(p => p.pc === pcFilter.get()) ?? near[0] ?? open[0] ?? projects[0]
  const wish = agentChoice ?? saved.get('otg-agent') ?? 'claude'
  // Com a máquina cheia, o pedido vai para outra que tenha o projeto, a não ser que a pessoa queira ficar ou o tenha deixado para a noite.
  const moved = wanted && wanted !== missing && staying !== wanted.pc && priority !== 'night' ? roomier(wanted, wish, open, machines, fleet.inventories) ?? roomier(wanted, wish, absent, machines, fleet.inventories) : undefined
  const project = moved ?? wanted
  const place = general ?? project?.pc
  // A escolha automática vale até haver conteúdo. Enquanto as máquinas ainda respondem, só a do último destino é definitiva.
  if (filled && kind === 'general' && general && (chosenKind !== kind || generalPc === undefined) && anywhere.includes(general) && (!loading || general === saved.get(LAST_GENERAL))) { setKind(kind); setGeneral(general) }
  if (filled && !asked && wanted && wanted.available !== false && (!loading || find([wanted], projectKey || lastProject()))) { setKind(kind); hold({ id: wanted.id, pc: wanted.pc, name: wanted.name }) }
  const device = useDevice(place), origin = useDevice(moved ? wanted?.pc : undefined)
  const machine = machines.find(item => item.id === place)
  const inventory = place === undefined ? undefined : inventories.get(place)
  const agents = resolveAgents(inventory)
  const found = agents.find(a => a.id === initialAgent(agents, wish))
  const agent = found && agentIn(found, inventory?.projects.find(p => p.id === project?.id))
  const run = agent && newRun(agent, { model: model ?? saved.get('otg-model/' + agent.id) ?? undefined, effort: effort ?? saved.get('otg-effort/' + agent.id) ?? undefined })
  const pickedMode = modesFor(agent).find(m => m.id === chosenMode)?.id, mode = pickedMode ?? usualMode(agent)
  const ready = agent ? choiceOf(agent) : undefined

  const groups: TargetGroup[] = machines.filter(item => item.role !== 'phone' && item.can.includes('sessions.write')).flatMap((item): TargetGroup[] => {
    const reason = away(item.id), name = inventories.get(item.id)?.machine.name ?? item.name
    if (reason) return [{ machine: item, name, reason, items: general === item.id ? [{ key: item.id + '|' + GENERAL, name: '', general: true, reason }] : project?.pc === item.id ? [{ key: item.id + '|' + project.id, name: project.name, reason }] : [] }]
    const items: Target[] = projects.filter(p => p.pc === item.id).map(p => ({ key: p.pc + '|' + p.id, name: p.name, root: p.root, bring: 'bring' in p, reason: p.available === false ? heard(p.reason ?? '') || t('a pasta deste projeto não está disponível nesta máquina.') : undefined }))
    if (project && project === missing && project.pc === item.id) items.push({ key: item.id + '|' + project.id, name: project.name, reason: heard(project.reason ?? '') || undefined })
    if (allowed.includes(item) && inventories.has(item.id)) items.unshift({ key: item.id + '|' + GENERAL, name: '', general: true, reason: item.outdated ? t('Atualize o OTG desta máquina para usar.') : undefined })
    return items.length ? [{ machine: item, name, items }] : []
  })
  const stuck = general === undefined ? undefined : groups.find(group => group.machine.id === general)
  const blocked = general !== undefined && !anywhere.includes(general) ? (loading ? t('Carregando projetos…') : (machine?.name ?? general) + ': ' + (stuck?.reason ?? stuck?.items.find(item => item.general)?.reason ?? t('você não pode abrir conversa geral nesta máquina.')))
    : general === undefined && !project ? (loading ? t('Carregando projetos…') : kind === 'general' ? t('Nenhuma máquina disponível para conversa geral agora.') : t('Nenhum projeto disponível: confira se há uma máquina conectada.'))
    : project && away(project.pc) ? (machine?.name ?? project.pcName) + ': ' + away(project.pc)
    : project?.available === false ? project.name + ': ' + (heard(project.reason ?? '') || t('a pasta deste projeto não está disponível nesta máquina.'))
    : !ready?.enabled ? (agent?.name ?? t('O agente')) + ': ' + (ready?.reason ?? t('não está disponível nesta máquina.')) : undefined

  const pick = (key: string) => {
    const cut = key.indexOf('|')
    const picked = find(projects, key)
    if (key.slice(cut + 1) === GENERAL) { setKind('general'); setGeneral(key.slice(0, cut)); saved.set(LAST_GENERAL, key.slice(0, cut)) }
    // Escolher uma máquina cheia pela mão é querer ficar nela.
    else { stay(isFull(inventories.get(key.slice(0, cut))) ? key.slice(0, cut) : undefined); setKind('project'); setProject(key); if (picked) hold({ id: picked.id, pc: picked.pc, name: picked.name }); saved.set(LAST_PROJECT, key) }
  }
  // Instalar ou entrar na conta é na ficha do agente, em Ferramentas daquela máquina.
  const fix = machine && machine.state === 'online' && !machine.outdated && machine.can.includes('tools.manage') ? (item: AgentInfo) => { onLeave?.(); openSheet('ferramenta', machine.id + '/' + item.id) } : undefined
  const usual = fleet.sessions.some(row => row.kind === 'general')
  const autoCard = project && inventory?.settings?.autoCards !== undefined && inventory.settings.autoCards !== 'off'
  const terminal = place !== undefined && machine?.can.includes('terminal.open') && !machine.outdated && machine.state === 'online'
  const newCard = person.may('cards.create')
  const send = useCloudSend(), ways = machine && place !== undefined && waits(place) ? waysOf(machine) : [], [asking, setAsking] = useState<{ pc: string; job: WakeJob }>()
  const target = machines.find(item => item.id === asking?.pc), listed = useWaiting(target ?? NOWHERE), job = asking && (listed.find(item => item.id === asking.job.id) ?? asking.job)
  const put = useCallback((text: string) => { setAsking(undefined); setTimeout(() => fill.current?.([], text)) }, [])
  useGiveBack(job ? [job] : [], put)
  const begun = job?.state === 'done' ? job.session : undefined, started = useRef(onStarted)
  useEffect(() => { started.current = onStarted })
  useEffect(() => { if (asking && begun) started.current(asking.pc, begun) }, [asking, begun])
  // Antes de a conversa existir só vale o que vai como mensagem.
  const slash = useSlash(device, agent?.available ? agent.id : undefined, { project: project?.id }, machine?.state === 'online' && !machine.outdated).filter(item => item.run.by === 'agent')
  const body = (prompt: string) => ({ ...(general !== undefined ? { kind: 'general' } : { project: project!.id }), agent: agent!.id, text: prompt, model: run?.model?.id, effort: run?.effort || undefined, ...(pickedMode ? { mode: pickedMode } : {}), ...(priority !== 'normal' && inventory?.resources ? { priority } : {}) })
  const bringing = general === undefined && project && 'bring' in project ? { repo: (project as Bring).bring, name: project.name, pc: project.pc, where: machine?.name ?? project.pcName } : undefined
  const keepPlace = () => { if (wanted && 'bring' in wanted) saved.remove(LAST_PROJECT); else if (wanted) saved.set(LAST_PROJECT, wanted.pc + '|' + wanted.id); else saved.set(LAST_GENERAL, place!) }
  // Ligando ou guardado: as etapas ficam no lugar do campo, e quem fechar as encontra no bloco da máquina.
  if (target && job) return <div className="grid gap-3"><JobCard machine={target} job={job} onText={put} /><div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={() => setAsking(undefined)}>{t('Escrever outro')}</Button>{onLeave ? <Button onClick={onLeave}>{t('Fechar')}</Button> : null}</div></div>
  return (
    <div className="grid gap-3" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); fill.current?.(event.dataTransfer.files) } }}>
      {allowed.length ? <Tabs<'project' | 'general'> label={t('Tipo de conversa')} className="sm:w-64" value={kind} onChange={setKind} items={[{ id: 'project', label: <><FolderGit2 aria-hidden />{t('Projeto')}</> }, { id: 'general', label: <><MessageCircle aria-hidden />{t('Geral')}</> }]} /> : null}
      <div className="grid gap-1.5">
        <TargetPicker groups={groups} value={general !== undefined ? general + '|' + GENERAL : project ? project.pc + '|' + project.id : undefined} onPick={pick} empty={loading ? t('Carregando projetos…') : t('Nenhum destino disponível')} />
        {place === undefined ? null : <Origin pc={place} />}
        {bringing ? <p role="status" data-bring data-tone="info" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-tone bg-tone-soft px-3.5 py-2 text-sm"><DownloadCloud className="size-4 shrink-0 text-tone-ink" aria-hidden /><span className="min-w-0 flex-1 basis-56">{t('{{project}} ainda não está em {{machine}}. Ao iniciar, o OTG baixa o repositório {{repo}} lá e a IA instala as dependências antes de começar.', { project: bringing.name, machine: bringing.where, repo: bringing.repo })}</span><LinkButton size="sm" href={'#' + machinePath(bringing.pc, 'ferramentas')} onClick={() => onLeave?.()}>{t('Conferir a conta do GitHub')}</LinkButton></p> : null}
        {project && 'root' in project && project.root && general === undefined ? <Hint data-root-note>{t('Pasta raiz: guarda outros projetos. Serve para trabalhar em vários de uma vez ou criar um novo, que entra na lista quando a IA terminar.')}</Hint> : null}
      </div>
      {moved && wanted ? <MovedNotice from={wanted} to={moved} device={origin} onStay={() => stay(wanted.pc)} /> : null}
      <Composer key={text ?? ''} draftKey={autoFocus ? 'otg-new-draft' : 'otg-quick-draft'} initialText={text} initialFiles={files} device={device} target={project ? { project: project.id } : undefined} slash={slash} autoFocus={autoFocus} minRows={3} onReady={onReady} onFilled={setFilled}
        placeholder={general !== undefined ? t('Pedir algo: instalar, verificar, configurar…') : t('Descreva a tarefa, o erro ou a ideia…')} label={t('O que você quer fazer?')} sendLabel={t('Iniciar conversa')} sendWith="ctrl" blocked={blocked} note={capabilityNote(agent)} accepts={acceptsOf(agent, inventory)}
        controls={agent ? narrow => {
          const choose = (pick: Pick) => { setModel(pick.model); setEffort(pick.effort || undefined); saved.set('otg-model/' + agent.id, pick.model); if (pick.effort) saved.set('otg-effort/' + agent.id, pick.effort) }
          return <>
            <AgentMenu agents={agents} value={agent.id} small={narrow} onFix={fix} onChange={id => { setAgent(id); setModel(undefined); setEffort(undefined); saved.set('otg-agent', id) }} />
            <RunMenu agent={agent} run={run!} onChange={choose} {...(narrow ? { mode, onMode: setMode, plain: true } : {})} />
            {narrow ? null : <ModeMenu agent={agent} value={mode} onChange={setMode} />}
          </>
        } : null}
        away={ways.length ? {
          ways, onSend: async (prompt: string, way: Way) => { const made = await askWake(send, place!, way, { route: 'POST start', body: body(prompt) }); keepPlace(); setAsking({ pc: place!, job: made }) },
          onStart: way => turnOn(send, machine!, way),
        } : undefined}
        onSend={async ({ text: prompt, attachments }) => {
          const price = await payFor(agent!.id, prompt)
          if (!price) throw new Error(t('Envio cancelado.'))
          // Primeira vez do projeto nesta máquina: o repositório é baixado antes, e a IA recebe o aviso de preparar o que falta.
          const fresh = bringing ? await bring(device!, bringing.repo, bringing.name, bringing.where) : undefined
          const result = await request<{ session: Session }>(device!, 'start', { ...body(fresh ? prompt + '\n\n' + t('(O projeto acabou de ser baixado nesta máquina: instale as dependências dele antes de começar.)') : prompt), ...(fresh ? { project: fresh } : {}), ...(moved && wanted ? { moved: wanted.pcName } : {}), ...(wasSpoken(prompt) ? { voice: true } : {}), ...price, ...(attachments.length ? { attachments: attachments.map(a => a.id) } : {}) }, { patience: START_PATIENCE })
          keepPlace()
          void queries.invalidateQueries({ queryKey: keys.inventory(device!.id) })
          onStarted(device!.id, result.session.id)
        }} />
      <div className="flex flex-wrap items-center justify-between gap-x-3 empty:hidden">
        {general !== undefined ? <Hint>{t('Conversa geral: não vira card. Fica em Sessões, em Gerais.')}</Hint> : autoCard ? <Hint>{t('Vira card no Kanban.')}</Hint> : null}
        {inventory?.resources && agent ? <PriorityButton named label={t('Prioridade')} value={priority} onPick={value => setPriority(value ?? 'normal')} /> : null}
      </div>
      {!ready?.enabled && agent && fix ? <Button size="sm" className="justify-self-start" onClick={() => fix(agent)}>{agent.available ? t('Conectar {{name}}', { name: agent.name }) : t('Instalar {{name}}', { name: agent.name })}</Button> : null}
      {general !== undefined && !loading && !usual && !suggested && !text ? (
        <div role="group" aria-label={t('Sugestões')} className="flex flex-wrap gap-2">{SUGGESTIONS.map(item => <Button key={item} size="sm" onClick={() => { fill.current?.([], t(item)); setSuggested(true) }}>{t(item)}</Button>)}</div>
      ) : null}
      {autoFocus && (terminal || newCard) ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-3 text-sm text-muted">{t('Ou abrir:')}
          {terminal ? <LinkButton size="sm" variant="ghost" icon={SquareTerminal} href={'#' + terminalPath(place)} onClick={onLeave}>{t('Terminal em {{machine}}', { machine: machine!.name })}</LinkButton> : null}
          {newCard ? <LinkButton size="sm" variant="ghost" icon={SquareKanban} href="#/kanban?novo=1" onClick={onLeave}>{t('Novo card')}</LinkButton> : null}
        </div>
      ) : null}
    </div>
  )
}
