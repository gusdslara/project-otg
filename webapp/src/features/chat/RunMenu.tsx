import { ChevronDown, Hand, ListChecks, PencilLine, ShieldOff, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { effortLabel, modes, modesFor } from '@/lib/agents'
import { useT } from '@/lib/i18n'
import type { AgentInfo, Choice, Mode } from '@/lib/types'
import { cn } from '@/lib/utils'
import { effortsOf, nameOf, type Notice, type Run } from './model'

const pill = 'max-w-full border-transparent bg-transparent text-muted hover:text-ink pointer-coarse:px-2.5'
const Chevron = () => <ChevronDown className="size-3.5! opacity-70" aria-hidden />

const modeIcon = { default: Hand, acceptEdits: PencilLine, plan: ListChecks, auto: Zap, bypassPermissions: ShieldOff }
/** Só os modos que o agente aceita nesta máquina (capabilities.modes). */
const ModeItems = ({ agent, value, onChange }: { agent: AgentInfo; value: Mode; onChange(mode: Mode): void }) => {
  const t = useT()
  return <>{modesFor(agent).map(m => <MenuItem key={m.id} checked={m.id === value} hint={t(m.hint)} onSelect={() => onChange(m.id)}>{t(m.label)}</MenuItem>)}</>
}

/** Acima do campo: o que a troca muda, com o caminho de volta. */
export function RunNotice({ agent, run, notices, onUndo, onNew }: { agent: AgentInfo; run: Run; notices: Notice[]; onUndo(): void; /** Quando a conversa não aceita a troca. */ onNew?(): void }) {
  const t = useT()
  if (!notices.length || !run.model) return null
  const said = (model: Choice | undefined, effort: string) => [model ? nameOf(model) : t('Não informado'), effort && effortsOf(agent, model).length ? effortLabel(effort) : ''].filter(Boolean).join(' · ')
  return (
    <section aria-label={t('Troca de modelo')} role="status" data-tone={notices.some(item => item.warn) ? 'warn' : 'busy'} className="flex items-start gap-2 rounded-xl border border-tone bg-tone-soft py-1.5 pl-3.5 pr-1.5 text-[0.8rem]">
      <div className="min-w-0 flex-1 py-1"><p className="font-medium">{t('De {{from}} para {{to}}', { from: said(run.base.model, run.base.effort), to: said(run.model, run.effort) })}</p>
        <p className="text-muted">{notices.map(item => <span key={item.text} className={cn(item.warn && 'font-medium text-ink')}>{item.text} </span>)}</p></div>
      {onNew && agent.switching === 'none' ? <Button size="sm" variant="tonal" onClick={onNew}>{t('Conversa nova')}</Button> : null}
      <Button size="sm" variant="ghost" onClick={onUndo}>{t('Desfazer')}</Button>
    </section>
  )
}

export function ModeMenu({ agent, value, onChange }: { agent: AgentInfo; value: Mode; onChange(mode: Mode): void }) {
  const t = useT()
  const current = modes.find(m => m.id === value) ?? modes[0]
  const Icon = modeIcon[current.id]
  return (
    <Menu align="start" label={t('Modo de permissão')} trigger={<Button size="sm" className={pill} aria-label={t('Modo: {{name}}', { name: t(current.label) })}><Icon aria-hidden /><span className="truncate">{t(current.label)}</span><Chevron /></Button>}>
      <ModeItems agent={agent} value={value} onChange={onChange} />
    </Menu>
  )
}
