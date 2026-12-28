import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { WebSocket } from 'ws'
import type { ChannelTicket, DesktopState } from '../../shared/contract.ts'
import { channelTiming } from '../../src/channel/index.ts'
import { proofOf } from '../../src/channel/codes.ts'
import { serve, type Data } from '../../src/common.ts'
import { desktopOf, desktopTiming } from '../../src/desktop/index.ts'
import { forgetScope } from '../../src/desktop/screen.ts'
import { routeUpgrades } from '../../src/upgrade.ts'
import { join1, world } from '../access/world.ts'
import { hostApp, until } from '../host-app.ts'

const XVNC = new URL('./xvnc.cjs', import.meta.url)

/** The programs of a pretend desktop, in the front of the PATH. */
export function programs(names: string[] = ['Xtigervnc', 'startxfce4']) {
  const bin = mkdtempSync(join(tmpdir(), 'otg-tela-bin-')), put = (name: string, body: string) => writeFileSync(join(bin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 })
  if (names.includes('Xtigervnc')) { copyFileSync(XVNC, join(bin, 'Xtigervnc.cjs')); chmodSync(join(bin, 'Xtigervnc.cjs'), 0o755); put('Xtigervnc', `exec "${process.execPath}" "${join(bin, 'Xtigervnc.cjs')}" "$@"`) }
  for (const name of names) if (name !== 'Xtigervnc') put(name, `printf '%s|%s|%s' "$DISPLAY" "$XAUTHORITY" "$XDG_SESSION_TYPE" >'${bin}/sessao'\nwhile [ ! -e '${bin}/sair' ]; do sleep 0.05; done\necho 'a sessão acabou' >&2`)
  put('dbus-run-session', 'shift; exec "$@"')
  put('systemd-run', 'exit 1')
  put('tigervncconfig', `echo "$*" >>'${bin}/config'`)
  const read = (name: string) => { try { return readFileSync(join(bin, name), 'utf8') } catch { return '' } }
  return { bin, put, read, mode: (value: string) => writeFileSync(join(bin, 'modo'), value), leave: () => writeFileSync(join(bin, 'sair'), ''), remove: () => rmSync(bin, { recursive: true, force: true }) }
}

/** A real relay with accounts on a real port, and a real host connected to it over a pretend TigerVNC. */
export async function scene(t: TestContext, { idleMs, ...more }: { idleMs?: number; names?: string[]; config?: Data } = {}) {
  const tools = programs(more.names), before = [{ ...channelTiming }, { ...desktopTiming }] as const, path = process.env.PATH
  forgetScope()
  Object.assign(channelTiming, { checkMs: 60, accessMs: 60, closeMs: 300 })
  Object.assign(desktopTiming, { checkMs: 20, portsMs: 100, ...(idleMs ? { idleMs } : {}) })
  const relay = await world(), server = serve({ bind: '127.0.0.1', port: 0, web: false }, relay.relay, relay.relay.bodyLimit)
  routeUpgrades(server, relay.relay.upgrade)
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  process.env.PATH = tools.bin + ':' + path
  const app = hostApp({ config: { relay: { url: base, token: 'pc-casa' }, ...more.config } }), link = join1(base, 'casa', app)
  t.after(async () => {
    await link.stop(); const { context } = app.host; app.close(); await desktopOf(context)!.stop()
    server.closeAllConnections(); await new Promise(done => server.close(done)); await relay.close()
    process.env.PATH = path
    Object.assign(channelTiming, before[0]); Object.assign(desktopTiming, before[1])
    tools.remove()
  })
  const owner = await relay.login()
  await until(async () => (await relay.call('GET', '/v1/machines', undefined, owner)).body.items?.some((item: Data) => item.id === 'casa' && item.state === 'online' && item.otg))
  const call = async (method: string, route: string, token: string, body?: Data, key: string = randomUUID()) => {
    const answer = await fetch(base + '/pc/casa/v1/' + route, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: body && JSON.stringify(body) })
    return { status: answer.status, body: await answer.json() as Data }
  }
  const state = async (token = owner): Promise<DesktopState> => (await call('GET', 'desktop', token)).body.desktop
  const ask = async (token = owner, body: Data = {}, key?: string) => { await relay.elevate(token); return call('POST', 'desktop', token, { action: 'open', ...body }, key) }
  const open = async (token = owner, body: Data = {}) => { const answer = await ask(token, body); assert.equal(answer.status, 200, JSON.stringify(answer.body)); return viewer(base, (answer.body as ChannelTicket).ticket, { token }) }
  return { ...tools, relay, app, base, owner, call, state, ask, open, viewer: (ticket: string, options?: Parameters<typeof viewer>[2]) => viewer(base, ticket, options) }
}

export interface Seen { ws: WebSocket; opened: boolean; status?: number; bytes: number; data: Buffer[]; closed?: { code: number; reason: string } }
/** A browser, as far as the channel sees it; `token` is the login of whoever is in it. Resolves when the relay takes it or refuses it. */
export async function viewer(base: string, ticket: string, { token, origin = base, protocols = ['otg.v3', 'ticket.' + ticket, ...(token ? ['proof.' + proofOf(ticket, token)] : [])], headers = {}, path = '/v1/channel' }: { token?: string; origin?: string | null; protocols?: string[]; headers?: Record<string, string>; path?: string } = {}): Promise<Seen> {
  const ws = new WebSocket(base.replace('http', 'ws') + path, protocols, { headers, perMessageDeflate: false, ...(origin === null ? {} : { origin }) }), seen: Seen = { ws, opened: false, bytes: 0, data: [] }
  ws.on('error', () => {})
  ws.on('message', (data: Buffer) => { seen.bytes += data.length; if (seen.bytes < 2 ** 20) seen.data.push(data) })
  ws.on('close', (code, reason) => { seen.closed = { code, reason: reason.toString() } })
  await new Promise<void>(done => {
    ws.once('open', () => { seen.opened = true; done() })
    ws.once('unexpected-response', (request, answer) => { seen.status = answer.statusCode; request.destroy(); done() })
    ws.once('close', () => done())
  })
  return seen
}
