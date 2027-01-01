import type { Ready } from '../../shared/contract.ts'
import { relayOf } from '../channel/dial.ts'
import { HttpError, reply } from '../common.ts'
import type { ModuleFactory } from '../modules.ts'
import { unavailable } from '../routes.ts'

const NOT_YET = 'Esta versão do OTG ainda não liga aparelhos por adb.'

/**
 * Android devices this machine reaches by adb, through the app. What is decided before a device is touched is here and in the dispatch: who
 * may, the lock, and that only the app asks. The ports and the adb itself come next (docs/aparelhos-adb.md, stage 2).
 */
export const devicesModule: ModuleFactory = context => ({
  routes: {
    'GET devices/adb': () => reply({ items: [] }),
    'POST devices/adb'({ body, channel }) {
      if (body?.action === 'close') throw new HttpError(404, 'Aparelho não encontrado.')
      // The relay only gives a channel to the credential of an app.
      if (!channel || !relayOf(context.config)) throw new HttpError(409, 'Um aparelho só se liga pelo aplicativo do OTG, com a máquina ligada ao painel.')
      return unavailable(NOT_YET)
    },
  },
  features() {
    const no = (reason: string): { devices: Ready } => ({ devices: { ready: false, reason } }), channels = context.relayChannels()
    if (!relayOf(context.config)) return no('Os aparelhos por adb só se ligam pelo painel, e esta máquina não está ligada a um.')
    if (channels && !channels.includes('devices')) return no('Atualize o OTG do painel: o dele ainda não liga aparelhos por adb.')
    return no(NOT_YET)
  },
})
