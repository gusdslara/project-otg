import 'dockview-react/dist/styles/dockview.css'
import './terminal.css'
import { DockviewReact, type DockviewApi, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps, type IDockviewPanelProps } from 'dockview-react'
import { Plus, Rocket, X } from 'lucide-react'
import { createContext, use, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import type { TerminalArea } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { alike, signature, termName, type Term } from './model'
import { Screen, type ScreenHandle, type Shortcut } from './Screen'
import { spoken } from './spoken'

/** Onde entra um terminal aberto aqui: ao lado ou abaixo do que está em uso, como aba da divisão em uso ou como aba de outra. */
export type Side = 'right' | 'below' | 'tab' | { group: string }
export interface DockHandle {
  put(id: string, where: Side): void
  move(delta: 1 | -1): void
  search(): void
  /** O terminal em uso. */
  active(): string | undefined
}
interface Shared {
  pc: string; device: Device; machine: string; terms: Map<string, Term>
  /** Destinos de ssh que são uma máquina de Deploy: a aba leva o foguete. */
  deploy: Set<string>
  onOpen(where: Side): void; onClose(id: string): void; onRename(id: string): void; onShortcut(shortcut: Shortcut): void
  screens: Map<string, ScreenHandle>
}
const Context = createContext<Shared | null>(null)
const theme = { name: 'otg', className: 'dockview-theme-otg' }

function Panel({ api }: IDockviewPanelProps) {
  const shared = use(Context)!
  return <Screen id={api.id} pc={shared.pc} device={shared.device} machine={shared.machine} keys={false} onClosed={() => {}} onShortcut={shared.onShortcut}
    ref={handle => { if (handle) shared.screens.set(api.id, handle); else shared.screens.delete(api.id) }} />
}
function Tab({ api }: IDockviewPanelHeaderProps) {
  const t = useT()
  const shared = use(Context)!
  const [title, setTitle] = useState(api.title ?? '')
  useEffect(() => { const watch = api.onDidTitleChange(event => setTitle(event.title)); return () => watch.dispose() }, [api])
  const target = shared.terms.get(api.id)?.target, remote = target && 'ssh' in target ? target.ssh : undefined
  return (
    // Aba de outra máquina: a borda de cima na cor de destaque, e o foguete quando ela é de Deploy.
    <div className={'flex h-full min-w-0 items-center gap-1.5 pl-3 pr-1 ' + (remote ? 'border-t-2 border-t-accent' : '')} data-remote={remote} onDoubleClick={() => shared.onRename(api.id)}>
      {remote && shared.deploy.has(remote) ? <Rocket aria-hidden className="size-3.5 shrink-0 text-accent" /> : null}
      <span className="max-w-48 truncate font-mono text-xs">{title}</span>
      <button type="button" className="grid size-6 shrink-0 place-items-center rounded-md text-muted hocus:bg-surface-2 hocus:text-ink pointer-coarse:size-9" aria-label={t('Encerrar {{name}}', { name: title })} title={t('Encerrar {{name}}', { name: title })}
        onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); shared.onClose(api.id) }}><X aria-hidden className="size-3.5" /></button>
    </div>
  )
}
function Actions({ group }: IDockviewHeaderActionsProps) {
  const t = useT()
  const shared = use(Context)!
  return <button type="button" className="mx-1 grid size-7 place-items-center self-center rounded-md text-muted hocus:bg-surface-2 hocus:text-ink pointer-coarse:size-10" aria-label={t('Novo terminal nesta divisão')} title={t('Novo terminal nesta divisão')} onClick={() => shared.onOpen({ group: group.id })}><Plus aria-hidden className="size-4" /></button>
}
const components = { terminal: Panel }

interface Props extends Omit<Shared, 'screens'> {
  area: TerminalArea
  /** O desenho das divisões e a ordem das abas, a cada mudança feita nesta tela. O que veio de outro aparelho não passa por aqui. */
  onChange(grid: unknown, terminals: string[]): void
  ref?: Ref<DockHandle>
}

/** As divisões de uma área, cada uma com as suas abas. Só a área em uso fica montada. */
export default function Dock({ area, onChange, ref, ...rest }: Props) {
  const t = useT()
  const [api, setApi] = useState<DockviewApi>()
  const [screens] = useState(() => new Map<string, ScreenHandle>())
  /** shown: o desenho que está na tela; taken: o último que chegou de fora; places: onde entram os terminais abertos aqui. */
  const now = useRef({ shown: '', taken: '', loading: false, places: new Map<string, Side>(), onChange })
  useEffect(() => { now.current.onChange = onChange })
  const shared: Shared = { ...rest, screens }
  const name = (id: string) => termName(rest.terms.get(id), t('terminal'))

  useImperativeHandle(ref, () => ({
    put: (id, where) => { now.current.places.set(id, where) },
    search: () => { const id = api?.activePanel?.id; if (id) screens.get(id)?.search() },
    active: () => api?.activePanel?.id,
    move: delta => {
      if (!api?.panels.length) return
      const all = api.groups.flatMap(group => group.panels), at = all.findIndex(panel => panel.id === api.activePanel?.id), to = all[(at + delta + all.length) % all.length]
      to?.api.setActive(); if (to) screens.get(to.id)?.focus()
    },
  }), [api, screens])

  // O que foi gravado entra quando a tela ainda não o mostra: ao abrir, ao trocar de área e quando outro aparelho mudou as divisões.
  const wanted = area.grid ? signature(area.grid) : ''
  useEffect(() => {
    if (!api) return
    const state = now.current, news = wanted !== state.taken
    state.taken = wanted
    if (area.grid && news && !alike(wanted, state.shown)) {
      state.loading = true
      // Os terminais que já estavam na tela continuam os mesmos: só mudam de lugar.
      try { api.fromJSON(area.grid as Parameters<DockviewApi['fromJSON']>[0], { reuseExistingPanels: true }) } catch { api.clear() } finally { state.loading = false }
    }
    let own = false
    const open = new Set(area.terminals)
    for (const panel of [...api.panels]) if (!open.has(panel.id)) panel.api.close()
    for (const id of area.terminals) {
      const panel = api.getPanel(id)
      if (panel) { if (panel.title !== name(id)) panel.api.setTitle(name(id)); continue }
      const where = state.places.get(id), active = api.activePanel
      if (where) { own = true; state.places.delete(id) }
      const added = api.addPanel({ id, component: 'terminal', title: name(id), ...(typeof where === 'object' && api.getGroup(where.group) ? { position: { referenceGroup: where.group } }
        : (where === 'right' || where === 'below') && active ? { position: { referencePanel: active.id, direction: where } } : active ? { position: { referenceGroup: active.group } } : {}) })
      added.api.setActive()
    }
    const grid = api.toJSON()
    state.shown = signature(grid)
    // Só o que foi aberto aqui muda o que está gravado: duas telas ajustando o mesmo aviso gravariam uma por cima da outra.
    if (own) state.onChange(grid, api.panels.map(panel => panel.id))
  })
  useEffect(() => {
    if (!api) return
    const watch = api.onDidLayoutChange(() => {
      const state = now.current
      if (state.loading) return
      const grid = api.toJSON(), drawn = signature(grid)
      if (alike(drawn, state.shown)) return
      state.shown = drawn
      state.onChange(grid, api.panels.map(panel => panel.id))
    })
    return () => watch.dispose()
  }, [api])

  return (
    <Context value={shared}>
      <DockviewReact className="h-full" theme={theme} messages={spoken} components={components} defaultTabComponent={Tab} rightHeaderActionsComponent={Actions} disableFloatingGroups
        getTabContextMenuItems={({ panel, group }) => [
          { label: t('Renomear'), action: () => rest.onRename(panel.id) },
          { label: t('Aumentar a divisão'), action: () => group.api.setSize({ width: group.api.width + 120, height: group.api.height + 80 }) },
          { label: t('Diminuir a divisão'), action: () => group.api.setSize({ width: Math.max(160, group.api.width - 120), height: Math.max(100, group.api.height - 80) }) },
          'separator',
          { label: t('Encerrar'), action: () => rest.onClose(panel.id) },
        ]}
        onReady={event => setApi(event.api)} />
    </Context>
  )
}
