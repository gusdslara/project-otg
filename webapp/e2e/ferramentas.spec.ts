import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { confirmPassword, expect, login, mock, test } from './helpers'

const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
const sheet = (page: Page) => page.locator('[data-sheet]')
const ops = async (page: Page, pc: string, action: string) => (await mock(page, 'log')).items!.filter(item => item.path === '/pc/' + pc + '/v1/ops' && item.body.action === action).map(item => item.body)
/** Da prévia até o fim da tarefa. A senha é pedida uma vez só por teste. */
async function carry(page: Page, title: string, verb: string, password = true) {
  await page.getByRole('dialog', { name: title }).getByRole('button', { name: verb, exact: true }).click()
  if (password) await confirmPassword(page)
}
// As quatro abas em 390 e em 1440 px.
test.beforeEach(async ({ page, isMobile }) => { if (!isMobile) await page.setViewportSize({ width: 1440, height: 900 }) })

test('ferramentas: instala, atualiza e a linha mostra o depois', async ({ page }) => {
  await login(page, '#/maquinas/vps?aba=ferramentas')
  const row = (name: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  await row('Go').first().getByRole('button', { name: /^Instalar/ }).click()
  await carry(page, 'Instalar Go', 'Instalar')
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
  await go(page, '#/maquinas/vps?aba=ferramentas')
  await expect(row('Go').first()).not.toContainText('falta instalar')
  await row('Bun').first().getByRole('button', { name: /^Atualizar/ }).click()
  await carry(page, 'Atualizar Bun', 'Atualizar', false)
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
  expect((await ops(page, 'vps', 'plan')).map(item => [item.op, item.params])).toEqual([['tool.install', { tool: 'go' }], ['tool.update', { tools: ['bun'] }]])
})

test('conectar por link: mostra o endereço e o código, e a conta aparece quando a pessoa entra', async ({ page }) => {
  await login(page, '#/maquinas/vps?aba=ferramentas&lado=ferramenta:vps/codex')
  await expect(sheet(page)).toContainText('sem conta conectada')
  await sheet(page).getByRole('button', { name: 'Entrar com a conta' }).click()
  const ask = page.getByRole('dialog', { name: /^Conectar/ })
  await ask.getByRole('button', { name: 'Conectar', exact: true }).click()
  await confirmPassword(page)
  const enter = page.getByRole('region', { name: 'Falta você entrar' })
  await expect(enter).toContainText('ABCD-1234')
  await expect(enter.getByRole('link', { name: 'Abrir o endereço' })).toHaveAttribute('href', 'https://exemplo.com/entrar')
  // Nada a apertar aqui depois de entrar: a tarefa segue sozinha.
  await mock(page, 'entered', { pc: 'vps' })
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
  await go(page, '#/maquinas/vps?aba=ferramentas&lado=ferramenta:vps/codex')
  await expect(sheet(page)).toContainText('ana@exemplo.com')
})

test('conectar por chave: o campo esvazia no envio e a chave não volta para a tela', async ({ page }) => {
  const key = 'sk-exemplo-' + 'a'.repeat(30)
  await login(page, '#/maquinas/vps?aba=ferramentas&lado=ferramenta:vps/codex')
  const field = sheet(page).getByLabel(/^Chave de API da OpenAI/)
  await expect(field).toHaveAttribute('type', 'password')
  await field.fill(key)
  await sheet(page).getByRole('button', { name: 'Entrar com a chave' }).click()
  const ask = page.getByRole('dialog', { name: 'Conectar Codex' })
  await expect(ask).toBeVisible()
  await expect(field).toHaveValue('')
  await ask.getByRole('button', { name: 'Conectar', exact: true }).click()
  await confirmPassword(page)
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
  await go(page, '#/maquinas/vps?aba=ferramentas&lado=ferramenta:vps/codex')
  await expect(sheet(page).getByRole('button', { name: 'Sair da conta' })).toBeVisible()
  expect(await page.content()).not.toContain(key)
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(key)
  expect(await page.evaluate(() => [...document.querySelectorAll('input')].map(input => input.value).join())).not.toContain(key)
})

test('remover uma versão em uso lista os projetos e só segue com o nome digitado', async ({ page }) => {
  await login(page, '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/java')
  const old = sheet(page).locator('[data-version="17.0.15-tem"]')
  await expect(old).toContainText('Usada por Cadastro antigo, Relatórios')
  await old.getByRole('button', { name: 'Remover a 17.0.15-tem' }).click()
  const ask = page.getByRole('dialog', { name: 'Remover Java 17.0.15-tem' }), run = ask.getByRole('button', { name: 'Remover', exact: true })
  await expect(ask).toContainText('Projetos que usam: Cadastro antigo, Relatórios.')
  await expect(run).toBeDisabled()
  await ask.getByLabel('Digite Java 17.0.15-tem para confirmar').fill('Java 17.0.15-tem')
  await run.click()
  await confirmPassword(page)
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
  await go(page, '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/java')
  await expect(sheet(page).locator('[data-version="21.0.9-tem"]')).toBeVisible()
  await expect(old).toHaveCount(0)
})

test('segurança: o conserto passa pela prévia e a verificação muda sozinha no fim', async ({ page }) => {
  await login(page, '#/maquinas/vps?aba=seguranca')
  const updates = page.locator('[data-check="updates"]')
  await updates.getByRole('button', { name: 'Instalar' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Instalar', exact: true }).click()
  await confirmPassword(page)
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
  await go(page, '#/maquinas/vps?aba=seguranca')
  await expect(updates.getByRole('button', { name: 'Instalar' })).toHaveCount(0)
})

test('sem o ajudante, a ação de root mostra o motivo e os comandos para copiar, sem botão de executar', async ({ page }) => {
  await mock(page, 'security', { pc: 'casa', change: { updated: false, auto: false, sshKeys: false, firewall: false } })
  await login(page, '#/maquinas/casa?aba=seguranca')
  await expect(page.getByRole('note').first()).toContainText('Os botões mostram o comando')
  await expect(page.locator('[data-check="ssh-password"]')).toBeVisible()
  const fixes = page.locator('[data-check] button').filter({ hasNotText: /^$/ }), count = await fixes.count()
  expect(count).toBeGreaterThan(3)
  for (let i = 0; i < count; i++) {
    await fixes.nth(i).click()
    const ask = page.getByRole('dialog')
    await expect(ask.getByRole('alert')).toContainText('Falta o ajudante com root')
    await expect(ask.locator('pre')).not.toBeEmpty()
    await expect(ask.getByRole('button', { name: /Copiar/ }).first()).toBeVisible()
    await ask.getByRole('button', { name: 'Fechar' }).last().click()
    await expect(ask).toHaveCount(0)
  }
  expect(await ops(page, 'casa', 'run')).toEqual([])
})

test('rede: o banco que o Docker abre para fora vem primeiro, com o que fazer', async ({ page }) => {
  await login(page, '#/maquinas/vps?aba=rede')
  const ports = page.getByRole('region', { name: 'Portas que respondem de fora' })
  await expect(ports.getByRole('listitem').first()).toContainText('5432/tcp')
  await expect(ports.getByRole('listitem').first()).toContainText('banco de dados aberto para fora')
  await expect(ports).toContainText('O Docker publica portas sem passar pelo firewall.')
  await expect(page.getByRole('region', { name: 'Endereços' })).toContainText('https://loja.exemplo.com')
})

test('ajustes: o nome novo aparece no topo, os limites conferem o par e o OTG novo passa pela prévia', async ({ page }) => {
  await mock(page, 'info', { pc: 'vps', change: { otg: { version: '0.4.0', protocol: 3, latest: '0.5.0' } } })
  await login(page, '#/maquinas/vps?aba=ajustes')
  await page.getByLabel(/^Nome/).fill('VPS da loja')
  await page.getByRole('region', { name: 'Esta máquina' }).getByRole('button', { name: 'Salvar' }).click()
  await confirmPassword(page)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toContainText('VPS da loja')
  await page.getByLabel('Disco, atenção').fill('95')
  await expect(page.getByRole('alert')).toContainText('O crítico não pode ser menor que o de atenção.')
  await page.getByLabel('Disco, atenção').fill('70')
  await page.getByRole('button', { name: 'Salvar limites' }).click()
  await expect(page.getByRole('button', { name: 'Voltar ao padrão' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Salvar limites' })).toBeDisabled()
  expect((await mock(page, 'log')).items!.findLast(item => item.path === '/pc/vps/v1/machine')!.body).toEqual({ action: 'configure', limits: { disk: [70, 90] } })
  await page.getByRole('button', { name: 'Atualizar para 0.5.0' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect((await ops(page, 'vps', 'plan')).at(-1)).toMatchObject({ op: 'otg.update', params: { version: '0.5.0' } })
  await page.keyboard.press('Escape')
  const open = page.getByRole('region', { name: 'O que está liberado' })
  await expect(open.getByRole('button')).toHaveCount(0)
  await expect(open).toContainText('uma sessão roda como o mesmo usuário e pode fazer na máquina o que esse usuário faz.')
})

test('ajustes: sair do papel Deploy e sair do painel só com o nome da máquina digitado', async ({ page }) => {
  await mock(page, 'info', { pc: 'vps', change: { role: 'deploy' } })
  await login(page, '#/maquinas/vps?aba=ajustes')
  const name = (await page.getByLabel(/^Nome/).inputValue()), own = page.getByRole('region', { name: 'Esta máquina' })
  await own.getByLabel(/^Papel/).selectOption('dev')
  await own.getByRole('button', { name: 'Salvar' }).click()
  const leave = page.getByRole('dialog', { name: 'Tirar ' + name + ' do papel Deploy?' }), field = page.getByLabel('Digite ' + name + ' para confirmar')
  await expect(leave).toContainText('As proteções de produção')
  await expect(field).toBeFocused()
  await expect(leave.getByRole('button', { name: 'Tirar do Deploy' })).toBeDisabled()
  await field.fill(name)
  await leave.getByRole('button', { name: 'Tirar do Deploy' }).click()
  await confirmPassword(page)
  await expect(leave).toHaveCount(0)
  await expect(own.getByLabel(/^Papel/)).toHaveValue('dev')
  expect((await mock(page, 'log')).items!.findLast(item => item.method === 'PATCH' && item.path === '/v1/machines/vps')!.body).toEqual({ role: 'dev', confirm: name })
  await page.getByRole('button', { name: 'Remover do painel' }).click()
  const remove = page.getByRole('dialog', { name: 'Remover ' + name + '?' })
  await expect(remove.getByRole('button', { name: 'Remover' })).toBeDisabled()
  await field.fill(name)
  await remove.getByRole('button', { name: 'Remover' }).click()
  await expect(page).not.toHaveURL(/maquinas\/vps/)
})

const TABS = ['ferramentas', 'seguranca', 'rede', 'ajustes']
test('sem permissão: as quatro abas se deixam ler e nenhuma mostra botão que muda a máquina', async ({ page }) => {
  // Na VPS ele só alcança um projeto, sem ferramentas nem sistema.
  await mock(page, 'me', { user: 'u-caio' })
  await login(page)
  for (const tab of TABS) {
    await go(page, '#/maquinas/vps?aba=' + tab)
    await expect(page.getByRole('main').getByRole(tab === 'ajustes' || tab === 'rede' ? 'region' : 'button', { name: { ajustes: 'Esta máquina', rede: 'Portas que respondem de fora' }[tab] ?? 'Pedir acesso' })).toBeVisible()
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
    for (const name of [/^Instalar/, /^Atualizar( |$)/, /^Conectar$/, /^Remover/, /^Aceitar só chave/, /^Ligar o firewall/, /^Criar swap/, /^Salvar/]) await expect(page.getByRole('main').getByRole('button', { name }), tab + ' ' + name).toHaveCount(0)
  }
})
test('sem conexão e com OTG antigo: cada aba diz o que falta, sem ficar carregando', async ({ page }) => {
  await login(page)
  for (const [pc, says] of [['termux', 'Volta quando ela conectar.'], ['notebook', 'Aparece depois de atualizar o OTG dela.']] as const) {
    for (const tab of ['ferramentas', 'seguranca']) { await go(page, '#/maquinas/' + pc + '?aba=' + tab); await expect(page.getByRole('main').getByText(says), pc + ' ' + tab).toBeVisible() }
    await go(page, '#/maquinas/' + pc + '?aba=ajustes')
    await expect(page.getByRole('region', { name: 'Esta máquina' })).toBeVisible()
    await expect(page.getByLabel(/^Endereço/)).toBeDisabled()
  }
  await go(page, '#/maquinas/termux?aba=rede')
  await expect(page.getByRole('main').getByText('Volta quando ela conectar.')).toBeVisible()
  // Num OTG antigo os contêineres continuam aqui, porque a Visão geral dele não tem as unidades.
  await go(page, '#/maquinas/notebook?aba=rede')
  await expect(page.getByRole('region', { name: 'Contêineres' })).toContainText('caddy')
})
test('vazio: sem ferramentas, sem portas de fora e sem endereço, cada parte diz isso', async ({ page }) => {
  await mock(page, 'tools', { pc: 'casa', items: [] })
  await login(page, '#/maquinas/casa?aba=ferramentas')
  await expect(page.getByText('A máquina ainda não informou as ferramentas.')).toBeVisible()
  await go(page, '#/maquinas/casa?aba=rede')
  await expect(page.getByText('Nada desta máquina responde por um endereço ainda.')).toBeVisible()
  await expect(page.getByText('Nenhum túnel aberto.', { exact: false })).toBeVisible()
})

test('o endereço antigo da tela Servidores leva para Máquinas', async ({ page }) => {
  await login(page, '#/servidores')
  await expect(page).toHaveURL(/#\/maquinas/)
})

test('sem achados de acessibilidade nas quatro abas, em 360, 390, 768, 1280 e 1440 px, no claro e no escuro', async ({ page, isMobile }) => {
  test.setTimeout(300_000)
  await page.addInitScript(install)
  await login(page)
  const found: string[] = []
  for (const hash of [...['vps', 'casa', 'notebook', 'termux'].flatMap(pc => TABS.map(tab => '#/maquinas/' + pc + '?aba=' + tab)), '#/maquinas/casa?aba=ferramentas&lado=ferramenta:casa/java', '#/maquinas/vps?aba=ferramentas&lado=ferramenta:vps/codex']) {
    await go(page, '#/ajustes'); await go(page, hash)
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0)
    for (const width of isMobile ? [360, 390, 768] : [1280, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await page.evaluate(() => window.otgA11y.settled())
      const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
      found.push(...list.map(item => [hash, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
    }
  }
  expect(found).toEqual([])
})
