import type { Me, RelayInput, RelayReply } from '@/lib/contract'

export type MyChange = RelayInput['PATCH me']
export type MyChanged = RelayReply['PATCH me']
export const organizationOf = (me: Me | undefined) => me?.organization ?? ''
