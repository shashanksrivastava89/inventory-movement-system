/**
 * Who is in a group mailbox, when the directory can say.
 *
 * The approval matrix names sa_india@example.com as the Sales Admin, and an
 * address alone does not tell anybody who reads it. There are two kinds of
 * thing behind an address like that, and Microsoft Graph answers for only one:
 *
 *   - a **group** (a distribution list, a Microsoft 365 group, a mail-enabled
 *     security group): `groups?$filter=mail eq '…'` finds it and
 *     `transitiveMembers` lists who is in it;
 *   - a **shared mailbox**: a user object with no password. Who may open it is
 *     an Exchange permission, not a membership, and Graph has no call that
 *     lists it.
 *
 * So membership is kept in DIMS first (`GroupMember`, edited in User
 * Management) and the directory adds to it where it can. Nothing here runs
 * until a deployment supplies the three settings below; the credentials come
 * from the environment at deploy and never from this repository, like the mail
 * credentials and the Teams webhook.
 */

import { Injectable, Logger } from '@nestjs/common'

export interface DirectoryPerson {
  readonly objectId: string
  readonly email: string
  readonly displayName: string
}

export type DirectoryAnswer =
  | { readonly kind: 'group'; readonly name: string; readonly members: readonly DirectoryPerson[] }
  /** A shared mailbox: Graph knows the address and not who reads it. */
  | { readonly kind: 'mailbox'; readonly name: string }
  | { readonly kind: 'unknown' }

const GRAPH = 'https://graph.microsoft.com/v1.0'

@Injectable()
export class DirectoryService {
  private readonly logger = new Logger(DirectoryService.name)
  private token: { value: string; until: number } | null = null

  /** Whether this deployment can ask Graph at all. */
  connected(): boolean {
    return !!(process.env.GRAPH_TENANT_ID && process.env.GRAPH_CLIENT_ID && process.env.GRAPH_CLIENT_SECRET)
  }

  /** What the directory says is behind an address. Call only when `connected()`. */
  async membersOf(address: string): Promise<DirectoryAnswer> {
    const mail = address.trim().toLowerCase().replace(/'/g, "''")
    const found = await this.get<{ value: { id: string; displayName: string }[] }>(
      `/groups?$filter=mail eq '${encodeURIComponent(mail)}'&$select=id,displayName`,
    )
    const group = found?.value?.[0]
    if (group) {
      const members: DirectoryPerson[] = []
      let next: string | null =
        `/groups/${group.id}/transitiveMembers/microsoft.graph.user?$select=id,displayName,mail,userPrincipalName&$top=999`
      while (next) {
        const page: {
          value: { id: string; displayName: string; mail: string | null; userPrincipalName: string }[]
          '@odata.nextLink'?: string
        } | null = await this.get(next)
        for (const one of page?.value ?? []) {
          const email = (one.mail ?? one.userPrincipalName ?? '').toLowerCase()
          if (email) members.push({ objectId: one.id, email, displayName: one.displayName || email })
        }
        next = page?.['@odata.nextLink']?.replace(GRAPH, '') ?? null
      }
      return { kind: 'group', name: group.displayName, members }
    }
    const user = await this.get<{ id: string; displayName: string }>(
      `/users/${encodeURIComponent(address.trim().toLowerCase())}?$select=id,displayName`,
    )
    return user ? { kind: 'mailbox', name: user.displayName } : { kind: 'unknown' }
  }

  private async get<T>(path: string): Promise<T | null> {
    const response = await fetch(`${GRAPH}${path}`, {
      headers: { authorization: `Bearer ${await this.bearer()}`, consistencylevel: 'eventual' },
    })
    if (response.status === 404) return null
    if (!response.ok) {
      this.logger.warn(`Graph answered ${response.status} for ${path.split('?')[0]}`)
      throw new Error(`The directory answered ${response.status}.`)
    }
    return (await response.json()) as T
  }

  /** An app token, kept until a minute before it lapses. */
  private async bearer(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value
    const tenant = process.env.GRAPH_TENANT_ID ?? ''
    const body = new URLSearchParams({
      client_id: process.env.GRAPH_CLIENT_ID ?? '',
      client_secret: process.env.GRAPH_CLIENT_SECRET ?? '',
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    })
    const response = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (!response.ok) throw new Error(`The directory refused DIMS's sign-in (${response.status}).`)
    const answer = (await response.json()) as { access_token: string; expires_in: number }
    this.token = { value: answer.access_token, until: Date.now() + Math.max(60, answer.expires_in - 60) * 1000 }
    return answer.access_token
  }
}
