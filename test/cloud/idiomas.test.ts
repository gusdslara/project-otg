import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { AWS_ACTIONS } from '../../src/cloud/aws.ts'
import { azureRule } from '../../src/cloud/azure.ts'
import { googleRule } from '../../src/cloud/google.ts'

const root = join(import.meta.dirname, '../..'), read = (path: string) => readFileSync(join(root, path), 'utf8')
/** Only for the log, for the database and for the names nobody translates. */
const INTERNAL = /^(Nuvem: |GET |POST |PATCH |DELETE |SELECT |INSERT |UPDATE |Bearer |Amazon |Magalu Cloud$|Microsoft Azure$|Google Cloud$|Percentage |Network |Gasto medido:$|Nuvem [a-z])/
const params = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join()
const said = [...new Set(readdirSync(join(root, 'src/cloud')).filter(name => name.endsWith('.ts')).flatMap(name => [...read('src/cloud/' + name).matchAll(/'((?:[^'\\\n]|\\.)*)'/g)].map(match => match[1]!)))]
  .filter(text => /^(\{\{|\p{Lu})/u.test(text) && / /.test(text) && /\p{Ll}/u.test(text) && !INTERNAL.test(text))

test('o que o painel diz sobre a nuvem tem tradução nos outros três idiomas, e está na lista que a tela confere', () => {
  assert.ok(said.length > 120, String(said.length))
  for (const language of ['en', 'es', 'fr']) {
    const pack: Record<string, string> = Object.assign({}, ...readdirSync(join(root, 'shared/i18n', language)).map(name => JSON.parse(read('shared/i18n/' + language + '/' + name))))
    assert.deepEqual(said.filter(text => !pack[text] || params(pack[text]) !== params(text)), [], language)
  }
  // Without this list the check of the web would take the translation for a leftover, and somebody would delete it.
  const screen = readdirSync(join(root, 'webapp/src'), { recursive: true, encoding: 'utf8' }).filter(name => /\.tsx?$/.test(name) && !/\.test\./.test(name)).map(name => read('webapp/src/' + name)).join('\n')
  assert.deepEqual(said.filter(text => !screen.includes("'" + text + "'")), [])
})

test('a política que docs/nuvem.md manda copiar tem o que o OTG pede à Amazon, e nada além', () => {
  const doc = read('docs/nuvem.md'), policy = (name: string) => JSON.parse(new RegExp('```json ' + name + '\\n([^`]+)```').exec(doc)![1]!) as { Statement: { Action: string[]; Resource: string; Condition?: object }[] }
  for (const [name, wanted] of [['aws-ec2', [['ec2', 'ec2'], ['monitoring', 'cloudwatch']]], ['aws-lightsail', [['lightsail', 'lightsail']]]] as const) {
    const { Statement } = policy(name), asked = wanted.flatMap(([service, prefix]) => { const { read, act } = AWS_ACTIONS[service]!; return [...read, ...act].map(action => prefix + ':' + action) })
    assert.deepEqual(Statement.flatMap(({ Action }) => Action).sort(), asked.sort(), name)
    // What turns on and off only reaches the machines with the tag.
    for (const { Action, Resource, Condition } of Statement) if (Action.some(action => /:(?:Start|Stop|Reboot)/.test(action))) { assert.notEqual(Resource, '*'); assert.ok(Condition) }
  }
  // The question that Amazon charges for is in a policy of its own, that nobody copies without wanting to.
  assert.deepEqual(policy('aws-ec2-custo').Statement.flatMap(({ Action }) => Action), AWS_ACTIONS.ce!.read.map(action => 'ce:' + action))
  // The one of Azure is told by the paths, and the one of Google by its own names: turning off without releasing is in neither.
  const vm = '/subscriptions/00000000-0000-4000-8000-000000000000/resourceGroups/rg-otg/providers/Microsoft.Compute/virtualMachines/vps-dev', key = { subscription: '00000000-0000-4000-8000-000000000000', groups: 'rg-otg' }, block = (name: string) => new RegExp('```\\w+ ' + name + '\\n([^`]+)```').exec(doc)![1]!
  const azure = (JSON.parse(block('azure-agir')) as { Actions: string[] }).Actions.map(action => /virtualMachines\/(\w+)\/action$/.exec(action)![1]!)
  assert.deepEqual(azure, ['start', 'deallocate', 'restart'])
  for (const verb of azure) assert.equal(azureRule('POST', vm + '/' + verb + '?api-version=2026-04-01', key).kind, 'act')
  const google = [...block('google-agir').matchAll(/compute\.instances\.(\w+)/g)].map(match => match[1]!)
  assert.deepEqual(google, ['start', 'stop', 'reset'])
  for (const verb of google) assert.equal(googleRule('POST', '/compute/v1/projects/exemplo-projeto/zones/southamerica-east1-b/instances/vps-dev/' + verb + '?requestId=0d2f7c1e-0000-4222-8333-944455556666', 'exemplo-projeto').kind, 'act')
  assert.doesNotMatch(block('azure-ver') + block('google-ver'), /start|stop|deallocate|powerOff|delete|write|reset/)
  assert.doesNotMatch(/```text magalu\n([^`]+)```/.exec(doc)![1]!, /delete|restore|retype|vm_instance_create/)
})
