import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { digest, secret, serve } from '../src/common.ts'
import { createRelay } from '../src/relay.ts'

// The React console replaces the old page as soon as it is built.
const built = existsSync(new URL('../webapp/dist/index.html', import.meta.url))
const skipLoopback = process.env.OTG_TEST_LOOPBACK !== '1'

test('servidor web entrega HTML, ícones e manifest.webmanifest com Content-Type e CSP corretos', { skip: skipLoopback }, async () => {
  const server = serve({ bind: '127.0.0.1', port: 0, web: true }, createRelay({ casa: digest(secret()) }))
  try {
    await once(server, 'listening')
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    const expected: Array<[string, string]> = [
      ['/', 'text/html; charset=utf-8'],
      ...(built ? [] : [['/otg.js', 'text/javascript; charset=utf-8'], ['/otg.css', 'text/css; charset=utf-8']] as [string, string][]),
      ['/favicon.svg', 'image/svg+xml; charset=utf-8'],
      ['/favicon.ico', 'image/x-icon'],
      ['/manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
      ['/icon-192.png', 'image/png'],
      ['/icon-512.png', 'image/png'],
      ['/apple-touch-icon.png', 'image/png'],
    ]

    const bodies = new Map<string, Buffer>()
    for (const [path, contentType] of expected) {
      const response = await fetch(baseUrl + path)
      assert.equal(response.status, 200, `${path} deve retornar 200`)
      assert.equal(response.headers.get('content-type'), contentType, `${path} Content-Type incorreto`)
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      bodies.set(path, Buffer.from(await response.arrayBuffer()))
      if (path === '/') {
        const csp = response.headers.get('content-security-policy') ?? ''
        assert.match(csp, /img-src 'self' data:/)
        assert.match(csp, /manifest-src 'self'/)
        assert.match(csp, /frame-ancestors 'none'/)
      }
    }

    const html = bodies.get('/')!.toString('utf8')
    assert.match(html, /<title>Project OTG<\/title>/)
    assert.match(html, /<meta name="apple-mobile-web-app-title" content="Project OTG"\s*\/?>/)
    assert.doesNotMatch(html, /projetos otg/i)
    assert.match(html, /href="\/favicon\.svg"/)
    assert.match(html, /href="\/favicon\.ico"/)
    assert.match(html, /href="\/apple-touch-icon\.png"/)
    assert.match(html, /href="\/manifest\.webmanifest"/)

    if (built) {
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1])
      assert.ok(assets.some(path => path.endsWith('.js')) && assets.some(path => path.endsWith('.css')))
      for (const path of assets) {
        const response = await fetch(baseUrl + path)
        assert.equal(response.status, 200, path)
        assert.match(response.headers.get('cache-control') ?? '', /immutable/)
        await response.arrayBuffer()
      }
      const notices = await fetch(baseUrl + '/licencas.txt'), said = await notices.text()
      assert.deepEqual([notices.status, notices.headers.get('content-type')], [200, 'text/plain; charset=utf-8'])
      for (const name of ['react-dom', '@novnc/novnc', '@xterm/xterm', 'dockview-core', 'uplot', 'lucide-react', '@fontsource-variable/geist', '@fontsource-variable/geist-mono']) assert.match(said, new RegExp('^## ' + name + '\\b.*\\((?:MIT|MPL-2\\.0|ISC|OFL-1\\.1)\\)$', 'm'), 'falta o aviso de ' + name)
      for (const text of ['SIL OPEN FONT LICENSE', 'Mozilla Public License', 'Vitaly Puzrin', 'Dave Zimmerman', '- Debian: CC-BY-SA', 'Copyright (c) 2023 LobeHub', 'parakeet-tdt-0.6b-v3']) assert.ok(said.includes(text), 'falta: ' + text)
      assert.doesNotMatch(html, /<script(?![^>]*src=)|\sstyle=/, 'a CSP não aceita código embutido')
      for (const path of ['/assets/..%2f..%2fpackage.json', '/assets/nada.js', '/index.html', '/package.json']) assert.notEqual((await fetch(baseUrl + path)).status, 200, path)
    } else {
    const js = bodies.get('/otg.js')!.toString('utf8')
    assert.match(js, /Project OTG/)
    assert.doesNotMatch(js, /projetos otg|projeto otg/i)
    assert.doesNotMatch(js, /\.(?:innerHTML|outerHTML)\b|insertAdjacentHTML/)
    assert.match(js, /O que vamos construir agora\?/)
    assert.match(js, /Subagentes/)
    assert.match(js, /code-block/)
    assert.match(js, /não instalado nesta máquina/)
    assert.match(js, /OTG_ENROLL_CODE/)
    assert.match(js, /Gerar código seguro/)
    assert.match(js, /Não tenho nada \(do zero\)/)
    assert.match(js, /Já tenho instalado \/ clonado/)

    const css = bodies.get('/otg.css')!.toString('utf8')
    assert.match(css, /\.quick-composer/)
    assert.match(css, /\.subagents-panel/)
    assert.match(css, /\.code-block/)
    assert.match(css, /\.setup-shell/)
    assert.match(css, /prefers-reduced-motion/)

    }

    const svg = bodies.get('/favicon.svg')!.toString('utf8')
    assert.match(svg, /<svg\b/)

    const ico = bodies.get('/favicon.ico')!
    assert.deepEqual(ico.subarray(0, 4), Buffer.from([0x00, 0x00, 0x01, 0x00]))

    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    for (const pngPath of ['/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']) {
      assert.deepEqual(bodies.get(pngPath)!.subarray(0, 8), pngMagic, `${pngPath} deve ser PNG válido`)
    }

    const manifest = JSON.parse(bodies.get('/manifest.webmanifest')!.toString('utf8'))
    assert.equal(manifest.name, 'Project OTG')
    assert.equal(manifest.short_name, 'Project OTG')
    assert.equal(manifest.start_url, '/')
    assert.equal(manifest.display, 'standalone')
    assert.ok(Array.isArray(manifest.icons))
    assert.ok(manifest.icons.some((icon: { src: string; sizes: string; purpose?: string }) =>
      icon.src === '/icon-192.png' && icon.sizes === '192x192' && icon.purpose?.includes('maskable')))
    assert.ok(manifest.icons.some((icon: { src: string; sizes: string; purpose?: string }) =>
      icon.src === '/icon-512.png' && icon.sizes === '512x512' && icon.purpose?.includes('maskable')))
    assert.ok(manifest.icons.some((icon: { src: string; type: string }) =>
      icon.src === '/favicon.svg' && icon.type === 'image/svg+xml'))
  } finally {
    if (server.listening) {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }
})
