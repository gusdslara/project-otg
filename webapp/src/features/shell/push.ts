import { ApiError, rootRequest } from '@/lib/api'
import { createStore } from '@/lib/store'
import type { Device } from '@/lib/types'

/** Ligado quando o relay avisa este navegador mesmo com o console fechado. */
export const pushOn = createStore(false)
const manager = async () => (await navigator.serviceWorker?.getRegistration().catch(() => undefined))?.pushManager

/** Inscreve o navegador. Devolve false quando só dá para avisar com a página aberta (relay sem push, navegador sem suporte). */
export async function subscribePush(device: Device): Promise<boolean> {
  const push = await manager()
  if (!push) return false
  try {
    const { publicKey } = await rootRequest<{ publicKey: string }>(device, 'push')
    const options = { userVisibleOnly: true, applicationServerKey: publicKey }
    const subscription = await push.subscribe(options).catch(async (error: unknown) => {
      // O relay trocou de chave: a inscrição antiga não serve mais.
      const old = await push.getSubscription()
      if (!old) throw error
      await old.unsubscribe()
      return push.subscribe(options)
    })
    await rootRequest(device, 'push', { action: 'subscribe', subscription: subscription.toJSON() })
    pushOn.set(true)
    return true
  } catch (error) {
    pushOn.set(false)
    if (error instanceof ApiError && error.status === 401) throw error
    return false
  }
}
export async function unsubscribePush(device: Device | undefined) {
  pushOn.set(false)
  const subscription = await (await manager())?.getSubscription().catch(() => null)
  if (!subscription) return
  if (device) await rootRequest(device, 'push', { action: 'unsubscribe', endpoint: subscription.endpoint }).catch(() => {})
  await subscription.unsubscribe().catch(() => false)
}
