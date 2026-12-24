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
  await page.getByLabel('Senha de acesso').fill(PASSWORD)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByLabel('Senha de acesso')).toBeHidden()
}
export const composer = (page: Page) => page.getByRole('textbox', { name: 'Mensagem', exact: true })
