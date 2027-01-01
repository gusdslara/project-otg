import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ALERT_LIMITS, CAPABILITIES, CHANNEL_PATHS, EVENT_RULES, HISTORY, HOST_ROUTES, KANBAN_ROUTES, LOCAL_OWNER, OPERATIONS, RELAY_ROUTES, ROLES, reaches,
  type OpsInput, type Principal, type Rule,
} from '../shared/contract.ts'

type Who = Pick<Principal, 'id' | 'role' | 'projects' | 'folders'>
const admin: Who = { id: 'ana', role: 'admin', projects: '*', folders: [] }
const whole: Who = { id: 'bruno', role: 'dev', projects: '*', folders: [] }
const single: Who = { id: 'carla', role: 'dev', projects: ['loja'], folders: ['/home/dev/api'] }
const local: Who = { id: LOCAL_OWNER, role: 'admin', projects: '*', folders: [] }

test('a conversa geral é só de quem abriu', () => {
  const talk = { general: true, owner: 'bruno' }
  assert.deepEqual([admin, whole, single, local].map(who => reaches(who, talk)), [false, true, false, true])
  assert.deepEqual([admin, whole, single, local].map(who => reaches(who, { general: true, owner: null })), [true, false, false, true])
})

test('o que não é de projeto nenhum é de quem tem a máquina inteira', () => {
  assert.deepEqual([admin, whole, single].map(who => reaches(who, { project: null })), [true, true, false])
  assert.equal(reaches(single, { project: null, owner: 'carla' }), false)
})

test('projeto e pasta limitam o alcance, sem confundir nomes parecidos', () => {
  assert.equal(reaches(single, { project: 'loja' }), true)
  assert.equal(reaches(single, { project: 'outro', owner: 'carla' }), false)
  assert.equal(reaches(single, { path: '/home/dev/api/src' }), true)
  assert.equal(reaches(single, { path: '/home/dev/api-antiga' }), false)
})

const rules = (table: Record<string, Rule | { actions: Record<string, Rule> }>) =>
  Object.entries(table).flatMap(([route, rule]): [string, Rule][] => 'actions' in rule ? Object.entries(rule.actions).map(([action, item]) => [route + ' ' + action, item]) : [[route, rule]])

test('cada trava cobre todas as rotas que fazem o mesmo', () => {
  const locked = (lock: string) => rules(HOST_ROUTES).filter(([, rule]) => rule.lock === lock).map(([name]) => name).sort()
  assert.deepEqual(locked('ops'), [
    'POST dev configure', 'POST dev down', 'POST dev restart', 'POST dev up', 'POST dns local-expose', 'POST dns local-unexpose', 'POST files write',
    'POST git commit', 'POST git discard', 'POST git pull', 'POST git push', 'POST git stage', 'POST git unstage', 'POST machine prepare-stop', 'POST ops run', 'POST projects clone', 'POST projects publish', 'POST projects test',
    'POST runtime container', 'POST runtime start-dev', 'POST runtime stop-process', 'POST runtime tunnel-open', 'POST settings', 'POST storage use',
  ])
  assert.deepEqual(locked('desktop'), ['POST desktop open'])
  assert.ok(rules(HOST_ROUTES).filter(([name]) => name.startsWith('POST terminal ')).every(([, rule]) => rule.lock === 'terminal' && rule.elevate === 'hour'))
  assert.equal(rules(HOST_ROUTES).find(([name]) => name === 'POST runtime container')?.[1].elevate, 'fresh')
})

test('credencial pareada por código não abre pessoas, registro nem cadastro de máquinas', () => {
  const managed = rules(RELAY_ROUTES).filter(([, rule]) => ['users.manage', 'audit.view', 'machines.manage'].includes(rule.can ?? ''))
  assert.ok(managed.length >= 14)
  assert.deepEqual(managed.filter(([, rule]) => !rule.account).map(([name]) => name), [])
  assert.equal(RELAY_ROUTES['GET machines'].account, undefined)
})

test('regra por máquina: só em rota do relay que é de uma máquina, e nunca aberta nem de aparelho pareado', () => {
  const marked = Object.entries(RELAY_ROUTES).filter(([, rule]) => rule.machine)
  assert.deepEqual(marked.filter(([key, rule]) => !/^\w+ machines\/:id\//.test(key) || !rule.account || rule.open || !rule.can).map(([key]) => key), [])
  assert.deepEqual(Object.keys(RELAY_ROUTES).filter(key => /^\w+ machines\/:id\//.test(key) && !RELAY_ROUTES[key].machine), [])
  assert.deepEqual([...rules(HOST_ROUTES), ...rules(KANBAN_ROUTES)].filter(([, rule]) => rule.machine), [])
})

test('ligar, parar e reiniciar: do administrador, e do Desenvolvedor só quando somado à máquina', () => {
  const holds = (role: keyof typeof ROLES) => [ROLES[role].can.includes('machines.power'), ROLES[role].grantable.includes('machines.power')]
  assert.deepEqual([holds('admin')[0], holds('dev'), holds('qa'), holds('support'), holds('sales')], [true, [false, true], [false, false], [false, false], [false, false]])
  // O que para a máquina ou mexe numa conta do provedor pede uma senha de agora; ligar, a da última hora; a prévia não muda nada.
  const elevate = (key: string) => RELAY_ROUTES[key].elevate
  for (const key of ['POST cloud/accounts', 'PATCH cloud/accounts/:id', 'DELETE cloud/accounts/:id', 'POST machines/:id/cloud', 'PATCH machines/:id/power', 'POST machines/:id/power/run', 'POST machines/:id/snapshots', 'POST names/run']) {
    assert.deepEqual([elevate(key), RELAY_ROUTES[key].audit], ['fresh', true], key)
  }
  assert.deepEqual([elevate('POST machines/:id/power/start'), elevate('POST machines/:id/power/plan')], ['hour', undefined])
})

test('aparelhos por adb: de fábrica só o administrador, o Desenvolvedor por concessão, e com senha de agora para parear e para começar um prazo', () => {
  const holds = (role: keyof typeof ROLES) => [ROLES[role].can.includes('devices.connect'), ROLES[role].grantable.includes('devices.connect')]
  assert.deepEqual([holds('admin')[0], holds('dev'), holds('qa'), holds('support'), holds('sales')], [true, [false, true], [false, false], [false, false], [false, false]])
  const mine = Object.fromEntries(rules(HOST_ROUTES).filter(([name]) => name.includes(' devices/adb')).map(([name, { can, elevate, lock, audit, feature }]) => [name, [can, elevate, lock, audit, feature]]))
  assert.deepEqual(mine, {
    'GET devices/adb': ['devices.connect', undefined, undefined, undefined, 'devices'],
    'POST devices/adb pair': ['devices.connect', 'fresh', 'devices', true, 'devices'], 'POST devices/adb open': ['devices.connect', 'fresh', 'devices', true, 'devices'],
    'POST devices/adb resume': ['devices.connect', undefined, 'devices', undefined, 'devices'], 'POST devices/adb close': ['devices.connect', undefined, undefined, true, 'devices'],
  })
  assert.deepEqual(EVENT_RULES.devices, { can: 'devices.connect', by: 'machine', since: 3 })
  assert.equal(new Set(Object.values(CHANNEL_PATHS)).size, Object.keys(CHANNEL_PATHS).length)
})

test('toda permissão citada existe e todo papel só soma o que não tem', () => {
  const cited = [...rules(HOST_ROUTES), ...rules(KANBAN_ROUTES), ...rules(RELAY_ROUTES)].map(([, rule]) => rule.can)
  for (const can of [...cited, ...Object.values(EVENT_RULES).map(rule => rule.can), ...Object.values(OPERATIONS).map(rule => rule.can)]) assert.ok(can === null || CAPABILITIES.includes(can), String(can))
  for (const role of Object.values(ROLES)) assert.deepEqual(role.grantable.filter(can => role.can.includes(can)), [])
})

test('operações: nenhuma sem prévia, e criar usuário Linux exige cuidar de máquinas', () => {
  assert.ok(Object.values(OPERATIONS).every(rule => rule.level === 2 || rule.level === 3))
  assert.equal(OPERATIONS['machine.user'].can, 'machines.manage')
  const plan: OpsInput = { action: 'plan', op: 'machine.user', params: { login: 'bruno', machine: 'vps-dev-bruno' } }
  const run: OpsInput = { action: 'run', plan: 'p1', code: 'segredo' }
  // @ts-expect-error o código de ativação só viaja em run
  const wrong: OpsInput = { action: 'plan', op: 'machine.user', params: { login: 'bruno', machine: 'vps-dev-bruno', code: 'segredo' } }
  assert.ok(plan && run && wrong)
})

test('limites e janelas: os do design, e projeto guarda menos que a máquina', () => {
  assert.deepEqual(ALERT_LIMITS, { load: [1, 2], ram: [80, 90], swap: [50, 80], disk: [80, 90] })
  assert.ok(HISTORY.project.ranges.length < HISTORY.machine.ranges.length)
  assert.ok(HISTORY.project.series.every(item => HISTORY.machine.series.includes(item)))
})
