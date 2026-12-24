import { describe, expect, it } from 'vitest'
import type { Inventory } from '@/lib/types'
import { commandVoice, transcriptionVoice } from './voice'

const ready = { ready: true, reason: null }
const pc = (settings: Inventory['settings'], capabilities: Partial<NonNullable<Inventory['capabilities']>> = {}) =>
  ({ settings, capabilities: { command: ready, transcription: ready, terminal: ready, images: ready, ...capabilities } })

describe('ajustes de voz mostram o que vale de verdade', () => {
  it('sem chave ou sem modelo, quem interpreta é o Claude deste PC, não o provedor escolhido', () => {
    expect(commandVoice(pc({ voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: [] }))).toEqual({ value: 'claude', hint: 'Quem interpreta os comandos agora é o Claude deste PC. Para usar o Gemini, salve a chave dele em Integrações.' })
    expect(commandVoice(pc({ voiceKind: 'openai', configured: ['openaiKey'] })).hint).toBe('Quem interpreta os comandos agora é o Claude deste PC. Para usar o OpenAI, informe o modelo abaixo.')
    expect(commandVoice(pc({ configured: [] }))).toEqual({ value: 'claude', hint: 'Quem interpreta os comandos agora é o Claude deste PC.' })
  })
  it('com chave e modelo, mostra o provedor e o modelo', () => {
    expect(commandVoice(pc({ voiceKind: 'gemini', voiceModel: 'gemini-flash-latest', configured: ['geminiKey'] }))).toEqual({ value: 'gemini', hint: 'Quem interpreta os comandos é o Gemini, com o modelo gemini-flash-latest.' })
  })
  it('sem nada que interprete, mostra o motivo que o PC deu', () => {
    const reason = 'Instale o Claude Code neste PC ou salve uma chave do Gemini ou da OpenAI.'
    expect(commandVoice(pc({ voiceKind: 'gemini', configured: [] }, { command: { ready: false, reason } }))).toEqual({ value: 'gemini', hint: reason })
  })
  it('o PC informa "off" sem escolha salva, mas dita com a chave que houver: aparece Automática, não Desligada', () => {
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['openaiKey'] }))).toMatchObject({ value: 'auto', auto: 'Automática (OpenAI)' })
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['geminiKey', 'openaiKey'] })).hint).toContain('O ditado usa a chave do Gemini salva neste PC.')
  })
  it('desligada de verdade (o PC não transcreve) continua Desligada; a escolha salva aparece como foi salva', () => {
    const off = { ready: false, reason: 'Salve uma chave do Gemini ou da OpenAI em Ajustes.' }
    expect(transcriptionVoice(pc({ transcription: 'off', configured: ['geminiKey'] }, { transcription: off })).value).toBe('off')
    expect(transcriptionVoice(pc({ transcription: 'gemini', configured: ['geminiKey'] })).value).toBe('gemini')
    expect(transcriptionVoice(pc({ transcription: 'openai', configured: [] }, { transcription: off }))).toMatchObject({ value: 'openai', hint: off.reason })
  })
})
