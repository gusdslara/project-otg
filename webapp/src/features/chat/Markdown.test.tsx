import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Markdown } from './Markdown'

it('HTML do agente vira texto e links perigosos não ficam clicáveis', () => {
  const { container } = render(<Markdown text={'<img src=x onerror=alert(1)> <script>alert(1)</script>\n\n[ruim](javascript:alert(1)) [arquivo](file:///etc/passwd) [bom](https://exemplo.com) ![foto](https://exemplo.com/a.png)'} />)
  expect(container.querySelector('script, img, iframe')).toBeNull()
  expect(screen.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(['https://exemplo.com/', 'https://exemplo.com/a.png'])
  for (const link of screen.getAllByRole('link')) expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
})
it('desenha tabela, checklist e lista aninhada', () => {
  const { container } = render(<Markdown text={'| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] feito\n- [ ] falta\n\n1. um\n   - dentro'} />)
  expect(screen.getByRole('table')).toBeInTheDocument()
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  expect(container.querySelector('ol ul')).not.toBeNull()
})
