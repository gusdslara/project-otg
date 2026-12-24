import { textDialog } from '@/features/shell/feedback'
import { ApiError, rootRequest } from '@/lib/api'
import { native } from '@/lib/native'
import { access } from './access'

/** Só quem entrou com a senha do site pode confirmá-la de novo; os outros aparelhos são liberados por ele. */
export const canElevate = () => access.get().passwordLogin && !native()
export const NEEDS_RELEASE = 'Este aparelho ainda não foi liberado. Entre no console pelo navegador, com a senha do site, e libere o terminal dele em Ajustes, na lista de aparelhos.'

const TERMINAL = 'O terminal e a lista de aparelhos dão controle total do PC.'
async function ask(why: string): Promise<boolean> {
  let hint = why + ' A confirmação vale por 1 hora e se renova com o uso.'
  for (;;) {
    const password = await textDialog({ title: 'Confirme a sua senha', label: 'Senha do site', password: true, confirm: 'Confirmar', hint })
    if (!password) return false
    try { await rootRequest(access.get().devices[0]!, 'elevate', { password }, { keepSession: true }); return true }
    catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || !/senha inválida/i.test(error.message)) throw error
      hint = 'Senha incorreta. Tente de novo.'
    }
  }
}
let asking: Promise<boolean> | undefined
/** why: o que a senha libera, dito na janela que a pede. */
export function elevate(why = TERMINAL): Promise<boolean> {
  if (!canElevate()) return Promise.reject(new Error(NEEDS_RELEASE))
  return asking ??= ask(why).finally(() => { asking = undefined })
}
export const refused = (error: unknown) => error instanceof ApiError && error.status === 403
/** O 403 que o próprio servidor diz ser falta da senha (elevate: true); os outros 403 são recusa de verdade. */
export const asksPassword = (error: unknown) => refused(error) && (error as ApiError).body.elevate === true
/** Faz a chamada; se o PC exigir a senha, pergunta uma vez e repete. why é o que a janela da senha explica; when, qual recusa pede a senha. */
export async function withElevation<T>(call: () => Promise<T>, why?: string, when = refused): Promise<T> {
  const denied = Symbol('denied')
  const result = await call().catch((error: unknown) => { if (when(error)) return denied; throw error })
  if (result !== denied) return result as T
  if (!await elevate(why)) throw new Error('Sem a senha não dá para continuar.')
  return call()
}
