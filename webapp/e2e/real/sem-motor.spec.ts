import { chromium, expect, test } from '@playwright/test'

const SHOTS = process.env.OTG_VOICE_SHOTS
for (const [name, viewport] of [['computador', { width: 1360, height: 860 }], ['celular', { width: 390, height: 844 }]] as const)
  test('sem motor de voz no PC, o ditado e os Ajustes dizem o que fazer: ' + name, async ({ baseURL }) => {
    const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] })
    try {
      const context = await browser.newContext({ baseURL, locale: 'pt-BR', viewport, serviceWorkers: 'block', permissions: ['microphone'], hasTouch: name === 'celular', isMobile: name === 'celular' })
      const page = await context.newPage()
      await page.goto('/#/')
      await page.getByLabel('Senha de acesso').fill('senha-de-teste')
      const known = page.waitForResponse(response => response.url().includes('/v1/inventory') && response.ok())
      await page.getByRole('button', { name: 'Entrar' }).click()
      await known
      await page.getByRole('button', { name: 'Comando', exact: true }).first().click()
      const dialog = page.getByRole('dialog', { name: 'Comando rápido' })
      await dialog.getByRole('button', { name: 'Ditar', exact: true }).click()
      // O reconhecedor do Chromium fica calado e não há quem transcreva: em vez de "Ouvindo…" para sempre, o motivo inteiro.
      const status = dialog.getByRole('status').filter({ hasText: 'Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG deste PC.' })
      await expect(status).toBeVisible()
      expect(await status.evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight + 1)).toBe(true)
      await expect(dialog.getByLabel('O que você quer fazer?')).toHaveValue('')
      if (SHOTS) await page.screenshot({ path: SHOTS + '/sem-motor-' + name + '.png' })
      await page.keyboard.press('Escape')
      await page.goto('/#/ajustes')
      const field = page.getByLabel(/^Transcrição e ditado por voz/)
      await expect(field.getByRole('option', { name: 'Neste PC (não instalada)' })).toBeDisabled()
      await field.scrollIntoViewIfNeeded()
      await expect(page.getByText('rode scripts/install-voice.sh na pasta do OTG deste PC', { exact: false })).toBeVisible()
      if (SHOTS) await page.screenshot({ path: SHOTS + '/sem-motor-ajustes-' + name + '.png' })
    } finally { await browser.close() }
  })
