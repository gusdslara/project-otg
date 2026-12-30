/** O link público dos arquivos gerados por uma conversa: o que a tela pede e o que quem só tem o link recebe. Só tipos, e as rotas que vieram depois do contrato. */
import type { Rule } from './contract.ts'

/** Um arquivo que a conversa gerou, como a máquina o lista. */
export interface SharedItem { source: 'upload' | 'file'; id?: string; path?: string; name: string; mime: string; size: number; at?: number }
/** O link de uma conversa. Sem ele, só quem entra no OTG vê os arquivos. token: o que vai no endereço, depois de #/compartilhado/. */
export interface ShareLink { token: string; by: string; at: number }
/** O que a tela da conversa lê e recebe ao criar. */
export interface ShareState { link: ShareLink | null }
/** O que o link abre: quem compartilhou e a lista. Nada da conversa vai junto. */
export interface SharedView { by: string; at: number; items: SharedItem[]; truncated?: true }
/** Um pedaço de um arquivo da lista, em base64. Um dos dois: id (anexo) ou path (arquivo da pasta). */
export interface SharedFileInput { id?: string; path?: string; part?: number
  /** Só de anexo: a miniatura que a máquina reduz, numa parte só. */
  thumb?: true }
export interface SharedFile { data: string; parts: number; mime?: string }

export const SHARE_ROUTES = {
  // Ver, criar e desligar pedem o alcance da pessoa na máquina de ":id"; a máquina confere se ela vê a conversa.
  'GET machines/:id/shares/:session': { can: 'sessions.view', account: true, machine: true },
  'POST machines/:id/shares/:session': { can: 'sessions.write', account: true, machine: true, audit: true },
  'DELETE machines/:id/shares/:session': { can: 'sessions.write', account: true, machine: true, audit: true },
  // Sem credencial: o próprio endereço traz o segredo, e só abre o que a lista de gerados mostra.
  'GET shared/:token': { can: null, open: true },
  'POST shared/:token/file': { can: null, open: true },
} satisfies Record<string, Rule>
