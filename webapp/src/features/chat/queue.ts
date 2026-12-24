import type { QueueItem } from '@/lib/types'

export type QueueChange = { action: 'remove'; id: string } | { action: 'edit'; id: string; text: string } | { action: 'move'; id: string; before?: string }
export function changeQueue(queue: QueueItem[], change: QueueChange): QueueItem[] {
  if (change.action === 'remove') return queue.filter(item => item.id !== change.id)
  if (change.action === 'edit') return queue.map(item => item.id === change.id ? { ...item, text: change.text } : item)
  const moved = queue.find(item => item.id === change.id)
  if (!moved || change.before === change.id) return queue
  const rest = queue.filter(item => item !== moved)
  const index = change.before ? rest.findIndex(item => item.id === change.before) : -1
  return index < 0 ? [...rest, moved] : [...rest.slice(0, index), moved, ...rest.slice(index)]
}
