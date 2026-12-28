import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import type { Data } from '../../src/common.ts'
import { claudeKnown, defaultModel, forgetClaude } from '../../src/usage/plan.ts'

/** A Claude Code whose settings choose a model: the ones of the person say Haiku, and the ones of the folder say Sonnet. */
const fake: Data = { asked: [], models: { user: 'claude-haiku-5-5', project: 'claude-sonnet-5-6' } }
;(globalThis as Data).fakeSettings = fake
registerHooks({ resolve: (name, context, next) => name !== '@anthropic-ai/claude-agent-sdk' ? next(name, context) : { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
  const fake = globalThis.fakeSettings, one = (value, resolvedModel, supportedEffortLevels) => ({ value, resolvedModel, displayName: value, supportsEffort: true, supportedEffortLevels })
  export const query = ({ options }) => {
    fake.asked.push(options)
    let model = options.settingSources.map(name => fake.models[name]).findLast(Boolean) ?? 'claude-opus-5-6'
    return { close() {}, supportedModels: async () => [one('default', 'claude-opus-5-6', ['low', 'max']), one('opus', 'claude-opus-5-6', ['low', 'max']), one('haiku', 'claude-haiku-5-5', ['low'])],
      setModel: async id => { model = { default: 'claude-opus-5-6', opus: 'claude-opus-5-6', haiku: 'claude-haiku-5-5' }[id] }, getContextUsage: async () => ({ model, rawMaxTokens: 1000 }) }
  }`) } })

test('Claude: o Padrão é o que a configuração da pessoa escolhe, com os esforços dele; em card, que não a lê, é o da conta', async () => {
  forgetClaude()
  const { models } = await claudeKnown(0).pending!
  assert.deepEqual(models[0], { id: 'default', label: 'Padrão', resolved: 'claude-haiku-5-5', cards: 'claude-opus-5-6', efforts: ['low'] })
  fake.models.user = undefined
  forgetClaude()
  assert.deepEqual((await claudeKnown(0).pending!).models[0], { id: 'default', label: 'Padrão', resolved: 'claude-opus-5-6', efforts: ['low', 'max'] })
  fake.models.user = 'claude-haiku-5-5'
})

test('Claude: o Padrão de uma pasta vem das mesmas configurações do turno, sem rodar os ganchos nem os servidores da pessoa', async () => {
  assert.equal(await defaultModel('claude', '/tmp'), 'claude-sonnet-5-6')
  const options = fake.asked.at(-1)
  assert.deepEqual([options.cwd, options.settingSources, options.settings, options.strictMcpConfig, options.persistSession], ['/tmp', ['user', 'project', 'local'], { disableAllHooks: true }, true, false])
  assert.equal(await defaultModel('antigravity', '/tmp'), undefined)
})
