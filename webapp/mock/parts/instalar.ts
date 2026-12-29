// Instalar: cadastrar máquina, o código de conexão e a espera até ela aparecer.
import { Fail, Reply, world, type Part, type Pc } from '../core'
import { machineData, type Row } from '../data'

const enrollment = (id: string): Row => ({ hostId: id, code: 'codigo-de-exemplo-0123456789', expiresAt: Date.now() + 600_000, ttlSeconds: 600, ...(world.oldRelay ? {} : { command: 'curl -fsSL https://otg.exemplo.com/instalar.sh | sh -s -- --relay https://otg.exemplo.com --host ' + id }) })
export const instalar: Part = {
  relay: {
    'POST machines': ({ body }) => {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(body.id ?? '')) throw new Fail(400, 'Use letras, números, ponto e traço no código da máquina.')
      if (world.pcs.has(body.id) || world.waiting.some(item => item.id === body.id)) throw new Fail(409, 'Já existe uma máquina com este código.')
      world.waiting.push({ id: body.id, name: body.name, role: body.role, ...(body.parent ? { parent: body.parent } : {}) })
      return new Reply(201, enrollment(body.id))
    },
    'PATCH machines/:id': ({ id, body }) => {
      const pc = world.pcs.get(id), waiting = world.waiting.find(item => item.id === id)
      if (!pc && !waiting) throw new Fail(404, 'Máquina indisponível.')
      const now = pc ? { name: pc.data.machine.name, role: pc.data.info?.role } : waiting!
      if (now.role === 'deploy' && body.role && body.role !== 'deploy' && body.confirm !== now.name) throw new Fail(400, 'O nome digitado não é o do alvo. Nada foi feito.')
      if (waiting) Object.assign(waiting, { ...body, confirm: undefined })
      if (pc) { if (body.name) pc.data.machine.name = body.name; if (body.role) (pc.data.info ??= {}).role = body.role; if (body.icon !== undefined) (pc.data.info ??= {}).icon = body.icon ?? undefined }
      return { ok: true }
    },
    'DELETE machines/:id': ({ id }) => { world.waiting = world.waiting.filter(item => item.id !== id); world.pcs.get(id)?.hub.drop(); world.pcs.delete(id); return { ok: true } },
    'POST hosts/:id/enrollment': ({ id }) => enrollment(id),
    'DELETE hosts/:id/enrollment': () => ({ ok: true }),
  },
  control: {
    // {id}: a máquina que esperava rodou o comando e conectou, ainda vazia.
    enroll: body => {
      const waiting = world.waiting.find(item => item.id === body.id)
      if (!waiting) return
      const data = machineData('vazia')
      world.waiting = world.waiting.filter(item => item !== waiting)
      world.pcs.set(waiting.id, { ...makeEmpty(waiting.id), data: { ...data, machine: { id: waiting.id, name: waiting.name }, info: { ...data.info, role: waiting.role } } })
    },
  },
  reset() { world.waiting = [] },
}
let makeEmpty: (id: string) => Pc
/** O servidor entrega a função que cria uma máquina: ela mora com o estado inicial. */
export const useMaker = (make: (id: string) => Pc) => { makeEmpty = make }
