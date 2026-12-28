import { textDialog } from '@/features/shell/feedback'
import { ApiError, onElevation, rootRequest, type Confirmation } from '@/lib/api'
import type { Device } from '@/lib/types'
import { tr } from '@/lib/i18n'
import { access } from './access'

/** O relay ou o acesso direto que não aceita a senha deste aparelho (0.3.1): só quem entrou pelo navegador libera. */
export const needsRelease = () => tr('Este aparelho ainda não foi liberado. Entre no console pelo navegador, com a senha do site, e libere o terminal dele em Ajustes, na lista de aparelhos.')

async function ask({ device, why, fresh }: Confirmation): Promise<boolean> {
  const lasts = fresh ? tr('A confirmação vale por 5 minutos.') : tr('A confirmação vale por 1 hora e se renova com o uso.')
  let hint = (why ? tr(why) + ' ' : '') + lasts
  for (;;) {
    const password = await textDialog({ title: tr('Confirme a sua senha'), label: tr('Senha do site'), password: true, confirm: tr('Confirmar'), hint })
    if (!password) return false
    try { await rootRequest(device as Device, 'elevate', { password }, { keepSession: true, password: false }); return true }
    catch (error) {
      if (!(error instanceof ApiError)) throw error
      // A 0.3.1 só confirma a senha de quem entrou com ela; um aparelho pareado recebe outra recusa.
      if ([403, 404, 405, 501].includes(error.status) || (error.status === 401 && !/inválida|incorreta/i.test(error.body.template ?? error.message))) throw new Error(needsRelease(), { cause: error })
      if (error.status !== 401) throw error
      hint = tr('Senha incorreta. Tente de novo.')
    }
  }
}
/** Uma janela por vez, por credencial: três chamadas recusadas juntas perguntam uma vez só. */
const asking = new Map<string, Promise<boolean>>()
function elevation(input: Confirmation): Promise<boolean> {
  const open = asking.get(input.device.token)
  if (open) return open
  const next = ask(input).finally(() => { asking.delete(input.device.token) })
  asking.set(input.device.token, next)
  return next
}
/** Toda chamada passa por aqui quando o servidor pede a senha (lib/api). Vale no navegador e dentro do app. */
onElevation(elevation)

/** Para uma tela que mostra o botão "Confirmar senha" no lugar do conteúdo. */
export const elevate = (device: Pick<Device, 'prefix' | 'token'> = access.get().devices[0]!, why?: string) => elevation({ device, why, fresh: false })
