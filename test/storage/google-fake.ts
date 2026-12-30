import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { FOLDER, google } from '../../src/storage/google.ts'

interface Item { id: string; name: string; mimeType: string; parent: string; content?: Buffer; trashed?: boolean }
/** A Google with one account: it changes codes and refresh tokens for accesses, and keeps files in memory. */
export async function fakeGoogle() {
  const before = { ...google }, items = new Map<string, Item>(), calls: string[] = []
  const state = { refresh: 'atualiza-1', code: 'codigo-bom', challenge: '', accesses: 0, lasts: 3600, revoked: false, scope: 'https://www.googleapis.com/auth/drive', items, calls }
  let next = 0
  const add = (name: string, parent = 'root', content?: string | Buffer): string => { const id = 'id-' + ++next; items.set(id, { id, name, parent, mimeType: content === undefined ? FOLDER : 'application/octet-stream', ...(content === undefined ? {} : { content: Buffer.from(content) }) }); return id }
  const told = (item: Item) => ({ id: item.id, name: item.name, mimeType: item.mimeType, modifiedTime: '2026-12-30T10:00:00Z', webViewLink: 'https://drive.google.com/' + item.id, ...(item.content ? { size: String(item.content.length), md5Checksum: createHash('md5').update(item.content).digest('hex') } : {}) })
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://google'), chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks), json = (value: object, status = 200, headers = {}) => res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(value))
    calls.push(req.method + ' ' + url.pathname)
    if (url.pathname === '/revoke') { state.revoked = true; return json({}) }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(body.toString())
      if (form.get('client_id') !== 'app.apps.googleusercontent.com' || form.get('client_secret') !== 'segredo-do-app') return json({ error: 'invalid_client' }, 401)
      if (form.get('grant_type') === 'authorization_code') return form.get('code') === state.code && createHash('sha256').update(form.get('code_verifier')!).digest('base64url') === state.challenge ? json({ refresh_token: state.refresh, access_token: 'a', expires_in: 3600, scope: state.scope }) : json({ error: 'invalid_grant' }, 400)
      return form.get('refresh_token') === state.refresh && !state.revoked ? json({ access_token: 'acesso-' + ++state.accesses, expires_in: state.lasts }) : json({ error: 'invalid_grant' }, 400)
    }
    if (req.headers.authorization !== 'Bearer acesso-' + state.accesses) return json({ error: { errors: [{ reason: 'authError' }] } }, 401)
    if (url.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'ana@exemplo.com' }, storageQuota: { limit: '5000', usage: '1200' } })
    if (url.pathname === '/upload/drive/v3/files' && req.method === 'POST') { const { name, parents } = JSON.parse(body.toString()), id = add(name, parents[0], ''); return json({}, 200, { Location: google.api + '/envio/' + id }) }
    const sent = /^\/envio\/(.+)$/.exec(url.pathname)
    if (sent) { items.get(sent[1]!)!.content = body; return json({ id: sent[1], size: String(body.length) }) }
    const one = /^\/drive\/v3\/files\/(.+)$/.exec(url.pathname)
    if (one) {
      const item = items.get(one[1]!)
      if (!item) return json({ error: {} }, 404)
      if (req.method === 'PATCH') { item.trashed = true; return json({}) }
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
      if (!range) return res.writeHead(200, { 'Content-Length': item.content!.length }).end(item.content)
      const part = item.content!.subarray(Number(range[1]), range[2] ? Number(range[2]) + 1 : undefined)
      return res.writeHead(206, { 'Content-Length': part.length, 'Content-Range': `bytes ${range[1]}-${Number(range[1]) + part.length - 1}/${item.content!.length}` }).end(part)
    }
    if (req.method === 'POST') { const { name, parents } = JSON.parse(body.toString()); return json({ id: add(name, parents[0]) }) }
    const q = url.searchParams.get('q')!, parent = /^'(.+?)' in parents/.exec(q)![1], name = /name = '((?:\\.|[^'\\])*)'/.exec(q)?.[1]?.replace(/\\(.)/g, '$1')
    json({ files: [...items.values()].filter(item => item.parent === parent && !item.trashed && (name === undefined || item.name === name) && (!q.includes('mimeType') || item.mimeType === FOLDER)).map(told) })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  Object.assign(google, { token: base + '/token', revoke: base + '/revoke', api: base })
  return { ...state, state, add, async close() { Object.assign(google, before); server.closeAllConnections(); await new Promise(done => server.close(done)) } }
}
