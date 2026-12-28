import { access } from '@/features/auth/access'
import { rootRequest } from '@/lib/api'
import type { Capability } from '@/lib/contract'
import { tr } from '@/lib/i18n'
import { attempt, onAccessRequest, toast } from './feedback'

/** "Pedir acesso": avisa os administradores do que faltou, e em qual máquina. */
export const requestAccess = (machine: string, capability: Capability) => attempt(async () => {
  const device = access.get().devices.find(item => item.id === machine) ?? access.get().devices[0]
  if (!device) return
  await rootRequest(device, 'me/request-access', { machine, capability })
  toast(tr('Pedido enviado aos administradores.'))
})
onAccessRequest(error => { if (error.body.capability) void requestAccess(error.machine, error.body.capability) })
