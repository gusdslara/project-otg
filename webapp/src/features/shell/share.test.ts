import { afterEach, describe, expect, it, vi } from 'vitest'
import { access, queryClient } from '@/features/auth/access'
import { session } from '@/test/helpers'
import type { Inventory, Session } from '@/lib/types'
import { keys } from '@/live/live'
import * as feedback from './feedback'
import { receiveShare, sharedToChat, shareTargets, type ShareTarget } from './share'

const row = (change: Partial<Session> & { pc?: string }) => ({ ...session({ status: 'pronta', ...change }), pc: change.pc ?? 'casa' })
const picture = new File(['x'], 'tela.png', { type: 'image/png' }), pdf = new File(['x'], 'nota.pdf', { type: 'application/pdf' })
const labels = (targets: ShareTarget[]) => targets.map(target => target.label)

describe('destinos de um compartilhamento', () => {
  const sessions = [row({ id: 'a', title: 'Fila', updated: 5 }), row({ id: 'b', title: 'Relay', updated: 9 }), row({ id: 'c', title: 'Arquivada', updated: 99, archived: true }),
    row({ id: 'd', title: 'No terminal', updated: 98, external: true, hook: true }), ...[1, 2, 3, 4].map(n => row({ id: 'v' + n, title: 'Velha ' + n, updated: -n }))]
  it('oferece a conversa aberta primeiro, depois as recentes que aceitam mensagem, um card e uma conversa nova', () => {
    expect(labels(shareTargets({ hash: '#/s/casa/a', sessions, cards: 3, files: [picture] })))
      .toEqual(['Conversa aberta: Fila', 'Conversa: Relay', 'Conversa: Velha 1', 'Conversa: Velha 2', 'Conversa: Velha 3', 'Um card do Kanban…', 'Nova conversa'])
  })
  it('fora de uma conversa não há "conversa aberta"; card só quando tudo o que veio cabe nele', () => {
    expect(labels(shareTargets({ hash: '#/kanban', sessions, cards: 3, files: [picture, pdf] }))).toEqual(['Conversa: Relay', 'Conversa: Fila', 'Conversa: Velha 1', 'Conversa: Velha 2', 'Nova conversa'])
    expect(labels(shareTargets({ hash: '#/', sessions: [], cards: 0, files: [] }))).toEqual(['Nova conversa'])
  })
})

describe('receber de outro app', () => {
  afterEach(() => { queryClient.clear(); access.set(current => ({ ...current, devices: [] })); sharedToChat.set(null); window.history.replaceState(null, '', '#/') })
  it('pergunta o destino e leva o texto e os arquivos para o campo de mensagem da conversa escolhida, sem enviar', async () => {
    access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
    queryClient.setQueryData<Inventory>(keys.inventory('casa'), { machine: { id: 'casa', name: 'Casa' }, projects: [], pending: [], sessions: [session({ id: 's1', title: 'Fila', status: 'pronta' })] })
    const choose = vi.spyOn(feedback, 'chooseDialog').mockImplementation(async (_title, values) => values[0] ?? null)
    await receiveShare({ files: [picture], text: 'Olha este erro' })
    expect(choose).toHaveBeenCalledWith('Onde colocar o que você compartilhou?', expect.arrayContaining([expect.objectContaining({ label: 'Conversa: Fila' }), expect.objectContaining({ label: 'Nova conversa' })]), expect.any(Function))
    expect(sharedToChat.get()).toMatchObject({ pc: 'casa', session: 's1', text: 'Olha este erro', files: [picture] })
    expect(location.hash).toBe('#/s/casa/s1')
  })
  it('desistir na escolha não leva nada a lugar nenhum', async () => {
    queryClient.setQueryData<Inventory>(keys.inventory('casa'), { machine: { id: 'casa', name: 'Casa' }, projects: [], pending: [], sessions: [session({ id: 's1', status: 'pronta' })] })
    access.set(current => ({ ...current, devices: [{ id: 'casa', name: 'Casa', prefix: '/pc/casa', token: 't' }] }))
    vi.spyOn(feedback, 'chooseDialog').mockResolvedValue(null)
    await receiveShare({ files: [], text: 'só texto' })
    expect(sharedToChat.get()).toBeNull()
    expect(location.hash).toBe('#/')
  })
})
