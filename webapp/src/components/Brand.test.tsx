import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { brandOf, brands } from '@/lib/brands'
import { drawings } from '@/lib/brands-tech'
import { setPref } from '@/lib/prefs'
import { Brand, BrandName } from './Brand'

afterEach(() => setPref('neutral', false))
const drawn = () => document.querySelector('[data-brand]')!

describe('marcas', () => {
  it('toda marca do registro tem logo próprio ou um ícone com o nome escrito', () => {
    for (const [id, brand] of Object.entries(brands)) {
      expect(brand.name, id).toBeTruthy()
      if (brand.remote) expect(drawings[id]?.path, id).toBeTruthy()
    }
    // Os agentes, o GitHub e o GitLab aparecem na tela toda: o logo vem com o console, sem esperar nada.
    for (const id of ['claude', 'codex', 'antigravity', 'github', 'gitlab']) expect(brandOf(id).file ?? brandOf(id).path, id).toBeTruthy()
  })
  it('Vue e Tauri não têm logo nosso: saem com ícone Lucide e o nome escrito', () => {
    for (const id of ['vue', 'tauri']) {
      const { unmount } = render(<BrandName id={id} />)
      expect(drawn()).toHaveClass(/^lucide/)
      expect(document.body).toHaveTextContent(brandOf(id).name)
      unmount()
    }
  })
  it('sem title é decoração; com title vazio leva o nome da marca', () => {
    const { rerender } = render(<Brand id="claude" />)
    expect(screen.queryByRole('img', { name: /Claude/ })).toBeNull()
    rerender(<Brand id="claude" title="" />)
    expect(screen.getByRole('img', { name: /Claude/ })).toBeVisible()
  })
  it('o desenho de tecnologia chega depois, sem travar a tela', async () => {
    render(<Brand id="typescript" />)
    await waitFor(() => expect(drawn().querySelector('path')?.getAttribute('d')).toBe(drawings.typescript!.path))
  })
  it('"Ícones neutros" troca todos por Lucide', () => {
    setPref('neutral', true)
    for (const id of Object.keys(brands)) {
      const { unmount } = render(<Brand id={id} title="" />)
      expect(drawn().tagName.toLowerCase(), id).toBe('svg')
      expect(drawn(), id).toHaveClass(/^lucide/)
      expect(screen.getByRole('img', { name: brands[id]!.name })).toBeVisible()
      unmount()
    }
  })
  it('uma marca desconhecida vira a caixa com o nome que veio', () => {
    render(<Brand id="algo-novo" name="Algo Novo" title="" />)
    expect(screen.getByRole('img', { name: 'Algo Novo' })).toHaveClass(/^lucide/)
  })
})
