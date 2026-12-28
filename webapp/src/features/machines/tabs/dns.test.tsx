import { useQuery } from '@tanstack/react-query'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Dialogs, Toasts } from '@/features/shell/feedback'
import * as api from '@/lib/api'
import { enter, leave, pc } from '@/test/app'
import { mount } from '@/test/render'
import { DnsSection } from './NetworkDns'

let zone: object[] = [], sent: { action?: string }[] = []
beforeEach(() => {
  enter(pc()); sent = []
  vi.spyOn(api, 'request').mockImplementation(async (_device, _path, body) => {
    if (!body) return { configured: ['hostingerToken', 'cloudflareToken', 'webhookUrl'], defaultTargetIp: '203.0.113.42' } as never
    sent.push(body)
    return ((body as { action: string }).action === 'list-records' ? { records: zone } : { fqdn: 'loja.exemplo.com', type: 'A', value: '203.0.113.42', provider: 'hostinger', ttl: 300 }) as never
  })
})
afterEach(() => { leave(); vi.restoreAllMocks() })
const writes = () => sent.filter(item => item.action === 'upsert-record')
async function publish(provider = 'hostinger') {
  mount(<><DnsSection device={pc()} prefill={{ slug: '', port: '', nonce: 0 }} /><Dialogs /></>)
  await userEvent.selectOptions(screen.getByLabelText('Provedor'), provider)
  await userEvent.type(screen.getByLabelText('Domínio'), 'exemplo.com')
  await userEvent.clear(screen.getByLabelText(/^Subdomínio/)); await userEvent.type(screen.getByLabelText(/^Subdomínio/), 'loja')
  const target = screen.getByLabelText(/^Destino \(IP ou host\)/)
  await userEvent.clear(target); await userEvent.type(target, '203.0.113.42')
  await userEvent.click(screen.getByRole('button', { name: 'Publicar DNS' }))
}

it('trocar um endereço em uso mostra domínio, tipo, valor de hoje e valor novo, e só então publica', async () => {
  zone = [{ name: 'loja', type: 'A', values: ['198.51.100.7'] }, { name: 'outro', type: 'A', values: ['198.51.100.8'] }]
  await publish()
  const ask = await screen.findByRole('dialog', { name: 'Trocar o DNS de loja.exemplo.com?' })
  expect(ask).toHaveTextContent(/Endereçoloja\.exemplo\.comTipoAHojeA 198\.51\.100\.7Novo203\.0\.113\.42/)
  expect(writes()).toEqual([])
  await userEvent.click(within(ask).getByRole('button', { name: 'Trocar' }))
  expect(writes()).toEqual([expect.objectContaining({ provider: 'hostinger', domain: 'exemplo.com', name: 'loja', type: 'A', value: '203.0.113.42' })])
  expect(writes()[0]).not.toHaveProperty('onlyIfFree')
})
it('nome livre: diz que está livre e pede à máquina para recusar se alguém o ocupar antes', async () => {
  zone = [{ name: 'outro.exemplo.com', type: 'A', values: ['198.51.100.8'] }]
  await publish('cloudflare')
  const ask = await screen.findByRole('dialog', { name: 'Publicar o DNS de loja.exemplo.com?' })
  expect(ask).toHaveTextContent('nada, o nome está livre')
  await userEvent.click(within(ask).getByRole('button', { name: 'Publicar' }))
  expect(writes()).toEqual([expect.objectContaining({ onlyIfFree: true })])
})
it('cancelar não publica; no webhook a tela diz que não dá para saber o valor de hoje; o manual só monta o texto e não pergunta', async () => {
  zone = []
  await publish('webhook')
  const ask = await screen.findByRole('dialog', { name: 'Publicar o DNS de loja.exemplo.com?' })
  expect(ask).toHaveTextContent('o webhook não deixa ler')
  await userEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
  expect(sent).toEqual([])
  await userEvent.selectOptions(screen.getByLabelText('Provedor'), 'manual')
  await userEvent.click(screen.getByRole('button', { name: 'Publicar DNS' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(writes()).toHaveLength(1)
})
it('salvar o token da Hostinger diz onde ele ficou, e os nomes do painel são relidos', async () => {
  const answer = vi.fn(() => ({ configured: ['hostingerToken'], relay: true }) as object)
  vi.mocked(api.request).mockImplementation(async (_device, _path, body) => (body ? answer() : { configured: [], relay: false }) as never)
  const names = vi.fn(async () => ({ zones: [] }))
  const Names = () => { useQuery({ queryKey: ['names'], queryFn: names, staleTime: Infinity }); return null }
  mount(<><DnsSection device={pc()} prefill={{ slug: '', port: '', nonce: 0 }} /><Names /><Toasts /></>)
  const save = async (label: string) => { await userEvent.type(screen.getByLabelText(label), 'chave-de-teste'); await userEvent.click(screen.getByRole('button', { name: 'Salvar credenciais', hidden: true })) }
  await save('Token da Hostinger')
  expect(await screen.findByText('Credenciais salvas. O token da Hostinger fica guardado no painel.')).toBeTruthy()
  expect(names).toHaveBeenCalledTimes(2)
  // Sem o painel guardar, ele fica na máquina mesmo.
  answer.mockReturnValue({ configured: ['cloudflareToken'], relay: true })
  await save('Token da Cloudflare')
  expect(await screen.findByText('Credenciais DNS salvas na máquina.')).toBeTruthy()
})
