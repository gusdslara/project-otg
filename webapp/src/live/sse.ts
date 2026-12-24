export interface SseItem { id?: string; data: string }

/** Lê text/event-stream vindo de fetch. Comentários (": ping") contam como sinal de vida via onActivity. */
export async function* parseSse(stream: ReadableStream<Uint8Array>, onActivity?: () => void): AsyncGenerator<SseItem> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let id: string | undefined
  let data: string[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      onActivity?.()
      buffer += decoder.decode(value, { stream: true })
      // Um \r no fim do pedaço pode ser metade de \r\n: espera o próximo.
      let end: number
      while ((end = buffer.search(/\r\n|\n|\r(?!$)/)) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + (buffer.startsWith('\r\n', end) ? 2 : 1))
        if (!line) {
          if (data.length) yield { id, data: data.join('\n') }
          data = []
          continue
        }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon < 0 ? line : line.slice(0, colon)
        const text = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
        if (field === 'data') data.push(text)
        else if (field === 'id') id = text
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}
