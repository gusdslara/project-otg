import { X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Empty, Skeletons, Tabs } from '@/components/ui/basics'
import { IconButton } from '@/components/ui/button'
import { Splitter } from '@/components/ui/split'
import { useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { Device, SessionDetail } from '@/lib/types'
import { ListChecks } from 'lucide-react'
import { Agents, type AgentPick } from './Agents'
import type { panelTabs, PanelTab } from './ChatView'
import { TodoList } from './ToolView'

const GitPanel = lazy(() => import('./GitPanel'))
const FilesPanel = lazy(() => import('./FilesPanel'))
const ArtifactsPanel = lazy(() => import('./ArtifactsPanel'))
const TerminalPanel = lazy(() => import('./TerminalPanel'))

/** tabs são as que valem para esta conversa: sem git não há Mudanças; sem permissão, não há Terminal. */
export default function SidePanel({ tabs, tab, onTab, onClose, pc, device, data, agents, terminal }: { /** O terminal foi pedido por um botão, e abre sozinho. */ terminal: { direct: boolean; onDirect(): void }; agents: { pick: AgentPick; onPick(pick: AgentPick): void; onAsk?(): void }; tabs: typeof panelTabs; tab: PanelTab; onTab(tab: PanelTab): void; onClose(): void; pc: string; device: Device; data: SessionDetail }) {
  const t = useT()
  const [width, setWidth] = useState(() => Number(saved.get('otg-panel')) || 440)
  const target = { session: data.session.id }
  // Na tela estreita o painel cobre a conversa inteira (position: absolute) e se comporta como uma camada:
  // recebe o foco de quem ficou por baixo e fecha com o Esc. Ao lado da conversa, é só mais uma região da página.
  const aside = useRef<HTMLElement>(null)
  useEffect(() => {
    const covering = () => aside.current !== null && getComputedStyle(aside.current).position === 'absolute'
    if (covering() && !document.activeElement?.checkVisibility?.({ visibilityProperty: true })) aside.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus()
    // Quem trata o Esc antes (menu, diálogo, sugestão do campo, terminal) marca ou segura o evento, e o painel fica.
    const listen = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented && covering()) onClose() }
    document.addEventListener('keydown', listen)
    return () => document.removeEventListener('keydown', listen)
  }, [onClose])
  return (
    <>
      <div className="hidden @3xl:contents"><Splitter label={t('Largura do painel')} value={width} min={300} max={760} invert onChange={value => { setWidth(value); saved.set('otg-panel', String(value)) }} /></div>
      <aside ref={aside} aria-label={t('Lateral da conversa')} className="absolute inset-0 z-20 flex w-full! min-w-0 flex-col bg-bg @3xl:static @3xl:w-(--panel)! @3xl:max-w-[60%] @3xl:shrink-0" style={{ '--panel': width + 'px' } as React.CSSProperties}>
        <div className="flex items-center gap-1 border-b p-1.5">
          <Tabs label={t('Painel')} className="min-w-0 flex-1 bg-transparent" value={tab} onChange={onTab} items={tabs.map(({ id, label, icon: Icon }) => ({ id, name: t(label), label: <><Icon aria-hidden />{id === tab ? t(label) : null}</> }))} />
          <IconButton data-back icon={X} label={t('Fechar painel')} onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" role="tabpanel" aria-label={t(tabs.find(item => item.id === tab)?.label ?? '')}>
          <Suspense fallback={<div className="p-4"><Skeletons /></div>}>
            {tab === 'changes' ? <GitPanel device={device} target={target} busy={data.running} />
              : tab === 'files' ? <FilesPanel device={device} target={target} root={data.cwd ?? data.session.cwd} />
              : tab === 'made' ? <ArtifactsPanel pc={pc} device={device} session={data.session.id} running={data.running} />
              : tab === 'terminal' ? <TerminalPanel pc={pc} device={device} target={target} {...terminal} />
              : tab === 'plan' ? <div className="p-4">{data.todos?.length ? <><p className="mb-3 text-sm text-muted">{t('{{done}} de {{total}} concluídas', { done: data.todos.filter(item => item.state === 'completed').length, total: data.todos.length })}</p><TodoList todos={data.todos} /></> : <Empty icon={ListChecks} title={t('Sem plano ainda')}>{t('A lista de tarefas do agente aparece aqui quando ele cria uma.')}</Empty>}</div>
              : <Agents pc={pc} device={device} session={data.session.id} running={data.running} known={data.session.subagents ?? []} {...agents} />}
          </Suspense>
        </div>
      </aside>
    </>
  )
}
