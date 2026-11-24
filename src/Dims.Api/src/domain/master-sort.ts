/**
 * Which column a master table may be sorted by, and in which direction.
 *
 * The tables page on the server — fifty rows at a time out of several hundred
 * — so sorting has to happen there too. Sorting the fifty rows that arrived
 * would put the right order on the wrong rows, which is worse than no sorting
 * at all: it looks like it worked.
 *
 * An allow-list rather than a field name off the wire, because the value
 * reaches `orderBy` and a query string should not be able to name a column.
 * Anything unrecognised falls back to the order the table had before, so a
 * stale link or a typo shows the table rather than an error.
 *
 * Pure (C-1): a name in, an `orderBy` out.
 */

export type SortDirection = 'asc' | 'desc'

/**
 * The sortable columns of each master table, by the name the screen uses.
 *
 * A name maps to one or more database fields: sorting on the place a unit is
 * standing means sorting on its location's name, and a tie is broken by
 * something stable so that paging does not shuffle rows between pages.
 */
const SORTABLE: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  assets: {
    unitNumber: ['unitNumber'],
    description: ['description1'],
    serialNumber: ['serialNumber'],
    catalogueNumber: ['inventoryNumber'],
    division: ['division'],
    netBookValue: ['netBookValue'],
    movementValue: ['valueForMovement'],
  },
  customers: {
    name: ['name'],
    city: ['city'],
    sapCustomerCode: ['sapCustomerCode'],
    stateCode: ['stateCode'],
  },
  products: {
    catalogueNumber: ['catalogueNumber'],
    description: ['description'],
    hsnCode: ['hsnCode'],
    gstRate: ['gstRate'],
  },
  people: {
    displayName: ['displayName'],
    email: ['email'],
    division: ['division'],
  },
}

/** What each table falls back to: the order it had before sorting existed. */
const DEFAULT_ORDER: Readonly<Record<string, readonly [string, SortDirection][]>> = {
  assets: [
    ['description1', 'asc'],
    ['unitNumber', 'asc'],
  ],
  customers: [['name', 'asc']],
  products: [['description', 'asc']],
  people: [['displayName', 'asc']],
}

/**
 * The tie-breaker, so a page boundary does not move rows around.
 *
 * Two units called "LABEL PRINTER D697" have no order of their own, and without
 * one the database is free to return them differently on each query — which
 * shows as a row appearing on page two having already been read on page one.
 */
const STABLE_BY: Readonly<Record<string, string>> = {
  // DIMS's own number: never blank, never shared. A unit added here has no asset number.
  assets: 'unitNumber',
  customers: 'id',
  products: 'catalogueNumber',
  people: 'email',
}

/** The columns a screen may offer, for a table. Exported so a test can read it. */
export function sortableColumnsOf(dataset: string): readonly string[] {
  return Object.keys(SORTABLE[dataset] ?? {})
}

/**
 * The `orderBy` for a master query.
 *
 * Unrecognised is not an error: a link somebody saved before a column was
 * renamed should still show the table.
 */
export function masterOrderBy(
  dataset: string,
  sort: string | undefined,
  direction: string | undefined,
): Record<string, SortDirection>[] {
  const dir: SortDirection = direction === 'desc' ? 'desc' : 'asc'
  const fields = sort ? SORTABLE[dataset]?.[sort] : undefined

  if (!fields) {
    return (DEFAULT_ORDER[dataset] ?? []).map(([field, order]) => ({ [field]: order }))
  }

  const order: Record<string, SortDirection>[] = fields.map((field) => ({ [field]: dir }))
  const stable = STABLE_BY[dataset]
  if (stable && !fields.includes(stable)) order.push({ [stable]: 'asc' })
  return order
}

/**
 * The custody a Standing filter may name (29-Sep-2026: "Standing filter
 * needed"), as the database spells it -- `master-sort.spec.ts` holds this list
 * to the enum. An allow-list for the same reason as the columns: the value
 * reaches a query.
 */
export const CUSTODY = [
  'AVAILABLE',
  'RESERVED',
  'COMMITTED',
  'IN_TRANSIT_OUT',
  'AT_DESTINATION',
  'IN_TRANSIT_IN',
  'BLOCKED',
  'WITH_SERVICE',
  'INACTIVE',
] as const

export type Custody = (typeof CUSTODY)[number]

/**
 * The custody values a Standing filter names, comma-separated (`AVAILABLE`,
 * `RESERVED,COMMITTED`). Anything that is not one is dropped rather than
 * refused, so a stale link reads as no filter at all.
 */
export function custodyOf(standing: string | null | undefined): Custody[] {
  return (standing ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one): one is Custody => (CUSTODY as readonly string[]).includes(one))
}
