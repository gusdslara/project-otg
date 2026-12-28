import { Agent, request } from 'node:http'
import { isIP } from 'node:net'
import type { CloudIdentity } from '../../shared/cloud.ts'
import type { Data } from '../common.ts'
import { places } from './places.ts'

/** The tests move these. */
export const metadataTiming = { limitMs: 1000, againMs: 10 * 60_000, freshMs: 60 * 60_000 }
const MAX_BYTES = 16 * 1024, real = { metadata: places.metadata, googleMetadata: places.googleMetadata }
/** Never through a proxy: it would hand to another machine an answer that only makes sense in this one. */
const agent = new Agent({ keepAlive: false })

/**
 * One reading of the metadata service, whose address and paths are the ones written below. The same service gives out the credentials of the
 * machine, so no path comes from outside this file.
 */
function read(base: string, path: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ text: string; headers: Data } | undefined> {
  return new Promise(done => {
    const call = request(base + path, { method, headers, agent, signal: AbortSignal.timeout(metadataTiming.limitMs) }, response => {
      let text = ''
      response.setEncoding('utf8').on('data', (part: string) => { text += part; if (text.length > MAX_BYTES) call.destroy() })
        .on('end', () => done(response.statusCode === 200 ? { text, headers: response.headers } : undefined)).on('error', () => done(undefined))
    })
    call.on('error', () => done(undefined)).on('close', () => done(undefined)).end()
  })
}
const id = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9-]{4,64}$/.test(value) ? value : undefined
const place = (value: unknown) => typeof value === 'string' && /^[a-z0-9-]{2,40}$/.test(value) ? value : undefined
const addresses = (text: string | undefined) => { const ip = text?.trim(); return ip && isIP(ip) ? { publicIps: [ip] } : {} }
const json = (text: string | undefined): Data => { try { const value = JSON.parse(text ?? ''); return value && typeof value === 'object' ? value : {} } catch { return {} } }

async function amazon(): Promise<CloudIdentity | undefined> {
  const token = (await read(places.metadata, '/latest/api/token', { 'X-aws-ec2-metadata-token-ttl-seconds': '60' }, 'PUT'))?.text.trim()
  if (!token || !/^[\x21-\x7e]{1,512}$/.test(token)) return
  const headers = { 'X-aws-ec2-metadata-token': token }, [document, ip] = await Promise.all([read(places.metadata, '/latest/dynamic/instance-identity/document', headers), read(places.metadata, '/latest/meta-data/public-ipv4', headers)])
  const { instanceId, region } = json(document?.text), uid = id(instanceId)
  return uid?.startsWith('i-') ? { provider: 'aws-ec2', uid, ...(place(region) ? { region } : {}), ...addresses(ip?.text) } : undefined
}
async function azure(): Promise<CloudIdentity | undefined> {
  const { vmId, location } = json((await read(places.metadata, '/metadata/instance/compute?api-version=2025-04-07', { Metadata: 'true' }))?.text), uid = id(vmId)
  return uid ? { provider: 'azure', uid: uid.toLowerCase(), ...(place(location) ? { region: location } : {}) } : undefined
}
async function google(): Promise<CloudIdentity | undefined> {
  const headers = { 'Metadata-Flavor': 'Google' }, one = await read(places.googleMetadata, '/computeMetadata/v1/instance/id', headers)
  // The service says who it is; any other one in the same name does not count.
  if (!one || one.headers['metadata-flavor'] !== 'Google' || !/^\d{4,24}$/.test(one.text.trim())) return
  const zone = (await read(places.googleMetadata, '/computeMetadata/v1/instance/zone', headers))?.text.trim().split('/').at(-1), region = place(zone?.replace(/-[a-z]$/, ''))
  return { provider: 'google', uid: one.text.trim(), ...(region ? { region } : {}) }
}
/** Only the address, which helps to find the machine in a list and proves nothing. Other clouds have the same path. */
async function magalu(): Promise<CloudIdentity | undefined> {
  const found = addresses((await read(places.metadata, '/latest/meta-data/public-ipv4'))?.text)
  return found.publicIps ? { provider: 'magalu', ...found } : undefined
}

export async function readIdentity(): Promise<CloudIdentity | undefined> {
  const found = await Promise.all([amazon(), google(), azure(), magalu()])
  return found.find(Boolean)
}

/** A test runs in a machine that is not the one it pretends to be: without an address of its own, nothing is asked. */
const pretending = () => Boolean(process.env.NODE_TEST_CONTEXT || process.env.OTG_BOOT_ID_FILE) && places.metadata === real.metadata && places.googleMetadata === real.googleMetadata
let found: CloudIdentity | undefined, next = 0, reading = false
/**
 * What the metadata service of the provider tells about this machine. It goes in the poll and only fills a choice in the screen: a person
 * confirms every link. The first calls answer nothing, while it is read, and most machines are in no cloud at all.
 */
export function cloudIdentity(): CloudIdentity | undefined {
  if (!reading && Date.now() >= next && !pretending()) {
    reading = true
    void readIdentity().then(value => { found = value ?? found; next = Date.now() + (value ? metadataTiming.freshMs : metadataTiming.againMs) }, () => { next = Date.now() + metadataTiming.againMs }).finally(() => { reading = false })
  }
  return found
}
/** For the tests: as if the service had just opened. */
export function forgetIdentity() { found = undefined; next = 0 }
