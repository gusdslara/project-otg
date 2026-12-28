import { access } from '@/features/auth/access'
import { ApiError, request } from '@/lib/api'
import { tr } from '@/lib/i18n'
import type { Device } from '@/lib/types'

let boardDevice: Device | undefined
/** Quadros são da conta do GitHub, não de uma máquina: se um não puder responder, outro responde. */
export async function github<T = Record<string, unknown>>(action: string, args: { project?: string } & Record<string, unknown> = {}, device?: Device): Promise<T> {
  const body = { action, ...args }
  if (args.project && device) return request<T>(device, 'github', body)
  const order = [...new Set([boardDevice, ...access.get().devices].filter((d): d is Device => Boolean(d)))]
  let first: unknown
  for (const candidate of order) {
    try { const result = await request<T>(candidate, 'github', body); boardDevice = candidate; return result }
    catch (error) { first ??= error }
  }
  throw first ?? new ApiError(tr('Nenhuma máquina pareada.'), 0)
}
