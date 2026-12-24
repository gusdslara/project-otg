import { expect, it } from 'vitest'
import type { AgentInfo } from '@/lib/types'
import { capabilityNote } from './capabilities'

const agent = (capabilities?: AgentInfo['capabilities']): AgentInfo => ({ id: 'codex', name: 'Codex', available: true, version: '', models: [], defaultModel: '', efforts: [], defaultEffort: '', commands: [], capabilities })
const ready = { ready: true, modes: ['default' as const], attachments: ['image' as const, 'pdf' as const, 'file' as const], questions: true, plan: true, cards: { coder: true, reviewer: true } }

it('diz o que o agente faz neste PC', () => {
  expect(capabilityNote(agent(ready))).toBe('Codex neste PC: recebe imagem, PDF e arquivo · faz perguntas · planeja antes de mexer · programa e revisa cards.')
})
it('diz o que ele não faz, com o motivo que o PC deu', () => {
  expect(capabilityNote(agent({ ...ready, attachments: [], questions: false, plan: false, cards: { coder: false, reviewer: false, reason: 'Ainda não disponível em cards.' } })))
    .toBe('Codex neste PC: não recebe anexos · não faz perguntas por aqui · sem modo de plano · não trabalha em cards (Ainda não disponível em cards).')
})
it('agente desligado mostra só o motivo', () => {
  expect(capabilityNote(agent({ ...ready, ready: false, reason: 'Faça login no Codex neste PC.' }))).toBe('Codex neste PC: Faça login no Codex neste PC.')
})
it('PC antigo, que não informa, não ganha frase inventada', () => {
  expect(capabilityNote(agent())).toBeUndefined()
  expect(capabilityNote(undefined)).toBeUndefined()
})
