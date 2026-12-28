import { CircleCheck, CircleDashed, CircleX, LoaderCircle, type LucideIcon } from 'lucide-react'
import type { Task } from '@/lib/contract'
import { msg } from '@/lib/i18n'

/** Ainda não acabou: rodando ou à espera da pessoa. */
export const ongoing = (task: Pick<Task, 'state'>) => task.state === 'running' || task.state === 'waiting'
export const taskLook: Record<Task['state'], { label: string; tone: 'busy' | 'warn' | 'done' | 'error' | 'idle' }> = {
  running: { label: msg('Em andamento'), tone: 'busy' }, waiting: { label: msg('Espera você'), tone: 'warn' }, done: { label: msg('Pronta'), tone: 'done' }, failed: { label: msg('Falhou'), tone: 'error' }, cancelled: { label: msg('Cancelada'), tone: 'idle' },
}
export const stepLook: Record<Task['steps'][number]['state'], { icon: LucideIcon; look: string; label: string }> = {
  pending: { icon: CircleDashed, look: 'text-muted', label: msg('A fazer') }, running: { icon: LoaderCircle, look: 'animate-spin text-busy', label: msg('Em andamento') }, done: { icon: CircleCheck, look: 'text-accent', label: msg('Feito') }, failed: { icon: CircleX, look: 'text-danger', label: msg('Falhou') },
}
