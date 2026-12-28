import type { Page } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { confirmPassword, expect, login, mock, PASSWORD, test } from './helpers'

const go = (page: Page, hash: string) => page.evaluate(to => { location.hash = to }, hash)
const sheet = (page: Page) => page.locator('[data-sheet]')
const MACHINE = { '1h': '1 hora', '24h': '24 horas', '7d': '7 dias', '30d': '30 dias', '1y': '1 ano' }, PROJECT = { '1h': '1 hora', '24h': '24 horas', '7d': '7 dias', '30d': '30 dias' }

test('o histórico abre por endereço nas cinco janelas da máquina e nas quatro do projeto', async ({ page }) => {
  await login(page)
  for (const [item, ranges, title] of [['ram', MACHINE, 'RAM'], ['ram/p-loja', PROJECT, 'RAM de LojaModelo']] as const) for (const [range, label] of Object.entries(ranges)) {
    await go(page, '#/maquinas/vps?lado=medida:vps/' + item + '&janela=' + range)
    await expect(sheet(page).getByRole('heading', { name: title, exact: true }), item + ' ' + range).toBeVisible()
    await expect(sheet(page).getByRole('tab', { name: label }), item + ' ' + range).toHaveAttribute('aria-selected', 'true')
    await expect(sheet(page).locator('.u-over'), item + ' ' + range).toBeVisible()
    await expect(sheet(page).getByRole('tab')).toHaveCount(Object.keys(ranges).length)
  }
  // Trocar a janela muda o endereço, e o Voltar fecha o painel em vez de percorrer as janelas.
  await sheet(page).getByRole('tab', { name: '7 dias' }).click()
  await expect(page).toHaveURL(/janela=7d/)
})

test('a tabela mostra os mesmos números do gráfico, que também se lê pelo teclado', async ({ page }) => {
  await login(page, '#/maquinas/vps?lado=medida:vps/ram&janela=7d')
  const plot = sheet(page).getByRole('slider', { name: 'Histórico de RAM, 7 dias' })
  await expect(sheet(page).locator('.u-over')).toBeVisible()
  await plot.focus()
  const read: string[] = []
  for (const key of ['End', 'ArrowLeft', 'ArrowLeft', 'Home', 'ArrowRight']) { await plot.press(key); read.push((await plot.getAttribute('aria-valuetext'))!) }
  expect(new Set(read).size).toBe(5)
  await sheet(page).getByRole('button', { name: 'Ver em tabela' }).click()
  const rows = (await sheet(page).getByRole('row').allInnerTexts()).slice(1).map(row => row.replace(/\s+/g, ' ').trim())
  expect(rows.length).toBeGreaterThan(20)
  // "24/12 às 11:00: média 6,9 GB, pico 7,1 GB" no gráfico é "24/12 às 11:00 6,9 GB 7,1 GB" na tabela.
  for (const point of read) expect(rows, point).toContain(point.replace(/: média (.*), pico /, ' $1 '))
})

test('nível 3: reiniciar a máquina só liga o botão com o nome exato, e diz antes o que sai do ar', async ({ page }) => {
  await login(page, '#/maquinas/vps')
  await page.getByRole('main').getByRole('button', { name: 'Ações de VPS de produção' }).click()
  await page.getByRole('menuitem', { name: 'Reiniciar a máquina' }).click()
  const ask = page.getByRole('dialog', { name: 'Reiniciar VPS de produção?' })
  await expect(ask).toContainText('3 projetos saem do ar por cerca de 2 minutos.')
  await expect(ask).toContainText('deploy@203.0.113.10')
  const field = ask.getByLabel('Digite VPS de produção para confirmar'), run = ask.getByRole('button', { name: 'Reiniciar', exact: true })
  await expect(field).toBeFocused()
  for (const wrong of ['', 'VPS', 'vps de produção']) { await field.fill(wrong); await expect(run, wrong).toBeDisabled() }
  await field.fill('VPS de produção')
  await expect(run).toBeEnabled()
  await run.click()
  // A senha é pedida ao executar, não para ver a prévia.
  await confirmPassword(page)
  await expect(sheet(page)).toContainText('Reiniciar VPS de produção')
  const { items } = await mock(page, 'log')
  expect(items!.findLast(item => item.path === '/pc/vps/v1/ops')!.body).toMatchObject({ action: 'run', confirm: 'VPS de produção' })
})

test('nível 2: reiniciar um serviço mostra a prévia, começa em Cancelar e acompanha até o fim', async ({ page }) => {
  await login(page, '#/maquinas/vps')
  const row = page.locator('[data-unit="docker:caddy"]')
  await row.getByRole('button', { name: 'Reiniciar' }).click()
  const ask = page.getByRole('dialog', { name: 'Reiniciar caddy?' })
  await expect(ask).toBeVisible()
  await expect(ask.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  expect((await mock(page, 'log')).items!.filter(item => item.body.action === 'run')).toEqual([])
  await ask.getByRole('button', { name: 'Reiniciar', exact: true }).click()
  await confirmPassword(page)
  await expect(sheet(page)).toContainText('Reiniciar caddy')
  await expect(sheet(page)).toContainText('pronto', { timeout: 15_000 })
})

/** Um aviso com a operação pronta: o jeito mais curto de chegar na prévia do firewall sem depender da aba Segurança. */
async function firewall(page: Page) {
  await mock(page, 'alerts', { pc: 'vps', alerts: [{ id: 'fw', level: 'danger', what: { text: 'O firewall está desligado.' }, fix: { op: 'firewall.enable', params: { ports: ['22/tcp', '8080/tcp'] } } }] })
  await login(page, '#/maquinas/vps')
  await page.getByRole('list', { name: 'Avisos' }).getByRole('button', { name: 'Ver', exact: true }).click()
  const ask = page.getByRole('dialog', { name: 'Ligar o firewall?' })
  await expect(ask).toBeVisible()
  return ask
}
test('firewall: a prévia lista toda porta que responde de fora, com as do Docker à parte e o aviso de que fechar desfaz', async ({ page }) => {
  const ask = await firewall(page)
  const own = ask.getByRole('region', { name: 'Portas que respondem de fora' }), docker = ask.getByRole('region', { name: 'Portas do Docker' })
  await expect(own.getByRole('switch')).toHaveCount(3)
  await expect(own.getByRole('switch', { name: /22\/tcp/ })).toBeDisabled()
  await expect(own.getByRole('switch', { name: /3389\/tcp/ })).not.toBeChecked()
  await expect(docker).toContainText('443/tcp')
  await expect(docker).toContainText('5432/tcp')
  await expect(docker.getByRole('switch')).toHaveCount(0)
  await expect(ask).toContainText('ou se você fechar a tela, a mudança é desfeita')
  // Marcar uma porta pede outra prévia: o que está escrito é o que vai rodar.
  await own.getByRole('switch', { name: /3389\/tcp/ }).click()
  await expect(own.getByRole('switch', { name: /3389\/tcp/ })).toBeChecked()
  const plans = (await mock(page, 'log')).items!.filter(item => item.body.action === 'plan')
  expect((plans.at(-1)!.body.params as { ports: string[] }).ports.sort()).toEqual(['22/tcp', '3389/tcp', '8080/tcp'])
})
test('firewall: fechar a tela durante a contagem deixa a mudança ser desfeita', async ({ page, isMobile }) => {
  test.skip(isMobile, 'São 60 s de espera de verdade: basta uma vez.')
  test.setTimeout(120_000)
  const ask = await firewall(page)
  await ask.getByLabel('Digite VPS de produção para confirmar').fill('VPS de produção')
  await ask.getByRole('button', { name: 'Ligar o firewall' }).click()
  await confirmPassword(page)
  await expect(sheet(page).getByRole('region', { name: 'Você ainda está conectado?' })).toBeVisible({ timeout: 15_000 })
  await expect(sheet(page).getByRole('timer')).toHaveText(/^Desfazendo em [1-6]?\d s$/)
  await expect(sheet(page)).toContainText('se você fechar a tela, a mudança é desfeita')
  await page.goto('about:blank')
  const { token } = await (await page.request.post('/v1/login', { data: { password: PASSWORD } })).json() as { token: string }
  const state = async () => ((await (await page.request.get('/pc/vps/v1/tasks', { headers: { Authorization: 'Bearer ' + token } })).json()) as { items: { op: string; state: string }[] }).items.find(item => item.op === 'firewall.enable')?.state
  expect(await state()).toBe('waiting')
  await expect.poll(state, { timeout: 75_000, intervals: [2000] }).toBe('failed')
})
test('firewall: quem fechou o painel na contagem recebe o aviso de que a mudança foi desfeita, com o motivo', async ({ page }) => {
  const ask = await firewall(page)
  await mock(page, 'keep', { ms: 4000 })
  await ask.getByLabel('Digite VPS de produção para confirmar').fill('VPS de produção')
  await ask.getByRole('button', { name: 'Ligar o firewall' }).click()
  await confirmPassword(page)
  await expect(sheet(page).getByRole('region', { name: 'Você ainda está conectado?' })).toBeVisible({ timeout: 15_000 })
  await sheet(page).locator('[data-back]').click()
  await expect(sheet(page)).toHaveCount(0)
  const warning = page.getByRole('alert').filter({ hasText: 'Falhou: Ligar o firewall' })
  await expect(warning).toBeVisible({ timeout: 15_000 })
  await warning.getByRole('button', { name: 'Ver' }).click()
  await expect(sheet(page).getByRole('alert')).toHaveText('Ninguém confirmou em 60 s. A máquina voltou como estava.')
})

test('máquina travada: vê e lê os logs, não reinicia, e o motivo está à vista', async ({ page }) => {
  await mock(page, 'locks', { pc: 'vps', locks: ['ops'] })
  await login(page, '#/maquinas/vps')
  const row = page.locator('[data-unit="docker:caddy"]')
  await expect(row.getByRole('button', { name: 'Reiniciar' })).toBeDisabled()
  await expect(page.getByText(/^Só dá para ver nesta máquina: /)).toBeVisible()
  await row.getByRole('button', { name: 'Logs' }).click()
  await expect(sheet(page).getByText(/^\d+ linhas$/)).toBeVisible()
  await sheet(page).getByLabel('Buscar nos logs').fill('WARN')
  await expect(sheet(page).getByText(/^\d+ de \d+ linhas$/)).toBeVisible()
})

test('entrar em um agente: o link e o código aparecem, dá para copiar, e a tarefa segue depois', async ({ page }) => {
  await login(page)
  await mock(page, 'task', { pc: 'vps', task: { id: 't-login', op: 'agent.connect', title: { text: 'Conectar a conta do Codex' }, state: 'waiting', asks: { kind: 'link', url: 'https://exemplo.com/entrar', code: 'ABCD-1234' }, steps: [{ what: { text: 'Esperar você entrar' }, state: 'running' }] } })
  await go(page, '#/maquinas/vps?lado=tarefa:t-login')
  const asks = sheet(page).getByRole('region', { name: 'Falta você entrar' })
  await expect(asks.locator('[data-copy="ABCD-1234"]')).toBeVisible()
  await expect(asks.getByRole('link', { name: 'Abrir o endereço' })).toHaveAttribute('href', 'https://exemplo.com/entrar')
  await expect(sheet(page)).toContainText('Pode fechar: ela continua na máquina')
})
test('o OTG da máquina reinicia com a tarefa aberta: o fim que o evento não contou aparece', async ({ page }) => {
  await login(page)
  const task = { id: 't-r', op: 'otg.update', title: { text: 'Atualizar o OTG' }, state: 'running', startedAt: Date.now(), steps: [] }
  await mock(page, 'task', { pc: 'vps', task })
  await go(page, '#/maquinas/vps?lado=tarefa:t-r')
  await expect(sheet(page).getByRole('status').first()).toContainText('Em andamento')
  await mock(page, 'epoch', { pc: 'vps' })
  await mock(page, 'task', { pc: 'vps', task: { ...task, state: 'done', endedAt: Date.now() } })
  await expect(sheet(page).getByRole('status').first()).toContainText('Pronta', { timeout: 15_000 })
})
test('parar uma tarefa pergunta antes, com o foco em Cancelar; o primeiro toque não manda nada', async ({ page }) => {
  await login(page)
  await mock(page, 'task', { pc: 'vps', task: { id: 't-f', op: 'tool.install', title: { text: 'Instalar Go' }, state: 'running', steps: [{ what: { text: 'Baixar' }, state: 'running' }] } })
  await go(page, '#/maquinas/vps?lado=tarefa:t-f')
  await sheet(page).getByRole('button', { name: 'Parar a tarefa' }).click()
  const ask = page.getByRole('dialog', { name: 'Parar "Instalar Go"?' })
  await expect(ask.getByRole('button', { name: 'Cancelar', exact: true })).toBeFocused()
  await expect(ask).toContainText('VPS de produção')
  expect((await mock(page, 'log')).items!.filter(item => item.path.endsWith('/tasks/t-f') && item.method === 'POST')).toEqual([])
  await ask.getByRole('button', { name: 'Parar a tarefa' }).click()
  await expect(sheet(page).getByRole('status').first()).toContainText('Cancelada')
})
test('a máquina que cai com a página aberta deixa a lista em cinza, com o endereço copiável; e o OTG antigo não diz que não há avisos', async ({ page }) => {
  await login(page, '#/maquinas/vps')
  const units = page.getByRole('region', { name: 'No ar e rodando' }).locator('[data-unit]')
  await expect(units.first()).toBeVisible()
  const before = await units.count()
  await mock(page, 'online', { pc: 'vps', online: false })
  await expect(page.getByText(/^Sem conexão\. Lista lida /)).toBeVisible({ timeout: 15_000 })
  await expect(units).toHaveCount(before)
  await expect(units.getByRole('button', { name: 'Reiniciar' })).toHaveCount(0)
  await expect(units.locator('[data-copy^="https://"]').first()).toBeVisible()
  await go(page, '#/maquinas/notebook?lado=avisos:notebook')
  await expect(sheet(page)).toContainText('Atualize o OTG desta máquina')
  await expect(sheet(page)).not.toContainText('Nenhum aviso')
})
test('a tarefa que falhou diz por quê e oferece pedir a uma IA, já com a saída', async ({ page }) => {
  await login(page)
  await mock(page, 'task', { pc: 'vps', task: { id: 't-erro', op: 'tool.install', title: { text: 'Instalar Go' }, state: 'failed', endedAt: Date.now(), output: 'baixando\nsem espaço no disco\n', steps: [] } })
  await go(page, '#/maquinas/vps?lado=tarefa:t-erro')
  await expect(sheet(page).getByRole('alert')).toContainText('sem espaço no disco')
  await sheet(page).getByRole('button', { name: 'Pedir a uma IA' }).click()
  await expect(page.getByRole('dialog', { name: 'Pedir algo' }).getByRole('textbox')).toHaveValue(/Instalar Go[\s\S]*sem espaço no disco/)
})

/** Contraste, alvos e rolagem do que esta área abre, nas cinco larguras e nos dois temas. */
const later = Date.now() + 3_600_000
const STATES: [name: string, hash: string, ready: string | RegExp, open?: (page: Page) => Promise<void>][] = [
  ['visão geral', '#/maquinas/vps', 'No ar e rodando'],
  ['portas', '#/maquinas/vps', 'No ar e rodando', async page => { await page.getByRole('tab', { name: 'Portas' }).click() }],
  ['máquina parada', '#/maquinas/termux', 'Como reconectar'],
  ['medida', '#/maquinas/vps?lado=medida:vps/net', 'Recebendo'],
  ['medida em tabela', '#/maquinas/vps?lado=medida:vps/net&janela=7d', 'Recebendo', async page => { await sheet(page).getByRole('button', { name: 'Ver em tabela' }).click() }],
  ['medida de projeto', '#/maquinas/vps?lado=medida:vps/disk/p-loja', 'Média'],
  ['logs', '#/maquinas/vps?lado=logs:vps/docker:caddy', /^\d+ linhas$/],
  ['avisos', '#/maquinas/vps?lado=avisos:vps', 'O ssh aceita senha.'],
  ['tarefa que pergunta', '#/maquinas/vps?lado=tarefa:t-keep', 'Você ainda está conectado?'],
  ['tarefa que falhou', '#/maquinas/vps?lado=tarefa:t-erro', 'Pedir a uma IA'],
  // Por último: a pergunta fica por cima da tela.
  ['parar uma tarefa', '#/maquinas/vps?lado=tarefa:t-vai', 'Parar a tarefa', async page => { await sheet(page).getByRole('button', { name: 'Parar a tarefa' }).click() }],
]
const measure = async (page: Page, name: string, isMobile: boolean) => {
  const found: string[] = []
  for (const width of isMobile ? [360, 390, 768] : [1280, 1440]) for (const colorScheme of ['light', 'dark'] as const) {
    await page.setViewportSize({ width, height: 900 }); await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.evaluate(() => window.otgA11y.settled())
    const list: Finding[] = await page.evaluate(min => [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()], isMobile ? 44 : 24)
    found.push(...list.map(item => [name, width, colorScheme, item.rule, item.where, item.detail].join(' · ')))
  }
  return found
}
test('sem achados de acessibilidade em 360, 390, 768, 1280 e 1440 px, no claro e no escuro', async ({ page, isMobile }) => {
  test.setTimeout(180_000)
  await page.addInitScript(install)
  await login(page)
  await mock(page, 'task', { pc: 'vps', task: { id: 't-keep', op: 'firewall.enable', title: { text: 'Ligar o firewall' }, state: 'waiting', asks: { kind: 'keep', until: later }, output: 'Regras aplicadas\n', steps: [{ what: { text: 'Fazer a mudança' }, state: 'done' }] } })
  await mock(page, 'task', { pc: 'vps', task: { id: 't-erro', op: 'tool.install', title: { text: 'Instalar Go' }, state: 'failed', endedAt: Date.now(), output: 'sem espaço no disco\n', steps: [{ what: { text: 'Baixar' }, state: 'failed' }] } })
  await mock(page, 'task', { pc: 'vps', task: { id: 't-vai', op: 'tool.install', title: { text: 'Instalar Rust' }, state: 'running', steps: [{ what: { text: 'Baixar' }, state: 'done' }, { what: { text: 'Instalar' }, state: 'running' }] } })
  const found: string[] = []
  for (const [name, hash, ready, open] of STATES) {
    await go(page, '#/ajustes'); await go(page, hash)
    await expect(page.getByText(ready).filter({ visible: true }).first(), name).toBeVisible()
    await open?.(page)
    found.push(...await measure(page, name, isMobile))
  }
  expect(found).toEqual([])
})
test('as prévias dos níveis 2 e 3 também não têm achado', async ({ page, isMobile }) => {
  test.setTimeout(90_000)
  await page.addInitScript(install)
  const ask = await firewall(page)
  const found = await measure(page, 'prévia do firewall', isMobile)
  await ask.getByRole('button', { name: 'Cancelar' }).click()
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1360, height: 860 })
  await page.getByRole('main').getByRole('button', { name: 'Ações de VPS de produção' }).click()
  await page.getByRole('menuitem', { name: 'Reiniciar a máquina' }).click()
  await expect(page.getByLabel('Digite VPS de produção para confirmar')).toBeVisible()
  found.push(...await measure(page, 'reiniciar a máquina', isMobile))
  expect(found).toEqual([])
})
