import type { Page } from '@playwright/test'
import { install } from './a11y/measure'
import { confirmPassword, expect, login, mock, test } from './helpers'

// A nuvem do simulador: uma conta com três máquinas, e cada situação posta por /__mock/nuvem. O tempo não anda sozinho: cada etapa sai com nuvemPasso.
const scene = (page: Page, pc: string, name: string, provider = 'hostinger') => mock(page, 'nuvem', { pc, scene: name, provider })
const step = (page: Page, pc: string) => mock(page, 'nuvemPasso', { pc })
/** O painel lateral: diálogo no celular, coluna ao lado na tela larga. */
const side = (page: Page, name: string) => page.getByRole(page.viewportSize()!.width < 1024 ? 'dialog' : 'complementary', { name })
const line = (page: Page) => page.getByRole('main').locator('[data-power]')
/** O que chegou ao intermediador; o pedido que esbarrou na senha vai de novo, igual, e conta uma vez. */
const posts = async (page: Page, end: string) => [...new Map(((await mock(page, 'log')).items ?? []).filter(item => item.method === 'POST' && item.path.endsWith(end)).map(item => [JSON.stringify(item.body), item.body])).values()]
async function menu(page: Page, machine: string) { await page.getByRole('main').getByRole('button', { name: 'Ações de ' + machine }).click(); return page.getByRole('menu') }

test('conectar a conta, escolher a máquina e dizer onde o painel roda', async ({ page }) => {
  await login(page, '#/maquinas/vps')
  await (await menu(page, 'VPS de produção')).getByRole('menuitem', { name: 'Conectar provedor' }).click()
  const form = side(page, 'Conectar uma conta'), key = form.getByLabel('Token da API')
  await expect(form.getByRole('note')).toContainText('Este token pode tudo na conta')
  // Só o que funciona de verdade é oferecido, e cada um com a política pronta.
  expect(await form.getByRole('radiogroup', { name: 'Provedor' }).getByRole('radio').count()).toBe(6)
  await form.getByLabel('Amazon EC2').check()
  await expect(form.getByText('"ec2:StartInstances"')).toBeVisible()
  await form.getByLabel('Hostinger', { exact: true }).check()

  await key.fill('chave-recusada-0000000000')
  await form.getByRole('button', { name: 'Testar e conectar' }).click()
  await confirmPassword(page)
  await expect(form.getByRole('alert')).toHaveText('O provedor recusou a chave desta conta. Troque a chave em Provedor.')
  await key.fill('chave-de-exemplo-0000004F2A')
  await form.getByRole('button', { name: 'Testar e conectar' }).click()

  const pick = side(page, 'Qual máquina é esta no provedor?'), sure = pick.getByRole('button', { name: 'É esta' })
  await expect(pick.getByRole('radio').first()).toBeVisible()
  await expect(sure).toBeDisabled()
  await expect(pick.getByText('Mesmo IP')).toHaveCount(1)
  await pick.getByLabel(/vps-deploy/).check()
  await sure.click()

  const place = side(page, 'Onde o painel roda'), confirm = place.getByRole('button', { name: 'Confirmar' })
  await expect(confirm).toBeDisabled()
  await place.getByLabel('Em nenhuma destas').check()
  await expect(confirm).toBeDisabled()
  await place.getByLabel('Digite VPS de produção para confirmar').fill('VPS de produção')
  await confirm.click()
  await expect(place).toBeHidden()
  expect(await posts(page, 'machines/vps/cloud')).toMatchObject([{ action: 'link', ref: '1000101', uid: 'uid-hostinger-1' }, { action: 'relay', here: false, needs: [], confirm: 'VPS de produção' }])

  await page.goto('/#/maquinas/vps?aba=ajustes')
  const section = page.getByRole('region', { name: 'Provedor' })
  await expect(section).toContainText('203.0.113.10')
  await expect(section).toContainText('Tratada como produção')
  // A chave não volta para a tela: dela só ficam os últimos caracteres.
  await section.getByRole('button', { name: 'Trocar a conta ou a máquina' }).click()
  await expect(side(page, 'Provedor de VPS de produção')).toContainText('chave terminada em 4F2A')
  expect(await page.content()).not.toContain('chave-de-exemplo')
})

test('parar com trabalho no meio: a prévia diz o que para, o nome libera o botão, e as etapas aparecem até "Parada por"', async ({ page }) => {
  // Cada etapa chega na releitura seguinte da lista, de poucos em poucos segundos.
  test.slow()
  await scene(page, 'casa', 'ligada', 'aws-ec2')
  await login(page, '#/maquinas/casa')
  const name = (await page.getByRole('main').getByRole('button', { name: /^Ações de / }).first().getAttribute('aria-label'))!.slice('Ações de '.length)
  await (await menu(page, name)).getByRole('menuitem', { name: 'Parar a máquina' }).click()
  const ask = page.getByRole('dialog', { name: 'Parar ' + name + '?' }), stop = ask.getByRole('button', { name: 'Parar', exact: true })
  await expect(ask.getByRole('region', { name: 'Isto para junto' }).getByRole('listitem').first()).toBeVisible()
  await expect(ask).toContainText('vps-dev 203.0.113.20')
  await expect(ask).toContainText('Discos e IP fixo continuam.')
  await expect(ask).toContainText('O IP 203.0.113.20 vai mudar.')
  await expect(stop).toBeDisabled()
  await ask.getByLabel('Digite ' + name + ' para confirmar').fill(name)
  await stop.click()
  await confirmPassword(page)
  await expect(ask).toBeHidden()
  await expect(line(page)).toContainText('Preparando a parada')
  await expect(line(page)).toContainText('Etapa 1 de 3')
  await step(page, 'casa')
  await expect(line(page)).toContainText('Pedido feito ao provedor.')
  await step(page, 'casa')
  await expect(line(page)).toContainText('A máquina está desligando.')
  await step(page, 'casa')
  await expect(line(page)).toContainText('Parada por Ana Souza')
  // Parada não é problema: nem "Sem conexão", nem como conectar.
  await expect(page.getByRole('main').getByText(/Sem conexão/)).toHaveCount(0)
  await line(page).getByRole('button', { name: 'Ligar a máquina' }).click()
  await expect(line(page)).toContainText('Ligando')
  for (const text of ['A máquina está ligando.', 'Esperando o OTG dela responder.']) { await step(page, 'casa'); await expect(line(page)).toContainText(text) }
  await step(page, 'casa')
  await expect(line(page)).toHaveCount(0)
  expect(await posts(page, 'machines/casa/power/run')).toMatchObject([{ when: 'now', confirm: name }])
})

test('esperar terminarem não desliga nada, e dá para desistir', async ({ page }) => {
  await scene(page, 'casa', 'ligada')
  await login(page, '#/maquinas/casa')
  const actions = page.getByRole('main').getByRole('button', { name: /^Ações de / }).first(), name = (await actions.getAttribute('aria-label'))!.slice('Ações de '.length)
  await (await menu(page, name)).getByRole('menuitem', { name: 'Parar a máquina' }).click()
  const ask = page.getByRole('dialog', { name: 'Parar ' + name + '?' })
  await ask.getByLabel('Digite ' + name + ' para confirmar').fill(name)
  await ask.getByRole('button', { name: 'Esperar terminarem' }).click()
  await confirmPassword(page)
  await expect(line(page)).toContainText('Esperando terminar o que está rodando, por até 4 h.')
  await line(page).getByRole('button', { name: 'Cancelar a parada' }).click()
  await expect(line(page)).toHaveCount(0)
  expect(await posts(page, 'machines/casa/power/run')).toMatchObject([{ when: 'idle' }])
})

test('a máquina do painel não para por aqui, e a tela diz por quê', async ({ page }) => {
  await scene(page, 'vps', 'painel')
  await login(page, '#/maquinas/vps')
  const items = await menu(page, 'VPS de produção'), stop = items.getByRole('menuitem', { name: 'Parar a máquina' })
  await expect(stop).toBeDisabled()
  await expect(stop).toContainText('O painel roda nesta máquina. Parada, ninguém a liga de volta por aqui.')
  await expect(items.getByRole('menuitem', { name: 'Reiniciar a máquina' })).toBeEnabled()
  // Sem dizer onde o painel roda, a recusa vale para todas.
  await scene(page, 'vps', 'pergunta')
  await page.goto('about:blank')
  await login(page, '#/maquinas/vps')
  await expect((await menu(page, 'VPS de produção')).getByRole('menuitem', { name: 'Parar a máquina' })).toContainText('Antes, diga em que máquina o painel roda.')
})

test('quem não pode ligar e parar vê o estado, sem os botões; quem nem vê a máquina lê só "Parada"', async ({ page }) => {
  await mock(page, 'me', { user: 'u-caio' })
  await scene(page, 'vps', 'parada')
  await login(page, '#/maquinas/vps')
  await expect(line(page)).toContainText('Parada por Ana Souza')
  await expect(line(page).getByRole('button')).toHaveCount(0)
  const items = await menu(page, 'VPS de produção')
  await expect(items.getByRole('menuitem').first()).toBeVisible()
  await expect(items.getByRole('menuitem', { name: /Ligar a máquina|Parar a máquina|provedor/i })).toHaveCount(0)
  await mock(page, 'me', { user: 'u-bia' })
  await page.goto('about:blank')
  await login(page)
  const chip = page.getByRole('main').getByRole('button', { name: /VPS de produção/ })
  if (await line(page).count() === 0 && await chip.count()) await chip.first().click()
  await expect(line(page)).toHaveText('Máquina parada')
})

test('chave vencida, falta de vaga e falta de confirmação dizem o que fazer', async ({ page }) => {
  await scene(page, 'vps', 'parada-vencida')
  await login(page, '#/maquinas/vps')
  await expect(line(page)).toContainText('A chave desta conta venceu.')
  await expect(line(page).getByRole('button', { name: 'Ligar a máquina' })).toHaveCount(0)
  await line(page).getByRole('button', { name: 'Trocar a chave' }).click()
  await expect(side(page, 'Provedor de VPS de produção')).toContainText('Chave vencida')
  for (const [name, title, more] of [['recusada', 'Não ligou', 'O provedor está sem vaga'], ['sem-confirmacao', 'Sem confirmação de que parou', 'O provedor ainda não confirmou.'], ['ociosa', 'Parada para economizar desde', 'O provedor continua cobrando por ela.'], ['fora', 'Parada fora do OTG', 'Vista assim']] as const) {
    await scene(page, 'vps', name)
    await page.goto('about:blank')
    await login(page, '#/maquinas/vps')
    await expect(line(page), name).toContainText(title)
    await expect(line(page), name).toContainText(more)
    await expect(line(page).getByRole('button', { name: 'Ligar a máquina' }), name).toBeVisible()
  }
})

test('o log do provedor abre com a máquina parada, e as medidas dele só aparecem com ela sem responder', async ({ page }) => {
  await scene(page, 'vps', 'calada')
  await login(page, '#/maquinas/vps')
  await expect(page.getByRole('main')).toContainText('No provedor ela aparece ligada.')
  await expect(page.getByRole('main')).toContainText('Medido pelo provedor')
  await expect(page.getByRole('main')).toContainText('96%')
  await scene(page, 'vps', 'parada', 'aws-ec2')
  await page.goto('about:blank')
  await login(page, '#/maquinas/vps?lado=logs:vps/provedor')
  const sheet = side(page, 'Log do provedor')
  await expect(sheet).toContainText('Started otg-host.service')
  await sheet.getByRole('searchbox', { name: 'Buscar nos logs' }).fill('ssh')
  await expect(sheet).not.toContainText('Started otg-host.service')
  // A Hostinger não entrega o console: a tela abre nas ações e diz onde ele fica.
  await scene(page, 'vps', 'parada')
  await page.goto('about:blank')
  await login(page, '#/maquinas/vps?lado=logs:vps/provedor')
  await expect(sheet.getByRole('tab', { name: 'Ações' })).toHaveAttribute('aria-selected', 'true')
  await expect(sheet).toContainText('ct_restart')
  await sheet.getByRole('tab', { name: 'Console' }).click()
  await expect(sheet).toContainText('A Hostinger não entrega o console da máquina pela API.')
})

test('a cópia diz antes o que apaga e quanto vale; voltar uma cópia não é por aqui', async ({ page }) => {
  await scene(page, 'vps', 'ligada')
  await login(page, '#/maquinas/vps?aba=ajustes')
  const section = page.getByRole('region', { name: 'Provedor' }), make = section.getByRole('button', { name: 'Fazer uma cópia' }), ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /^Fazer uma cópia de/ }))
  await expect(section).toContainText('Voltar uma cópia apaga o que mudou depois: isso só pelo painel do provedor.')
  await make.click()
  await expect(ask).toContainText('O provedor guarda uma cópia só, e ela vale 1 dia.')
  await ask.getByRole('button', { name: 'Fazer a cópia' }).click()
  await confirmPassword(page)
  await expect(section.getByRole('listitem')).toHaveCount(1)
  await make.click()
  await expect(ask).toContainText('é apagada. A nova vale 1 dia.')
  await ask.getByRole('button', { name: 'Cancelar' }).click()
  await scene(page, 'vps', 'ligada', 'magalu')
  await page.goto('about:blank')
  await login(page, '#/maquinas/vps?aba=ajustes')
  await expect(section).toContainText('Voltar uma cópia cria outra máquina: isso só pelo painel do provedor.')
  await expect(section.getByRole('button', { name: /Restaurar|Voltar/ })).toHaveCount(0)
})

/** Mede a tela aberta em cada largura, no claro e no escuro: contraste AA, alvo de toque e rolagem lateral. */
async function measure(page: Page, touch: boolean, what: string) {
  for (const [width, height] of touch ? [[390, 844], [360, 740], [768, 1024]] as const : [[1440, 900], [1280, 800], [1024, 768]] as const) {
    await page.setViewportSize({ width, height })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const found = await page.evaluate(async min => { await window.otgA11y.settled(); return [...window.otgA11y.visual().findings, ...window.otgA11y.targets(min).findings, ...window.otgA11y.sideways()] }, touch ? 44 : 24)
      expect(found, [what, width, colorScheme].join(' ')).toEqual([])
    }
  }
}
test('cada situação cabe de 360 a 1440 px, no claro e no escuro, com contraste AA e alvo de 44 px', async ({ page }, info) => {
  test.setTimeout(180_000)
  await page.addInitScript(install)
  for (const [name, user] of [['parada'], ['ligando'], ['parando'], ['sem-confirmacao'], ['parada-vencida'], ['parada', 'u-caio']]) {
    await mock(page, 'reset')
    if (user) await mock(page, 'me', { user })
    await scene(page, 'vps', name!)
    await page.goto('about:blank')
    await login(page, '#/maquinas/vps')
    await expect(line(page)).toBeVisible()
    await measure(page, info.project.name === 'celular', [name, user].join(' '))
  }
})
test('conectar, responder, Ajustes, a prévia e o log cabem nas mesmas larguras, com contraste e alvo de toque', async ({ page }, info) => {
  test.setTimeout(180_000)
  const touch = info.project.name === 'celular'
  await page.addInitScript(install)
  const views: [name: string, hash: string, ready: (page: Page) => Promise<unknown>][] = [
    ['', 'vps?lado=nuvem:vps', page => page.getByLabel('Amazon EC2').check()],
    ['ligada', 'vps?lado=nuvem:vps', page => page.getByRole('button', { name: 'Continuar' }).click().then(() => expect(page.getByText('É a vinculada hoje.')).toBeVisible())],
    ['pergunta', 'vps?lado=nuvem:vps/painel', page => page.getByLabel('Em nenhuma destas').check()],
    ['vencida', 'vps?aba=ajustes', page => page.getByRole('region', { name: 'Provedor' }).getByRole('button', { name: 'Fazer uma cópia' }).scrollIntoViewIfNeeded()],
    ['parada', 'vps?lado=logs:vps/provedor', page => expect(page.getByText('ct_restart')).toBeVisible()],
    ['ligada', 'vps', async page => { await (await menu(page, 'VPS de produção')).getByRole('menuitem', { name: 'Parar a máquina' }).click(); await expect(page.getByLabel('Digite VPS de produção para confirmar')).toBeVisible() }],
  ]
  for (const [name, hash, ready] of views) {
    await mock(page, 'reset')
    if (name) await scene(page, 'vps', name)
    await page.setViewportSize(touch ? { width: 390, height: 844 } : { width: 1440, height: 900 })
    await page.goto('about:blank')
    await login(page, '#/maquinas/' + hash)
    await ready(page)
    await measure(page, touch, hash)
  }
})
