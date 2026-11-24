/**
 * User Management, as data: which people a lens shows, what a role is called,
 * and what a save actually changes.
 *
 * Pure, so the screen is only drawing. The one rule worth stating twice: a
 * save sends only what moved, for the person and for each of their routes,
 * because the audit records one row per field that changed and a form that
 * sent everything would make every save look like it changed everything.
 */

import type { PersonEdit, PersonRow, RouteEdit, RouteRow } from '../api/client'

/** The roles, in the order a person reads them, with the words the business uses. */
export const ROLE_ORDER = [
  'REQUESTOR',
  'REVIEWER',
  'SALES_ADMIN',
  'APPROVER',
  'FINANCE_ASSETS',
  'FINANCE_INDIA',
  'SYS_ADMIN',
] as const

const ROLE_WORDS: Readonly<Record<string, string>> = {
  REQUESTOR: 'Requester',
  REVIEWER: 'FAS reviewer',
  SALES_ADMIN: 'Sales Admin',
  APPROVER: 'Approver',
  FINANCE_ASSETS: 'Finance, assets',
  FINANCE_INDIA: 'Finance, India',
  SYS_ADMIN: 'IT',
}

export function roleWord(role: string): string {
  return ROLE_WORDS[role] ?? role
}

export type UserLens = 'all' | 'matrix' | 'reviewers' | 'desk' | 'approvers' | 'off'

/** The lenses, the roles among them in `ROLE_ORDER`'s order. */
export const USER_LENSES: readonly { readonly key: UserLens; readonly label: string }[] = [
  { key: 'all', label: 'Everybody' },
  { key: 'matrix', label: 'On the matrix' },
  { key: 'reviewers', label: 'FAS reviewers' },
  // 29-Sep-2026: "In user management, add a tab/filter for Sales Admin too".
  { key: 'desk', label: 'Sales Admin' },
  { key: 'approvers', label: 'Approvers' },
  { key: 'off', label: 'Switched off' },
]

export function lensOf(raw: string | null): UserLens {
  return USER_LENSES.some((lens) => lens.key === raw) ? (raw as UserLens) : 'all'
}

/** Who a lens and a search show. */
export function usersIn(rows: readonly PersonRow[], lens: UserLens, query: string): PersonRow[] {
  const term = query.trim().toLowerCase()
  return rows.filter((row) => {
    if (term && !row.displayName.toLowerCase().includes(term) && !row.email.includes(term)) return false
    switch (lens) {
      case 'matrix':
        return row.routes.some((route) => route.isActive) || row.reviews + row.approves + row.extends > 0
      case 'reviewers':
        return row.roles.includes('REVIEWER')
      /*
       * The desk: their own role, one a group mailbox they read gives them (the
       * matrix's Sales Admin column is sa_india@ since v3), or a lane naming them
       * at its Sales Admin level.
       */
      case 'desk':
        return row.roles.includes('SALES_ADMIN') || row.groups.some((group) => group.roles.includes('SALES_ADMIN')) || row.desks > 0
      case 'approvers':
        return row.roles.includes('APPROVER')
      case 'off':
        return !row.isActive
      default:
        return true
    }
  })
}

export function usersHeading(count: number, loading: boolean): string {
  if (loading) return 'People'
  return count === 1 ? '1 person' : `${count} people`
}

/** Where a route sits in the business's picture: "LSG · Sales · South". */
export function placeOf(route: Pick<RouteRow, 'division' | 'team' | 'region'>): string {
  return [route.division, route.team, route.region].filter(Boolean).join(' · ')
}

/** Who a requester's requests go to, in order: "Beauden Ganga Kerlin, then Feargal Butala". */
export function routeLine(route: RouteRow): string {
  const reviewer = route.reviewer?.displayName ?? 'no reviewer'
  const manager = route.manager?.displayName ?? 'no manager'
  return `${reviewer}, then ${manager}`
}

/** The matrix's four columns for one route, as ids — '' for nobody. */
export interface RouteForm {
  readonly reviewer: string
  readonly desk: string
  readonly manager: string
  readonly extension: string
  readonly isActive: boolean
}

export interface PersonForm {
  readonly displayName: string
  readonly division: 'LSG' | 'CDG' | ''
  readonly isActive: boolean
  readonly roles: readonly string[]
  /** The address is a group mailbox: nobody signs in as it, its members act for it. */
  readonly isGroup: boolean
  readonly routes: Readonly<Record<string, RouteForm>>
}

export function personFormOf(row: PersonRow): PersonForm {
  return {
    displayName: row.displayName,
    division: row.division ?? '',
    isActive: row.isActive,
    roles: [...row.roles],
    isGroup: row.isGroup,
    routes: Object.fromEntries(
      row.routes.map((route) => [
        route.id,
        {
          reviewer: route.reviewer?.id ?? '',
          desk: route.desk?.id ?? '',
          manager: route.manager?.id ?? '',
          extension: route.extension?.id ?? '',
          isActive: route.isActive,
        },
      ]),
    ),
  }
}

const sameRoles = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((role) => b.includes(role))

/** What a save changes about the person: only what moved. */
export function personEdit(before: PersonRow, form: PersonForm): PersonEdit {
  const edit: PersonEdit = {}
  const name = form.displayName.trim()
  if (!before.knownToEntra && name && name !== before.displayName) edit.displayName = name
  if (form.division !== (before.division ?? '')) edit.division = form.division
  if (form.isActive !== before.isActive) edit.isActive = form.isActive
  if (!sameRoles(form.roles, before.roles)) edit.roles = [...form.roles]
  if (form.isGroup !== before.isGroup) edit.isGroup = form.isGroup
  return edit
}

/** The people, and the group mailboxes, apart: each has a tab of its own. */
export function splitAccounts(rows: readonly PersonRow[]): { people: PersonRow[]; groups: PersonRow[] } {
  return { people: rows.filter((row) => !row.isGroup), groups: rows.filter((row) => row.isGroup) }
}

/** Where the matrix names somebody, counted: what the People table says beside each name. */
export function matrixCountsOf(row: PersonRow): {
  requester: number
  reviewer: number
  desk: number
  manager: number
  extension: number
} {
  return {
    requester: row.routes.filter((route) => route.isActive).length,
    reviewer: row.reviews,
    desk: row.desks,
    manager: row.approves,
    extension: row.extends,
  }
}

/** What a save changes about each route, leaving out the routes nobody touched. */
export function routeEdits(before: PersonRow, form: PersonForm): { readonly id: string; readonly edit: RouteEdit }[] {
  return before.routes.flatMap((route) => {
    const next = form.routes[route.id]
    if (!next) return []
    const edit: RouteEdit = {}
    if (next.reviewer !== (route.reviewer?.id ?? '')) edit.reviewerUserId = next.reviewer
    if (next.desk !== (route.desk?.id ?? '')) edit.deskUserId = next.desk
    if (next.manager !== (route.manager?.id ?? '')) edit.managerUserId = next.manager
    if (next.extension !== (route.extension?.id ?? '')) edit.extensionUserId = next.extension
    if (next.isActive !== route.isActive) edit.isActive = next.isActive
    return Object.keys(edit).length ? [{ id: route.id, edit }] : []
  })
}

/** The people a route's column may name: everybody who can sign in, by name. */
export function peopleChoices(
  rows: readonly PersonRow[],
  nobody: string | null,
): readonly { value: string; label: string }[] {
  const people = rows
    .filter((row) => row.isActive)
    // A group mailbox is named as one, so nobody picks it thinking it is a person.
    .map((row) => ({ value: row.id, label: row.isGroup ? `${row.displayName} · group mailbox` : row.displayName }))
    .sort((a, b) => a.label.localeCompare(b.label))
  return nobody === null ? people : [{ value: '', label: nobody }, ...people]
}

/** Why a form cannot be saved, or null. */
export function personProblem(form: PersonForm): string | null {
  if (form.displayName.trim().length < 2) return 'A name is at least two letters.'
  for (const route of Object.values(form.routes)) {
    if (!route.manager) return 'Every route needs a Sales Manager.'
  }
  return null
}
