import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'

/** Renderiza com o que os componentes da base esperam em volta: cache de consultas e rotas. */
export function mount(ui: ReactElement, route = '/', seed?: (queries: QueryClient) => void) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(queries)
  return { queries, ...render(<QueryClientProvider client={queries}><MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter></QueryClientProvider>) }
}
