import type { Page } from '@playwright/test'
import { install } from './a11y/measure'
import { confirmPassword, expect, login, mock, test } from './helpers'

const scene = (page: Page, name: string, provider: string) => mock(page, 'nuvem', { pc: 'casa', scene: name, provider })
const side = (page: Page, name: string) => page.getByRole(page.viewportSize()!.width < 1024 ? 'dialog' : 'complementary', { name })
const line = (page: Page) => page.getByRole('main').locator('[data-power]')
const posts = async (page: Page, end: string) => [...new Map(((await mock(page, 'log')).items ?? []).filter(item => item.method === 'POST' && item.path.endsWith(end)).map(item => [JSON.stringify(item.body), item.body])).values()]
const nameOf = async (page: Page) => (await page.getByRole('main').getByRole('button', { name: /^Ações de / }).first().getAttribute('aria-label'))!.slice('Ações de '.length)
const FILE = JSON.stringify({ type: 'service_account', project_id: 'exemplo-projeto', private_key_id: '0123456789abcdef5a6b', private_key: 'chave-privada-de-exemplo', client_email: 'otg@exemplo-projeto.iam.gserviceaccount.com' })

test('conectar a Azure: os dois papéis prontos, a validade obrigatória, e o segredo não volta', async ({ page }) => {
  await login(page, '#/maquinas/vps')
  await page.getByRole('main').getByRole('button', { name: 'Ações de VPS de produção' }).click()
  await page.getByRole('menuitem', { name: 'Conectar provedor' }).click()
  const form = side(page, 'Conectar uma conta'), send = form.getByRole('button', { name: 'Testar e conectar' })
  await form.getByLabel('Microsoft Azure').check()
  await expect(form.getByText('"Microsoft.Compute/virtualMachines/deallocate/action"')).toBeVisible()
  await expect(form.getByText(/powerOff/)).toHaveCount(0)
  for (const [label, value] of [['ID do diretório (locatário)', '00001111-aaaa-4222-bbbb-3333cccc4444'], ['ID do aplicativo (cliente)', '00002222-aaaa-4222-bbbb-3333cccc4444'], ['Valor do segredo', 'segredo-de-exemplo-00007E3B'], ['ID da assinatura', '00000000-0000-4000-8000-000000000000'], ['Grupos de recursos', 'rg-otg']] as const) await form.getByLabel(label).fill(value)
  await send.click()
  // Sem a data, o formulário não sai: vencido o segredo, ninguém religaria a máquina.
  expect(await form.getByLabel('Vale até').evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true)
  expect(await posts(page, 'cloud/accounts')).toHaveLength(0)
  await form.getByLabel('Vale até').fill('2099-01-31')
  await send.click()
  await confirmPassword(page)
  await expect(side(page, 'Qual máquina é esta no provedor?')).toBeVisible()
  expect(await posts(page, 'cloud/accounts')).toMatchObject([{ provider: 'azure', secret: { groups: 'rg-otg' }, expiresAt: expect.any(Number) }])
  expect(await page.content()).not.toContain('segredo-de-exemplo')
})

test('conectar o Google pelo arquivo: outro arquivo é recusado, e a chave bloqueada pela organização tem explicação', async ({ page }) => {
  await login(page, '#/maquinas/vps')
  await page.getByRole('main').getByRole('button', { name: 'Ações de VPS de produção' }).click()
  await page.getByRole('menuitem', { name: 'Conectar provedor' }).click()
  const form = side(page, 'Conectar uma conta'), send = form.getByRole('button', { name: 'Testar e conectar' }), file = form.getByLabel('Arquivo da chave (JSON)')
  await form.getByLabel('Google Cloud').check()
  await expect(form.getByRole('note')).toContainText('iam.managed.disableServiceAccountKeyCreation')
  await file.fill('{"isto": "é outra coisa, com mais de dezesseis letras"}')
  await send.click()
  await confirmPassword(page)
  await expect(form.getByRole('alert')).toHaveText('Confira a chave: ela não tem o formato que este provedor usa.')
  await form.locator('input[type=file]').setInputFiles({ name: 'chave.json', mimeType: 'application/json', buffer: Buffer.from(FILE) })
  await expect(file).toHaveValue(FILE)
  await expect(form.getByLabel(/^Ver, ligar e parar/)).toBeChecked()
  await form.getByLabel(/^Só ver/).check()
  await send.click()
  await expect(side(page, 'Qual máquina é esta no provedor?')).toBeVisible()
  expect((await posts(page, 'cloud/accounts')).at(-1)).toMatchObject({ provider: 'google', secret: { scope: 'view', file: FILE } })
  expect(await page.content()).not.toContain('chave-privada-de-exemplo')
})

test('Azure desligada por dentro: a tela diz que ainda cobra, e liberar passa pela prévia e pelo nome', async ({ page }) => {
  test.slow()
  await scene(page, 'cobrada', 'azure')
  await login(page, '#/maquinas/casa')
  const name = await nameOf(page), button = line(page).getByRole('button', { name: 'Liberar a máquina' })
  await expect(line(page)).toContainText('Desligada, mas cobrando')
  await expect(line(page)).toContainText('cobra a máquina inteira até ela ser liberada')
  await expect(line(page).getByRole('button', { name: 'Ligar a máquina' })).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: 'Ações de ' + name }).click()
  await expect(page.getByRole('menuitem', { name: 'Liberar a máquina' })).toBeEnabled()
  await expect(page.getByRole('menuitem', { name: 'Parar a máquina' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await button.click()
  const ask = page.getByRole('dialog', { name: 'Liberar ' + name + '?' }), go = ask.getByRole('button', { name: 'Liberar a máquina' })
  await expect(ask).toContainText('O sistema dela já está desligado. Liberar só acaba com a cobrança.')
  await expect(ask).toContainText('O disco temporário, se ela tiver um, é apagado ao liberar.')
  await expect(go).toBeDisabled()
  await ask.getByLabel('Digite ' + name + ' para confirmar').fill(name)
  await go.click()
  await confirmPassword(page)
  await expect(ask).toBeHidden()
  for (let step = 0; step < 3; step++) await mock(page, 'nuvemPasso', { pc: 'casa' })
  await expect(line(page)).toContainText(/^Parada por/, { timeout: 20_000 })
  await expect(line(page)).toContainText('Discos e IP fixo continuam sendo cobrados.')
  await expect(button).toHaveCount(0)
  expect(await posts(page, 'machines/casa/power/run')).toHaveLength(1)
})

test('Google sem o OTG no ar: o menu diz que o reinício é à força, e a prévia repete', async ({ page }) => {
  await scene(page, 'calada', 'google')
  await login(page, '#/maquinas/casa')
  const name = await nameOf(page)
  await page.getByRole('main').getByRole('button', { name: 'Ações de ' + name }).click()
  await page.getByRole('menuitem', { name: 'Forçar reinício' }).click()
  const ask = page.getByRole('dialog', { name: 'Reiniciar ' + name + '?' })
  await expect(ask).toContainText('Este provedor desliga na força, como tirar da tomada.')
  await expect(ask.getByRole('button', { name: 'Forçar reinício' })).toBeVisible()
})

test('os dois formulários e a máquina que ainda cobra cabem de 360 a 1440 px, no claro e no escuro, com contraste AA e alvo de 44 px', async ({ page }, info) => {
  test.setTimeout(180_000)
  const touch = info.project.name === 'celular'
  await page.addInitScript(install)
  const views: [hash: string, ready: () => Promise<unknown>][] = [
    ['vps?lado=nuvem:vps', () => page.getByLabel('Microsoft Azure').check()],
    ['vps?lado=nuvem:vps', async () => { await page.getByLabel('Google Cloud').check(); await page.getByLabel(/^Só ver/).scrollIntoViewIfNeeded() }],
    ['casa', () => expect(line(page)).toContainText('Desligada, mas cobrando')],
    ['casa', async () => { await line(page).getByRole('button', { name: 'Liberar a máquina' }).click(); await expect(page.getByLabel(/^Digite .* para confirmar$/)).toBeVisible() }],
  ]
  for (const [index, [hash, ready]] of views.entries()) {
    await mock(page, 'reset')
    if (hash === 'casa') await scene(page, 'cobrada', 'azure')
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    await page.goto('about:blank')
    await login(page, '#/maquinas/' + hash)
    await ready()
    for (const width of touch ? [360, 390, 768] : [1024, 1280, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: touch ? 844 : 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const found = await page.evaluate(async min => { await window.otgA11y.settled(); return [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()] }, touch ? 44 : 24)
      expect(found, [index, hash, width, colorScheme].join(' ')).toEqual([])
    }
  }
})
