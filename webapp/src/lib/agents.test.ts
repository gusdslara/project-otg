import { describe, expect, it } from 'vitest'
import { agentChoice, cardAgents, initialAgent, modesFor, pcCapability, resolveAgents, voicePc } from './agents'
import type { Inventory } from './types'

const full = { ready: true, reason: null, modes: ['default', 'acceptEdits', 'plan', 'auto'], attachments: ['image', 'pdf'], questions: true, plan: true, cards: { coder: true, reviewer: true, reason: null } }
const inventory = (agents: unknown, extra: Partial<Inventory> = {}) => ({ machine: { id: 'casa', name: 'Casa' }, projects: [], sessions: [], pending: [], agents, ...extra }) as Inventory
const ids = (list: { id: string }[]) => list.map(item => item.id)

describe('capacidades informadas pelo PC', () => {
  const agents = resolveAgents(inventory({
    claude: { name: 'Claude Code', available: true, capabilities: full },
    antigravity: { name: 'Antigravity', available: true, capabilities: { ...full, modes: ['default', 'plan', 'inexistente'], attachments: ['image', 'zip'] } },
    codex: { name: 'Codex', available: true, capabilities: { ...full, modes: ['default', 'auto'], cards: { coder: false, reviewer: false, reason: 'O sandbox do Codex não funciona nesta máquina.' } } },
    novo: { name: 'Agente novo', available: true, capabilities: { ready: false, reason: 'Faça login no agente novo.', modes: [], attachments: [], questions: false, plan: false, cards: { coder: true, reviewer: true } } },
  }))
  const by = (id: string) => agents.find(agent => agent.id === id)!

  it('os modos são os que o agente informou, sem lista fixa no console', () => {
    expect(ids(modesFor(by('claude')))).toEqual(['default', 'acceptEdits', 'plan', 'auto'])
    expect(ids(modesFor(by('antigravity')))).toEqual(['default', 'plan'])
    // O Codex daqui informa "auto"; uma regra fixa por nome de agente não saberia disso.
    expect(ids(modesFor(by('codex')))).toEqual(['default', 'auto'])
    expect(by('antigravity').capabilities!.attachments).toEqual(['image'])
  })
  it('quem pode programar ou revisar um card vem do PC, e o que não pode aparece com o motivo', () => {
    expect(cardAgents(agents, 'coder').map(choice => [choice.agent.id, choice.enabled, choice.reason])).toEqual([
      ['claude', true, undefined], ['antigravity', true, undefined], ['codex', false, 'O sandbox do Codex não funciona nesta máquina.'], ['novo', false, 'Faça login no agente novo.'],
    ])
    const reviewer = resolveAgents(inventory({ codex: { available: true, capabilities: { ...full, cards: { coder: false, reviewer: true, reason: 'Só revisa.' } } } }))
    expect(cardAgents(reviewer, 'reviewer').find(choice => choice.agent.id === 'codex')).toMatchObject({ enabled: true })
    expect(cardAgents(reviewer, 'coder').find(choice => choice.agent.id === 'codex')).toMatchObject({ enabled: false, reason: 'Só revisa.' })
  })
  it('agente sem login fica desligado com o motivo e não é o escolhido de início', () => {
    expect(agentChoice(by('novo'))).toMatchObject({ enabled: false, reason: 'Faça login no agente novo.' })
    expect(initialAgent([by('novo'), by('codex')], 'novo')).toBe('codex')
  })
})

describe('PC antigo, que não informa capacidades', () => {
  const agents = resolveAgents(inventory({ claude: { available: true }, antigravity: { available: true }, codex: { available: false } }))
  it('vale a reserva: Antigravity sem automático e Codex fora dos cards', () => {
    expect(agents.every(agent => agent.capabilities === undefined)).toBe(true)
    expect(ids(modesFor(agents.find(agent => agent.id === 'antigravity')))).toEqual(['default', 'acceptEdits', 'plan'])
    expect(ids(modesFor('claude'))).toEqual(['default', 'acceptEdits', 'plan', 'auto'])
    expect(cardAgents(agents, 'coder').map(choice => [choice.agent.id, choice.enabled])).toEqual([['claude', true], ['antigravity', true], ['codex', false]])
    expect(agentChoice(agents.find(agent => agent.id === 'codex')!).reason).toBe('Não está instalado nesta máquina.')
  })
})

describe('PC que transcreve o ditado', () => {
  const pc = (id: string) => ({ id, name: id, prefix: '/pc/' + id, token: 't' })
  const able = (ready: boolean) => inventory({}, { capabilities: { command: { ready: true }, transcription: { ready, reason: ready ? null : 'Sem chave nesta máquina.' }, terminal: { ready: true }, images: { ready: true } } })
  const inventories: Record<string, Inventory> = { casa: able(true), notebook: able(false) }
  const of = (id: string) => inventories[id]
  it('usa o PC da conversa quando ele está ligado, mesmo sem transcrição, e mostra o motivo', () => {
    expect(voicePc([pc('casa'), pc('notebook')], of, 'notebook')).toEqual({ device: pc('notebook'), transcription: { ready: false, reason: 'Sem chave nesta máquina.' } })
  })
  it('sem PC preferido (ou com ele desligado), escolhe o primeiro ligado que transcreve', () => {
    expect(voicePc([pc('notebook'), pc('casa')], of).device?.id).toBe('casa')
    expect(voicePc([pc('notebook'), pc('casa')], of, 'termux').device?.id).toBe('casa')
    expect(voicePc([pc('notebook')], of)).toMatchObject({ device: { id: 'notebook' }, transcription: { ready: false } })
  })
  it('sem nenhum PC ligado não há quem transcreva', () => {
    expect(voicePc([], of)).toEqual({ device: undefined, transcription: { ready: false, reason: 'Máquina sem conexão.' } })
  })
})

describe('capacidades do PC', () => {
  it('usa o que o PC informou, com o motivo', () => {
    const pc = inventory({}, { capabilities: { command: { ready: true }, transcription: { ready: false, reason: 'Sem chave do Gemini.' }, terminal: { ready: false, reason: 'tmux não instalado.' }, images: { ready: true } } })
    expect(pcCapability(pc, 'transcription')).toEqual({ ready: false, reason: 'Sem chave do Gemini.' })
    expect(pcCapability(pc, 'command').ready).toBe(true)
  })
  it('PC antigo: só a transcrição dá para saber, pelo ajuste; PC desligado não oferece nada', () => {
    expect(pcCapability(inventory({}, { settings: { transcription: 'off' } }), 'transcription').ready).toBe(false)
    expect(pcCapability(inventory({}, { settings: { transcription: 'gemini' } }), 'transcription').ready).toBe(true)
    expect(pcCapability(inventory({}), 'terminal').ready).toBe(true)
    expect(pcCapability(undefined, 'terminal')).toEqual({ ready: false, reason: 'Máquina sem conexão.' })
  })
})
