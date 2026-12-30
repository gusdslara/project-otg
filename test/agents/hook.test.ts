import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import '../outside.ts'
import { claudeHook, hookSettings, terminalEvents } from '../../src/claude-hook.ts'
import type { Data } from '../../src/common.ts'
import { Store } from '../../src/store.ts'

function terminal(config: Data = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'otg-hook-')), cwd = join(dir, 'projeto'), transcript = join(dir, 'conversa.jsonl')
  mkdirSync(cwd)
  writeFileSync(transcript, '')
  const store = new Store(join(dir, 'db.sqlite'))
  const full = { claudeHooks: true, projects: [{ id: 'sumiu', cwd: join(dir, 'não existe') }, { id: 'p', cwd }], ...config }
  const send = (event: string, more: Data = {}) => claudeHook(full, store, { hook_event_name: event, session_id: 's', cwd, transcript_path: transcript, ...more }, 10)
  const line = (content: Data) => appendFileSync(transcript, JSON.stringify({ message: { content: [content] } }) + '\n')
  return {
    dir, cwd, store, send, state: () => terminalEvents(store).map(event => [event.situation, event.text]),
    call: (id: string, command: string) => line({ type: 'tool_use', id, name: 'Bash', input: { command } }),
    result: (id: string) => line({ type: 'tool_result', tool_use_id: id, content: 'ok' }),
    ask: (command = 'ls', more: Data = {}) => send('PermissionRequest', { tool_name: 'Bash', tool_input: { command }, ...more }),
    async waiting(count = 1) { for (let i = 0; i < 200; i++) { const rows = store.hooks(); if (rows.length === count) return rows; await new Promise(resolve => setTimeout(resolve, 5)) } throw new Error('O pedido não apareceu.') },
    close() { store.close(); rmSync(dir, { recursive: true, force: true }) },
  }
}

test('projeto com pasta inexistente não desliga os pedidos dos outros', async () => {
  const pc = terminal()
  try {
    const answer = pc.ask('npm test')
    const [row] = await pc.waiting()
    assert.deepEqual([row.project, row.data.cwd, row.data.summary], ['p', pc.cwd, 'Bash: npm test'])
    assert.ok(row.expiry - Date.now() > 11 * 3_600_000, 'o prazo é de horas')
    pc.store.resolveHook(row.id, { option: 'allow_session' })
    const { decision } = (await answer).hookSpecificOutput
    assert.deepEqual([decision.behavior, decision.updatedPermissions[0].rules], ['allow', [{ toolName: 'Bash', ruleContent: 'npm test' }]])
    const edit = pc.send('PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: join(pc.cwd, 'src/a.ts') } })
    const [other] = await pc.waiting()
    assert.equal(other.data.summary, 'Edit: src/a.ts', 'o arquivo do projeto aparece pelo caminho curto')
    pc.store.resolveHook(other.id, { option: 'deny' })
    await edit
    assert.deepEqual(await claudeHook({ claudeHooks: true, projects: [] }, pc.store, { hook_event_name: 'Stop', session_id: 's', cwd: pc.cwd }), {})
  } finally { pc.close() }
})

test('o prazo é configurável e a instalação aceita qualquer prazo', async () => {
  const pc = terminal({ pendingHours: 2 })
  try {
    const answer = pc.ask()
    const [row] = await pc.waiting()
    assert.ok(Math.abs(row.expiry - Date.now() - 2 * 3_600_000) < 60_000)
    pc.store.resolveHook(row.id, { option: 'deny' })
    assert.equal((await answer).hookSpecificOutput.decision.behavior, 'deny')
    writeFileSync(join(pc.dir, 'c.json'), '{}')
    const hooks = hookSettings(join(pc.dir, 'c.json')).hooks as Data
    assert.ok(hooks.PermissionRequest[0].hooks[0].timeout > 168 * 3600)
    assert.deepEqual(Object.keys(hooks).sort(), ['Interrupt', 'Notification', 'PermissionRequest', 'SessionEnd', 'SessionStart', 'Stop', 'StopFailure', 'UserPromptSubmit'])
    // Nothing but the request itself, which the terminal does not wait for, may take long.
    for (const [name, [entry]] of Object.entries<Data[]>(hooks)) if (name !== 'PermissionRequest') assert.ok(entry.hooks[0].async || entry.hooks[0].timeout <= 5, name)
  } finally { pc.close() }
})

test('pedido respondido no terminal some do celular; um comando igual e antigo não conta', async () => {
  const pc = terminal()
  try {
    pc.call('velho', 'ls'); pc.result('velho'); pc.call('novo', 'ls')
    const answer = pc.ask('ls')
    await pc.waiting()
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.equal(pc.store.hooks().length, 1, 'o resultado antigo não fecha o pedido novo')
    assert.deepEqual(pc.state(), [['permission', 'Permissão: Bash: ls']])
    pc.result('novo')
    assert.deepEqual(await answer, {})
    assert.equal(pc.store.hooks().length, 0)
    assert.deepEqual(pc.state(), [['working', 'Em andamento na máquina.']])

    const second = pc.ask('outro')
    await pc.waiting()
    await pc.send('Stop', { last_assistant_message: 'x', background_tasks: [{ id: 1 }] })
    assert.equal(pc.store.hooks().length, 1, 'um ajudante em segundo plano ainda pode estar esperando')
    await pc.send('Interrupt')
    assert.deepEqual(await second, {})
  } finally { pc.close() }
})

test('eventos do terminal dizem o estado exato da conversa', async () => {
  const pc = terminal()
  try {
    const after = async (event: string, more?: Data) => { await pc.send(event, more); return pc.state()[0] }
    assert.deepEqual(await after('SessionStart', { source: 'startup' }), ['idle', 'Aberta no terminal da máquina.'])
    assert.equal((await after('UserPromptSubmit', { prompt: 'oi' }))[0], 'working')
    assert.equal((await after('SessionStart', { source: 'compact' }))[0], 'working', 'compactar não termina o trabalho')
    assert.equal((await after('Notification', { notification_type: 'elicitation_dialog' }))[0], 'question')
    assert.deepEqual(await after('Stop', { last_assistant_message: '**Pronto.**\nMais', background_tasks: [] }), ['done', 'Pronto.'])
    assert.equal((await after('StopFailure', { error: 'rate_limit' }))[0], 'blocked')
    assert.equal((await after('StopFailure', { error: 'server_error' }))[0], 'error')
    await pc.send('UserPromptSubmit')
    await pc.send('SessionEnd', { reason: 'other' })
    const [event] = terminalEvents(pc.store)
    assert.deepEqual([event.situation, event.by, event.ended, event.cwd], ['interrupted', 'user', true, pc.cwd])
    process.env.OTG_PROVIDER_MANAGED = '1'
    assert.equal((await after('Stop', { last_assistant_message: 'x' }))[0], 'interrupted', 'sessões do próprio OTG não passam por aqui')
  } finally { delete process.env.OTG_PROVIDER_MANAGED; pc.close() }
})
