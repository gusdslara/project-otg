import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PowerView } from '../../../../shared/power'
import { awayLabel, forcesRestart, isAsleep, isAway, momentOf, offText } from './moment'
import { guides, offered } from './providers'
import { machine } from '@/test/machines'

const at = 1_800_000_000_000, power = (more: Partial<PowerView> = {}): PowerView => ({ state: 'running', at, billing: 'continues', ip: 'keeps', can: { start: { ready: false, reason: null }, stop: { ready: false, reason: null }, restart: { ready: false, reason: null }, log: { ready: false, reason: null } }, ...more })
const flow = (action: 'start' | 'stop' | 'restart', step: NonNullable<PowerView['flow']>['step']): Partial<PowerView> => ({ flow: { action, step, since: at } })

describe('o que o bloco da máquina mostra do provedor', () => {
  it('ligada e em paz, nada; sem provedor, a regra de sempre', () => {
    expect(momentOf({ state: 'online', power: power() })).toBeUndefined()
    expect([momentOf({ state: 'offline' }), isAway({ state: 'offline' })]).toEqual([undefined, false])
    // Ligada para o provedor e calada para o OTG: continua "Sem conexão".
    expect(isAway({ state: 'offline', power: power() })).toBe(false)
  })
  it('a conexão daqui vale mais que uma leitura antiga do provedor', () => {
    expect(momentOf({ state: 'online', power: power({ state: 'stopped' }) })).toBeUndefined()
    expect(momentOf({ state: 'offline', power: power({ state: 'stopped' }) })).toBe('resting')
  })
  it('parada, suspensa e parada e cobrada são o mesmo descanso', () => {
    for (const state of ['stopped', 'stopped-billed', 'suspended'] as const) expect([isAway({ state: 'offline', power: power({ state }) }), awayLabel({ state: 'offline', power: power({ state }) })]).toEqual([true, { stopped: 'parada', 'stopped-billed': 'desligada, mas cobrando', suspended: 'suspensa' }[state]])
    expect(awayLabel({ state: 'offline', power: power({ state: 'unknown' }) })).toBe('sem conexão')
    expect(awayLabel({ state: 'waiting' })).toBe('ainda sem o OTG')
  })
  it('parada, ligando ou parando nunca é "sem conexão"; calada ou apagada no provedor é', () => {
    const say = (more: Partial<PowerView>) => { const item = { state: 'offline' as const, power: power(more) }; return [isAsleep(item), awayLabel(item), offText(item)] }, off = 'A máquina não está ligada agora.', gone = 'A máquina está sem conexão.'
    expect(say({ state: 'stopped' })).toEqual([true, 'parada', off])
    expect(say({ state: 'starting' })).toEqual([true, 'ligando', off])
    expect(say({ state: 'stopped', ...flow('start', 'machine') })).toEqual([true, 'ligando', off])
    expect(say({ state: 'running', ...flow('stop', 'machine') })).toEqual([true, 'parando', off])
    expect(say({ state: 'running', ...flow('restart', 'otg') })).toEqual([true, 'reiniciando', off])
    expect(say({ state: 'running' })).toEqual([false, 'sem conexão', gone])
    expect(say({ state: 'deleted' })).toEqual([false, 'sem conexão', gone])
  })
  it('só o Google, e só quando o sistema dela não pode, reinicia na força', () => {
    const on = machine({ state: 'online', power: power({ provider: 'google' }), can: ['system.manage'], features: { admin: { ready: true } } as never })
    expect([forcesRestart(on), forcesRestart({ ...on, state: 'offline' }), forcesRestart({ ...on, can: [] }), forcesRestart({ ...on, state: 'offline', power: power({ provider: 'azure' }) })]).toEqual([false, true, true, false])
  })
  it('esperando para parar ela ainda serve; depois do pedido, não', () => {
    expect(isAway({ state: 'online', power: power(flow('stop', 'preparing')) })).toBe(false)
    for (const step of ['asked', 'machine'] as const) expect(isAway({ state: 'online', power: power(flow('stop', step)) })).toBe(true)
  })
  it('sem confirmação e recusa não escondem uma máquina que responde', () => {
    expect([momentOf({ state: 'online', power: power(flow('stop', 'late')) }), isAway({ state: 'online', power: power(flow('stop', 'late')) })]).toEqual(['late', false])
    expect([momentOf({ state: 'offline', power: power(flow('start', 'refused')) }), isAway({ state: 'offline', power: power(flow('start', 'refused')) })]).toEqual(['refused', true])
  })
})

it('a política da tela é a mesma de docs/nuvem.md, e só se oferece o que funciona', () => {
  const doc = readFileSync(join(import.meta.dirname, '../../../../docs/nuvem.md'), 'utf8')
  expect(offered).toEqual(['hostinger', 'magalu', 'aws-ec2', 'aws-lightsail', 'azure', 'google'])
  for (const { id, code } of offered.flatMap(provider => guides[provider]!.policies)) expect(new RegExp('```\\w+ ' + id + '\\n([^`]+)\\n```').exec(doc)?.[1], id).toBe(code)
  // A da Hostinger não tem tamanho menor, e a tela diz isso.
  expect([guides.hostinger!.policies, guides.hostinger!.warning]).toEqual([[], expect.stringContaining('pode tudo')])
})
