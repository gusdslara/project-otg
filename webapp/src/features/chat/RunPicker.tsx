import { useQueryClient } from '@tanstack/react-query'
import { Ban, Check, ChevronDown, Download, LoaderCircle, LogIn, RotateCw } from 'lucide-react'
import { RadioGroup } from 'radix-ui'
import { useId, useState, type ReactNode } from 'react'
import { Brand } from '@/components/Brand'
import { Hint, Skeletons, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Popover } from '@/components/ui/menu'
import { attempt } from '@/features/shell/feedback'
import { useMedia } from '@/features/shell/media'
import { agentNames, effortLabel, modelLabel, modes, modesFor, type AgentChoice } from '@/lib/agents'
import { problemOf, request } from '@/lib/api'
import type { HostReply } from '@/lib/contract'
import { compact } from '@/lib/format'
import { heard } from '@/lib/heard'
import { tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import type { AgentInfo, Choice, Mode } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useDevice } from '@/live/hooks'
import { keys } from '@/live/live'
import { effortsOf, fitEffort, nameOf, type Pick, type Run } from './model'

const short = (agent: AgentInfo) => agentNames[agent.id] ?? agent.name
const effortSpan = (list: Choice[]) => list.length > 1 ? tr('esforço de {{from}} a {{to}}', { from: list[0]!.label, to: list.at(-1)!.label }) : list.length ? tr('esforço {{name}}', { name: list[0]!.label }) : tr('sem ajuste de esforço')
const chip = 'flex min-h-8 min-w-11 select-none items-center justify-center rounded-lg border px-2.5 text-xs hover:bg-surface-2 data-[state=checked]:border-accent data-[state=checked]:bg-accent-soft data-[state=checked]:font-medium data-[state=checked]:text-accent pointer-coarse:min-h-11'
const line = 'flex min-h-9 w-full select-none items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:-outline-offset-2 data-[state=checked]:bg-accent-soft data-[state=checked]:font-medium data-[state=checked]:text-accent pointer-coarse:min-h-11'
const heading = 'px-2.5 text-xs font-medium text-muted'

/** O nome sem a família, para onde não cabe inteiro: o logo ao lado já diz de quem é. */
function Name({ label }: { label: string }) {
  const family = /^(?:GPT-|Gemini |Claude )(?=\S)/i.exec(label)?.[0] ?? ''
  return <>{family ? <span className="@max-[20.5rem]/row:hidden">{family}</span> : null}{label.slice(family.length)}</>
}

/** Pede à máquina que pergunte de novo ao agente quais modelos ele tem, e lê a resposta. */
function useRelist(pc: string | undefined) {
  const device = useDevice(pc), queries = useQueryClient(), [busy, setBusy] = useState(false)
  const ask = async (agent: string) => {
    if (!device || busy) return
    setBusy(true)
    await attempt(async () => {
      try { await request<HostReply['POST agents']>(device, 'agents', { action: 'models', agent }, { patience: 40_000 }) }
      // Uma máquina antiga não conhece o pedido: ler o que ela diz agora é o que dá para fazer.
      catch (error) { if (!['missing', 'outdated'].includes(problemOf(error))) throw error }
      await queries.invalidateQueries({ queryKey: keys.inventory(device.id) })
    })
    setBusy(false)
  }
  return { ask: device ? ask : undefined, busy }
}

/** O que falta na lista de modelos, dito como é: buscando, a de antes ou a conhecida, com o caminho para tentar de novo. */
function ListState({ agent, pc }: { agent: AgentInfo; pc?: string }) {
  const t = useT(), relist = useRelist(pc), { from, asking, at, error } = agent.listing, name = agent.name
  if (relist.busy || (asking && from === 'known')) return <p role="status" className="flex items-center gap-2 px-2.5 py-1 text-xs text-muted"><LoaderCircle className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />{t('Perguntando ao {{name}} quais modelos ele tem…', { name })}</p>
  if (asking || (from !== 'known' && !error)) return null
  return (
    <div role="status" data-tone={from === 'known' ? 'warn' : 'idle'} className="mx-1 grid justify-items-start gap-2 rounded-lg bg-tone-soft px-2.5 py-2 text-xs">
      <p>{from === 'known' ? t('{{name}} ainda não disse quais modelos tem nesta máquina. Estes são os que o OTG conhece.', { name })
        : at ? t('{{name}} não respondeu agora. Esta é a lista dele de {{when}}.', { name, when: when(at) }) : t('{{name}} não respondeu agora. Esta é a última lista dele.', { name })}{error ? <span className="block text-muted">{heard(error)}</span> : null}</p>
      {relist.ask ? <Button size="sm" icon={RotateCw} onClick={() => void relist.ask!(agent.id)}>{t('Tentar de novo')}</Button> : null}
    </div>
  )
}

/** Os modelos de um agente, o esforço do escolhido e, com mode, o modo de permissão. */
function Choices({ agent, run, onRun, pc, loading, existing, free, mode, onMode }: { agent: AgentInfo; run: Run; onRun(pick: Pick): void } & Common) {
  const t = useT(), id = useId(), [more, setMore] = useState(false)
  const { model, effort, base } = run, efforts = effortsOf(agent, model), own = existing && base.model
  const shown = loading ? model ? [model] : [] : run.models.filter(item => more || !item.more || item === base.model || item === model), hidden = loading ? 0 : run.models.length - shown.length
  const pick = (next: string) => { const found = run.models.find(item => item.id === next); if (found) onRun({ model: found.id, effort: free && !effort ? '' : fitEffort(agent, found, effort) }) }
  const facts = (item: Choice) => [
    own && item === base.model ? base.effort || !effortsOf(agent, item).length ? t('em uso nesta conversa') : t('em uso, com esforço não informado') : '',
    item.unlisted && !agent.noModels ? t('não está na lista do agente') : '', item.contextWindow ? t('{{size}} de contexto', { size: compact(item.contextWindow) }) : '', item.efforts ? effortSpan(effortsOf(agent, item)) : '',
  ].filter(Boolean).join(' · ')
  return <>
    {loading ? <p role="status" className="sr-only">{t('Carregando…')}</p> : <ListState agent={agent} pc={pc} />}
    {existing && !base.model ? <Hint className="px-2.5 text-xs">{t('O histórico não diz qual modelo esta conversa usou.')}</Hint> : null}
    <div className="grid gap-1">
      <p id={id + 'm'} className={heading}>{t('Modelo do {{agent}}', { agent: short(agent) })}</p>
      <RadioGroup.Root aria-labelledby={id + 'm'} value={model?.id ?? ''} onValueChange={pick} className="grid gap-0.5">
        {shown.map(item => { const hint = facts(item); return (
          <RadioGroup.Item key={item.id} value={item.id} className={line}>
            <span className="min-w-0 flex-1"><span className="block">{nameOf(item)}</span>{hint ? <span className="block text-xs font-normal text-muted">{hint}</span> : null}</span>{item.id === model?.id ? <Check className="size-4 shrink-0" aria-hidden /> : null}
          </RadioGroup.Item>
        ) })}
      </RadioGroup.Root>
      {loading ? <Skeletons count={2} className="h-9" /> : null}
      {hidden ? <button type="button" className={cn(line, 'text-muted')} onClick={() => setMore(true)}><ChevronDown className="size-4" aria-hidden />{t('Mais {{count}} modelos', { count: hidden })}</button> : null}
    </div>
    {model && efforts.length ? (
      <div className="grid gap-1.5">
        <p id={id + 'e'} className={heading}>{t('Esforço de {{name}}', { name: nameOf(model) })}</p>
        <RadioGroup.Root aria-labelledby={id + 'e'} value={effort || 'agent'} onValueChange={next => onRun({ model: model.id, effort: next === 'agent' ? '' : next })} className="flex flex-wrap gap-1 px-1">
          {free ? <RadioGroup.Item value="agent" className={chip}>{t('Do agente')}</RadioGroup.Item> : null}
          {efforts.map(item => <RadioGroup.Item key={item.id} value={item.id} className={chip}>{item.label}</RadioGroup.Item>)}
        </RadioGroup.Root>
      </div>
    ) : null}
    {mode && onMode ? (
      <div className="grid gap-1 border-t pt-2">
        <p id={id + 'p'} className={heading}>{t('Modo de permissão')}</p>
        <RadioGroup.Root aria-labelledby={id + 'p'} value={mode} onValueChange={next => onMode(next as Mode)} className="grid gap-0.5">
          {modesFor(agent).map(item => <RadioGroup.Item key={item.id} value={item.id} className={line}><span className="min-w-0 flex-1"><span className="block">{t(item.label)}</span><span className="block text-xs font-normal text-muted">{t(item.hint)}</span></span>{item.id === mode ? <Check className="size-4 shrink-0" aria-hidden /> : null}</RadioGroup.Item>)}
        </RadioGroup.Root>
      </div>
    ) : null}
  </>
}

interface Common {
  /** A máquina, para pedir a lista de novo. */
  pc?: string
  /** A máquina ainda não respondeu o que tem. */
  loading?: boolean
  /** Em uma conversa que já existe, o primeiro da lista é o que ela usa. */
  existing?: boolean
  /** O esforço pode ficar vazio: quem decide é o agente, e a tela diz isso. */
  free?: boolean
  /** Com os dois, o modo de permissão entra no mesmo botão: é o que cabe em uma linha no celular. */
  mode?: Mode; onMode?(mode: Mode): void
}
export interface RunPickerProps extends Common {
  agent?: AgentInfo; run?: Run; onRun(pick: Pick): void
  /** Mais de um agente vira abas. O que não pode ser usado continua lá, com o motivo. */
  agents?: AgentChoice[]; onAgent?(id: string): void
  /** Leva a quem resolve: instalar o agente ou entrar na conta. */
  onFix?(agent: AgentInfo): void
  /** Não escolher também vale: text é o que aparece no botão, tab o nome curto da aba, e hint o que isso quer dizer. */
  none?: { text: string; tab: string; hint: string; onPick(): void }
  /** O botão como um campo de formulário, da largura que houver. */
  field?: boolean
  /** Para abrir também por um comando. */
  open?: boolean; onOpen?(open: boolean): void
  note?: ReactNode
}

/**
 * Agente, modelo e esforço em um seletor só. O botão mostra os três; aberto, os agentes são abas no topo, com os modelos e o esforço do
 * escolhido embaixo. É um painel no computador e uma folha de baixo no celular.
 */
export function RunPicker(props: RunPickerProps) {
  const { agent, run, agents = [], onAgent, onFix, none, field, note, mode, onMode, free } = props
  const t = useT(), roomy = useMedia('(min-width: 640px)'), [wide, setWide] = useState(roomy), [own, setOwn] = useState(false), [peek, setPeek] = useState<string>()
  const open = props.open ?? own
  // Aberto, ele fica na forma em que abriu: trocar de folha para painel no meio, ao girar o celular, o fecharia na mão da pessoa.
  if (!open && wide !== roomy) setWide(roomy)
  const turn = (next: boolean) => { setOwn(next); props.onOpen?.(next); if (!next) setPeek(undefined) }
  const several = agents.length > 1, all = mode !== undefined && onMode !== undefined
  // A aba de um agente que não pode ser usado só mostra o motivo: a escolha continua a de antes.
  const tab = peek ?? agent?.id ?? '', seen = agents.find(item => item.agent.id === tab), off = seen && !seen.enabled ? seen : undefined
  const change = (id: string) => {
    if (!id) { setPeek(undefined); none?.onPick(); return }
    if (!agents.find(item => item.agent.id === id)?.enabled) return setPeek(id)
    setPeek(undefined)
    if (id !== agent?.id) onAgent?.(id)
  }

  const { model, effort = '' } = run ?? {}, adjustable = agent ? effortsOf(agent, model).length > 0 : false
  const label = model ? nameOf(model) : t('Não informado'), effortName = !adjustable || !model ? undefined : effort ? effortLabel(effort) : free ? t('esforço do agente') : undefined
  const said = { name: label, effort: effortName, mode: all ? t((modes.find(item => item.id === mode) ?? modes[0]).label) : '' }
  const spoken = all ? effortName ? t('Modelo: {{name}}, esforço {{effort}}, modo {{mode}}', said) : t('Modelo: {{name}}, modo {{mode}}', said)
    : effortName ? !effort ? t('Modelo: {{name}}, esforço do agente', said) : t('Modelo: {{name}}, esforço {{effort}}', said) : t('Modelo: {{name}}', said)
  const name = agent ? several ? t('Agente: {{name}}', { name: agent.name }) + '. ' + spoken : spoken : t('Agente: {{name}}', { name: none?.text ?? t('Não informado') })
  const title = several ? t('Agente, modelo e esforço') : all ? t('Modelo, esforço e modo') : t('Modelo e esforço')
  const words = !model ? t('Modelo não informado') : label
  const trigger = (
    <Button size={field ? undefined : 'sm'} aria-label={name} aria-haspopup="dialog" aria-expanded={open} {...(wide ? {} : { onClick: () => turn(true) })}
      className={field ? 'field flex min-w-0 border-control bg-bg hover:bg-surface-2 items-center justify-start gap-2 text-left font-normal' : cn('min-w-0 max-w-full shrink border-transparent bg-transparent text-muted hover:text-ink pointer-coarse:px-2.5', all && 'gap-1.5 px-1.5 pointer-coarse:px-1.5')}>
      {agent ? <Brand id={agent.id} /> : null}
      {!agent ? <span className="min-w-0 flex-1 truncate">{none?.text}</span>
        // No celular o esforço vai embaixo do nome, para os dois caberem.
        : all ? <span className={cn('grid min-w-0 text-left leading-tight', !several && '@max-[15rem]/row:sr-only')}><span className="truncate">{model ? <Name label={model.resolved && model.id === 'default' ? modelLabel(model.resolved) : label} /> : words}</span>{effortName ? <span className="truncate text-[0.7rem] font-normal">{effortName}</span> : null}</span>
        : <span className={cn('min-w-0 truncate', field && 'flex-1')}>{several ? short(agent) + ' · ' : ''}{words}{effortName ? ' · ' + effortName : ''}</span>}
      {all ? null : <ChevronDown className="size-3.5! shrink-0 opacity-70" aria-hidden />}
    </Button>
  )
  const body = (
    // Os toques daqui são deste painel, e não do que está em volta do botão.
    <div className="grid gap-3" onClick={event => event.stopPropagation()}>
      {several ? <Tabs label={t('Agente')} value={tab} onChange={change} items={[
        ...(none ? [{ id: '', label: none.tab, name: none.text }] : []),
        ...agents.map(item => ({ id: item.agent.id, name: item.enabled ? item.agent.name : t('{{name}} (indisponível)', { name: item.agent.name }),
          label: <>{item.enabled ? <Brand id={item.agent.id} /> : <Ban aria-hidden />}{short(item.agent)}</> })),
      ]} /> : null}
      <div {...(several ? { role: 'tabpanel', 'aria-label': seen?.agent.name ?? none?.text } : {})} className="grid gap-3">
        {off ? <div className="grid justify-items-start gap-2 px-2.5 py-1 text-sm"><p>{off.reason}</p>
          {onFix ? <Button size="sm" icon={off.agent.available ? LogIn : Download} onClick={() => { turn(false); onFix(off.agent) }}>{off.agent.available ? t('Conectar {{name}}', { name: short(off.agent) }) : t('Instalar {{name}}', { name: short(off.agent) })}</Button> : null}</div>
          : agent && run ? <Choices key={agent.id} {...props} agent={agent} run={run} /> : none ? <Hint className="px-2.5 py-1">{none.hint}</Hint> : null}
        {note ? <Hint className="px-2.5 text-xs">{note}</Hint> : null}
      </div>
    </div>
  )
  if (wide) return <Popover open={open} onOpenChange={turn} label={title} className="w-[min(24rem,calc(100vw-1rem))] max-w-none p-2" trigger={trigger}>{body}</Popover>
  return <>{trigger}<Dialog open={open} onClose={() => turn(false)} title={title} footer={<Button variant="primary" className="w-full" onClick={() => turn(false)}>{t('Usar esta escolha')}</Button>}>{body}</Dialog></>
}
