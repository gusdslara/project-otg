import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// O console antigo (web/) só é servido quando o novo não foi construído. Ele não tem suíte própria:
// aqui se confere, pelo texto dos arquivos, que as mesmas regras de tela valem nele.
const read = (name: string) => readFileSync(new URL('../../../web/' + name, import.meta.url), 'utf8')

it('console antigo: o túnel não tem campo de destino nem manda target; o destino é o do host.json do PC', () => {
  const script = read('otg.js')
  expect(script).not.toMatch(/Destino SSH|usuario@servidor|targetInput/)
  expect(script).not.toMatch(/payload\.target\b/)
  expect(script).toContain("{ action: 'tunnel-open', mode, localPort }")
})
it('console antigo: a tela de parear diz o que o pareamento dá', () => {
  expect(read('index.html')).toContain('Um aparelho pareado tem acesso total aos projetos desta máquina. Para ver o quadro de todas as máquinas, o aparelho entra com a senha do site.')
})
