import { createPublicKey, createVerify, randomUUID } from 'node:crypto'
import type { Data } from '../../src/common.ts'
import { KEYS, sample, type FakeAnswer, type FakeCloud, type FakeMachine } from './fake.ts'

/** Google, spoken by the false cloud. It verifies the signature with the other half of the key, as the real one does. */
export function speakGoogle(cloud: FakeCloud) {
  const file = JSON.parse(KEYS.google.file) as Record<string, string>, project = file.project_id
  const state = { passes: [] as { text: string; scope: string }[], lasts: 3599, /** There is no room for who turns on, and Google only says so later. */ full: false, claims: [] as Data[], ids: [] as string[], unreachables: [] as string[] }
  const operations = new Map<string, { machine: FakeMachine; failed: boolean }>(), url = (rest: string) => 'https://www.googleapis.com/compute/v1/projects/' + project + '/' + rest
  const error = (code: number, status: string, reason: string, message = reason): FakeAnswer => ({ status: code, body: { error: { code, message, status, errors: [{ message, domain: 'global', reason }] } } })
  const NAMES: Record<string, string> = { starting: 'STAGING', running: 'RUNNING', restarting: 'RUNNING', stopping: 'STOPPING', stopped: 'TERMINATED', suspended: 'SUSPENDED' }
  function row(machine: FakeMachine): Data {
    const { state: settled, moving } = cloud.look(machine), shown = moving?.shown ?? settled, zone = machine.region, base = sample('gcp-lista.json').items['zones/southamerica-east1-b'].instances[0]
    return { ...base, id: machine.id, name: machine.name, status: NAMES[shown] ?? machine.tags.status ?? 'NOVA_PALAVRA', zone: url('zones/' + zone), machineType: url('zones/' + zone + '/machineTypes/e2-small'),
      networkInterfaces: [{ networkIP: machine.privateIp, accessConfigs: [{ type: 'ONE_TO_ONE_NAT', name: 'External NAT', ...(shown === 'running' || shown === 'restarting' ? { natIP: machine.ips[0] } : {}) }] }],
      disks: [{ type: 'PERSISTENT', boot: true }, ...(machine.disk === 'instance-store' ? [{ type: 'SCRATCH' }] : [])], metadata: { items: [{ key: 'startup-script', value: 'export SENHA=segredo-do-startup' }, ...(machine.tags.group ? [{ key: 'created-by', value: 'projects/1/zones/x/instanceGroupManagers/' + machine.tags.group }] : [])] } }
  }

  cloud.provide('google-token', ({ body }) => {
    const [head, claims, signature] = String(body.assertion).split('.'), read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()), said = read(claims) as Data, now = (performance.timeOrigin + performance.now()) / 1000
    state.claims.push(said)
    const valid = createVerify('RSA-SHA256').update(head + '.' + claims).verify(createPublicKey(file.private_key), signature, 'base64url')
    if (!valid || read(head).kid !== file.private_key_id || said.iss !== file.client_email || said.aud !== cloud.url + '/google-token/token' || body.grant_type !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } }
    if (Math.abs(said.iat - now) > 300) return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.' } }
    state.passes.push({ text: 'passe-de-teste-do-google-' + randomUUID(), scope: said.scope })
    return { body: { access_token: state.passes.at(-1)!.text, expires_in: state.lasts, token_type: 'Bearer' } }
  })
  const enters = (headers: Data) => headers.authorization === 'Bearer ' + state.passes.at(-1)?.text
  cloud.provide('google-metrics', ({ headers, query }) => !enters(headers) ? { status: 401, body: sample('gcp-erro-credencial.json') } : { body: /cpu/.test(query.filter) ? sample('gcp-metricas.json') : { timeSeries: [{ points: [{ interval: { startTime: '2026-12-26T01:00:00Z', endTime: '2026-12-26T01:01:00Z' }, value: { int64Value: '6000' } }] }] } })
  cloud.provide('google', ({ method, path, query, headers, body }) => {
    if (!enters(headers)) return { status: 401, body: sample('gcp-erro-credencial.json') }
    const [, , , , named, area, zone, kind, name, what] = path.split('/'), all = cloud.machines.filter(item => item.provider === 'google')
    if (named !== project) return error(403, 'PERMISSION_DENIED', 'forbidden', 'Required permission for projects/' + named)
    if (area === 'aggregated') {
      if (cloud.settings.denied.has('list')) return error(403, 'PERMISSION_DENIED', 'forbidden', "Required 'compute.instances.list' permission for " + file.client_email)
      const from = Number(query.pageToken ?? 0), next = from + cloud.settings.pageSize, items: Data = { 'zones/us-central1-a': sample('gcp-lista.json').items['zones/us-central1-a'] }
      for (const machine of all.slice(from, next)) ((items['zones/' + machine.region] ??= {}).instances ??= []).push(row(machine))
      return { body: { kind: 'compute#instanceAggregatedList', items, ...(next < all.length ? { nextPageToken: String(next) } : {}), ...(state.unreachables.length ? { unreachables: state.unreachables } : {}) } }
    }
    if (kind === 'operations') {
      const found = operations.get(name)
      return !found ? error(404, 'NOT_FOUND', 'notFound') : { body: found.failed ? sample('gcp-sem-vaga.json') : { ...sample('gcp-operacao.json'), name, status: cloud.look(found.machine).moving ? 'RUNNING' : 'DONE' } }
    }
    const machine = all.find(item => item.region === zone && item.name === name)
    if (!machine) return error(404, 'NOT_FOUND', 'notFound', 'The resource was not found')
    if (method === 'GET' && !what) return { body: row(machine) }
    if (what === 'testIamPermissions') return { body: { permissions: (body.permissions as string[]).filter(item => !cloud.settings.denied.has(item.split('.').at(-1)!)) } }
    if (what === 'serialPort') return cloud.look(machine).state === 'running' ? { body: { ...sample('gcp-console.json'), contents: machine.console.join('\r\n') + '\r\n' } } : error(400, 'INVALID_ARGUMENT', 'resourceNotReady')
    if (method !== 'POST' || !['start', 'stop', 'reset'].includes(what)) return undefined
    if (!/^[0-9a-f-]{36}$/.test(query.requestId)) return error(400, 'INVALID_ARGUMENT', 'invalid')
    if (cloud.settings.denied.has(what) || !/auth\/compute( |$)/.test(state.passes.at(-1)!.scope)) return error(403, 'PERMISSION_DENIED', 'forbidden', "Required 'compute.instances." + what + "' permission")
    state.ids.push(query.requestId)
    const operation = 'operation-' + randomUUID(), lost = what === 'start' && state.full
    operations.set(operation, { machine, failed: lost })
    if (!lost) cloud.act(machine, what === 'reset' ? 'restart' : what as 'start')
    return { body: { ...sample('gcp-operacao.json'), name: operation, operationType: what } }
  })
  return state
}
