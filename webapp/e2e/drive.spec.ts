import type { Page } from '@playwright/test'
import { confirmPassword, expect, login, mock, PASSWORD, test } from './helpers'

const SCREEN = '#/ajustes/contas'
const part = (page: Page, name: string) => page.getByRole('main').getByRole('region', { name, exact: true })
test.beforeEach(async ({ page, isMobile }) => { if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 }) })

test('contas: cada máquina mostra as IAs dela, e Conectar começa a entrada na máquina escolhida', async ({ page }) => {
  await login(page, SCREEN)
  await expect(part(page, 'IAs, GitHub e GitLab').getByRole('button', { name: /^Conectar Codex em / }).first()).toBeVisible()
  await part(page, 'IAs, GitHub e GitLab').getByRole('button', { name: /^Conectar Codex em VPS/ }).click()
  await page.getByRole('dialog', { name: /^Conectar/ }).getByRole('button', { name: 'Conectar', exact: true }).click()
  await confirmPassword(page)
  // Pelo computador, o endereço para onde o site volta se cola aqui.
  const enter = page.getByRole('region', { name: 'Falta você entrar' })
  await expect(enter.getByRole('link', { name: 'Abrir link' })).toBeVisible()
  await enter.getByLabel('Endereço da página que não abriu').fill('http://127.0.0.1:1455/auth/callback?code=c1&state=e1')
  await enter.getByRole('button', { name: 'Enviar' }).click()
  await expect(enter).toHaveCount(0)
  const asked = (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/v1/ops') && item.body.action === 'plan')
  expect(asked.map(item => [item.path, item.body.op, item.body.params])).toEqual([['/pc/vps/v1/ops', 'agent.connect', { agent: 'codex', method: 'account' }]])
})

test('contas: dentro do app o Codex entra sozinho quando o site volta, sem código nem nada para colar', async ({ page }) => {
  const { token } = await (await page.request.post('/v1/login', { data: { password: PASSWORD } })).json() as { token: string }
  await page.addInitScript(value => {
    const signed: string[] = []
    Object.assign(window, { signed, OtgNative: { session: () => JSON.stringify({ pcs: [{ id: 'vps', name: 'VPS', prefix: '/pc/vps', token: value }] }), expired() {}, back() {}, haptic() {}, setBadge() {}, openExternal() {}, signIn: (url: string) => signed.push(url) } })
  }, token)
  await page.goto('/?app=android' + SCREEN)
  await part(page, 'IAs, GitHub e GitLab').getByRole('button', { name: /^Conectar Codex em VPS/ }).click()
  await page.getByRole('dialog', { name: /^Conectar/ }).getByRole('button', { name: 'Conectar', exact: true }).click()
  await confirmPassword(page)
  const enter = page.getByRole('region', { name: 'Falta você entrar' })
  await expect(enter).toContainText('No fim você volta para cá e a conta entra sozinha.')
  await expect(enter.getByLabel('Endereço da página que não abriu')).toBeHidden()
  await enter.getByRole('link', { name: 'Abrir link' }).click()
  expect(await page.evaluate(() => (window as unknown as { signed: string[] }).signed)).toEqual(['https://exemplo.com/oauth?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=e1'])
  await page.evaluate(() => window.otgReturned!('http://127.0.0.1:1455/auth/callback?code=c1&state=e1'))
  await expect(enter).toHaveCount(0)
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => /\/v1\/tasks\//.test(item.path) && item.body?.action === 'answer').map(item => item.body.text)).toEqual(['http://127.0.0.1:1455/auth/callback?code=c1&state=e1'])
})

test('contas: no Antigravity o link é um botão, e o código que o site mostra se cola embaixo dele', async ({ page }) => {
  await login(page, SCREEN)
  await part(page, 'IAs, GitHub e GitLab').getByRole('button', { name: /^Conectar Antigravity em VPS/ }).click()
  await page.getByRole('dialog', { name: /^Conectar/ }).getByRole('button', { name: 'Conectar', exact: true }).click()
  await confirmPassword(page)
  const enter = page.getByRole('region', { name: 'Falta você entrar' })
  await page.context().route('https://exemplo.com/**', route => route.fulfill({ body: 'entrar' }))
  const [opened] = await Promise.all([page.waitForEvent('popup'), enter.getByRole('link', { name: 'Abrir link' }).click()])
  await expect(opened).toHaveURL('https://exemplo.com/entrar?code=true')
  await enter.getByLabel(/Copie e cole aqui/).fill('abc#123')
  await enter.getByRole('button', { name: 'Enviar' }).click()
  await expect(enter).toHaveCount(0)
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => /\/v1\/tasks\//.test(item.path) && item.body?.action === 'answer').map(item => item.body.text)).toEqual(['abc#123'])
})

test('Google Drive: entra uma vez, todas as máquinas recebem, e a chave secreta não volta para a tela', async ({ page }) => {
  await login(page, SCREEN)
  const drive = part(page, 'Google Drive')
  // O app que já está no rclone de uma máquina é a primeira escolha.
  await expect(drive.getByLabel(/^App do Google/)).toHaveValue('casa|meu-drive')
  await drive.getByLabel(/^App do Google/).selectOption('Outro app')
  await drive.getByText('Como criar o app do Google').click()
  await expect(drive.getByRole('link', { name: 'Abrir link' })).toHaveCount(3)
  await drive.getByLabel('ID do cliente', { exact: true }).fill('123-abc.apps.googleusercontent.com')
  await drive.getByLabel(/^Chave secreta do cliente/).fill('segredo-de-exemplo')
  await drive.getByRole('button', { name: 'Conectar o Google Drive' }).click()
  await confirmPassword(page)
  await expect(drive.getByRole('link', { name: 'Entrar no Google' })).toHaveAttribute('href', 'https://exemplo.com/entrar-no-google')
  await drive.getByLabel('Endereço da página que não abriu').fill('http://127.0.0.1:53682/?state=a&code=b')
  await drive.getByRole('button', { name: 'Conectar', exact: true }).click()
  await expect(drive).toContainText('ana@exemplo.com')
  await expect(drive.getByRole('region', { name: 'Nas máquinas' }).getByRole('listitem').filter({ hasText: '/home/demo/Drive' })).toHaveCount(2)
  await expect(drive).toContainText('Sem conexão. Ela se prepara quando voltar.')
  expect(await page.content()).not.toContain('segredo-de-exemplo')
})

test('Google Drive: abre as pastas, e o endereço público só existe nos lançamentos e com aviso', async ({ page }) => {
  await login(page); await mock(page, 'drive', { on: true }); await page.goto('/' + SCREEN)
  const files = part(page, 'Google Drive').getByRole('region', { name: 'Arquivos do Drive' }), copy = files.getByRole('button', { name: /^Copiar o endereço de/ })
  await files.getByRole('button', { name: 'Lançamentos' }).click()
  await expect(files.getByRole('link', { name: 'launcher-2.1.0.apk' })).toBeVisible()
  await expect(copy).toHaveCount(0)
  await page.getByRole('switch', { name: /^Endereço público para os lançamentos/ }).click()
  await page.getByRole('dialog', { name: 'Abrir os lançamentos para todos?' }).getByRole('button', { name: 'Abrir', exact: true }).click()
  await confirmPassword(page)
  await expect(page.getByRole('switch', { name: /^Endereço público para os lançamentos/ })).toBeChecked()
  await files.getByRole('button', { name: 'Meu Drive' }).click()
  await files.getByRole('button', { name: 'Jogos' }).click()
  await expect(files.getByRole('link', { name: 'Corrida.gba' })).toBeVisible()
  await expect(copy).toHaveCount(0)
})

test('Google Drive: libera espaço de uma máquina pela prévia e traz de volta', async ({ page }) => {
  await login(page); await mock(page, 'drive', { on: true }); await page.goto('/' + SCREEN)
  const machine = part(page, 'Google Drive').getByRole('region', { name: 'Nas máquinas' }).getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Liberar espaço' }) }).first()
  await machine.getByRole('button', { name: 'Liberar espaço' }).click()
  await machine.getByRole('button', { name: 'Procurar o que é grande' }).click()
  await machine.getByRole('button', { name: 'Levar /home/demo/dev/antigo para o Drive' }).click()
  const ask = page.getByRole('dialog', { name: /^Levar antigo para o Drive/ })
  await expect(ask).toContainText('A cópia é conferida antes de apagar daqui')
  await ask.getByRole('button', { name: 'Levar', exact: true }).click()
  await confirmPassword(page)
  await expect(page.locator('[data-sheet]')).toContainText('pronto', { timeout: 15_000 })
  await page.evaluate(to => { location.hash = to }, SCREEN)
  // A lista se refaz sozinha quando a tarefa termina.
  await expect(machine.getByRole('button', { name: 'Trazer /home/demo/dev/antigo de volta' })).toBeVisible()
})

test('Google Drive: quando o Google recusa o acesso, a tela diz por que e oferece conectar de novo', async ({ page }) => {
  await login(page); await mock(page, 'drive', { on: true, refused: true }); await page.goto('/' + SCREEN)
  await expect(part(page, 'Google Drive').getByRole('alert')).toContainText('O Google não aceita mais o acesso de ana@exemplo.com')
  await expect(part(page, 'Google Drive').getByRole('button', { name: 'Conectar o Google Drive' })).toBeVisible()
})
