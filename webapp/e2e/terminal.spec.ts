import type { Page } from '@playwright/test'
import { confirmPassword, expect, login, mock, PASSWORD, test } from './helpers'

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024
/** Entra na página de terminais da máquina e confirma a senha, que o terminal sempre pede. */
async function enter(page: Page) {
  await login(page, '#/terminal/casa')
  await page.getByRole('button', { name: 'Confirmar senha' }).click()
  await confirmPassword(page)
}
const rows = (page: Page) => page.locator('.xterm-rows')
const type = async (page: Page, text: string) => { await page.locator('.xterm').last().click(); await page.keyboard.type(text); await page.keyboard.press('Enter') }

test('áreas, divisões e nomes voltam iguais depois de recarregar, e o arranjo de outro aparelho é adotado sem perder terminal', async ({ page }) => {
  test.skip(!wide(page), 'as divisões são da tela larga')
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  await type(page, 'echo primeiro')
  await expect(rows(page)).toContainText('primeiro')
  await page.getByRole('button', { name: 'Dividir ao lado' }).click()
  await expect(page.locator('.xterm')).toHaveCount(2)
  // Lado a lado: a segunda começa onde a primeira acaba.
  const [left, right] = await page.locator('.dv-groupview').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()).map(box => [Math.round(box.left), Math.round(box.right), Math.round(box.top)]))
  expect(right![0]).toBeGreaterThanOrEqual(left![1]! - 2)
  expect(right![2]).toBe(left![2])
  // Uma aba a mais na divisão da direita, com nome dado pelo duplo clique.
  await page.getByRole('button', { name: 'Novo terminal nesta divisão' }).last().click()
  await expect(page.locator('.dv-tab')).toHaveCount(3)
  await page.locator('.dv-tab').last().dblclick()
  const name = page.getByRole('dialog', { name: 'Nome do terminal' })
  await name.getByRole('textbox').fill('logs da api')
  await name.getByRole('button', { name: 'Salvar' }).click()
  await expect(page.locator('.dv-tab').last()).toContainText('logs da api')
  // Outra área, com um terminal em outra máquina, por ssh.
  await page.getByRole('button', { name: 'Área', exact: true }).click()
  const area = page.getByRole('dialog', { name: 'Nova área' })
  await area.getByRole('textbox').fill('Servidor')
  await area.getByRole('button', { name: 'Criar' }).click()
  await expect(page.getByRole('tab', { name: 'Servidor' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: 'Mais ações do terminal' }).click()
  await page.getByRole('menuitem', { name: /Servidor de testes/ }).click()
  await expect(rows(page)).toContainText('deploy@servidor-de-testes')
  const drawn = async () => ({ areas: await page.getByRole('tablist', { name: 'Áreas' }).getByRole('tab').allTextContents(), tabs: await page.locator('.dv-tab').allTextContents(), groups: await page.locator('.dv-groupview').count() })
  await page.getByRole('tab', { name: 'Geral' }).click()
  await expect(page.locator('.dv-tab')).toHaveCount(3)
  const before = await drawn()
  expect([before.areas, before.groups, before.tabs.at(-1)]).toEqual([['Geral', 'Servidor'], 2, 'logs da api'])
  // O arranjo é gravado pouco depois da última mudança.
  await page.waitForTimeout(1200)
  // Recarregar derruba a entrada do simulador: a pessoa entra de novo e encontra tudo onde deixou.
  await page.reload()
  await page.getByLabel('Senha de acesso').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  const again = page.getByRole('button', { name: 'Confirmar senha' })
  await expect(again.or(page.locator('.dv-tab').first())).toBeVisible()
  if (await again.isVisible()) { await again.click(); await confirmPassword(page) }
  await expect(page.locator('.dv-tab')).toHaveCount(3)
  expect(await drawn()).toEqual(before)
  await expect(rows(page).first()).toContainText('primeiro')
  // Outro aparelho da mesma pessoa troca o nome de uma área: esta tela passa a mostrar o de lá, com os mesmos terminais.
  const saved = (await (await page.request.post('/__mock/terminal-layout', { data: {} })).json()).layout as { areas: { name: string }[] }
  await page.request.post('/__mock/terminal-layout', { data: { areas: saved.areas.map((item, index) => index ? item : { ...item, name: 'Loja' }) } })
  await expect(page.getByRole('tab', { name: 'Loja' })).toBeVisible()
  await expect(page.locator('.dv-tab')).toHaveCount(3)
})

test('saída enorme não trava a tela nem perde o fim; OSC 52 e título não têm efeito', async ({ page }) => {
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  const title = await page.title()
  await mock(page, 'terminal-say', { text: '\x1b]52;c;c2VncmVkbw==\x07\x1b]0;invadido\x07\x1b]2;invadido\x1b\\depois-do-osc' })
  await expect(rows(page)).toContainText('depois-do-osc')
  expect(await page.title()).toBe(title)
  await mock(page, 'terminal-flood', { mb: 10 })
  await expect(rows(page)).toContainText('FIM-DA-SAIDA')
  // A tela continua respondendo, do ponto em que a máquina está.
  await type(page, 'echo segue-vivo')
  await expect(rows(page)).toContainText('segue-vivo')
})

test('colar várias linhas pede confirmação com o texto à vista', async ({ page }) => {
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  const paste = (text: string) => page.locator('.xterm').evaluate((node, value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    node.querySelector('textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
  await paste('echo um\necho dois\n')
  const ask = page.getByRole('dialog', { name: /Colar 2 linhas em / })
  await expect(ask).toContainText('echo dois')
  await ask.getByRole('button', { name: 'Cancelar' }).click()
  await expect(rows(page)).not.toContainText('echo um')
  await paste('echo um\necho dois\n')
  await page.getByRole('dialog', { name: /Colar 2 linhas em / }).getByRole('button', { name: 'Colar' }).click()
  await expect(rows(page)).toContainText('dois')
})

test('em 390 px: abrir, trocar, digitar Ctrl+C e fechar com alvos de 44 px', async ({ page }) => {
  test.skip(wide(page), 'o celular mostra um terminal por vez')
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  await page.getByRole('button', { name: 'Novo terminal', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Terminal 2 de 2' })).toBeVisible()
  const keys = page.getByRole('toolbar', { name: 'Teclas do terminal' })
  for (const box of await keys.getByRole('button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()))) { expect(box.height).toBeGreaterThanOrEqual(44); expect(box.width).toBeGreaterThanOrEqual(44) }
  // Ctrl fica preso até a tecla seguinte: com "c", o programa recebe o Ctrl+C.
  await page.locator('.xterm').click()
  await page.keyboard.type('sleep 100')
  await keys.getByRole('button', { name: 'Ctrl', exact: true }).click()
  await expect(keys.getByRole('button', { name: 'Ctrl', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.type('c')
  await expect(rows(page)).toContainText('sleep 100^C')
  await expect(keys.getByRole('button', { name: 'Ctrl', exact: true })).toHaveAttribute('aria-pressed', 'false')
  // Trocar: a lista por área, com cada linha no tamanho do dedo.
  await page.getByRole('button', { name: 'Terminal 2 de 2' }).click()
  const list = page.getByRole('dialog', { name: 'Terminais' })
  for (const box of await list.locator('section button').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()))) expect(box.height).toBeGreaterThanOrEqual(44)
  await list.locator('section button.flex-1').first().click()
  await expect(page.getByRole('button', { name: 'Terminal 1 de 2' })).toBeVisible()
  await expect(rows(page)).not.toContainText('sleep 100')
  // Fechar: pela lista, com confirmação, porque encerra o que roda nele.
  await page.getByRole('button', { name: 'Terminal 1 de 2' }).click()
  await list.getByRole('button', { name: /^Encerrar / }).first().click()
  await page.getByRole('dialog', { name: 'Encerrar este terminal?' }).getByRole('button', { name: 'Encerrar' }).click()
  await expect(list.locator('section button[aria-current], section button.flex-1')).toHaveCount(1)
  await list.getByRole('button', { name: 'Fechar' }).click()
  await expect(page.getByRole('button', { name: 'Terminal 1 de 1' })).toBeVisible()
  await expect(rows(page)).toContainText('sleep 100')
})

test('limite de terminais: a máquina recusa e a tela diz quantos estão abertos', async ({ page }) => {
  test.skip(wide(page), 'basta em uma largura')
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  for (let count = 2; count <= 12; count++) { await page.getByRole('button', { name: 'Novo terminal', exact: true }).click(); await expect(page.getByRole('button', { name: 'Terminal ' + count + ' de ' + count })).toBeVisible() }
  await page.getByRole('button', { name: 'Novo terminal', exact: true }).click()
  await expect(page.getByText('12 terminais abertos. Feche um para abrir outro.')).toBeVisible()
})

test('dois computadores na mesma página: a divisão feita em um continua divisão, e o outro só a mostra', async ({ page, browser }) => {
  test.skip(!wide(page), 'as divisões são da tela larga')
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  await page.waitForTimeout(900)
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } }), other = await context.newPage()
  await enter(other)
  await expect(other.locator('.dv-tab')).toHaveCount(1)
  await mock(page, 'log')
  const saves = async () => ((await mock(page, 'log')).items ?? []).filter(item => item.body?.action === 'save-layout').length
  const before = await saves()
  for (const [button, groups] of [['Dividir ao lado', 2], ['Dividir abaixo', 3]] as const) {
    await page.getByRole('button', { name: button }).click()
    await expect(page.locator('.dv-groupview')).toHaveCount(groups)
    await expect(other.locator('.dv-groupview')).toHaveCount(groups)
  }
  await page.waitForTimeout(6000)
  for (const each of [page, other]) { await expect(each.locator('.dv-groupview')).toHaveCount(3); await expect(each.locator('.dv-tab')).toHaveCount(3) }
  expect(await saves() - before).toBe(2)
  await context.close()
})

test('duas telas no mesmo terminal: o tamanho é de quem usa, a outra diz por quê, e volta quando ela sai', async ({ page, browser }) => {
  test.skip(!wide(page), 'esta é a tela do computador')
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  const cols = () => page.locator('.xterm-screen').evaluate(node => Math.round(node.getBoundingClientRect().width))
  const own = await cols()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), phone = await context.newPage()
  await enter(phone)
  await expect(rows(phone)).toContainText('demo@casa')
  await expect(page.getByText(/No tamanho de outra tela: /)).toBeVisible()
  expect(await cols()).toBeLessThan(own / 2)
  // Digitar no computador toma o tamanho de volta; o celular passa a desenhar no dele.
  const notice = page.getByText(/No tamanho de outra tela: /)
  expect((await notice.boundingBox())!.height).toBeLessThan(30)
  await type(page, 'echo daqui')
  await expect(page.getByText(/No tamanho de outra tela: /)).toBeHidden()
  await expect(phone.getByText(/No tamanho de outra tela: /)).toBeVisible()
  await phone.getByRole('button', { name: 'Usar o tamanho desta tela' }).click()
  await expect(page.getByText(/No tamanho de outra tela: /)).toBeVisible()
  await phone.goto('about:blank')
  await expect(page.getByText(/No tamanho de outra tela: /)).toBeHidden()
  await expect.poll(cols).toBe(own)
  await context.close()
})

test('o xterm não responde pela máquina, e o reinício do OTG com a tela aberta não a congela', async ({ page }) => {
  await enter(page)
  await page.getByRole('button', { name: 'Abrir terminal' }).click()
  await expect(rows(page)).toContainText('demo@casa')
  await mock(page, 'terminal-say', { text: '\x1b[c\x1b[>c\x1b[6n\x1b[?6n\x1b[?25$p\x1bP$qm\x1b\\\x1b]10;?\x07\x1b]11;?\x07\x1b]4;1;?\x07perguntas-feitas' })
  await expect(rows(page)).toContainText('perguntas-feitas')
  await page.waitForTimeout(300)
  expect(((await mock(page, 'log')).items ?? []).filter(item => item.body?.action === 'input')).toEqual([])
  await mock(page, 'terminal-restart')
  await page.waitForTimeout(300)
  await type(page, 'echo depois-do-reinicio')
  await expect(rows(page)).toContainText('depois-do-reinicio')
})
