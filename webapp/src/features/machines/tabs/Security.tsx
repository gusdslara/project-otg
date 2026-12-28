import { CircleCheck, CircleHelp, CircleX, Ellipsis, RefreshCw, ShieldCheck, TriangleAlert, Wrench, type LucideIcon } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router'
import { Hint } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Menu, MenuItem } from '@/components/ui/menu'
import { liveFor } from '@/features/auth/access'
import { runOp } from '@/features/ops/run'
import { machinePath } from '@/features/shell/nav'
import { Away, Reach } from '@/features/tools/Reach'
import { said } from '@/lib/api'
import { OPERATIONS, type OpId, type SecurityCheck, type Text } from '@/lib/contract'
import { msg, useT } from '@/lib/i18n'
import { ago, useNow } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { MachineView } from '@/live/machines'
import { useRead } from '@/live/reads'
import { remedyLabel, remedyPath } from '../alerts'
import type { MachineTabProps } from '../MachinesPage'
import { Trouble, Waiting } from '../state'
import { opsLock } from '../UnitRow'

const looks: Record<SecurityCheck['state'], { icon: LucideIcon; label: string; tone: string }> = {
  ok: { icon: CircleCheck, label: msg('Certo'), tone: 'ok' }, warn: { icon: TriangleAlert, label: msg('Atenção'), tone: 'warn' }, danger: { icon: CircleX, label: msg('Crítico'), tone: 'danger' }, unknown: { icon: CircleHelp, label: msg('Não conferido'), tone: 'muted' },
}
const groups: { label: string; ids: SecurityCheck['id'][] }[] = [
  { label: msg('Atualizações'), ids: ['updates', 'reboot', 'auto-updates'] }, { label: msg('Acesso'), ids: ['ssh-password', 'ssh-root', 'ssh-keys', 'firewall', 'ports'] }, { label: msg('Proteção'), ids: ['swap', 'backup'] },
]
/** O botão de cada conserto diz o que ele faz, e não "Ver". */
const fixes: Partial<Record<OpId, string>> = { 'updates.install': msg('Instalar'), 'updates.auto': msg('Ligar'), 'ssh.harden': msg('Aceitar só chave'), 'firewall.enable': msg('Ligar o firewall'), 'swap.create': msg('Criar swap'), 'machine.reboot': msg('Reiniciar') }
interface Extra { op: OpId; label: string; params?: Record<string, unknown>; danger?: true; /** Só aparece quando a verificação está assim. */ when?: (check: SecurityCheck) => boolean }
const settled = (check: SecurityCheck) => check.state === 'ok'
/** O OTG só tira o swap que ele criou, e é a máquina quem diz se é dele: vem como conserto de um item que está certo. */
const ours = (check: SecurityCheck) => Boolean(check.fix && 'op' in check.fix && check.fix.op === 'swap.remove')
/** O que mais dá para fazer em cada item, além do conserto que a máquina propõe. */
const extras: Partial<Record<SecurityCheck['id'], Extra[]>> = {
  updates: [{ op: 'updates.install', label: msg('Instalar só as de segurança'), params: { only: 'security' } }, { op: 'updates.install', label: msg('Instalar todas'), params: { only: 'all' } }],
  reboot: [{ op: 'machine.reboot', label: msg('Reiniciar a máquina'), params: { when: 'now' }, danger: true }],
  'auto-updates': [{ op: 'updates.auto', label: msg('Desligar as automáticas'), params: { enabled: false }, when: settled }],
  firewall: [{ op: 'firewall.disable', label: msg('Desligar o firewall'), danger: true, when: check => !check.fix }],
  swap: [{ op: 'swap.remove', label: msg('Remover swap'), danger: true, when: ours }],
}

/** Uma lista de conferência, não uma nota: o que está certo, o que pede atenção e o que não deu para conferir, cada um com o conserto. */
export default function SecurityTab({ machine }: MachineTabProps) {
  const t = useT()
  const now = useNow(30)
  const { data, error, isFetching, refetch } = useRead('GET machine/security', machine.id, 'security', 'machine/security')
  // Nenhum evento diz que a conferência mudou: quem a muda é uma tarefa que terminou.
  useEffect(() => liveFor(machine.id)?.on(event => { if (event.type === 'task' && (event.task.state === 'done' || event.task.state === 'failed')) void refetch() }), [machine.id, refetch])
  if (machine.state !== 'online' || machine.outdated) return <Away machine={machine} icon={ShieldCheck} title={t('Atualizações, acesso e proteção desta máquina')} />
  if (error) return <Trouble error={error} pc={machine.id} what={t('Não deu para conferir a segurança.')} retry={refetch} />
  if (!data) return <Waiting count={5} />
  const attention = data.checks.filter(check => check.state === 'warn' || check.state === 'danger').length, unknown = data.checks.filter(check => check.state === 'unknown').length
  const admin = machine.features?.admin, manual = admin?.ready === false && machine.can.includes('system.manage')
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <p className="min-w-0"><strong className="font-semibold">{attention ? t('{{count}} de {{total}} itens pedem atenção.', { count: attention, total: data.checks.length }) : unknown ? t('Nada pede atenção no que deu para conferir.') : t('Tudo certo por aqui.')}</strong>{unknown ? ' ' + t('{{count}} não deu para conferir.', { count: unknown }) : ''}</p>
        <span className="ml-auto flex items-center gap-1 text-muted">{t('Conferido {{when}}', { when: ago(data.checkedAt, now) })}<IconButton icon={RefreshCw} label={t('Conferir de novo')} busy={isFetching} onClick={() => void refetch()} /></span>
      </div>
      <Reach machine={machine} needs="system.manage" />
      {manual ? <p role="note" className="flex items-start gap-3 rounded-lg bg-surface-2 px-3 py-2 text-sm"><Wrench className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden /><span className="min-w-0">{admin.reason ? said({ text: admin.reason }) + ' ' : ''}{t('Os botões mostram o comando para você copiar e rodar no terminal dela.')}</span></p> : null}
      <div className="grid items-start gap-x-10 gap-y-6 @min-[60rem]/page:grid-cols-2">{groups.map(group => { const list = group.ids.flatMap(id => data.checks.filter(check => check.id === id)); return list.length ? (
        <section key={group.label} className="grid gap-1.5 @min-[60rem]/page:nth-2:row-span-2" aria-label={t(group.label)}><h2>{t(group.label)}</h2>
          <ul className="divide-y border-y">{list.map(check => <Check key={check.id} check={check} machine={machine} />)}</ul></section>
      ) : null })}</div>
    </div>
  )
}

function Check({ check, machine }: { check: SecurityCheck; machine: MachineView }) {
  const t = useT()
  const { icon: Icon, label, tone } = looks[check.state], { fix } = check
  const lock = opsLock(machine), may = (op: OpId) => machine.can.includes(OPERATIONS[op].can)
  const path = fix && 'open' in fix ? remedyPath(machine.id, fix) : check.id === 'ports' ? machinePath(machine.id, 'rede') : undefined
  const more = (extras[check.id] ?? []).filter(item => may(item.op) && (item.when?.(check) ?? true))
  const what = said(check.what), actions = t('Ações de {{title}}', { title: what })
  return (
    <li data-check={check.id} data-tone={tone} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
      <Icon className={cn('size-4 shrink-0 text-tone', check.details?.length && 'mt-0.5 self-start')} role="img" aria-label={t(label)} />
      <div className="grid min-w-0 flex-1 basis-36 gap-0.5"><p className="text-sm [overflow-wrap:anywhere]">{what}</p>{check.details?.length ? <Details list={check.details} /> : null}</div>
      <div className="flex items-center gap-1 empty:hidden">
        {fix && 'op' in fix && may(fix.op) && !ours(check) ? <Button size="sm" variant={check.state === 'danger' ? 'primary' : 'outline'} disabled={Boolean(lock)} title={lock} onClick={() => void runOp(machine, fix.op, fix.params)}>{t(fixes[fix.op] ?? remedyLabel(fix))}</Button> : null}
        {path ? <Link to={path} className="hit px-1 text-[0.82rem] font-medium text-accent hover:underline">{check.id === 'ports' ? t('Ver em Rede') : t('Ver')}</Link> : null}
        {more.length ? <Menu label={actions} trigger={<IconButton icon={Ellipsis} label={actions} />}>{more.map(item => <MenuItem key={item.label} danger={item.danger} disabled={Boolean(lock)} hint={lock} onSelect={() => void runOp(machine, item.op, item.params)}>{t(item.label)}</MenuItem>)}</Menu> : null}
      </div>
    </li>
  )
}
/** Três à vista; uma lista longa (chaves, portas) abre com um toque. */
function Details({ list }: { list: Text[] }) {
  const t = useT()
  const lines = (part: Text[]) => part.map((detail, index) => <Hint key={index} className="text-[0.8rem] [overflow-wrap:anywhere]">{said(detail)}</Hint>)
  if (list.length <= 4) return <>{lines(list)}</>
  return <>{lines(list.slice(0, 3))}<details className="text-[0.8rem] text-muted"><summary className="hit w-fit underline hover:text-ink">{t('e mais {{count}}', { count: list.length - 3 })}</summary>{lines(list.slice(3))}</details></>
}
