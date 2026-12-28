import type { Signal } from '../signal.ts'

/** What answers for an address on this machine: it leaves the air with it, and the person has to see that before stopping. */
export const sites: Signal = {
  everyMs: 300_000, failed: { text: 'Não deu para conferir os sites no ar.' },
  read: async ({ services }) => (await services.units?.list() ?? []).filter(({ state, urls }) => urls.length > 0 && (state === 'running' || state === 'starting'))
    .map(({ name, urls, project, since }) => ({ kind: 'site' as const, what: { text: '{{name}}, em {{address}}', params: { name, address: urls[0]!.replace(/^https?:\/\//, '').replace(/\/$/, '') } }, project: project ?? null, ...(since ? { since } : {}), holds: false as const })),
}
