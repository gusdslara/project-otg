import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { session } from '@/test/helpers'
import { lastAgent, lastRun, rememberAgent, rememberRun } from './lastRun'

beforeEach(() => { localStorage.clear(); vi.useFakeTimers({ now: 10_000 }) })
afterEach(() => { vi.useRealTimers() })

it('lembra o último modelo e esforço de cada agente, sem misturar', () => {
  rememberRun('antigravity', { model: 'gemini-4-neon', effort: 'high' })
  rememberRun('claude', { model: 'opus', effort: 'max' })
  rememberRun('codex', { model: 'gpt-a', effort: 'low' })
  expect(['antigravity', 'claude', 'codex'].map(agent => lastRun(agent, []))).toEqual([{ model: 'gemini-4-neon', effort: 'high' }, { model: 'opus', effort: 'max' }, { model: 'gpt-a', effort: 'low' }])
  // Um modelo sem ajuste de esforço não apaga o esforço de antes.
  rememberRun('claude', { model: 'haiku', effort: '' })
  expect(lastRun('claude', [])).toEqual({ model: 'haiku', effort: 'max' })
})
it('o que foi usado em outro aparelho, mais recente, ganha do que este navegador guardou', () => {
  rememberAgent('claude'); rememberRun('antigravity', { model: 'velho', effort: 'low' })
  const other = session({ id: 'a', agent: 'antigravity', model: 'gemini-4-helium', effort: 'high', askedAt: 20_000, owner: 'eu' })
  expect([lastAgent([other], 'eu'), lastRun('antigravity', [other], 'eu')]).toEqual(['antigravity', { model: 'gemini-4-helium', effort: 'high' }])
  vi.setSystemTime(30_000); rememberAgent('claude'); rememberRun('antigravity', { model: 'novo', effort: 'low' })
  expect([lastAgent([other], 'eu'), lastRun('antigravity', [other], 'eu')]).toEqual(['claude', { model: 'novo', effort: 'low' }])
})
it('conversa de outra pessoa, de card ou do terminal não muda a escolha', () => {
  const rows = [{ owner: 'outra' }, { card: 'c1' }, { external: true }].map(change => session({ agent: 'antigravity', model: 'x', askedAt: 20_000, ...change }))
  expect([lastAgent(rows, 'eu'), lastRun('antigravity', rows, 'eu')]).toEqual(['claude', {}])
})
