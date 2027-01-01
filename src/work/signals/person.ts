import type { Data } from '../../common.ts'
import type { Signal } from '../signal.ts'

/** Whoever has just clicked is about to click again. The time without work only begins after it. */
const ACTED_MS = 5 * 60_000
/** What the screens ask for by themselves while they are open, and what the relay asks. All the rest that is not a GET is somebody doing something. */
const LOOKS: Record<string, readonly string[]> = {
  'POST github': ['issues', 'boards', 'cards'], 'POST git': ['status', 'diff', 'log', 'branches'], 'POST files': ['list', 'read'], 'POST runtime': ['logs'], 'POST dns': ['list-domains', 'list-records', 'verify'],
  'POST terminal': ['list', 'snapshot', 'layout', 'save-layout', 'resize'], 'POST projects': ['refresh'], 'POST dev': ['logs', 'ticket', 'forget'], 'POST machine': ['measure-space', 'prepare-stop', 'cancel-stop'], 'POST ssh': ['probe'], 'POST devices/adb': ['resume'],
}
/** A page left open is not a person: only what somebody asks for counts. */
export const acts = (route: string, body: Data | undefined) => !route.startsWith('GET ') && !LOOKS[route]?.includes(String(body?.action ?? ''))

const last = new WeakMap<object, number>()
/** services: what tells one OTG from another in the same process, which only happens in the tests. */
export const actedNow = (services: object) => { last.set(services, Date.now()) }
export const person: Signal = {
  failed: { text: 'Não deu para conferir quem usa o painel.' },
  read({ services }) {
    const at = last.get(services) ?? 0, now = Date.now()
    // A clock that went back does not hold the machine until it gets there again.
    return at <= now && now - at < ACTED_MS ? [{ kind: 'person', what: { text: 'Alguém usou o painel há pouco' }, project: null, owner: null, since: at, until: at + ACTED_MS }] : []
  },
}
