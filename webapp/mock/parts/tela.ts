// Tela: a área de trabalho remota e, com a trava fechada, os aparelhos por adb. O canal binário não é simulado: o bilhete não leva a lugar nenhum, e e2e/tela.spec.ts põe uma tela falsa no lugar.
import type { DesktopState } from '../../../shared/contract.ts'
import { Fail, sleep, STEP, type Part, type Pc } from '../core'
import { person } from './contas'

const GB = 1024 ** 3
const stateOf = (pc: Pc): DesktopState => pc.data.desktop ??= { state: 'missing', viewer: null, idleStopMs: 15 * 60_000, clipboard: false, install: { downloadBytes: 540 * 1024 ** 2, ramBytes: 0.7 * GB } }
const change = (pc: Pc, next: Partial<DesktopState>) => { pc.data.desktop = { ...stateOf(pc), ...next }; pc.hub.publish('desktop', { desktop: pc.data.desktop }) }
export const tela: Part = {
  host: {
    'GET devices/adb': () => ({ items: [] }),
    'POST devices/adb': () => { throw new Fail(404, 'Aparelho não encontrado.') },
    'GET desktop': ({ pc }) => ({ desktop: stateOf(pc) }),
    'POST desktop': async ({ pc, body }) => {
      const now = stateOf(pc)
      if (now.state === 'missing') throw new Fail(409, 'A área de trabalho não está instalada nesta máquina.')
      if (body.action === 'stop') { change(pc, { state: 'off', viewer: null, clipboard: false }); return { ok: true } }
      if (now.viewer && now.viewer.id !== person().id && !body.take) throw new Fail(409, now.viewer.name + ' está usando agora.', { template: '{{name}} está usando agora.', params: { name: now.viewer.name }, viewer: now.viewer })
      change(pc, { state: 'starting' })
      await sleep(STEP * 6)
      change(pc, { state: 'on', viewer: { id: person().id, name: person().name }, clipboard: body.clipboard === true })
      return { channel: 'exemplo', ticket: 'bilhete-de-exemplo', expiresAt: Date.now() + 30_000 }
    },
  },
  control: { desktop: (body, pc) => change(pc, body.change) },
}
