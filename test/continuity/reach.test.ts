import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { reachable, serviceOf } from '../../src/reach.ts'

async function listening(server: Server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return (server.address() as AddressInfo).port }
const closed = async () => { const server = createServer(), port = await listening(server); server.close(); await once(server, 'close'); return port }

test('o endereço do serviço vem de onde cada CLI o lê; nuvem própria e perfil não dão para saber', () => {
  const home = mkdtempSync(join(tmpdir(), 'otg-alcance-'))
  const put = (path: string, text: string) => { mkdirSync(join(home, path, '..'), { recursive: true }); writeFileSync(join(home, path), text) }
  try {
    const of = (agent: string, env: NodeJS.ProcessEnv = {}) => serviceOf(agent, { HOME: home, ...env })
    assert.deepEqual(['claude', 'codex', 'antigravity', 'outro'].map(agent => of(agent)), ['https://api.anthropic.com', 'https://chatgpt.com', 'https://cloudcode-pa.googleapis.com', undefined])
    assert.equal(of('claude', { ANTHROPIC_BASE_URL: 'http://ia.exemplo.com' }), 'http://ia.exemplo.com')
    assert.equal(of('claude', { CLAUDE_CODE_USE_BEDROCK: '1' }), undefined)
    put('.claude/settings.json', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://proprio.exemplo.com' } }))
    assert.equal(of('claude'), 'https://proprio.exemplo.com')
    put('.codex/auth.json', JSON.stringify({ auth_mode: 'apikey' }))
    assert.equal(of('codex'), 'https://api.openai.com')
    put('.codex/config.toml', 'model = "x"\nmodel_provider = "meu" # comentário\n\n[model_providers.meu]\nname = "Meu"\nbase_url = "http://127.0.0.1:9/v1"\n')
    assert.equal(of('codex'), 'http://127.0.0.1:9/v1')
    put('.codex/config.toml', 'model_provider = "amazon-bedrock"\n')
    assert.equal(of('codex'), undefined)
    put('.codex/config.toml', 'profile = "trabalho"\n')
    assert.equal(of('codex'), undefined)
    put('.gemini/antigravity-cli/settings.json', JSON.stringify({ modelProvider: 'gemini' }))
    assert.equal(of('antigravity'), 'https://generativelanguage.googleapis.com')
    put('.gemini/antigravity-cli/settings.json', JSON.stringify({ modelProvider: 'vertex' }))
    assert.equal(of('antigravity'), undefined)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('responde, não responde e não dá para saber: direto e pelo proxy da pessoa', async () => {
  const asked: string[] = [], state = { answer: 'HTTP/1.1 200 OK\r\n\r\n' }
  const service = createServer(socket => { socket.on('error', () => {}) }), proxy = createServer(socket => { socket.on('error', () => {}); socket.on('data', data => { asked.push(data.toString().split('\r\n')[0]!); socket.write(state.answer) }) })
  const home = mkdtempSync(join(tmpdir(), 'otg-alcance-'))
  try {
    const up = await listening(service), through = await listening(proxy), down = await closed()
    const at = (port: number, env: NodeJS.ProcessEnv = {}, scheme = 'http') => reachable('claude', { HOME: home, ANTHROPIC_BASE_URL: scheme + '://127.0.0.1:' + port, ...env }, 1500)
    assert.deepEqual([await at(up), await at(down)], [true, false])
    assert.equal(await reachable('claude', { HOME: home, ANTHROPIC_BASE_URL: 'https://nao-existe.invalid' }, 4000), false)
    assert.equal(await reachable('claude', { HOME: home, CLAUDE_CODE_USE_VERTEX: '1' }), undefined)
    assert.equal(await at(up, { ANTHROPIC_BASE_URL: 'isto não é um endereço' }), undefined)
    const proxied = { HTTPS_PROXY: 'http://127.0.0.1:' + through }
    assert.equal(await at(443, proxied, 'https'), true)
    assert.deepEqual(asked, ['CONNECT 127.0.0.1:443 HTTP/1.1'])
    state.answer = 'HTTP/1.1 502 Bad Gateway\r\n\r\n'
    assert.equal(await at(443, proxied, 'https'), false, 'o proxy responde, mas não chega ao serviço')
    state.answer = 'HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'
    assert.equal(await at(443, proxied, 'https'), undefined, 'quem sabe a senha do proxy é a CLI')
    assert.equal(await at(443, { HTTPS_PROXY: 'http://127.0.0.1:' + down }, 'https'), false)
    assert.equal(await at(443, { HTTPS_PROXY: 'socks5://127.0.0.1:' + through }, 'https'), undefined)
    assert.equal(await at(up, { ...proxied, HTTP_PROXY: 'http://127.0.0.1:' + down, NO_PROXY: 'exemplo.com, 127.0.0.1' }), true, 'fora do proxy')
  } finally { service.close(); proxy.close(); rmSync(home, { recursive: true, force: true }) }
})
