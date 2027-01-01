import { publicUrl, type Data, type Reply } from '../common.ts'

export type Panel = (body: Data) => Promise<Reply>
/** What a machine asks of the panel about the fronts that are in the others, with the credential it already uses to connect. */
export function teamPanel(relay: string, host: string, token: string, request: typeof fetch = fetch): Panel {
  const url = publicUrl(relay) + '/host/' + encodeURIComponent(host) + '/team'
  return async body => {
    // To place one, the other machine may have to fetch the repository first.
    const response = await request(url, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(body.action === 'place' ? 180_000 : 30_000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } })
    return { status: response.status, body: await response.json() as Reply['body'] }
  }
}
