// O login no navegador: atualizar a página mantém, sair encerra, e o que venceu diz por quê.
import { expect, login, mock, test } from './helpers'

test.beforeEach(async ({ page }) => { await mock(page, 'reset') })
const password = (page: import('@playwright/test').Page) => page.getByLabel('Senha de acesso')
const leave = async (page: import('@playwright/test').Page) => {
  await page.goto('/#/ajustes')
  await page.getByRole('button', { name: 'Sair', exact: true }).first().click()
  await page.getByRole('dialog', { name: 'Sair do OTG?' }).getByRole('button', { name: 'Sair' }).click()
}

test('R110: atualizar a página continua dentro, na mesma tela, e nada do login fica ao alcance de um script', async ({ page, context }) => {
  await login(page, '#/ajustes/conta')
  await page.reload()
  await expect(page.locator('#conteudo')).toBeVisible()
  await expect(page).toHaveURL(/#\/ajustes\/conta$/)
  await expect(password(page)).toHaveCount(0)
  // Outra aba do mesmo navegador também já está dentro.
  const other = await context.newPage()
  await other.goto('/#/ajustes')
  await expect(other.locator('#conteudo')).toBeVisible()
  await other.close()
  const [cookie] = await context.cookies()
  expect(cookie).toMatchObject({ name: '__Host-otg', httpOnly: true, secure: true, sameSite: 'Strict', path: '/', expires: -1 })
  expect(await page.evaluate(value => (document.cookie + JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).includes(value), cookie!.value)).toBe(false)
})

test('R110: depois de sair, atualizar não volta para dentro, nem quando a saída foi sem conexão', async ({ page, context }) => {
  await login(page)
  await leave(page)
  await expect(password(page)).toBeVisible()
  expect(await context.cookies()).toEqual([])
  await page.reload()
  await expect(password(page)).toBeVisible()

  await login(page)
  await page.route('**/v1/logout', route => route.abort())
  await leave(page)
  await expect(password(page)).toBeVisible()
  await expect.poll(async () => (await context.cookies()).length).toBe(0)
  await page.reload()
  await expect(password(page)).toBeVisible()
})

test('R110: o login que venceu com a página fechada pede a senha e diz por quê', async ({ page }) => {
  await login(page)
  await page.goto('about:blank')
  await mock(page, 'expire')
  await page.goto('/')
  await expect(page.getByText('Sessão expirada. Entre novamente.')).toBeVisible()
  await expect(password(page)).toBeVisible()
})
