import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Ellipsis, Eraser, ExternalLink, Globe, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CardLink } from '@/components/CardLink'
import { Copy } from '@/components/Copy'
import { Badge, Facts, Field, Hint, Input, Section, Select, Toggle } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Menu, MenuItem } from '@/components/ui/menu'
import { useBoard } from '@/features/kanban/api'
import { Trouble, Waiting } from '@/features/machines/state'
import { opsLock } from '@/features/machines/UnitRow'
import { confirmLight } from '@/features/ops/confirm'
import { runOp } from '@/features/ops/run'
import { attempt, openDialog, textDialog, toast } from '@/features/shell/feedback'
import { problemOf, request, said } from '@/lib/api'
import { OPERATIONS } from '@/lib/contract'
import { tr, useT } from '@/lib/i18n'
import { when } from '@/lib/time'
import { cn, safeUrl } from '@/lib/utils'
import { useDevice } from '@/live/hooks'
import { useMachines, type MachineView } from '@/live/machines'
import { fullName, labelOf, useDev, useNames, type NamePlace, type NameRecord, type NamesPlanInput, type NamesReport } from './data'
import { useNewAddress } from './NewAddress'
import { usePlan } from './PlanDialog'

/** Os endereços desta máquina e o caderno de nomes (DNS), na aba Rede. O caderno é do painel: vale também com a máquina desligada. */
export function AddressSection({ machine }: { machine: MachineView }) {
  const t = useT()
  const { data, error, refetch, isLoading } = useNames()
  const newAddress = useNewAddress()
  if (!data && !error && !isLoading) return null
  // Um intermediador de antes não tem o caderno: as credenciais continuam na máquina, na seção de sempre.
  if (error && ['missing', 'outdated', 'capability'].includes(problemOf(error))) return null
  return (
    <Section title={t('Nomes no DNS')} icon={Globe} className="max-w-5xl" action={data ? <Button size="sm" variant="tonal" icon={Plus} onClick={() => void newAddress(machine.id)}>{t('Criar endereço')}</Button> : undefined}>
      {error && !data ? <Trouble error={error} pc={machine.id} what={t('Não deu para ler o caderno de nomes.')} retry={refetch} /> : !data ? <Waiting count={2} /> : <div className="grid gap-5">
        <OldKey machine={machine} />
        <DevPlace machine={machine} report={data} />
        <Book machine={machine} report={data} />
      </div>}
    </Section>
  )
}

/** Depois que o painel passa a cuidar do DNS, a chave que ficou na máquina só serve para quem não deveria tê-la. */
function OldKey({ machine }: { machine: MachineView }) {
  const t = useT()
  const queries = useQueryClient()
  const device = useDevice(machine.id)
  // A mesma leitura da seção Domínios e DNS, logo abaixo.
  const { data } = useQuery<{ relay?: boolean; oldKey?: boolean }>({ queryKey: ['dns', machine.id], enabled: Boolean(device) && machine.state === 'online' && machine.can.includes('settings.manage'), retry: false, staleTime: 60_000, queryFn: ({ signal }) => request(device!, 'dns', undefined, { signal }) })
  if (!data?.relay || !data.oldKey) return null
  const drop = () => attempt(async () => {
    if (!await confirmLight({ title: tr('Apagar a chave antiga desta máquina?'), verb: tr('Apagar'), pc: machine.id, message: tr('O painel continua cuidando do DNS com a chave dele. Se um dia a máquina voltar para uma versão antiga do OTG, a chave precisa ser digitada de novo.') })) return
    await request(device!, 'dns', { action: 'configure', hostingerToken: '' })
    await queries.invalidateQueries({ queryKey: ['dns', machine.id] })
    toast(tr('A chave saiu desta máquina.'))
  })
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2 text-sm"><p className="min-w-0 flex-1 basis-60">{t('A chave da Hostinger agora fica no painel. Uma cópia antiga continua nesta máquina, ao alcance das IAs que rodam nela.')}</p>
      <Button size="sm" icon={Eraser} onClick={() => void drop()}>{t('Apagar a chave antiga desta máquina')}</Button></div>
  )
}

/** Onde os servidores de dev desta máquina respondem, em dois passos: o DNS, que é do painel, e o Caddy, que é da máquina. */
function DevPlace({ machine, report }: { machine: MachineView; report: NamesReport }) {
  const t = useT()
  const plan = usePlan()
  const zone = useDev(machine.id).data?.zone
  const place: NamePlace | undefined = report.places.find(item => item.machine === machine.id)
  const online = machine.state === 'online' && !machine.outdated, lock = opsLock(machine)
  const may = online && machine.can.includes(OPERATIONS['dev.site'].can)
  const site = (name: string, on: boolean) => runOp(machine, 'dev.site', { zone: name, on })
  const prepare = async () => {
    const input = await openDialog<Extract<NamesPlanInput, { action: 'prepare' }> | null>(null, (finish, cancel) => <Prepare machine={machine} zones={report.zones} finish={finish} cancel={cancel} />)
    if (!input || !await plan(input, { verb: t('Preparar'), done: t('O DNS está pronto.'), pc: machine.id })) return
    // Com a máquina já respondendo por ele, não há segundo passo.
    const name = input.prefix + '.' + input.zone
    if (may && !lock && !(zone?.name === name && zone.ready)) await site(name, true)
  }
  const works = Boolean(place?.dev && zone?.name === place.dev && zone.ready)
  const turn = async () => {
    const value = place?.now ?? await textDialog({ title: t('Mudar o IP dos nomes desta máquina'), label: t('IP novo'), value: place?.address, placeholder: '203.0.113.10', confirm: t('Ver o que muda'), hint: t('Muda todos os nomes que o OTG criou para ela e que continuam como ele escreveu.') })
    if (value) await plan({ action: 'follow', machine: machine.id, value }, { verb: t('Mudar os nomes'), done: t('Nomes mudados.'), pc: machine.id })
  }
  const owned = report.records.some(record => record.machine === machine.id && record.owned)
  return (
    <div className="grid gap-3">
      <Facts items={[
        [t('IP público'), place?.address ? <Copy value={place.address} className="font-mono text-[0.8rem]" /> : <span className="text-muted">{t('ainda não confirmado')}</span>],
        [t('Endereços de dev'), place?.dev ? <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-mono text-[0.8rem] [overflow-wrap:anywhere]">{(place.wildcard === false ? '' : '*.') + place.dev}</span>{works ? <Badge tone="done">{t('Prontos')}</Badge> : online ? <Badge tone="warn">{t('Falta um passo')}</Badge> : null}</span> : machine.role === 'deploy' ? undefined : <span className="text-muted">{t('nenhum')}</span>],
      ]} />
      {place?.now ? <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2 text-sm"><p className="min-w-0 flex-1 basis-60">{t('O provedor diz que o IP desta máquina agora é {{now}}. Os nomes ainda apontam para {{before}}.', { now: place.now, before: place.address })}</p><Button size="sm" onClick={() => void turn()}>{t('Mudar os nomes')}</Button></div> : null}
      {place?.dev && online && !works ? <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2 px-3 py-2 text-sm"><p className="min-w-0 flex-1 basis-60">{zone?.name === place.dev && zone.reason ? said(zone.reason) : t('O DNS está pronto. Falta a máquina responder por ele: é um bloco no Caddy, escrito uma vez.')}</p>{may ? <Button size="sm" variant="tonal" disabled={Boolean(lock)} title={lock} onClick={() => void site(place.dev!, true)}>{t('Preparar a máquina')}</Button> : null}</div> : null}
      {!place?.dev && !machine.outdated && machine.role !== 'deploy' ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><Hint className="min-w-0 flex-1 basis-60">{t('Com um domínio preparado, cada servidor de dev ganha um endereço fixo, com https, que só abre para quem entra no OTG.')}</Hint>{report.zones.length ? <Button size="sm" onClick={() => void prepare()}>{t('Preparar endereços de dev')}</Button> : null}</div> : null}
      {place && owned ? <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><Toggle label={t('Mudar os nomes sozinho quando o IP mudar')} hint={t('Só o que o OTG criou e continua como ele escreveu.')} checked={place.auto === true} onChange={on => void plan({ action: 'auto', machine: machine.id, on }, { verb: on ? t('Ligar') : t('Desligar'), done: t('Salvo.'), pc: machine.id })} />
        {place.now ? null : <Button size="sm" variant="ghost" icon={Pencil} className="ml-auto" onClick={() => void turn()}>{t('Mudar o IP')}</Button>}</div> : null}
      {works && may ? <Button size="sm" variant="ghost" className="justify-self-start" disabled={Boolean(lock)} title={lock} onClick={() => void site(place!.dev!, false)}>{t('Desligar os endereços de dev')}</Button> : null}
    </div>
  )
}

function Prepare({ machine, zones, finish, cancel }: { machine: MachineView; zones: NamesReport['zones']; finish(input: Extract<NamesPlanInput, { action: 'prepare' }>): void; cancel(): void }) {
  const t = useT()
  const [zone, setZone] = useState(zones.find(item => item.ready)?.name ?? ''), [prefix, setPrefix] = useState('dev')
  const valid = Boolean(zone) && labelOf(prefix) === prefix && prefix !== ''
  return (
    <Dialog title={t('Preparar endereços de dev')} onClose={cancel} footer={<><Button onClick={cancel}>{t('Cancelar')}</Button><Button variant="primary" disabled={!valid} onClick={() => finish({ action: 'prepare', zone, prefix, machine: machine.id })}>{t('Ver o que muda')}</Button></>}>
      <form className="grid gap-4 text-sm" onSubmit={event => { event.preventDefault(); if (valid) finish({ action: 'prepare', zone, prefix, machine: machine.id }) }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Prefixo')} hint={t('Um por máquina.')}><Input required autoCapitalize="none" spellCheck={false} value={prefix} aria-invalid={!valid} onChange={event => setPrefix(event.target.value.trim().toLowerCase())} /></Field>
          <Field label={t('Domínio')}><Select value={zone} onChange={event => setZone(event.target.value)}>{zones.map(item => <option key={item.name} value={item.name} disabled={!item.ready}>{item.name}</option>)}</Select></Field>
        </div>
        <p className="text-muted">{t('Um projeto chamado loja abriria em')} <span className="font-mono text-ink [overflow-wrap:anywhere]">{'loja.' + (prefix || 'dev') + '.' + zone}</span></p>
        <Hint>{t('Se puder, use um domínio só para desenvolvimento: assim nada do que está em teste divide cookies com a produção.')}</Hint>
      </form>
    </Dialog>
  )
}

/** O que o OTG criou para esta máquina, com ações, e o resto do DNS, só para ler. */
function Book({ machine, report }: { machine: MachineView; report: NamesReport }) {
  const t = useT()
  const noted = (record: NameRecord) => record.owned || record.found !== undefined
  const mine = report.records.filter(record => noted(record) && (!record.machine || record.machine === machine.id)), others = report.records.filter(record => noted(record) && record.machine && record.machine !== machine.id), foreign = report.records.filter(record => !noted(record))
  if (!report.zones.length && !report.records.length) return <Hint>{t('Nenhum domínio conectado ao painel. Salve o token da Hostinger em Credenciais DNS, mais abaixo: ele fica guardado no painel, e não na máquina.')}</Hint>
  return (
    <div className="grid gap-3">
      <h3 className="text-sm">{t('Nomes criados pelo OTG para esta máquina')}</h3>
      {report.zones.filter(zone => !zone.ready).map(zone => <p key={zone.name} role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{zone.name}: {zone.reason ? said(zone.reason) : t('não deu para ler agora')}</p>)}
      {mine.length ? <ul className="divide-y border-y">{mine.map(record => <Noted key={record.id} record={record} />)}</ul> : <Hint>{t('Nenhum ainda. O que você ou a IA criar por aqui fica anotado, com quem criou e quando.')}</Hint>}
      {others.length ? <Fold label={t('{{count}} nomes de outras máquinas', { count: others.length })}><ul className="divide-y border-y">{others.map(record => <Noted key={record.id} record={record} away />)}</ul></Fold> : null}
      {foreign.length ? <Fold label={t('{{count}} registros que não são do OTG', { count: foreign.length })}><Hint className="mb-2 text-[0.8rem]">{t('Aparecem só para ler. O OTG não muda nem apaga nenhum deles.')}</Hint>
        <ul className="divide-y border-y">{foreign.map(record => <li key={record.id} data-foreign className="grid gap-0.5 py-2 text-sm"><span className="flex min-w-0 flex-wrap items-center gap-x-2"><Copy value={fullName(record)} className="font-mono text-[0.8rem]"><span className="min-w-0 [overflow-wrap:anywhere]">{fullName(record)}</span></Copy>{record.disabled ? <Badge>{t('Desativado')}</Badge> : null}</span><span className="font-mono text-xs text-muted [overflow-wrap:anywhere]">{record.type + ' ' + record.value}</span></li>)}</ul></Fold> : null}
    </div>
  )
}
const Fold = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <details className="group text-sm"><summary className="hit flex w-fit list-none items-center gap-1.5 font-medium text-muted hover:text-ink pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden"><ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />{label}</summary><div className="mt-1.5">{children}</div></details>
)

function Noted({ record, away }: { record: NameRecord; /** É de outra máquina: o nome dela aparece. */ away?: boolean }) {
  const t = useT()
  const plan = usePlan()
  const { machines } = useMachines()
  const board = useBoard().data
  const name = fullName(record), url = safeUrl('https://' + name), changed = !record.owned
  const card = record.card ? board?.cards.find(item => item.id === record.card) : undefined, project = board?.projects.find(item => item.id === record.project)
  const label = t('Ações de {{title}}', { title: name })
  const remove = () => void plan({ action: 'remove', record: record.id }, { verb: changed ? t('Esquecer a anotação') : t('Apagar'), done: changed ? t('Anotação esquecida. O registro ficou como estava.') : t('Endereço apagado.'), pc: record.machine })
  const follow = async () => {
    const value = await textDialog({ title: t('Mudar o IP de {{name}}', { name }), label: t('IP novo'), value: record.value, placeholder: '203.0.113.10', confirm: t('Ver o que muda') })
    if (value) await plan({ action: 'follow', record: record.id, value }, { verb: t('Mudar'), done: t('Nome mudado.') })
  }
  const facts = [project?.name, record.by ? t('criado por {{name}}', { name: record.by }) : '', record.at ? when(record.at) : '', away ? machines.find(item => item.id === record.machine)?.name ?? record.machine : ''].filter(Boolean)
  return (
    <li data-record={record.owned ? 'own' : 'changed'} className="flex min-w-0 items-start gap-2 py-2.5 text-sm">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><Copy value={'https://' + name} className="font-mono text-[0.85rem] font-medium text-ink"><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span></Copy>
          {changed ? <Badge tone="warn">{t('Mudou por fora')}</Badge> : null}{record.disabled ? <Badge tone="warn">{t('Desativado')}</Badge> : null}</span>
        <span className="font-mono text-xs text-muted [overflow-wrap:anywhere]">{record.type + ' ' + record.value}</span>
        {changed ? <span className="text-[0.8rem] text-muted">{record.found ? t('O OTG escreveu {{ours}}, e agora está {{found}}. Ele não mexe mais neste.', { ours: record.value, found: record.found }) : t('O registro não existe mais no DNS.')}</span> : null}
        {record.disabled ? <span className="text-[0.8rem] text-muted">{t('Está desligado na Hostinger: o nome não abre até alguém religar por lá.')}</span> : null}
        {facts.length || card ? <span className={cn('flex flex-wrap items-center gap-x-2 text-[0.8rem] text-muted')}>{facts.join(' · ')}{card ? <CardLink card={card} compact /> : null}</span> : null}
      </div>
      <Menu label={label} trigger={<IconButton icon={Ellipsis} label={label} />}>
        {url && record.owned && !name.startsWith('*') ? <MenuItem icon={ExternalLink} onSelect={() => window.open(url, '_blank', 'noopener,noreferrer')}>{t('Abrir')}</MenuItem> : null}
        {record.owned && record.type !== 'CNAME' ? <MenuItem icon={Pencil} onSelect={() => void follow()}>{t('Mudar o IP')}</MenuItem> : null}
        <MenuItem icon={Trash2} danger={!changed} onSelect={remove}>{changed ? t('Esquecer a anotação') : t('Apagar')}</MenuItem>
      </Menu>
    </li>
  )
}
