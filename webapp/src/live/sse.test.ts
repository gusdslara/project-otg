import { expect, it } from 'vitest'
import { parseSse } from './sse'

const stream = (...chunks: (string | Uint8Array)[]) => new ReadableStream<Uint8Array>({ start(c) { for (const chunk of chunks) c.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk); c.close() } })
async function read(...chunks: (string | Uint8Array)[]) { const items = []; for await (const item of parseSse(stream(...chunks))) items.push(item); return items }

it('junta pedaços cortados em qualquer ponto, inclusive no meio de um acento', async () => {
  const bytes = new TextEncoder().encode('id: 1\ndata: {"t":"ação"}\n\n')
  const cut = bytes.indexOf(0xc3) + 1
  expect(await read(bytes.slice(0, cut), bytes.slice(cut))).toEqual([{ id: '1', data: '{"t":"ação"}' }])
})
it('aceita \\r\\n, várias linhas data e comentários', async () => {
  expect(await read(': ping\r\n\r\ndata: a\r', '\ndata: b\r\n\r\n')).toEqual([{ id: undefined, data: 'a\nb' }])
})
