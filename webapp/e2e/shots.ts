// Fotos das telas para revisão visual: bun e2e/shots.ts <pasta> [nomes,separados]. Usa o simulador servindo o dist. OTG_SHOT_LANG=en troca o idioma.
import { chromium, type Page } from '@playwright/test'

const out = process.argv[2]!
const port = Number(process.env.OTG_SHOT_PORT ?? 4874)
const server = Bun.spawn(['bun', import.meta.dir + '/../mock/server.ts', '--dist'], { env: { ...process.env, OTG_MOCK_PORT: String(port) }, stdout: 'pipe' })
await server.stdout.getReader().read()
const browser = await chromium.launch()
const base = 'http://127.0.0.1:' + port
const panel = (name: string) => async (page: Page) => { await page.getByRole('button', { name: 'Ações da conversa' }).first().click(); await page.getByRole('menuitem', { name }).click(); await page.waitForTimeout(500) }
const elevate = async (page: Page) => { await page.getByRole('button', { name: 'Confirmar senha' }).click(); await page.getByLabel('Senha do site').fill('otg-demo-1234'); await page.getByRole('button', { name: 'Confirmar', exact: true }).click(); await page.waitForTimeout(400) }
/** As telas grandes rolam por dentro: rola até o fim antes da foto. */
const down = async (page: Page) => { await page.locator('main').first().evaluate(node => { for (const item of [node, ...node.querySelectorAll('*')]) if (item.scrollHeight > item.clientHeight + 40) item.scrollTop = item.scrollHeight }); await page.waitForTimeout(300) }
const terminal = async (page: Page) => { await panel('Terminal')(page); await elevate(page); await page.getByRole('button', { name: 'Abrir terminal' }).click(); await page.waitForTimeout(500); await page.keyboard.type('ls'); await page.keyboard.press('Enter'); await page.waitForTimeout(400) }
const busy = async (page: Page) => { const box = page.getByRole('textbox', { name: 'Mensagem', exact: true }); await box.fill('devagar, teste a fila'); await page.keyboard.press('Control+Enter'); await page.getByRole('button', { name: 'Interromper', exact: true }).last().waitFor(); await box.fill('Depois atualize o README'); await page.getByRole('button', { name: 'Colocar na fila' }).click(); await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'medidas.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(90_000) }]); await page.waitForTimeout(500) }
const top = async (page: Page) => { await page.getByRole('log').evaluate(node => { node.scrollTop = 0 }); await page.waitForTimeout(300) }
const relay = '#/s/casa/s-relay', card = '#/kanban/00000000-0000-4000-8000-000000000007'
type Shot = [string, string, ((page: Page) => Promise<void>)?]
const common: Shot[] = [['painel', '#/'], ['painel-fim', '#/', down], ['sessoes', '#/sessoes'], ['chat', relay], ['chat-fila', relay, busy], ['chat-mudancas', relay, panel('Mudanças')], ['chat-terminal', relay, terminal], ['kanban', '#/kanban'], ['card', card],
  ['projetos', '#/projetos'], ['projeto', '#/projetos?lado=projeto:vps/p-loja'], ['maquinas', '#/maquinas'], ['maquina', '#/maquinas/vps'], ['maquina-fim', '#/maquinas/vps', down], ['ferramentas', '#/maquinas/vps?aba=ferramentas'], ['seguranca', '#/maquinas/vps?aba=seguranca'], ['rede', '#/maquinas/casa?aba=rede'], ['ajustar', '#/maquinas/vps?aba=ajustes'],
  ['medida', '#/maquinas/vps?lado=medida:vps/ram'], ['avisos', '#/maquinas/vps?lado=avisos:vps'], ['atrasada', '#/maquinas/notebook'], ['conectar', '#/maquinas/termux?lado=conectar:termux'], ['adicionar', '#/maquinas?lado=nova-maquina'], ['tela', '#/maquinas/vps/tela'], ['terminal', '#/terminal/casa'], ['ajustes', '#/ajustes'], ['ajustes-maquinas', '#/ajustes/maquinas'], ['usuarios', '#/ajustes/usuarios'], ['contas', '#/ajustes/contas'], ['gitlab-conta', '#/maquinas/casa?lado=ferramenta:casa/gitlab'], ['gitlab-clonar', '#/projetos', async page => { await page.getByRole('button', { name: 'Adicionar projeto' }).click(); await page.waitForTimeout(700) }], ['gitlab-card', '#/kanban/00000000-0000-4000-8000-000000000018'], ['nova', '#/nova'], ['quadro', '#/quadro'], ['github-item', '#/quadro?lado=github:exemplo/1/PVTI_12'], ['github-colunas', '#/quadro', async page => { await page.getByRole('button', { name: 'Ligar as colunas' }).click(); await page.waitForTimeout(400) }], ['entrada', '#/entrada'], ['github-issue', '#/entrada?lado=issue:00000000-0000-4000-8000-000000000901/I_12']]
const desktop: Shot[] = [...common, ['chat-topo', relay, top], ['lado-a-lado', relay + '?lado=casa~s-perm,notebook~s-site'], ['novo-card', '#/kanban?novo=1'], ['paleta', '#/', async page => { await page.keyboard.press('Control+k'); await page.waitForTimeout(300) }]]
const phone: Shot[] = [...common, ['menu', '#/', async page => { await page.getByRole('button', { name: /^(Conta|Cuenta|Account|Compte)/ }).last().click(); await page.waitForTimeout(300) }]]
const only = process.argv[3]?.split(','), language = process.env.OTG_SHOT_LANG
for (const [device, viewport, list] of [['desktop', { width: 1440, height: 900 }, desktop], ['celular', { width: 390, height: 844 }, phone]] as const)
  for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport, colorScheme, locale: language ?? 'pt-BR', isMobile: device === 'celular', hasTouch: device === 'celular', serviceWorkers: 'block' })
    const page = await context.newPage()
    // O idioma da conta vale mais que o do navegador.
    if (language) await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
    for (const [name, hash, action] of list) {
      const id = device + '-' + name + '-' + colorScheme
      if (only && !only.some(item => id.includes(item))) continue
      await page.request.post(base + '/__mock/reset')
      await page.goto('about:blank'); await page.context().clearCookies(); await page.goto(base + '/' + hash)
      if (name === 'painel') await page.screenshot({ path: out + '/' + device + '-login-' + colorScheme + '.png' })
      await page.locator('input[type=password]').first().fill('otg-demo-1234'); await page.keyboard.press('Enter')
      await page.waitForTimeout(900)
      try { await action?.(page) } catch (error) { console.log(id, String(error).slice(0, 200)) }
      await page.screenshot({ path: out + '/' + id + '.png' })
    }
    await context.close()
  }
await browser.close(); server.kill()
