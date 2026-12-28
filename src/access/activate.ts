import { pathToFileURL } from 'node:url'
import { HttpError } from '../common.ts'
import { issueActivation, newInvite } from './accounts.ts'
import { createAudit } from './audit.ts'
import { createDirectory, type Directory } from './directory.ts'

/**
 * A way back in for who lost the password, or the phone with the codes, and has nobody to ask: a link that lets one administrator choose
 * another password. Whoever runs this already has the database, so it gives nothing they could not take.
 */
export async function recoverAdmin(directory: Directory, name?: string, { dropSecondFactor = false } = {}): Promise<{ token: string; expiresAt: number; name: string }> {
  await directory.refresh()
  const account = name ? directory.byEmail(name) : directory.owner()
  if (account?.role !== 'admin' || account.state !== 'active') throw new HttpError(404, 'Não há administrador ativo com este e-mail ou usuário.')
  const invite = await directory.change(async query => {
    if (dropSecondFactor) {
      await query('update access.users set totp = null, totp_counter = null where tenant_id = $1 and id = $2', [account.id])
      await query('delete from access.recovery_codes where tenant_id = $1 and user_id = $2', [account.id])
    }
    return newInvite(query, account.id)
  })
  return { ...invite, name: account.name }
}

const HELP = `Uso, no servidor do intermediador e com OTG_KANBAN_DATABASE_URL definida:
  node src/access/activate.ts [--endereco https://otg.exemplo.com]
      mostra o código que ativa a conta do administrador numa instalação nova
  node src/access/activate.ts recuperar [e-mail ou usuário] [--sem-segundo-fator] [--endereco https://otg.exemplo.com]
      mostra um link para um administrador trocar a senha perdida`

async function main(args: string[]) {
  const at = args.indexOf('--endereco'), origin = at < 0 ? '' : String(args.splice(at, 2)[1] ?? '').replace(/\/$/, ''), drop = args.indexOf('--sem-segundo-fator')
  if (drop >= 0) args.splice(drop, 1)
  if (args.includes('--ajuda') || (args[0] && args[0] !== 'recuperar') || args.length > 2) return console.log(HELP)
  const databaseUrl = process.env.OTG_KANBAN_DATABASE_URL
  if (!databaseUrl) { console.error('Defina OTG_KANBAN_DATABASE_URL com o banco do intermediador.'); process.exitCode = 1; return }
  // Without the file: identity.json is of the service that is running, which reads the change by itself.
  const directory = createDirectory({ databaseUrl, migrationUrl: process.env.OTG_KANBAN_MIGRATION_URL }), audit = createAudit(directory)
  try {
    await directory.open()
    if (args[0] === 'recuperar') {
      const { token, name } = await recoverAdmin(directory, args[1], { dropSecondFactor: drop >= 0 })
      audit.write({ user: null, ip: null, machine: null, action: 'recover', target: name, result: 'ok', detail: drop >= 0 ? 'Segundo fator desligado pelo servidor.' : undefined })
      console.log(`Link para ${name} escolher outra senha. Vale 3 dias e uma vez só:\n\n  ${origin || 'https://ENDERECO-DO-PAINEL'}/#/convite/${token}\n`)
    } else {
      const { code } = await issueActivation(directory)
      console.log(`Código para ativar a conta do administrador. Vale 24 horas e uma vez só:\n\n  ${code}\n\n${origin ? 'Abra ' + origin + '/#/ativar/' + code : 'Abra o painel no navegador e digite o código.'}\n`)
    }
    await audit.settled()
  } catch (error) {
    console.error(error instanceof HttpError ? error.message : 'Não foi possível falar com o banco: ' + ((error as { code?: string })?.code ?? 'erro desconhecido'))
    process.exitCode = 1
  } finally { await audit.close(); await directory.close() }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2))
