import { expect, test, type Locator, type Page } from '@playwright/test'
import table from '../../../shared/situations.json' with { type: 'json' }

// A página de componentes (src/test/gallery.tsx) com os dados do simulador, servida com a CSP do servidor.
const open = async (page: Page) => { await page.goto('/gallery.html'); await expect(page.getByRole('heading', { name: 'Estados' })).toBeVisible() }
const theme = (page: Page, value: 'light' | 'dark') => page.evaluate(name => { document.documentElement.dataset.theme = name }, value)
type Rgb = [number, number, number]
/** A cor que o navegador pinta de verdade: o texto, e o fundo já somado ao que está por baixo dele. */
const painted = (item: Locator) => item.evaluate(element => {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), ink = canvas.getContext('2d', { willReadFrequently: true })!
  const fill = (...colors: string[]) => { ink.clearRect(0, 0, 1, 1); for (const color of colors) { ink.fillStyle = color; ink.fillRect(0, 0, 1, 1) } return [...ink.getImageData(0, 0, 1, 1).data].slice(0, 3) as [number, number, number] }
  const layers: string[] = []
  for (let node: Element | null = element; node; node = node.parentElement) layers.unshift(getComputedStyle(node).backgroundColor)
  return { text: fill('#fff', getComputedStyle(element).color), back: fill('#fff', ...layers) }
})
const luminance = (rgb: Rgb) => { const [r, g, b] = rgb.map(value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const contrast = (a: Rgb, b: Rgb) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05) }
const hex = (value: string): Rgb => [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16)) as Rgb

for (const mode of ['light', 'dark'] as const) {
  test('tema ' + mode + ': cada estado tem a cor da tabela, ícone e texto, e passa no contraste AA', async ({ page }) => {
    await open(page)
    await theme(page, mode)
    const states = page.getByRole('region', { name: 'Estados' })
    for (const [id, row] of Object.entries(table.situations)) {
      const icon = states.locator('svg[role=img][data-situation="' + id + '"]')
      await expect(icon).toHaveAccessibleName(row.label)
      const wanted = hex(table.tones[row.tone as keyof typeof table.tones][mode])
      const { text: tone, back: under } = await painted(icon)
      expect(tone.map((value, at) => Math.abs(value - wanted[at]!) <= 1), id + ': cor do ícone ' + tone).toEqual([true, true, true])
      expect(contrast(tone, under), id + ': ícone sobre o fundo').toBeGreaterThanOrEqual(4.5)
      const chips = states.locator('span[data-situation="' + id + '"]')
      await expect(chips.first()).toHaveText(row.label)
      for (const chip of await chips.all()) {
        await expect(chip.locator('svg')).toBeVisible()
        const label = await painted(chip.locator('span'))
        expect(contrast(label.text, label.back), id + ': texto do chip ' + JSON.stringify(label)).toBeGreaterThanOrEqual(4.5)
      }
    }
    // Selos e o botão tonal dentro de um aviso, que antes ficavam abaixo de 4,5:1.
    for (const item of [...await states.locator('p').first().locator('span > span:last-child').all(), states.getByRole('button', { name: 'Responder' })]) {
      const colors = await painted(item)
      expect(contrast(colors.text, colors.back), await item.textContent() + ' ' + JSON.stringify(colors)).toBeGreaterThanOrEqual(4.5)
    }
  })
}

test('conversas e cards do simulador: progresso com role progressbar, testes e ida e volta entre card e conversa', async ({ page }) => {
  await open(page)
  const chats = page.getByRole('region', { name: 'Conversas' }), cards = page.getByRole('region', { name: 'Cards' })
  await expect(chats.getByRole('progressbar', { name: 'Progresso de Fila de mensagens editável' })).toHaveAttribute('aria-valuenow', '63')
  await expect(chats.getByRole('progressbar', { name: 'Progresso de Escolher o formato dos relatórios' })).not.toHaveAttribute('aria-valuenow')
  for (const state of ['running', 'passed', 'failed']) await expect(chats.locator('[data-tests=' + state + ']').first()).toBeVisible()
  for (const id of Object.keys(table.situations)) await expect(cards.locator('[data-situation="' + id + '"]').first(), id).toBeVisible()
  await expect(cards.getByRole('progressbar', { name: 'Progresso do card 10' })).toHaveAttribute('aria-valuetext', '95% · Falta você concluir')
  await expect(cards.getByRole('list', { name: 'Testes que falharam' })).toContainText('precos > arredonda centavos')
  await chats.getByRole('link', { name: /Abrir o card 10: Tema escuro/ }).click()
  await expect(page).toHaveURL(/#\/kanban\/00000000-0000-4000-8000-000000000010$/)
  await cards.getByRole('listitem').filter({ hasText: '#10 Tema escuro' }).getByRole('link', { name: 'Abrir conversa' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-direta$/)
})

test('no toque, todo link e botão da base tem pelo menos 44 px', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Alvo de toque só vale com ponteiro grosso.')
  await open(page)
  await expect(page.getByRole('list', { name: 'Prints do card' }).getByRole('img').first()).toBeVisible()
  // A área que recebe o toque: a caixa do elemento ou, num link pequeno dentro de texto (utilitário hit), o ::after dele.
  const small = await page.locator('main a, main button').evaluateAll(items => items.map(item => {
    const box = item.getBoundingClientRect(), around = getComputedStyle(item, '::after')
    const grown = around.content === 'none' ? { width: 0, height: 0 } : { width: parseFloat(around.width), height: parseFloat(around.height) }
    return { name: item.getAttribute('aria-label') ?? item.textContent, width: Math.max(box.width, grown.width), height: Math.max(box.height, grown.height) }
  }).filter(({ width, height }) => width < 44 || height < 44).map(({ name, width, height }) => name + ' ' + Math.round(width) + 'x' + Math.round(height)))
  expect(small).toEqual([])
  const inline = page.getByRole('link', { name: 'Ver o quadro' })
  await inline.scrollIntoViewIfNeeded()
  const box = (await inline.boundingBox())!
  expect(box.height, 'o link continua do tamanho do texto').toBeLessThan(30)
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.textContent, [box.x + box.width / 2, box.y - 8]), 'o toque 8 px acima do texto ainda é do link').toBe('Ver o quadro')
})

test('miniaturas carregam com a credencial; o visualizador abre em tela cheia, amplia, move, troca, baixa e devolve o foco', async ({ page, isMobile }) => {
  const failures: string[] = []
  page.on('console', message => { if (message.type() === 'error') failures.push(message.text()) })
  await open(page)
  const prints = page.getByRole('list', { name: 'Prints do card' })
  const first = prints.getByRole('button', { name: 'Ampliar: Painel no tema escuro' })
  await expect(first.getByRole('img')).toHaveJSProperty('complete', true)
  expect(await first.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320)
  await expect(page.getByRole('list', { name: 'Anexos da conversa' }).getByRole('img')).toHaveCount(2)
  await first.click()
  const viewer = page.getByRole('dialog', { name: 'Painel no tema escuro' })
  const status = viewer.getByRole('status')
  await expect(status).toHaveText('1 de 2 · 100%')
  // Tela cheia, passada a animação de entrada.
  await expect.poll(() => viewer.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize()! })
  const picture = viewer.getByRole('img', { name: 'Painel no tema escuro' })
  await expect(picture).toHaveAttribute('src', /^blob:/)
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1280)
  const box = async () => (await picture.boundingBox())!
  const fit = await box()
  if (isMobile) await viewer.getByRole('button', { name: 'Aproximar' }).click()
  else { await page.mouse.move(fit.x + fit.width / 2, fit.y + fit.height / 2); await page.mouse.wheel(0, -200) }
  await expect(status).not.toHaveText('1 de 2 · 100%')
  expect((await box()).width).toBeGreaterThan(fit.width * 1.3)
  await page.keyboard.press('+'); await page.keyboard.press('+'); await page.keyboard.press('+')
  const zoomed = await box()
  await page.keyboard.press('ArrowRight')
  await expect(viewer).toBeVisible()
  expect((await box()).x).toBeLessThan(zoomed.x)
  await page.keyboard.press('0')
  await expect(status).toHaveText('1 de 2 · 100%')
  if (!isMobile) {
    const download = page.waitForEvent('download')
    await viewer.getByRole('link', { name: 'Baixar' }).click()
    expect((await download).suggestedFilename()).toBe('Painel no tema escuro.png')
  }
  await page.keyboard.press('ArrowRight')
  const second = page.getByRole('dialog', { name: 'Painel no celular, 390 px de largura' })
  await expect(second.getByRole('status')).toHaveText('2 de 2 · 100%')
  await expect(second).toContainText('Painel no celular, 390 px de largura')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  if (!isMobile) await expect(first).toBeFocused()
  expect(failures, 'nada violou a CSP nem falhou no console').toEqual([])
})

test('ditado pelo reconhecimento do navegador entra no cursor, sem apagar o que estava escrito', async ({ page }) => {
  await page.addInitScript(() => {
    class Recognition {
      lang = ''; continuous = false; interimResults = false
      onstart: (() => void) | null = null; onresult: ((event: unknown) => void) | null = null; onend: (() => void) | null = null; onerror: ((event: unknown) => void) | null = null
      start() { Object.assign(window, { speech: this }); this.onstart?.() }
      stop() { this.onend?.() }
      abort() {}
      say(text: string, isFinal: boolean) { this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] }) }
    }
    Object.assign(window, { SpeechRecognition: Recognition, webkitSpeechRecognition: Recognition })
  })
  await open(page)
  const box = page.getByRole('textbox', { name: 'Mensagem' })
  await box.fill('Corrija o teste. Depois avise.')
  await box.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(16, 16))
  const voice = page.getByRole('region', { name: 'Voz' })
  await voice.getByRole('button', { name: 'Ditar' }).click()
  await expect(voice.getByRole('status')).toHaveText('Ouvindo…')
  expect(await page.evaluate(() => (window as unknown as { speech: { lang: string } }).speech.lang)).toBe('pt-BR')
  const say = (text: string, final: boolean) => page.evaluate(([words, last]) => (window as unknown as { speech: { say(text: string, final: boolean): void } }).speech.say(words as string, last as boolean), [text, final])
  await say('rode a', false)
  await expect(box).toHaveValue('Corrija o teste. rode a Depois avise.')
  await say('rode a suíte inteira', true)
  await voice.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(box).toHaveValue('Corrija o teste. rode a suíte inteira Depois avise.')
  await expect(voice.getByRole('status')).toHaveText('')
  await expect(voice.getByRole('button', { name: 'Ditar' })).toHaveAttribute('aria-pressed', 'false')
})

test('sem reconhecimento no navegador, grava, envia à máquina e escreve a transcrição', async ({ page }) => {
  await page.addInitScript(() => { for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) Reflect.deleteProperty(window, name) })
  await page.request.post('/__mock/speech', { data: { text: 'abra o card da fila' } })
  await open(page)
  const box = page.getByRole('textbox', { name: 'Mensagem' }), voice = page.getByRole('region', { name: 'Voz' })
  await box.fill('Depois disso, ')
  await voice.getByRole('button', { name: 'Ditar' }).click()
  await expect(voice.getByRole('status')).toHaveText('Ouvindo…')
  await page.waitForTimeout(700)
  await voice.getByRole('button', { name: 'Parar o ditado' }).click()
  await expect(box).toHaveValue('Depois disso, abra o card da fila')
  await expect(voice.getByRole('status')).toHaveText('')
  await page.request.post('/__mock/reset')
})
