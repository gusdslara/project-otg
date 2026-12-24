import { expect, it, vi, type Mock } from 'vitest'
import source from '../../../public/sw.js?raw'

/** Roda o service worker de verdade (public/sw.js) com um navegador de mentira e devolve como entregar um push a ele. */
function worker(visible: boolean) {
  const listeners = new Map<string, (event: { data?: { json(): unknown }; waitUntil(work: Promise<unknown>): void }) => void>()
  const shown: { title: string; tag?: string; silent?: boolean; body?: string; close: Mock<() => void> }[] = []
  const open = () => shown.filter(item => !item.close.mock.calls.length)
  const registration = {
    showNotification: vi.fn(async (title: string, options: { tag?: string; silent?: boolean; body?: string }) => {
      // O mesmo tag troca o aviso que estava na tela.
      if (options.tag) for (const old of open().filter(item => item.tag === options.tag)) old.close()
      shown.push({ title, ...options, close: vi.fn<() => void>() })
    }),
    getNotifications: vi.fn(async ({ tag }: { tag?: string }) => open().filter(item => item.tag === tag)),
  }
  const clients = { matchAll: async () => [{ visibilityState: visible ? 'visible' : 'hidden' }] }
  const self = { location: { origin: 'https://otg.exemplo' }, registration, clients, addEventListener: (type: string, listener: never) => listeners.set(type, listener), skipWaiting() {} }
  new Function('self', 'caches', source)(self, {})
  const push = async (data: object) => { let work: Promise<unknown> = Promise.resolve(); listeners.get('push')!({ data: { json: () => data }, waitUntil: promise => { work = promise } }); await work }
  return { push, shown, open }
}
const away = { title: 'Casa saiu do ar', body: 'Sem contato há mais de 5 minutos.', tag: 'host:casa', hash: '#/' }
const back = { title: 'Casa voltou', body: 'O PC está conectado de novo.', tag: 'host:casa', hash: '#/', clear: true, silent: true }
const asks = { title: 'Claude precisa de você', body: 'Permissão', tag: 'session:casa:s1', hash: '#/s/s1?pc=casa' }

it('aviso comum toca; "silent" aparece calado', async () => {
  const { push, shown } = worker(false)
  await push(asks)
  await push({ title: 'Terminou', body: 'ok', tag: 'session:casa:s2', hash: '#/', silent: true })
  expect(shown.map(item => [item.title, item.silent])).toEqual([['Claude precisa de você', false], ['Terminou', true]])
})
it('"clear" com o console à vista: o aviso daquele tag sai da tela, nada entra no lugar e os outros ficam', async () => {
  const { push, open, shown } = worker(true)
  await push(away)
  await push(asks)
  expect(open().map(item => item.title)).toEqual(['Casa saiu do ar', 'Claude precisa de você'])
  await push(back)
  expect(open().map(item => item.title)).toEqual(['Claude precisa de você'])
  expect(shown).toHaveLength(2)
})
it('"clear" sem o console à vista: o navegador exige um aviso, então o "voltou" troca o "saiu do ar", sem som', async () => {
  const { push, open } = worker(false)
  await push(away)
  await push(back)
  expect(open().map(item => [item.title, item.silent])).toEqual([['Casa voltou', true]])
})
