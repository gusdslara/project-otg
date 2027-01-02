// O primeiro uso e o tutorial de cada conta, e a versão nova do painel.
import type { GuideChange, GuideState, Updates } from '../../../shared/guide'
import type { Part } from '../core'

const VERSION = '0.22.0', LATEST = '0.23.0'
const NOTES = '- **Instaladores prontos**: um arquivo para cada sistema, sem clonar o projeto.\n- **Primeiros passos**: da conta criada à primeira conversa, com cada passo conferido.\n\n**Correções**\n\n- O terminal volta à mesma linha depois de trocar de tela.'
/** Quem já configurou e já respondeu ao convite: é como a maioria usa, e as outras telas se testam sem nada por cima. */
const settled = (): GuideState => ({ firstUse: { state: 'done', step: null, skipped: [] }, tutorial: { seen: [], last: null, offered: true, finishedAt: null } })
let state = settled(), updates: Partial<Updates> = {}, published = false
const told = (): Updates => ({ version: VERSION, at: Date.now() - 3_600_000, notes: [], how: 'docker', ...(published ? { latest: LATEST, notes: [{ version: LATEST, text: NOTES }] } : {}), ...updates })

export const guia: Part = {
  relay: {
    'GET guide': () => ({ ...state }),
    'PATCH guide': ({ body }) => {
      const { firstUse, tutorial } = body as GuideChange, old = state.tutorial
      state = {
        firstUse: { ...state.firstUse, ...firstUse },
        tutorial: {
          seen: [...new Set([...tutorial?.restart ? [] : old.seen, ...tutorial?.see ?? []])].filter(id => !tutorial?.unsee?.includes(id)),
          last: tutorial?.last ?? (tutorial?.restart ? null : old.last), offered: tutorial?.offered ?? old.offered,
          finishedAt: tutorial?.restart ? null : tutorial?.finished ? old.finishedAt ?? Date.now() : old.finishedAt,
        },
      }
      return { ...state }
    },
    'GET updates': () => ({ ...told() }),
    'POST updates': () => ({ ...told(), at: Date.now() }),
  },
  control: {
    // {pending}: a conta acabou de ser criada. {guide}: qualquer outro ponto do guia ou do tutorial.
    guide: body => { state = body.pending ? { ...settled(), firstUse: { state: 'pending', step: null, skipped: [] }, tutorial: { ...settled().tutorial, offered: false } } : { firstUse: { ...state.firstUse, ...body.firstUse }, tutorial: { ...state.tutorial, ...body.tutorial } } },
    // {published, how, machine, failed, off, version}: o que o painel sabe das versões.
    updates: ({ published: on, ...rest }) => { published = on ?? published; updates = { ...updates, ...rest } },
  },
  reset() { state = settled(); updates = {}; published = false },
}
