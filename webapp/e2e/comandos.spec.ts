import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request as ask } from 'node:http'
import { createSecureServer, type Http2SecureServer, type ServerHttp2Stream } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { composer, confirmPassword, expect, login, sideways, test } from './helpers'

const uid = (number: number) => '00000000-0000-4000-8000-' + String(number).padStart(12, '0')
const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
/** O que foi copiado, sem depender da permissão do navegador. */
const clipboard = async (page: Page) => { await page.addInitScript(() => { const kept: string[] = []; Object.assign(window, { copied: kept }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { kept.push(text) } } }) }) }
const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied: string[] }).copied)
const INSIDE = 'cd /home/demo/dev/project-otg && claude --resume cli-s-relay'
/** Na tela larga abre o menu do botão do cabeçalho; na estreita, o painel dos comandos, pelo menu da conversa. */
const inTerminal = async (page: Page, narrow: boolean) => {
  await page.getByRole('button', { name: narrow ? 'Ações da conversa' : 'Continuar no terminal' }).click()
  if (narrow) await page.getByRole('menuitem', { name: 'Continuar no terminal' }).click()
}
/** O que atravessa os dois shells vai codificado; dentro há a mesma pasta e a mesma conversa. */
const DIRECT = `ssh -t devops@203.0.113.20 "echo ${btoa(`export OTG_PASTA=/home/demo/dev/project-otg && exec "$SHELL" -lic 'cd "$OTG_PASTA" && claude --resume cli-s-relay' <&1\n`)}|base64 -d|sh"`

test('do cabeçalho da conversa, pelo teclado, copia o ssh que já a abre; o painel mostra os três', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Na tela estreita o caminho é o menu da conversa, no teste seguinte.')
  await clipboard(page)
  await login(page, '#/s/casa/s-relay')
  const button = page.getByRole('button', { name: 'Continuar no terminal' })
  await button.focus(); await page.keyboard.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'Copiar o ssh que já abre a conversa' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Copiado.')).toBeVisible()
  await expect(button).toBeFocused()
  await button.click(); await page.getByRole('menuitem', { name: 'Copiar o comando para quem está na máquina' }).click()
  await button.click(); await page.getByRole('menuitem', { name: 'Copiar o comando ssh' }).click()
  expect(await copied(page)).toEqual([DIRECT, INSIDE, 'ssh devops@203.0.113.20'])
  await button.click(); await page.getByRole('menuitem', { name: 'Ver os comandos' }).click()
  const sheet = page.locator('[data-sheet]')
  await expect(sheet.getByRole('region', { name: 'Do seu computador, direto na conversa' })).toContainText(DIRECT)
  await sheet.getByRole('button', { name: 'Copiar: Já dentro da máquina' }).click()
  await expect(sheet.getByText('Copiado')).toBeVisible()
})

test('na tela estreita, o menu da conversa leva aos três comandos, e o cabeçalho mostra a máquina, o usuário e o IP', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Na tela larga o botão fica no cabeçalho, no teste anterior.')
  await clipboard(page)
  await login(page, '#/s/casa/s-relay')
  await expect(page.getByRole('button', { name: 'Ações da conversa' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continuar no terminal' })).toBeHidden()
  const address = page.getByRole('main').getByRole('button', { name: 'Copiar devops@203.0.113.20' }).first()
  expect(await address.locator('span').first().evaluate(user => user.scrollWidth - user.clientWidth), 'o usuário aparece inteiro').toBeLessThanOrEqual(0)
  await inTerminal(page, isMobile)
  const sheet = page.locator('[data-sheet]')
  for (const name of ['Do seu computador, direto na conversa', 'Já dentro da máquina', 'Só entrar na máquina']) await sheet.getByRole('button', { name: 'Copiar: ' + name }).click()
  expect(await copied(page)).toEqual([DIRECT, INSIDE, 'ssh devops@203.0.113.20'])
})

test('o projeto, a máquina e o card também levam ao terminal', async ({ page }) => {
  await clipboard(page)
  await login(page, '#/projetos?lado=comandos:vps/p/p-loja')
  const sheet = page.locator('[data-sheet]')
  await expect(sheet.getByRole('region', { name: 'Claude Code: do seu computador' })).toContainText('ssh -t -p 2222 deploy@203.0.113.10')
  await expect(sheet.getByRole('region', { name: 'Codex: já dentro da máquina' })).toContainText('cd /srv/lojamodelo && codex')
  await expect(sheet.getByRole('region', { name: 'Antigravity: já dentro da máquina' })).toContainText('cd /srv/lojamodelo && agy')
  await go(page, '#/maquinas/vps')
  await page.getByRole('main').getByRole('button', { name: /^Ações de VPS/ }).filter({ visible: true }).first().click()
  await page.getByRole('menuitem', { name: 'Copiar o comando ssh' }).click()
  await expect.poll(() => copied(page)).toEqual(['ssh -p 2222 deploy@203.0.113.10'])
  await go(page, '#/kanban/' + uid(7))
  await page.getByRole('dialog').getByRole('button', { name: 'Mais ações' }).click()
  await page.getByRole('menuitem', { name: 'Continuar no terminal' }).click()
  const over = page.getByRole('dialog', { name: 'Continuar no terminal' })
  await expect(over.getByRole('region', { name: 'Já dentro da máquina' })).toContainText(INSIDE)
  await page.keyboard.press('Escape')
  await expect(over).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(1)
})

test('aberta na CLI, a conversa diz em que terminal, e enviar a traz para cá', async ({ page }) => {
  await login(page, '#/s/casa/s-antiga-2')
  await expect(page.getByText('Aberta no terminal pts/3 da máquina. Enviar traz a conversa para cá e fecha o programa de lá.')).toBeVisible()
  await page.getByRole('textbox', { name: 'Mensagem' }).fill('Siga por aqui')
  await expect(page.getByRole('button', { name: 'Enviar', exact: true })).toBeEnabled()
})

test('com a IA trabalhando, o comando avisa antes de abrir', async ({ page, isMobile }) => {
  await clipboard(page)
  await login(page, '#/s/casa/s-fila')
  await inTerminal(page, isMobile)
  if (isMobile) await page.locator('[data-sheet]').getByRole('button', { name: 'Copiar: Já dentro da máquina' }).click()
  else { await page.getByRole('menuitem', { name: 'Copiar o comando para quem está na máquina' }).click(); await expect(page.getByText('espere ela terminar')).toBeVisible() }
  expect((await copied(page))[0]).toMatch(/^printf '%s ' 'A IA trabalha nesta conversa .*' && read OTG_ENTER && cd \//)
})

test('quem administra a máquina informa a porta, e o comando muda com ela', async ({ page }) => {
  await login(page, '#/maquinas/casa?lado=comandos:casa')
  const sheet = page.locator('[data-sheet]'), enter = sheet.getByRole('region', { name: 'Só entrar na máquina' })
  await expect(enter).toContainText('ssh devops@203.0.113.20')
  await sheet.getByRole('button', { name: 'Mudar endereço ou porta' }).click()
  await sheet.getByLabel('Porta do ssh').fill('2200')
  await sheet.getByRole('button', { name: 'Salvar' }).click()
  await confirmPassword(page)
  await expect(enter).toContainText('ssh -p 2200 devops@203.0.113.20')
})

/** HTTPS com HTTP/2 na frente do simulador, como o Caddy na frente do console: em HTTP/1.1 o navegador só abre seis conexões por endereço. */
async function front(to: string): Promise<{ url: string; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'otg-h2-')), file = (name: string) => join(dir, name)
  let server: Http2SecureServer
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-keyout', file('chave'), '-out', file('certificado')], { stdio: 'ignore' })
    server = createSecureServer({ key: readFileSync(file('chave')), cert: readFileSync(file('certificado')) })
  } finally { rmSync(dir, { recursive: true, force: true }) }
  const open = new Set<{ destroy(): void }>()
  server.on('session', session => { open.add(session); session.on('close', () => open.delete(session)); session.on('error', () => {}) })
  server.on('stream', (stream: ServerHttp2Stream, headers) => {
    const kept = Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(':')))
    const there = ask(to + headers[':path'], { method: headers[':method'], headers: kept }, answer => {
      if (stream.destroyed) return void answer.destroy()
      // Estes só valem de um salto ao outro, e o HTTP/2 os recusa.
      stream.respond({ ...answer.headers, connection: undefined, 'keep-alive': undefined, 'transfer-encoding': undefined, ':status': answer.statusCode })
      answer.pipe(stream)
    })
    there.on('error', () => stream.destroy()); stream.on('error', () => {}); stream.on('close', () => there.destroy())
    stream.pipe(there)
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return { url: 'https://127.0.0.1:' + (server.address() as AddressInfo).port, close: () => new Promise(done => { server.close(() => done()); for (const session of open) session.destroy() }) }
}

test('duas abas e um celular na mesma conversa, uma delas atrás da outra: todas mostram o mesmo, sem repetir', async ({ browser, baseURL }) => {
  test.setTimeout(90_000)
  const web = await front(baseURL!), base = { baseURL: web.url, ignoreHTTPSErrors: true, locale: 'pt-BR', serviceWorkers: 'block' } as const
  const near = await browser.newContext(base), far = await browser.newContext({ ...base, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const page = await near.newPage(); await login(page, '#/s/casa/s-relay')
    const back = await near.newPage(); await login(back, '#/s/casa/s-relay')
    const phone = await far.newPage(); await login(phone, '#/s/casa/s-relay')
    for (const window of [page, back, phone]) await expect(composer(window)).toBeVisible()
    // A janela que envia fica na frente; a outra vai para trás, sem foco.
    await page.bringToFront()
    const text = 'mensagem de uma aba só'
    await composer(page).fill(text); await page.keyboard.press('Control+Enter')
    for (const window of [page, back, phone]) {
      await expect(window.getByRole('log').getByText('Recebi: ' + text)).toHaveCount(1, { timeout: 20_000 })
      // A mensagem da pessoa e o trecho em negrito da resposta: uma vez cada.
      await expect(window.getByRole('log').getByText(text, { exact: true })).toHaveCount(2)
    }
    const state = (window: Page) => window.locator('[data-situation]').first().getAttribute('data-situation')
    await expect.poll(async () => new Set(await Promise.all([page, back, phone].map(state))).size).toBe(1)
  } finally { await near.close(); await far.close(); await web.close() }
})

test('sem achados de acessibilidade nem rolagem de lado, no claro e no escuro', async ({ page, isMobile }) => {
  test.setTimeout(120_000)
  await page.addInitScript(install)
  await login(page)
  const found: string[] = [], sheet = page.locator('[data-sheet]')
  const screens: [string, string, () => Promise<void>][] = [
    ['conversa', '#/s/casa/s-relay', async () => { await expect(page.getByRole('button', { name: isMobile ? 'Ações da conversa' : 'Continuar no terminal' })).toBeVisible() }],
    ['menu', '#/s/casa/s-relay', async () => { await page.getByRole('button', { name: isMobile ? 'Ações da conversa' : 'Continuar no terminal' }).click(); await page.getByRole('menuitem', { name: isMobile ? 'Continuar no terminal' : 'Ver os comandos' }).waitFor() }],
    ['da-conversa', '#/sessoes?lado=comandos:casa/s/s-fila', async () => { await sheet.getByRole('note').waitFor() }],
    ['do-projeto', '#/projetos?lado=comandos:casa/p/p-otg', async () => { await sheet.getByRole('region', { name: 'Codex: já dentro da máquina' }).waitFor() }],
    ['da-maquina', '#/maquinas?lado=comandos:casa', async () => { await sheet.getByRole('button', { name: 'Mudar endereço ou porta' }).click() }],
    ['aberta', '#/s/casa/s-antiga-2', async () => { await expect(page.getByText('Aberta no terminal pts/3')).toBeVisible() }],
  ]
  for (const [name, hash, ready] of screens) {
    await go(page, '#/ajustes'); await go(page, hash); await ready()
    for (const colorScheme of ['light', 'dark'] as const) {
      const width = isMobile ? 390 : 1440
      if (name !== 'menu') await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
      if (process.env.OTG_SHOTS) await page.screenshot({ path: process.env.OTG_SHOTS + '/' + [name, width, colorScheme].join('-') + '.png' })
    }
    expect(await sideways(page), name).toEqual([])
    if (name === 'menu') await page.keyboard.press('Escape')
  }
  expect(found).toEqual([])
})
