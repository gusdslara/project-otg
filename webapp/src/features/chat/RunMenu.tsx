import { Check, ChevronDown, Download, Hand, ListChecks, LogIn, PencilLine, ShieldOff, Zap } from 'lucide-react'
import { DropdownMenu as Radix } from 'radix-ui'
import { useState } from 'react'
import { Brand } from '@/components/Brand'
import { Button } from '@/components/ui/button'
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui/menu'
import { agentChoice, agentNames, effortLabel, modelLabel, modes, modesFor } from '@/lib/agents'
import { compact } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import type { AgentInfo, Choice, Mode } from '@/lib/types'
import { cn } from '@/lib/utils'
import { effortsOf, fitEffort, nameOf, type Notice, type Pick, type Run } from './model'

const pill = 'max-w-full border-transparent bg-transparent text-muted hover:text-ink pointer-coarse:px-2.5'
const Chevron = () => <ChevronDown className="size-3.5! opacity-70" aria-hidden />

/**
 * O agente da conversa nova, com o logo. O que não pode ser usado aparece desligado, com o motivo; com onFix, o menu também
 * oferece o que resolve (instalar ou entrar na conta). small: só o logo, onde a linha é estreita.
 */
export function AgentMenu({ agents, value, onChange, onFix, small }: { agents: AgentInfo[]; value: string; onChange(id: string): void; onFix?(agent: AgentInfo): void; small?: boolean }) {
  const t = useT()
  const name = agents.find(a => a.id === value)?.name ?? value
  const choices = agents.map(agentChoice), stopped = onFix ? choices.filter(choice => !choice.enabled) : []
  return (
    <Menu align="start" label={t('Agente')} trigger={<Button size="sm" className={cn(pill, 'shrink-0')} aria-label={t('Agente: {{name}}', { name })}><Brand id={value} />{small ? null : name}<Chevron /></Button>}>
      {choices.map(({ agent: a, enabled, reason }) => <MenuItem key={a.id} checked={a.id === value} disabled={!enabled} hint={enabled ? (a.version ? 'v' + a.version.replace(/^v/i, '') : undefined) : reason} onSelect={() => onChange(a.id)}><span className="flex items-center gap-2"><Brand id={a.id} />{a.name}</span></MenuItem>)}
      {stopped.length ? <><MenuSeparator />{stopped.map(({ agent: a }) => <MenuItem key={a.id} icon={a.available ? LogIn : Download} onSelect={() => onFix!(a)}>{a.available ? t('Conectar {{name}}', { name: agentNames[a.id] ?? a.name }) : t('Instalar {{name}}', { name: agentNames[a.id] ?? a.name })}</MenuItem>)}</> : null}
    </Menu>
  )
}

const modeIcon = { default: Hand, acceptEdits: PencilLine, plan: ListChecks, auto: Zap, bypassPermissions: ShieldOff }
/** Só os modos que o agente aceita nesta máquina (capabilities.modes). */
const ModeItems = ({ agent, value, onChange }: { agent: AgentInfo; value: Mode; onChange(mode: Mode): void }) => {
  const t = useT()
  return <>{modesFor(agent).map(m => <MenuItem key={m.id} checked={m.id === value} hint={t(m.hint)} onSelect={() => onChange(m.id)}>{t(m.label)}</MenuItem>)}</>
}

const effortSpan = (list: Choice[]) => list.length > 1 ? tr('esforço de {{from}} a {{to}}', { from: list[0]!.label, to: list.at(-1)!.label }) : list.length ? tr('esforço {{name}}', { name: list[0]!.label }) : tr('sem ajuste de esforço')
const chip = 'flex min-h-8 min-w-11 cursor-default select-none items-center justify-center rounded-lg border px-2 text-xs data-[highlighted]:bg-surface-2 data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft data-[state=checked]:font-medium data-[state=checked]:text-accent pointer-coarse:min-h-11'

/** Um modelo e, dentro dele, os esforços que ele aceita. */
function ModelItem({ agent, model, checked, effort, used, free, onChange }: { agent: AgentInfo; model: Choice; checked: boolean; effort: string; used?: string; free?: boolean; onChange(pick: Pick): void }) {
  const t = useT()
  const efforts = effortsOf(agent, model), name = nameOf(model)
  const hint = [used, model.unlisted && !agent.noModels ? t('não está na lista do agente') : '', model.contextWindow ? t('{{size}} de contexto', { size: compact(model.contextWindow) }) : '', model.efforts ? effortSpan(efforts) : ''].filter(Boolean).join(' · ')
  return (
    <Radix.Group aria-label={name}>
      {/* Escolher o modelo deixa o menu aberto, com os esforços dele à mostra. */}
      <Radix.CheckboxItem checked={checked} className="flex min-h-9 cursor-default select-none items-center rounded-lg px-2.5 py-1.5 text-sm data-[highlighted]:bg-surface-2 data-[state=checked]:font-medium data-[state=checked]:text-accent pointer-coarse:min-h-11"
        onSelect={event => { if (efforts.length) event.preventDefault(); if (!checked) onChange({ model: model.id, effort: free && !effort ? '' : fitEffort(agent, model, effort) }) }}>
        <span className="min-w-0 flex-1"><span className="block">{name}</span>{hint ? <span className="block text-xs font-normal text-muted">{hint}</span> : null}</span>{checked ? <Check className="size-4 shrink-0" aria-hidden /> : null}
      </Radix.CheckboxItem>
      {checked && efforts.length ? <Radix.Group aria-label={t('Esforço de {{name}}', { name })} className="flex flex-wrap items-center gap-1 px-2.5 pb-2 pt-0.5">
        <span className="mr-1 text-xs text-muted" aria-hidden>{t('Esforço')}</span>
        {free ? <Radix.CheckboxItem checked={!effort} className={chip} onSelect={() => onChange({ model: model.id, effort: '' })}>{t('Do agente')}</Radix.CheckboxItem> : null}
        {efforts.map(item => <Radix.CheckboxItem key={item.id} checked={item.id === effort} className={chip} onSelect={() => onChange({ model: model.id, effort: item.id })}>{item.label}</Radix.CheckboxItem>)}
      </Radix.Group> : null}
    </Radix.Group>
  )
}

/** O nome sem a família, para onde não cabe inteiro: o logo ao lado já diz de quem é. */
function Name({ label }: { label: string }) {
  const family = /^(?:GPT-|Gemini |Claude )(?=\S)/i.exec(label)?.[0] ?? ''
  return <>{family ? <span className="@max-[20.5rem]/row:hidden">{family}</span> : null}{label.slice(family.length)}</>
}

/**
 * Modelo e esforço em um seletor só: o esforço fica dentro do modelo escolhido. Com mode, o modo de permissão entra no mesmo botão: é o
 * que cabe em uma linha no celular.
 */
export function RunMenu({ open, onOpen, agent, run, onChange, note, mode, onMode, plain, existing, free }: { /** Para abrir também por um comando. */ open?: boolean; onOpen?(open: boolean): void; agent: AgentInfo; run: Run; onChange(pick: Pick): void; note?: string; mode?: Mode; onMode?(mode: Mode): void; /** Sem logo: ao lado já há o botão do agente. */ plain?: boolean; /** Em uma conversa que já existe, o primeiro da lista é o que ela usa. */ existing?: boolean; /** O esforço pode ficar vazio: quem decide é o agente, e a tela diz isso. */ free?: boolean }) {
  const t = useT()
  const [more, setMore] = useState(false)
  const { model, effort, base } = run
  const label = model ? nameOf(model) : t('Não informado')
  const adjustable = effortsOf(agent, model).length > 0
  const effortName = !adjustable || !model ? undefined : effort ? effortLabel(effort) : free ? t('esforço do agente') : undefined
  const all = mode !== undefined && onMode !== undefined
  const modeName = all ? t((modes.find(m => m.id === mode) ?? modes[0]).label) : ''
  const said = { name: label, effort: effortName, mode: modeName }
  const own = existing && base.model
  const shown = run.models.filter(item => more || !item.more || item === base.model || item === model), hidden = run.models.length - shown.length
  const item = (choice: Choice) => <ModelItem key={choice.id} agent={agent} model={choice} checked={choice.id === model?.id} effort={effort} free={free} onChange={onChange} used={own && choice === base.model ? base.effort || !effortsOf(agent, choice).length ? t('em uso nesta conversa') : t('em uso, com esforço não informado') : undefined} />
  return (
    <Menu open={open} onOpenChange={onOpen} align="start" label={all ? t('Modelo, esforço e modo') : t('Modelo e esforço')} trigger={
      <Button size="sm" className={cn(pill, 'min-w-0 shrink', all && 'gap-1.5 px-1.5 pointer-coarse:px-1.5')} aria-label={all ? effortName ? t('Modelo: {{name}}, esforço {{effort}}, modo {{mode}}', said) : t('Modelo: {{name}}, modo {{mode}}', said) : effortName ? !effort ? t('Modelo: {{name}}, esforço do agente', said) : t('Modelo: {{name}}, esforço {{effort}}', said) : t('Modelo: {{name}}', said)}>
        {plain ? null : <Brand id={agent.id} />}{/* No celular o esforço vai embaixo do nome, para os dois caberem. */}
        <span className={cn('min-w-0', all ? 'grid text-left leading-tight' : 'truncate', all && !plain && '@max-[15rem]/row:sr-only')}><span className={cn(all && 'truncate')}>{!model ? t('Modelo não informado') : all ? <Name label={model.resolved && model.id === 'default' ? modelLabel(model.resolved) : label} /> : label}</span>{effortName ? all ? <span className="truncate text-[0.7rem] font-normal">{effortName}</span> : ' · ' + effortName : null}</span>{all ? null : <Chevron />}
      </Button>}>
      <MenuLabel><span className="flex items-center gap-1.5"><Brand id={agent.id} />{t('Modelo do {{agent}}', { agent: agentNames[agent.id] ?? agent.name })}</span></MenuLabel>
      {existing && !base.model ? <MenuLabel>{t('O histórico não diz qual modelo esta conversa usou.')}</MenuLabel> : null}
      {shown.map(item)}
      {hidden ? <Radix.Item className="flex min-h-9 cursor-default select-none items-center gap-2 rounded-lg px-2.5 text-sm text-muted data-[highlighted]:bg-surface-2 pointer-coarse:min-h-11" onSelect={event => { event.preventDefault(); setMore(true) }}><ChevronDown className="size-4" aria-hidden />{t('Mais {{count}} modelos', { count: hidden })}</Radix.Item> : null}
      {agent.noModels ? <MenuLabel><span className="block max-w-64">{existing || free ? t('{{name}} não informou quais modelos tem nesta máquina. O modelo mostrado continua valendo.', { name: agent.name }) : t('{{name}} não informou quais modelos tem nesta máquina. Vale o padrão dele.', { name: agent.name })}</span></MenuLabel> : null}
      {all ? <><MenuSeparator /><MenuLabel>{t('Modo de permissão')}</MenuLabel><ModeItems agent={agent} value={mode} onChange={onMode} /></> : null}
      {note ? <MenuLabel>{note}</MenuLabel> : null}
    </Menu>
  )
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
