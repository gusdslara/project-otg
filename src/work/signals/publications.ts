import { publicationsIn } from '../../engine/publication.ts'
import type { Signal } from '../signal.ts'

/** A publication goes on without the OTG, so after a fall it may run with no card in course to tell about it. */
export const publications: Signal = {
  everyMs: 10_000, failed: { text: 'Não deu para conferir se há uma publicação em andamento.' }, firm: true,
  read({ config, services }) {
    if (typeof config.database !== 'string' || config.database === ':memory:') return []
    const told = services.cards?.running().filter(({ publishing }) => publishing).length ?? 0
    return publicationsIn(config.database + '.publicacoes').slice(told).map(({ since }) => ({ kind: 'publishing' as const, what: { text: 'Uma publicação em andamento' }, project: null, since }))
  },
}
