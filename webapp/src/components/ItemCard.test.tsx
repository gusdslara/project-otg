import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { mount } from '@/test/render'
import { brands } from '@/lib/brands'
import { Whence } from './ItemCard'

it('ao lado da máquina, o pedido de mudança leva o nome e a marca de onde está', () => {
  for (const [url, name, brand] of [['https://github.com/x/y/pull/7', 'PR 7', 'github'], ['https://git.exemplo.com/a/b/c/-/merge_requests/7', 'MR !7', 'gitlab']] as const) {
    mount(<Whence pc="casa" pr={{ number: 7, url }} />)
    const link = screen.getByRole('link', { name: new RegExp(name + '$') })
    expect(link).toHaveAttribute('href', url)
    expect(link.querySelector('path')).toHaveAttribute('d', brands[brand]!.path)
  }
})
