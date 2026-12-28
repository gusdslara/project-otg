import type { Page, WebSocketRoute } from '@playwright/test'
import { confirmPassword, expect, login, mock, test } from './helpers'

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024
const WIDTH = 640, HEIGHT = 400
interface Fake { sockets: WebSocketRoute[]; protocols: string[][]; keys: [down: number, symbol: number][]; buttons: number[]; sizes: number }
/** Um servidor RFB 3.8 do tamanho do que o noVNC usa: aperta a mão, desenha um azul e anota teclado e mouse. */
async function fakeScreen(page: Page): Promise<Fake> {
  const fake: Fake = { sockets: [], protocols: [], keys: [], buttons: [], sizes: 0 }
  await page.routeWebSocket('**/v1/channel', ws => {
    fake.sockets.push(ws); fake.protocols.push(ws.protocols())
    let step = 0, painted = false
    ws.send(Buffer.from('RFB 003.008\n'))
    ws.onMessage(raw => {
      const data = Buffer.from(raw as Buffer)
      if (step === 0) { step = 1; ws.send(Buffer.from([1, 1])); return }
      if (step === 1) { step = 2; ws.send(Buffer.from([0, 0, 0, 0])); return }
      if (step === 2) {
        step = 3
        const name = Buffer.from('vps-dev'), init = Buffer.alloc(24)
        init.writeUInt16BE(WIDTH, 0); init.writeUInt16BE(HEIGHT, 2)
        Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16, 0, 0, 0]).copy(init, 4)
        init.writeUInt32BE(name.length, 20)
        ws.send(Buffer.concat([init, name]))
        return
      }
      for (let at = 0; at < data.length;) {
        const kind = data[at]
        if (kind === 0) at += 20
        else if (kind === 2) at += 4 + data.readUInt16BE(at + 2) * 4
        else if (kind === 3) {
          at += 10
          if (painted) continue
          painted = true
          const head = Buffer.alloc(16)
          head.writeUInt16BE(1, 2); head.writeUInt16BE(WIDTH, 8); head.writeUInt16BE(HEIGHT, 10)
          ws.send(Buffer.concat([head, Buffer.alloc(WIDTH * HEIGHT * 4, Buffer.from([40, 90, 180, 0]))]))
        }
        else if (kind === 4) { fake.keys.push([data[at + 1]!, data.readUInt32BE(at + 4)]); at += 8 }
        else if (kind === 5) { fake.buttons.push(data[at + 1]!); at += 6 }
        else if (kind === 251) { fake.sizes++; at += 8 + data[at + 6]! * 16 }
        else return
      }
    })
  })
  // O noVNC confere os métodos na classe do próprio canal, e a do Playwright os herda de outra.
  await page.addInitScript(() => {
    const own = WebSocket.prototype, base = Object.getPrototypeOf(own) as object
    for (const [name, value] of Object.entries(Object.getOwnPropertyDescriptors(base))) if (name !== 'constructor' && !Object.hasOwn(own, name)) Object.defineProperty(own, name, value)
  })
  return fake
}
const holder = (page: Page) => page.locator('[data-tela]')
const live = (page: Page) => expect(holder(page)).toHaveAttribute('data-tela', 'live')
const desktop = (page: Page, change: object) => mock(page, 'desktop', { pc: 'vps', change })
async function turnOn(page: Page, change: object = { state: 'off' }) {
  const fake = await fakeScreen(page)
  await desktop(page, change)
  await login(page, '#/maquinas/vps/tela')
  await page.getByRole('button', { name: 'Ligar', exact: true }).click()
  await confirmPassword(page)
  await live(page)
  return fake
}

test('o noVNC só é baixado quando a tela abre, e o bilhete vai no subprotocolo, nunca no endereço', async ({ page }) => {
  const scripts: string[] = [], addresses: string[] = []
  page.on('request', request => { addresses.push(request.url()); if (request.resourceType() === 'script') scripts.push(request.url()) })
  const fake = await fakeScreen(page)
  await desktop(page, { state: 'off' })
  await login(page, '#/maquinas/vps/tela')
  await expect(page.getByText('Desligada para poupar memória')).toBeVisible()
  const vnc = async () => { let found = 0; for (const url of new Set(scripts)) if ((await (await page.request.get(url)).text()).includes('noVNC_mouse_capture_elem')) found++; return found }
  expect(await vnc()).toBe(0)
  await page.getByRole('button', { name: 'Ligar', exact: true }).click()
  await confirmPassword(page)
  await live(page)
  expect(await vnc()).toBe(1)
  expect(fake.protocols).toEqual([['otg.v3', 'ticket.bilhete-de-exemplo', expect.stringMatching(/^proof\.[\w-]{43}$/)]])
  expect(addresses.filter(url => url.includes('bilhete-de-exemplo'))).toEqual([])
})

test('ajusta à janela, mostra em tamanho real e muda a resolução; teclado e mouse chegam do outro lado', async ({ page }) => {
  test.skip(!wide(page), 'os menus são da tela larga')
  const fake = await turnOn(page)
  const canvas = holder(page).locator('canvas'), size = async () => Math.round((await canvas.boundingBox())!.width)
  await expect.poll(size).toBeGreaterThan(WIDTH)
  const fit = async (name: string) => { await page.getByRole('button', { name: 'Ajustar' }).click(); await page.getByRole('menuitemcheckbox', { name }).click() }
  await fit('Tamanho real')
  await expect.poll(size).toBe(WIDTH)
  await fit('Ajustar à janela')
  await expect.poll(size).toBeGreaterThan(WIDTH)
  await canvas.click({ position: { x: 50, y: 50 } })
  await page.keyboard.type('a')
  await expect.poll(() => fake.keys).toEqual([[1, 0x61], [0, 0x61]])
  await expect.poll(() => fake.buttons).toContain(1)
  await page.getByRole('button', { name: 'Mais ações da área de trabalho' }).click()
  await page.getByRole('menuitem', { name: 'Ctrl Alt Del' }).click()
  await expect.poll(() => fake.keys.slice(2)).toEqual([[1, 0xffe3], [1, 0xffe9], [1, 0xffff], [0, 0xffff], [0, 0xffe9], [0, 0xffe3]])
  await expect(page.getByText('Só você está vendo. Desliga depois de 15 min sem uso.')).toBeVisible()
  await expect(page.getByText('Área de transferência: desligada')).toBeVisible()
  await page.getByRole('button', { name: 'Tela cheia' }).click()
  await expect(page.getByRole('button', { name: 'Sair da tela cheia' })).toBeVisible()
  await page.getByRole('button', { name: 'Sair da tela cheia' }).click()
  await expect(page.getByRole('button', { name: 'Tela cheia' })).toBeVisible()
})

test('no celular há teclado, teclas presas, botão direito e zoom com o dedo', async ({ page }) => {
  test.skip(wide(page), 'os controles são do celular')
  const fake = await turnOn(page)
  const bar = page.getByRole('toolbar', { name: 'Controles da tela' })
  await bar.getByRole('button', { name: 'Teclado' }).tap()
  const field = page.getByLabel('Digitar na tela remota')
  await expect(field).toBeFocused()
  await page.keyboard.insertText('é')
  await page.getByRole('button', { name: 'Ctrl', exact: true }).tap()
  await expect(field).toBeFocused()
  await page.keyboard.insertText('c')
  await expect.poll(() => fake.keys).toEqual([[1, 0xe9], [0, 0xe9], [1, 0xffe3], [1, 0x63], [0, 0x63], [0, 0xffe3]])
  await bar.getByRole('button', { name: 'Teclado' }).tap()
  await expect(field).toHaveCount(0)
  await bar.getByRole('button', { name: 'Direito' }).tap()
  await page.locator('[data-direito]').tap()
  await expect.poll(() => fake.buttons.filter(Boolean)).toEqual([4])
  await expect.poll(() => fake.buttons.at(-1)).toBe(0)
  await expect(page.locator('[data-direito]')).toHaveCount(0)
  await bar.getByRole('button', { name: 'Zoom' }).tap()
  await expect(bar.getByRole('button', { name: 'Mover' })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('button', { name: 'Sair' }).tap()
  await expect(bar).toHaveCount(0)
})

test('quem perde a vez sabe para quem, a última imagem fica atrás, e quem perde o acesso não reconecta', async ({ page }) => {
  const fake = await turnOn(page)
  await expect.poll(() => holder(page).locator('canvas').evaluate((node: HTMLCanvasElement) => [...node.getContext('2d')!.getImageData(9, 9, 1, 1).data.slice(0, 3)])).toEqual([40, 90, 180])
  await desktop(page, { viewer: { id: 'u-bruno', name: 'Bruno' } })
  await fake.sockets[0]!.close({ code: 4001, reason: 'Bruno' })
  await expect(page.getByText('Bruno assumiu a área de trabalho')).toBeVisible()
  await expect(page.locator('img[src^="data:image/jpeg"]')).toBeVisible()
  await page.getByRole('button', { name: 'Assumir' }).click()
  await live(page)
  await fake.sockets[1]!.close({ code: 1011, reason: '' })
  await expect(page.getByText('A conexão caiu')).toBeVisible()
  await page.getByRole('button', { name: 'Reconectar' }).click()
  await live(page)
  // A mesma pessoa abriu em outro aparelho.
  await fake.sockets[2]!.close({ code: 4001, reason: 'Ana' })
  await expect(page.getByText('Você já está usando em outro lugar')).toBeVisible()
  await page.getByRole('button', { name: 'Abrir aqui' }).click()
  await live(page)
  await fake.sockets[3]!.close({ code: 4403, reason: '' })
  await expect(page.getByText('Seu acesso a esta tela terminou')).toBeVisible()
  await expect(page.getByRole('button', { name: /Reconectar|Assumir|Ligar/ })).toHaveCount(0)
})

test('um programa da tela que escuta na rede é dito, e o aviso sai da frente até mudar', async ({ page }) => {
  await turnOn(page)
  const told = page.getByText(/Programas abertos nesta tela escutam na rede/)
  await expect(told).toHaveCount(0)
  await desktop(page, { ports: [{ name: 'kdeconnectd', port: 1716 }] })
  await expect(told).toContainText('kdeconnectd (1716)')
  await page.getByRole('button', { name: 'Entendi' }).click()
  await expect(told).toHaveCount(0)
  await desktop(page, { ports: [{ name: 'kdeconnectd', port: 1716 }, { name: 'node', port: 5173 }] })
  await expect(told).toContainText('node (5173)')
})

test('avisa um minuto antes de desligar por falta de uso, e continuar conta como uso', async ({ page }) => {
  const fake = await turnOn(page, { state: 'off', idleStopMs: 61_000 })
  await expect(page.getByText(/Sem uso: desliga em \d+ s\./)).toBeVisible()
  fake.keys.length = 0
  await page.getByRole('button', { name: 'Continuar usando' }).click()
  await expect.poll(() => fake.keys).toEqual([[1, 0xffe1], [0, 0xffe1]])
  await expect(page.getByText(/Sem uso: desliga/)).toBeHidden()
})

test('a área de transferência só liga depois de confirmar, e desligar a tela também pergunta', async ({ page }) => {
  const fake = await turnOn(page)
  const menu = () => page.getByRole('button', { name: 'Mais ações da área de trabalho' }).click()
  await menu()
  await page.getByRole('menuitemcheckbox', { name: 'Área de transferência' }).click()
  await page.getByRole('dialog', { name: 'Ligar a área de transferência?' }).getByRole('button', { name: 'Ligar' }).click()
  await expect.poll(() => fake.sockets.length).toBe(2)
  await live(page)
  await menu()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Área de transferência' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('menuitem', { name: 'Colar na máquina' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Desligar' }).click()
  await page.getByRole('dialog', { name: 'Desligar a área de trabalho?' }).getByRole('button', { name: 'Desligar' }).click()
  await expect(page.getByText('Desligada para poupar memória')).toBeVisible()
})
