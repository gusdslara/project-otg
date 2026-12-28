import { randomUUID } from 'node:crypto'
import type { Data } from '../../src/common.ts'
import { KEYS, sample, type FakeAnswer, type FakeCloud, type FakeMachine, type FakeRequest } from './fake.ts'

/** Azure, spoken by the false cloud: the entrance, the machines with their network, the operations, the file of the console and the cost. */
export function speakAzure(cloud: FakeCloud) {
  const { tenant, client, secret, subscription } = KEYS.azure
  const state = {
    /** Each pass that was given. The last one is the only one that works. */
    passes: [] as string[], lasts: 3599,
    /** There is no room for who turns on, and Azure only says so later. */
    full: false, /** Readings that still tell what the machine was before the request. */ stale: 0,
    /** The key may read the operations, which takes a permission in the subscription. */
    operations: false,
    /** An address in place of the one of the next page. */
    next: undefined as string | undefined, statuses: undefined as unknown, blob: undefined as string | undefined, blobs: [] as FakeRequest[],
    bill: sample('azure-custo-resposta.json') as unknown, /** The next page of it. */ more: undefined as unknown, bills: 0,
  }
  const failed = new Map<string, string>(), /** The hour of the last change of each machine, and what it told before that change. */ changed = new Map<string, string>(), told = new Map<string, { statuses: unknown; left: number }>(), operations = new Map<string, { machine: FakeMachine; failed: boolean }>(), groupOf = (machine: FakeMachine) => machine.tags.group ?? 'rg-otg'
  const error = (status: number, code: string, message = code): FakeAnswer => ({ status, body: { error: { code, message } } })
  const id = (group: string, rest: string) => '/subscriptions/' + subscription + '/resourceGroups/' + group + '/providers/' + rest
  const face = (machine: FakeMachine) => ({ id: id('rg-otg', 'Microsoft.Network/networkInterfaces/nic-' + machine.id.slice(0, 8)), name: 'nic-' + machine.id.slice(0, 8), properties: { ipConfigurations: [{ properties: { privateIPAddress: machine.privateIp, publicIPAddress: { id: id('RG-OTG', 'Microsoft.Network/publicIPAddresses/ip-' + machine.id.slice(0, 8)) } } }] } })
  const address = (machine: FakeMachine) => { const [row] = sample('azure-ip.json').value; return { ...row, id: id('rg-otg', 'Microsoft.Network/publicIPAddresses/ip-' + machine.id.slice(0, 8)), name: 'ip-' + machine.id.slice(0, 8), properties: { ...row.properties, ipAddress: machine.ips[0], publicIPAllocationMethod: machine.fixedIp ? 'Static' : 'Dynamic', ipConfiguration: { id: face(machine).id.toUpperCase() + '/ipConfigurations/ipconfig1' } } } }
  function row(machine: FakeMachine): Data {
    const [base] = sample('azure-lista.json').value
    return { ...base, id: id(groupOf(machine).toUpperCase(), 'Microsoft.Compute/virtualMachines/' + machine.name), name: machine.name, location: machine.region, properties: { ...base.properties, vmId: machine.id.toUpperCase(), networkProfile: { networkInterfaces: [{ id: face(machine).id }] },
      storageProfile: { osDisk: { managedDisk: { id: id(groupOf(machine).toUpperCase(), 'Microsoft.Compute/disks/' + machine.name + '_os') }, ...(machine.disk === 'instance-store' ? { diffDiskSettings: { option: 'Local' } } : {}) } }, osProfile: { adminUsername: 'exemplo', customData: 'c2VncmVkbw==' } } }
  }
  function statuses(machine: FakeMachine) {
    if (state.statuses) return state.statuses
    const old = told.get(machine.id)
    if (old && old.left-- > 0) return old.statuses
    const { state: settled, moving } = cloud.look(machine), power = moving ? { starting: 'starting', stopping: 'deallocating', restarting: 'running' }[moving.shown] : ({ stopped: 'deallocated', 'stopped-billed': 'stopped' } as Data)[settled] ?? settled
    return [{ code: 'ProvisioningState/' + (moving ? 'updating' : failed.has(machine.id) ? 'failed/' + failed.get(machine.id) : 'succeeded'), time: changed.get(machine.id) ?? '2026-12-26T01:00:00+00:00' }, { code: 'PowerState/' + power }]
  }

  cloud.provide('azure-login', ({ path, body }) => {
    if (path !== '/' + tenant + '/oauth2/v2.0/token') return { status: 400, body: sample('azure-token-erro.json') }
    if (body.client_id !== client || body.client_secret !== secret || body.grant_type !== 'client_credentials' || body.scope !== 'https://management.azure.com/.default') return { status: 401, body: { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided ' + body.client_secret + '. Trace ID: x', error_codes: [7000215] } }
    state.passes.push('passe-de-teste-da-azure-' + randomUUID())
    return { body: { ...sample('azure-token-resposta.json'), expires_in: state.lasts, access_token: state.passes.at(-1) } }
  })
  cloud.provide('azure-blob', request => { state.blobs.push(request); return request.query.sig === 'assinatura-temporaria-de-teste' ? { body: state.blob ?? cloud.machines.find(item => request.path.includes(item.id))?.console.join('\r\n') ?? '' } : { status: 403, body: 'sem assinatura' } })
  cloud.provide('azure', ({ method, path, query, headers, body }) => {
    if (headers.authorization !== 'Bearer ' + state.passes.at(-1)) return error(401, 'InvalidAuthenticationToken', 'The access token is invalid.')
    if (!query['api-version']) return error(400, 'MissingApiVersionParameter')
    const running = /^\/subscriptions\/([^/]+)\/providers\/Microsoft\.Compute\/locations\/\w+\/operations\/(.+)$/.exec(path)
    if (running) {
      const found = operations.get(running[2])
      if (!state.operations) return error(403, 'AuthorizationFailed', 'The client does not have authorization to perform action Microsoft.Compute/locations/operations/read')
      return !found ? error(404, 'NotFound') : { body: found.failed ? sample('azure-sem-vaga.json') : cloud.look(found.machine).moving ? sample('azure-operacao.json') : { status: 'Succeeded' } }
    }
    const [, sub, group, rest] = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)\/providers\/(.+)$/i.exec(path) ?? []
    if (sub?.toLowerCase() !== subscription) return error(404, 'SubscriptionNotFound')
    const all = cloud.machines.filter(item => item.provider === 'azure' && groupOf(item).toLowerCase() === group.toLowerCase()), [area, kind, name, what, ...more] = rest.split('/')
    if (area === 'Microsoft.CostManagement') {
      if (cloud.settings.denied.has('CostManagement')) return error(403, 'AuthorizationFailed', 'The client does not have authorization to perform action Microsoft.CostManagement/query/read')
      if (method !== 'POST' || body?.timeframe !== 'Custom' || body.dataset?.grouping?.[0]?.name !== 'ResourceId') return error(400, 'BadRequest')
      state.bills++
      return { body: query.$skiptoken ? state.more : state.bill }
    }
    if (cloud.settings.denied.has(kind)) return error(403, 'AuthorizationFailed', 'The client ' + client + ' does not have authorization')
    if (area === 'Microsoft.Network') {
      const list: Data[] = all.map(kind === 'networkInterfaces' ? face : address)
      const found = name && list.find(item => item.name.toLowerCase() === name.toLowerCase())
      return !name ? { body: { value: list } } : found ? { body: found } : error(404, 'ResourceNotFound')
    }
    if (kind !== 'virtualMachines') return undefined
    if (!name) {
      const from = Number(query.$skiptoken ?? 0), next = from + cloud.settings.pageSize
      return { body: { value: all.slice(from, next).map(row), ...(next < all.length ? { nextLink: state.next ?? cloud.url + '/azure' + path + '?api-version=' + query['api-version'] + '&$skiptoken=' + next } : {}) } }
    }
    const machine = all.find(item => item.name.toLowerCase() === name.toLowerCase())
    if (!machine) return error(404, 'ResourceNotFound', 'The Resource was not found.')
    if (method === 'GET' && !what) return { body: row(machine) }
    if (method === 'GET' && what === 'instanceView') return { body: { statuses: statuses(machine) } }
    if (method === 'GET' && more.join('/') === 'Microsoft.Insights/metrics') return { body: sample('azure-metricas.json') }
    if (what === 'retrieveBootDiagnosticsData') return { body: { consoleScreenshotBlobUri: cloud.url + '/azure-blob/' + machine.id + '/tela.bmp?sig=assinatura-temporaria-de-teste', serialConsoleLogBlobUri: cloud.url + '/azure-blob/' + machine.id + '/console.log?sig=assinatura-temporaria-de-teste' } }
    // powerOff is here on purpose: whoever calls it finds the machine off, charged, and the test red.
    if (method !== 'POST' || !['start', 'deallocate', 'restart', 'powerOff'].includes(what)) return undefined
    if (cloud.settings.denied.has(what)) return error(403, 'AuthorizationFailed', 'The client ' + client + ' does not have authorization')
    const { moving, state: settled } = cloud.look(machine)
    if (moving) return error(409, 'OperationNotAllowed', 'Another operation is in progress.')
    if (what === 'restart' && settled !== 'running') return error(409, 'OperationNotAllowed', 'The VM is not running.')
    if (what === 'powerOff') { machine.state = 'stopped-billed'; return { status: 202 } }
    const operation = randomUUID(), lost = what === 'start' && state.full
    told.set(machine.id, { statuses: statuses(machine), left: state.stale })
    changed.set(machine.id, new Date(Date.UTC(2026, 11, 27) + operations.size * 1000).toISOString())
    operations.set(operation, { machine, failed: lost })
    if (lost) failed.set(machine.id, 'AllocationFailed'); else { failed.delete(machine.id); cloud.act(machine, what === 'deallocate' ? 'stop' : what as 'start') }
    return { status: 202, headers: { 'Azure-AsyncOperation': 'https://management.azure.com/subscriptions/' + subscription + '/providers/Microsoft.Compute/locations/' + machine.region + '/operations/' + operation + '?p=x&api-version=2026-04-01&t=1&s=assinatura-da-operacao', 'Retry-After': '10' } }
  })
  return state
}
