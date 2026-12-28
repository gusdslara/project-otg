import type { BusyKind } from '../../../shared/work.ts'
import type { Signal } from '../signal.ts'

const STAGES: Record<string, [BusyKind, string]> = {
  testing: ['test', 'Card #{{number}}, testando'], reviewing: ['card', 'Card #{{number}}, em revisão'], opening_pr: ['card', 'Card #{{number}}, abrindo o PR'], merging: ['card', 'Card #{{number}}, esperando o merge'],
  publishing: ['card', 'Card #{{number}}, pronto para publicar'], checking: ['card', 'Card #{{number}}, conferindo o endereço'],
}

/** The cards of this machine by their step. One that publishes is apart: it is the only step that does not go on by itself afterwards. */
export const cards: Signal = {
  failed: { text: 'Não deu para conferir os cards.' }, firm: true,
  read: ({ services }) => (services.cards?.running() ?? []).map(({ number, stage, publishing, project }) => {
    const [kind, text] = publishing ? ['publishing' as const, 'Card #{{number}}, publicando'] : STAGES[stage] ?? ['card' as const, 'Card #{{number}}, em andamento']
    return { kind, what: { text, params: { number } }, project }
  }),
}
