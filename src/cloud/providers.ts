import type { CloudProvider } from '../../shared/cloud.ts'
import { AWS_FIELDS } from './aws.ts'
import { AZURE_FIELDS, azureLimiter, createAzure } from './azure.ts'
import type { Limiter } from './caller.ts'
import type { CloudDriver } from './driver.ts'
import { createEc2, ec2Limiter } from './ec2.ts'
import { createGoogle, GOOGLE_FIELDS, googleLimiter } from './google.ts'
import { createHostinger, hostingerLimiter } from './hostinger.ts'
import { createLightsail, lightsailLimiter } from './lightsail.ts'
import { createMagalu, magaluLimiter } from './magalu.ts'

/** What a person gives to connect an account. Everything in it goes to the vault, also what is not secret. */
export interface Field {
  test: RegExp; optional?: true
  /** Its last characters tell this key from another on the screen. With a name, the ones of what `read` took from it. */
  tail?: true | string
  /** What is kept of a file, in place of it. Nothing: it is not the file this provider gives. */
  read?(text: string): Record<string, string> | undefined
}
export interface Provider {
  name: string
  fields: Record<string, Field>
  limiter: () => Limiter
  /** `open` opens the vault, at each call: nothing keeps the key in memory. */
  driver(open: () => Record<string, string>, limiter: Limiter): CloudDriver
}

/** The connectors there are. A provider that is not here cannot be connected, and no screen offers it. */
export const providers: Partial<Record<CloudProvider, Provider>> = {
  hostinger: { name: 'Hostinger', fields: { token: { test: /^[\x21-\x7e]{16,512}$/, tail: true } }, limiter: hostingerLimiter, driver: (open, limiter) => createHostinger(open, limiter).driver },
  magalu: { name: 'Magalu Cloud', fields: { key: { test: /^[\x21-\x7e]{16,512}$/, tail: true } }, limiter: magaluLimiter, driver: createMagalu },
  'aws-ec2': { name: 'Amazon EC2', fields: AWS_FIELDS, limiter: ec2Limiter, driver: createEc2 },
  'aws-lightsail': { name: 'Amazon Lightsail', fields: AWS_FIELDS, limiter: lightsailLimiter, driver: createLightsail },
  azure: { name: 'Microsoft Azure', fields: AZURE_FIELDS, limiter: azureLimiter, driver: createAzure },
  google: { name: 'Google Cloud', fields: GOOGLE_FIELDS, limiter: googleLimiter, driver: createGoogle },
}
