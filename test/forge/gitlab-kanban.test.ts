import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import type { Data } from '../../src/common.ts'
import { createForge } from '../../src/forge/index.ts'
import { createGitlab, withoutOrders } from '../../src/forge/gitlab.ts'
import type { Forge } from '../../src/engine/ports.ts'
import { scene, soma } from '../kanban/scene.ts'
import { errors, remoteEnv, sh, skip, startPostgres, stopCluster, temporary, until, type Repo } from '../kanban/support.ts'
import { gitlabNet, type Sent } from './glab.ts'

await startPostgres()
after(async () => { await stopCluster(); assert.deepEqual(errors, []) })

const REPO = 'gitlab.com/time/web/app', API = 'https://gitlab.com/api/v4/projects/time%2Fweb%2Fapp/', MR = 'https://gitlab.com/time/web/app/-/merge_requests/', TOKEN = 'glpat-' + 'Op8_'.repeat(6)
/** Only what gives the token: these tests are about what happens after the sign-in. */
const bin = temporary('glab'), before = process.env.PATH
writeFileSync(join(bin, 'glab'), '#!/bin/sh\n[ "$*" = "auth git-credential get" ] && echo "password=' + TOKEN + '"\n'); chmodSync(join(bin, 'glab'), 0o755)
process.env.PATH = bin + ':' + before

const answers = (t: TestContext, of: (path: string, sent: Sent) => unknown) => gitlabNet(t, sent => of(sent.method + ' ' + sent.url.replace(API, '').split('?')[0], sent))
const row = (more: Data = {}) => ({ iid: 7, web_url: MR + 7, state: 'opened', sha: 'aaa', detailed_merge_status: 'mergeable', merge_commit_sha: null, squash_commit_sha: null, head_pipeline: null, source_project_id: 1, target_project_id: 1, ...more })

test('GitLab: o estado do MR, da pipeline e do que segura o merge', async t => {
  let mr: Data = row(), pipelines: Data[] = [], jobs: Data[] = [], parents: string[] = []
  const sent = answers(t, path => path === 'GET merge_requests/7' ? mr : path === 'GET pipelines' ? pipelines : path.startsWith('GET repository/commits/') ? { parent_ids: parents } : path.endsWith('/jobs') ? jobs : undefined)
  const look = async (more: Data = {}, list: Data[] = []) => { mr = row(more); pipelines = list; return createGitlab().get(REPO, 7) }
  assert.deepEqual(await look(), { number: 7, url: MR + 7, state: 'open', headSha: 'aaa', mergeable: 'yes', mergeSha: null, checks: { state: 'none', failed: [] } })
  for (const [status, state] of [['success', 'passed'], ['skipped', 'passed'], ['running', 'pending'], ['created', 'pending'], ['waiting_for_resource', 'pending'], ['canceled', 'failed'], ['manual', 'manual']] as const)
    assert.equal((await look({ head_pipeline: { id: 3, sha: 'aaa', status } })).checks.state, state, status)
  // What was allowed to fail is not a reason.
  jobs = [{ name: 'testes', allow_failure: false }, { name: 'estilo', allow_failure: true }]
  assert.deepEqual((await look({ head_pipeline: { id: 3, sha: 'aaa', status: 'failed' } })).checks, { state: 'failed', failed: ['testes'] })
  jobs = []
  assert.deepEqual((await look({ head_pipeline: { id: 3, sha: 'aaa', status: 'failed' } })).checks.failed, ['pipeline 3 (failed)'])

  // A pipeline of an older commit says nothing about this one; the one of the merge result does.
  parents = ['base', 'velho']
  assert.equal((await look({ head_pipeline: { id: 3, sha: 'bbb', status: 'success' } })).checks.state, 'none')
  assert.equal((await look({ head_pipeline: { id: 3, sha: 'bbb', status: 'success' } }, [{ id: 4, status: 'running' }])).checks.state, 'pending')
  assert.ok(sent.at(-1)!.url.includes('pipelines?sha=aaa'))
  parents = ['base', 'aaa']
  assert.equal((await look({ head_pipeline: { id: 3, sha: 'bbb', status: 'success' } })).checks.state, 'passed')

  for (const [status, mergeable, blocked] of [['conflict', 'no', false], ['checking', 'unknown', false], ['ci_still_running', 'unknown', false], ['not_approved', 'unknown', true], ['draft_status', 'unknown', true], ['title_regex', 'unknown', true], ['coisa_nova', 'unknown', false]] as const) {
    const pr = await look({ detailed_merge_status: status })
    assert.deepEqual([pr.mergeable, Boolean(pr.blocked)], [mergeable, blocked], status)
  }
  // "Pipelines must succeed": a red one goes back to who wrote the code, and one that waits for a button asks for the button.
  const must = { detailed_merge_status: 'ci_must_pass' }
  assert.equal((await look({ ...must, head_pipeline: { id: 3, sha: 'aaa', status: 'failed' } })).mergeable, 'yes')
  assert.match((await look({ ...must, head_pipeline: { id: 3, sha: 'aaa', status: 'manual' } })).blocked!, /passo manual/)
  assert.equal((await look(must)).mergeable, 'unknown')
  // Before version 15.6.
  assert.equal((await look({ detailed_merge_status: undefined, merge_status: 'cannot_be_merged' })).mergeable, 'no')

  assert.deepEqual([(await look({ state: 'locked' })).state, (await look({ state: 'locked' })).mergeable, (await look({ state: 'closed' })).state], ['open', 'unknown', 'closed'])
  for (const [more, sha] of [[{ merge_commit_sha: 'm', squash_commit_sha: 's' }, 'm'], [{ squash_commit_sha: 's' }, 's'], [{}, 'aaa']] as const) assert.equal((await look({ state: 'merged', ...more })).mergeSha, sha)
})

test('GitLab: abre, acha só o da própria branch, comenta uma vez e manda o merge com o commit exato', async t => {
  const notes: string[] = [], made: Data[] = []
  let forks: Data[] = [], refuse = false
  const sent = answers(t, (path, { url, body }) => {
    if (path === 'GET merge_requests') return [...forks, ...made.map(() => row())]
    if (path === 'POST merge_requests') { made.push(body); return row() }
    if (path === 'GET merge_requests/7') return row()
    if (path === 'GET merge_requests/7/notes') { const page = Number(new URL(url).searchParams.get('page')); return Response.json(page === 1 ? [{ body: 'outro' }] : notes.map(text => ({ body: text })), { headers: { 'x-next-page': page === 1 ? '2' : '' } }) }
    if (path === 'POST merge_requests/7/notes') { notes.push(body.body); return { id: 1 } }
    if (path === 'GET pipelines') return []
    if (path === 'PUT merge_requests/7/merge') return refuse ? Response.json({ message: 'SHA does not match HEAD of source branch: bbb' }, { status: 409 }) : row({ state: 'merged' })
  })
  const gitlab = createGitlab()
  forks = [row({ iid: 5, source_project_id: 9 })]
  assert.equal(await gitlab.find(REPO, 'feature/1-x'), null)
  assert.ok(sent[0]!.url.endsWith('state=opened&per_page=20&source_branch=feature%2F1-x'))
  assert.equal((await gitlab.create(REPO, { branch: 'feature/1-x', base: 'main', title: '[OTG-1] x', body: 'Oi @<!-- -->ana\n/merge\n/assign @x' })).number, 7)
  assert.deepEqual(made, [{ source_branch: 'feature/1-x', target_branch: 'main', title: '[OTG-1] x', description: 'Oi @\u200bana\n\u200b/merge\n\u200b/assign @x', remove_source_branch: false }])
  assert.equal((await gitlab.find(REPO, 'feature/1-x'))!.number, 7)
  for (let i = 0; i < 2; i++) await gitlab.comment(REPO, 7, 'm1', 'Review aprovada.\n/approve')
  assert.deepEqual(notes, ['Review aprovada.\n\u200b/approve\n\n<!-- otg:m1 -->'])
  await gitlab.merge(REPO, 7, 'aaa')
  assert.deepEqual([sent.at(-1)!.method, sent.at(-1)!.body], ['PUT', { sha: 'aaa', should_remove_source_branch: false }])
  refuse = true
  await assert.rejects(gitlab.merge(REPO, 7, 'aaa'), /SHA does not match/)
  assert.equal(withoutOrders('veja src/a.ts\n  /close\n> /merge\n/home/ana\n//x\n1/2'), 'veja src/a.ts\n  \u200b/close\n> \u200b/merge\n\u200b/home/ana\n//x\n1/2')
})

test('cada repositório vai para quem o guarda', async () => {
  const seen: string[] = [], one = (name: string) => ({ homepage: async (repo: string) => { seen.push(name + ' ' + repo); return null } }) as unknown as Forge
  const forge = createForge({ github: one('github'), gitlab: one('gitlab') })
  for (const repo of ['dono/app', REPO, 'git.exemplo.com:8443/time/app']) await forge.homepage(repo)
  assert.deepEqual(seen, ['github dono/app', 'gitlab ' + REPO, 'gitlab git.exemplo.com:8443/time/app'])
})

/** A GitLab that keeps the merge requests of a repository of the test, and really merges. */
function server(t: TestContext, repo: () => Repo) {
  const mrs: { iid: number; branch: string; base: string; title: string; state: string; merge: string | null }[] = [], notes: string[] = []
  const state = { pipeline: undefined as undefined | string, status: 'mergeable', merges: 0, beforeMerge: undefined as undefined | (() => void) }
  const head = (branch: string) => sh(repo().bare, 'rev-parse', branch)
  const view = (mr: typeof mrs[number]) => row({ iid: mr.iid, web_url: MR + mr.iid, state: mr.state, sha: head(mr.branch), merge_commit_sha: mr.merge, detailed_merge_status: state.status, head_pipeline: state.pipeline ? { id: 1, sha: head(mr.branch), status: state.pipeline } : null })
  const sent = answers(t, (path, { url, body }) => {
    const mr = mrs.find(item => path.includes('merge_requests/' + item.iid))
    if (path === 'GET merge_requests') return mrs.filter(item => item.state === 'opened' && item.branch === new URL(url).searchParams.get('source_branch')).map(view)
    if (path === 'POST merge_requests') { mrs.push({ iid: mrs.length + 1, branch: body.source_branch, base: body.target_branch, title: body.title, state: 'opened', merge: null }); return view(mrs.at(-1)!) }
    if (path.startsWith('GET pipelines')) return path.endsWith('/jobs') ? [{ name: 'testes' }] : []
    if (path.endsWith('/notes')) { if (path.startsWith('GET')) return notes.map(text => ({ body: text })); notes.push(body.body); return { id: notes.length } }
    if (path.startsWith('GET') && mr) return view(mr)
    if (path.endsWith('/merge') && mr) {
      state.beforeMerge?.()
      if (body.sha !== head(mr.branch)) return Response.json({ message: 'SHA does not match HEAD of source branch: ' + head(mr.branch) }, { status: 409 })
      const clone = join(repo().folder, 'mr' + ++state.merges)
      execFileSync('git', ['clone', '-q', '-b', mr.base, repo().bare, clone], { env: remoteEnv, stdio: 'ignore' })
      sh(clone, 'merge', '-q', '--no-ff', '-m', 'merge', body.sha); sh(clone, 'push', '-q', 'origin', mr.base)
      Object.assign(mr, { state: 'merged', merge: sh(clone, 'rev-parse', 'HEAD') })
      return view(mr)
    }
  })
  return { mrs, notes, state, sent }
}
async function gitlabScene(t: TestContext, settings: Data = {}, behave: Parameters<typeof scene>[0] = soma) {
  let s!: Awaited<ReturnType<typeof scene>>
  const hub = server(t, () => s.repo), github = new Proxy({}, { get: (_, name) => name === 'homepage' ? async () => null : () => { throw new Error('O GitHub não entra nesta história.') } }) as Forge
  s = await scene(behave, settings, { forge: createForge({ github, gitlab: createGitlab() }) })
  s.base.projects = () => [{ path: s.repo.checkout, name: 'app', repo: REPO }]
  return { ...s, gitlab: hub }
}

test('Kanban no GitLab: do card à entrega, com MR, pipeline, comentário da review e merge no commit revisado', { skip }, async t => {
  const s = await gitlabScene(t), engine = s.start()
  s.gitlab.state.pipeline = 'running'
  const { id } = await s.create(s.project.id)
  const waiting = await s.drive(engine, id, card => card.stage === 'merging' || card.flag)
  assert.deepEqual([waiting.flag, waiting.project.repo, waiting.pr.url], [null, REPO, MR + 1])
  for (let i = 0; i < 5; i++) await engine.tick()
  assert.equal(s.gitlab.state.merges, 0)
  s.gitlab.state.pipeline = 'success'
  const card = await s.drive(engine, id, s.settled)
  assert.deepEqual([card.column, card.flag, card.pr.state], ['delivered', null, 'merged'])
  assert.equal(sh(s.repo.bare, 'show', 'main:soma.txt'), 'soma 1')
  assert.deepEqual([s.gitlab.mrs[0]!.branch, s.gitlab.mrs[0]!.title], ['feature/1-somar-numeros', '[OTG-1] Somar números'])
  assert.equal(s.gitlab.notes.length, 1)
  assert.match(s.gitlab.notes[0]!, new RegExp('Commit revisado: ' + card.review.sha))
  const said = (await s.events(id)).map(event => event.text)
  assert.ok(said.includes('MR !1 pronto para review.') && said.some(text => text.startsWith('MR !1 mesclado em main.')), JSON.stringify(said))
  assert.ok(!said.some(text => /GitHub|\bPR\b/.test(text)))
  assert.ok(s.gitlab.sent.every(one => one.token === TOKEN) && !JSON.stringify(await s.events(id)).includes(TOKEN))
  assert.deepEqual(s.failures, [])
  await s.close()
})

test('Kanban no GitLab: projeto sem pipeline é entregue do mesmo jeito', { skip }, async t => {
  const s = await gitlabScene(t), { id } = await s.create(s.project.id)
  assert.equal((await s.drive(s.start(), id, s.settled)).column, 'delivered')
  await s.close()
})

test('Kanban no GitLab: pipeline vermelha volta para a IA com o nome do que falhou', { skip }, async t => {
  const asked: string[] = [], s = await gitlabScene(t, {}, message => { asked.push(message.text); return soma(message) })
  Object.assign(s.gitlab.state, { pipeline: 'failed', status: 'ci_must_pass' })
  const { id } = await s.create(s.project.id)
  const engine = s.start()
  await s.drive(engine, id, () => asked.some(text => /verificações do GitLab falharam/.test(text)))
  assert.ok(asked.some(text => /verificações do GitLab falharam/.test(text) && /testes/.test(text)))
  assert.equal(s.gitlab.state.merges, 0)
  Object.assign(s.gitlab.state, { pipeline: 'success', status: 'mergeable' })
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('Kanban no GitLab: falta de aprovação e passo manual pedem a pessoa, e retomar segue', { skip }, async t => {
  const s = await gitlabScene(t), engine = s.start(), { id } = await s.create(s.project.id)
  s.gitlab.state.status = 'not_approved'
  assert.match((await s.drive(engine, id, card => card.flag)).flagReason, /precisa de aprovação no GitLab/)
  Object.assign(s.gitlab.state, { status: 'mergeable', pipeline: 'manual' })
  await s.act(id, 'resume')
  assert.match((await s.drive(engine, id, card => card.flag && /passo manual/.test(card.flagReason))).flagReason, /retome para fazer o merge/)
  assert.equal(s.gitlab.state.merges, 0)
  await s.act(id, 'resume')
  assert.equal((await s.drive(engine, id, s.settled)).column, 'delivered')
  await s.close()
})

test('Kanban no GitLab: um commit que entra na hora do merge é recusado pelo GitLab, testado e revisado antes de ir', { skip }, async t => {
  const s = await gitlabScene(t), { id } = await s.create(s.project.id)
  s.gitlab.state.beforeMerge = () => { s.gitlab.state.beforeMerge = undefined; s.repo.commit('feature/1-somar-numeros', 'outro.txt', 'de fora\n') }
  const card = await s.drive(s.start(), id, s.settled)
  assert.deepEqual([card.column, s.gitlab.state.merges], ['delivered', 1])
  assert.equal(s.gitlab.sent.filter(one => one.method === 'PUT').length, 2)
  // The one that came from outside went along, with a review of its own.
  assert.equal(s.gitlab.notes.length, 2)
  assert.equal(sh(s.repo.bare, 'show', 'main:outro.txt'), 'de fora')
  await s.close()
})

test('um painel de antes do GitLab recusa o nome dele, e os outros projetos da máquina não perdem os cards', { skip }, async t => {
  const s = await gitlabScene(t), seen: Data[][] = [], call = s.base.api.call
  s.base.api = { ...s.base.api, call: async (action, body) => {
    if (action !== 'register') return call(action, body)
    seen.push((body as Data).projects)
    return (body as Data).projects.some((item: Data) => item.repo && !/^[\w.-]+\/[\w.-]+$/.test(item.repo)) ? { status: 400, body: { error: 'Repositório inválido.' } } : call(action, body)
  } }
  const other = temporary('outro'); sh(other, 'init', '-q')
  s.base.projects = () => [{ path: s.repo.checkout, name: 'app', repo: REPO }, { path: other, name: 'outro', repo: 'dono/outro' }]
  await s.start().tick()
  assert.deepEqual(seen.map(list => list.map(item => item.repo)), [[REPO, 'dono/outro'], [null, 'dono/outro']])
  await until(async () => (await s.client('GET', '/projects')).body.projects.some((item: Data) => item.repo === 'dono/outro'))
  await s.close()
})
