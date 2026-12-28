import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import table from '../../shared/situations.json' with { type: 'json' }
import { expect, login, test } from './helpers'

// Todo estado de shared/situations.json nas quatro telas que mostram estado (lista de sessões, conversa, card e o que o Painel lista),
// no claro e no escuro: o ícone, a cor e o rótulo que aparecem são os da tabela, e de mais lugar nenhum.
// Com OTG_STATES_SHEET=<pasta> o teste também grava a folha estados-web-claro.png e estados-web-escuro.png.
type Row = { label: string; short: string; tone: keyof typeof table.tones; icon: string }
const STATES = Object.entries(table.situations as Record<string, Row>)
const SCREENS = ['Lista de sessões', 'Conversa', 'Card', 'Painel'] as const
/** Os grupos do Painel, abertos por inteiro ("Ver os N"): fila, pausa e parada não entram em nenhum. */
const groupOf = (id: string) => table.situations[id as keyof typeof table.situations].needsYou ? 'voce' : id === 'working' ? 'rodando' : id === 'interrupted' || id === 'offline' ? 'parou' : id === 'done' || id === 'delivered' ? 'concluida' : undefined
const sheet = process.env.OTG_STATES_SHEET
const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))

/**
 * O simulador manda conversas em nove estados; os outros são de card. Aqui a resposta da máquina é trocada por uma conversa
 * em cada estado da tabela, para provar que a tela desenha qualquer um deles pela mesma tabela.
 */
async function everyState(page: Page) {
  await page.route('**/pc/casa/v1/inventory*', async route => {
    const response = await route.fetch()
    const body = await response.json() as { sessions: Record<string, unknown>[]; pending: unknown[] }
    const base = body.sessions.find(row => row.id === 's-relay')!
    const now = Date.now()
    body.sessions = STATES.map(([id, row], at) => ({ ...base, id: 'estado-' + id, title: 'Conversa de exemplo ' + (at + 1), situation: id, situationText: row.label, situationAt: now - 60_000, updated: now - at * 1000, finished: now - 60_000, stoppedBy: null, cardRef: null, card: null, pinned: false }))
    body.pending = []
    await route.fulfill({ response, json: body })
  })
  await page.route(/\/pc\/casa\/v1\/sessions\/estado-[a-z]+/, async route => {
    const url = route.request().url(), id = /estado-([a-z]+)/.exec(url)![1]!
    const response = await route.fetch({ url: url.replace('estado-' + id, 's-relay') })
    if (route.request().method() !== 'GET' || !(response.headers()['content-type'] ?? '').includes('json')) { await route.fulfill({ response }); return }
    const body = await response.json() as { session?: Record<string, unknown> }
    if (body.session) Object.assign(body, { running: false, activity: null, pending: [], queue: [], session: { ...body.session, id: 'estado-' + id, title: 'Conversa de exemplo', situation: id, situationText: table.situations[id as keyof typeof table.situations].label, stoppedBy: null, cardRef: null, card: null } })
    await route.fulfill({ response, json: body })
  })
}

/** O que a tela pintou para um estado: tom e ícone marcados, a cor que --tone vale no ícone, de qual cor do tom sai a tinta dele e o texto à vista. */
const painted = (mark: Locator) => mark.evaluate(node => {
  // O ícone do estado é o próprio elemento, está dentro dele ou logo ao lado (no cabeçalho da conversa, antes do rótulo).
  let own = node.matches('svg') ? node : node.querySelector('svg[data-situation]')
  for (let up = node.parentElement, steps = 0; !own && up && steps < 3; up = up.parentElement, steps++) own = up.querySelector('svg[data-situation="' + node.getAttribute('data-situation') + '"]')
  if (!own) return { tone: '', icon: '', color: [] as number[], ink: 'sem ícone de estado', text: '' }
  // Uma sonda dentro do ícone lê a cor que a tabela deu ao tom dele (o CSS gerado de shared/situations.json).
  const probe = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  own.append(probe)
  probe.style.transition = 'none'
  // O navegador escreve a mesma cor de jeitos diferentes (lab, oklch, color-mix): um ponto pintado num canvas dá os três canais.
  const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const channels = (text: string) => { ink.clearRect(0, 0, 1, 1); ink.fillStyle = text; ink.fillRect(0, 0, 1, 1); return [...ink.getImageData(0, 0, 1, 1).data.slice(0, 3)] }
  const value = (name: string) => { probe.style.color = 'var(' + name + ')'; return channels(getComputedStyle(probe).color) }
  const color = value('--tone'), inks = { tom: color, 'tom misturado ao texto': value('--tone-ink'), 'fundo (chip cheio)': value('--bg') }
  probe.remove()
  const paint = channels(getComputedStyle(own).color)
  const scope = node.matches('svg') ? node.parentElement! : node
  return {
    tone: own.getAttribute('data-tone') ?? '', icon: [...own.classList].filter(name => name.startsWith('lucide-')).join(' '), color,
    ink: Object.entries(inks).find(([, tint]) => tint.every((part, at) => Math.abs(part - paint[at]!) <= 2))?.[0] ?? 'cor própria: rgb(' + paint.join(', ') + ')', text: (scope.closest('a, article, header, [data-situation]') ?? scope).textContent ?? '',
  }
})

for (const mode of ['light', 'dark'] as const) {
  test('todo estado da tabela aparece com o ícone, a cor e o rótulo dela na lista, na conversa, no card e no Painel, no ' + (mode === 'light' ? 'claro' : 'escuro'), async ({ page }, info) => {
    test.setTimeout(240_000)
    await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1366, height: 900 })
    await everyState(page)
    await login(page, '#/sessoes')
    const shots = new Map<string, string>()
    const check = async (screen: typeof SCREENS[number], id: string, row: Row, mark: Locator, frame: Locator) => {
      await expect(mark, screen + ': ' + id).toBeVisible()
      const seen = await painted(mark)
      const where = screen + ' · ' + id + ' · '
      expect.soft(seen.tone, where + 'tom').toBe(row.tone)
      expect.soft(seen.icon.split(' '), where + 'ícone').toContain('lucide-' + row.icon)
      const wanted = rgb(table.tones[row.tone][mode])
      expect.soft(wanted.map((value, at) => Math.abs(value - (seen.color[at] ?? -9)) <= 1), where + 'cor rgb(' + seen.color.join(', ') + ') em vez de ' + table.tones[row.tone][mode]).toEqual([true, true, true])
      // A tinta do ícone sai do tom (cheia, misturada ao texto ou vazada num chip cheio): nenhuma tela dá a ele uma cor própria.
      expect.soft(seen.ink, where + 'tinta do ícone').toMatch(/^(tom|fundo)/)
      expect.soft(seen.text.includes(row.label) || seen.text.includes(row.short), where + 'rótulo em "' + seen.text.slice(0, 80) + '"').toBe(true)
      if (!sheet) return
      // Para a folha, o começo da linha (onde ficam o ícone e o rótulo) em tamanho real.
      await frame.scrollIntoViewIfNeeded()
      const box = (await frame.boundingBox())!
      shots.set(screen + '/' + id, (await page.screenshot({ animations: 'disabled', clip: { x: box.x, y: box.y, width: Math.min(box.width, 470), height: box.height } })).toString('base64'))
    }
    const main = page.getByRole('main')

    await expect(main.getByText('Conversa de exemplo 1', { exact: true })).toBeVisible()
    // A lista mostra cinco conversas por projeto e o resto sob "Mostrar mais".
    for (const more = main.getByRole('button', { name: /^Mostrar mais/ }); await more.count();) await more.first().click()
    for (const [id, row] of STATES) {
      const line = main.locator('article[data-situation="' + id + '"]').filter({ hasText: 'Conversa de exemplo' }).first()
      await check('Lista de sessões', id, row, line, line)
    }
    for (const [id, row] of STATES) {
      await page.evaluate(hash => { location.hash = hash }, '#/s/casa/estado-' + id)
      const head = main.locator('header').filter({ has: page.getByRole('heading', { name: 'Conversa de exemplo', exact: true }) })
      await check('Conversa', id, row, head.locator('span[data-situation="' + id + '"]'), head.locator('div').filter({ has: page.getByRole('heading') }).first())
    }
    await page.evaluate(() => { location.hash = '#/kanban' })
    await expect(main.getByRole('article').first()).toBeVisible()
    for (const [id, row] of STATES) {
      const card = main.getByRole('article').filter({ has: page.locator('span[data-situation="' + id + '"]') }).first()
      await check('Card', id, row, card.locator('span[data-situation="' + id + '"]').first(), card)
    }
    for (const [id, row] of STATES) {
      const group = groupOf(id)
      if (!group) continue
      await page.evaluate(hash => { location.hash = hash }, '#/sessoes?situacao=' + group)
      const item = main.locator('[data-need="' + id + '"], article[data-situation="' + id + '"]').filter({ hasText: 'Conversa de exemplo' }).first()
      await check('Painel', id, row, item, item)
    }
    if (!sheet) return

    // A folha: uma linha por estado, com o que a tabela manda e o recorte de cada tela.
    const dark = mode === 'dark'
    const cell = (screen: string, id: string) => shots.has(screen + '/' + id) ? '<img src="data:image/png;base64,' + shots.get(screen + '/' + id)! + '">' : '<em>não entra nesta tela</em>'
    const html = '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:28px;font:14px/1.4 system-ui,sans-serif;background:' + (dark ? '#0f1716' : '#f4f7f6') + ';color:' + (dark ? '#e6eeec' : '#14201f') + '}'
      + 'h1{font-size:20px;margin:0 0 4px}p{margin:0 0 18px;opacity:.8;max-width:1500px}table{border-collapse:collapse}th,td{border:1px solid ' + (dark ? '#33423f' : '#c5d0ce') + ';padding:10px 12px;text-align:left;vertical-align:middle}'
      + 'th{font-size:12px;text-transform:uppercase;letter-spacing:.04em}td img{display:block}td em{opacity:.65}code{font:12px ui-monospace,monospace}b{display:block;font-size:15px}i.c{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin-right:6px}</style>'
      + '<h1>Estados no console web, tema ' + (dark ? 'escuro' : 'claro') + '</h1><p>Recortes das telas de verdade (simulador, 1366 px). Rótulo, ícone e cor vêm de shared/situations.json. O simulador manda conversas em nove estados; para a folha, a resposta da máquina foi trocada por uma conversa em cada estado. O Painel não lista fila, pausa nem parada.</p>'
      + '<table><tr><th>Estado na tabela</th>' + SCREENS.map(name => '<th>' + name + '</th>').join('') + '</tr>'
      + STATES.map(([id, row]) => '<tr><td><b>' + row.label + '</b><code>' + id + '</code> · curto: ' + row.short + '<br><i class="c" style="background:' + table.tones[row.tone][mode] + '"></i><code>' + row.tone + ' ' + table.tones[row.tone][mode] + '</code><br>ícone <code>' + row.icon + '</code></td>'
        + SCREENS.map(name => '<td>' + cell(name, id) + '</td>').join('') + '</tr>').join('') + '</table>'
    const paper = await page.context().newPage()
    await paper.setViewportSize({ width: 2250, height: 1000 })
    await paper.setContent(html)
    mkdirSync(sheet, { recursive: true })
    const file = join(sheet, 'estados-web-' + (dark ? 'escuro' : 'claro') + '.png')
    writeFileSync(file, await paper.screenshot({ fullPage: true }))
    await paper.close()
    await info.attach('folha', { path: file })
  })
}
