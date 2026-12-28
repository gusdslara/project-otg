import { X } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Badge, Empty, Skeletons, Tabs } from '@/components/ui/basics'
import { IconButton } from '@/components/ui/button'
import { Splitter } from '@/components/ui/split'
import { modelLabel } from '@/lib/agents'
import { liveFor } from '@/features/auth/access'
import { Elapsed } from '@/components/ui/basics'
import { useT } from '@/lib/i18n'
import { saved } from '@/lib/store'
import type { Device, SessionDetail, Subagent } from '@/lib/types'
import { Bot, ListChecks } from 'lucide-react'
import type { panelTabs, PanelTab } from './ChatView'
import { TodoList } from './ToolView'

const GitPanel = lazy(() => import('./GitPanel'))
const FilesPanel = lazy(() => import('./FilesPanel'))
const TerminalPanel = lazy(() => import('./TerminalPanel'))

/** tabs são as que valem para esta conversa: sem git não há Mudanças; sem permissão, não há Terminal. */
export default function SidePanel({ tabs, tab, onTab, onClose, pc, device, data }: { tabs: typeof panelTabs; tab: PanelTab; onTab(tab: PanelTab): void; onClose(): void; pc: string; device: Device; data: SessionDetail }) {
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
              : tab === 'terminal' ? <TerminalPanel pc={pc} device={device} target={target} />
              : tab === 'plan' ? <div className="p-4">{data.todos?.length ? <><p className="mb-3 text-sm text-muted">{t('{{done}} de {{total}} concluídas', { done: data.todos.filter(item => item.state === 'completed').length, total: data.todos.length })}</p><TodoList todos={data.todos} /></> : <Empty icon={ListChecks} title={t('Sem plano ainda')}>{t('A lista de tarefas do agente aparece aqui quando ele cria uma.')}</Empty>}</div>
              : <Subagents items={data.session.subagents ?? []} pc={pc} />}
          </Suspense>
        </div>
      </aside>
    </>
  )
}

const working = new Set(['running', 'busy', 'working', 'em execução', 'active', 'pending'])
function Subagents({ items, pc }: { items: Subagent[]; pc: string }) {
  const t = useT()
  if (!items.length) return <Empty icon={Bot} title={t('Nenhum subagente')}>{t('Quando o agente dividir o trabalho, cada subagente aparece aqui com o seu estado.')}</Empty>
  return <ul className="divide-y px-4">{items.map((item, index) => {
    const state = String(item.status ?? item.state ?? '').toLowerCase()
    const busy = working.has(state), failed = ['error', 'erro', 'failed'].includes(state)
    const text = item.summary ?? item.prompt ?? item.task ?? item.description ?? item.result
    const since = item.startedAt ?? item.since
    return (
      <li key={item.id ?? index} className="grid gap-1 py-3">
        <div className="flex flex-wrap items-center gap-2"><strong className="font-medium">{item.role ?? item.name ?? item.type ?? t('Subagente')}</strong>{item.model ? <Badge>{modelLabel(item.model)}</Badge> : null}
          <span className="ml-auto flex items-center gap-2">{busy && since ? <Elapsed since={since} skew={liveFor(pc)?.skew} /> : null}<Badge tone={busy ? 'busy' : failed ? 'error' : 'done'}>{busy ? t('Trabalhando') : failed ? t('Falhou') : t('Concluído')}</Badge></span></div>
        {text ? <p className="whitespace-pre-wrap text-sm text-muted">{text}</p> : null}
      </li>
    )
  })}</ul>
}
