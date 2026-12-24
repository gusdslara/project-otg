import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteImage } from '@/lib/images'
import { mount } from '@/test/render'
import { clampView, FIT, ImageViewer, zoomAt } from './ImageViewer'

const image = (key: string, change: Partial<RemoteImage> = {}): RemoteImage => ({ key, name: key + '.png', mime: 'image/png', thumb: vi.fn(async () => 'data:image/png;base64,' + key), full: vi.fn(async () => 'blob:' + key), ...change })
const images = [image('um'), image('dois', { caption: 'Tela de login no celular' }), image('tres')]
function Viewer({ start = 0, list = images, onClose = () => {} }: { start?: number; list?: RemoteImage[]; onClose?: () => void }) {
  const [index, setIndex] = useState(start)
  return <ImageViewer images={list} index={index} onIndex={setIndex} onClose={onClose} />
}
const stage = () => screen.getByTestId('viewer-stage')
const picture = () => stage().querySelector('img')!
const scale = () => Number(/scale\(([\d.]+)\)/.exec(picture().style.transform)![1])
const shift = () => { const found = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(picture().style.transform)!; return [Number(found[1]), Number(found[2])] }
const ready = async (name: string) => { await waitFor(() => expect(picture()).toHaveAttribute('src', 'blob:' + name)) }

// O jsdom não calcula layout: a área tem 800 x 600 e a imagem ajustada 400 x 300, de um arquivo de 1600 x 1200.
const sizes: Record<string, number> = { offsetWidth: 400, offsetHeight: 300, clientWidth: 800, clientHeight: 600, naturalWidth: 1600 }
beforeEach(() => {
  for (const [name, value] of Object.entries(sizes)) Object.defineProperty(name === 'naturalWidth' ? HTMLImageElement.prototype : HTMLElement.prototype, name, { configurable: true, get: () => value })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) })
})
afterEach(() => { for (const name of Object.keys(sizes)) Reflect.deleteProperty(name === 'naturalWidth' ? HTMLImageElement.prototype : HTMLElement.prototype, name); delete window.OtgNative })

describe('contas do zoom', () => {
  it('amplia mantendo o ponto sob o cursor no lugar', () => {
    const view = zoomAt(FIT, 2, { x: 100, y: -50 })
    expect(view).toEqual({ scale: 2, x: -100, y: 50 })
    // O ponto da imagem que estava sob o cursor continua lá: posição na tela = deslocamento + ponto * escala.
    expect([view.x + 100 * 2, view.y - 50 * 2]).toEqual([100, -50])
  })
  it('não passa de 8x nem fica menor que a tela; voltar a 1x centraliza', () => {
    expect(zoomAt(FIT, 100).scale).toBe(8)
    expect(zoomAt({ scale: 2, x: 40, y: 10 }, 0.1)).toEqual(FIT)
  })
  it('a imagem não sai da área ao arrastar', () => {
    const [img, area] = [{ width: 400, height: 300 }, { width: 800, height: 600 }]
    expect(clampView({ scale: 4, x: 9999, y: -9999 }, img, area)).toEqual({ scale: 4, x: 400, y: -300 })
    expect(clampView({ scale: 1.5, x: 50, y: 50 }, img, area)).toEqual({ scale: 1.5, x: 0, y: 0 })
  })
})

describe('visualizador', () => {
  it('abre em tela cheia com nome, posição e a imagem inteira carregada com a credencial', async () => {
    mount(<Viewer start={1} />)
    const dialog = screen.getByRole('dialog', { name: 'dois.png' })
    expect(dialog).toHaveClass('fixed', 'inset-0')
    expect(dialog).toHaveTextContent('2 de 3 · Carregando…')
    expect(dialog).toHaveTextContent('Tela de login no celular')
    await ready('dois')
    expect(dialog).toHaveTextContent('2 de 3 · 100%')
    expect(images[1]!.full).toHaveBeenCalled()
    expect(screen.getByRole('img', { name: 'Tela de login no celular' })).toBe(picture())
  })
  it('anterior e próxima por botão e por teclado, parando nas pontas', async () => {
    mount(<Viewer />)
    expect(screen.getByRole('button', { name: 'Imagem anterior' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Próxima imagem' }))
    expect(screen.getByRole('dialog', { name: 'dois.png' })).toBeVisible()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('dialog', { name: 'tres.png' })).toBeVisible()
    // Na última imagem o botão com foco fica desligado, e o teclado tem de continuar respondendo.
    expect(screen.getByRole('button', { name: 'Próxima imagem' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Próxima imagem' })).toBeEnabled()
    await userEvent.keyboard('{ArrowRight}{Home}')
    expect(screen.getByRole('dialog', { name: 'um.png' })).toBeVisible()
    await userEvent.keyboard('{End}{ArrowLeft}{PageUp}{PageDown}')
    expect(screen.getByRole('dialog', { name: 'dois.png' })).toBeVisible()
  })
  it('botões e teclado ampliam, afastam e ajustam; trocar de imagem volta ao ajuste', async () => {
    mount(<Viewer />)
    await ready('um')
    expect(screen.getByRole('button', { name: 'Afastar' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Aproximar' }))
    expect(scale()).toBe(1.5)
    await userEvent.keyboard('+')
    expect(scale()).toBe(2.25)
    expect(screen.getByRole('status')).toHaveTextContent('1 de 3 · 225%')
    await userEvent.keyboard('-')
    expect(scale()).toBe(1.5)
    await userEvent.keyboard('0')
    expect(scale()).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'Tamanho real' }))
    expect(scale()).toBe(4)
    await userEvent.click(screen.getByRole('button', { name: 'Ajustar à tela' }))
    expect(scale()).toBe(1)
    await userEvent.keyboard('+{PageDown}')
    await ready('dois')
    expect(scale()).toBe(1)
  })
  it('roda do mouse amplia no ponto do cursor e não deixa a página rolar ou ampliar junto', async () => {
    mount(<Viewer />)
    await ready('um')
    const wheel = new WheelEvent('wheel', { deltaY: -500, clientX: 440, clientY: 300, bubbles: true, cancelable: true })
    fireEvent(stage(), wheel)
    expect(wheel.defaultPrevented).toBe(true)
    expect(scale()).toBeCloseTo(Math.E)
    // O cursor estava 40 px à direita do centro: a imagem anda para a esquerda para manter o ponto sob ele.
    expect(shift()[0]).toBeCloseTo(40 - 40 * Math.E, 1)
    fireEvent(stage(), new WheelEvent('wheel', { deltaY: 5000, bubbles: true, cancelable: true }))
    expect(scale()).toBe(1)
  })
  it('ampliada, arrastar e as setas movem a imagem, sem trocar de imagem e sem sair da área', async () => {
    mount(<Viewer />)
    await ready('um')
    await userEvent.keyboard('0')
    await userEvent.click(screen.getByRole('button', { name: 'Tamanho real' }))
    fireEvent.pointerDown(stage(), { pointerId: 1, clientX: 400, clientY: 300 })
    fireEvent.pointerMove(stage(), { pointerId: 1, clientX: 340, clientY: 330 })
    expect(shift()).toEqual([-60, 30])
    fireEvent.pointerMove(stage(), { pointerId: 1, clientX: -4000, clientY: 330 })
    fireEvent.pointerUp(stage(), { pointerId: 1, clientX: -4000, clientY: 330 })
    expect(shift()).toEqual([-400, 30])
    await userEvent.keyboard('{ArrowLeft}{ArrowDown}')
    expect(shift()).toEqual([-320, -50])
    expect(screen.getByRole('dialog', { name: 'um.png' })).toBeVisible()
  })
  it('pinça com dois dedos amplia e fecha', async () => {
    mount(<Viewer />)
    await ready('um')
    fireEvent.pointerDown(stage(), { pointerId: 1, clientX: 300, clientY: 300 })
    fireEvent.pointerDown(stage(), { pointerId: 2, clientX: 500, clientY: 300 })
    fireEvent.pointerMove(stage(), { pointerId: 2, clientX: 700, clientY: 300 })
    expect(scale()).toBe(2)
    fireEvent.pointerMove(stage(), { pointerId: 1, clientX: 500, clientY: 300 })
    expect(scale()).toBe(1)
    fireEvent.pointerUp(stage(), { pointerId: 1, clientX: 500, clientY: 300 })
    fireEvent.pointerUp(stage(), { pointerId: 2, clientX: 700, clientY: 300 })
    expect(screen.getByRole('dialog', { name: 'um.png' })).toBeVisible()
  })
  it('sem zoom, deslizar para o lado troca de imagem; um toque parado ou na vertical não', async () => {
    mount(<Viewer />)
    const drag = (dx: number, dy: number) => { fireEvent.pointerDown(stage(), { pointerId: 1, clientX: 400, clientY: 300 }); fireEvent.pointerMove(stage(), { pointerId: 1, clientX: 400 + dx, clientY: 300 + dy }); fireEvent.pointerUp(stage(), { pointerId: 1, clientX: 400 + dx, clientY: 300 + dy }) }
    drag(-120, 10)
    expect(screen.getByRole('dialog', { name: 'dois.png' })).toBeVisible()
    drag(10, 0); drag(-80, 200)
    expect(screen.getByRole('dialog', { name: 'dois.png' })).toBeVisible()
    drag(120, 0)
    expect(screen.getByRole('dialog', { name: 'um.png' })).toBeVisible()
  })
  it('duplo toque amplia no ponto e volta', async () => {
    mount(<Viewer />)
    await ready('um')
    fireEvent.doubleClick(stage(), { clientX: 400, clientY: 300 })
    expect(scale()).toBe(4)
    fireEvent.doubleClick(stage(), { clientX: 400, clientY: 300 })
    expect(scale()).toBe(1)
  })
  it('abrir em outra aba e baixar usam a imagem já carregada, com nome de arquivo', async () => {
    mount(<Viewer start={1} />)
    await ready('dois')
    const open = screen.getByRole('link', { name: 'Abrir em outra aba' })
    expect(open).toHaveAttribute('href', 'blob:dois')
    expect(open).toHaveAttribute('target', '_blank')
    expect(open).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('link', { name: 'Baixar' })).toHaveAttribute('download', 'dois.png')
  })
  it('dentro do app Android não oferece abrir nem baixar, que lá não funcionam com blob:', async () => {
    Object.assign(window, { OtgNative: {} })
    mount(<Viewer />)
    await ready('um')
    expect(screen.queryByRole('link', { name: 'Baixar' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Abrir em outra aba' })).toBeNull()
  })
  it('print de card, em que o nome já é a legenda, não repete o texto embaixo', () => {
    mount(<Viewer list={[image('print', { name: 'Tela de login', caption: 'Tela de login' })]} />)
    expect(screen.getAllByText('Tela de login')).toHaveLength(1)
  })
  it('Esc fecha; uma imagem só não mostra anterior e próxima', async () => {
    const onClose = vi.fn()
    mount(<Viewer list={[images[0]!]} onClose={onClose} />)
    expect(screen.queryByRole('button', { name: 'Próxima imagem' })).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('Carregando…')
    await ready('um')
    expect(screen.getByRole('status')).toHaveTextContent('100%')
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('falha ao carregar mostra o erro e tenta de novo', async () => {
    const full = vi.fn().mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('x')).mockResolvedValue('blob:agora')
    mount(<Viewer list={[image('ruim', { full, thumb: vi.fn().mockRejectedValue(new Error('x')) })]} />)
    const alert = await screen.findByRole('alert', {}, { timeout: 3000 })
    expect(alert).toHaveTextContent('A imagem não carregou.')
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    await waitFor(() => expect(picture()).toHaveAttribute('src', 'blob:agora'))
  })
})
