import { composer, expect, login, test } from './helpers'

const file = (name: string, mimeType: string) => ({ name, mimeType, buffer: Buffer.from('conteúdo') })

test('no celular o compositor cabe em uma linha, também com o teclado aberto', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'No computador os controles ficam por extenso.')
  await login(page, '#/s/casa/s-relay')
  // O teclado tira perto de metade da altura.
  for (const height of [844, 460]) {
    await page.setViewportSize({ width: 390, height })
    const form = page.getByRole('form', { name: 'Mensagem' })
    await composer(page).focus()
    const row = form.locator('[data-composer-row]')
    const boxes = await row.getByRole('button').evaluateAll(list => list.map(item => { const box = item.getBoundingClientRect(); return { middle: box.top + box.height / 2, left: box.left, right: box.right, height: box.height } }))
    expect(boxes.length).toBeGreaterThanOrEqual(3)
    for (const box of boxes) {
      expect(Math.abs(box.middle - boxes[0]!.middle)).toBeLessThan(3)
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.left).toBeGreaterThanOrEqual(0)
      expect(box.right).toBeLessThanOrEqual(390)
    }
    await expect(composer(page)).toBeInViewport({ ratio: 1 })
    await expect(form.getByRole('button', { name: 'Enviar', exact: true })).toBeInViewport({ ratio: 1 })
  }
})

test('com o teclado aberto, texto comprido e anexo não tiram da tela nem o botão de enviar nem a linha que se escreve', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'O teclado que cobre a tela é o do celular.')
  await login(page, '#/s/casa/s-relay')
  const form = page.getByRole('form', { name: 'Mensagem' }), send = form.getByRole('button', { name: 'Enviar', exact: true })
  const seen = async (what: string) => {
    await expect(send, what).toBeInViewport({ ratio: 1 })
    // Nada por cima dela, e o fim do campo, onde está o cursor, acima da barra.
    expect(await send.evaluate(node => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) }), what).toBe(true)
    const [field, bar] = [await composer(page).boundingBox(), await form.locator('[data-composer-row]').boundingBox()]
    expect(field!.y + field!.height, what).toBeLessThanOrEqual(bar!.y + 1)
  }
  for (const height of [460, 400, 340]) {
    await page.setViewportSize({ width: 390, height })
    await composer(page).fill('')
    await composer(page).tap()
    for (let line = 1; line <= 12; line++) {
      await page.keyboard.type('linha ' + line)
      await seen(height + ' px, linha ' + line)
      if (line < 12) await page.keyboard.press('Enter')
    }
    await form.getByLabel('Escolher arquivos').setInputFiles([file('log.txt', 'text/plain')])
    await expect(form.getByRole('listitem', { name: 'log.txt' })).toBeAttached()
    await composer(page).press('End')
    await page.keyboard.type('.')
    await seen(height + ' px, 12 linhas e anexo')
    await composer(page).fill('uma linha')
    await seen(height + ' px, uma linha e anexo')
    await form.getByRole('button', { name: 'Remover log.txt' }).click()
  }
})

test('ir a outra tela e voltar, ou recarregar, não perde o anexo de uma mensagem ainda não enviada', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const form = page.getByRole('form', { name: 'Mensagem' }), item = form.getByRole('listitem', { name: 'log.txt' })
  await composer(page).fill('veja o anexo')
  await form.getByLabel('Escolher arquivos').setInputFiles([file('log.txt', 'text/plain')])
  await expect(form.getByRole('button', { name: 'Enviar', exact: true })).toBeEnabled()
  await page.goto('/#/sessoes')
  await expect(composer(page)).toBeHidden()
  await page.goto('/#/s/casa/s-relay')
  await expect(item).toBeVisible()
  await page.reload()
  await login(page, '#/s/casa/s-relay')
  await expect(composer(page)).toHaveValue('veja o anexo')
  await expect(item).toBeVisible()
  await form.getByRole('button', { name: 'Enviar', exact: true }).click()
  await expect(page.getByRole('log').getByText('log.txt')).toBeVisible()
  await expect(item).toHaveCount(0)
})

test('modelo, esforço e modo ficam em um botão só no celular', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'No computador o modo tem o próprio botão.')
  await login(page, '#/s/casa/s-relay')
  await page.getByRole('form', { name: 'Mensagem' }).getByRole('button', { name: /^Modelo: .+, modo / }).click()
  const sheet = page.getByRole('dialog', { name: 'Modelo, esforço e modo' })
  for (const name of ['Modelo do Claude', 'Esforço de Opus 5.6', 'Modo de permissão']) await expect(sheet.getByRole('radiogroup', { name })).toBeVisible()
  await sheet.getByRole('button', { name: 'Usar esta escolha' }).click()
  await expect(sheet).toBeHidden()
})

test('o vídeo diz antes de enviar o que chega ao agente, e colar e arrastar anexam', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const form = page.getByRole('form', { name: 'Mensagem' })
  await form.getByLabel('Escolher foto ou vídeo').setInputFiles([file('erro.mp4', 'video/mp4')])
  await expect(form.getByRole('listitem', { name: 'erro.mp4' })).toBeVisible()
  await expect(form.getByText(/^Claude recebe (até 8 quadros|só o arquivo)/)).toBeVisible()
  const give = async (type: 'paste' | 'drop', name: string) => composer(page).evaluate((node, [type, name]) => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], name!, { type: 'text/plain' }))
    node.dispatchEvent(type === 'paste' ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  }, [type, name])
  await give('paste', 'colado.txt')
  await give('drop', 'arrastado.txt')
  await expect(form.getByRole('listitem', { name: 'colado.txt' })).toBeVisible()
  await expect(form.getByRole('listitem', { name: 'arrastado.txt' })).toBeVisible()
})

test('anexar arquivo do projeto abre a procura por @, e gravar áudio é separado de ditar', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const form = page.getByRole('form', { name: 'Mensagem' })
  await expect(form.getByRole('button', { name: /^Dita/ })).toBeVisible()
  await form.getByRole('button', { name: 'Anexar' }).click()
  await expect(page.getByRole('menuitem', { name: /^Gravar áudio/ })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Arquivo do projeto' }).click()
  await expect(composer(page)).toHaveValue('@')
  await expect(composer(page)).toBeFocused()
})

test('a conversa geral só tem as abas que valem para uma máquina, com a origem no topo', async ({ page }) => {
  await login(page, '#/s/vps/s-geral')
  const head = page.getByRole('main').locator('header').first()
  await expect(head).toContainText('VPS de produção')
  await expect(head).toContainText('Conversa geral')
  await page.getByRole('button', { name: 'Ações da conversa' }).click()
  await expect(page.getByRole('menuitem', { name: 'Transformar em card' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Mudanças' })).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('a conversa aberta no lateral tem o caminho para abrir inteira', async ({ page }) => {
  await login(page, '#/?lado=conversa:casa/s-relay')
  await page.getByRole('link', { name: 'Abrir inteira' }).click()
  await expect(page).toHaveURL(/#\/s\/casa\/s-relay/)
  await expect(composer(page)).toBeVisible()
})

test('o anexo abre para rever antes de enviar, depois de recarregar e na mensagem enviada', async ({ page }) => {
  await login(page, '#/s/casa/s-relay')
  const form = page.getByRole('form', { name: 'Mensagem' }), viewer = page.getByRole('dialog')
  const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 200, height: 120 } })
  await form.locator('input[type=file]').first().setInputFiles([{ name: 'tela.png', mimeType: 'image/png', buffer: picture }])
  await page.getByLabel('Escolher arquivos').setInputFiles([{ name: 'notas.md', mimeType: '', buffer: Buffer.from('# O que falta\ntrocar o botão') }])
  await form.getByRole('textbox').fill('Compare com a tela')
  const look = async (from: ReturnType<typeof form.getByRole>) => { await from.click(); await expect(viewer.getByRole('img', { name: 'tela.png' })).toBeVisible(); await viewer.getByRole('button', { name: 'Fechar' }).click(); await expect(viewer).toHaveCount(0) }
  const read = async (from: ReturnType<typeof form.getByRole>) => { await from.click(); await expect(viewer).toContainText('trocar o botão'); await viewer.getByRole('button', { name: 'Fechar' }).click(); await expect(viewer).toHaveCount(0) }
  await look(form.getByRole('button', { name: 'Ver tela.png', exact: true }))
  await read(form.getByRole('button', { name: 'Ver notas.md', exact: true }))
  await expect(form.getByRole('textbox')).toHaveValue('Compare com a tela')
  // Recarregada a página, o arquivo é lido da máquina.
  await expect(form.getByRole('progressbar')).toHaveCount(0)
  await page.reload()
  await login(page, '#/s/casa/s-relay')
  await look(form.getByRole('button', { name: 'Ver tela.png', exact: true }))
  await read(form.getByRole('button', { name: 'Ver notas.md', exact: true }))
  await form.getByRole('button', { name: 'Enviar', exact: true }).click()
  const log = page.getByRole('log')
  await look(log.getByRole('button', { name: 'Ampliar: tela.png', exact: true }))
  await read(log.getByRole('button', { name: 'Ver notas.md', exact: true }))
})
