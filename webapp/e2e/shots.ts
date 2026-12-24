// Fotos das telas para revisão visual: bun e2e/shots.ts <pasta>. Usa o simulador servindo o dist.
import { chromium, type Page } from '@playwright/test'

const out = process.argv[2]!
const port = 4874
const server = Bun.spawn(['bun', import.meta.dir + '/../mock/server.ts', '--dist'], { env: { ...process.env, OTG_MOCK_PORT: String(port) }, stdout: 'pipe' })
await server.stdout.getReader().read()
const browser = await chromium.launch()
const base = 'http://127.0.0.1:' + port
const panel = (name: string) => async (page: Page) => { await page.getByRole('button', { name: 'Ações da conversa' }).first().click(); await page.getByRole('menuitem', { name }).click(); await page.waitForTimeout(500) }
const elevate = async (page: Page) => { await page.getByRole('button', { name: 'Confirmar senha' }).click(); await page.getByLabel('Senha do site').fill('otg-demo-1234'); await page.getByRole('button', { name: 'Confirmar', exact: true }).click(); await page.waitForTimeout(400) }
const terminal = async (page: Page) => { await panel('Terminal')(page); await elevate(page); await page.getByRole('button', { name: 'Abrir terminal' }).click(); await page.waitForTimeout(500); await page.keyboard.type('ls'); await page.keyboard.press('Enter'); await page.waitForTimeout(400) }
const busy = async (page: Page) => { const box = page.getByRole('textbox', { name: 'Mensagem', exact: true }); await box.fill('devagar, teste a fila'); await page.keyboard.press('Control+Enter'); await page.getByRole('button', { name: 'Interromper', exact: true }).last().waitFor(); await box.fill('Depois atualize o README'); await page.getByRole('button', { name: 'Colocar na fila' }).click(); await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'medidas.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(90_000) }]); await page.waitForTimeout(500) }
const top = async (page: Page) => { await page.getByRole('log').evaluate(node => { node.scrollTop = 0 }); await page.waitForTimeout(300) }
const relay = '#/s/casa/s-relay', card = '#/kanban/00000000-0000-4000-8000-000000000007'
type Shot = [string, string, ((page: Page) => Promise<void>)?]
const desktop: Shot[] = [['entrada', '#/'], ['sessoes', '#/sessoes'], ['chat', relay], ['chat-topo', relay, top], ['chat-mudancas', relay, panel('Mudanças')], ['chat-terminal', relay, terminal], ['chat-fila', relay, busy], ['lado-a-lado', relay + '?lado=casa~s-perm,notebook~s-site'], ['kanban', '#/kanban'], ['card', card], ['novo-card', '#/kanban?novo=1'], ['projetos', '#/projetos'], ['servidores', '#/servidores'], ['ajustes', '#/ajustes'], ['conectar', '#/pcs/termux'], ['quadro', '#/quadro'], ['paleta', '#/', async page => { await page.keyboard.press('Control+k'); await page.waitForTimeout(300) }]]
const phone: Shot[] = [['entrada', '#/'], ['sessoes', '#/sessoes'], ['chat', relay], ['chat-fila', relay, busy], ['chat-mudancas', relay, panel('Mudanças')], ['chat-terminal', relay, terminal], ['kanban', '#/kanban'], ['card', card], ['nova', '#/', async page => { await page.getByRole('button', { name: 'Nova', exact: true }).click(); await page.waitForTimeout(300) }], ['mais', '#/mais'], ['servidores', '#/servidores'], ['ajustes', '#/ajustes']]
const only = process.argv[3]?.split(',')
for (const [device, viewport, list] of [['desktop', { width: 1440, height: 900 }, desktop], ['celular', { width: 390, height: 844 }, phone]] as const)
  for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport, colorScheme, locale: 'pt-BR', isMobile: device === 'celular', hasTouch: device === 'celular', serviceWorkers: 'block' })
    const page = await context.newPage()
    for (const [name, hash, action] of list) {
      const id = device + '-' + name + '-' + colorScheme
      if (only && !only.some(item => id.includes(item))) continue
      await page.request.post(base + '/__mock/reset')
      await page.goto('about:blank'); await page.goto(base + '/' + hash)
      if (name === 'entrada') await page.screenshot({ path: out + '/' + device + '-login-' + colorScheme + '.png' })
      await page.getByLabel('Senha de acesso').fill('otg-demo-1234'); await page.keyboard.press('Enter')
      await page.waitForTimeout(900)
      try { await action?.(page) } catch (error) { console.log(id, String(error).slice(0, 200)) }
      await page.screenshot({ path: out + '/' + id + '.png' })
    }
    await context.close()
  }
await browser.close(); server.kill()
