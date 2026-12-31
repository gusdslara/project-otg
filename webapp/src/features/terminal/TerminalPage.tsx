import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Columns2, Ellipsis, KeyRound, Keyboard, List, Pencil, Plus, Rows2, Search, SquareTerminal, Trash2, Unplug, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { Origin } from '@/components/Origin'
import { Problem } from '@/components/Problem'
import { Empty, Hint, Skeletons } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { isAsleep } from '@/features/cloud/moment'
import { attempt, confirmDialog, infoDialog, textDialog } from '@/features/shell/feedback'
import { useMedia } from '@/features/shell/media'
import { NewButton } from '@/features/shell/NewButton'
import { goBack, machinePath } from '@/features/shell/nav'
import { errorText, request } from '@/lib/api'
import type { SshTarget, TerminalArea, TerminalTarget } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice, useInventory } from '@/live/hooks'
import { useMachine, useMachines, usePerson, type MachineView } from '@/live/machines'
import { confirm, expiresAt, WARN_MS } from './call'
import type { DockHandle, Side } from './Dock'
import { activeArea, addArea, AREAS, areaOf, removeArea, renameArea, selectArea, setGrid, termName } from './model'
import { SameUser } from './SameUser'
import { ExitHint, Screen, type Shortcut } from './Screen'
import { useTerminals, type Terminals } from './useTerminals'

const Dock = lazy(() => import('./Dock'))
const SHORTCUTS: [keys: string, label: string][] = [
  ['Alt Shift T', msg('Novo terminal')], ['Alt Shift D', msg('Dividir ao lado')], ['Alt Shift E', msg('Dividir abaixo')], ['Alt Shift ← →', msg('Trocar de terminal')],
  ['Alt Shift W', msg('Encerrar o terminal')], ['Ctrl Shift F', msg('Buscar no terminal')], ['F6', msg('Sair do terminal com o teclado')],
]
const showShortcuts = () => void infoDialog(tr('Atalhos do terminal'), (
  <dl className="grid grid-cols-[auto_1fr] items-center gap-x-5 gap-y-2.5 text-sm">{SHORTCUTS.map(([keys, label]) => <div key={keys} className="contents"><dt><kbd className="rounded-md border bg-surface-2 px-1.5 py-0.5 font-mono text-xs">{keys}</kbd></dt><dd>{tr(label)}</dd></div>)}</dl>
))

/** Avisa 5 minutos antes de a confirmação da senha vencer. Renovar pede a senha e os terminais seguem de onde estão. */
export function Expiry({ device }: { device: Device }) {
  const t = useT()
  const [left, setLeft] = useState<number>()
  useEffect(() => {
    const look = () => { const until = expiresAt(device); setLeft(until === undefined ? undefined : until - Date.now()) }
    look()
    const timer = setInterval(look, 10_000)
    return () => clearInterval(timer)
  }, [device])
  if (left === undefined || left > WARN_MS) return null
  return (
    <p role="status" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-surface-2 px-3 py-1.5 text-sm">
      <span>{left > 0 ? t('O acesso ao terminal vence em {{minutes}} min', { minutes: Math.max(1, Math.ceil(left / 60_000)) }) : t('O acesso ao terminal venceu.')}</span>
      <Button size="sm" variant="primary" icon={KeyRound} onClick={() => void attempt(async () => { if (await confirm(device)) setLeft(undefined) })}>{t('Renovar')}</Button>
    </p>
  )
}

/** O teclado do aparelho está aberto: sobra menos de três quartos da altura que esta mesma largura já teve. */
function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    let { width, height: tallest } = view
    const look = () => {
      // Girar o aparelho troca as duas medidas; o teclado só tira altura.
      if (Math.abs(view.width - width) > 1) { width = view.width; tallest = view.height }
      tallest = Math.max(tallest, view.height)
      setOpen(view.height < tallest * 0.75)
    }
    view.addEventListener('resize', look)
    return () => view.removeEventListener('resize', look)
  }, [])
  return open
}

/** Onde abrir: nesta máquina, na pasta de um projeto dela ou em outra máquina cadastrada, por ssh. */
function useTargets(pc: string, device: Device, machine: MachineView) {
  const projects = useInventory(pc).data?.projects ?? []
  const ssh = useQuery({ queryKey: ['ssh', pc], retry: false, staleTime: 60_000, queryFn: ({ signal }) => request<{ items: SshTarget[] }>(device, 'ssh', undefined, { signal, password: false }) }).data?.items ?? []
  const { machines } = useMachines(), person = usePerson()
  const deploy = new Set(ssh.filter(item => machines.find(other => other.id === item.machine)?.role === 'deploy').map(item => item.id))
  // Quem decide é a máquina, a cada pedido: aqui só se escolhe o que oferecer primeiro. A pasta inicial pede a máquina inteira.
  return { projects, ssh, deploy, whole: !person.me || person.role === 'admin' || !projects.length, name: machine.name }
}
type Targets = ReturnType<typeof useTargets>
function TargetItems({ targets, machine, open }: { targets: Targets; machine: string; open(target: TerminalTarget, name?: string): void }) {
  const t = useT()
  return (
    <>
      <MenuLabel>{t('Nova aba em…')}</MenuLabel>
      <MenuItem icon={SquareTerminal} onSelect={() => open({ machine: true })}>{t('Pasta inicial de {{machine}}', { machine })}</MenuItem>
      {targets.projects.map(project => <MenuItem key={project.id} onSelect={() => open({ project: project.id }, project.name)}>{project.name}</MenuItem>)}
      {targets.ssh.length ? <MenuSeparator /> : null}
      {targets.ssh.map(item => <MenuItem key={item.id} hint={item.user + '@' + item.address} onSelect={() => open({ ssh: item.id }, item.name)}>{item.name}</MenuItem>)}
    </>
  )
}

function Terminals({ pc, device, machine }: { pc: string; device: Device; machine: MachineView }) {
  const t = useT()
  const all = useTerminals(pc, device, true)
  const { terms, layout, update } = all
  const targets = useTargets(pc, device, machine)
  // Divisões só onde há largura e ponteiro: no toque é um terminal por vez, com a barra de teclas.
  const wide = useMedia('(min-width: 64rem) and (pointer: fine)')
  const dock = useRef<DockHandle>(null)
  const [listing, setListing] = useState(false)
  const [picked, setPicked] = useState<string>()
  const [two, setTwo] = useState(false)
  /** No celular, de qual das duas telas é a barra de teclas; com o teclado aberto só ela aparece. */
  const [focused, setFocused] = useState<string>()
  const [bar, setBar] = useState<HTMLElement | null>(null)
  const typing = useKeyboardOpen()
  const area = activeArea(layout), byId = new Map(terms.map(item => [item.id, item]))
  const first: TerminalTarget = targets.whole ? { machine: true } : targets.projects[0] ? { project: targets.projects[0].id } : { machine: true }
  const open = async (target: TerminalTarget = first, name?: string, where: Side = 'tab') => {
    const id = await all.open(target, name, id => dock.current?.put(id, where))
    if (id) setPicked(id)
  }
  const newArea = () => attempt(async () => { const name = await textDialog({ title: t('Nova área'), label: t('Nome da área'), confirm: t('Criar'), placeholder: t('Servidor') }); if (name) update(current => addArea(current, name.slice(0, 60))) })
  const nameArea = (id: string, now: string) => attempt(async () => { const name = await textDialog({ title: t('Nome da área'), label: t('Nome da área'), value: now, confirm: t('Salvar') }); if (name) update(current => renameArea(current, id, name.slice(0, 60))) })
  const dropArea = (id: string) => attempt(async () => {
    const inside = layout.areas.find(item => item.id === id)?.terminals ?? []
    if (inside.length && !await confirmDialog(t('Fechar esta área?'), t('Os terminais dela ({{total}}) são encerrados, com o que estiver rodando.', { total: inside.length }), t('Fechar área'), true)) return
    for (const terminal of inside) await all.close(terminal, false)
    update(current => removeArea(current, id))
  })
  const order = area?.terminals.filter(id => byId.has(id)) ?? []
  const current = picked && order.includes(picked) ? picked : order[0]
  const move = (delta: 1 | -1) => { if (wide) dock.current?.move(delta); else if (current) setPicked(order[(order.indexOf(current) + delta + order.length) % order.length]) }
  const pair = two && order.length > 1 ? [current!, order[(order.indexOf(current!) + 1) % order.length]!] : [current!]
  const front = focused && pair.includes(focused) ? focused : pair[0]
  const shortcut = (name: Shortcut) => {
    const active = wide ? dock.current?.active() : front
    if (name === 'next') move(1); else if (name === 'previous') move(-1); else if (name === 'new') void open()
    else if (name === 'split-right') void open(first, undefined, 'right'); else if (name === 'split-down') void open(first, undefined, 'below')
    else if (active) void all.close(active)
  }

  if (all.locked) return (
    <Empty icon={KeyRound} title={t('Terminal protegido')} action={<Button variant="primary" onClick={() => void attempt(async () => { if (await confirm(device)) await all.refresh() })}>{t('Confirmar senha')}</Button>}>{t('O terminal dá controle total desta máquina, então a senha é pedida de novo. Vale por 1 hora e se renova com o uso.')}</Empty>
  )
  if (all.list.isPending || (all.list.isSuccess && !all.ready && !all.list.error)) return <div className="p-4"><Skeletons /></div>
  if (all.list.error) return <Empty icon={SquareTerminal} title={t('Terminal indisponível')} action={<Button onClick={() => void all.refresh()}>{t('Tentar de novo')}</Button>}>{errorText(all.list.error)}</Empty>

  const areaMenu = ({ id, name }: TerminalArea) => (
    <Menu label={t('Área {{name}}', { name })} trigger={<IconButton icon={Ellipsis} label={t('Ações da área {{name}}', { name })} className="size-7 pointer-coarse:size-11" />}>
      <MenuItem icon={Pencil} onSelect={() => void nameArea(id, name)}>{t('Renomear')}</MenuItem>
      <MenuItem icon={Trash2} danger onSelect={() => void dropArea(id)}>{t('Fechar área')}</MenuItem>
    </Menu>
  )
  const areas = (
    <div role="tablist" aria-label={t('Áreas')} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
      {layout.areas.map(item => (
        <span key={item.id} className={cn('flex shrink-0 items-center rounded-lg', item.id === area?.id && 'bg-surface-2')}>
          <button type="button" role="tab" aria-selected={item.id === area?.id} className="min-h-8 max-w-48 truncate pl-3 pr-1 text-sm pointer-coarse:min-h-11" onClick={() => update(now => selectArea(now, item.id))} onDoubleClick={() => void nameArea(item.id, item.name)}>{item.name}</button>
          {areaMenu(item)}
        </span>
      ))}
      {layout.areas.length < AREAS ? <Button size="sm" variant="ghost" icon={Plus} className="shrink-0" onClick={() => void newArea()}>{t('Área')}</Button> : null}
    </div>
  )
  const others = all.others.length ? (
    <section className="grid gap-1 border-t pt-3"><h3 className="text-xs font-medium text-muted">{t('De outras pessoas')}</h3><Hint>{t('Pelo painel, você só pode encerrar.')}</Hint>
      {all.others.map(item => <div key={item.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-mono text-xs">{termName(item, t('terminal'))}</span><IconButton icon={X} label={t('Encerrar {{name}}', { name: termName(item, t('terminal')) })} onClick={() => void all.close(item.id)} /></div>)}
    </section>
  ) : null
  const list = (
    <Dialog open={listing} onClose={() => setListing(false)} title={t('Terminais')} description={t('Seus terminais continuam abertos em {{machine}}.', { machine: machine.name })}>
      <div className="grid gap-4">
        {layout.areas.map(item => (
          <section key={item.id} className="grid gap-1" aria-label={item.name}>
            <div className="flex items-center gap-1">
              <h3 className="min-w-0 flex-1"><button type="button" aria-pressed={item.id === area?.id} className={cn('min-h-11 w-full truncate rounded-lg px-1 text-left text-sm font-medium', item.id === area?.id ? 'text-ink' : 'text-muted')} onClick={() => { update(now => selectArea(now, item.id)); setListing(false) }}>{item.name}</button></h3>
              {areaMenu(item)}
            </div>
            {item.terminals.filter(id => byId.has(id)).map(id => (
              <div key={id} className={cn('flex items-center gap-1 rounded-lg', id === current && 'bg-surface-2')}>
                <button type="button" aria-current={id === current || undefined} className="min-h-11 min-w-0 flex-1 truncate px-3 text-left font-mono text-sm" onClick={() => { update(now => selectArea(now, item.id)); setPicked(id); setListing(false) }}>{termName(byId.get(id), t('terminal'))}</button>
                <IconButton icon={Pencil} label={t('Renomear {{name}}', { name: termName(byId.get(id), t('terminal')) })} onClick={() => void all.rename(id)} />
                <IconButton icon={X} label={t('Encerrar {{name}}', { name: termName(byId.get(id), t('terminal')) })} onClick={() => void all.close(id)} />
              </div>
            ))}
            {item.terminals.length ? null : <Hint>{t('Nenhum terminal nesta área.')}</Hint>}
          </section>
        ))}
        <div className="flex flex-wrap gap-2">
          <Menu align="start" label={t('Nova aba em…')} trigger={<Button variant="primary" icon={Plus}>{t('Novo terminal')}</Button>}><TargetItems targets={targets} machine={machine.name} open={(target, name) => { setListing(false); void open(target, name) }} /></Menu>
          <Button icon={Plus} onClick={() => void newArea()}>{t('Área')}</Button>
          {order.length > 1 ? <Button aria-pressed={two} onClick={() => { setTwo(!two); setListing(false) }}>{t('Ver dois')}</Button> : null}
        </div>
        {others}
        <Hint className="border-t pt-3 text-xs"><SameUser /></Hint>
      </div>
    </Dialog>
  )
  const empty = (
    <Empty icon={SquareTerminal} title={t('Nenhum terminal aberto nesta área')} action={<Button variant="primary" icon={Plus} onClick={() => void open()}>{t('Abrir terminal')}</Button>}>{t('Roda na máquina e continua aberto quando você sai desta tela.')} <SameUser /></Empty>
  )
  const closed = () => void all.refresh()
  return (
    <>
      <Expiry device={device} />
      <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1">
        {wide ? areas : <span className="min-w-0 flex-1 truncate px-1 text-sm text-muted">{area?.name ?? t('Terminais')}</span>}
        {wide ? (
          <>
            <ExitHint />
            <Button size="sm" variant="ghost" icon={Columns2} onClick={() => void open(first, undefined, 'right')}>{t('Dividir ao lado')}</Button>
            <Button size="sm" variant="ghost" icon={Rows2} onClick={() => void open(first, undefined, 'below')}>{t('Dividir abaixo')}</Button>
            <IconButton icon={Search} label={t('Buscar no terminal')} onClick={() => dock.current?.search()} />
            <Menu label={t('Mais ações do terminal')} trigger={<IconButton icon={Ellipsis} label={t('Mais ações do terminal')} />}>
              <TargetItems targets={targets} machine={machine.name} open={(target, name) => void open(target, name)} />
              <MenuSeparator />
              <MenuItem icon={List} onSelect={() => setListing(true)}>{t('Todos os terminais')}</MenuItem>
              <MenuItem icon={Keyboard} onSelect={showShortcuts}>{t('Atalhos do terminal')}</MenuItem>
            </Menu>
          </>
        ) : (
          <>
            <Button size="sm" icon={List} onClick={() => setListing(true)}>{order.length ? t('Terminal {{index}} de {{total}}', { index: order.indexOf(current ?? '') + 1, total: order.length }) : t('Terminais')}</Button>
            <IconButton icon={Plus} label={t('Novo terminal')} onClick={() => void open()} />
          </>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {!area || !order.length ? empty : wide ? (
          <Suspense fallback={<div className="p-4"><Skeletons /></div>}>
            <Dock key={area.id} ref={dock} area={area} pc={pc} device={device} machine={machine.name} terms={byId} deploy={targets.deploy} onOpen={where => void open(first, undefined, where)} onClose={id => void all.close(id)} onRename={id => void all.rename(id)} onShortcut={shortcut}
              onChange={(grid, terminals) => update(now => areaOf(now, terminals[0] ?? '')?.id === area.id || !terminals.length ? setGrid(now, area.id, grid, terminals) : now)} />
          </Suspense>
        ) : (
          <div className="flex h-full min-h-0 flex-col">
            <div className={cn('grid min-h-0 flex-1', pair.length > 1 && !typing ? 'grid-cols-2 divide-x' : 'grid-cols-1')}>
              {pair.filter(id => !typing || id === front).map(id => <Screen key={id} id={id} pc={pc} device={device} machine={machine.name} keys={id === front && bar} onClosed={closed} onShortcut={shortcut} onFocus={() => setFocused(id)} />)}
            </div>
            <div ref={setBar} className="shrink-0" />
          </div>
        )}
      </div>
      {list}
    </>
  )
}

/** Os terminais de uma máquina em tela cheia: áreas no topo e, em cada área, divisões com abas. No celular, um por vez. */
export default function TerminalPage() {
  const t = useT()
  const { pc = '' } = useParams()
  const device = useDevice(pc)
  const machine = useMachine(pc)
  const online = machine.state === 'online'
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]"><IconButton icon={ArrowLeft} label={t('Voltar')} data-back="" onClick={() => goBack(machinePath(pc))} /><div className="@container min-w-0 flex-1"><h1 className="truncate text-base">{t('Terminal')}</h1><Origin pc={pc} /></div><NewButton /></header>
      <div className="flex min-h-0 flex-1 flex-col">{/* O OTG até a 0.3.1 só abre terminal na pasta de um projeto ou de uma conversa. */}
        {device && online && machine.outdated ? <Problem error={null} pc={pc} /> : device && online && machine.can.includes('terminal.open') ? <Terminals pc={pc} device={device} machine={machine} />
        : <Empty icon={Unplug} title={online ? t('Seu acesso não inclui o terminal desta máquina') : isAsleep(machine) ? t('Máquina parada') : t('Máquina sem conexão')}>{online ? t('Peça a um administrador.') : t('O terminal volta quando ela conectar.')}</Empty>}</div>
    </div>
  )
}
