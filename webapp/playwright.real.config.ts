import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Contra o servidor de src/, sem simulador: bun run e2e:real. Precisa de Linux com /dev/shm.
const port = Number(process.env.OTG_E2E_REAL_PORT ?? 4875)
const temporary = '/dev/shm/otg-web-real'
mkdirSync(join(temporary, 'home'), { recursive: true, mode: 0o700 })
export default defineConfig({
  testDir: 'e2e/real', workers: 1, timeout: 60_000, expect: { timeout: 10_000 }, reporter: [['list']], outputDir: join(temporary, 'resultados'),
  use: { baseURL: 'http://127.0.0.1:' + port, locale: 'pt-BR', browserName: 'chromium', viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' },
  webServer: { command: 'node e2e/real/server.ts', url: 'http://127.0.0.1:' + port + '/health', timeout: 60_000, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 }, stdout: 'pipe',
    // OTG_VOICE_DIR vazio: o PC de teste não tem motor de voz, mesmo que quem roda o teste tenha (e2e/real/sem-motor.spec.ts).
    env: { OTG_REAL_PORT: String(port), HOME: join(temporary, 'home'), TMPDIR: temporary, OTG_VOICE_DIR: '' } },
})
