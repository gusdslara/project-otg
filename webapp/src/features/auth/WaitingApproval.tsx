import { Smartphone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { msg, useT } from '@/lib/i18n'
import type { Device } from '@/lib/types'
import { useDevices, usePcStatus } from '@/live/hooks'

/** O que a máquina e o relay respondem a um aparelho pareado por código que ninguém aprovou ainda. */
export const PENDING = msg('Espere um administrador aprovar este aparelho.')
/** O id de um aparelho é o resumo da credencial dele. O começo, em dois grupos, é o que as duas pessoas comparam na tela. */
export const deviceCode = (id: string) => (id.slice(0, 4) + '-' + id.slice(4, 8)).toUpperCase()
/** O mesmo código, do lado de quem tem a credencial. Ela não sai daqui. */
async function ownCode(token: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return deviceCode([...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''))
}

/** No topo, enquanto este aparelho espera: o código que quem aprova também vê. */
export function WaitingApproval() {
  return useDevices().map(device => <Waiting key={device.id} device={device} />)
}
function Waiting({ device }: { device: Device }) {
  const t = useT()
  const waits = usePcStatus(device.id).error === PENDING
  const [code, setCode] = useState('')
  useEffect(() => {
    if (!waits) return
    let gone = false
    void ownCode(device.token).then(value => { if (!gone) setCode(value) })
    return () => { gone = true }
  }, [waits, device.token])
  if (!waits) return null
  return (
    <p role="status" className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 bg-warn-soft px-4 py-1.5 text-center text-sm">
      <Smartphone className="size-4 shrink-0 text-warn" aria-hidden />
      <span>{t('Este aparelho espera a aprovação de um administrador em {{machine}}.', { machine: device.name })}</span>
      {code ? <span>{t('Código para conferir com ele:')} <strong className="whitespace-nowrap font-mono">{code}</strong></span> : null}
    </p>
  )
}
