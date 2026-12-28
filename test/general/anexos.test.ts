import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { Data } from '../../src/common.ts'
import { claudeContent, codexContent, hear, localMedia, videoFrames, type LocalAttachment } from '../../src/uploads.ts'
import { hostApp, until } from '../host-app.ts'

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true } catch { return false } })()
const skip = hasFfmpeg ? false : 'sem ffmpeg'
const make = (path: string, ...input: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...input, path])
const video = (path: string) => make(path, '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '2', '-pix_fmt', 'yuv420p')
const sound = (path: string) => make(path, '-f', 'lavfi', '-i', 'sine', '-t', '1')

async function send(a: ReturnType<typeof hostApp>, name: string, mime: string, bytes: Buffer): Promise<string> {
  const { id } = (await a.call('POST', 'uploads', { name, size: bytes.length, mime })).body
  await a.call('POST', `uploads/${id}/part`, { index: 0, data: bytes.toString('base64') })
  assert.equal((await a.call('POST', `uploads/${id}/complete`)).status, 200)
  return id
}

test('vídeo que aponta para a rede ou para outro arquivo não faz o ffmpeg sair dele', { skip }, async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-midia-'))
  let calls = 0
  const server = createServer(socket => { calls++; socket.end('HTTP/1.1 404 Not Found\r\n\r\n') })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }, url = 'http://127.0.0.1:' + port + '/a.ts'
  try {
    video(join(path, 'alvo.mp4'))
    const traps: Record<string, string> = {
      'hls.mp4': '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n' + url + '\n#EXT-X-ENDLIST\n',
      'hls.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n' + url + '\n#EXT-X-ENDLIST\n',
      'concat.mp4': "ffconcat version 1.0\nfile '" + url + "'\n",
      // Outro arquivo da máquina também não: só o que a pessoa mandou.
      'vizinho.mp4': 'ffconcat version 1.0\nfile alvo.mp4\n',
      'local.m3u8': '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nalvo.mp4\n#EXT-X-ENDLIST\n',
      'dash.mpd': '<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT2S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"><BaseURL>' + url + '</BaseURL></Representation></AdaptationSet></Period></MPD>',
    }
    let heard = 0
    for (const [name, text] of Object.entries(traps)) {
      const file = join(path, name)
      writeFileSync(file, text)
      await assert.rejects(videoFrames(file), name)
      await assert.rejects(localMedia(file), name)
      const { frames } = await hear([{ id: name, name, mime: 'video/mp4', size: 1, kind: 'video', path: file }], async item => { await localMedia(item.path); heard++; return 'não' })
      assert.deepEqual(frames.get(name), [], name)
    }
    await wait(50)
    assert.deepEqual([calls, heard], [0, 0])
    assert.equal(await localMedia(join(path, 'alvo.mp4')), 2)
    assert.ok((await videoFrames(join(path, 'alvo.mp4'))).length >= 7)
  } finally { server.close(); rmSync(path, { recursive: true, force: true }) }
})

test('a transcrição também recusa o arquivo que aponta para a rede, antes de abrir o motor de voz', { skip }, async () => {
  const a = hostApp({ before: path => { mkdirSync(join(path, '.local/share/otg-voz'), { recursive: true }); writeFileSync(join(path, '.local/share/otg-voz/pronto'), '') } })
  let calls = 0
  const server = createServer(socket => { calls++; socket.destroy() })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  try {
    const { port } = server.address() as { port: number }
    const upload = await send(a, 'fala.mp3', 'audio/mpeg', Buffer.from('#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://127.0.0.1:' + port + '/a.ts\n#EXT-X-ENDLIST\n'))
    const answer = await a.call('POST', 'transcribe', { upload })
    assert.deepEqual([answer.status, answer.body.error, calls], [422, 'Não foi possível transcrever este áudio.', 0])
  } finally { server.close(); a.close() }
})

test('imagem, áudio, vídeo, PDF e arquivo chegam a cada agente na forma que ele lê', { skip }, async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-anexo-'))
  try {
    video(join(path, 'v.mp4')); sound(join(path, 'a.wav')); make(join(path, 'i.png'), '-f', 'lavfi', '-i', 'testsrc=size=64x64', '-frames:v', '1')
    writeFileSync(join(path, 'd.pdf'), '%PDF-1.4'); writeFileSync(join(path, 'f.csv'), 'a,b')
    const item = (file: string, mime: string, kind: LocalAttachment['kind']): LocalAttachment => ({ id: file, name: file, mime, kind, size: readFileSync(join(path, file)).length, path: join(path, file) })
    const items = [item('i.png', 'image/png', 'image'), item('v.mp4', 'video/mp4', 'video'), item('a.wav', 'audio/wav', 'audio'), item('d.pdf', 'application/pdf', 'pdf'), item('f.csv', 'text/csv', 'file')]
    const heard = await hear(items, async ({ name }) => 'fala de ' + name)
    const claude = claudeContent('veja', items, heard) as Data[], codex = codexContent('veja', items, heard)
    assert.deepEqual([claude.filter(block => block.type === 'image').length, claude.filter(block => block.type === 'document').length], [1 + heard.frames.get('v.mp4')!.length, 1])
    assert.deepEqual([codex.filter(block => block.type === 'localImage').length, codex.filter(block => block.type === 'image').length], [1, heard.frames.get('v.mp4')!.length])
    for (const text of [claude.at(-1)!.text, codex.at(-1)!.text]) for (const { name } of items) assert.ok(text.includes(join(path, name)), name)
    for (const text of [claude.at(-1)!.text, codex.at(-1)!.text]) assert.match(text, /fala de v\.mp4[\s\S]*fala de a\.wav/)
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('os anexos entram também em uma conversa geral, e só quem mandou os usa', { skip }, async () => {
  const a = hostApp()
  try {
    make(join(a.path, 'i.png'), '-f', 'lavfi', '-i', 'testsrc=size=64x64', '-frames:v', '1'); video(join(a.path, 'v.mp4'))
    const attachments = [await send(a, 'erro.png', 'image/png', readFileSync(join(a.path, 'i.png'))), await send(a, 'tela.mp4', 'video/mp4', readFileSync(join(a.path, 'v.mp4'))), await send(a, 'log.txt', 'text/plain', Buffer.from('linha'))]
    const { status, body } = await a.call('POST', 'start', { kind: 'general', agent: 'antigravity', text: 'olhe os anexos', attachments })
    assert.equal(status, 201)
    const said = await until(() => a.prompts()[0])
    for (const name of ['erro.png', 'tela.mp4', 'log.txt', 'quadros de “tela.mp4”']) assert.ok(said.includes(name), name)
    await a.line(body.session.id, 'done')
    assert.deepEqual((await a.call('GET', 'sessions/' + body.session.id, undefined, { query: { full: '1' } })).body.messages[0].attachments.map((item: Data) => item.kind), ['image', 'video', 'file'])
  } finally { a.close() }
})

test('o nome do anexo não quebra a linha nem inverte a leitura, e o emoji composto fica inteiro', async () => {
  const a = hostApp()
  try {
    const at = String.fromCodePoint, family = at(0x1f468) + at(0x200d) + at(0x1f469)
    const open = async (name: string) => (await a.call('POST', 'uploads', { name, size: 2, mime: 'text/plain' })).body.id as string
    const name = async (text: string) => (await a.call('GET', 'uploads/' + await open(text))).body.name
    // Separador de linha, de parágrafo, inversão da direção, isolamento, espaço de largura zero e controle.
    for (const code of [0x2028, 0x2029, 0x202e, 0x2066, 0x200b, 0x85, 0x0a]) assert.equal(await name('foto' + at(code) + 'gnp.exe'), 'foto_gnp.exe', code.toString(16))
    assert.equal(await name('Relatório ' + family + ' ação.pdf'), 'Relatório ' + family + ' ação.pdf')
    assert.equal(await name('../../etc/passwd'), '.._.._etc_passwd')
  } finally { a.close() }
})
