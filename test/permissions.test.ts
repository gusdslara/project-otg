import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { agentEnv } from '../src/engine/guard.ts'
import { createSessions } from '../src/automation.ts'
import type { Data } from '../src/common.ts'
import { createHost } from '../src/host.ts'
import { Store } from '../src/store.ts'

async function until<T>(check: () => T | undefined | false | Promise<T | undefined | false>, ms = 6000): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(15)) { const value = await check(); if (value) return value }
  throw new Error('Tempo de espera do teste excedido.')
}

/** An Antigravity that asks for a command no policy of the cards allows, and says what it heard. */
async function world(work: (tools: { host: ReturnType<typeof createHost>; store: Store; repo: string; tree: string; modes: () => string[]; call: (path: string, body?: Data) => Promise<Data> }) => Promise<void>) {
  const path = mkdtempSync(join(tmpdir(), 'otg-permissoes-')), previous = process.env.PATH
  writeFileSync(join(path, 'agy.cjs'), `const fs = require('node:fs'), send = m => console.log(JSON.stringify({ jsonrpc: '2.0', ...m }));
let prompt;
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  if (/^session.(new|resume)$/.test(m.method)) send({ id: m.id, result: { sessionId: m.params.sessionId || 's' + process.pid, modes: { currentModeId: 'default', availableModes: ['default', 'accept-edits', 'plan'].map(id => ({ id, name: id })) } } });
  if (m.method === 'session/set_mode') { fs.appendFileSync(${JSON.stringify(join(path, 'modos'))}, m.params.modeId + '\\n'); send({ id: m.id, result: {} }) }
  if (m.method === 'session/prompt') { prompt = m.id; send({ id: 99, method: 'session/request_permission', params: { toolCall: { kind: 'execute', title: 'x', rawInput: { command: 'git push origin main' } }, options: [{ optionId: 'sim', kind: 'allow_once', name: 'Allow' }, { optionId: 'nao', kind: 'reject_once', name: 'Deny' }] } }) }
  if (m.id === 99 && m.result) { send({ method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ouviu ' + m.result.outcome.optionId } } } }); send({ id: prompt, result: { stopReason: 'end_turn' } }) }
});`)
  writeFileSync(join(path, 'agy'), `#!/bin/sh\nexec "${process.execPath}" "${join(path, 'agy.cjs')}"\n`, { mode: 0o700 })
  process.env.PATH = path + ':' + previous
  const repo = join(path, 'app'), tree = join(path, 'cards', 'c1')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
  git('init', '-q', '-b', 'main'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('worktree', 'add', '-q', '-b', 'feature/x', tree)
  const store = new Store(join(path, 'db')), host = createHost({ id: 'casa', name: 'Casa', projects: [{ id: 'app', name: 'app', cwd: repo }] }, store)
  let requests = 0
  const call = async (path: string, body?: Data) => {
    const answer = await host.handle({ method: body ? 'POST' : 'GET', path: '/v1/' + path, body, query: { full: '1' }, token: 'dono', requestId: 'pedido-permissao-' + ++requests }, true)
    if (answer.status >= 400) throw new Error(String((answer.body as Data)?.error))
    return answer.body as Data
  }
  try { await work({ host, store, repo, tree, call, modes: () => readFileSync(join(path, 'modos'), 'utf8').trim().split('\n') }) }
  finally { host.close(); store.close(); process.env.PATH = previous; rmSync(path, { recursive: true, force: true }) }
}
const settled = (call: (path: string) => Promise<Data>, id: string) => until(async () => { const now = await call('sessions/' + id); return (!now.running || now.pending.length) && now })

test('conversa em que ninguém escolheu um modo segue sem pedir; quem escolhe pedir continua sendo perguntado', () => world(async ({ call, modes }) => {
  const start = async (more: Data = {}) => (await call('start', { project: 'app', agent: 'antigravity', text: 'oi', ...more })).session.id
  const free = await settled(call, await start())
  assert.deepEqual([free.pending, free.messages.at(-1).text, free.mode, modes()], [[], 'ouviu sim', 'bypassPermissions', ['accept-edits']])
  const asked = await settled(call, await start({ mode: 'default' }))
  assert.deepEqual([asked.pending.length, asked.mode], [1, 'default'])
}))

test('o ajuste da máquina volta a pedir, e a revisão do Codex continua valendo', () => world(async ({ call, store }) => {
  const usual = async () => { const { settings, agents } = await call('inventory'); return [settings.permissions, ...['claude', 'codex', 'antigravity'].map(id => agents.find((agent: Data) => agent.id === id).capabilities.usualMode)] }
  const SKIP = 'bypassPermissions'
  assert.deepEqual(await usual(), ['skip', SKIP, SKIP, SKIP])
  store.configure('codexPolicy', 'review')
  assert.deepEqual(await usual(), ['skip', SKIP, 'default', SKIP])
  await call('settings', { key: 'permissions', value: 'ask' })
  assert.deepEqual(await usual(), ['ask', 'default', 'default', 'default'])
  const { session } = await call('start', { project: 'app', agent: 'antigravity', text: 'oi' })
  assert.equal((await settled(call, session.id)).pending.length, 1)
  await assert.rejects(call('settings', { key: 'permissions', value: 'tudo' }))
}))

test('no card, quem programa não espera por permissão e quem revisa continua só lendo', () => world(async ({ host, store, repo, tree }) => {
  const sessions = createSessions(host, store, async () => repo)
  const input = { key: 'k1', card: 'c1', role: 'coder' as const, title: '#1', cwd: tree, agent: 'antigravity', model: null, effort: null, mode: 'auto' as const, text: 'faça', env: agentEnv(), mcp: { name: 'otg-card', url: 'http://127.0.0.1:1/mcp', token: 'abc' } }
  const ended = (id: string) => until(async () => { const now = await sessions.status(id); return now.state !== 'running' && now })
  const { id } = await sessions.start(input)
  assert.equal((await ended(id)).text, 'ouviu sim')
  // Not even when a person chose the mode in the conversation of the card.
  store.patch(id, { mode: 'bypassPermissions' })
  await sessions.send(id, { ...input, key: 'k2', mode: 'plan', text: 'revise' })
  assert.equal((await ended(id)).text, 'ouviu nao')
  store.configure('permissions', 'ask')
  await sessions.send(id, { ...input, key: 'k3', text: 'mais' })
  assert.equal((await ended(id)).state, 'waiting')
}))
