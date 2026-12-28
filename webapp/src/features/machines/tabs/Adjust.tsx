import { ArrowUpCircle, LockOpen, Lock, Server, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { Address, machineRoles } from '@/components/Origin'
import { Facts, Hint, Section } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { AlwaysSection } from '@/features/always/AlwaysSection'
import { ProviderSection } from '@/features/cloud/ProviderSection'
import { runOp } from '@/features/ops/run'
import { EnergySection } from '@/features/power/EnergySection'
import { DevicesSection } from '@/features/settings/DevicesSection'
import { PcSettings } from '@/features/settings/PcSettings'
import { attempt, toast } from '@/features/shell/feedback'
import { openSheet } from '@/features/shell/sheets'
import { rootRequest, said } from '@/lib/api'
import type { Feature } from '@/lib/contract'
import { msg, tr, useT } from '@/lib/i18n'
import { useDevice, useDevices } from '@/live/hooks'
import { machinesKey, type MachineView } from '@/live/machines'
import type { MachineTabProps } from '../MachinesPage'
import { opsLock } from '../UnitRow'
import { IdentityForm, LimitsForm } from './AdjustForms'
import { confirmName } from './confirm-name'
import { isNewer } from '../../../../../shared/version'

/** Quem é a máquina, quando ela avisa, o OTG dela, o que está liberado, os aparelhos e os ajustes que valem só nela. */
export default function AdjustTab({ machine }: MachineTabProps) {
  const t = useT()
  const device = useDevice(machine.id)
  const online = Boolean(device) && machine.state === 'online', manages = machine.can.includes('machines.manage')
  return (
    <div className="grid max-w-3xl gap-9">
      {manages ? <IdentityForm key={[machine.name, machine.role, machine.address].join()} machine={machine} />
        : <Section title={t('Esta máquina')} icon={Server}><Facts items={[[t('Nome'), machine.name], [t('Papel'), t(machineRoles[machine.role]?.label ?? machineRoles.other.label)], [t('Endereço'), machine.address ? <Address machine={machine} /> : '']]} /></Section>}
      {online && !machine.outdated && machine.limits && manages ? <LimitsForm key={JSON.stringify(machine.limits)} machine={machine} limits={machine.limits} /> : null}
      {machine.otg && machine.state !== 'waiting' ? <OtgSection machine={machine} /> : null}
      <AlwaysSection machine={machine} />
      <ProviderSection machine={machine} />
      <EnergySection machine={machine} />
      {online && !machine.outdated && machine.features ? <OpenSection features={machine.features} /> : null}
      {online ? <><DevicesSection device={device!} />{machine.can.includes('settings.manage') ? <PcSettings device={device!} /> : null}</> : <Hint>{t('Aparelhos e integrações aparecem quando a máquina conectar.')}</Hint>}
      {manages && device?.prefix !== '' ? <RemoveSection machine={machine} /> : null}
    </div>
  )
}

function OtgSection({ machine }: { machine: MachineView }) {
  const t = useT()
  const { version, latest } = machine.otg!, news = isNewer(latest, version), lock = opsLock(machine)
  const online = machine.state === 'online', may = machine.can.includes('machines.manage')
  return (
    <Section title={t('Versão do OTG')} icon={ArrowUpCircle}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"><p className="min-w-0 flex-1 basis-52"><span className="font-mono">{version}</span> <span className="text-muted">{news ? t('tem a {{version}}', { version: latest }) : latest ? t('é a mais nova') : ''}</span></p>
        {!online || !may ? null : machine.outdated ? <Button variant="tonal" onClick={() => openSheet('conectar', machine.id)}>{t('Como atualizar')}</Button>
          : news ? <Button variant="tonal" icon={ArrowUpCircle} disabled={Boolean(lock)} title={lock} onClick={() => void runOp(machine, 'otg.update', { version: latest })}>{t('Atualizar para {{version}}', { version: latest })}</Button> : null}</div>
    </Section>
  )
}

const helper: { id: Feature; label: string; hint: string }[] = [
  { id: 'inspect', label: msg('Leitura com root'), hint: msg('Ver contêineres, sites, logs e regras do firewall.') },
  { id: 'admin', label: msg('Mudanças com root'), hint: msg('Atualizar o sistema, criar swap, mexer no firewall e no ssh.') },
]
const locks: { id: Feature; label: string; hint: string }[] = [
  { id: 'ops', label: msg('Operações pelo painel'), hint: msg('Instalar, atualizar, parar e reiniciar; gravar arquivos do projeto e mudar chaves e ajustes.') },
  { id: 'terminal', label: msg('Terminal'), hint: msg('Abrir um terminal desta máquina no navegador.') },
  { id: 'desktop', label: msg('Área de trabalho'), hint: msg('Ver e usar a tela desta máquina.') },
]
/** O que esta máquina deixa o painel fazer. Só para ver: nenhum botão daqui abre uma trava, senão ela não seria uma. */
function OpenSection({ features }: { features: NonNullable<MachineView['features']> }) {
  const t = useT()
  const list = (items: typeof helper) => <ul className="divide-y border-y">{items.map(({ id, label, hint }) => { const { ready, reason } = features[id], Icon = ready ? LockOpen : Lock; return (
    <li key={id} data-feature={id} className="flex items-start gap-3 py-2.5 text-sm"><Icon className={ready ? 'mt-0.5 size-4 shrink-0 text-accent' : 'mt-0.5 size-4 shrink-0 text-muted'} aria-hidden />
      <div className="min-w-0 flex-1"><p className="font-medium">{t(label)}</p><p className="text-[0.8rem] text-muted">{ready || !reason ? t(hint) : said({ text: reason })}</p></div><span className={ready ? 'text-accent' : 'text-muted'}>{ready ? t('liberado') : t('fechado')}</span></li>
  ) })}</ul>
  return (
    <Section title={t('O que está liberado')} icon={ShieldCheck}>
      <div className="grid gap-1.5"><h3 className="text-sm">{t('Ajudante com root')}</h3>{list(helper)}<Hint className="text-xs">{t('Só se libera no terminal da máquina: rode o instalador de novo e responda às duas perguntas.')}</Hint></div>
      <div className="grid gap-1.5"><h3 className="text-sm">{t('Travas')}</h3>{list(locks)}<Hint className="text-xs">{t('Só se muda no arquivo host.json, no terminal da máquina. Valem para todo mundo, até para quem administra.')}</Hint></div>
      <p role="note" className="flex items-start gap-3 rounded-lg bg-warn-soft px-3 py-2 text-sm"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0">{t('Uma trava fecha o painel, e não os agentes de IA: uma sessão roda como o mesmo usuário e pode fazer na máquina o que esse usuário faz. Começar e continuar sessões pelo painel não tem trava.')}</span></p>
      {!features.ops.ready && features.admin.ready ? <p role="note" className="flex items-start gap-3 rounded-lg bg-warn-soft px-3 py-2 text-sm"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /><span className="min-w-0">{t('As operações estão travadas no painel, mas o ajudante com root continua completo: qualquer programa do usuário Linux do OTG, inclusive um agente de IA, muda o sistema por ele. Para fechar isso também, rode o instalador de novo na máquina, com --helper read.')}</span></p> : null}
    </Section>
  )
}

function RemoveSection({ machine }: { machine: MachineView }) {
  const t = useT()
  const devices = useDevices(), device = useDevice(machine.id), queries = useQueryClient(), navigate = useNavigate()
  const remove = () => attempt(async () => {
    if (!await confirmName({ title: tr('Remover {{name}}?', { name: machine.name }), verb: tr('Remover'), name: machine.name, pc: machine.id, children: <p>{tr('Ela sai do painel e perde a conexão na hora. Os projetos, as conversas e o OTG continuam na máquina, e um código novo a traz de volta.')}</p> })) return
    await rootRequest(device ?? devices[0]!, 'machines/' + encodeURIComponent(machine.id), undefined, { method: 'DELETE' })
    toast(tr('{{name}} saiu do painel.', { name: machine.name }))
    void navigate('/maquinas', { replace: true }); await queries.invalidateQueries({ queryKey: machinesKey })
  })
  return (
    <Section title={t('Tirar do painel')} icon={Trash2}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><Hint className="min-w-0 flex-1 basis-60">{t('Nada é apagado na máquina.')}</Hint><Button variant="danger" onClick={() => void remove()}>{t('Remover do painel')}</Button></div>
    </Section>
  )
}
