import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onUnauthorized } from '@/lib/api'
import { feed, settle } from '@/test/helpers'
import { GONE, HostLive, KanbanLive, keys } from './live'

const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const device = { id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 'tk' }
beforeEach(() => { vi.useFakeTimers(); fetcher.mockReset(); vi.stubGlobal('fetch', fetcher) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); onUnauthorized(() => {}) })

it('401 no fluxo de eventos do PC avisa que a credencial venceu (o app Android mostra "entrar de novo")', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockResolvedValue(new Response(null, { status: 401 }))
  const live = new HostLive(device, new QueryClient())
  await settle()
  expect(live.status.get().link).toBe('unauthorized')
  expect(expired).toHaveBeenCalledTimes(1)
  expect(expired).toHaveBeenCalledWith(device)
  live.close()
})
it('401 no fluxo do Kanban avisa do mesmo jeito', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockResolvedValue(new Response(null, { status: 401 }))
  const live = new KanbanLive(device, new QueryClient())
  await settle()
  expect(expired).toHaveBeenCalledWith({ prefix: '', token: 'tk' })
  live.close()
})
it('PC desligado (503) ou queda não contam como credencial vencida', async () => {
  const expired = vi.fn(); onUnauthorized(expired)
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValue(feed().response)
  const live = new HostLive(device, new QueryClient())
  await settle(20_000)
  expect(live.status.get().link).toBe('live')
  expect(expired).not.toHaveBeenCalled()
  live.close()
})
it('machine.live guarda as medidas do momento, sem contar como evento do histórico', async () => {
  const stream = feed()
  fetcher.mockResolvedValueOnce(stream.response).mockResolvedValue(feed().response)
  const live = new HostLive(device, new QueryClient())
  await settle()
  expect(fetcher.mock.calls[0]![0]).toContain('events?v=3')
  stream.send({ type: 'hello', epoch: 'E1', seq: 4 })
  const metrics = { at: 1, cpu: { value: 12 } }
  stream.send({ type: 'machine.live', metrics, projects: { p1: { cpu: { value: 3 } } } })
  await settle(50)
  expect(live.live.get()).toEqual({ metrics, projects: { p1: { cpu: { value: 3 } } } })
  stream.close()
  await settle(20_000)
  // Volta de onde parou: a medida não adiantou o número.
  expect(fetcher.mock.calls.map(call => call[0]).filter(url => url.includes('/events')).at(-1)).toContain('after=4')
  live.close()
})
it('o relay conta que a máquina caiu e o fluxo dele continua aberto: uma leitura nova confirma e a tela diz "sem conexão"', async () => {
  let answer = Response.json({ projects: [], sessions: [], pending: [] })
  const stream = feed()
  fetcher.mockImplementation(async url => url.includes('/events') ? stream.response : answer.clone())
  const queries = new QueryClient(), live = new HostLive(device, queries)
  const watching = new QueryObserver(queries, { queryKey: keys.inventory('casa'), queryFn: () => live.fetchInventory(), retry: false }).subscribe(() => {})
  await settle()
  expect(live.status.get().link).toBe('live')
  expect(live.status.get().error).toBeUndefined()
  const reads = () => fetcher.mock.calls.filter(([url]) => url.endsWith('/inventory')).length, before = reads()
  answer = Response.json({ error: 'fora', offline: true }, { status: 503 })
  live.doubt()
  await settle()
  expect(live.status.get()).toMatchObject({ link: 'live', error: GONE })
  // Já se sabe: a próxima lista do relay não pede outra leitura.
  live.doubt()
  await settle()
  expect(reads()).toBe(before + 1)
  watching(); live.close()
})
it('a máquina recomeçou (reset): projetos, avisos, unidades e tarefas são lidos de novo, além das sessões; os de outra máquina ficam', async () => {
  const stream = feed(), queries = new QueryClient()
  fetcher.mockResolvedValue(stream.response)
  const wanted = [keys.inventory('casa'), keys.machine('casa', 'projects'), keys.machine('casa', 'alerts'), keys.machine('casa', 'units'), keys.tasks('casa'), keys.task('casa', 't1')], other = keys.machine('vps', 'projects')
  for (const key of [...wanted, other]) queries.setQueryData(key as readonly string[], {})
  const live = new HostLive(device, queries)
  await settle()
  stream.send({ type: 'hello', epoch: 'E1', seq: 4 }); stream.send({ type: 'reset' })
  await settle(50)
  expect(wanted.map(key => queries.getQueryState(key)?.isInvalidated)).toEqual(wanted.map(() => true))
  expect(queries.getQueryState(other)?.isInvalidated).toBe(false)
  live.close()
})
it('a tarefa que deixou de perguntar perde a pergunta, e a saída já lida fica', async () => {
  const stream = feed(), queries = new QueryClient()
  fetcher.mockResolvedValue(stream.response)
  queries.setQueryData(keys.task('casa', 't1'), { id: 't1', state: 'waiting', output: 'linha', asks: { kind: 'keep', until: 1 } })
  const live = new HostLive(device, queries)
  await settle()
  stream.send({ type: 'hello', epoch: 'E1', seq: 4 }); stream.send({ type: 'task', seq: 5, task: { id: 't1', state: 'failed' } })
  await settle(50)
  expect(queries.getQueryData(keys.task('casa', 't1'))).toEqual({ id: 't1', state: 'failed', output: 'linha', asks: undefined })
  live.close()
})

describe('o que muda entre a leitura e o fluxo de eventos', () => {
  const inventory = (seq: number, sessions: object[] = []) => Response.json({ projects: [], sessions, pending: [], seq })
  /** As telas que estão abertas: quem observa uma consulta a relê quando ela deixa de valer. */
  const watch = (queries: QueryClient, queryKey: readonly unknown[], queryFn: () => Promise<unknown>) => new QueryObserver(queries, { queryKey: [...queryKey], queryFn, staleTime: Infinity, retry: false }).subscribe(() => {})
  it('o fluxo abre depois da lista e do inventário: os dois são lidos de novo na hora, sem esperar a releitura', async () => {
    const stream = feed(), listed = vi.fn(async () => []), tasks = vi.fn(async () => [])
    let seq = 4
    fetcher.mockImplementation(async url => url.includes('/events') ? stream.response : inventory(seq, seq > 4 ? [{ id: 's9', project: 'p1', status: 'pronta' }] : []))
    const queries = new QueryClient(), live = new HostLive(device, queries)
    const stop = [watch(queries, ['machines', 'casa'], listed), watch(queries, keys.tasks('casa'), tasks), watch(queries, keys.inventory('casa'), () => live.fetchInventory())]
    await settle(500)
    expect([listed, tasks].map(call => call.mock.calls.length)).toEqual([1, 1])
    // Uma sessão nasceu antes de o fluxo abrir: ele começa a contar depois dela.
    seq = 6
    stream.send({ type: 'hello', epoch: 'E1', seq: 6 })
    await settle(100)
    expect([listed, tasks].map(call => call.mock.calls.length)).toEqual([2, 2])
    expect(queries.getQueryData<{ sessions: unknown[] }>(keys.inventory('casa'))!.sessions).toHaveLength(1)
    stop.forEach(end => end()); live.close()
  })
  it('a leitura que já estava a caminho quando o fluxo abriu é repetida uma vez; a que veio em dia, não', async () => {
    const stream = feed(), answers: ((response: Response) => void)[] = []
    fetcher.mockImplementation(async url => url.includes('/events') ? stream.response : new Promise(resolve => answers.push(resolve)))
    const live = new HostLive(device, new QueryClient()), first = live.fetchInventory()
    await settle()
    stream.send({ type: 'hello', epoch: 'E1', seq: 6 }); await settle(50)
    answers[0]!(inventory(4)); await settle()
    expect(answers).toHaveLength(2)
    answers[1]!(inventory(6)); expect((await first).seq).toBe(6)
    // Daqui em diante um número menor é de outra época, e não de uma leitura atrasada.
    const later = live.fetchInventory(); await settle()
    answers[2]!(inventory(1)); await later
    expect(answers).toHaveLength(3)
    live.close()
  })
  it('a contagem da parada muda e o relay avisa: a lista é lida na hora, uma vez para várias máquinas', async () => {
    const streams = [feed(), feed()], listed = vi.fn(async () => [])
    fetcher.mockImplementation(async url => url.includes('/pc/casa/') ? streams[0]!.response : streams[1]!.response)
    const queries = new QueryClient(), lives = [new HostLive(device, queries), new HostLive({ ...device, id: 'vps', prefix: '/pc/vps' }, queries)]
    const stop = watch(queries, ['machines', 'casa,vps'], listed)
    await settle(); for (const stream of streams) stream.send({ type: 'hello', epoch: 'E1', seq: 1 })
    await settle(200)
    expect(listed).toHaveBeenCalledTimes(2)
    for (const stream of streams) stream.send({ type: 'machine.power' })
    await settle(200)
    expect(listed).toHaveBeenCalledTimes(3)
    stop(); lives.forEach(live => live.close())
  })
  it('o quadro lido antes de o fluxo dele abrir também é lido de novo', async () => {
    const stream = feed()
    let seq = 2
    fetcher.mockImplementation(async url => url.includes('/events') ? stream.response : Response.json({ cards: [], projects: [], controls: { paused: false }, seq }))
    const queries = new QueryClient(), live = new KanbanLive(device, queries), stop = watch(queries, keys.board, () => live.fetchBoard())
    await settle(50)
    seq = 5
    stream.send({ type: 'hello', epoch: 'K', seq: 5 }); await settle(50)
    expect(queries.getQueryData<{ seq: number }>(keys.board)!.seq).toBe(5)
    stop(); live.close()
  })
})

it('aviso resolvido sai da leitura guardada na hora, mesmo que a releitura falhe', async () => {
  const stream = feed(), queries = new QueryClient()
  fetcher.mockImplementation(async url => url.includes('/events') ? stream.response : new Response(null, { status: 500 }))
  const live = new HostLive(device, queries)
  await settle()
  queries.setQueryData(keys.machine('casa', 'alerts'), { machine: {}, metrics: {}, alerts: [{ id: 'reboot', level: 'warn', what: { text: 'Falta reiniciar para terminar uma atualização.' } }] })
  stream.send({ type: 'hello', epoch: 'E1', seq: 0 })
  stream.send({ type: 'machine.alerts', seq: 1, alerts: [] })
  await settle(50)
  expect(queries.getQueryData(keys.machine('casa', 'alerts'))).toMatchObject({ alerts: [] })
  live.close()
})
