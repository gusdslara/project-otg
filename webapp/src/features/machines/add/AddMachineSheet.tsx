import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Brand } from '@/components/Brand'
import { machineRoles } from '@/components/Origin'
import { Field, Hint, Input, Section, Select, Tabs, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { access } from '@/features/auth/access'
import { runOp } from '@/features/ops/run'
import { attempt } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import { openSheet } from '@/features/shell/sheets'
import { request, rootRequest } from '@/lib/api'
import type { Enrollment, NewMachine, SshTarget } from '@/lib/contract'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/utils'
import { machinesKey, useMachine, useMachines } from '@/live/machines'
import { EnrollmentCode } from './EnrollmentCode'
import { helperOf, kinds, LOGIN, slug, withOptions, type Kind } from './install'
import { SshStep, type Reached } from './SshStep'

const AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['antigravity', 'Antigravity']] as const
const OWN = 'projectotg'
/** lado=nova-maquina: que máquina é, como chegar nela, o que instalar e a espera até ela aparecer. */
export default function AddMachineSheet() {
  const t = useT()
  const queries = useQueryClient()
  const { devices } = useStore(access)
  const { machines } = useMachines()
  // Quem já está aqui pode instalar a nova por ssh; o celular e a máquina antiga não.
  const doors = machines.filter(machine => machine.state === 'online' && !machine.outdated && machine.role !== 'phone' && machine.can.includes('machines.manage'))
  const [kind, setKind] = useState<Kind>('vps')
  const [way, setWay] = useState<'ssh' | 'copy'>('copy')
  const [name, setName] = useState('')
  const [role, setRole] = useState<NewMachine['role']>('dev')
  const [agents, setAgents] = useState<string[]>(['claude'])
  const [login, setLogin] = useState('')
  const [read, setRead] = useState(false), [full, setFull] = useState(false)
  const [reached, setReached] = useState<Reached>()
  const [made, setMade] = useState<{ enrollment: Enrollment; command: string }>()
  const [busy, setBusy] = useState(false)
  const machine = useMachine(made?.enrollment.hostId ?? '')
  const phone = kind === 'phone', ssh = way === 'ssh' && !phone && doors.length > 0
  const id = slug(name), probe = reached?.probe
  // Como root o OTG não roda: ele ganha um usuário só dele. Num servidor de produção isso é o indicado também.
  const needsLogin = ssh && probe?.target.user === 'root', asksLogin = !phone && (role === 'deploy' || needsLogin)
  const device = devices[0], deviceOf = (pc: string) => devices.find(item => item.id === pc)

  const choose = (next: Kind) => { setKind(next); setRole(kinds[next].role); setLogin(''); if (next === 'phone') setWay('copy') }
  const pickRole = (next: NewMachine['role']) => { setRole(next); setLogin(next === 'deploy' ? OWN : '') }
  const create = async () => { const body: NewMachine = { id, name: name.trim(), role }; const got = await rootRequest<Enrollment>(device!, 'machines', body); await queries.invalidateQueries({ queryKey: machinesKey }); return got }
  const copyCommand = () => attempt(async () => {
    setBusy(true)
    try { const enrollment = await create(); setMade({ enrollment, command: withOptions(enrollment.command, { phone, login: asksLogin ? login.trim() : '', agents: phone ? [] : agents }) }) } finally { setBusy(false) }
  })
  const overSsh = () => attempt(async () => {
    const from = reached && deviceOf(reached.from)
    if (!from || !probe) return
    setBusy(true)
    try {
      const { items } = await request<{ items: SshTarget[] }>(from, 'ssh', { action: 'save', name: name.trim(), address: probe.target.address, user: probe.target.user, port: probe.target.port, fingerprint: probe.target.fingerprint }, { timeout: 45_000 })
      const target = items.find(item => item.address === probe.target.address && item.port === probe.target.port && item.user === probe.target.user)
      if (!target) return
      const { code, hostId } = await create()
      const task = await runOp({ id: reached.from }, 'remote.install', { target: target.id, machine: hostId, agents, helper: helperOf(read, full), ...(asksLogin && login.trim() ? { login: login.trim() } : {}), code })
      // Quem desistiu na prévia não fica com uma máquina esperando para sempre.
      if (!task) { await rootRequest(device!, 'machines/' + encodeURIComponent(hostId), undefined, { method: 'DELETE' }); await queries.invalidateQueries({ queryKey: machinesKey }) }
    } finally { setBusy(false) }
  })

  if (made) return (
    <Sheet title={t('Adicionar máquina')}>
      <p className="text-sm">{phone ? t('Abra o Termux no celular e cole. O comando instala o OTG e o conecta.') : t('Cole no terminal da máquina nova. O comando instala o OTG e a conecta.')}</p>
      <EnrollmentCode command={made.command} code={made.enrollment.code} expiresAt={made.enrollment.expiresAt} />
      {phone ? null : <Hint>{t('O instalador mostra o que vai fazer e pergunta antes. Permissão com root só com o seu aceite, lá.')}</Hint>}
      <p role="status" className="rounded-lg bg-side px-3 py-2 text-sm">{machine.state === 'online' ? t('{{machine}} conectou.', { machine: machine.name }) : t('Esperando a máquina conectar…')}</p>
      {/* Só com o banco do painel no ar, que é onde a chave do provedor fica, e só para o que pode ser uma VPS. */}
      {machine.state === 'online' && machine.power && !machine.power.provider && machine.role !== 'phone' && machine.can.includes('machines.manage') ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"><p className="min-w-0 flex-1 basis-52">{t('É uma VPS? Conecte o provedor para ligar, parar e reiniciar por aqui.')}</p><Button onClick={() => openSheet('nuvem', machine.id)}>{t('Conectar provedor')}</Button></div> : null}
    </Sheet>
  )
  const ready = Boolean(id) && (!ssh || Boolean(reached?.checked)) && (!needsLogin || Boolean(login.trim()))
  return (
    <Sheet title={t('Adicionar máquina')} footer={<Button type="submit" form="nova-maquina" variant="primary" busy={busy} disabled={!ready || !device}>{ssh ? t('Ver o que será feito') : t('Gerar o comando')}</Button>}>
      <form id="nova-maquina" className="grid gap-6" onSubmit={event => { event.preventDefault(); if (ready && !busy) void (ssh ? overSsh() : copyCommand()) }}>
        <Section title={t('Que máquina é')}>
          <div role="radiogroup" aria-label={t('Que máquina é')} className="grid gap-2">
            {(Object.entries(kinds) as [Kind, typeof kinds[Kind]][]).map(([key, item]) => <label key={key} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 has-focus-visible:ring-2 has-focus-visible:ring-accent', kind === key && 'border-accent bg-accent-soft')}>
              <input type="radio" name="tipo" value={key} checked={kind === key} onChange={() => choose(key)} className="size-4 shrink-0 accent-accent" />
              <span className="min-w-0"><span className="block text-sm font-medium">{t(item.label)}</span><span className="block text-xs text-muted">{t(item.hint)}</span></span>
            </label>)}
          </div>
          <div className="grid gap-3 @min-[26rem]:grid-cols-2">
            <Field label={t('Nome')}><Input required value={name} maxLength={60} autoComplete="off" placeholder={kinds[kind].example} onChange={event => setName(event.target.value)} /></Field>
            {phone ? null : <Field label={t('Papel')}><Select value={role} onChange={event => pickRole(event.target.value as NewMachine['role'])}>{Object.entries(machineRoles).filter(([key]) => key !== 'phone').map(([key, item]) => <option key={key} value={key}>{t(item.label)}</option>)}</Select></Field>}
          </div>
        </Section>
        {phone ? null : <Section title={t('Como instalar')}>
          {doors.length ? <Tabs<'ssh' | 'copy'> label={t('Como instalar')} value={way} onChange={setWay} items={[{ id: 'copy', label: t('Copiar comando') }, { id: 'ssh', label: t('Por ssh') }]} /> : null}
          {ssh ? <SshStep machines={doors} deviceOf={deviceOf} reached={reached} onReached={setReached} /> : <Hint>{t('Você cola um comando no terminal dela.')}</Hint>}
        </Section>}
        {asksLogin ? <Field label={t('Usuário Linux só para o OTG')} hint={t('Criado sem sudo e fora do grupo docker. Os agentes só alcançam a pasta dele. Pede root na instalação.')}><Input value={login} pattern={LOGIN} maxLength={28} required={needsLogin} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={OWN} onChange={event => setLogin(event.target.value)} /></Field> : null}
        {phone ? null : <Section title={t('Agentes para instalar')}>
          {AGENTS.map(([agent, label]) => <label key={agent} className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" className="size-4 accent-accent" checked={agents.includes(agent)} onChange={event => setAgents(list => AGENTS.map(([key]) => key).filter(key => key === agent ? event.target.checked : list.includes(key)))} /><Brand id={agent} />{label}</label>)}
          <Hint>{t('Vêm do instalador oficial de cada um. Dá para instalar depois, em Ferramentas.')}</Hint>
        </Section>}
        {ssh ? <Section title={t('Permissão com root')}>
          <Hint>{t('O OTG funciona sem nenhuma das duas. Dá para mudar depois.')}</Hint>
          <Toggle label={t('Ver contêineres, sites e logs')} hint={t('Só leitura.')} checked={read} disabled={probe && !probe.root} onChange={value => { setRead(value); if (!value) setFull(false) }} />
          <Toggle label={t('Mudar a máquina pelo painel')} hint={t('Atualizações, serviços, swap, firewall e reinício. Cada mudança mostra antes o que vai fazer.')} checked={full} disabled={!read} onChange={setFull} />
          {probe && !probe.root ? <Hint>{t('A conta do ssh não vira root sem senha, então estas ficam de fora por aqui.')}</Hint> : null}
        </Section> : null}
      </form>
    </Sheet>
  )
}
