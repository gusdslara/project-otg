import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HttpError, string, type Data } from './common.ts'
const exec = promisify(execFile)

export async function github(cwd: string, data: Data, token?: string) {
  const remote = await exec('git', ['remote', 'get-url', 'origin'], { cwd }).catch(() => ({ stdout: '' }))
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote.stdout.trim())
  if (!match) throw new HttpError(404, 'O projeto precisa de um origin no github.com.')
  const [, owner, name] = match
  const repo = owner + '/' + name
  async function gh(args: string[]) {
    try {
      return (await exec('gh', args, { cwd, timeout: 14000, maxBuffer: 2_000_000,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com', ...(token ? { GH_TOKEN: token } : {}) } })).stdout.trim()
    } catch { throw new HttpError(502, 'GitHub recusou a operação. Verifique o token, o acesso ao repositório e a permissão Projects.') }
  }
  if (data.action === 'issues') return { repo, items: JSON.parse(await gh(['issue','list','--repo',repo,'--limit','100','--json','number,title,url,labels,state'])) }
  if (data.action === 'boards') return { repo, items: JSON.parse(await gh(['project','list','--owner',owner,'--format','json'])).projects }
  if (data.action === 'cards' || data.action === 'move') {
    if (!Number.isSafeInteger(data.board) || data.board < 1) throw new HttpError(400,'Quadro inválido.')
    const args = [String(data.board),'--owner',owner,'--format','json']
    const [rows, fields] = await Promise.all([gh(['project','item-list',...args,'--limit','100']),gh(['project','field-list',...args])])
    const items = JSON.parse(rows).items as Data[]
    const status = (JSON.parse(fields).fields as Data[]).find(f => f.name === 'Status' && Array.isArray(f.options))
    const statuses = (status?.options ?? []) as Data[]
    if (data.action === 'cards') return { repo, items, statuses }
    if (!status || !items.some(i => i.id === data.item) || !statuses.some(s => s.id === data.status)) throw new HttpError(400,'Card ou status inválido neste quadro.')
    const boardId = JSON.parse(await gh(['project','view',...args])).id
    await gh(['project','item-edit','--project-id',boardId,'--id',data.item,'--field-id',status.id,'--single-select-option-id',data.status])
    return {ok:true}
  }
  const title = string(data.title,'Título',256)
  if (data.action === 'create') return { url: await gh(['issue','create','--repo',repo,'--title',title,'--body', '']) }
  if (data.action === 'update' && Number.isSafeInteger(data.number) && data.number > 0) {
    return { url: await gh(['issue','edit',String(data.number),'--repo',repo,'--title',title]) }
  }
  if (data.action === 'draft' && Number.isSafeInteger(data.board) && data.board > 0) {
    return { item: JSON.parse(await gh(['project','item-create',String(data.board),'--owner',owner,'--title',title,'--format','json'])) }
  }
  throw new HttpError(400,'Ação GitHub inválida.')
}
