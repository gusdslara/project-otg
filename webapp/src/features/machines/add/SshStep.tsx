import { CircleCheck, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { Field, Hint, Input, Mono, Select, Toggle } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { CodeBlock } from '@/features/chat/CodeBlock'
import { ApiError, errorText, request, said } from '@/lib/api'
import type { SshProbe } from '@/lib/contract'
import { bytes } from '@/lib/format'
import { useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import type { MachineView } from '@/live/machines'

const USUAL = 'ubuntu'
export interface Reached { from: string; probe: SshProbe; checked: boolean }
/** Onde ela está e quem chega até lá. Só vale depois de testar e de a pessoa conferir a impressão digital. */
/** entry: não é para instalar, e sim para entrar por ssh numa máquina que já está aqui. O endereço que ela informa é só o ponto de partida: o da rede interna pode não servir. */
export function SshStep({ machines, deviceOf, reached, onReached, entry }: { entry?: { address?: string; port?: number }; machines: MachineView[]; deviceOf(id: string): Device | undefined; reached?: Reached; onReached(next?: Reached): void }) {
  const t = useT()
  const [from, setFrom] = useState(machines[0]?.id ?? '')
  const [address, setAddress] = useState(entry?.address ?? ''), [user, setUser] = useState(''), [port, setPort] = useState(String(entry?.port ?? 22))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ text: string; key?: string }>()
  // Mudar qualquer coisa invalida o que foi conferido: seria outra máquina.
  const edit = (set: (value: string) => void) => (event: { target: { value: string } }) => { set(event.target.value); setFailed(undefined); onReached(undefined) }
  const ready = Boolean(address.trim() && user.trim() && port)
  const test = async () => {
    const device = deviceOf(from)
    if (!device || !ready) return
    setBusy(true); setFailed(undefined); onReached(undefined)
    try { onReached({ from, checked: false, probe: await request<SshProbe>(device, 'ssh', { action: 'probe', name: address.trim(), address: address.trim(), user: user.trim(), port: Number(port) }, { timeout: 45_000 }) }) }
    catch (error) { if (!(error instanceof ApiError && error.body.cancelled)) setFailed({ text: errorText(error), key: error instanceof ApiError && typeof error.body.publicKey === 'string' ? error.body.publicKey : undefined }) }
    finally { setBusy(false) }
  }
  const probe = reached?.probe
  return (
    <div className="grid gap-3">
      <Field label={entry ? t('Entrar a partir de') : t('Instalar a partir de')} hint={entry ? t('A máquina que tem a sua chave de ssh ou o seu ssh-agent.') : t('Uma máquina que já está aqui e alcança a nova por ssh.')}><Select value={from} onChange={edit(setFrom)}>{machines.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)}</Select></Field>
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-3">
        <Field label={t('Endereço')}><Input value={address} onChange={edit(setAddress)} placeholder="203.0.113.20" autoComplete="off" autoCapitalize="none" spellCheck={false} inputMode="url" /></Field>
        <Field label={t('Porta')}><Input type="number" min={1} max={65535} value={port} onChange={edit(setPort)} /></Field>
      </div>
      <Field label={t('Usuário do ssh')}><Input value={user} onChange={edit(setUser)} placeholder={USUAL} autoComplete="off" autoCapitalize="none" spellCheck={false} /></Field>
      <Button className="justify-self-start" busy={busy} disabled={!ready} onClick={() => void test()}>{t('Testar conexão')}</Button>
      {failed ? <div role="alert" className="grid gap-2 rounded-lg bg-danger-soft px-3 py-2 text-sm"><p>{failed.text}</p>{failed.key ? <CodeBlock code={failed.key} wrap /> : null}</div> : null}
      {probe ? <div role="status" className="grid gap-2 rounded-lg border p-3 text-sm">
        <p className="flex items-start gap-2 font-medium">{entry || (probe.supported && !probe.hasOtg) ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />}
          {[probe.os.name, probe.cores ? t('{{count}} núcleos', { count: probe.cores }) : '', probe.ram ? bytes(probe.ram) : ''].filter(Boolean).join(', ')}</p>
        {entry ? <p>{probe.root ? t('Esta conta usa o sudo sem senha.') : t('Nesta conta o sudo pede senha ou não existe.')}</p> : probe.reason ? <p>{said(probe.reason)}</p> : null}
        {probe.hasOtg && !entry ? <p>{t('Este usuário de lá já tem um OTG.')}</p> : null}
        {probe.supported || entry ? <>
          <p className="grid gap-0.5"><span className="text-muted">{t('Impressão digital')}</span><Mono className="text-ink [overflow-wrap:anywhere]">{probe.target.fingerprint}</Mono></p>
          <Hint>{t('Confira com a do servidor. No terminal dele, ou no console do provedor:')}</Hint>
          <CodeBlock language="bash" code="for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf $f; done" wrap />
          <Toggle label={t('É a mesma impressão digital')} hint={t('Se for outra, pode ser outra máquina no caminho. Não continue.')} checked={reached.checked} onChange={checked => onReached({ ...reached, checked })} />
        </> : null}
      </div> : null}
    </div>
  )
}
