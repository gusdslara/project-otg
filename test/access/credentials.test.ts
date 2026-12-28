import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCredentials, type AccessRecord } from '../../src/access/credentials.ts'
import { digest } from '../../src/common.ts'

const MINUTE = 60_000

test('login em uso atravessa o reinício do intermediador e dura as oito horas; parado, cai em duas', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  let saved: AccessRecord = {}
  const start = () => createCredentials({ access: JSON.parse(JSON.stringify(saved)), password: 'p', devicesOf: () => [], save: value => { saved = value } })
  const alive = (from: ReturnType<typeof start>, token: string) => { const record = from.get(digest(token)); return Boolean(record) && !from.expired(record!) }
  let credentials = start()
  const used = credentials.signIn(null), idle = credentials.signIn(null)
  t.mock.timers.tick(7 * MINUTE)
  credentials.use(digest(used))
  credentials = start()
  for (let minute = 7; minute < 475; minute += 10) {
    assert.equal(alive(credentials, used), true, 'aos ' + minute + ' minutos')
    assert.equal(alive(credentials, idle), minute < 120, 'o parado aos ' + minute)
    credentials.use(digest(used))
    // One more restart in the middle changes nothing.
    if (minute === 147) credentials = start()
    t.mock.timers.tick(10 * MINUTE)
  }
  t.mock.timers.tick(10 * MINUTE)
  assert.equal(alive(credentials, used), false, 'o teto de oito horas continua')
})

test('a senha confirmada não vale com o relógio atrás dela: só a folga de um minuto entre dois relógios', t => {
  const typed = 1_800_000_000_000
  t.mock.timers.enable({ apis: ['Date'], now: typed })
  const credentials = createCredentials({ devicesOf: () => [] }), hash = digest(credentials.signIn(null))
  credentials.confirm(hash)
  const at = (now: number) => { t.mock.timers.setTime(now); const { hour, fresh } = credentials.confirmation(hash); return [hour, fresh] }
  assert.deepEqual([at(typed - 30_000), at(typed - 2 * MINUTE), at(typed + 4 * MINUTE), at(typed + 6 * MINUTE)], [[true, true], [false, false], [true, true], [true, false]])
})
