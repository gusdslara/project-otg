import { setTimeout as sleep } from 'node:timers/promises'
import { HttpError, type Data } from '../common.ts'
import type { Cipher } from '../secret-box.ts'
import type { Attempts, CodeGuard, Credentials } from './credentials.ts'
import type { Account, Directory } from './directory.ts'
import { hashPassword, isOld, passwordMatches, type Password } from './passwords.ts'
import type { Identity } from './principal.ts'
import { counterOf, recoveryHash, typedCode } from './totp.ts'

const WRONG = 'E-mail ou senha não conferem.'

/** Who enters, with the password and, when the person turned it on, the code of the second factor. */
export function createSignIn({ directory, credentials, webPassword, cipher, attempt, guard }: {
  directory?: Directory; credentials: Credentials; cipher: Cipher; attempt: Attempts; guard: CodeGuard
  /** The password of relay.json, only while there are no accounts. */
  webPassword?: Password
}) {
  /** The last code each person used. The database knows it too; this one holds while the database is out. */
  const last = new Map<string, number>()

  /** Right once only: the number of its period goes up, or the recovery code is spent. */
  async function useCode(account: Account, typed: unknown): Promise<boolean> {
    const code = typedCode(typed), spare = recoveryHash(code)
    if (spare) return (await directory!.transaction(query => query('update access.recovery_codes set used_at = now() where tenant_id = $1 and user_id = $2 and hash = $3 and used_at is null returning hash', [account.id, spare]))).length > 0
    const counter = await counterOf(cipher.open(account.totp!, account.id), code)
    if (counter === undefined || counter <= Math.max(account.totpCounter ?? 0, last.get(account.id) ?? 0)) return false
    last.set(account.id, counter)
    try {
      return (await directory!.change(query => query('update access.users set totp_counter = $3 where tenant_id = $1 and id = $2 and coalesce(totp_counter, 0) < $3 returning id', [account.id, counter]))).length > 0
    } catch (error) {
      console.error('Contas:', (error as Data)?.code ?? 'o banco não respondeu ao guardar o código usado')
      return true
    }
  }

  /** Asks more work of whoever guesses, now that the password is at hand. Whoever enters does not wait for it. */
  function strengthen(account: Account, password: string) {
    if (!account.password || !isOld(account.password) || !directory!.writable()) return
    const before = JSON.stringify(account.password)
    void hashPassword(password).then(next => directory!.change(query => query('update access.users set password = $3 where tenant_id = $1 and id = $2 and password = $4::jsonb', [account.id, JSON.stringify(next), before])))
      .catch(error => console.error('Contas:', (error as Data)?.code ?? 'a senha não foi guardada de novo'))
  }
  const seen = (account: Account) => {
    if (directory!.writable()) void directory!.transaction(query => query('update access.users set seen_at = now() where tenant_id = $1 and id = $2', [account.id])).catch(() => {})
  }

  return {
    useCode,
    /** The account that enters, or nothing when there are no accounts and it is the owner. */
    async login(data: Data, ip?: string): Promise<Account | undefined> {
      if (directory?.blocked()) throw new HttpError(503, 'As contas não puderam ser lidas. Tente de novo em um minuto.')
      if (!directory?.known()) {
        if (data.email !== undefined) throw new HttpError(401, WRONG)
        const tries = attempt('dono', ip, credentials.knows(null, ip))
        if (tries.wait) await sleep(tries.wait)
        if (!await passwordMatches(webPassword, data.password)) throw new HttpError(401, 'Senha inválida.')
        tries.right()
        return
      }
      const alone = data.email === undefined, typed = String(data.email ?? '').slice(0, 254)
      const find = () => alone ? directory.active().find(user => user.legacy && !user.totp) : directory.byEmail(typed), first = find()
      const tries = attempt(first?.id ?? typed.trim().toLowerCase(), ip, Boolean(first) && credentials.knows(first!.id, ip))
      if (tries.wait) await sleep(tries.wait)
      // Read again: waiting for its turn, the account may have been turned off.
      const account = find()
      if (alone && !account) throw new HttpError(401, directory.active().some(user => user.legacy && user.totp) ? 'Atualize o aplicativo para entrar com segundo fator.' : 'Entre com o seu e-mail e a sua senha.')
      if (!await passwordMatches(account?.state === 'active' ? account.password : undefined, data.password)) throw new HttpError(401, alone ? 'Senha inválida.' : WRONG)
      if (account!.totp) {
        if (!typedCode(data.code)) throw new HttpError(401, 'Digite o código do aplicativo autenticador.', { needsCode: true })
        const codes = recoveryHash(typedCode(data.code)) || credentials.knows(account!.id, ip) ? undefined : guard(account!.id)
        if (!await useCode(account!, data.code)) throw new HttpError(401, 'O código não confere ou já foi usado. Espere o próximo e tente de novo.', { needsCode: true })
        codes?.right()
      }
      tries.right()
      strengthen(account!, data.password)
      seen(account!)
      return account
    },
    /** The password of whoever this credential acts for, typed again. */
    async confirm(who: Identity, password: unknown, message = 'Senha inválida.', status = 401) {
      const tries = attempt(who.account?.id ?? 'dono', who.ip, true)
      if (!await passwordMatches(who.account ? who.account.password : webPassword, password)) throw new HttpError(status, message)
      tries.right()
      if (who.account) strengthen(who.account, String(password))
    },
  }
}
export type SignIn = ReturnType<typeof createSignIn>
