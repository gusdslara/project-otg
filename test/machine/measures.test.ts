import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { Series } from '../../shared/contract.ts'
import { createHistory } from '../../src/machine/history.ts'
import { createMeter, parseMeminfo, parseMounts, parseNet, parseStat } from '../../src/machine/metrics.ts'
import { createSystem, valueOf } from '../../src/machine/system.ts'
import { person } from '../people.ts'
import { sample, START, world } from './world.ts'

const HOUR = 3_600_000, DAY = 24 * HOUR

test('as medidas saem das amostras de /proc com os números certos', async () => {
  const a = await world()
  try {
    const first = (await a.get('machine')).body.metrics
    assert.deepEqual([first.cpu, first.net], [{ unknown: 'pending' }, { unknown: 'pending' }], 'uma leitura só ainda não diz o uso')
    const meter = createMeter(a.sys), KB = 1024
    await meter.sample()
    a.second()
    await meter.sample()
    const now = meter.now()
    assert.equal(valueOf(now.cpu), 40)
    assert.deepEqual(valueOf(now.load), { one: 0.5, five: 0.4, cores: 2 })
    assert.deepEqual(valueOf(now.ram), { used: 12_288_000 * KB, total: 16_384_000 * KB })
    assert.deepEqual(valueOf(now.swap), { used: 1_024_000 * KB, total: 4_096_000 * KB })
    assert.deepEqual(valueOf(now.net), { down: 50_000, up: 10_000 }, 'só a placa de verdade, sem as pontes do Docker')
    assert.deepEqual(valueOf(now.disks)!.map(disk => disk.mount), ['/', '/mnt/dados antigos'])
    assert.equal('last' in valueOf(now.net)!, false)
    assert.deepEqual(valueOf(meter.full().net)!.last!.at(-1), [50_000, 10_000])
  } finally { await a.close() }
})

test('os leitores aguentam texto cortado e kernel antigo', () => {
  assert.equal(parseStat('intr 1'), undefined)
  assert.deepEqual(parseMeminfo('MemTotal: 100 kB\nMemFree: 10 kB\nBuffers: 5 kB\nCached: 25 kB\n'), { ram: { used: 60 * 1024, total: 100 * 1024 }, swap: undefined })
  assert.deepEqual(parseMounts('1 0 0:1 / / rw - overlay overlay rw'), ['/'])
  assert.equal(parseNet('lo: 1 0 0 0 0 0 0 0 1 0 0 0 0 0 0 0', () => false), undefined)
})

test('sem Docker, systemd e /proc a máquina responde com o motivo, nunca com zero', async () => {
  const a = await world({ docker: false, caddy: false, systemd: false, proc: false, own: { disk: async () => { throw new Error('não há') } } })
  try {
    const { status, body } = await a.get('machine')
    assert.equal(status, 200)
    for (const name of ['load', 'cpu', 'ram', 'swap', 'disks', 'net']) {
      assert.ok(!('value' in body.metrics[name]), name)
      assert.ok(['unsupported', 'denied', 'error'].includes(body.metrics[name].unknown) && body.metrics[name].why.text.length > 10, name)
    }
    for (const name of ['metrics', 'docker', 'services', 'caddy']) { assert.equal(body.machine.features[name].ready, false, name); assert.match(body.machine.features[name].reason, /[a-z]{4}/); assert.doesNotMatch(body.machine.features[name].reason, /Atualize/) }
    assert.deepEqual(body.alerts, [], 'não saber do swap não é não ter swap')
    for (const [path, query] of [['machine/units', {}], ['machine/consumers', { of: 'cpu' }], ['machine/space', {}], ['machine/history', { series: 'cpu', range: '1h' }]] as const) assert.equal((await a.get(path, query)).status, 200, path)
  } finally { await a.close() }
})

test('no Termux a medida bloqueada diz que foi o Android', async () => {
  const sys = createSystem({ root: '/nao-existe', home: '/tmp', env: { TERMUX_VERSION: '1', PATH: '' }, now: () => START, disk: async () => ({ used: 1, total: 2 }), run: async () => ({ code: null, out: '', err: '' }),
    os: { cores: () => 8, load: () => [0, 0, 0], memory: () => ({ free: 5, total: 10 }), times: () => ({ idle: 0, total: 0 }), interfaces: () => ({}), uid: () => 1, user: () => 'u' } })
  const meter = createMeter(sys)
  await meter.sample()
  const now = meter.now() as unknown as Record<string, { why?: { text: string }; value?: unknown }>
  for (const name of ['load', 'cpu', 'net']) assert.match(now[name].why!.text, /Android/)
  assert.deepEqual(now.ram.value, { used: 5, total: 10 })
  assert.match(now.battery.why!.text, /Termux:API/)
  sys.close()
})

test('a bateria e a temperatura aparecem só onde existem', async () => {
  const a = await world()
  try {
    const read = async () => { const meter = createMeter(a.sys); await meter.sample(); return meter.now() }
    const none = await read()
    assert.ok(!('battery' in none) && !('temperature' in none))
    for (const [name, value] of Object.entries({ type: 'Battery', capacity: '37', status: 'Discharging' })) a.put('sys/class/power_supply/BAT0/' + name, value + '\n')
    a.put('sys/class/hwmon/hwmon0/name', 'coretemp\n'); a.put('sys/class/hwmon/hwmon0/temp1_input', '61000\n')
    const some = await read()
    assert.deepEqual([valueOf(some.battery), valueOf(some.temperature)], [{ percent: 37, charging: false, plugged: false }, 61])
  } finally { await a.close() }
})

test('as janelas do histórico guardam média, pico e o buraco, da máquina e do projeto', () => {
  const history = createHistory(':memory:'), end = Date.UTC(2026, 11, 26), start = end - 40 * DAY, gap: [number, number] = [end - 30 * 60_000, end - 20 * 60_000]
  // A measure each ten minutes, with a peak in each hour, and each minute in the last day. There is nothing for ten minutes.
  for (let at = start; at < end;) {
    if (at < gap[0] || at >= gap[1]) for (const project of ['', 'loja']) { history.add(project, 'cpu', at % HOUR === 0 ? 90 : 10, at); history.add(project, 'cpu', at % HOUR === 0 ? 70 : 10, at + 30_000) }
    at += end - at > DAY ? 10 * 60_000 : 60_000
    history.tick(at)
  }
  const step = { '1h': 60_000, '24h': 60_000, '7d': 600_000, '30d': HOUR } as const, span = { '1h': HOUR, '24h': DAY, '7d': 7 * DAY, '30d': 30 * DAY } as const
  for (const project of ['', 'loja']) for (const range of ['1h', '24h', '7d', '30d'] as const) {
    const { points, stepMs, since } = history.points(project, 'cpu', range, end - 1)
    assert.equal(stepMs, step[range]); assert.ok(since >= end - span[range] - stepMs)
    assert.ok(points.every(([at], index) => at % stepMs === 0 && (!index || at > points[index - 1][0])), range + ' em ordem')
    assert.ok(points.every(([, average, peak]) => average <= peak))
    assert.equal(Math.max(...points.map(([, , peak]) => peak)), 90, range + ' guarda o pico')
    assert.equal(points.filter(([at]) => at >= gap[0] && at < gap[1]).length, 0, range + ' não inventa ponto no buraco')
    if (stepMs === 60_000) assert.equal(points.find(([at]) => at % HOUR === 0)![1], 80, 'a média do minuto')
  }
  const count = (range: '1h' | '7d' | '30d') => history.points('', 'cpu', range, end - 1).points.length
  // The window starts in the middle of a step, which comes whole: 61 minutes and 1009 steps, less the hole.
  assert.deepEqual([count('1h'), count('7d'), count('30d')], [51, 1008, 720])
  // Six measures in each older hour: (80 + 5 × 10) / 6.
  assert.equal(history.points('', 'cpu', '30d', end - 1).points[0][1], 21.67)
  const year = history.points('', 'cpu', '1y', end - 1)
  assert.ok(year.points.length >= 159 && year.since === start, 'começa na primeira medida')
  assert.equal(history.points('loja', 'cpu', '1y', end - 1).points.filter(([at]) => at < end - DAY).length, 0, 'o projeto não tem um ano')
  const kept = history.size()
  assert.ok(kept < 10_000, 'o arquivo não cresce sem fim: ' + kept)
  history.forget('loja')
  assert.deepEqual(history.points('loja', 'cpu', '7d', end).points, [])
  assert.ok(history.points('', 'cpu', '7d', end).points.length)
  history.close()
})

test('o histórico volta depois de reiniciar, e um arquivo estragado recomeça', () => {
  const folder = mkdtempSync(join(tmpdir(), 'otg-h-')), file = join(folder, 'metrics.db')
  try {
    let history = createHistory(file)
    history.add('', 'ram', 5, START); history.close()
    history = createHistory(file)
    assert.deepEqual(history.points('', 'ram', '1h', START + 60_000).points, [[START, 5, 5]])
    history.close()
    writeFileSync(file, 'isto não é um banco'.repeat(500))
    history = createHistory(file)
    history.add('', 'ram', 7, START); history.tick(START + 60_000)
    assert.equal(history.points('', 'ram', '1h', START + 60_000).points.length, 1)
    history.close()
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('a rota do histórico confere série, janela e alcance', async () => {
  const a = await world()
  try {
    const dev = person('dev', { projects: ['loja'] }), ask = (series: Series, range: string, project?: string) => a.get('machine/history', { series, range, ...(project ? { project } : {}) }, dev)
    for (const range of ['1h', '24h', '7d', '30d']) assert.equal((await ask('ram', range, 'loja')).status, 200, range)
    assert.equal((await ask('load', '1y')).status, 200)
    assert.equal((await ask('ram', '1y', 'loja')).status, 400)
    assert.equal((await ask('load', '1h', 'loja')).status, 400)
    assert.equal((await ask('ram', '2h')).status, 400)
    assert.equal((await ask('ram', '1h', 'blog')).status, 404)
    assert.equal((await ask('ram', '1h', 'nada')).status, 404)
    await a.get('machine')
    assert.equal((await ask('ram', '1h')).body.limit, 16_384_000 * 1024)
    assert.equal((await ask('load', '1h')).body.limit, 2)
  } finally { await a.close() }
})
