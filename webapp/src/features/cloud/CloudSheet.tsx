import { KeyRound, Trash2, Unplug } from 'lucide-react'
import { useState } from 'react'
import { Badge, Empty, Hint } from '@/components/ui/basics'
import { Button, IconButton } from '@/components/ui/button'
import { confirmName } from '@/features/machines/tabs/confirm-name'
import { Trouble, Waiting } from '@/features/machines/state'
import { attempt, confirmDialog, toast } from '@/features/shell/feedback'
import { Sheet } from '@/features/shell/Sheet'
import type { SheetProps } from '@/features/shell/sheets'
import { said } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { useNow, when } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useMachine, useMachines } from '@/live/machines'
import type { CloudAccount, CloudFound, CloudLinked, CloudReport } from '../../../../shared/cloud'
import { AccountForm, FORM } from './AccountForm'
import { machineRoute, useAccounts, useCloudSend, useInstances, usePower } from './data'
import { accountStates, cloudStates } from './labels'
import { PanelPlace } from './PanelPlace'
import { providerName } from './providers'

type Step = 'conta' | 'nova' | 'chave' | 'maquina' | 'painel'
const choice = 'flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm has-focus-visible:ring-2 has-focus-visible:ring-accent has-disabled:cursor-default has-disabled:opacity-60'

/** lado=nuvem:<máquina>: conectar uma conta, escolher qual máquina é esta no provedor e dizer onde o painel roda. Um passo por vez; depois do nome da máquina pode vir em qual começar. */
export default function CloudSheet({ pc, item, onClose }: SheetProps) {
  const t = useT(), send = useCloudSend(), machine = useMachine(pc), manages = machine.can.includes('machines.manage')
  const accounts = useAccounts(manages), power = usePower(pc, { enabled: manages }), report = power.data, linked = report?.link && 'ref' in report.link ? report.link as CloudLinked : undefined, list = accounts.data?.items
  const [step, setStep] = useState<Step | undefined>(item === 'conta' || item === 'painel' ? item : undefined), [chosen, setChosen] = useState<string>(), [found, setFound] = useState<CloudFound>(), [busy, setBusy] = useState(false)
  const account = list?.find(one => one.id === (chosen ?? linked?.account)) ?? (list?.length === 1 ? list[0] : undefined)
  const at: Step = step ?? (list?.length ? 'conta' : 'nova')
  const title = at === 'chave' ? t('Trocar a chave') : at === 'maquina' ? t('Qual máquina é esta no provedor?') : at === 'nova' ? t('Conectar uma conta') : t('Provedor de {{machine}}', { machine: machine.name })

  const link = () => attempt(async () => {
    if (!found || !account) return
    const other = linked && linked.uid !== found.uid && report?.production
    if (other && !await confirmName({ title: tr('Trocar a máquina do provedor?'), verb: tr('Trocar'), name: machine.name, pc, children: <p>{tr('Daqui em diante, ligar e parar {{machine}} vale para {{name}} no provedor.', { machine: machine.name, name: found.name })}</p> })) return
    setBusy(true)
    try {
      const done = await send<CloudReport>(machineRoute(pc) + '/cloud', { action: 'link', account: account.id, ref: found.ref, uid: found.uid, ...(other ? { confirm: machine.name } : {}) })
      // Com a pergunta seguinte já na tela, um aviso por cima só taparia o botão dela.
      if (done.panel.asked || done.panel.moved) return setStep('painel')
      toast(tr('{{machine}} vinculada a {{name}}.', { machine: machine.name, name: found.name })); onClose()
    } finally { setBusy(false) }
  })
  if (!manages) return <Sheet title={t('Provedor')} pc={pc}><Empty icon={Unplug} title={t('Só quem administra as máquinas')}>{t('Conectar e trocar o provedor é de quem administra as máquinas.')}</Empty></Sheet>
  if (at === 'painel' && report) return <PanelPlace pc={pc} panel={report.panel} onDone={onClose} />
  const back = (to: Step) => <Button onClick={() => setStep(to)}>{t('Voltar')}</Button>
  const footer = !list || !report ? null
    : at === 'conta' ? <><Button onClick={() => setStep('nova')}>{t('Conectar outra conta')}</Button><Button variant="primary" disabled={!account} onClick={() => setStep('maquina')}>{t('Continuar')}</Button></>
    : at === 'nova' ? <>{list.length ? back('conta') : null}<Button type="submit" form={FORM} variant="primary" busy={busy} disabled={busy}>{t('Testar e conectar')}</Button></>
    : at === 'chave' ? <>{back('conta')}<Button type="submit" form={FORM} variant="primary" busy={busy} disabled={busy}>{t('Testar e trocar')}</Button></>
    : <>{back('conta')}<Button variant="primary" busy={busy} disabled={busy || !found} onClick={() => void link()}>{t('É esta')}</Button></>
  const failed = accounts.error ?? power.error
  return (
    <Sheet title={title} pc={pc} footer={footer}>
      {!list || !report ? failed ? <Trouble error={failed} pc={pc} what={t('Não deu para ler as contas de provedor.')} retry={() => Promise.all([accounts.refetch(), power.refetch()])} /> : <Waiting />
        : at === 'nova' ? <AccountForm key="nova" onBusy={setBusy} onDone={made => { setChosen(made.id); setFound(undefined); setStep('maquina') }} />
        : at === 'chave' && account ? <AccountForm key={account.id} account={account} onBusy={setBusy} onDone={() => { toast(tr('Chave trocada.')); setStep('conta') }} />
        : at === 'maquina' && account ? <Instances key={account.id} pc={pc} account={account} current={linked?.uid} found={found} onFound={setFound} />
        : <Accounts list={list} chosen={account?.id} onChoose={id => { setChosen(id); setFound(undefined) }} onKey={id => { setChosen(id); setStep('chave') }} />}
    </Sheet>
  )
}

function Accounts({ list, chosen, onChoose, onKey }: { list: CloudAccount[]; chosen?: string; onChoose(id: string): void; onKey(id: string): void }) {
  const t = useT(), send = useCloudSend(), { machines } = useMachines(), now = useNow(60)
  const remove = (account: CloudAccount) => attempt(async () => {
    const names = account.machines.map(id => machines.find(machine => machine.id === id)?.name ?? id).join(', ')
    if (!await confirmDialog(tr('Desconectar {{name}}?', { name: account.name }), names ? tr('O OTG apaga a chave e deixa de ligar e parar {{machines}}. As máquinas continuam como estão.', { machines: names }) : tr('O OTG apaga a chave. As máquinas continuam como estão.'), tr('Desconectar'), true)) return
    await send('cloud/accounts/' + encodeURIComponent(account.id), undefined, 'DELETE')
    toast(tr('{{name}} foi desconectada. Revogue a chave também no provedor.', { name: account.name }))
  })
  return (
    <div role="radiogroup" aria-label={t('Contas conectadas')} className="grid gap-2">{list.map(account => { const state = accountStates[account.state]; return (
      <div key={account.id} className={cn('flex items-start gap-1 rounded-lg border pr-1', chosen === account.id && 'border-accent bg-accent-soft')}>
        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3 px-3 py-2.5 text-sm"><input type="radio" name="conta" checked={chosen === account.id} onChange={() => onChoose(account.id)} className="mt-0.5 size-4 shrink-0 accent-accent" />
          <span className="grid min-w-0 gap-0.5"><span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium [overflow-wrap:anywhere]">{account.name}</span><Badge tone={state.tone}>{t(state.label)}</Badge></span>
            <span className="text-[0.8rem] text-muted">{[account.name === providerName(account.provider) ? '' : providerName(account.provider), t('chave terminada em {{tail}}', { tail: account.tail }), account.expiresAt ? account.expiresAt < now ? t('venceu {{when}}', { when: when(account.expiresAt) }) : t('vale até {{when}}', { when: when(account.expiresAt) }) : ''].filter(Boolean).join(' · ')}</span></span></label>
        <div className="flex py-1"><IconButton icon={KeyRound} label={t('Trocar a chave de {{name}}', { name: account.name })} onClick={() => onKey(account.id)} /><IconButton icon={Trash2} label={t('Desconectar {{name}}', { name: account.name })} onClick={() => void remove(account)} /></div>
      </div>
    ) })}</div>
  )
}

/** As máquinas que a conta vê. O OTG só sugere: quem olha o nome, o IP e a região é quem diz que é esta. */
function Instances({ pc, account, current, found, onFound }: { pc: string; account: CloudAccount; current?: string; found?: CloudFound; onFound(found: CloudFound): void }) {
  const t = useT(), { data, error, refetch } = useInstances(account.id), { machines } = useMachines()
  if (!data) return error ? <Trouble error={error} pc={pc} what={t('Não deu para ler as máquinas desta conta.')} retry={refetch} /> : <Waiting />
  const nameOf = (id: string) => machines.find(machine => machine.id === id)?.name ?? id, mine = (item: CloudFound) => item.suggests?.find(one => one.machine === pc)
  const rank = (item: CloudFound) => item.uid === current ? 0 : mine(item) || item.claims?.includes(pc) ? 1 : item.machine ? 3 : 2, items = data.items.filter(item => item.state !== 'deleted').sort((a, b) => rank(a) - rank(b))
  const why = { uid: t('A própria máquina diz que é esta'), ip: t('Mesmo IP'), name: t('Mesmo nome') }
  return (
    <div className="grid gap-3">
      {items.length ? <div role="radiogroup" aria-label={t('Máquinas no provedor')} className="grid gap-2">{items.map(item => { const claims = item.claims?.includes(pc) === true, taken = item.machine && item.machine !== pc && !claims ? item.machine : undefined, hint = mine(item), state = cloudStates[item.state]; return (
        <label key={item.uid} className={cn(choice, found?.uid === item.uid && 'border-accent bg-accent-soft')}><input type="radio" name="maquina" disabled={Boolean(taken)} checked={found?.uid === item.uid} onChange={() => onFound(item)} className="mt-0.5 size-4 shrink-0 accent-accent" />
          <span className="grid min-w-0 flex-1 gap-0.5"><span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium [overflow-wrap:anywhere]">{item.name}</span><Badge tone={state.tone}>{t(state.label)}</Badge></span>
            <span className="text-[0.8rem] text-muted [overflow-wrap:anywhere]"><span className="font-mono">{item.publicIps[0] ?? t('sem IP público')}</span>{[item.region, item.size].filter(Boolean).map(part => ' · ' + part)}</span>
            {taken ? <span className="text-[0.8rem]">{t('Já é {{machine}} no painel.', { machine: nameOf(taken) })}</span> : claims ? <span className="text-[0.8rem]">{t('É {{machine}} no painel. Escolha só se este OTG roda mesmo nela.', { machine: nameOf(item.machine!) })}</span> : item.uid === current ? <span className="text-[0.8rem] text-accent">{t('É a vinculada hoje.')}</span> : hint ? <span className="text-[0.8rem] text-accent">{why[hint.by]}</span> : null}</span></label>
      ) })}</div> : <Hint role="status">{t('Esta conta não mostra nenhuma máquina. Confira as regiões e as permissões da chave.')}</Hint>}
      {data.failed.length ? <div role="status" className="grid gap-1 rounded-lg bg-surface-2 px-3 py-2 text-sm"><p>{t('Não deu para procurar em tudo:')}</p><ul className="grid list-disc gap-0.5 pl-5 text-muted">{data.failed.map(({ where, reason }) => <li key={where}><span className="font-mono text-[0.8rem]">{where}</span>: {said(reason)}</li>)}</ul></div> : null}
      <Hint className="text-xs">{t('Confira o nome, o IP e a região: é esta máquina que vai parar e ligar.')}</Hint>
    </div>
  )
}
