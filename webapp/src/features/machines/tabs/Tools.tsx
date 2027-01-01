import { ArrowRight, ArrowUpCircle, ChevronRight, CircleAlert, CircleCheck, Lock, Wrench } from 'lucide-react'
import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Plate } from '@/components/Brand'
import { Empty, Hint, Input } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { runOp } from '@/features/ops/run'
import { sheetLink } from '@/features/shell/sheets'
import { pickUpdates } from '@/features/tools/PickUpdates'
import { Away, Reach } from '@/features/tools/Reach'
import { canUpdate, forMe, fromText, GROUPS, isOld, isShown, keyText, lapsed, needsLogin, plain, serversText, useElsewhere, type Elsewhere } from '@/features/tools/tools'
import type { Tool } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { useTools } from '@/live/reads'
import type { MachineTabProps } from '../MachinesPage'
import { Trouble, Waiting } from '../state'
import { opsLock } from '../UnitRow'

/** As colunas só existem com largura; estreito, a mesma linha empilha nome, versão, conta e quem usa. */
const columns = '@min-[60rem]/page:grid-cols-[2rem_minmax(8rem,1fr)_minmax(9rem,1.1fr)_minmax(9rem,1.1fr)_minmax(8rem,1.2fr)_minmax(8rem,1fr)_7.5rem]'
const cell = 'col-start-2 min-w-0 @min-[60rem]/page:col-start-auto'

/** O que está instalado, por grupo: versão, a mais nova, de onde veio, a conta e quem usa. Tocar abre a ferramenta. */
export default function ToolsTab({ machine }: MachineTabProps) {
  const t = useT()
  const tools = useTools(machine.id)
  const elsewhere = useElsewhere(machine.id)
  const [search, setSearch] = useState('')
  if (machine.state !== 'online' || machine.outdated) return <Away machine={machine} icon={Wrench} title={t('Linguagens, bancos e agentes desta máquina')} />
  if (tools.error) return <Trouble error={tools.error} pc={machine.id} what={t('Não deu para ler as ferramentas.')} retry={tools.refetch} />
  if (!tools.data) return <Waiting count={6} />
  const items = tools.data.items.map(tool => forMe(tool, machine))
  if (!items.length) return <Empty icon={Wrench} title={t('A máquina ainda não informou as ferramentas.')} action={<Button onClick={() => void tools.refetch()}>{t('Tentar de novo')}</Button>} />
  const term = plain(search.trim()), lock = opsLock(machine)
  const found = items.filter(tool => !term || plain(tool.name + ' ' + tool.id).includes(term))
  const shown = found.filter(tool => term || isShown(tool)), others = term ? [] : found.filter(tool => !isShown(tool))
  const old = items.filter(canUpdate)
  const update = async () => { const ids = await pickUpdates(machine.id, old); if (ids?.length) await runOp(machine, 'tool.update', { tools: ids }) }
  const list = (tools: Tool[]) => <ul className="divide-y border-y">{tools.map(tool => <ToolRow key={tool.id} tool={tool} machine={machine} others={elsewhere(tool.id)} lock={lock} />)}</ul>
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" className="min-w-0 flex-1 basis-48 sm:max-w-80" aria-label={t('Buscar ferramenta')} placeholder={t('Buscar ferramenta')} value={search} onChange={event => setSearch(event.target.value)} />
        {old.length ? <Button variant="tonal" icon={ArrowUpCircle} disabled={Boolean(lock)} title={lock} className="ml-auto" onClick={() => void update()}>{t('Atualizar {{count}}', { count: old.length })}</Button> : null}
      </div>
      <Reach machine={machine} needs="tools.manage" />
      {shown.length ? null : <Hint>{t('Nenhuma ferramenta com "{{term}}".', { term: search.trim() })}</Hint>}
      {GROUPS.map((group, index) => { const tools = shown.filter(tool => tool.group === group.id); return tools.length ? (
        <section key={group.id} className="grid gap-2" aria-label={t(group.label)}>
          <div className={cn('grid items-end gap-x-4', columns)}><h2 className="col-span-2">{t(group.label)}</h2>
            {index ? null : [t('Aqui'), t('Conta'), t('Quem usa'), t('Outras máquinas')].map(name => <span key={name} aria-hidden className="hidden text-xs text-muted @min-[60rem]/page:block">{name}</span>)}</div>
          {list(tools)}
        </section>
      ) : null })}
      {others.length ? <details className="group"><summary className="flex min-h-11 items-center gap-2 text-sm font-medium"><ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" aria-hidden />{t('Instalar outra')}<span className="font-normal text-muted">{others.slice(0, 3).map(tool => tool.name).join(', ')}{others.length > 3 ? '…' : ''}</span></summary>{list(others)}</details> : null}
    </div>
  )
}

/** Uma ferramenta em uma linha, com no máximo um botão: o próximo passo dela. */
function ToolRow({ tool, machine, others, lock }: { tool: Tool; machine: MachineView; others: Elsewhere[]; lock?: string }) {
  const t = useT()
  const location = useLocation()
  const sheet = sheetLink(location, 'ferramenta', machine.id + '/' + tool.id)
  const news = isOld(tool), sign = needsLogin(tool)
  const there = others.filter(item => item.tool.installed)
  const missing = !tool.installed && tool.usedBy.length > 0
  const run = (op: 'tool.install' | 'tool.update', params: Record<string, unknown>) => void runOp(machine, op, params)
  const action = !tool.installed ? tool.actions.includes('tool.install') ? <Button size="sm" variant={missing ? 'tonal' : 'outline'} disabled={Boolean(lock)} title={lock} onClick={() => run('tool.install', { tool: tool.id })}>{t('Instalar')}</Button> : null
    : sign && tool.actions.includes('agent.connect') ? <Link {...sheet} className="relative z-1 inline-flex min-h-8 items-center rounded-lg bg-accent-soft px-2.5 text-[0.82rem] font-medium text-accent-deep hover:bg-accent/22 pointer-coarse:min-h-11 pointer-coarse:px-3">{t('Conectar')}</Link>
    : canUpdate(tool) ? <Button size="sm" disabled={Boolean(lock)} title={lock} onClick={() => run('tool.update', { tools: [tool.id] })}>{t('Atualizar')}</Button> : null
  return (
    <li data-tool={tool.id} className={cn('relative grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-2.5 transition-colors hover:bg-surface-2/50', columns)}>
      <Plate id={tool.id} name={tool.name} />
      <Link {...sheet} className="min-w-0 font-medium after:absolute after:inset-0">{tool.name}</Link>
      <p className={cn(cell, 'text-[0.8rem] text-muted')}>{tool.installed
        ? <><span className="inline-flex flex-wrap items-center gap-x-1.5"><span className={cn('font-mono', news ? '' : 'text-ink')}>{tool.version ?? t('versão desconhecida')}</span>{news ? <><ArrowRight className="size-3" role="img" aria-label={t('a mais nova é')} /><span className="font-mono text-accent">{tool.latest}</span></> : null}</span>{tool.from ? ' · ' + fromText(tool.from) : ''}{(tool.versions?.length ?? 0) > 1 ? ' · ' + t('{{count}} versões', { count: tool.versions!.length }) : ''}</>
        : missing ? <span className="text-warn">{t('falta instalar')}</span> : t('não instalada')}</p>
      <p className={cn(cell, 'text-[0.8rem]', 'empty:hidden @min-[60rem]/page:empty:block')}>{tool.login && tool.installed
        ? <span className="flex min-w-0 items-center gap-1.5">{sign || lapsed(tool.login) ? <CircleAlert className="size-3.5 shrink-0 text-warn" aria-hidden /> : <CircleCheck className="size-3.5 shrink-0 text-accent" aria-hidden />}<span className="min-w-0 truncate">{[serversText(tool.login), keyText(tool.login)].filter(Boolean).join(' · ')}</span></span> : null}</p>
      <p className={cn(cell, 'truncate text-[0.8rem] text-muted empty:hidden @min-[60rem]/page:empty:block')}>{tool.usedBy.length ? <><span className="@min-[60rem]/page:hidden">{t('Usada por')} </span>{tool.usedBy.join(', ')}</> : null}</p>
      <p className={cn(cell, 'hidden truncate text-[0.8rem] text-muted @min-[60rem]/page:block')}>{there.map(({ machine, tool }) => machine.name + ' ' + (tool.version ?? '')).join(', ')}</p>
      <div className="relative z-1 col-start-3 row-span-2 row-start-1 flex justify-end empty:hidden @min-[60rem]/page:col-start-7 @min-[60rem]/page:row-span-1">{action ?? (tool.locked && !tool.actions.length ? <Lock className="mr-2 size-3.5 text-muted" role="img" aria-label={tr(tool.locked)} /> : null)}</div>
    </li>
  )
}
