import { createServer, type Server } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { closeBrowser, ffmpeg, login, microphone, same, shot, speech } from './navegador'

interface Block { type: string; text?: string; source?: { media_type: string; data: string } }
/** No lugar da API da Anthropic: guarda o que o Claude Code mandaria ao modelo e responde contando o que recebeu. Nenhuma IA leu isto. */
let api: Server
const received: Block[][] = []
test.beforeAll(async () => {
  api = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => { body += chunk }).on('end', () => {
      if (!request.url?.startsWith('/v1/messages') || request.url.includes('count_tokens')) { response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}'); return }
      const data = JSON.parse(body) as { stream?: boolean; model: string; messages: { role: string; content: string | Block[] }[] }
      const content = data.messages.filter(message => message.role === 'user').flatMap(message => typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content)
      received.push(content)
      const text = 'Servidor de teste: ' + content.filter(block => block.type === 'image').length + ' imagens e ' + (JSON.stringify(content).match(/Transcrição de/g)?.length ?? 0) + ' transcrições.'
      const message = { id: 'msg_teste', type: 'message', role: 'assistant', model: data.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
      if (!data.stream) { response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [{ type: 'text', text }], stop_reason: 'end_turn' })); return }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const event of [{ type: 'message_start', message }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, { type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' }])
        response.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
      response.end()
    })
  })
  await new Promise<void>(resolve => api.listen(4877, '127.0.0.1', resolve))
})
test.afterAll(() => { api.close() })
test.afterEach(closeBrowser)

test('áudio gravado no compositor, áudio e vídeo anexados chegam ao Claude Code com a fala escrita e os quadros do vídeo', async () => {
  const folder = test.info().outputPath('midia'), { page, seconds } = await microphone('anexo')
  mkdirSync(folder, { recursive: true })
  // Um vídeo com uma tela legível e uma voz que a comenta.
  await page.setContent('<body style="margin:0;background:#0b1220;color:#fff;font:700 64px sans-serif;display:grid;place-content:center;height:100vh;text-align:center">Pagamento<br>TOTAL R$ 0,00</body>')
  const still = join(folder, 'tela.png'), video = join(folder, 'erro-pagamento.mp4'), audio = join(folder, 'comentario.mp3')
  await page.screenshot({ path: still })
  ffmpeg('-loop', '1', '-i', still, '-i', speech('video'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '10', '-c:a', 'aac', '-shortest', video)
  ffmpeg('-i', speech('comentario'), audio)

  await login(page, '#/nova')
  const dialog = page.getByRole('dialog', { name: 'Nova sessão' })
  await dialog.getByRole('button', { name: 'Anexar', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Gravar áudio' }).click()
  await expect(dialog.getByText('Gravando')).toBeVisible()
  await page.waitForTimeout(seconds * 1000 + 500)
  await dialog.getByRole('button', { name: 'Anexar', exact: true }).click()
  await dialog.getByLabel('Escolher arquivos').setInputFiles([audio, video])
  const attached = dialog.getByRole('list', { name: 'Anexos' })
  for (const name of [/gravacao-.*webm/, /comentario\.mp3/, /erro-pagamento\.mp4/]) await expect(attached.getByRole('listitem', { name })).toContainText(/KB/)
  await dialog.getByRole('textbox').fill('O que tem nestes arquivos?')
  await shot(page, 'anexos')
  await dialog.getByRole('button', { name: 'Iniciar conversa' }).click()
  await expect(page.getByRole('log')).toContainText('3 transcrições', { timeout: 150_000 })
  await shot(page, 'conversa-com-midia')

  const content = received.find(blocks => blocks.some(block => block.type === 'image'))!
  const text = content.map(block => block.text ?? '').join('\n'), frames = content.filter(block => block.type === 'image')
  const said = (name: RegExp) => new RegExp('Transcrição de “' + name.source + '”:\\n(.+)').exec(text)?.[1] ?? ''
  same(said(/gravacao-[^”]+/), 'anexo', 'cabecalho', 'azul', 'marina')
  same(said(/comentario\.mp3/), 'comentario', 'botao', 'merge')
  same(said(/erro-pagamento\.mp4/), 'video', 'erro', 'pagamento', 'zero')
  expect(frames.length).toBeGreaterThanOrEqual(4)
  expect(frames.every(frame => frame.source?.media_type === 'image/jpeg')).toBe(true)
  if (process.env.OTG_VOICE_SHOTS) {
    writeFileSync(join(process.env.OTG_VOICE_SHOTS, 'quadro-recebido.jpg'), Buffer.from(frames[0]!.source!.data, 'base64'))
    writeFileSync(join(process.env.OTG_VOICE_SHOTS, 'mensagem-ao-modelo.txt'), content.map(block => block.type === 'image' ? '[imagem ' + block.source!.media_type + ', ' + block.source!.data.length + ' letras em base64]' : block.text).join('\n---\n'))
  }
})
