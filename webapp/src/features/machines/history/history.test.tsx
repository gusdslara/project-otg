import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HISTORY, type History, type Metrics, type Range } from '@/lib/contract'
import * as access from '@/features/auth/access'
import { createStore } from '@/lib/store'
import { GONE, keys, type PcStatus } from '@/live/live'
import { enter, inventory, leave, online, pc, touchScreen } from '@/test/app'
import { json } from '@/test/helpers'
import { listMachines, machine, stopped } from '@/test/machines'
import { mount } from '@/test/render'
import MeasureSheet from '../sheets/MeasureSheet'
import { broken, moments, scaleOf, summary } from './model'
import { measureItem, parseMeasure } from './window'

const GB = 1024 ** 3, MIN = 60_000
// O gráfico de verdade precisa de canvas; aqui ele conta o que recebeu, para comparar com a tabela.
vi.mock('./Chart', () => ({ default: ({ list, scale, marks }: { list: { at: number; values: ([number, number] | null)[] }[]; scale: { text(value: number): string }; marks: number[] }) => (
  <div data-testid="chart" data-marks={marks.length} data-gaps={list.filter(item => item.values.every(value => !value)).length}>{list.filter(item => item.values[0]).map(item => <i key={item.at}>{scale.text(item.values[0]![0])}|{scale.text(item.values[0]![1])}</i>)}</div>) }))

const asked: string[] = []
const now = Date.UTC(2026, 11, 20, 15)
const points: History['points'] = [[now - 5 * MIN, 4 * GB, 5 * GB], [now - 4 * MIN, 6 * GB, 7 * GB], [now - MIN, 5 * GB, 5.5 * GB]]
let reply: (url: string) => Response
beforeEach(() => {
  asked.length = 0; touchScreen(); enter(pc()); online()
  reply = url => {
    if (url.includes('machine/history')) { const params = new URL(url, 'http://x').searchParams; return json({ series: params.get('series'), range: params.get('range'), stepMs: MIN, since: now - 60 * MIN, limit: 8 * GB, points, marks: [{ at: now - 3 * MIN, what: { text: 'caddy reiniciado' } }] }) }
    if (url.endsWith('/machine')) return json({ error: 'Sem medidas.' }, 500)
    return json({ items: [] })
  }
  vi.stubGlobal('fetch', vi.fn((url: string) => { asked.push(url); return Promise.resolve(reply(url)) }))
})
afterEach(() => { leave(); vi.restoreAllMocks(); vi.unstubAllGlobals() })
const Where = () => <output data-testid="where">{useLocation().search}</output>
const open = (item: string, query = '', { protocol = 3, away = false } = {}) => mount(<><MeasureSheet pc="casa" item={item} onClose={() => {}} /><Where /></>, '/maquinas/casa?lado=medida:casa/' + item + query, queries => { listMachines(queries, [machine({ state: away ? 'offline' : 'online' })]); if (!away) queries.setQueryData(keys.inventory('casa'), inventory({ protocol })) })

it('junta as séries pelo intervalo, quebra a linha onde não houve medida e acha o pico no pico, não na média', () => {
  const list = moments([{ stepMs: MIN, points }, { stepMs: MIN, points: [[now - 5 * MIN + 400, 1, 2]] }])
  expect(list).toHaveLength(3)
  expect(list[0]!.values).toEqual([[4 * GB, 5 * GB], [1, 2]])
  expect(list[1]!.values[1]).toBeNull()
  expect(broken(list, MIN).map(item => item.values[0] === null)).toEqual([false, false, true, false])
  expect(summary(list, 0)).toEqual({ average: 5 * GB, peak: 7 * GB, peakAt: now - 4 * MIN })
  expect(summary([], 0)).toBeUndefined()
})
it('a escala tem o teto da máquina, e a de um projeto o do que ele usou', () => {
  expect(scaleOf('ram', 7 * GB, 8 * GB, false)).toMatchObject({ unit: 'GB', top: 8 })
  expect(scaleOf('ram', 700 * 1024 ** 2, undefined, true).unit).toBe('MB')
  expect(scaleOf('cpu', 40, undefined, false).top).toBe(100)
  expect(scaleOf('cpu', 4, undefined, true).top).toBeLessThan(10)
  expect(scaleOf('disk', 85, undefined, false)).toMatchObject({ unit: '%', top: 100 })
  expect(scaleOf('disk', 85, undefined, true).unit).toBe('B')
})
it('o endereço leva a medida e, se houver, o projeto', () => {
  expect(parseMeasure(measureItem('disk', 'p-loja'))).toEqual({ kind: 'disk', project: 'p-loja' })
  expect(parseMeasure('net')).toEqual({ kind: 'net' })
  expect(parseMeasure('inventada')).toEqual({ kind: 'ram' })
})
it('a tabela mostra os mesmos números do gráfico, do mais novo para o mais velho', async () => {
  open('ram')
  const chart = await screen.findByTestId('chart')
  const drawn = [...chart.querySelectorAll('i')].map(item => item.textContent!.split('|'))
  expect(drawn).toHaveLength(3)
  expect(chart.dataset).toMatchObject({ marks: '1', gaps: '1' })
  expect(screen.getByText('caddy reiniciado', { exact: false })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Ver em tabela' }))
  const table = screen.getByRole('table')
  expect(within(table).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))).toEqual(drawn.reverse())
  expect(within(table).getAllByRole('columnheader').map(item => item.textContent)).toEqual(['Hora', 'Média', 'Pico'])
})
it.each(HISTORY.machine.ranges)('a janela %s da máquina abre pelo endereço', async range => {
  open('cpu', '&janela=' + range)
  await waitFor(() => expect(asked.join('\n')).toContain('series=cpu&range=' + range))
  const label = { '1h': '1 hora', '24h': '24 horas', '7d': '7 dias', '30d': '30 dias', '1y': '1 ano' }[range]
  expect(screen.getByRole('tab', { name: label, selected: true })).toBeTruthy()
})
it.each(HISTORY.project.ranges)('a janela %s do projeto abre pelo endereço, só com o que se guarda dele', async range => {
  open('ram/p1', '&janela=' + range)
  await waitFor(() => expect(asked.some(url => url.includes('series=ram&range=' + range + '&project=p1'))).toBe(true))
  expect(screen.queryByText('1 ano')).toBeNull()
  // Quem usa a máquina inteira não é assunto do painel de um projeto.
  expect(screen.queryByText('Quem usa agora')).toBeNull()
})
it('um ano não vale para projeto: cai na janela padrão em vez de pedir o que responde 400', async () => {
  open('ram/p1', '&janela=1y')
  await waitFor(() => expect(asked.some(url => url.includes('range=24h'))).toBe(true))
  expect(asked.some(url => url.includes('range=1y'))).toBe(false)
})
it('trocar a janela troca o endereço e mantém o painel', async () => {
  open('ram')
  await screen.findByTestId('chart')
  fireEvent.click(screen.getByText('7 dias'))
  await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('janela=7d'))
  expect(screen.getByTestId('where').textContent).toContain('lado=medida')
})
it('a rede tem duas séries, cada uma com o seu nome, e a unidade no cabeçalho da tabela', async () => {
  open('net')
  expect(await screen.findByText('Recebendo')).toBeTruthy()
  expect(screen.getByText('Enviando')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Ver em tabela' }))
  expect(screen.getByRole('columnheader', { name: 'Recebendo (MB/s)' })).toBeTruthy()
  expect(within(screen.getByRole('table')).getAllByRole('cell').some(cell => cell.textContent?.includes('MB/s'))).toBe(false)
})
it('sem histórico ainda, diz desde quando se mede; com erro, oferece tentar de novo e o resto do painel fica', async () => {
  const usual = reply
  reply = url => url.includes('machine/history') ? json({ series: 'ram', range: '24h', stepMs: MIN, since: now, points: [], marks: [] }) : usual(url)
  const first = open('ram')
  expect(await screen.findByText(/Ainda não há histórico para esta janela/)).toBeTruthy()
  first.unmount()
  reply = url => url.includes('machine/history') ? json({ error: 'O banco de medidas está ocupado.' }, 500) : usual(url)
  open('ram')
  expect(await screen.findByRole('button', { name: 'Tentar de novo' })).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Quem usa agora' })).toBeTruthy()
  reply = usual
  await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
  expect(await screen.findByTestId('chart')).toBeTruthy()
})
it('a máquina sem conexão e a de OTG antigo dizem o motivo e não são consultadas', () => {
  vi.mocked(access.liveFor).mockReturnValue({ device: pc(), skew: 0, status: createStore({ link: 'offline', lastSync: 0 }), on: () => () => {} } as never)
  const first = open('ram', '', { away: true })
  expect(screen.getByText(/Sem conexão/)).toBeTruthy()
  expect(screen.queryByTestId('chart')).toBeNull()
  first.unmount()
  online()
  open('ram', '', { protocol: 2 })
  expect(screen.getAllByText(/OTG/).length).toBeGreaterThan(0)
  expect(asked.filter(url => url.includes('history'))).toEqual([])
})
/** A máquina manda estas medidas; status é a conexão, que o teste pode derrubar. */
function measuring(change: Partial<Metrics>, at = Date.now(), skew = 0) {
  const status = createStore<PcStatus>({ link: 'live', lastSync: 0 })
  vi.mocked(access.liveFor).mockReturnValue({ device: pc(), skew, status, live: createStore({ metrics: { at, ...change } }), on: () => () => {}, fetchInventory: async () => inventory({ protocol: 3 }) } as never)
  return status
}
/** O último ponto guardado, 14 h atrás. */
const old = (series: string, average: number, limit: number) => { const last = Date.now() - 14 * 3_600_000, usual = reply; reply = url => url.includes('machine/history') ? json({ series, range: '1y', stepMs: 14 * 3_600_000, since: last - 28 * 3_600_000, limit, points: [[last - 14 * 3_600_000, average, average], [last, average, average]], marks: [] }) : usual(url) }
const figure = (name: string) => screen.queryByText(name, { selector: 'dt' })?.nextElementSibling?.textContent
it('"Agora" é a leitura ao vivo, também no disco; a média guardada nunca passa por ela', async () => {
  old('disk', 50, 100)
  measuring({ disks: { value: [{ mount: '/dados', used: 10 * GB, total: 100 * GB }, { mount: '/', used: 180 * GB, total: 194 * GB }], at: Date.now() } })
  open('disk', '&janela=1y')
  await screen.findByTestId('chart')
  expect(figure('Agora')).toBe('93%')
})
it('a medida desconhecida não vira "Agora": diz o motivo e, à parte, a última média com a hora dela', async () => {
  old('ram', 4 * GB, 8 * GB)
  measuring({ ram: { unknown: 'error' } })
  open('ram', '&janela=1y')
  await screen.findByTestId('chart')
  expect(screen.getByText('A última leitura falhou.')).toBeTruthy()
  expect(figure('Agora')).toBeUndefined()
  expect(figure('Última média')).toMatch(/^4 GB.*às \d\d:\d\d$/)
})
it('a leitura ao vivo que parou diz há quanto tempo, no relógio da máquina', async () => {
  const ram = { value: { used: 16.1 * GB, total: 32 * GB }, at: 0 }
  measuring({ ram }, Date.now() - 3 * 3_600_000)
  const first = open('ram')
  await screen.findByTestId('chart')
  expect(figure('Agora')).toBeUndefined()
  expect(figure('Última medida')).toBe('16,1 GBhá 3 h')
  first.unmount()
  // Relógio da máquina 10 min atrasado: a medida dela é de agora.
  measuring({ ram }, Date.now() - 600_000, -600_000)
  open('ram')
  await screen.findByTestId('chart')
  expect(figure('Agora')).toBe('16,1 GB')
})
it('a máquina que cai com o histórico aberto: o que já foi lido fica, com a hora, e a tabela funciona', async () => {
  const status = measuring({ ram: { value: { used: 5 * GB, total: 8 * GB }, at: 1 } })
  open('ram')
  await screen.findByTestId('chart')
  act(() => status.set({ link: 'live', lastSync: 0, error: GONE }))
  expect(await screen.findByText(/^Sem conexão\. Medidas lidas até /)).toBeTruthy()
  expect(screen.getByTestId('chart')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Ver em tabela' }))
  expect(screen.getByRole('table')).toBeTruthy()
  // Uma janela que não tinha sido lida não tem o que mostrar, nem botão que não faz nada.
  fireEvent.click(screen.getByText('7 dias'))
  expect(await screen.findByRole('button', { name: 'Como reconectar' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Ver em/ })).toBeNull()
})
const ranges: Range[] = ['1h', '24h', '7d', '30d', '1y']
it('as cinco janelas da máquina estão na tela', () => { open('load'); expect(HISTORY.machine.ranges).toEqual(ranges); for (const name of ['1 hora', '24 horas', '7 dias', '30 dias', '1 ano']) expect(screen.getByText(name)).toBeTruthy() })
it('com a máquina parada, os gráficos vêm do que o painel guardou, sem perguntar nada a ela', async () => {
  vi.mocked(access.liveFor).mockReturnValue({ device: pc(), skew: 0, status: createStore<PcStatus>({ link: 'offline', lastSync: 1, error: GONE }), on: () => () => {} } as never)
  const kept = reply
  reply = url => url.includes('/v1/machines/casa/history') ? kept(url.replace('machines/casa/history', 'machine/history')) : url.includes('/pc/casa/') ? json({ error: 'Máquina sem conexão.' }, 503) : kept(url)
  mount(<MeasureSheet pc="casa" item="ram" onClose={() => {}} />, '/', queries => listMachines(queries, [stopped()]))
  expect((await screen.findByTestId('chart')).querySelectorAll('i')).toHaveLength(3)
  expect(screen.getByText(/^Parada\. Medidas lidas até /)).toBeVisible()
  expect(asked.filter(url => url.includes('history'))).toEqual([expect.stringMatching(/^\/v1\/machines\/casa\/history\?series=ram&range=/)])
})
