import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Data } from '../src/common.ts'
import { hear } from '../src/uploads.ts'
import { createTalk } from '../src/talk.ts'
import { transcribeHere } from '../src/voice.ts'
import { hostApp, until } from './host-app.ts'

/** Pretends to be the engine: whatever is louder than a whisper is speech, and each stretch it decodes gives the next line of "falas". */
const engine = `const fs = require('node:fs'), path = require('node:path')
const note = line => fs.appendFileSync(path.join(__dirname, 'uso'), line + '\\n')
exports.readWave = file => {
  const bytes = fs.readFileSync(file), at = bytes.indexOf('data') + 8
  return { sampleRate: bytes.readUInt32LE(24), samples: Float32Array.from({ length: (bytes.length - at) >> 1 }, (_, i) => bytes.readInt16LE(at + 2 * i) / 32768) }
}
exports.Vad = class {
  found = []; at = 0; open = null
  close() { if (this.open !== null) this.found.push({ start: this.open, samples: { length: this.at - this.open } }); this.open = null }
  acceptWaveform(samples) { const loud = samples.some(value => Math.abs(value) > 0.05); if (loud) this.open ??= this.at; else this.close(); this.at += samples.length }
  flush() { this.close() }
  isEmpty() { return !this.found.length }
  front() { return this.found[0] }
  pop() { this.found.shift() }
}
exports.OfflineRecognizer = class {
  constructor() { note('modelo' + (Object.keys(process.env).some(key => key.startsWith('OTG_') || key === 'HOME') ? ' com o ambiente do OTG' : '')); if (fs.existsSync(path.join(__dirname, 'quebra'))) process.exit(9) }
  createStream(names) { return { names, acceptWaveform({ samples }) { this.seconds = samples.length / 16000 } } }
  decode(stream) { note('fala ' + stream.seconds.toFixed(1) + (stream.names.includes('Kanban') ? ' com nomes' : '')) }
  getResult() { const lines = fs.readFileSync(path.join(__dirname, 'falas'), 'utf8').split('\\n'), used = fs.readFileSync(path.join(__dirname, 'uso'), 'utf8').match(/^fala/gm).length; return { text: lines[(used - 1) % lines.length] } }
}
exports.GenerationConfig = class { constructor(config) { Object.assign(this, config) } }
exports.OfflineTts = class {
  constructor() { note('voz') }
  generate({ text, generationConfig: { sid, extra } }) { note('diz ' + extra.lang + ' ' + sid + ' ' + text); if (text.includes('quebra')) process.exit(9); return { samples: Float32Array.from({ length: 24000 }, (_, i) => Math.sin(i / 9) / 4), sampleRate: 24000 } }
}
exports.writeWave = (file, { samples, sampleRate }) => {
  const head = Buffer.alloc(44)
  head.write('RIFF'); head.writeUInt32LE(36 + samples.length * 2, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(sampleRate, 24); head.writeUInt32LE(sampleRate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(samples.length * 2, 40)
  fs.writeFileSync(file, Buffer.concat([head, Buffer.from(Int16Array.from(samples, value => value * 32767).buffer)]))
}`

function install(home: string, ...lines: string[]) {
  const root = join(home, '.local/share/otg-voz'), motor = join(root, 'motor/node_modules/sherpa-onnx-node')
  mkdirSync(motor, { recursive: true })
  writeFileSync(join(motor, 'index.js'), engine)
  writeFileSync(join(motor, 'falas'), lines.join('\n'))
  writeFileSync(join(motor, 'uso'), '')
  writeFileSync(join(root, 'pronto'), '')
  return { root, motor, used: () => readFileSync(join(motor, 'uso'), 'utf8').trim().split('\n').filter(Boolean) }
}

/** A WAV with sound (true) or silence (false) for each number of seconds. */
function wave(...parts: [boolean, number][]): Buffer {
  const samples = parts.flatMap(([loud, seconds]) => Array.from({ length: seconds * 16_000 }, (_, i) => loud ? Math.round(9000 * Math.sin(i / 5)) : 0))
  const head = Buffer.alloc(44)
  head.write('RIFF'); head.writeUInt32LE(36 + samples.length * 2, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
  head.writeUInt32LE(16_000, 24); head.writeUInt32LE(32_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(samples.length * 2, 40)
  return Buffer.concat([head, Buffer.from(Int16Array.from(samples).buffer)])
}

async function send(a: ReturnType<typeof hostApp>, bytes: Buffer, name = 'fala.wav', mime = 'audio/wav'): Promise<string> {
  const { id } = (await a.call('POST', 'uploads', { name, size: bytes.length, mime })).body
  await a.call('POST', `uploads/${id}/part`, { index: 0, data: bytes.toString('base64') })
  assert.equal((await a.call('POST', `uploads/${id}/complete`)).status, 200)
  return id
}

test('com o motor instalado, a fala vira texto neste PC sem chave, e desligar continua desligando tudo', async () => {
  const a = hostApp()
  try {
    const look = async () => { const { settings, capabilities } = (await a.call('GET', 'inventory')).body; return { ...settings.effective, ...capabilities.transcription } }
    const set = async (value: string) => assert.equal((await a.call('POST', 'settings', { key: 'transcription', value })).status, 200)
    const before = await look()
    assert.deepEqual([before.dictation, before.transcription, before.ready], [null, null, false])
    assert.match(before.reason, /scripts\/install-voice\.sh/)

    const voice = install(a.path, 'Crie uma branche nova.')
    assert.deepEqual(await look(), { local: true, dictation: 'local', transcription: 'local', command: 'claude', speech: null, ready: true, reason: null })
    const upload = await send(a, wave([true, 1]))
    const heard = await a.call('POST', 'transcribe', { upload })
    assert.deepEqual([heard.status, heard.body], [200, { text: 'Crie uma branch nova.' }])

    // A saved key does not send the voice out while this machine can do it, and the owner may still choose who does.
    await a.call('POST', 'settings', { key: 'openaiKey', value: 'chave-de-teste' })
    assert.equal((await look()).dictation, 'local')
    await set('openai')
    assert.deepEqual([(await look()).dictation, (await look()).transcription], ['openai', 'openai'])
    await set('off')
    const off = await look()
    assert.deepEqual([off.dictation, off.transcription, off.ready], [null, null, false])
    assert.match(off.reason, /desligada/)
    assert.deepEqual([(await a.call('POST', 'transcribe', { upload })).status, voice.used().length], [503, 2])

    // Chosen, but no longer installed: nobody else takes its place.
    await set('local')
    assert.equal((await look()).dictation, 'local')
    rmSync(join(voice.root, 'pronto'))
    assert.deepEqual([(await look()).dictation, (await look()).transcription], [null, null])
    const missing = await a.call('POST', 'transcribe', { upload })
    assert.deepEqual([missing.status, missing.body.setup], [503, true])
    assert.match(missing.body.error, /install-voice\.sh/)
  } finally { a.close() }
})

test('silêncio não vira texto nem abre o modelo, e um motor quebrado diz o que fazer', async () => {
  const a = hostApp()
  try {
    const voice = install(a.path, 'Texto inventado')
    assert.deepEqual((await a.call('POST', 'transcribe', { upload: await send(a, wave([false, 2])) })).body, { text: '' })
    assert.deepEqual(voice.used(), [])
    writeFileSync(join(voice.motor, 'quebra'), '')
    const broken = await a.call('POST', 'transcribe', { upload: await send(a, wave([true, 1])) })
    assert.equal(broken.status, 503)
    assert.match(broken.body.error, /install-voice\.sh/)
    assert.equal((await a.call('POST', 'transcribe', { upload: await send(a, Buffer.from('não é áudio')) })).status, 422)
  } finally { a.close() }
})

test('o mesmo pedido repetido pelo relay espera a transcrição em andamento em vez de começar outra', async () => {
  const a = hostApp()
  try {
    const voice = install(a.path, 'uma vez só')
    const upload = await send(a, wave([true, 1])), requestId = randomUUID()
    const answers = await Promise.all([1, 2].map(() => a.call('POST', 'transcribe', { upload }, { requestId })))
    assert.deepEqual(answers.map(answer => answer.body), [{ text: 'uma vez só' }, { text: 'uma vez só' }])
    assert.equal((await a.call('POST', 'transcribe', { upload }, { requestId })).body.text, 'uma vez só')
    assert.equal(voice.used().filter(line => line.startsWith('fala')).length, 1)
  } finally { a.close() }
})

test('gravação longa é cortada nas pausas em trechos de até 30 s, na ordem, com os nomes técnicos à vista do modelo', async () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-voz-')), saved = process.env.OTG_VOICE_DIR
  try {
    const voice = install(home, 'Abra um pool request.', 'O comitê aprovou o comit das branches e das branche.')
    process.env.OTG_VOICE_DIR = voice.root
    const path = join(home, 'longa.wav')
    writeFileSync(path, wave([true, 12], [false, 2], [true, 12], [false, 2], [true, 10]))
    assert.equal(await transcribeHere({ path }), 'Abra um pull request. O comitê aprovou o commit das branches e das branch.')
    // 12 + 2 + 12 s together, then 10 s, each with 0.4 s of room on both sides.
    assert.deepEqual(voice.used().map(line => line.replace(/\d+\.\d/, value => String(Math.round(Number(value))))), ['modelo', 'fala 27 com nomes', 'fala 11 com nomes'])
    assert.equal(existsSync(path + '.fala.wav'), false)
  } finally {
    if (saved === undefined) delete process.env.OTG_VOICE_DIR; else process.env.OTG_VOICE_DIR = saved
    rmSync(home, { recursive: true, force: true })
  }
})

test('áudio de mais de meia hora é recusado, sem abrir o motor e sem deixar arquivo', async () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-voz-')), saved = process.env.OTG_VOICE_DIR
  try {
    const voice = install(home, 'nada')
    process.env.OTG_VOICE_DIR = voice.root
    const path = join(home, 'enorme.wav')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '1810', '-c:a', 'pcm_u8', path])
    await assert.rejects(transcribeHere({ path }), { status: 413 })
    assert.deepEqual([voice.used(), existsSync(path + '.fala.wav')], [[], false])
  } finally {
    if (saved === undefined) delete process.env.OTG_VOICE_DIR; else process.env.OTG_VOICE_DIR = saved
    rmSync(home, { recursive: true, force: true })
  }
})

test('vídeo sem trilha de som é silêncio, não falha: o motor nem abre', async () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-voz-')), saved = process.env.OTG_VOICE_DIR
  try {
    const voice = install(home, 'Texto inventado')
    process.env.OTG_VOICE_DIR = voice.root
    const path = join(home, 'tela.mp4')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-pix_fmt', 'yuv420p', path])
    assert.equal(await transcribeHere({ path }), '')
    assert.deepEqual([voice.used(), existsSync(path + '.fala.wav')], [[], false])
    // O que não é áudio nem vídeo continua sendo erro.
    writeFileSync(path, 'não é vídeo')
    await assert.rejects(transcribeHere({ path }))
  } finally {
    if (saved === undefined) delete process.env.OTG_VOICE_DIR; else process.env.OTG_VOICE_DIR = saved
    rmSync(home, { recursive: true, force: true })
  }
})

test('a IA recebe a transcrição do áudio e do vídeo, e sabe quando ninguém falou', async () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-midia-'))
  try {
    const item = (name: string, kind: any) => { writeFileSync(join(path, name), 'x'); return { id: name, name, kind, mime: kind + '/x', size: 1, path: join(path, name) } }
    const { note: text } = await hear([item('nota.mp3', 'audio'), item('vazio.mp3', 'audio'), item('tela.mp4', 'video')], async ({ name }) => name === 'vazio.mp3' ? '' : 'fala de ' + name)
    assert.match(text, /Transcrição de “nota.mp3”:\nfala de nota.mp3/)
    assert.match(text, /Nenhuma fala foi ouvida em “vazio.mp3”/)
    assert.match(text, /Transcrição de “tela.mp4”:\nfala de tela.mp4/)
  } finally { rmSync(path, { recursive: true, force: true }) }
})

test('o instalador da voz confere o SHA-256, só libera o motor inteiro e pode rodar de novo', { skip: process.platform !== 'linux' || process.arch !== 'x64' }, () => {
  const path = mkdtempSync(join(tmpdir(), 'otg-instala-'))
  try {
    const origin = join(path, 'origem'), dir = join(path, 'voz'), list = join(path, 'lista.txt')
    mkdirSync(join(origin, 'package'), { recursive: true })
    writeFileSync(join(origin, 'package/index.js'), engine)
    writeFileSync(join(origin, 'package/uso'), '')
    execFileSync('tar', ['-czf', join(origin, 'motor.tgz'), '-C', origin, 'package'])
    writeFileSync(join(origin, 'modelo.onnx'), 'modelo certo')
    const hash = (name: string) => createHash('sha256').update(readFileSync(join(origin, name))).digest('hex')
    const lines = [`# comentário`, `${hash('motor.tgz')} motor/node_modules/sherpa-onnx-node file://${origin}/motor.tgz`, `${hash('modelo.onnx')} modelo/modelo.onnx file://${origin}/modelo.onnx`]
    writeFileSync(list, lines.join('\n') + '\n')
    const run = () => spawnSync('bash', [new URL('../scripts/install-voice.sh', import.meta.url).pathname], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: path, OTG_VOICE_DIR: dir, OTG_VOICE_FILES: list } })

    writeFileSync(join(origin, 'modelo.onnx'), 'modelo trocado')
    const refused = run()
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /não confere com o SHA-256/)
    assert.deepEqual([existsSync(join(dir, 'pronto')), existsSync(join(dir, 'modelo/modelo.onnx'))], [false, false])

    writeFileSync(join(origin, 'modelo.onnx'), 'modelo certo')
    const first = run()
    assert.equal(first.status, 0, first.stderr)
    assert.ok(existsSync(join(dir, 'pronto')))
    // Everything is right: nothing is downloaded, not even with the origin gone.
    rmSync(join(origin, 'modelo.onnx')); rmSync(join(origin, 'motor.tgz'))
    const again = run()
    assert.equal(again.status, 0, again.stderr)
    assert.doesNotMatch(again.stdout, /Baixando/)
    // A damaged file is noticed, and the engine stays off while it is not replaced.
    writeFileSync(join(dir, 'modelo/modelo.onnx'), 'estragado')
    assert.equal(run().status, 1)
    assert.equal(existsSync(join(dir, 'pronto')), false)
  } finally { rmSync(path, { recursive: true, force: true }) }
})

const pcm = (...parts: [boolean, number][]) => wave(...parts).subarray(44).toString('base64')
const folders = () => readdirSync(tmpdir()).filter(name => name.startsWith('otg-conversa-')).length

test('conversa falada: um motor só ouve e fala, frase por frase, e nada do que foi dito fica no disco', async () => {
  const a = hostApp()
  try {
    const kept = folders(), speak = (body: Data) => a.call('POST', 'voice', body)
    const none = await speak({ action: 'open' })
    assert.deepEqual([none.status, none.body.setup], [503, true])
    const voice = install(a.path, 'Rode os testes', 'no comit novo')
    // Instalada antes de a máquina saber falar: ouve, e diz o que falta para responder em voz.
    assert.equal((await a.call('GET', 'inventory')).body.settings.effective.speech, null)
    const mute = await speak({ action: 'say', text: 'Pronto.' })
    assert.deepEqual([mute.status, mute.body.setup], [503, true])
    mkdirSync(join(voice.root, 'voz')); writeFileSync(join(voice.root, 'voz/voice.bin'), '')
    assert.equal((await a.call('GET', 'inventory')).body.settings.effective.speech, 'local')

    assert.equal((await speak({ action: 'open' })).status, 200)
    assert.deepEqual((await speak({ action: 'hear', audio: pcm([true, 1]) })).body, { text: 'Rode os testes' })
    assert.deepEqual((await speak({ action: 'hear', audio: pcm([true, 1]) })).body, { text: 'no commit novo' })
    assert.deepEqual((await speak({ action: 'hear', audio: pcm([false, 1]) })).body, { text: '' })
    const said = await speak({ action: 'say', text: 'Tudo certo.', lang: 'es', voice: 4 })
    assert.equal(said.body.mime, 'audio/mpeg')
    const mp3 = join(a.path, 'dito.mp3')
    writeFileSync(mp3, Buffer.from(said.body.audio, 'base64'))
    assert.ok(Math.abs(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3])) - 1) < 0.15)
    // Idioma e voz que não existem não chegam ao motor.
    await speak({ action: 'say', text: 'Fim', lang: 'xx', voice: 99 })
    // Os modelos abrem uma vez só, por mais frases que venham.
    assert.deepEqual(voice.used(), ['modelo', 'voz', 'fala 1.8 com nomes', 'fala 1.8 com nomes', 'diz es 4 Tudo certo.', 'diz pt 0 Fim'])

    for (const [body, status] of [[{ action: 'hear' }, 400], [{ action: 'hear', audio: 'AAAA' }, 400], [{ action: 'hear', audio: Buffer.alloc(31 * 32_000).toString('base64') }, 413], [{ action: 'say', text: '...' }, 400], [{ action: 'say', text: 'a'.repeat(601) }, 400], [{ action: 'cantar' }, 400]] as const) assert.equal((await speak(body)).status, status, JSON.stringify(body).slice(0, 40))
    // Um motor que morre no meio é um erro claro, e a frase seguinte abre outro.
    assert.equal((await speak({ action: 'say', text: 'quebra' })).status, 503)
    assert.equal((await speak({ action: 'say', text: 'De volta' })).status, 200)
    assert.equal(folders(), kept)
  } finally { a.close() }
})

test('conversa falada: o motor fecha sozinho quando ninguém fala mais, e abre de novo na fala seguinte', async () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-voz-')), saved = process.env.OTG_VOICE_DIR
  const voice = install(home, 'oi'), talk = createTalk({ idle: 60 }), sound = join(home, 'oi.wav')
  try {
    process.env.OTG_VOICE_DIR = voice.root
    writeFileSync(sound, wave([true, 1]))
    const opened = () => voice.used().filter(line => line === 'modelo').length
    assert.equal(await talk.hear(sound), 'oi')
    assert.equal(opened(), 1)
    await until(async () => { await new Promise(done => setTimeout(done, 200)); await talk.hear(sound); return opened() > 1 })
  } finally {
    talk.close()
    if (saved === undefined) delete process.env.OTG_VOICE_DIR; else process.env.OTG_VOICE_DIR = saved
    rmSync(home, { recursive: true, force: true })
  }
})
