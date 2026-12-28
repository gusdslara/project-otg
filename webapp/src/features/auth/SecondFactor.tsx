import { Download } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { encode } from 'uqr'
import { Copy } from '@/components/Copy'
import { Field, Hint, Input, Skeletons } from '@/components/ui/basics'
import { Button } from '@/components/ui/button'
import { attempt, copy } from '@/features/shell/feedback'
import { errorText, rootRequest } from '@/lib/api'
import { useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'

/** O QR nasce aqui no navegador: o segredo não passa por serviço nenhum. Sempre preto no branco, que é o que a câmera lê. */
function Qr({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const code = encode(value, { border: 3 })
    return { size: code.size, path: code.data.flatMap((row, y) => row.flatMap((dark, x) => dark ? ['M' + x + ' ' + y + 'h1v1h-1z'] : [])).join('') }
  }, [value])
  return <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="w-52 max-w-full justify-self-center rounded-xl border"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#000" /></svg>
}
/** Os códigos de reserva aparecem uma vez só. */
function Recovery({ codes, done }: { codes: string[]; done(): void }) {
  const t = useT()
  const save = () => {
    const url = URL.createObjectURL(new Blob([codes.join('\n') + '\n'], { type: 'text/plain' })), link = document.createElement('a')
    link.href = url; link.download = 'otg-codigos-de-reserva.txt'; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  return (
    <div className="grid gap-4">
      <p role="status" className="text-sm">{t('Segundo fator ligado. Guarde estes códigos de reserva fora deste aparelho: cada um entra uma vez no lugar do aplicativo, e eles não aparecem de novo.')}</p>
      <ul aria-label={t('Códigos de reserva')} className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xl bg-surface-2 p-3 font-mono text-sm max-[22rem]:grid-cols-1">{codes.map(code => <li key={code}>{code}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><Button icon={Download} onClick={save}>{t('Baixar')}</Button><Button onClick={() => void copy(codes.join('\n'))}>{t('Copiar todos')}</Button><Button variant="primary" className="ml-auto" onClick={done}>{t('Já guardei')}</Button></div>
    </div>
  )
}
/** Liga o segundo fator: QR, a chave escrita para quem não tem câmera, um código para provar e os códigos de reserva. */
export function SecondFactor({ device, done, cancel, cancelLabel }: { device: Device; done(): void; cancel(): void; cancelLabel: string }) {
  const t = useT()
  const [secret, setSecret] = useState<{ uri: string; secret: string }>()
  const [codes, setCodes] = useState<string[]>()
  const [failed, setFailed] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let gone = false
    // No StrictMode o efeito roda duas vezes: o segundo pedido troca o segredo, e vale o último que chegou.
    const timer = setTimeout(() => { void rootRequest<{ uri: string; secret: string }>(device, 'me/totp', { step: 'begin' }).then(found => { if (!gone) setSecret(found) }, (error: unknown) => { if (!gone) setFailed(errorText(error)) }) })
    return () => { gone = true; clearTimeout(timer) }
  }, [device])
  if (codes) return <Recovery codes={codes} done={done} />
  if (failed) return <div className="grid gap-3"><p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{failed}</p><Button className="justify-self-start" onClick={cancel}>{cancelLabel}</Button></div>
  if (!secret) return <Skeletons count={1} className="h-52" />
  const finish = () => attempt(async () => {
    setBusy(true)
    try { setCodes((await rootRequest<{ recovery: string[] }>(device, 'me/totp', { step: 'finish', code: code.trim() })).recovery) } finally { setBusy(false) }
  })
  return (
    <form className="grid gap-4" onSubmit={event => { event.preventDefault(); void finish() }}>
      <Hint>{t('Leia o QR com um aplicativo autenticador, como Google Authenticator, Aegis ou 1Password.')}</Hint>
      <Qr value={secret.uri} label={t('QR do segundo fator')} />
      <div className="grid gap-1 text-sm"><span className="text-muted">{t('Sem câmera, digite esta chave no aplicativo:')}</span><Copy value={secret.secret} label={t('Copiar a chave')} className="font-mono"><span className="min-w-0 break-all">{secret.secret.match(/.{1,4}/g)?.join(' ')}</span></Copy></div>
      <Field label={t('Código que o aplicativo mostra')}><Input className="font-mono tracking-widest" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required value={code} onChange={event => setCode(event.target.value)} /></Field>
      <div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={cancel}>{cancelLabel}</Button><Button type="submit" variant="primary" busy={busy}>{t('Ligar o segundo fator')}</Button></div>
    </form>
  )
}
