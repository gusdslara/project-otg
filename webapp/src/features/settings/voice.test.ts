import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '@/lib/i18n'
import type { Inventory } from '@/lib/types'
import { commandVoice, transcriptionVoice } from './voice'

const ready = { ready: true, reason: null }
const pc = (settings: Inventory['settings'], capabilities: Partial<NonNullable<Inventory['capabilities']>> = {}) =>
  ({ settings, capabilities: { command: ready, transcription: ready, terminal: ready, images: ready, ...capabilities } })

describe('ajustes de voz mostram o que vale de verdade', () => {
  it('sem chave ou sem modelo, quem interpreta é o Claude desta máquina, não o provedor escolhido', () => {
    expect(commandVoice(pc({ voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: [] }))).toEqual({ value: 'claude', chooseClaude: false, hint: 'Quem interpreta os comandos agora é o Claude desta máquina. Para usar o Gemini, salve a chave dele em Integrações.' })
    expect(commandVoice(pc({ voiceKind: 'openai', configured: ['openaiKey'] })).hint).toBe('Quem interpreta os comandos agora é o Claude desta máquina. Para usar o OpenAI, informe o modelo abaixo.')
    expect(commandVoice(pc({ configured: [] }))).toEqual({ value: 'claude', chooseClaude: false, hint: 'Quem interpreta os comandos agora é o Claude desta máquina.' })
  })
  it('com chave e modelo, mostra o provedor e o modelo', () => {
    expect(commandVoice(pc({ voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['geminiKey'] }))).toEqual({ value: 'gemini', chooseClaude: false, hint: 'Quem interpreta os comandos é o Gemini, com o modelo gemini-flash-latest.' })
  })
  it('sem nada que interprete, mostra o motivo que o PC deu', () => {
    const reason = 'Instale o Claude Code nesta máquina ou salve uma chave do Gemini ou da OpenAI.'
    expect(commandVoice(pc({ voiceKind: 'gemini', configured: [] }, { command: { ready: false, reason } }))).toEqual({ value: 'gemini', chooseClaude: false, hint: reason })
  })
  it('o PC informa "off" sem escolha salva, mas dita com a chave que houver: aparece Automática, não Desligada', () => {
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['openaiKey'] }))).toMatchObject({ value: 'auto', auto: 'Automática (OpenAI)' })
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['geminiKey', 'openaiKey'] })).hint).toContain('O ditado usa a chave do Gemini salva nesta máquina.')
  })
  it('desligada de verdade (o PC não transcreve) continua Desligada; a escolha salva aparece como foi salva', () => {
    const off = { ready: false, reason: 'Salve uma chave do Gemini ou da OpenAI em Ajustes.' }
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['geminiKey'] }, { transcription: off })).value).toBe('off')
    expect(transcriptionVoice(pc({ transcription: 'gemini', configured: ['geminiKey'] })).value).toBe('gemini')
    expect(transcriptionVoice(pc({ transcription: 'openai', configured: [] }, { transcription: off }))).toMatchObject({ value: 'openai', hint: off.reason })
  })
})

describe('no idioma da tela', () => {
  afterEach(() => setLanguage('pt-BR', false))
  it('as frases de quem interpreta e de quem dita são traduzidas', async () => {
    await setLanguage('en', false)
    expect(commandVoice(pc({ voiceKind: 'gemini', configured: [] })).hint).toBe('Commands are now interpreted by Claude on this machine. To use Gemini, save its key under Integrations.')
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['openaiKey'] }))).toMatchObject({ auto: 'Automatic (OpenAI)', hint: 'Dictation uses the OpenAI key saved on this machine. Attached audio is only transcribed when you choose a service.' })
  })
})

describe('quando o PC diz o que vale (settings.effective), a tela mostra isso e não refaz a conta', () => {
  const chosen = { voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['geminiKey'] }
  it('comando: o provedor que o PC usa de verdade, mesmo quando a chave não está na lista (vem do ambiente do PC)', () => {
    expect(commandVoice(pc({ voiceKind: 'openai', voiceModel: 'gpt-mini', configured: [], effective: { command: 'openai' } }))).toEqual({ value: 'openai', chooseClaude: true, hint: 'Quem interpreta os comandos é o OpenAI, com o modelo gpt-mini.' })
  })
  it('comando: o PC responde claude apesar da escolha salva, e a tela não mostra o provedor escolhido', () => {
    expect(commandVoice(pc({ ...chosen, effective: { command: 'claude' } }))).toMatchObject({ value: 'claude', chooseClaude: true })
    expect(commandVoice(pc({ voiceKind: 'claude', configured: ['geminiKey'], effective: { command: 'claude' } }))).toEqual({ value: 'claude', chooseClaude: true, hint: 'Quem interpreta os comandos agora é o Claude desta máquina.' })
  })
  it('comando: null é ninguém, com o motivo que o PC deu', () => {
    const reason = 'Instale o Claude Code nesta máquina, ou salve uma chave e um modelo do Gemini ou da OpenAI.'
    expect(commandVoice(pc({ ...chosen, effective: { command: null } }, { command: { ready: false, reason } }))).toEqual({ value: 'gemini', chooseClaude: true, hint: reason })
  })
  it('ditado: Automática leva o nome de quem o PC usa, não o da primeira chave da lista', () => {
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['geminiKey', 'openaiKey'], effective: { transcription: null, dictation: 'openai' } }))).toMatchObject({ value: 'auto', auto: 'Automática (OpenAI)', hint: expect.stringContaining('O ditado usa a chave do OpenAI salva nesta máquina.') })
  })
  it('ditado: ninguém dita (null) aparece Desligada, mesmo com chave salva e a capacidade antiga dizendo pronta', () => {
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['geminiKey'], effective: { transcription: null, dictation: null } }))).toMatchObject({ value: 'off', auto: 'Automática (Gemini)' })
  })
  it('motor instalado no PC: Automática é ele, sem chave, e a escolha salva aparece como Nesta máquina', () => {
    const here = { local: true, transcription: 'local', dictation: 'local' }
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['openaiKey'], effective: here }))).toMatchObject({ value: 'auto', auto: 'Automática (nesta máquina)', local: true, hint: expect.stringContaining('o áudio não sai dela') })
    expect(transcriptionVoice(pc({ transcription: 'local', effective: here }))).toMatchObject({ value: 'local', hint: expect.stringContaining('o áudio não sai dela') })
    expect(transcriptionVoice(pc({ transcription: 'off', effective: { local: true, transcription: null, dictation: null } })).hint).toContain('Automática transcreve nesta máquina, sem chave.')
  })
  it('sem o motor, a tela diz como instalar; um PC antigo não oferece essa escolha', () => {
    expect(transcriptionVoice(pc({ transcription: 'off', effective: { local: false, transcription: null, dictation: null } }))).toMatchObject({ value: 'off', local: false, hint: expect.stringContaining('rode scripts/install-voice.sh') })
    const reason = 'Para falar sem chave, rode scripts/install-voice.sh na pasta do OTG desta máquina.'
    expect(transcriptionVoice(pc({ transcription: 'local', effective: { local: false, transcription: null, dictation: null } }, { transcription: { ready: false, reason } }))).toMatchObject({ value: 'local', local: false, hint: reason })
    expect(transcriptionVoice(pc({ transcription: 'off', configured: [] })).local).toBeUndefined()
  })
  it('transcrição escolhida que o PC não consegue usar diz isso em vez do texto de quando funciona', () => {
    expect(transcriptionVoice(pc({ transcription: 'gemini', configured: ['geminiKey'], effective: { transcription: 'gemini', dictation: 'gemini' } })).hint).toContain('Usada no microfone')
    expect(transcriptionVoice(pc({ transcription: 'gemini', configured: [], effective: { transcription: null, dictation: null } }))).toMatchObject({ value: 'gemini', hint: 'O Gemini foi escolhido, mas esta máquina não consegue transcrever com ele agora. Confira a chave em Integrações.' })
  })
})
