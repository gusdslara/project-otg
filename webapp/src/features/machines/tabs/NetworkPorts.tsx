import { Globe, Lock, Network, ShieldCheck, Sparkles, TriangleAlert, type LucideIcon } from 'lucide-react'
import { Link } from 'react-router'
import { Copy } from '@/components/Copy'
import { Hint, Section } from '@/components/ui/basics'
import { Button, LinkButton } from '@/components/ui/button'
import { machinePath } from '@/features/shell/nav'
import { askAi, mayAsk } from '@/features/tasks/ask'
import type { ProjectInfo, PublicPort, SecurityCheck, Unit } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import { safeUrl } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { useProjectInfos, useRead, useUnits } from '@/live/reads'
import { isDocker, sensitive } from '../../../../../shared/databases'
import { Trouble, Waiting } from '../state'

type Way = 'control' | 'database' | 'listening' | 'around' | 'docker' | 'open' | 'closed' | 'blind'
const ways: Record<Way, { icon: LucideIcon; label: string; tone: string }> = {
  control: { icon: TriangleAlert, label: msg('controle do Docker aberto para fora'), tone: 'danger' }, database: { icon: TriangleAlert, label: msg('banco de dados aberto para fora'), tone: 'danger' },
  // Escuta, e ninguém leu as regras: pode responder ou não.
  listening: { icon: TriangleAlert, label: msg('não deveria escutar fora da máquina'), tone: 'warn' },
  around: { icon: TriangleAlert, label: msg('aberta pelo Docker, por fora do firewall'), tone: 'danger' }, docker: { icon: Globe, label: msg('aberta pelo Docker'), tone: 'muted' },
  open: { icon: Globe, label: msg('responde de fora'), tone: 'muted' }, closed: { icon: Lock, label: msg('barrada pelo firewall'), tone: 'muted' }, blind: { icon: Network, label: msg('escuta fora da máquina'), tone: 'muted' },
}
const order: Way[] = ['control', 'database', 'listening', 'around', 'docker', 'open', 'blind', 'closed']
/**
 * As regras do firewall estão fechadas para o OTG, e allowed vem falso em todas sem querer dizer nada. O item das portas pode estar
 * vermelho por causa de um banco no Docker e o do firewall "não sei": é por ele que se sabe. Uma porta com allowed prova que as regras foram lidas.
 */
export const isBlind = (checks: SecurityCheck[], ports: PublicPort[]) => checks.some(item => (item.id === 'ports' || item.id === 'firewall') && item.state === 'unknown') && !ports.some(port => port.allowed)
/** O que o Docker publica passa por fora do firewall: responde de fora mesmo com as regras fechadas para o OTG. image: a da unidade que atende na porta. */
export function wayOf(port: PublicPort, blind: boolean, image?: string): Way {
  const name = sensitive({ ...port, image }), outside = port.allowed || port.docker
  if (name) return outside ? isDocker(name) ? 'control' : 'database' : blind ? 'listening' : 'closed'
  return port.docker ? port.allowed || blind ? 'docker' : 'around' : port.allowed ? 'open' : blind ? 'blind' : 'closed'
}

/** As portas que escutam fora da máquina e o que o firewall faz com cada uma. A que o Docker abre por fora dele vem primeiro. */
export function PortsSection({ machine }: { machine: MachineView }) {
  const t = useT()
  const { data, error, refetch } = useRead('GET machine/security', machine.id, 'security', 'machine/security')
  const units = useUnits(machine.id)
  if (error) return <Section title={t('Portas')} icon={Network}><Trouble error={error} pc={machine.id} what={t('Não deu para ler as portas.')} retry={refetch} /></Section>
  if (!data) return <Section title={t('Portas')} icon={Network}><Waiting count={3} className="h-11" /></Section>
  const blind = isBlind(data.checks, data.ports)
  const ports = data.ports.map(port => ({ ...port, way: wayOf(port, blind, units.data?.items.find(unit => unit.id === port.unit)?.image) })).sort((a, b) => order.indexOf(a.way) - order.indexOf(b.way) || parseInt(a.port) - parseInt(b.port))
  const around = ports.filter(port => port.docker && ['around', 'database', 'control'].includes(port.way))
  return (
    <Section title={blind ? t('Portas que escutam fora da máquina') : t('Portas que respondem de fora')} icon={Network} count={ports.filter(port => port.way !== 'closed').length || undefined} action={<Link to={machinePath(machine.id, 'seguranca')} className="hit self-center whitespace-nowrap text-[0.82rem] text-accent hover:underline">{t('Ver o firewall')}</Link>}>
      {blind && !data.unread ? <Hint>{t('Sem ler as regras do firewall, não dá para dizer quais respondem. As que o Docker publica passam por fora dele. Quem libera a leitura é o ajudante com root.')}</Hint> : null}
      {data.unread ? <Hint role="status" className="flex items-center gap-2"><TriangleAlert className="size-4 shrink-0 text-warn" aria-hidden />{t('Não deu para conferir as portas em uso: falta o programa ss, do pacote iproute2, ou ele falhou.') + (ports.length ? ' ' + t('Abaixo está só o que o Docker publica.') : '')}</Hint> : null}
      {ports.length ? <ul className="divide-y border-y">{ports.map(port => { const { icon: Icon, label, tone } = ways[port.way]; return (
        <li key={port.port + port.process} data-port={port.port} data-tone={tone} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5 text-sm"><Icon className="size-4 shrink-0 text-tone" aria-hidden />
          <span className="w-20 shrink-0 font-mono">{port.port}</span><span className="min-w-0 flex-1 basis-28 truncate">{port.process || t('programa desconhecido')}</span><span className={tone === 'danger' ? 'font-medium text-danger max-sm:basis-full max-sm:pl-7' : 'text-[0.8rem] text-muted max-sm:basis-full max-sm:pl-7'}>{t(label)}</span></li>
      ) })}</ul> : data.unread ? null : <Hint className="flex items-center gap-2"><ShieldCheck className="size-4 text-accent" aria-hidden />{t('Nenhuma porta escuta fora desta máquina.')}</Hint>}
      {around.length ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-danger-soft px-3 py-2 text-sm"><p className="min-w-0 flex-1 basis-60">{t('O Docker publica portas sem passar pelo firewall. Para fechar, publique só para a própria máquina ("127.0.0.1:5432:5432") no arquivo do compose e suba o contêiner de novo.')}</p>
        {mayAsk(machine) ? <Button size="sm" icon={Sparkles} onClick={() => askAi(machine.id, tr('O Docker publica estas portas por fora do firewall nesta máquina: {{ports}}. Diga o que depende delas de fora e como fechar as que não precisam. Não mude nada sem perguntar.', { ports: around.map(port => port.port + ' (' + port.process + ')').join(', ') }))}>{t('Pedir a uma IA')}</Button> : null}</div> : null}
    </Section>
  )
}

/** Os endereços que os projetos e o que está no ar respondem, um por linha, sem repetir. */
export function urlsOf(units: Unit[], projects: ProjectInfo[]): { url: string; names: string[] }[] {
  const found = new Map<string, Set<string>>()
  const add = (url: string, name: string) => { const safe = safeUrl(url); if (safe) found.set(safe, (found.get(safe) ?? new Set()).add(name)) }
  for (const project of projects) for (const url of project.urls) add(url, project.name)
  for (const unit of units) for (const url of unit.urls) if (!found.has(safeUrl(url) ?? '')) add(url, unit.name)
  return [...found].map(([url, names]) => ({ url, names: [...names] })).sort((a, b) => a.url.localeCompare(b.url))
}
export function UrlsSection({ machine }: { machine: MachineView }) {
  const t = useT()
  const units = useUnits(machine.id), projects = useProjectInfos(machine.id)
  const error = units.error ?? projects.error
  if (error) return <Section title={t('Endereços')} icon={Globe}><Trouble error={error} pc={machine.id} what={t('Não deu para ler os endereços.')} retry={() => Promise.all([units.refetch(), projects.refetch()])} /></Section>
  if (!units.data || !projects.data) return <Section title={t('Endereços')} icon={Globe}><Waiting count={2} className="h-11" /></Section>
  const list = urlsOf(units.data.items, projects.data.items)
  return (
    <Section title={t('Endereços')} icon={Globe} count={list.length || undefined}>
      {list.length ? <ul className="divide-y border-y">{list.map(({ url, names }) => (
        <li key={url} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm pointer-coarse:gap-y-4"><Copy value={url} className="min-w-0 max-w-full flex-1 basis-48 font-mono text-[0.8rem]"><span className="min-w-0 truncate">{url.replace(/\/$/, '')}</span></Copy>
          <span className="flex min-w-0 max-w-full items-center gap-3"><span className="min-w-0 truncate text-muted">{names.join(', ')}</span><LinkButton size="sm" variant="ghost" href={url} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir {{url}}', { url })}>{t('Abrir')}</LinkButton></span></li>
      ))}</ul> : <Hint>{t('Nada desta máquina responde por um endereço ainda.')}</Hint>}
    </Section>
  )
}
