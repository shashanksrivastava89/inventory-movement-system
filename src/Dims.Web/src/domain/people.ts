/**
 * People as the switcher and User Management read them: which screens a
 * person can look through, where the approval matrix names them, and which of
 * their roles came with a group mailbox.
 *
 * Pure, so the one list the switcher draws and the table User Management draws
 * say the same thing about the same colleague.
 */

import type { Persona } from '../app/routes'

/** The persona their roles give them, first; then every other one they may wear. */
export function personaChoices(roles: readonly string[]): Persona[] {
  const out: Persona[] = []
  const add = (persona: Persona, when: boolean) => {
    if (when && !out.includes(persona)) out.push(persona)
  }
  add('admin', roles.includes('SALES_ADMIN'))
  add('approver', roles.includes('APPROVER'))
  add('finance', roles.includes('FINANCE_ASSETS'))
  add('requestor', roles.includes('REQUESTOR') || !roles.length)
  add('sysadmin', roles.includes('SYS_ADMIN'))
  add('everything', roles.includes('SYS_ADMIN'))
  return out
}

export const PERSONA_WORDS: Readonly<Record<Persona, string>> = {
  admin: 'Sales Admin',
  approver: 'Approver',
  finance: 'Finance',
  requestor: 'Requester',
  sysadmin: 'IT',
  everything: 'Every screen',
}

export interface MatrixCounts {
  readonly requester: number
  readonly reviewer: number
  readonly desk: number
  readonly manager: number
  readonly extension: number
}

/** Where the matrix names somebody, as short facts: "FAS cross-check ×14". */
export function matrixTags(counts: MatrixCounts): string[] {
  const tag = (n: number, word: string) => (n ? [n > 1 ? `${word} ×${n}` : word] : [])
  return [
    ...tag(counts.requester, 'Requester'),
    ...tag(counts.reviewer, 'FAS cross-check'),
    ...tag(counts.desk, 'Sales Admin'),
    ...tag(counts.manager, 'Sales Manager'),
    ...tag(counts.extension, 'Extensions'),
  ]
}

/**
 * The roles a person has only because a group mailbox they read holds them,
 * each with the group's name. A role they also hold themselves is theirs.
 */
export function inheritedRoles(
  own: readonly string[],
  groups: readonly { readonly displayName: string; readonly roles: readonly string[] }[],
): { role: string; via: string }[] {
  const out: { role: string; via: string }[] = []
  for (const group of groups) {
    for (const role of group.roles) {
      if (!own.includes(role) && !out.some((one) => one.role === role)) out.push({ role, via: group.displayName })
    }
  }
  return out
}

/** Everything a person might be found by in the switcher. */
export function switchableText(person: {
  readonly displayName: string
  readonly email: string
  readonly division: string | null
  readonly roles: readonly string[]
  readonly groups: readonly { readonly displayName: string }[]
  readonly matrix: MatrixCounts
}): string {
  return [
    person.displayName,
    person.email,
    person.division ?? '',
    ...person.roles,
    ...personaChoices(person.roles).map((one) => PERSONA_WORDS[one]),
    ...person.groups.map((group) => group.displayName),
    ...matrixTags(person.matrix),
  ]
    .join(' ')
    .toLowerCase()
}
