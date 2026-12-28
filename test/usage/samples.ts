/** Lines in the form the agents write, with invented content. */
export const jsonl = (...rows: object[]) => rows.map(row => JSON.stringify(row)).join('\n') + '\n'

export const claudeRequest = (sessionId: string, at: number) => ({ type: 'user', sessionId, cwd: '/casa/app', timestamp: new Date(at).toISOString(), isSidechain: false, message: { role: 'user', content: 'Pedido de exemplo' } })
export const claudeAnswer = (sessionId: string, id: string, at: number, { model = 'claude-opus-5-6', effort = 'high', input = 10, output = 20, side = false, cwd = '/casa/app' }) => ({
  type: 'assistant', sessionId, cwd, timestamp: new Date(at).toISOString(), isSidechain: side, effort,
  message: { id, model, role: 'assistant', content: [{ type: 'text', text: 'Resposta' }], usage: { input_tokens: input, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: output } },
})

/** last: what went in (with the cache inside), what of it came from the cache, and what came out. */
export function codexLines(id: string, at: number, turns: { model: string; effort?: string; last: number[]; again?: boolean }[], from?: string): object[] {
  const line = (type: string, payload: object) => ({ timestamp: new Date(at++).toISOString(), type, payload })
  const total = [0, 0, 0], count = ([input, cached, output]: number[]) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output })
  return [line('session_meta', { id, cwd: '/casa/app', ...(from ? { forked_from_id: from } : {}) }), ...(from ? [line('session_meta', { id: from, cwd: '/casa/app' })] : []), ...turns.flatMap(({ model, effort, last, again }) => {
    last.forEach((value, index) => { total[index] += value })
    const counted = { type: 'token_count', info: { total_token_usage: count(total), last_token_usage: count(last), model_context_window: 272_000 } }
    return [line('event_msg', { type: 'task_started' }), line('turn_context', { cwd: '/casa/app', model, effort }), line('event_msg', counted), ...(again ? [line('event_msg', counted)] : [])]
  })]
}

type Value = number | string | readonly (readonly [number, Value])[]
/** A message in the binary format of Antigravity. */
export function bytes(...fields: (readonly [number, Value])[]): Uint8Array {
  const varint = (value: number) => { const out: number[] = []; do { out.push(value % 128 + (value >= 128 ? 128 : 0)); value = Math.floor(value / 128) } while (value); return out }
  return Uint8Array.from(fields.flatMap(([number, value]) => {
    if (typeof value === 'number') return [...varint(number * 8), ...varint(value)]
    const data = typeof value === 'string' ? Buffer.from(value) : bytes(...value)
    return [...varint(number * 8 + 2), ...varint(data.length), ...data]
  }))
}
