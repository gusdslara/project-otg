import { desktopOf } from '../../desktop/index.ts'
import { inHere, logins } from '../logins.ts'
import type { Signal } from '../signal.ts'

/** The desktop with somebody looking. One that is only on turns itself off, and holds nothing. */
export const desktop: Signal = {
  failed: { text: 'Não deu para conferir a área de trabalho.' },
  read: context => { const viewer = desktopOf(context)?.viewer(); return viewer ? [{ kind: 'desktop', what: { text: 'Área de trabalho aberta' }, project: null, owner: viewer }] : [] },
}

/** Somebody at the screen of the machine itself, until the system says that nobody touches it. */
export const screens: Signal = {
  everyMs: 15_000, failed: { text: 'Não deu para conferir quem está na tela desta máquina.' },
  read: async () => (await logins() ?? []).filter(login => ['x11', 'wayland', 'mir'].includes(login.type) && login.class === 'user' && inHere(login) && !login.idle)
    .map(({ user }) => ({ kind: 'desktop' as const, what: { text: 'Área de trabalho em uso por {{user}}', params: { user } }, project: null })),
}
