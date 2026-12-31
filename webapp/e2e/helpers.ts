import { expect, test as base, type Page } from '@playwright/test'

export const PASSWORD = 'otg-demo-1234'
export const mock = async (page: Page, action: string, data: object = {}) => (await page.request.post('/__mock/' + action, { data })).json() as Promise<{ items?: { method: string; path: string; body: Record<string, unknown> }[] }>

/** O que passa da largura da página ou das áreas que rolam só na vertical (nelas o corte não aparece no document). */
export const sideways = (page: Page) => page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.overflow-y-auto')].filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.className.slice(0, 80) + ' ' + node.scrollWidth + '>' + node.clientWidth))

/** Todo teste falha se a página violar a CSP, quebrar em JavaScript ou rolar para o lado. */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = []
    page.on('pageerror', error => problems.push('erro: ' + error.message))
    page.on('console', message => { if (/Content Security Policy|Refused to/i.test(message.text())) problems.push('csp: ' + message.text()) })
    await mock(page, 'reset')
    await use(page)
    expect(problems).toEqual([])
    expect(await sideways(page), 'rolagem horizontal').toEqual([])
  },
})
export { expect }
export async function login(page: Page, hash = '#/') {
  await page.goto('/' + hash)
  const password = page.getByLabel('Senha de acesso')
  await expect(password.or(page.locator('#conteudo'))).toBeVisible()
  // Quem só atualizou a página continua dentro.
  if (!await password.isVisible()) return
  await password.fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(password).toBeHidden()
}
/** O pedido de senha que uma ação sensível abre. As ações seguintes passam sem perguntar enquanto a confirmação vale. */
export async function confirmPassword(page: Page, password = PASSWORD) {
  const ask = page.getByRole('dialog', { name: 'Confirme a sua senha' })
  await ask.getByLabel('Senha do site').fill(password)
  await ask.getByRole('button', { name: 'Confirmar', exact: true }).click()
  await expect(ask).toBeHidden()
}
/** O painel da conversa: um botão no topo e, no celular, o primeiro item do menu de ações. */
export async function openPanel(page: Page) {
  const actions = page.getByRole('button', { name: 'Ações da conversa' }), toggle = page.getByRole('button', { name: 'Abrir painel' })
  await expect(actions).toBeVisible()
  if (await toggle.isVisible()) return toggle.click()
  await actions.click()
  await page.getByRole('menuitem').first().click()
}
/** O comando rápido abre pela busca, em qualquer tela. */
export async function quickCommand(page: Page) {
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog', { name: 'Buscar e executar' }).getByRole('combobox').fill('comando')
  await page.getByRole('option', { name: 'Comando rápido' }).click()
  return page.getByRole('dialog', { name: 'Comando rápido' })
}
export const composer = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true })
