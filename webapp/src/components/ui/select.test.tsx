import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { Field } from './basics'
import { Select } from './select'

const seen = vi.fn()
function Fruit({ disabled }: { disabled?: boolean }) {
  const [value, setValue] = useState('banana')
  return <Field label="Fruta"><Select value={value} disabled={disabled} onChange={event => { seen(event.target.value); setValue(event.target.value) }}><option value="abacaxi">Abacaxi</option><option value="banana">Banana</option><option value="caju" disabled>Caju</option><option value="damasco">Damasco</option></Select></Field>
}
const box = () => screen.getByRole<HTMLSelectElement>('combobox', { name: /^Fruta/ })
/** A opção da lista aberta: as do <select> continuam no documento, para o navegador. */
const option = (name: string) => within(screen.getByRole('listbox')).getByRole('option', { name })

it('o clique abre a lista do console, com o nome do campo, e a escolha chega a quem escuta como a de um select', async () => {
  seen.mockClear(); render(<Fruit />)
  expect(screen.queryByRole('listbox')).toBeNull()
  await userEvent.click(box())
  const list = screen.getByRole('listbox', { name: 'Fruta' })
  expect(box().getAttribute('aria-expanded')).toBe('true')
  expect(within(list).getAllByRole('option').map(option => [option.textContent, option.getAttribute('aria-selected')])).toEqual([['Abacaxi', 'false'], ['Banana', 'true'], ['Caju', 'false'], ['Damasco', 'false']])
  expect(option('Banana')).toHaveFocus()
  await userEvent.click(option('Damasco'))
  expect(seen.mock.calls).toEqual([['damasco']])
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(box()).toHaveValue('damasco')
  expect(box()).toHaveFocus()
})
it('no teclado: Enter abre, as setas pulam a opção desabilitada, as letras acham pelo nome, Enter escolhe e Esc fecha sem mudar', async () => {
  seen.mockClear(); render(<Fruit />)
  box().focus()
  await userEvent.keyboard('{Enter}')
  expect(option('Banana')).toHaveFocus()
  await userEvent.keyboard('{ArrowDown}')
  expect(option('Damasco')).toHaveFocus()
  await userEvent.keyboard('{Home}')
  expect(option('Abacaxi')).toHaveFocus()
  await userEvent.keyboard('da')
  expect(option('Damasco')).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(seen).not.toHaveBeenCalled()
  expect(box()).toHaveFocus()
  await userEvent.keyboard(' {ArrowUp}{ArrowUp}{Enter}')
  expect(seen.mock.calls).toEqual([['abacaxi']])
  expect(box()).toHaveFocus()
})
it('a opção desabilitada não é escolhida, e a caixa desabilitada não abre', async () => {
  seen.mockClear(); const first = render(<Fruit />)
  await userEvent.click(box())
  await userEvent.click(option('Caju'))
  expect(seen).not.toHaveBeenCalled()
  first.unmount(); render(<Fruit disabled />)
  await userEvent.click(box())
  expect(screen.queryByRole('listbox')).toBeNull()
})
it('num formulário continua valendo o nome e o obrigatório, e a escolha feita por outro caminho fecha a lista', async () => {
  render(<form aria-label="Pedido"><Select name="cor" required defaultValue="" aria-label="Cor"><option value="" /><option value="azul">Azul</option></Select></form>)
  const form = screen.getByRole<HTMLFormElement>('form'), color = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Cor' })
  expect(form.checkValidity()).toBe(false)
  await userEvent.click(color)
  await userEvent.click(option('Azul'))
  expect(new FormData(form).get('cor')).toBe('azul')
  expect(form.checkValidity()).toBe(true)
  await userEvent.click(color)
  expect(screen.getByRole('listbox', { name: 'Cor' })).toBeTruthy()
  await userEvent.selectOptions(color, '')
  expect(screen.queryByRole('listbox')).toBeNull()
})
