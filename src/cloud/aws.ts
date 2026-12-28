import { AwsClient } from 'aws4fetch'
import { XMLParser } from 'fast-xml-parser'
import type { CloudProblem } from '../../shared/cloud.ts'
import { digest, HttpError, type Data } from '../common.ts'
import { COST, createSender, parsed, type Limiter } from './caller.ts'
import { CloudFailure } from './driver.ts'
import { places } from './places.ts'

/** A region becomes part of the address the request goes to. */
export const AWS_REGION = /^[a-z]{2}(?:-[a-z]{2,12}){1,2}-\d{1,2}$/
/** The key, and the regions the person chose. Without them, all the ones of the account. */
export const AWS_FIELDS = {
  accessKeyId: { test: /^[A-Z0-9]{16,128}$/, tail: true as const }, secretAccessKey: { test: /^[A-Za-z0-9/+=_-]{30,128}$/ },
  regions: { test: /^[a-z]{2}(?:-[a-z]{2,12}){1,2}-\d{1,2}(?:[ ,]+[a-z]{2}(?:-[a-z]{2,12}){1,2}-\d{1,2}){0,29}$/, optional: true as const },
}
/** Everything this program can say to Amazon. What creates, changes or deletes a machine is not here, and neither is forcing one to stop. */
export const AWS_ACTIONS: Record<string, { act: string[]; read: string[] }> = {
  ec2: { read: ['DescribeRegions', 'DescribeInstances', 'GetConsoleOutput'], act: ['StartInstances', 'StopInstances', 'RebootInstances'] },
  lightsail: { read: ['GetRegions', 'GetInstances', 'GetInstance', 'GetInstanceMetricData', 'GetOperationsForResource', 'GetBundles', 'GetCostEstimate'], act: ['StartInstance', 'StopInstance', 'RebootInstance'] },
  monitoring: { read: ['GetMetricStatistics'], act: [] }, sts: { read: ['GetCallerIdentity'], act: [] },
  // Each page of this one is charged, so it is only called for who turned it on, once a day.
  ce: { read: ['GetCostAndUsage'], act: [] },
}
const TARGET: Record<string, [string, string]> = { lightsail: ['Lightsail_20161128', '1.1'], monitoring: ['GraniteServiceVersion20100801', '1.0'], ce: ['AWSInsightsIndexService', '1.1'] }
const VERSION: Record<string, string> = { ec2: '2016-11-15', sts: '2011-06-15' }

const CODES: [RegExp, CloudProblem][] = [
  [/^(?:AuthFailure|InvalidClientTokenId|UnrecognizedClientException|SignatureDoesNotMatch|IncompleteSignature|MissingAuthenticationToken|InvalidAccessKeyId|OptInRequired)$/, 'credential'],
  [/^(?:RequestExpired|RequestTimeTooSkewed)$/, 'clock'],
  [/^(?:UnauthorizedOperation|AccessDenied|AccessDeniedException)$/, 'denied'],
  [/^(?:InvalidInstanceID\.\w+|NotFoundException|DoesNotExist)$/, 'not-found'],
  [/^(?:RequestLimitExceeded|Throttling|ThrottlingException|TooManyRequestsException)$/, 'too-many'],
  [/^(?:InsufficientInstanceCapacity|InsufficientCapacity|InsufficientHostCapacity|InstanceLimitExceeded|VcpuLimitExceeded)$/, 'no-capacity'],
  [/^OperationNotPermitted$/, 'protected'],
  [/^(?:InternalError|InternalFailure|ServiceException|ServiceUnavailable|Unavailable)$/, 'unreachable'],
]
/** The name of the error, never the status alone: in Lightsail almost everything is a 400. */
export function awsProblem(tag: string, message = ''): CloudProblem | undefined {
  if (tag === 'InvalidSignatureException') return /expired|not yet current/i.test(message) ? 'clock' : 'credential'
  // Lightsail has a single name for "wrong state" and for "no room".
  if (tag === 'OperationFailureException' && /capacity/i.test(message)) return 'no-capacity'
  return CODES.find(([pattern]) => pattern.test(tag))?.[1]
}

/** Values stay as text: a machine may be called "007". */
const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, isArray: name => name === 'item' })
export const itemsOf = (set: any): Data[] => Array.isArray(set?.item) ? set.item : []
const first = (value: any) => Array.isArray(value) ? value[0] : value

/** The calls to Amazon, signed here with the key of the account. */
export function createAws(open: () => Record<string, string>, limiter: Limiter) {
  const secrets = () => { const { accessKeyId, secretAccessKey } = open(); return [accessKeyId, secretAccessKey] }
  const send = createSender({ limiter, secrets, told({ text }) {
    let tag = '', message = ''
    if (text.trimStart().startsWith('<')) { try { const root = parser.parse(text), error = first((root.Response?.Errors ?? root.ErrorResponse)?.Error); tag = String(error?.Code ?? ''); message = String(error?.Message ?? '') } catch { /* The status says it. */ } }
    else try { const body = JSON.parse(text), error = body.Error ?? body; tag = String(error.__type ?? error.Code ?? '').split('#').at(-1)!; message = String(error.message ?? error.Message ?? '') } catch { /* The same. */ }
    // The number of the account goes in many messages, and says nothing that helps.
    return { problem: awsProblem(tag, message), tag, said: [tag, message.replace(/\b\d{12}\b/g, '(conta)')].filter(Boolean).join(': ') || undefined }
  } })

  return async function call(service: 'ec2' | 'lightsail' | 'monitoring' | 'sts' | 'ce', region: string, action: string, params: Data = {}): Promise<any> {
    const rehearsal = params.DryRun === 'true', known = AWS_ACTIONS[service], acts = known.act.includes(action)
    if (!acts && !known.read.includes(action)) throw new HttpError(422, 'O OTG não faz este pedido à Amazon.')
    if (!AWS_REGION.test(region)) throw new CloudFailure('not-found')
    const json = TARGET[service], { text } = await send((acts && !rehearsal) || service === 'ce' ? 'act' : 'read', () => {
      const [accessKeyId, secretAccessKey] = secrets()
      // It would repeat up to ten times by itself, also an action.
      const client = new AwsClient({ accessKeyId, secretAccessKey, retries: 0 })
      return client.sign(places.aws(service, region), {
        method: 'POST', aws: { service, region, allHeaders: true },
        ...(json ? { headers: { 'content-type': 'application/x-amz-json-' + json[1], 'x-amz-target': json[0] + '.' + action }, body: JSON.stringify(params) }
          : { headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', ...(service === 'sts' ? { accept: 'application/json' } : {}) }, body: new URLSearchParams({ Action: action, Version: VERSION[service], ...params }).toString() }),
      })
    }, service === 'ce' || action === 'GetCostEstimate' ? COST : undefined)
    if (service !== 'ec2') return parsed(text)
    let root
    try { root = parser.parse(text)[action + 'Response'] } catch { /* Below. */ }
    if (root === undefined) throw new CloudFailure('unreachable', 'A resposta não é da Amazon.')
    return root
  }
}
export type AwsCall = ReturnType<typeof createAws>

/** The regions to look in: the ones the person wrote, or the ones the account has. */
export function regionsOf(open: () => Record<string, string>, ask: () => Promise<string[]>) {
  let kept: { at: number; list: string[] } | undefined
  return async (): Promise<string[]> => {
    const chosen = (open().regions ?? '').split(/[ ,]+/).filter(Boolean)
    if (chosen.length) return [...new Set(chosen)]
    if (!kept || Date.now() - kept.at > 3_600_000) kept = { at: Date.now(), list: (await ask()).filter(region => AWS_REGION.test(region)) }
    return kept.list
  }
}
/** Each region on its own: one that fails does not hide the others, and when all of them fail the reason is the first one. */
export async function everyRegion<T>(regions: string[], work: (region: string) => Promise<T[]>): Promise<{ items: T[]; failed: { where: string; reason: string }[] }> {
  const answers = await Promise.allSettled(regions.map(work))
  const failed = answers.flatMap((answer, index) => answer.status === 'rejected' ? [{ where: regions[index], reason: answer.reason instanceof HttpError ? answer.reason.message : 'O provedor não respondeu.' }] : [])
  if (answers.length && failed.length === answers.length) throw (answers[0] as PromiseRejectedResult).reason
  return { items: answers.flatMap(answer => answer.status === 'fulfilled' ? answer.value : []), failed }
}
/** Tests the key without any permission, and gives the end of the number of the account. */
export async function identity(call: AwsCall): Promise<string> {
  const number = await numberOf(call)
  return number ? 'final ' + number.slice(-4) : ''
}
const numberOf = async (call: AwsCall) => String((await call('sts', 'us-east-1', 'GetCallerIdentity')).GetCallerIdentityResponse?.GetCallerIdentityResult?.Account ?? '')
/** The same for EC2 and Lightsail, which are one bill. */
export async function payer(call: AwsCall): Promise<string> {
  const number = await numberOf(call)
  if (!number) throw new CloudFailure('unreachable')
  return digest('aws ' + number)
}
