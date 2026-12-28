import { scryptSync } from 'node:crypto'
import { CAPABILITIES, ROLES, type Principal, type Role } from '../shared/contract.ts'

/** The password of the console in the tests, as relay.json keeps it. */
export const PASSWORD = 'senha-de-teste'
export const webPassword = { salt: 'sal', hash: scryptSync(PASSWORD, 'sal', 32).toString('hex') }

/** Somebody as the relay presents them to a host, with the password confirmed just now. */
export const person = (role: Role, more: Partial<Principal> = {}): Principal => ({
  id: role + '-1', name: role, role, can: role === 'admin' ? [...CAPABILITIES] : [...ROLES[role].can], projects: role === 'admin' ? '*' : ['otg'], folders: [],
  language: 'pt-BR', credential: 'c'.repeat(64), confirmedAt: Date.now(), ...more,
})
