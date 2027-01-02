import { expect, it } from 'vitest'
import type { AgentInfo, Inventory } from '@/lib/types'
import { acceptsOf, capabilityNote } from './capabilities'

const agent = (capabilities?: AgentInfo['capabilities']): AgentInfo => ({ id: 'codex', name: 'Codex', available: true, version: '', models: [], defaultModel: '', efforts: [], defaultEffort: '', listing: { from: 'agent', asking: false, at: null, error: null }, commands: [], capabilities })
const ready = { ready: true, modes: ['default' as const], attachments: ['image' as const, 'pdf' as const, 'file' as const], questions: true, plan: true, cards: { coder: true, reviewer: true } }

it('diz o que o agente faz nesta máquina', () => {
  expect(capabilityNote(agent(ready))).toBe('Codex nesta máquina: recebe imagem, PDF e arquivo · faz perguntas · planeja antes de mexer · programa e revisa cards.')
})
it('diz o que ele não faz, com o motivo que a máquina deu', () => {
  expect(capabilityNote(agent({ ...ready, attachments: [], questions: false, plan: false, cards: { coder: false, reviewer: false, reason: 'Ainda não disponível em cards.' } })))
    .toBe('Codex nesta máquina: não recebe anexos · não faz perguntas por aqui · sem modo de plano · não trabalha em cards (Ainda não disponível em cards).')
})
it('agente desligado mostra só o motivo', () => {
  expect(capabilityNote(agent({ ...ready, ready: false, reason: 'Faça login no Codex nesta máquina.' }))).toBe('Codex nesta máquina: Faça login no Codex nesta máquina.')
})
it('máquina antiga, que não informa, não ganha frase inventada', () => {
  expect(capabilityNote(agent())).toBeUndefined()
  expect(capabilityNote(undefined)).toBeUndefined()
})
it('vídeo e som: diz o que chega ao Claude, conforme o que a máquina consegue', () => {
  const claude = { ...agent(ready), id: 'claude', name: 'Claude Code' }
  const machine = (transcription: string | null | undefined, images = true) => ({ settings: { effective: { transcription } }, capabilities: { images: { ready: images, reason: null } } as Inventory['capabilities'] })
  expect(acceptsOf(claude, machine('local'))).toMatchObject({ kinds: ready.attachments, video: 'Claude recebe até 8 quadros e a fala por escrito.', audio: 'Claude recebe a fala por escrito.' })
  expect(acceptsOf(claude, machine(null))?.video).toBe('Claude recebe até 8 quadros, sem a fala: esta máquina não transcreve áudio.')
  expect(acceptsOf(claude, machine(null, false))?.video).toContain('falta o ffmpeg')
  // Sem saber, não promete; e outro agente recebe o arquivo do jeito dele.
  expect(acceptsOf(claude, machine(undefined))?.video).toBeUndefined()
  expect(acceptsOf(agent(ready), machine('local'))).toEqual({ agent: 'Codex', kinds: ready.attachments })
  expect(acceptsOf(agent(), machine('local'))).toBeUndefined()
})
