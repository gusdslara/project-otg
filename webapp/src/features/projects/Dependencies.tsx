import { ArrowRight, CircleAlert, CircleCheck, RefreshCw, Sparkles } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Badge, Hint, type Tone } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { offText } from '@/features/cloud/moment'
import { Trouble, Waiting, whyUnknown } from '@/features/machines/state'
import { attempt } from '@/features/shell/feedback'
import { said } from '@/lib/api'
import type { Dependency, Severity } from '@/lib/contract'
import { heard } from '@/lib/heard'
import { msg, useT } from '@/lib/i18n'
import { known } from '@/lib/measures'
import { when } from '@/lib/time'
import { safeUrl } from '@/lib/utils'
import { useMachine, useMachines } from '@/live/machines'
import { askForFix, fixedIn, post, severityName, useProjectDetail, workPlace } from './actions'
import type { ProjectView } from './ProjectRow'

const tones: Record<Severity, Tone> = { low: 'idle', medium: 'idle', high: 'error', critical: 'error' }
const jumps = [{ id: 'major', label: msg('Mudança grande') }, { id: 'minor', label: msg('Mudança média') }, { id: 'patch', label: msg('Só correções') }] as const
const FIRST = 20

/** As dependências de um projeto: as vulneráveis primeiro, depois as atrasadas pelo tamanho do salto, e sempre quando e de onde isso foi lido. */
export function Dependencies({ project }: { project: ProjectView }) {
  const t = useT()
  const pc = project.machine
  const machine = useMachine(pc)
  const { machines } = useMachines()
  const detail = useProjectDetail(pc, project.id)
  const [asking, setAsking] = useState(false)
  const found = detail.data
  if (!found) return detail.error ? <Trouble error={detail.error} pc={pc} what={t('Não deu para ler as dependências.')} retry={() => detail.refetch()} /> : machine.state === 'online' ? <Waiting /> : <Hint>{offText(machine)} {t('As dependências aparecem quando ela voltar.')}</Hint>
  const { dependencies, checks } = found
  const items: Dependency[] = known(dependencies) ?? []
  const vulnerable = items.filter(item => item.issues?.length), old = items.filter(item => item.jump && !item.issues?.length)
  const busy = asking || Boolean(checks?.busy.includes('dependencies'))
  const off = machine.features?.dependencies && !machine.features.dependencies.ready ? heard(machine.features.dependencies.reason ?? '') : undefined
  const write = machine.state === 'online' && machine.can.includes('sessions.write') && project.available !== false
  const where = workPlace(project, machines, write)
  const check = async () => {
    setAsking(true)
    await attempt(async () => { await post(pc, { action: 'refresh', project: project.id, what: 'dependencies' }); await detail.refetch() })
    setAsking(false)
  }
  const at = 'at' in dependencies ? dependencies.at : undefined
  return (
    <div className="@container grid gap-5">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p role="status" className="min-w-0 flex-1 basis-52 text-sm">{busy ? t('Conferindo agora. Leva até um minuto.') : at ? t('Conferidas {{when}}.', { when: when(at) }) : 'unknown' in dependencies ? whyUnknown(dependencies) : ''}{checks && at ? <span className="text-muted"> {t('{{count}} pacotes lidos', { count: checks.total })}{checks.from.length ? ', ' + t('de {{files}}', { files: checks.from.join(', ') }) : ''}.</span> : null}</p>
          {checks?.total && off === undefined ? <Button size="sm" icon={RefreshCw} busy={busy} variant={at ? 'outline' : 'primary'} onClick={() => void check()}>{at ? t('Conferir de novo') : t('Conferir agora')}</Button> : null}
        </div>
        {off && !('unknown' in dependencies && dependencies.why && said(dependencies.why) === off) ? <Hint>{off}</Hint> : null}
        {at && checks && !checks.locked ? <Hint>{t('Este projeto não tem arquivo de trava (lockfile): as versões são as que ele pede, e as instaladas podem ser outras.')}</Hint> : null}
        {at && checks?.error && !busy ? <Hint className="text-danger">{t('A última conferência falhou, e o que aparece é de antes dela.')} {said(checks.error)}</Hint> : null}
        {checks?.partial ? <Hint>{t('Não deu para saber a versão mais nova de alguns pacotes agora.')}</Hint> : null}
      </div>
      {vulnerable.length ? <Group title={t('Vulneráveis')} count={vulnerable.length} action={where ? <Button size="sm" variant="tonal" icon={Sparkles} onClick={() => void askForFix(project, where, vulnerable)}>{t('Pedir a correção')}</Button> : null}><List items={vulnerable} line={item => <Weak key={item.ecosystem + item.name + item.current} item={item} />} /></Group> : null}
      {jumps.map(jump => { const list = old.filter(item => item.jump === jump.id); return list.length ? <Group key={jump.id} title={t('Atrasadas: {{jump}}', { jump: t(jump.label) })} count={list.length}><List items={list} line={item => <Line key={item.ecosystem + item.name + item.current} item={item} to={item.latest} />} /></Group> : null })}
      {at && !vulnerable.length && !old.length ? <p className="flex items-center gap-2 text-sm"><CircleCheck className="size-4 shrink-0 text-ok" aria-hidden />{checks?.withheld && checks.withheld === checks.total ? t('Nada foi consultado: todos os pacotes podem ser privados.') : t('Nenhuma falha conhecida e nada atrasado.')}</p> : null}
      {checks?.total ? <div className="grid gap-1.5 border-t pt-3">
        {checks.withheld ? <Hint className="text-xs">{t('{{count}} pacotes não foram consultados porque podem ser privados.', { count: checks.withheld })}</Hint> : null}
        <Hint className="text-xs">{t('Para conferir, esta máquina envia o nome e a versão dos pacotes públicos a osv.dev e deps.dev. O código não sai dela. Para desligar, ponha "dependencies": false no host.json.')}</Hint>
      </div> : null}
    </div>
  )
}
const Group = ({ title, count, action, children }: { title: string; count: number; action?: ReactNode; children: ReactNode }) => (
  <section aria-label={title} className="grid gap-1"><div className="flex min-h-9 flex-wrap items-center gap-2"><h3>{title}</h3><span className="font-mono text-[0.8rem] text-muted">{count}</span>{action ? <div className="ml-auto">{action}</div> : null}</div>{children}</section>
)
function List({ items, line }: { items: Dependency[]; line(item: Dependency): ReactNode }) {
  const t = useT()
  const [all, setAll] = useState(false)
  return <><ul className="divide-y border-y">{(all ? items : items.slice(0, FIRST)).map(line)}</ul>{items.length > FIRST && !all ? <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setAll(true)}>{t('Mostrar mais {{count}}', { count: items.length - FIRST })}</Button> : null}</>
}
/** Nome e salto: na largura do celular o salto desce, e o nome nunca é cortado. */
function Line({ item, to, children }: { item: Dependency; to?: string; children?: ReactNode }) {
  const t = useT()
  return (
    <li className="grid gap-1 py-2 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5"><span className="min-w-0 [overflow-wrap:anywhere]"><strong className="font-medium">{item.name}</strong> <span className="text-xs text-muted">{item.ecosystem}</span></span>
        <span className="inline-flex items-center gap-1.5 font-mono text-[0.8rem]"><span className="text-muted">{item.current}</span>{to ? <><ArrowRight className="size-3.5 text-muted" role="img" aria-label={t('para')} />{to}</> : null}</span></div>
      {children}
    </li>
  )
}
function Weak({ item }: { item: Dependency }) {
  const t = useT()
  const to = fixedIn(item)
  return (
    <Line item={item} to={to}>
      <ul className="grid gap-1">{item.issues!.map(issue => { const url = safeUrl(issue.url); return (
        <li key={issue.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8rem]"><Badge tone={tones[issue.severity]}>{tones[issue.severity] === 'error' ? <CircleAlert aria-hidden /> : null}{t(severityName[issue.severity])}</Badge>
          {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="hit font-mono text-accent hover:underline">{issue.id}</a> : <span className="font-mono">{issue.id}</span>}
          <span className="text-muted">{issue.fixedIn ? t('corrigida na {{version}}', { version: issue.fixedIn }) : t('ainda sem correção')}</span></li>
      ) })}</ul>
    </Line>
  )
}
