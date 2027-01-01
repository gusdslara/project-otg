import { useQueryClient } from '@tanstack/react-query'
import { payFor, useSlash } from '@/features/chat/slash'
import { FolderGit2, FolderTree, MessageCircle, Server, SquareKanban, SquareTerminal } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Hint, Tabs } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { Address, MachineName, Origin } from '@/components/Origin'
import { Composer } from '@/features/chat/Composer'
import { agentIn, nameOf, newRun, type Pick } from '@/features/chat/model'
import { ModeMenu } from '@/features/chat/RunMenu'
import { RunPicker } from '@/features/chat/RunPicker'
import { useCloudSend } from '@/features/cloud/data'
import { isAway } from '@/features/cloud/moment'
import { JobCard, useGiveBack } from '@/features/power/Jobs'
import { askWake, turnOn, useAsleep, useWaiting, waysOf, type Way } from '@/features/power/wake'
import { PriorityButton } from '@/features/resources/Priority'
import { emptier, isFull, MovedNotice, roomier } from '@/features/resources/roomier'
import { terminalPath } from '@/features/shell/nav'
import { openSheet } from '@/features/shell/sheets'
import { request } from '@/lib/api'
import { agentChoice as choiceOf, initialAgent, resolveAgents, modesFor, usualMode } from '@/lib/agents'
import type { HostReply, Task } from '@/lib/contract'
import { heard } from '@/lib/heard'
import { lastAgent, lastRun, rememberAgent, rememberRun } from '@/lib/lastRun'
import { msg, useT } from '@/lib/i18n'
import { commonNames } from '@/lib/sameProject'
import { saved } from '@/lib/store'
import type { AgentInfo, Mode, Session } from '@/lib/types'
import { cn } from '@/lib/utils'
import { wasSpoken } from '@/lib/spokenText'
import type { Priority } from '../../../../shared/resources'
import type { WakeJob } from '../../../../shared/power'
import { pcFilter, useDevice, useFleet, type ProjectRow } from '@/live/hooks'
import { useMachines, usePerson, type MachineView } from '@/live/machines'
import { keys } from '@/live/live'
import { acceptsOf, capabilityNote } from './capabilities'
import { Picker, type Option } from './Picker'
import { choiceAt, choicesOf, keyOf, whyNotHere, type Choice } from './places'
import { cloneOf } from '../../../../shared/forge'
import { Preparing } from './Preparing'

/** Sem pedido guardado não há de quem ler a lista. */
const NOWHERE: MachineView = { id: '', name: '', role: 'other', state: 'waiting', can: [], seenAt: null, outdated: false }
/** O último destino, um para cada tipo: quem alterna entre os dois volta ao lugar de antes em cada um. */
const LAST_PROJECT = 'otg-last-project', LAST_GENERAL = 'otg-last-general'
/** Até a 0.3.1 havia um destino só, e ele era de projeto. */
/** Máquina ocupada demora a responder que a conversa começou. Desistir cedo devolvia o pedido ao rascunho com a conversa já criada. */
const START_PATIENCE = 120_000
const lastProject = () => saved.get(LAST_PROJECT) ?? saved.get('otg-last-target') ?? ''
const SUGGESTIONS = [msg('Verificar se o Java está instalado'), msg('Configurar swap'), msg('Ver o que ocupa o disco')]

/**
 * Escolhe o projeto (ou conversa geral, sem projeto) e, à parte, a máquina: a que ainda não tem o projeto o baixa antes de começar. Depois, agente, modelo, esforço e modo, e começa uma conversa em qualquer máquina.
 * Só oferece o que a máquina informa que funciona; o que não funciona aparece desligado, com o motivo.
 * onLeave: a pessoa foi resolver algo em outra tela (instalar o agente, abrir o terminal). O que ela escreveu fica no rascunho.
 */
export function StartComposer({ pc: wantedPc, project: wantedProject, on: wantedOn, general: wantedGeneral, agent: wantedAgent, text, files, autoFocus, onStarted, onLeave }: {
  pc?: string; project?: string; /** Começar nesta máquina, mesmo que o projeto ainda não esteja nela. */ on?: string; general?: boolean; agent?: string; text?: string; files?: File[]; autoFocus?: boolean; onStarted(pc: string, id: string): void; onLeave?(): void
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
  /** A máquina que a pessoa escolheu para o projeto. Sem escolha, ele abre onde já está. */
  const [chosenPc, setChosenPc] = useState(wantedOn)
  const [preparing, setPreparing] = useState<{ pc: string; task: Task; text: string }>()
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
  // out: já não abria na máquina dele quando foi escolhido, então o pedido pode ir para outra.
  const [held, hold] = useState<{ id: string; pc: string; name: string; out?: boolean }>()
  const fill = useRef<((files: Iterable<File>, text?: string) => void) | null>(null)
  const onReady = useCallback((add: (files: Iterable<File>, text?: string) => void) => { fill.current = add }, [])

  // Máquina sem conexão aparece desligada, com o motivo: a conversa não teria onde começar.
  // A que dá para ligar, ou que pode receber depois, entra na lista com o que o painel guardou dela.
  const asleep = machines.filter(item => waysOf(item).length), kept = useAsleep(asleep)
  const inventories = new Map([...kept, ...fleet.inventories]), waits = (id: string) => inventories.has(id) && asleep.some(item => item.id === id)
  const silent = (id: string) => { const machine = machines.find(item => item.id === id); return machine && isAway(machine) ? t('Esta máquina não está ligada agora.') : t('Sem conexão com esta máquina agora.') }
  const away = (id: string) => { const machine = machines.find(item => item.id === id); return waits(id) ? undefined : fleet.offline.has(id) || machine?.state === 'offline' ? silent(id) : machine?.state === 'waiting' ? t('Esta máquina ainda não tem o OTG.') : undefined }
  // Uma máquina sem conexão não responde o que tem: esperar por ela deixaria a tela "carregando" para sempre.
  const loading = fleet.loading && fleet.devices.some(item => !away(item.id) && !inventories.has(item.id))
  const names = commonNames(inventories), everywhere: ProjectRow[] = [...fleet.projects, ...[...kept].flatMap(([pc, item]) => fleet.inventories.has(pc) ? [] : item.projects.map(project => ({ ...project, pc, pcName: machines.find(found => found.id === pc)?.name ?? item.machine.name })))].map(project => ({ ...project, name: names[keyOf(project)] ?? project.name }))
  // As ligadas primeiro: a escolha automática não liga uma máquina à toa.
  const projects = everywhere.filter(p => !away(p.pc)).sort((a, b) => Number(waits(a.pc)) - Number(waits(b.pc)) || a.name.localeCompare(b.name))
  const open = projects.filter(p => p.available !== false)
  // A que o painel sabe ligar abre o projeto agora. Uma em que o pedido só ficaria guardado até ela voltar, não.
  const startable = (id: string) => asleep.some(item => item.id === id && waysOf(item).includes('start'))
  const choices = choicesOf(everywhere), usable = (item: ProjectRow) => item.available !== false && !away(item.pc) && (!waits(item.pc) || startable(item.pc))
  /** Onde o projeto já está e abre agora: as ligadas primeiro, e a que serve os sites por último. */
  const homes = (item: Choice | undefined) => (item?.places ?? []).filter(usable).sort((a, b) => Number(waits(a.pc)) - Number(waits(b.pc)) || Number(machines.find(m => m.id === a.pc)?.role === 'deploy') - Number(machines.find(m => m.id === b.pc)?.role === 'deploy'))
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
  const wanted = kind === 'general' ? undefined : asked ? find(everywhere, asked.pc + '|' + asked.id) ?? missing : find(projects, projectKey) ?? find(near, lastProject()) ?? homes(choiceAt(choices, lastProject())).find(p => near.includes(p)) ?? near.find(p => p.pc === pcFilter.get()) ?? near[0] ?? open[0] ?? projects[0]
  const me = person.me?.user.id, wish = agentChoice ?? lastAgent(fleet.sessions, me)
  // O mesmo projeto pode estar em várias máquinas. Na escolhida ele abre onde está ou, se não está, é baixado antes.
  const choice = wanted && choiceAt(choices, keyOf(wanted))
  // A máquina dele não abre o projeto agora: vale outra que o tenha e, sem nenhuma, uma que possa baixá-lo. Quem já escrevia para uma que caiu não é levado.
  const stuck = Boolean(wanted && choice && !chosenPc && wanted !== missing && staying !== wanted.pc && !usable(wanted) && (!held || held.out)), elsewhere = stuck ? homes(choice)[0] : undefined
  // Cheia, e nenhuma outra tem o projeto: vale a de mais folga entre as que podem baixá-lo. Quem escolheu a máquina ou quis ficar não é levado.
  const spill = stuck ? elsewhere ? undefined : emptier(wanted!.pc, wish, machines, fleet.inventories, item => !away(item.id) && !choice!.places.some(at => at.pc === item.id) && !whyNotHere(t, choice!, item, inventories.get(item.id)), true) : wanted && choice && !chosenPc && wanted !== missing && staying !== wanted.pc && priority !== 'night' && isFull(inventories.get(wanted.pc)) && !roomier(wanted, wish, open, machines, fleet.inventories)
    ? emptier(wanted.pc, wish, machines, fleet.inventories, item => !choice.places.some(at => at.pc === item.id) && !whyNotHere(t, choice, item, inventories.get(item.id))) : undefined
  const aim = wanted && chosenPc !== wanted.pc ? chosenPc ?? spill : undefined, there = aim ? choice?.places.find(at => at.pc === aim) : undefined, cloning = aim && choice && !there ? aim : undefined
  // Com a máquina cheia, o pedido vai para outra que tenha o projeto, a não ser que a pessoa queira ficar ou o tenha deixado para a noite.
  const moved = elsewhere ?? (wanted && !aim && wanted !== missing && staying !== wanted.pc && priority !== 'night' ? roomier(wanted, wish, open, machines, fleet.inventories) : undefined)
  const off = stuck && wanted ? away(wanted.pc) ?? (waits(wanted.pc) && !startable(wanted.pc) ? silent(wanted.pc) : undefined) ?? (heard(wanted.reason ?? '') || t('a pasta deste projeto não está disponível nesta máquina.')) : undefined
  const project = there ?? moved ?? wanted
  const place = general ?? cloning ?? project?.pc
  // A escolha automática vale até haver conteúdo. Enquanto as máquinas ainda respondem, só a do último destino é definitiva.
  if (filled && kind === 'general' && general && (chosenKind !== kind || generalPc === undefined) && anywhere.includes(general) && (!loading || general === saved.get(LAST_GENERAL))) { setKind(kind); setGeneral(general) }
  if (filled && !asked && wanted && wanted.available !== false && (!loading || find([wanted], projectKey || lastProject()))) { setKind(kind); hold({ id: wanted.id, pc: wanted.pc, name: wanted.name }) }
  const device = useDevice(place), origin = useDevice(moved || spill ? wanted?.pc : undefined)
  const machine = machines.find(item => item.id === place)
  const inventory = place === undefined ? undefined : inventories.get(place)
  const agents = resolveAgents(inventory)
  const found = agents.find(a => a.id === initialAgent(agents, wish))
  const agent = found && agentIn(found, cloning ? undefined : inventory?.projects.find(p => p.id === project?.id))
  const last = agent && lastRun(agent.id, fleet.sessions, me)
  const run = agent && newRun(agent, { model: model ?? last?.model, effort: effort ?? last?.effort })
  const pickedMode = modesFor(agent).find(m => m.id === chosenMode)?.id, mode = pickedMode ?? usualMode(agent)
  const ready = agent ? choiceOf(agent) : undefined

  const noClone = cloning && choice && machine ? away(cloning) ?? whyNotHere(t, choice, machine, inventory) : undefined
  /** As máquinas em que dá para trabalhar. A que não serve agora fica na lista, desligada, com o motivo. */
  const places: Option[] = machines.filter(item => item.role !== 'phone' && item.can.includes('sessions.write') && (kind === 'project' || allowed.includes(item))).map(item => {
    const at = choice?.places.find(found => found.pc === item.id), wait = inventories.has(item.id) ? undefined : t('Carregando projetos…')
    const reason = away(item.id) ?? wait ?? (kind === 'general' ? item.outdated ? t('Atualize o OTG desta máquina para usar.') : undefined
      : at ? at.available === false ? heard(at.reason ?? '') || t('a pasta deste projeto não está disponível nesta máquina.') : undefined
      : choice ? whyNotHere(t, choice, item, inventories.get(item.id)) : undefined)
    return { key: item.id, name: item.name, head: <span className="flex min-w-0 flex-wrap items-center gap-x-2"><MachineName machine={item} /><Address machine={item} className="pointer-events-none text-xs" /></span>, reason, detail: reason || at || kind === 'general' || !choice ? undefined : t('Baixa o projeto aqui antes de começar.') }
  })
  const several = places.length > 1, machineName = (id: string) => machines.find(item => item.id === id)?.name ?? id
  const targets: Option[] = choices.map(item => {
    const free = item.places.some(at => at.available !== false && !away(at.pc)), first = item.places[0]!
    // Sem nenhuma máquina dele no ar, ainda dá para baixar em outra.
    const reason = free || machines.some(at => at.can.includes('sessions.write') && !item.places.some(({ pc }) => pc === at.id) && !away(at.id) && !whyNotHere(t, item, at, inventories.get(at.id))) ? undefined
      : away(first.pc) ?? (heard(first.reason ?? '') || t('a pasta deste projeto não está disponível nesta máquina.'))
    return { key: item.key, name: item.name, icon: item.root ? FolderTree : FolderGit2, badge: item.root ? t('Raiz') : undefined, reason, detail: several ? [...new Set(item.places.map(at => machineName(at.pc)))].join(' · ') : undefined }
  })
  if (project && project === missing) targets.push({ key: keyOf(project), name: project.name, icon: FolderGit2, reason: heard(project.reason ?? '') || undefined })
  const blocked = general !== undefined && !anywhere.includes(general) ? (loading ? t('Carregando projetos…') : (machine?.name ?? general) + ': ' + (places.find(item => item.key === general)?.reason ?? t('você não pode abrir conversa geral nesta máquina.')))
    : general === undefined && !project ? (loading ? t('Carregando projetos…') : kind === 'general' ? t('Nenhuma máquina disponível para conversa geral agora.') : t('Nenhum projeto disponível: confira se há uma máquina conectada.'))
    : cloning && noClone ? (machine?.name ?? cloning) + ': ' + noClone
    : !cloning && project && away(project.pc) ? (machine?.name ?? project.pcName) + ': ' + away(project.pc)
    : !cloning && project?.available === false ? project.name + ': ' + (heard(project.reason ?? '') || t('a pasta deste projeto não está disponível nesta máquina.'))
    : !ready?.enabled ? (agent?.name ?? t('O agente')) + ': ' + (ready?.reason ?? t('não está disponível nesta máquina.')) : undefined

  const settle = (row: ProjectRow) => { setKind('project'); setProject(keyOf(row)); hold({ id: row.id, pc: row.pc, name: row.name, ...(usable(row) ? {} : { out: true }) }); saved.set(LAST_PROJECT, keyOf(row)) }
  /** O projeto abre onde já está, de preferência na máquina em uso. Só quando não abre em nenhuma ele é baixado em outra. */
  const pickProject = (key: string) => {
    const picked = choices.find(item => item.key === key), at = chosenPc ?? wantedPc
    if (!picked) return
    const ready = homes(picked), found = ready.find(item => item.pc === at), into = machines.find(item => item.id === at)
    const stays = found ?? (!ready.length && into && !away(into.id) && !picked.places.some(item => item.pc === at) && !whyNotHere(t, picked, into, inventories.get(into.id)))
    setChosenPc(stays ? at : undefined)
    if (!stays || at !== staying) stay(undefined)
    settle(found ?? ready.find(item => item.pc === project?.pc) ?? ready[0] ?? picked.places[0]!)
  }
  const pickMachine = (id: string) => {
    if (kind === 'general') { setKind('general'); setGeneral(id); saved.set(LAST_GENERAL, id); return }
    // Escolher uma máquina cheia pela mão é querer ficar nela.
    stay(isFull(inventories.get(id)) ? id : undefined)
    setChosenPc(id)
    const row = choice?.places.find(item => item.pc === id) ?? wanted
    if (row && row !== missing) settle(row as ProjectRow)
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
  const slash = useSlash(device, agent?.available ? agent.id : undefined, { project: cloning ? undefined : project?.id }, machine?.state === 'online' && !machine.outdated).filter(item => item.run.by === 'agent')
  const body = (prompt: string) => ({ ...(general !== undefined ? { kind: 'general' } : { project: project!.id }), agent: agent!.id, text: prompt, model: run?.model?.id, effort: run?.effort || undefined, ...(pickedMode ? { mode: pickedMode } : {}), ...(priority !== 'normal' && inventory?.resources ? { priority } : {}) })
  const keepPlace = () => { if (wanted) saved.set(LAST_PROJECT, wanted.pc + '|' + wanted.id); else saved.set(LAST_GENERAL, place!) }
  if (preparing) return <Preparing pc={preparing.pc} first={preparing.task} onLeave={onLeave} onStarted={id => onStarted(preparing.pc, id)} onBack={() => { const { text } = preparing; setPreparing(undefined); put(text) }} />
  // Ligando ou guardado: as etapas ficam no lugar do campo, e quem fechar as encontra no bloco da máquina.
  if (target && job) return <div className="grid gap-3"><JobCard machine={target} job={job} onText={put} /><div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={() => setAsking(undefined)}>{t('Escrever outro')}</Button>{onLeave ? <Button onClick={onLeave}>{t('Fechar')}</Button> : null}</div></div>
  return (
    <div className="grid gap-3" onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.files.length) { event.preventDefault(); fill.current?.(event.dataTransfer.files) } }}>
      {allowed.length ? <Tabs<'project' | 'general'> label={t('Tipo de conversa')} className="sm:w-64" value={kind} onChange={setKind} items={[{ id: 'project', label: <><FolderGit2 aria-hidden />{t('Projeto')}</> }, { id: 'general', label: <><MessageCircle aria-hidden />{t('Geral')}</> }]} /> : null}
      <div className="grid gap-1.5">
        <div className={cn('grid gap-3', kind === 'project' && several && 'sm:grid-cols-2')}>
          {kind === 'project' ? <Picker label={t('Projeto')} icon={project && 'root' in project && project.root ? FolderTree : FolderGit2} options={targets} value={choice?.key ?? (project && keyOf(project))} onPick={pickProject}
            text={project?.name ?? (loading ? t('Carregando projetos…') : t('Nenhum destino disponível'))} search={t('Buscar projeto')} none={term => t('Nenhum projeto com “{{term}}”.', { term })} /> : null}
          {kind === 'general' || several ? <Picker label={t('Máquina')} icon={Server} options={places} value={place} onPick={pickMachine}
            text={place === undefined ? loading ? t('Carregando projetos…') : t('Nenhum destino disponível') : machineName(place)} search={t('Buscar máquina')} none={term => t('Nenhuma máquina com “{{term}}”.', { term })} /> : null}
        </div>
        {place === undefined || kind === 'general' || several ? null : <Origin pc={place} />}
        {cloning && !noClone ? <Hint data-clone-note>{t('{{name}} ainda não está em {{machine}}. O OTG baixa o repositório, instala as dependências e começa a conversa lá. O que não foi enviado ao repositório não vai junto.', { name: choice!.name, machine: machineName(cloning) })}</Hint> : null}
        {project && 'root' in project && project.root && general === undefined ? <Hint data-root-note>{t('Pasta raiz: guarda outros projetos. Serve para trabalhar em vários de uma vez ou criar um novo, que entra na lista quando a IA terminar.')}</Hint> : null}
      </div>
      {moved && wanted ? <MovedNotice from={wanted} to={moved} device={origin} off={off} onStay={off && !waits(wanted.pc) ? undefined : () => stay(wanted.pc)} /> : null}
      {spill && cloning === spill && wanted ? <MovedNotice from={wanted} to={{ ...wanted, pc: spill, pcName: machineName(spill) }} device={origin} off={off} onStay={off && !waits(wanted.pc) ? undefined : () => stay(wanted.pc)} /> : null}
      <Composer key={text ?? ''} draftKey={autoFocus ? 'otg-new-draft' : 'otg-quick-draft'} initialText={text} initialFiles={files} device={device} target={project && !cloning ? { project: project.id } : undefined} slash={slash} autoFocus={autoFocus} minRows={3} onReady={onReady} onFilled={setFilled}
        placeholder={general !== undefined ? t('Pedir algo: instalar, verificar, configurar…') : t('Descreva a tarefa, o erro ou a ideia…')} label={t('O que você quer fazer?')} sendLabel={t('Iniciar conversa')} sendWith="ctrl" blocked={blocked} note={capabilityNote(agent)} accepts={acceptsOf(agent, inventory)}
        controls={agent ? narrow => {
          const choose = (pick: Pick) => { setModel(pick.model); setEffort(pick.effort || undefined); rememberRun(agent.id, pick) }
          return <>
            <RunPicker pc={place} loading={place !== undefined && !inventory} agents={agents.map(choiceOf)} agent={agent} run={run!} onRun={choose} onFix={fix}
              onAgent={id => { setAgent(id); setModel(undefined); setEffort(undefined); rememberAgent(id) }} {...(narrow ? { mode, onMode: setMode } : {})} />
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
          const extra = { ...(wasSpoken(prompt) ? { voice: true } : {}), ...price, ...(attachments.length ? { attachments: attachments.map(a => a.id) } : {}) }
          if (cloning) {
            const start = { ...body(prompt), ...extra, project: undefined }
            const { task } = await request<HostReply['POST projects']>(device!, 'projects', { action: 'clone', repo: cloneOf(choice!.repo!), start }, { patience: START_PATIENCE })
            if (task) setPreparing({ pc: cloning, task, text: prompt })
            return
          }
          const result = await request<{ session: Session }>(device!, 'start', { ...body(prompt), ...(moved && moved !== elsewhere && wanted ? { moved: wanted.pcName } : {}), ...extra }, { patience: START_PATIENCE })
          keepPlace()
          void queries.invalidateQueries({ queryKey: keys.inventory(device!.id) })
          onStarted(device!.id, result.session.id)
        }} />
      {run?.gone && run.model && inventory ? <Hint role="status" data-gone-note>{t('{{old}} não está mais na lista do {{agent}}. Esta conversa vai com {{new}}.', { old: run.gone, agent: agent!.name, new: nameOf(run.model) })}</Hint> : null}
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
