import { KeyRound, Monitor, RotateCw, Smartphone, SquareTerminal } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Badge, Empty, Expires, Hint, Section, Tabs } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { access } from '@/features/auth/access'
import { CodeBlock } from '@/features/chat/CodeBlock'
import { isAsleep, isResting } from '@/features/cloud/moment'
import { EnrollmentCode } from '@/features/machines/add/EnrollmentCode'
import { attempt, toast } from '@/features/shell/feedback'
import { rootRequest } from '@/lib/api'
import { tr, useT } from '@/lib/i18n'
import { createStore, useStore } from '@/lib/store'
import { useDevice, useInventory } from '@/live/hooks'
import { useMachine } from '@/live/machines'
import { isTermux, onboardingCommands, type Env } from './onboarding'

// O código temporário vive só na memória, nunca na URL nem no armazenamento.
const enrollments = createStore(new Map<string, { code: string; expiresAt: number }>())
const forget = (pc: string) => enrollments.set(map => { const next = new Map(map); next.delete(pc); return next })

const Step = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => <div className="grid min-w-0 gap-1.5"><strong className="text-sm font-medium">{title}</strong>{hint ? <Hint>{hint}</Hint> : null}{children}</div>

/** Como conectar uma máquina, ou atualizar o OTG dela. Vive no painel lateral (lado=conectar:<máquina>). */
export function ConnectPc({ pc }: { pc: string }) {
  const t = useT()
  const device = useDevice(pc)
  const { passwordLogin } = useStore(access)
  const inventory = useInventory(pc)
  // Quem ainda não tem o OTG só precisa do comando de instalar.
  const machine = useMachine(pc), bare = machine.state === 'waiting'
  const saved = useStore(enrollments).get(pc)
  const [env, setEnv] = useState<Env>(() => isTermux(pc, device?.name ?? '') ? 'termux' : 'linux')
  const [busy, setBusy] = useState(false)
  const offline = Boolean(inventory.error) || !inventory.data
  const resting = offline && isAsleep(machine)
  const [wasOffline] = useState(offline)
  useEffect(() => { if (wasOffline && !offline) toast(tr('Máquina conectada.')) }, [wasOffline, offline])
  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => forget(pc), Math.max(0, saved.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [saved, pc])
  if (!device) return <Empty icon={Monitor} title={t('Máquina não encontrada')}>{t('Ela não está pareada com este navegador.')}</Empty>
  const canIssue = passwordLogin && device.prefix !== ''
  const commands = onboardingCommands(location.origin, pc, env)
  const route = 'hosts/' + encodeURIComponent(pc) + '/enrollment'
  const change = (work: () => Promise<void>) => attempt(async () => { setBusy(true); try { await work() } finally { setBusy(false) } })
  const issue = () => change(async () => {
    const result = await rootRequest<{ code: string; expiresAt?: number }>(device, route, {}, { method: 'POST' })
    enrollments.set(map => new Map(map).set(pc, { code: result.code, expiresAt: Number(result.expiresAt) || Date.now() + 600_000 }))
    toast(tr('Código temporário gerado (uso único, 10 min).'))
  })
  const revoke = () => change(async () => { await rootRequest(device, route, undefined, { method: 'DELETE' }); forget(pc); toast(tr('Código temporário revogado.')) })
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><Badge tone={offline ? 'warn' : 'done'}>{resting ? isResting(machine.power) ? t('Máquina parada') : t('Esperando a máquina') : offline ? t('Sem conexão') : t('Conectada')}</Badge><Button size="sm" icon={RotateCw} busy={inventory.isFetching} onClick={() => void inventory.refetch()}>{t('Verificar agora')}</Button></div>
      <Hint>{resting ? t('Esta máquina não está ligada agora. Os comandos abaixo só funcionam com ela ligada.') : offline ? t('O OTG verifica a cada 5 s e abre tudo sozinho assim que a máquina conectar.') : t('Esta máquina está conectada. Use os comandos abaixo para atualizar ou reinstalar.')}</Hint>
      <Tabs<Env> label={t('Ambiente')} value={env} onChange={setEnv} items={[{ id: 'linux', label: <><Monitor aria-hidden />Linux</> }, { id: 'termux', label: <><Smartphone aria-hidden />Termux (Android)</> }]} />
      {bare ? null : <Section title={t('Já instalado')} icon={SquareTerminal}>
        <Step title={t('Ligar de novo')} hint={env === 'termux' ? t('Se o Termux foi fechado ou o celular reiniciou. Não precisa de código.') : t('Verifica ou reinicia o serviço nesta máquina. Não precisa de código.')}><CodeBlock language="bash" code={commands.start} wrap /></Step>
        <Step title={t('Atualizar')} hint={t('Guarda uma cópia do banco, troca para a versão deste painel e volta sozinho se ela não se conectar. Não precisa de código.')}><CodeBlock language="bash" code={commands.update} wrap /></Step>
        <Step title={t('Descobrir o que falta')} hint={t('Confere o serviço, a conexão, a hora e os agentes, e diz o conserto de cada um.')}><CodeBlock language="bash" code={commands.check} /></Step>
      </Section>}
      <Section title={t('Instalar ou trocar a credencial')} icon={KeyRound}>
        <Hint>{t('O código vale 10 minutos e uma vez. A máquina o troca por uma credencial que só ela guarda, e a anterior deixa de valer.')}</Hint>
        {!canIssue ? <Hint>{t('Entre com a senha do console para gerar o código.')}</Hint> : saved ? <>
          <div className="flex flex-wrap items-center gap-2"><Badge tone="done">{t('Pronto para copiar')}</Badge><Expires until={saved.expiresAt} /><span className="ml-auto flex gap-2"><Button size="sm" busy={busy} onClick={() => void issue()}>{t('Gerar novo código')}</Button><Button size="sm" variant="danger" disabled={busy} onClick={() => void revoke()}>{t('Revogar código')}</Button></span></div>
          <EnrollmentCode command={commands.install} code={saved.code} expiresAt={saved.expiresAt} />
        </> : <Button variant="primary" icon={KeyRound} className="justify-self-start" busy={busy} onClick={() => void issue()}>{t('Gerar código seguro')}</Button>}
      </Section>
    </div>
  )
}
