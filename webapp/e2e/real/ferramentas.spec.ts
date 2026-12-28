import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { expect, test, type Page } from '@playwright/test'
import { confirmPassword } from '../helpers'

// O host de verdade com programas falsos (ferramentas-server.ts), numa porta ao lado da dos outros testes reais.
const port = Number(process.env.OTG_E2E_REAL_PORT ?? 4875) + 1
let server: ChildProcess
const said: string[] = [], tell = (line: string) => server.stdin!.write(line + '\n')
test.use({ baseURL: 'http://127.0.0.1:' + port })
test.beforeAll(async () => {
  const temporary = '/dev/shm/otg-web-real'
  server = spawn('node', ['e2e/real/ferramentas-server.ts'], { env: { ...process.env, OTG_REAL_TOOLS_PORT: String(port), HOME: temporary + '/home', TMPDIR: temporary, OTG_VOICE_DIR: '' }, stdio: ['pipe', 'pipe', 'inherit'] })
  createInterface({ input: server.stdout! }).on('line', line => said.push(line))
  await expect.poll(async () => said.includes('PRONTO') && (await fetch('http://127.0.0.1:' + port + '/health').catch(() => undefined))?.ok, { timeout: 30_000 }).toBe(true)
})
test.afterAll(async () => { const gone = new Promise(resolve => { server.once('exit', resolve) }); server.stdin!.end(); await gone })

const sheet = (page: Page) => page.locator('[data-sheet]')
const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
const done = (page: Page) => expect(sheet(page).getByText('Pronta', { exact: true }).first()).toBeVisible({ timeout: 20_000 })
const node = '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/nodejs'

test('instalar, atualizar, remover com o nome, conectar por link e por chave, e a ação de root sem o ajudante', async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto('/' + node)
  await page.getByLabel('Senha de acesso').fill('senha-de-teste')
  await page.getByRole('button', { name: 'Entrar' }).click()
  const version = (id: string) => sheet(page).locator('[data-version="' + id + '"]')
  await expect(version('24.4.0')).toContainText('padrão')
  await expect(version('22.18.0')).toContainText('Usada por OTG')

  // Instalar outra versão ao lado das que já existem.
  await sheet(page).getByLabel('Instalar outra versão').fill('22')
  await sheet(page).getByRole('button', { name: 'Instalar', exact: true }).click()
  let ask = page.getByRole('dialog', { name: /^Instalar Node\.js/ })
  await ask.getByText('Ver os comandos').click()
  await expect(ask).toContainText('nvm install 22.21.1')
  await ask.getByRole('button', { name: 'Instalar', exact: true }).click()
  await confirmPassword(page, 'senha-de-teste')
  await done(page); await go(page, node)
  await expect(version('22.21.1')).toBeVisible()

  // Atualizar para a mais nova, que vira a padrão.
  await sheet(page).getByRole('button', { name: 'Atualizar para 24.12.0' }).click()
  await page.getByRole('dialog', { name: /^Atualizar/ }).getByRole('button', { name: 'Atualizar', exact: true }).click()
  await done(page); await go(page, node)
  await expect(version('24.12.0')).toContainText('padrão')

  // Remover a que um projeto usa: lista o projeto e pede o nome.
  await version('22.18.0').getByRole('button', { name: 'Remover a 22.18.0' }).click()
  ask = page.getByRole('dialog', { name: /^Remover Node\.js/ })
  const run = ask.getByRole('button', { name: 'Remover', exact: true })
  await expect(ask).toContainText('OTG')
  await expect(run).toBeDisabled()
  await ask.getByLabel('Digite Node.js 22.18.0 para confirmar').fill('Node.js 22.18.0')
  await run.click()
  await done(page); await go(page, node)
  await expect(version('24.12.0')).toBeVisible()
  await expect(version('22.18.0')).toHaveCount(0)

  // Conectar por link e código: a tarefa segue sozinha quando a pessoa entra no site.
  await go(page, '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/github')
  await sheet(page).getByRole('button', { name: 'Entrar com a conta' }).click()
  await page.getByRole('dialog', { name: /^Conectar/ }).getByRole('button', { name: 'Conectar', exact: true }).click()
  const enter = page.getByRole('region', { name: 'Falta você entrar' })
  await expect(enter).toContainText('AB12-CD34')
  await expect(enter.getByRole('link', { name: 'Abrir o endereço' })).toHaveAttribute('href', 'https://github.com/login/device')
  tell('entrou')
  await expect(enter).toBeHidden({ timeout: 20_000 })
  await done(page); await go(page, '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/github')
  await expect(sheet(page)).toContainText('ana-exemplo')

  // Conectar por chave: some do campo, não volta para a tela e não vira argumento de programa nenhum.
  const key = 'sk-proj-' + 'Cd2-'.repeat(8)
  await go(page, '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/codex')
  const field = sheet(page).getByLabel(/^Chave de API da OpenAI/)
  await field.fill(key)
  await sheet(page).getByRole('button', { name: 'Entrar com a chave' }).click()
  await expect(page.getByRole('dialog', { name: /^Conectar/ })).toBeVisible()
  await expect(field).toHaveValue('')
  await page.getByRole('dialog', { name: /^Conectar/ }).getByRole('button', { name: 'Conectar', exact: true }).click()
  await done(page)
  expect(await page.content()).not.toContain(key)
  await go(page, '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/codex')
  await expect(sheet(page).getByRole('button', { name: 'Sair da conta' })).toBeVisible()
  expect(await page.content()).not.toContain(key)
  tell('chamadas')
  await expect.poll(() => said.some(line => line.startsWith('CHAMADAS '))).toBe(true)
  const calls = said.find(line => line.startsWith('CHAMADAS '))!
  expect(calls).toContain('--with-api-key'); expect(calls).not.toContain(key)

  // Sem o ajudante com root: o motivo e o comando para copiar, e nada para executar.
  tell('sem-ajudante')
  await go(page, '#/maquinas/casa?aba=seguranca')
  await page.getByRole('button', { name: 'Conferir de novo' }).click()
  await page.locator('[data-check="ssh-password"]').getByRole('button', { name: 'Aceitar só chave' }).click()
  ask = page.getByRole('dialog')
  await expect(ask.getByRole('alert')).toContainText('root')
  await expect(ask.locator('pre')).not.toBeEmpty()
  await expect(ask.getByRole('button', { name: 'Aceitar só chave' })).toHaveCount(0)
})
