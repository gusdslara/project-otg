import { reply, type Data } from '../common.ts'
import type { ModuleFactory } from '../modules.ts'
import { toolsOf } from './state.ts'

/** What is installed. The changes are operations of the catalog, in src/system/ops. */
export const toolsModule: ModuleFactory = context => {
  const tools = toolsOf(context)
  return {
    routes: { 'GET tools': async call => reply({ items: await tools.list(call.principal) } as unknown as Data) },
    close: () => tools.close(),
  }
}
