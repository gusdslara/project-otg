import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from '@/lib/api'
import type { LogPage } from '@/lib/contract'
import { plain } from '@/features/tasks/Output'
import { useDevice } from '@/live/hooks'

export type LogLine = LogPage['lines'][number]
/** A máquina manda até 500 por vez; a tela guarda até 4 vezes isso, para dar para subir enquanto chega mais. */
const FIRST = 500, KEEP = 2000, EVERY = 2000

/** As últimas linhas de uma unidade, e depois só as novas (cursor), a cada 2 s, com a tela à vista e enquanto `follow` valer. */
export function useLogs(pc: string, unit: string, enabled: boolean, follow: boolean) {
  const device = useDevice(pc)
  const [state, setState] = useState<{ lines?: LogLine[]; error?: unknown }>({})
  const cursor = useRef<string>(undefined)
  const read = useCallback(async (signal?: AbortSignal) => {
    if (!device) return
    const from = cursor.current
    const page = await request<LogPage>(device, 'machine/logs?unit=' + encodeURIComponent(unit) + '&lines=' + FIRST + (from ? '&cursor=' + encodeURIComponent(from) : ''), undefined, { signal })
    if (signal?.aborted) return
    cursor.current = page.cursor
    const lines = page.lines.map(line => ({ ...line, text: plain(line.text).trimEnd() }))
    // Sem cursor na resposta a máquina manda sempre o fim inteiro: ele troca o que havia.
    setState(old => ({ lines: from ? lines.length ? [...old.lines ?? [], ...lines].slice(-KEEP) : old.lines : lines }))
  }, [device, unit])
  const started = state.lines !== undefined
  useEffect(() => {
    if (!enabled || (started && !follow)) return
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const loop = async () => {
      if (!document.hidden) try { await read(stop.signal) } catch (error) { if (!stop.signal.aborted) setState(old => ({ ...old, error })) }
      if (!stop.signal.aborted) timer = setTimeout(() => void loop(), EVERY)
    }
    if (started) timer = setTimeout(() => void loop(), EVERY); else void loop()
    return () => { stop.abort(); clearTimeout(timer) }
  }, [enabled, follow, started, read])
  return { ...state, retry: () => read().catch((error: unknown) => setState(old => ({ ...old, error }))) }
}
