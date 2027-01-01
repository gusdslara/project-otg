import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { forgetTokens, net } from '../../src/forge/gitlab-api.ts'

/** What glab does with the accounts, in a file of its own: signs in by token or by link, answers git and signs out. STATE and HOME come from who runs it. */
export const GLAB = `
here="$HOME/.config/glab-cli"; mkdir -p "$here/contas"
save() { { echo 'git_protocol: https'; echo 'hosts:'; echo '    gitlab.com:'; echo '        # conta'; [ -e "$here/contas/gitlab.com" ] && echo "        token: $(cat "$here/contas/gitlab.com")"; for one in "$here"/contas/*; do name="\${one##*/}"; [ "$name" = gitlab.com ] || [ ! -e "$one" ] || { echo "    $name:"; echo "        token: $(cat "$one")"; }; done; echo 'last_update_check: x'; } >"$here/config.yml"; }
case "$*" in
  'auth login'*--stdin*) read -r k; echo "token $k" >&2; printf %s "$k" >"$here/contas/$4"; save ;;
  'auth login'*--device*) echo 'First copy your one-time code: 0A44L90H'; echo "Then open this URL on any device to authorize: https://$4/oauth/device"; echo 'segredo do terminal'
    while [ -d "$STATE" ] && [ ! -e "$STATE/entrou" ]; do espera-real 0.02; done; printf %s "$(cat "$STATE/entrou")" >"$here/contas/$4"; save ;;
  'auth logout'*) rm "$here/contas/$4" || exit 1; save ;;
  'auth git-credential get') while read -r l && [ -n "$l" ]; do case $l in host=*) h="\${l#host=}" ;; esac; done; [ -e "$here/contas/$h" ] || exit 1; echo username=oauth2; echo "password=$(cat "$here/contas/$h")" ;;
  --version) echo "glab $(cat "$STATE/versao" 2>/dev/null || echo 1.141.0) (abc)" ;;
  *) exit 1 ;;
esac`

/** Accounts already there, as glab would have written them. */
export function signedIn(home: string, accounts: Record<string, string>) {
  const at = join(home, '.config/glab-cli'); mkdirSync(join(at, 'contas'), { recursive: true })
  for (const [host, token] of Object.entries(accounts)) writeFileSync(join(at, 'contas', host), token)
  writeFileSync(join(at, 'config.yml'), 'hosts:\n' + Object.entries(accounts).map(([host, token]) => `    ${host}:\n        token: ${token}\n`).join(''))
}
export interface Sent { url: string; method: string; token: string; body?: any; redirect?: string }
/** The servers of GitLab in the internet of pretend. Nothing of a test goes out. */
export function gitlabNet(t: TestContext, answer: (sent: Sent) => Response | unknown) {
  const sent: Sent[] = [], before = net.fetch
  net.fetch = async (url, init) => {
    const headers = new Headers(init.headers), one: Sent = { url, method: init.method ?? 'GET', token: headers.get('authorization')?.replace('Bearer ', '') ?? '', redirect: init.redirect, ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) }
    sent.push(one)
    const found = await answer(one)
    return found instanceof Response ? found : found === undefined ? Response.json({ message: '404 Not Found' }, { status: 404 }) : Response.json(found)
  }
  forgetTokens()
  t.after(() => { net.fetch = before; forgetTokens() })
  return sent
}
