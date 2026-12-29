import type { Page } from '@playwright/test'
import { expect, login, mock, test } from './helpers'

/** Um microfone de mentira: mudo até o teste mandar falar, e cada fala vira o texto combinado com o simulador. */
async function microphone(page: Page) {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext(), tone = context.createOscillator(), gain = context.createGain(), out = context.createMediaStreamDestination()
      gain.gain.value = 0; tone.connect(gain).connect(out); tone.start()
      ;(window as never as { speak(on: boolean): void }).speak = on => { gain.gain.value = on ? 0.4 : 0 }
      return out.stream
    }
  })
  return async (text: string) => {
    await mock(page, 'speech', { text })
    await page.evaluate(() => (window as never as { speak(on: boolean): void }).speak(true))
    await page.waitForTimeout(700)
    await page.evaluate(() => (window as never as { speak(on: boolean): void }).speak(false))
  }
}
const voiced = async (page: Page, action: string) => (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/voice') && item.body.action === action).map(item => item.body)

test('conversar por voz: a fala vai, a resposta é dita, e a tela diz em que pé está', async ({ page }) => {
  const speak = await microphone(page)
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Conversar por voz' }).click()
  const talk = page.getByRole('region', { name: 'Conversa por voz' }), status = talk.getByRole('status'), log = page.getByRole('log')
  await expect(status).toHaveText('Pode falar')
  await speak('Rode os testes')
  await expect(log).toContainText('Recebi: Rode os testes', { timeout: 15_000 })
  await expect.poll(async () => (await voiced(page, 'say')).map(body => body.text).join(' ')).toContain('Recebi: Rode os testes')
  await expect(talk).toContainText('Você disse: Rode os testes')
  // Desligado, o microfone não ouve; e encerrar volta tudo ao campo escrito.
  const heard = (await voiced(page, 'hear')).length
  await talk.getByRole('button', { name: 'Desligar o microfone' }).click()
  await speak('Isto não vai')
  await page.waitForTimeout(1500)
  expect(await voiced(page, 'hear')).toHaveLength(heard)
  await talk.getByRole('button', { name: 'Encerrar' }).click()
  await expect(talk).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Conversar por voz' })).toHaveAttribute('aria-pressed', 'false')
})

test('com a IA trabalhando, o que é dito espera a vez, interrompe ou é perguntado à parte, como a pessoa escolher', async ({ page }) => {
  const speak = await microphone(page)
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('textbox', { name: 'Mensagem', exact: true }).fill('sem parar, por favor')
  await page.getByRole('button', { name: 'Enviar', exact: true }).click()
  await page.getByRole('button', { name: 'Conversar por voz' }).click()
  const talk = page.getByRole('region', { name: 'Conversa por voz' }), queue = page.getByRole('region', { name: 'Fila de mensagens' })
  const choose = async (name: string) => { await talk.getByRole('button', { name: 'Ajustes da conversa por voz' }).click(); await page.getByRole('menuitemcheckbox', { name: new RegExp(name) }).click() }
  await expect(talk.getByRole('button', { name: 'Desligar o microfone' })).toBeEnabled()
  await speak('Primeiro pedido')
  await expect(queue).toContainText('Primeiro pedido')
  await choose('Perguntar à parte')
  await speak('Quanto falta?')
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => item.body?.action === 'ask').map(item => item.body.question)).toEqual(['Quanto falta?'])
  await choose('Interromper')
  await speak('Pare tudo e sem parar olhe isto')
  await expect.poll(async () => (await mock(page, 'log')).items!.filter(item => item.path.endsWith('/message')).at(-1)!.body).toMatchObject({ text: 'Pare tudo e sem parar olhe isto', now: true })
})

test('sem microfone a conversa por voz diz o motivo e oferece tentar de novo', async ({ page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('não', 'NotAllowedError')) })
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('button', { name: 'Conversar por voz' }).click()
  const talk = page.getByRole('region', { name: 'Conversa por voz' })
  await expect(talk).toContainText('Microfone bloqueado. Libere o acesso nas permissões do navegador.')
  await expect(talk.getByRole('button', { name: 'Tentar de novo' })).toBeVisible()
})
