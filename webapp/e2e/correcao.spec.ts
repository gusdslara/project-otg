import { expect, test } from '@playwright/test'
import { control, go } from './helpers'

test('a correção automática se liga na lista de avisos, e cada aviso diz o que ela faz', async ({ page }, info) => {
  await go(page, '#/maquinas/vps?lado=avisos:vps')
  const sheet = page.getByRole('dialog', { name: 'Avisos' })
  await sheet.getByRole('button', { name: 'Corrigir avisos sozinho' }).click()
  await expect(page.getByText('Ligado. O OTG começa em alguns minutos.')).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Corrigir avisos sozinho' })).toHaveCount(0)
  await control(page, 'alerts', { machine: 'vps', alerts: [
    { id: 'down:x', level: 'danger', what: { text: '{{name}} caiu.', params: { name: 'precos-robos' } }, fix: { op: 'unit.start', params: { unit: 'user:precos-robos' } }, care: { state: 'person', why: { text: 'A segunda IA não aprovou a correção: {{why}}', params: { why: 'o registro mostra que falta uma variável de ambiente, e religar só repetiria a queda.' } } } },
    { id: 'no-swap', level: 'warn', what: { text: 'Sem swap: se a RAM acabar, programas fecham.' }, fix: { op: 'swap.create', params: { sizeMb: 2048 } }, care: { state: 'working' } },
    { id: 'updates', level: 'warn', what: { text: 'Correções de segurança esperando: {{count}}.', params: { count: 7 } }, fix: { op: 'updates.install', params: { only: 'security' } }, care: { state: 'later', why: { text: 'O OTG instala de madrugada, entre {{from}}h e {{to}}h, porque serviços podem reiniciar.', params: { from: 3, to: 6 } } } },
    { id: 'load', level: 'warn', what: { text: 'Carga de {{value}} para {{cores}} núcleos.', params: { value: '10,2', cores: 8 } }, fix: { open: 'sessions' }, care: { state: 'watch', why: { text: 'O OTG já segura trabalho novo e pausa o menos urgente enquanto a máquina está cheia.' } } }] })
  await expect(sheet.locator('[data-care=person]')).toContainText('Precisa de você. A segunda IA não aprovou')
  await expect(sheet.locator('[data-care=working]')).toContainText('O OTG está corrigindo.')
  await expect(sheet.locator('[data-care=later]')).toContainText('de madrugada')
  if (process.env.FOTOS) await page.screenshot({ path: process.env.FOTOS + '/avisos-' + info.project.name + '.png' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
