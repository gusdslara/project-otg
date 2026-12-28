import type { Busy } from '../../../shared/work.ts'
import type { Signal } from '../signal.ts'

/** Whoever has just opened a page of it is still looking. A page left open keeps only a WebSocket, which asks for nothing. */
const USED_MS = 15 * 60_000

/** The servers of development and the tunnels fall with the machine, and holding it on is the choice of nobody: a forgotten one would hold it forever. One that somebody opened a moment ago does hold it. */
export const dev: Signal = {
  failed: { text: 'Não deu para conferir os servidores de desenvolvimento.' },
  read({ activity, services }) {
    const { servers, tunnels } = activity(), managed = (services.dev?.list() ?? []).filter(({ state }) => state === 'running' || state === 'starting'), what = (name: string) => ({ text: 'Servidor de desenvolvimento de {{name}}', params: { name } })
    return [
      ...servers.filter(({ project }) => !managed.some(item => item.project === project)).map(({ name, project, since }): Busy => ({ kind: 'dev', what: what(name), project, since, holds: false })),
      ...managed.map(({ name, project, usedAt = 0 }): Busy => Date.now() - usedAt < USED_MS
        ? { kind: 'dev', what: { text: 'Servidor de desenvolvimento de {{name}}, aberto há pouco', params: { name } }, project, since: usedAt, until: usedAt + USED_MS }
        : { kind: 'dev', what: what(name), project, holds: false }),
      ...tunnels.map(({ port, since }): Busy => ({ kind: 'tunnel', what: { text: 'Túnel da porta {{port}}', params: { port: String(port) } }, project: null, since, holds: false })),
    ]
  },
}
