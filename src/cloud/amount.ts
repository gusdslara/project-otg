import { CURRENCIES, type Currency } from '../../shared/finance.ts'
import { CloudFailure } from './driver.ts'

const STRANGE = 'O gasto veio num formato que o OTG não conhece.'
/** Decimal places kept while adding up. */
const PLACES = 20
/** Text such as "7.232547974400000" or "1.2E-7", with no floating point in the way. */
export function exact(value: unknown): bigint {
  const [, sign, whole, part = '', power = '0'] = /^([+-]?)(\d{1,15})(?:\.(\d{0,40}))?(?:[eE]([+-]?\d{1,2}))?$/.exec(typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '') ?? []
  if (whole === undefined) throw new CloudFailure('unreachable', STRANGE)
  const shift = PLACES - part.length + Number(power), digits = BigInt(whole + part), size = shift >= 0 ? digits * 10n ** BigInt(shift) : digits / 10n ** BigInt(-shift)
  return sign === '-' ? -size : size
}
/** Rounded here and only here, half away from zero. */
export function centsOf(sum: bigint): number {
  const unit = 10n ** BigInt(PLACES - 2), size = sum < 0n ? -sum : sum, cents = Number((size * 2n + unit) / (unit * 2n))
  return sum < 0n && cents ? -cents : cents
}
export const written = (sum: bigint) => { const size = (sum < 0n ? -sum : sum).toString().padStart(PLACES + 1, '0'); return (sum < 0n ? '-' : '') + size.slice(0, -PLACES) + '.' + size.slice(-PLACES) }
export const currencyOf = (value: unknown): Currency => { const found = CURRENCIES.find(item => item === String(value).toUpperCase()); if (!found) throw new CloudFailure('unreachable', STRANGE); return found }
export const centsIn = (value: unknown) => centsOf(exact(value))
