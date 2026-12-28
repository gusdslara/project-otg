import type { Signal } from '../signal.ts'

/** The tasks of the panel. A restart that waits for the rest to end is not work: it would wait for itself. */
export const tasks: Signal = {
  failed: { text: 'Não deu para conferir as tarefas.' },
  read: ({ services }) => (services.tasks?.list() ?? []).filter(({ state, op }) => (state === 'running' || state === 'waiting') && op !== 'machine.reboot')
    .map(({ op, title, owner, startedAt }) => ({ kind: op === 'project.test' ? 'test' as const : 'task' as const, what: title, project: null, owner, since: startedAt })),
}
