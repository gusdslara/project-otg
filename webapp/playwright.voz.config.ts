import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Fala de verdade, do microfone ao campo, com o servidor de src/ e o motor de voz deste PC: bun run e2e:voz.
// Antes, uma vez: scripts/install-voice.sh. OTG_VOICE_DIR aponta outra pasta.
// OTG_VOICE_SPEECHES é a pasta com as frases de e2e/voz/falas/*.txt faladas, uma por arquivo .ogg de mesmo nome. O áudio fica fora do repositório.
const port = 4876, claude = 4877
const temporary = '/dev/shm/otg-web-voz'
const engine = process.env.OTG_VOICE_DIR || join(homedir(), '.local/share/otg-voz')
if (!existsSync(join(engine, 'pronto'))) throw new Error('Instale o motor de voz antes: scripts/install-voice.sh')
if (!process.env.OTG_VOICE_SPEECHES) throw new Error('Diga em OTG_VOICE_SPEECHES a pasta com as falas (.ogg) das frases de e2e/voz/falas.')
mkdirSync(join(temporary, 'home'), { recursive: true, mode: 0o700 })
export default defineConfig({
  testDir: 'e2e/voz', workers: 1, timeout: 240_000, expect: { timeout: 15_000 }, reporter: [['list']], outputDir: join(temporary, 'resultados'),
  use: { baseURL: 'http://127.0.0.1:' + port },
  webServer: { command: 'node e2e/real/server.ts', url: 'http://127.0.0.1:' + port + '/health', timeout: 90_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 }, stdout: 'pipe',
    // O Claude Code é o instalado, mas fala com o servidor de mentira do teste, que guarda o que chegaria ao modelo. Nenhuma conta é usada.
    env: { OTG_REAL_PORT: String(port), /* Uma máquina ocupada seguraria a conversa na fila. */ OTG_RESOURCES: 'off', HOME: join(temporary, 'home'), TMPDIR: temporary, OTG_VOICE_DIR: engine, OTG_REAL_QUESTION: 'Qual banco usar?', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + claude, ANTHROPIC_API_KEY: 'chave-de-mentira', CLAUDE_CONFIG_DIR: join(temporary, 'home/.claude') } },
})
