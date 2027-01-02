/** O primeiro uso e o tutorial, por pessoa, e a versão nova do OTG. Só tipos, e as rotas que vieram depois do contrato. */
import type { Rule } from './contract.ts'

/** O id de um passo, do guia ou do tutorial, e quantos cabem no progresso de uma pessoa. */
export const STEP_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/, STEPS_MAX = 300

/** O que já se fez do guia do primeiro uso. step: onde a pessoa estava. skipped: o que ela deixou para depois. */
export interface FirstUse { state: 'pending' | 'done'; step: string | null; skipped: string[] }
/** O tutorial em formato de curso. seen: os ids dos passos vistos, como a tela os declara. offered: o convite já apareceu. */
export interface TutorialProgress { seen: string[]; last: string | null; offered: boolean; finishedAt: number | null }
export interface GuideState { firstUse: FirstUse; tutorial: TutorialProgress }
/** Só o que muda. see acrescenta e unsee tira; restart apaga tudo o que foi visto. finished: todos os passos de agora foram vistos. */
export interface GuideChange {
  firstUse?: Partial<FirstUse>
  tutorial?: { see?: string[]; unsee?: string[]; last?: string; offered?: true; finished?: true; restart?: true }
}

/** O que mudou em uma versão, como está no CHANGELOG.md dela: Markdown, em português. */
export interface VersionNotes { version: string; text: string }
/**
 * O painel e a versão mais nova publicada. how: quem o atualiza. "machine": ele roda dentro do serviço da máquina "machine", e atualizar uma é
 * atualizar o outro; "docker": o instalador, no servidor dele; "manual": quem o instalou. Sem "latest" não há nada mais novo, ou ninguém perguntou.
 */
export interface Updates { version: string; latest?: string; at: number | null; notes: VersionNotes[]; how: 'machine' | 'docker' | 'manual'; machine?: string; off?: true; failed?: true }

export const GUIDE_ROUTES = {
  'GET guide': { can: null, account: true },
  'PATCH guide': { can: null, account: true },
  'GET updates': { can: 'machines.manage', account: true },
  // Pergunta agora, sem esperar a vez do dia.
  'POST updates': { can: 'machines.manage', account: true },
} satisfies Record<string, Rule>

/** As versões de um CHANGELOG.md mais novas que a de agora, até a última, da mais nova para a mais antiga. */
export function notesBetween(changelog: string, current: string, latest: string, isNewer: (version: string, than: string) => boolean): VersionNotes[] {
  return changelog.split(/^## +(?=v?\d)/m).slice(1).flatMap(part => {
    const [head = '', ...rest] = part.split('\n'), version = /^v?(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/.exec(head)?.[1]
    return version && isNewer(version, current) && !isNewer(version, latest) ? [{ version, text: rest.join('\n').trim() }] : []
  })
}
