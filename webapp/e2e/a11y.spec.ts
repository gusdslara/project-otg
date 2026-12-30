// R41: toda tela, diálogo, painel e menu do console, de 360 a 1920 px, no claro e no escuro, medidos no navegador:
// contraste AA com o fundo composto, alvos de toque de 44 px, rolagem lateral e teclado (alcance, foco visível, ordem, Escape).
// O Painel e o menu da conta são medidos também em espanhol, inglês e francês.
// Cada tela é aberta uma vez por grupo de larguras e redimensionada; os três grupos rodam ao mesmo tempo, cada um com
// o seu simulador, para a suíte não demorar. Para depurar: OTG_A11Y_SCREENS=kanban,card OTG_A11Y_DUMP=/pasta bun run e2e --project acessibilidade
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { expect, test, type Browser } from '@playwright/test'
import { install, type Finding } from './a11y/measure'
import { login, openAccount, screens, type Screen, type View } from './a11y/screens'

const TARGET = 44, TARGET_MOUSE = 24
/** Larguras que compartilham um navegador: a primeira é a que abre cada tela, e a que usa o teclado. */
interface Group { name: string; touch: boolean; mobile: boolean; keyboard: boolean; sizes: [width: number, height: number][] }
const groups: Group[] = [
  { name: 'toque, telas pequenas', touch: true, mobile: true, keyboard: true, sizes: [[390, 844], [360, 740], [768, 1024]] },
  { name: 'toque, telas grandes', touch: true, mobile: false, keyboard: false, sizes: [[1280, 800], [1024, 768], [1440, 900], [1920, 1080]] },
  { name: 'mouse', touch: false, mobile: false, keyboard: true, sizes: [[1366, 768], [1280, 800], [1440, 900]] },
]
const wanted = (screen: Screen) => !process.env.OTG_A11Y_SCREENS || process.env.OTG_A11Y_SCREENS.split(',').some(part => screen.name.includes(part))

interface Problem { width: number; text: string }
interface Report { problems: Problem[]; screens: number; measured: Record<number, { text: number; targets: number; stops: number }> }
const freePort = () => new Promise<number>((resolve, reject) => { const probe = createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => resolve(port)) }) })
async function ready(port: number) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await fetch('http://127.0.0.1:' + port + '/v1/access').then(response => response.ok, () => false)) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('O simulador não subiu na porta ' + port + '.')
}
const layers = '[role=dialog], [role=menu], [role=listbox]'

async function audit(browser: Browser, group: Group): Promise<Report> {
  const port = await freePort()
  const server = spawn('bun', [fileURLToPath(new URL('../mock/server.ts', import.meta.url)), '--dist'], { env: { ...process.env, OTG_MOCK_PORT: String(port), OTG_MOCK_STEP: '30' }, stdio: 'ignore' })
  const [first] = group.sizes as [[number, number]]
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:' + port, viewport: { width: first[0], height: first[1] }, locale: 'pt-BR', timezoneId: 'America/Cuiaba', serviceWorkers: 'block',
    hasTouch: group.touch, isMobile: group.mobile, colorScheme: 'light', reducedMotion: 'reduce',
  })
  const found = new Map<string, { width: number; finding: Finding; seen: Set<string> }>()
  const measured: Report['measured'] = Object.fromEntries(group.sizes.map(([width]) => [width, { text: 0, targets: 0, stops: 0 }]))
  let count = 0
  try {
    await ready(port)
    await context.addInitScript(install)
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    const note = (width: number, screen: string, theme: string, list: Finding[]) => {
      for (const finding of list) {
        const key = width + ' | ' + finding.rule + ' | ' + finding.where.replace(/ "[^"]*"$/, '') + ' | ' + finding.detail
        const slot = found.get(key) ?? { width, finding, seen: new Set() }
        slot.seen.add(screen + ' (' + theme + ')'); found.set(key, slot)
      }
    }
    const settle = () => page.evaluate(() => window.otgA11y.settled())
    const theme = async (scheme: 'light' | 'dark') => { await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' }); await settle() }
    const view = (width: number): View => ({ width, touch: group.touch })

    const show = async (screen: Screen, width: number) => {
      for (let press = 0; press < 4 && await page.locator(layers).count(); press++) await page.keyboard.press('Escape')
      await page.goto('/' + screen.hash)
      // O mesmo endereço não recarrega: o foco que o percurso anterior deixou no atalho "Ir para o conteúdo" cobriria o topo da tela.
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() })
      await screen.open?.(page, view(width))
    }
    /** Uma tela aberta, em cada largura do grupo e nos dois temas; por último o teclado, que fecha a camada com o Escape. */
    const measure = async (name: string, screen: Screen | null) => {
      await page.locator('[role=status][aria-label=Carregando]').first().waitFor({ state: 'hidden' }).catch(() => {})
      for (const [width, height] of group.sizes) {
        if (screen?.only && !screen.only(view(width))) continue
        await page.setViewportSize({ width, height })
        // Mudar de largura troca o desenho da tela e pode fechar o menu ou o diálogo aberto: aí ele é aberto de novo nesta largura.
        // Também quando a linha que o abriu saiu da tela e o levou junto: ninguém abre um menu por um botão que não vê.
        const whole = async () => { const box = await screen!.layer!(page).boundingBox(); return Boolean(box && box.y >= 0 && box.y + box.height <= height) }
        if (screen?.layer && !(await screen.layer(page).isVisible() && await whole())) await show(screen, width)
        for (const scheme of ['dark', 'light'] as const) {
          await theme(scheme)
          const visual = await page.evaluate(() => window.otgA11y.visual())
          const label = scheme === 'dark' ? 'escuro' : 'claro'
          if (!visual.measured) note(width, name, label, [{ rule: 'nada medido', where: 'página', detail: 'nenhum texto visível foi encontrado' }])
          measured[width]!.text += visual.measured
          note(width, name, label, visual.findings)
        }
        note(width, name, 'claro', await page.evaluate(() => window.otgA11y.sideways()))
        const targets = await page.evaluate(min => window.otgA11y.targets(min), group.touch ? TARGET : TARGET_MOUSE)
        measured[width]!.targets += targets.measured
        note(width, name, 'claro', targets.findings)
      }
      if (!group.keyboard || !screen) return
      await page.setViewportSize({ width: first[0], height: first[1] })
      if (screen.layer && !await screen.layer(page).isVisible()) await show(screen, first[0])
      await settle()
      await keys(name, screen, first[0])
    }
    /** Percorre a tela com o teclado de verdade e confere alcance, indicador de foco nos dois temas e o Escape. */
    const keys = async (name: string, screen: Screen, width: number) => {
      const walk = async () => {
        await page.evaluate(() => window.otgA11y.watchFocus())
        // Para quando o foco dá a volta ou deixa de andar (o último item de um menu).
        for (let press = 0, before = -1, left = screen.leave ? 1 : 0; press < 600; press++) {
          await page.keyboard.press(screen.arrows ? 'ArrowDown' : 'Tab')
          // O primeiro Tab pode aceitar uma sugestão aberta no campo, e o campo se foca de novo no quadro seguinte: espera esse quadro.
          if (!press) await settle()
          if (press % 6 !== 5) continue
          const state = await page.evaluate(() => window.otgA11y.focusState())
          if (state.cycled) break
          if (state.count === before) { if (!left--) break; await page.keyboard.press(screen.leave!) }
          before = state.count
        }
        return page.evaluate(scope => window.otgA11y.focusReport(scope), screen.arrows ? '[role=menu]' : screen.layer && !screen.beside ? layers : undefined)
      }
      // O painel da conversa cobre a tela nas larguras menores e fica ao lado nas maiores: só no primeiro caso é uma camada a fechar.
      const beside = screen.beside === true && width > 1024
      const report = await walk()
      // A tela muda sozinha enquanto o Tab anda (uma conversa que chega, uma máquina que cai) e um elemento trocado no meio do
      // caminho parece fora do alcance. Defeito de verdade se repete: só vale o que um segundo percurso também acusa.
      if (report.findings.length) {
        const again = await walk()
        report.findings = report.findings.filter(first => again.findings.some(second => second.rule === first.rule && second.where === first.where))
      }
      measured[width]!.stops += report.stops.length
      if (!report.stops.length) note(width, name, 'claro', [{ rule: 'fora do teclado', where: 'página', detail: 'nenhuma parada de teclado' }])
      note(width, name, 'claro', report.findings)
      await theme('dark')
      note(width, name, 'escuro', await page.evaluate(() => window.otgA11y.focusRings()))
      await theme('light')
      if (!screen.layer || beside) return
      // Com uma camada aberta o foco fica dentro dela, e o Escape fecha e devolve o foco.
      const outside = await page.evaluate(selector => { const active = document.activeElement; return Boolean(active && active !== document.body && !active.closest(selector)) }, layers)
      if (outside && !screen.beside) note(width, name, 'claro', [{ rule: 'ordem do teclado', where: 'camada aberta', detail: 'o foco saiu da camada sem fechá-la' }])
      const layer = screen.layer(page)
      // Um Escape por camada (a sugestão de arquivos fecha antes do diálogo que a contém), com tempo para ela sair da tela.
      for (let press = 0; press < 3 && await layer.isVisible(); press++) { await page.keyboard.press('Escape'); await layer.waitFor({ state: 'hidden', timeout: 1000 }).catch(() => {}) }
      if (await layer.isVisible()) note(width, name, 'claro', [{ rule: 'Escape', where: 'camada aberta', detail: 'o Escape não fechou, com o foco em ' + await page.evaluate(() => document.activeElement?.outerHTML.replace(/\s+/g, ' ').slice(0, 140) ?? 'nada') }])
      // O foco volta a quem abriu a camada logo depois de ela sumir.
      else if (!await page.waitForFunction(() => document.activeElement !== null && document.activeElement !== document.body, null, { timeout: 1500 }).then(() => true, () => false)) note(width, name, 'claro', [{ rule: 'Escape', where: 'camada fechada', detail: 'o foco ficou perdido depois de fechar' }])
    }
    // Começa do zero: sem rascunho nem preferência guardados por uma tela anterior.
    const enter = async () => { await page.goto('about:blank'); await page.goto('/'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() }); await page.context().clearCookies(); await page.reload(); await page.getByLabel('Senha de acesso').waitFor() }

    // A tela de entrada, antes da senha e com a senha recusada.
    if (!process.env.OTG_A11Y_SCREENS) {
      await enter()
      await measure('entrada: senha', { name: 'senha', hash: '' })
      await page.getByLabel('Senha de acesso').fill('errada'); await page.getByRole('button', { name: 'Entrar' }).click(); await page.getByRole('alert').waitFor()
      await measure('entrada: senha recusada', null)
      count += 2
      // Um OTG novo: a primeira conta e o segundo fator. Depois, um convite que não vale mais.
      await page.request.post('/__mock/setup', { data: {} })
      await page.goto('about:blank'); await page.goto('/#/ativar/AAAAA-BBBBB-CCCCC-DDDDD'); await page.getByLabel('Código de ativação').waitFor()
      await measure('entrada: primeira conta', { name: 'primeira conta', hash: '' })
      for (const [label, value] of [['Nome da organização', 'Loja Modelo'], ['Seu nome', 'Ana Souza'], ['E-mail ou usuário', 'ana'], ['Senha', 'um cavalo correto grampeia']]) await page.getByLabel(label!).fill(value!)
      await page.getByRole('button', { name: 'Ativar' }).click(); await page.getByRole('img', { name: 'QR do segundo fator' }).waitFor()
      await measure('entrada: segundo fator', null)
      await page.request.post('/__mock/reset')
      await page.goto('about:blank'); await page.goto('/#/convite/velho'); await page.getByRole('alert').waitFor()
      await measure('entrada: convite vencido', null)
      count += 3
    }
    let dirty = true
    for (const screen of screens.filter(wanted)) {
      if (screen.only && !screen.only(view(first[0]))) continue
      count++
      try {
        if (dirty) { await page.request.post('/__mock/reset'); await enter(); await login(page) }
        dirty = screen.dirty === true
        await page.setViewportSize({ width: first[0], height: first[1] })
        await show(screen, first[0])
        await measure(screen.name, screen)
      } catch (error) {
        dirty = true
        if (process.env.OTG_A11Y_DUMP) await page.screenshot({ path: process.env.OTG_A11Y_DUMP + '/' + group.name.replace(/[^a-z]+/g, '-') + '-' + screen.name.replace(/[^a-z0-9]+/gi, '-') + '.png' }).catch(() => {})
        note(first[0], screen.name, 'claro', [{ rule: 'a tela não abriu', where: screen.name, detail: String(error).split('\n').slice(0, 3).join(' ').slice(0, 300) }])
      }
    }
    // O Painel e o menu nos outros idiomas: palavras mais compridas mudam a largura e o alvo, não a cor.
    let language = 'pt-BR'
    await page.route(/\/v1\/me$/, async route => { const response = await route.fetch(), json = await response.json() as { user?: { language: string } }; if (json.user) json.user.language = language; await route.fulfill({ response, json }) })
    for (language of process.env.OTG_A11Y_SCREENS ? [] : ['es', 'en', 'fr']) {
      try {
        await page.request.post('/__mock/reset'); await enter(); await page.setViewportSize({ width: first[0], height: first[1] }); await login(page)
        await page.locator('html[lang=' + language + ']').waitFor({ state: 'attached' })
        await page.locator('button[data-measure]').filter({ visible: true }).first().waitFor()
        await measure('painel (' + language + ')', null)
        await page.setViewportSize({ width: first[0], height: first[1] }); await openAccount(page)
        await measure('menu da conta (' + language + ')', { name: 'menu da conta', hash: '#/', open: openAccount, layer: page => page.getByRole('menu'), arrows: true })
        count += 2
      } catch (error) { note(first[0], 'painel (' + language + ')', 'claro', [{ rule: 'a tela não abriu', where: language, detail: String(error).split('\n').slice(0, 3).join(' ').slice(0, 300) }]) }
    }
  } finally {
    await context.close()
    server.kill()
  }
  const problems = [...found.values()].map(({ width, finding, seen }) => ({ width, text: finding.rule + ' · ' + finding.where + ' · ' + finding.detail + ' · em ' + seen.size + ': ' + [...seen].slice(0, 3).join('; ') })).sort((a, b) => a.text.localeCompare(b.text))
  if (process.env.OTG_A11Y_DUMP) mkdirSync(process.env.OTG_A11Y_DUMP, { recursive: true })
  if (process.env.OTG_A11Y_DUMP) writeFileSync(process.env.OTG_A11Y_DUMP + '/' + group.name.replace(/[^a-z]+/g, '-') + '.txt', problems.map(item => item.width + ' · ' + item.text).join('\n') + '\n' + JSON.stringify({ count, measured }) + '\n')
  return { problems, screens: count, measured }
}

// Um teste só: quando um falha o Playwright troca de processo, e a medida inteira rodaria de novo para cada largura.
test('todas as telas de 360 a 1920 px, no claro e no escuro: contraste AA, alvos de 44 px, sem rolagem lateral e tudo pelo teclado', async ({ browser }) => {
  test.setTimeout(1_500_000)
  // Espera os três grupos mesmo quando um quebra: sair antes deixaria os simuladores dos outros rodando.
  const runs = await Promise.allSettled(groups.map(group => audit(browser, group)))
  const reports = runs.map(run => { if (run.status === 'rejected') throw run.reason; return run.value })
  for (const [index, group] of groups.entries()) for (const [width] of group.sizes) {
    const report = reports[index]!, keyboard = group.keyboard && width === group.sizes[0]![0]
    const name = width + ' px, ' + (group.touch ? 'toque' : 'mouse')
    const problems = report.problems.filter(item => item.width === width).map(item => item.text)
    expect.soft(problems, problems.length + ' problemas em ' + name + ':\n' + problems.join('\n')).toEqual([])
    // A medida não pode passar por não ter olhado nada.
    if (process.env.OTG_A11Y_SCREENS) continue
    const measured = report.measured[width]!
    expect.soft(report.screens, 'telas medidas em ' + name).toBeGreaterThanOrEqual(60)
    expect.soft(measured.text / report.screens, 'textos medidos por tela em ' + name).toBeGreaterThan(20)
    expect.soft(measured.targets / report.screens, 'alvos medidos por tela em ' + name).toBeGreaterThan(3)
    if (keyboard) expect.soft(measured.stops / report.screens, 'paradas de teclado por tela em ' + name).toBeGreaterThan(3)
  }
})

// A prova de que a medida enxerga: uma página com um defeito de cada tipo ao lado do mesmo caso certo.
test('a medida acusa contraste, alvo, rolagem e foco ruins, e deixa passar os certos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.setContent(`<!doctype html><html lang="pt-BR"><head><style>
    body { margin: 0; padding: 16px; background: #fff; color: #111; font: 16px/1.5 sans-serif }
    button, a, input { font: inherit } button { min-width: 44px; min-height: 44px; border: 1px solid #555; background: #fff; color: #111 }
    :focus-visible { outline: 2px solid #0a5; outline-offset: 2px }
    .texto-fraco { color: #9a9a9a } .texto-bom { color: #595959 }
    .texto-transparente { color: rgb(0 0 0 / 0.4) }
    .sob-veu { position: relative } .veu { position: absolute; inset: 0; background: rgb(255 255 255 / 0.7); pointer-events: none }
    .grupo-apagado { opacity: 0.4 }
    .fundo-tingido { background: rgb(0 0 0 / 0.55); color: #444 }
    .grande-suficiente { font-size: 24px; color: #8a8a8a } .pequeno-insuficiente { color: #8a8a8a }
    .icone-fraco { color: #c8c8c8 } .icone-bom { color: #666 }
    .borda-fraca { border: 1px solid #d0d0d0; min-height: 44px } .borda-boa { border: 1px solid #767676; min-height: 44px }
    .alvo-pequeno { min-width: 0; min-height: 0; width: 30px; height: 30px; padding: 0 }
    .alvo-ampliado { min-width: 0; min-height: 0; width: 30px; height: 30px; padding: 0; position: relative; margin: 12px } .alvo-ampliado::after { content: ''; position: absolute; inset: -7px }
    .largo { width: 900px; height: 8px; background: #eee }
    .sem-foco:focus-visible { outline: none } .sem-teclado { display: inline-block; min-width: 44px; min-height: 44px }
    .anel-fraco:focus-visible { outline: 2px solid #e8e8e8 }
  </style></head><body>
    <p class="texto-fraco">Cinza claro demais sobre branco.</p>
    <p class="texto-bom">Cinza que dá leitura sobre branco.</p>
    <p class="texto-transparente">Preto a 40% sobre branco.</p>
    <div class="sob-veu"><p class="sob-o-veu">Preto por baixo de um véu branco.</p><div class="veu"></div></div>
    <div class="grupo-apagado"><p class="dentro-do-grupo">Preto dentro de um grupo a 40%.</p></div>
    <p class="fundo-tingido">Cinza escuro sobre um fundo preto translúcido.</p>
    <p class="grande-suficiente">Grande</p><p class="pequeno-insuficiente">A mesma cor em texto pequeno.</p>
    <svg class="icone-fraco" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>
    <svg class="icone-bom" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>
    <p><input class="borda-fraca" aria-label="Campo de borda fraca"> <input class="borda-boa" aria-label="Campo de borda boa"></p>
    <p><button class="alvo-pequeno" aria-label="Alvo pequeno">x</button> <button class="alvo-ampliado" aria-label="Alvo ampliado">x</button> <button class="alvo-bom">Alvo bom</button></p>
    <p>Um <a class="link-na-frase" href="#a">link dentro da frase</a> não precisa de 44 px.</p>
    <p><button class="sem-foco">Sem indicador de foco</button> <button class="anel-fraco">Anel fraco</button> <button class="com-foco">Com indicador</button></p>
    <p><span role="button" class="sem-teclado">Só com o mouse</span> <button class="fora-de-ordem" tabindex="3">Fora de ordem</button></p>
    <div class="largo"></div>
  </body></html>`)
  await page.evaluate(install)
  const visual = await page.evaluate(() => window.otgA11y.visual())
  const targets = await page.evaluate(() => window.otgA11y.targets(44))
  const sideways = await page.evaluate(() => window.otgA11y.sideways())
  await page.evaluate(() => window.otgA11y.watchFocus())
  for (let press = 0; press < 12; press++) await page.keyboard.press('Tab')
  const keyboard = await page.evaluate(() => window.otgA11y.focusReport())
  const found = [...visual.findings, ...targets.findings, ...sideways, ...keyboard.findings].map(item => item.rule + ' · ' + item.where)
  const marks = (rule: string) => found.filter(item => item.startsWith(rule + ' · ')).map(item => /\.([a-z-]+)/.exec(item.slice(rule.length))?.[1]).sort()
  expect(marks('texto'), found.join('\n')).toEqual(['dentro-do-grupo', 'fundo-tingido', 'pequeno-insuficiente', 'sob-o-veu', 'texto-fraco', 'texto-transparente'])
  expect(marks('ícone')).toEqual(['icone-fraco'])
  expect(marks('borda de campo')).toEqual(['borda-fraca'])
  expect(marks('alvo')).toEqual(['alvo-pequeno'])
  expect(sideways.map(item => item.rule)).toContain('rolagem lateral')
  expect(marks('foco sem indicador')).toEqual(['sem-foco'])
  expect(marks('foco pouco visível')).toEqual(['anel-fraco'])
  expect(marks('fora do teclado')).toEqual(['sem-teclado'])
  expect(marks('ordem do teclado')).toEqual(['fora-de-ordem'])
  expect(visual.measured).toBeGreaterThan(10)
  expect(targets.measured).toBeGreaterThanOrEqual(8)
})
