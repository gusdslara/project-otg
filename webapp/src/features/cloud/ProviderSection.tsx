import { Camera, Cloud } from 'lucide-react'
import { useState } from 'react'
import { Badge, Facts, Hint, Input, Section, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { Trouble } from '@/features/machines/state'
import { confirmName } from '@/features/machines/tabs/confirm-name'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { errorText, said } from '@/lib/api'
import { bytes } from '@/lib/format'
import { tr, useT } from '@/lib/i18n'
import { useNow, when } from '@/lib/time'
import { useMachines, type MachineView } from '@/live/machines'
import type { CloudLinked, CloudReport } from '../../../../shared/cloud'
import { machineRoute, PROVIDER, useCloudSend, usePower, useSnapshots } from './data'
import { accountStates, cloudStates } from './labels'
import { providerName } from './providers'

/** O provedor da máquina, em Ajustes: a conta, qual máquina é lá, onde o painel roda e as cópias. Sem banco no painel a parte nem aparece. */
export function ProviderSection({ machine }: { machine: MachineView }) {
  const t = useT(), manages = machine.can.includes('machines.manage'), linked = Boolean(machine.power?.provider)
  const { data, error, refetch } = usePower(machine.id, { enabled: linked })
  if (!machine.power || machine.role === 'phone' || (!linked && !manages)) return null
  if (!linked) return (
    <Section title={t('Provedor')} icon={Cloud}><div className="flex flex-wrap items-center gap-x-4 gap-y-2"><Hint className="min-w-0 flex-1 basis-60">{t('Se esta máquina é uma VPS, conecte a conta do provedor para ligar, parar e reiniciar por aqui.')}</Hint><Button variant="tonal" onClick={() => openSheet('nuvem', machine.id)}>{t('Conectar provedor')}</Button></div></Section>
  )
  return <Section title={t('Provedor')} icon={Cloud}>{data?.link ? !('ref' in data.link) ? <Seen report={data} provider={providerName(data.link.provider)} /> : <Linked machine={machine} report={data} link={data.link} manages={manages} /> : error ? <Trouble error={error} pc={machine.id} what={t('Não deu para ler o provedor.')} retry={refetch} /> : <Skeletons count={1} className="h-32" />}</Section>
}

/** Para quem só vê a máquina: a conta, o endereço e a chave são de quem pode ligar e parar. */
function Seen({ report, provider }: { report: CloudReport; provider: string }) {
  const t = useT(), state = cloudStates[report.power.state]
  return <div className="grid gap-2"><Facts items={[[t('Serviço'), <span key="service" className="flex flex-wrap items-center gap-x-2 gap-y-1">{provider}<Badge tone={state.tone}>{t(state.label)}</Badge></span>]]} /><Hint>{t('A conta e os detalhes no provedor aparecem para quem pode ligar e parar esta máquina.')}</Hint></div>
}

function Linked({ machine, report, link, manages }: { machine: MachineView; report: CloudReport; link: CloudLinked; manages: boolean }) {
  const t = useT(), send = useCloudSend(), { machines } = useMachines(), now = useNow(60), { panel, problem, production } = report
  const account = accountStates[link.accountState], state = cloudStates[report.power.state], names = (ids: string[]) => ids.map(id => machines.find(item => item.id === id)?.name ?? id).join(', ')
  const change = (body: object) => send<CloudReport>(machineRoute(machine.id) + '/cloud', body)
  const unlink = () => attempt(async () => {
    const title = tr('Desvincular {{name}}?', { name: machine.name }), words = tr('O OTG deixa de ligar e parar esta máquina. Nada muda nela nem no provedor.')
    if (!(production ? await confirmName({ title, verb: tr('Desvincular'), name: machine.name, pc: machine.id, children: <p>{words}</p> }) : await confirmDialog(title, words, tr('Desvincular'), true))) return
    await change({ action: 'unlink', ...(production ? { confirm: machine.name } : {}) })
    toast(tr('{{machine}} desvinculada.', { machine: machine.name }))
  })
  const mark = (role: 'dev' | 'deploy') => attempt(async () => {
    if (role === 'dev' && !await confirmName({ title: tr('{{name}} não é de produção?', { name: machine.name }), verb: tr('Não é de produção'), name: machine.name, pc: machine.id, children: <p>{tr('Ela passa a ter o papel Desenvolvimento e pode ganhar uma regra para parar sozinha.')}</p> })) return
    await change({ action: 'link', account: link.account, ref: link.ref, uid: link.uid, role, ...(role === 'dev' ? { confirm: machine.name } : {}) })
  })
  return (
    <div className="grid gap-5">
      {problem ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{said(problem)}</p> : null}
      {report.claims?.length ? <p role="alert" className="rounded-lg bg-warn-soft px-3 py-2 text-sm">{t('{{machines}} diz rodar nesta mesma máquina, e ninguém confirmou. Se for verdade, abra Provedor lá e escolha a mesma máquina do provedor. Se não for, confira o que roda lá e gere outro código.', { machines: names(report.claims) })}</p> : null}
      <Facts items={[
        [t('No provedor'), <span key="name" className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium">{link.name}</span><Badge tone={state.tone}>{t(state.label)}</Badge></span>],
        [t('Serviço'), [providerName(link.provider), link.region, link.size].filter(Boolean).join(' · ')], [t('IP público'), link.ip ? <span className="font-mono text-[0.8rem]">{link.ip}</span> : ''],
        [t('Conta'), <span key="account" className="flex flex-wrap items-center gap-x-2 gap-y-1">{link.accountName}<Badge tone={account.tone}>{t(account.label)}</Badge>{link.expiresAt ? <span className="text-muted">{link.expiresAt < now ? t('venceu {{when}}', { when: when(link.expiresAt) }) : t('vale até {{when}}', { when: when(link.expiresAt) })}</span> : null}</span>],
        [t('Vínculo'), link.confirmed ? t('Conferido: a própria máquina diz que é esta.') : t('Escolhido por uma pessoa. A máquina não diz qual é.')],
        [t('Ligada por aqui'), link.startedAt ? when(link.startedAt) : t('Nunca')],
      ]} />
      <div className="flex flex-wrap gap-2">{manages ? <><Button onClick={() => openSheet('nuvem', machine.id)}>{t('Trocar a conta ou a máquina')}</Button><Button onClick={() => openSheet('logs', machine.id + '/' + PROVIDER)}>{t('Ver log do provedor')}</Button><Button variant="danger" onClick={() => void unlink()}>{t('Desvincular')}</Button></> : null}</div>
      <div className="grid gap-1.5"><h3 className="text-sm">{t('Onde o painel roda')}</h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"><p className="min-w-0 flex-1 basis-60">{panel.here ? t('O painel roda nesta máquina. Parada, ninguém a liga de volta por aqui.') : panel.needed ? t('O painel depende desta máquina. Sem ela, ele sai do ar.') : panel.moved ? t('O endereço do painel mudou de lugar. Confirme em que máquina ele roda antes de parar qualquer uma.') : panel.asked ? t('Falta dizer em que máquina o painel roda. Até lá, nenhuma máquina para por aqui.')
          : manages && panel.where.length ? t('O painel roda em {{machine}}.', { machine: names(panel.where) }) : t('O painel não roda nesta máquina.')}{manages && !panel.needed && panel.needs.length ? ' ' + t('Ele também depende de {{machines}}.', { machines: names(panel.needs) }) : ''}</p>
          {manages ? <Button variant={panel.asked || panel.moved ? 'primary' : 'outline'} onClick={() => openSheet('nuvem', machine.id + '/painel')}>{panel.asked || panel.moved ? t('Responder') : t('Mudar')}</Button> : null}</div></div>
      <div className="grid gap-1.5"><h3 className="text-sm">{t('Produção')}</h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"><p className="min-w-0 flex-1 basis-60">{production ? t('Tratada como produção: só para com o nome dela digitado, e sozinha apenas se alguém ligar uma das chaves da seção Energia.') : t('Não é de produção.')}</p>
          {manages ? production ? <Button onClick={() => void mark('dev')}>{t('Não é de produção')}</Button> : <Button onClick={() => void mark('deploy')}>{t('É de produção')}</Button> : null}</div></div>
      {manages && link.snapshots !== 'none' ? <Snapshots machine={machine} keeps={link.snapshots} /> : null}
    </div>
  )
}

/** A cópia inteira da máquina, no provedor. O OTG faz e mostra; voltar uma cópia é por lá, porque apaga ou cria máquina. */
function Snapshots({ machine, keeps }: { machine: MachineView; keeps: 'single' | 'many' }) {
  const t = useT(), send = useCloudSend(), { data, error, refetch } = useSnapshots(machine.id, true), [name, setName] = useState(''), [busy, setBusy] = useState(false)
  const single = keeps === 'single', last = data?.items[0]
  const make = () => attempt(async () => {
    if (!await confirmDialog(tr('Fazer uma cópia de {{name}}?', { name: machine.name }), single ? last ? tr('O provedor guarda uma cópia só: a de {{when}} é apagada. A nova vale 1 dia.', { when: when(last.at) }) : tr('O provedor guarda uma cópia só, e ela vale 1 dia.') : tr('A cópia ocupa espaço cobrado pelo provedor até ser apagada lá.'), tr('Fazer a cópia'))) return
    setBusy(true)
    try { await send(machineRoute(machine.id) + '/snapshots', { name: name.trim() || machine.name.slice(0, 40) }); setName(''); toast(tr('O provedor está fazendo a cópia.')) } finally { setBusy(false) }
  })
  return (
    <div className="grid gap-2"><h3 className="text-sm">{t('Cópias no provedor')}</h3>
      <Hint>{single ? t('Fazer uma cópia apaga a anterior, e ela vale 1 dia. Voltar uma cópia apaga o que mudou depois: isso só pelo painel do provedor.') : t('Voltar uma cópia cria outra máquina: isso só pelo painel do provedor.')}</Hint>
      {error ? <Hint role="status">{t('Não deu para ler as cópias.')} {errorText(error)} <Button variant="link" size="sm" onClick={() => void refetch()}>{t('Tentar de novo')}</Button></Hint> : data?.items.length ? <ul className="divide-y border-y text-sm">{data.items.map(item => <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"><span className="min-w-0 flex-1 basis-40 font-medium [overflow-wrap:anywhere]">{item.name}</span><span className="text-[0.8rem] text-muted">{[when(item.at), item.bytes ? bytes(item.bytes) : '', item.expiresAt ? t('vale até {{when}}', { when: when(item.expiresAt) }) : ''].filter(Boolean).join(' · ')}</span>{item.state === 'ready' ? null : <Badge tone={item.state === 'failed' ? 'error' : 'busy'}>{item.state === 'failed' ? t('Falhou') : t('Copiando')}</Badge>}</li>)}</ul>
        : data ? <Hint role="status">{t('Nenhuma cópia.')}</Hint> : null}
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); if (!busy) void make() }}>{single ? null : <Input className="min-w-0 flex-1 basis-48" aria-label={t('Nome da cópia')} placeholder={t('Nome da cópia')} maxLength={60} value={name} onChange={event => setName(event.target.value)} />}<Button type="submit" icon={Camera} busy={busy} disabled={busy}>{t('Fazer uma cópia')}</Button></form>
    </div>
  )
}
