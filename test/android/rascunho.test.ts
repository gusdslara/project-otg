import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

/** A ponte que o app Android põe na página, rodando em uma página de mentira: só o que ela usa ao guardar rascunhos. */
function page(kept: Record<string, string> = {}) {
  const source = readFileSync(new URL('../../android/src/phone/assets/otg-native.js', import.meta.url), 'utf8')
    .replace('__TEXTS__', '{}').replace('__SESSION__', '"{}"').replace('__KEPT__', JSON.stringify(JSON.stringify(kept)))
  class Storage {
    getItem(key: string) { return Object.hasOwn(this, key) ? (this as unknown as Record<string, string>)[key] : null }
    setItem(key: string, value: string) { (this as unknown as Record<string, string>)[key] = String(value) }
    removeItem(key: string) { delete (this as unknown as Record<string, string>)[key] }
    clear() { for (const key of Object.keys(this)) delete (this as unknown as Record<string, string>)[key] }
  }
  const sent: { m: string; a: unknown }[] = []
  const listeners = new Map<string, (() => void)[]>()
  const listen = (name: string, run: () => void) => { listeners.set(name, [...listeners.get(name) ?? [], run]) }
  const window: Record<string, unknown> = {
    OtgPort: { postMessage: (text: string) => sent.push(JSON.parse(text)) },
    Storage, sessionStorage: new Storage(), addEventListener: listen, setTimeout, clearTimeout,
    document: { hidden: false, addEventListener: listen, documentElement: { dataset: {} } },
    location: { hash: '' }, history: { pushState() {}, replaceState() {} },
    URL: { createObjectURL: () => '', revokeObjectURL() {} }, HTMLAnchorElement: class { click() {} },
  }
  window.window = window.top = window
  vm.runInNewContext(source, window)
  /** A última cópia que o app recebeu para guardar. */
  const copy = () => sent.filter(item => item.m === 'keep').map(item => JSON.parse(String(item.a)) as Record<string, string>).at(-1)
  return { window, sent, storage: window.sessionStorage as Storage, copy, fire: (name: string) => listeners.get(name)?.forEach(run => run()) }
}
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

test('o pedido enviado sai da cópia do app sem ninguém digitar mais nada', async () => {
  const { storage, copy, fire } = page()
  storage.setItem('otg-new-draft', 'publique a versão nova')
  storage.setItem('otg-new-draft/anexos', '{"items":[{"name":"tela.png","id":"u1"}]}')
  fire('input')
  await wait(800)
  assert.deepEqual(Object.keys(copy()!).filter(key => key.startsWith('otg-new-draft')), ['otg-new-draft', 'otg-new-draft/anexos'])
  // Enviar limpa o campo e os anexos pelo código da página: não há tecla, e o app pode ser encerrado logo depois.
  storage.removeItem('otg-new-draft')
  storage.removeItem('otg-new-draft/anexos')
  await wait(50)
  assert.deepEqual(Object.keys(copy()!).filter(key => key.startsWith('otg-new-draft')), [], 'a cópia antiga voltaria como rascunho ao reabrir o app')
})

test('anexo que termina de subir e sair da conta também chegam à cópia', async () => {
  const { storage, copy } = page()
  storage.setItem('otg-quick-draft/anexos', '{"items":[{"name":"tela.png","id":"u1"}]}')
  await wait(800)
  assert.equal(copy()!['otg-quick-draft/anexos'], '{"items":[{"name":"tela.png","id":"u1"}]}')
  storage.clear()
  await wait(50)
  assert.deepEqual(Object.keys(copy()!).filter(key => key.startsWith('otg-')), [])
})

test('rascunho grande demais para o app guardar apaga a cópia em vez de deixar a anterior', async () => {
  const { storage, copy } = page()
  storage.setItem('otg-new-draft', 'curto')
  await wait(800)
  assert.equal(copy()!['otg-new-draft'], 'curto')
  storage.setItem('otg-new-draft', 'x'.repeat(200_001))
  await wait(800)
  assert.deepEqual(copy(), {})
})

test('a cópia volta uma vez só, na página que abre depois de o app ser encerrado', () => {
  const { storage } = page({ 'otg-new-draft': 'ainda não enviei' })
  assert.equal(storage.getItem('otg-new-draft'), 'ainda não enviei')
})

test('a volta da entrada numa conta chega à página que a pediu, mesmo que ela ainda esteja abrindo', async () => {
  const { window, sent } = page(), got: string[] = [], app = window as unknown as { OtgNative: { signIn(url: string): void }; OtgPort: { onmessage(event: { data: string }): void }; otgReturned?: (address: string) => void }
  app.OtgNative.signIn('https://exemplo.com/entrar')
  assert.deepEqual(sent.filter(item => item.m === 'signin').map(item => item.a), ['https://exemplo.com/entrar'])
  app.OtgPort.onmessage({ data: JSON.stringify({ t: 'returned', value: 'http://127.0.0.1:1455/auth/callback?code=c' }) })
  await wait(50)
  app.otgReturned = address => got.push(address)
  await wait(300)
  assert.deepEqual(got, ['http://127.0.0.1:1455/auth/callback?code=c'])
})
