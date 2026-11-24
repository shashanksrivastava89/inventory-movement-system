/**
 * Every cache key in the application, built here and nowhere else.
 *
 * Keys used to be written at the call site, which is how the same payload came
 * to live under three names — `categories`, `reference:categories` and
 * `categories:${party}` were the same rows, fetched three times, and
 * invalidating one left the other two stale. A typo made a second cache rather
 * than an error.
 *
 * They are also what makes a *conditional* fetch share with an unconditional
 * one. The counts want the case list only for two personas; the page always
 * wants it. Both have to name the same key or the sharing silently stops and
 * the second fetch looks like the cache not working.
 *
 * The rule the guard enforces: every key passed to `useResource` is a `KEYS.`
 * expression.
 */

/**
 * Which slice of a list is wanted.
 *
 * Part of the key, because the open set and the whole set are different
 * payloads under one name -- and at 313 cases the difference is 124 KB
 * against 887 KB. A screen that works the live set and one that browses the
 * history must not share an entry and quietly show each other's rows.
 */
export type CaseLife = 'open' | 'shut' | 'all'
export type RequestLife = 'live' | 'over' | 'all'

export const KEYS = {
  cases: (scope?: 'mine', life: CaseLife = 'all') => `cases:${scope ?? 'any'}:${life}`,
  /** One case, and one movement. Both prefixed `cases:` so a write clears them with the list. */
  case: (caseId: string) => `cases:one:${caseId}`,
  /** What happened on a case. Under `cases`, so every write that stales a case stales this too. */
  caseHistory: (caseId: string) => `cases:history:${caseId}`,
  leg: (legId: string) => `cases:leg:${legId}`,
  requests: (scope?: 'mine', life: RequestLife = 'all') => `requests:${scope ?? 'any'}:${life}`,
  /** Prefixed `requests:` so a write to a booking clears it with the list. */
  requestsForCase: (caseId: string) => `requests:for:${caseId}`,
  approvals: () => 'approvals',
  /** One decision opened again: `decided:` so a new decision clears it with the list. */
  decision: (id: string) => `decided:one:${id}`,
  /** One booking. `request:` is the prefix every step's write already clears. */
  request: (id: string) => `request:${id}`,
  /** More time asked for: what waits on this person, what they decided, and one. All `extensions:`. */
  extensions: () => 'extensions:waiting',
  extensionsDecided: () => 'extensions:decided',
  extension: (id: string) => `extensions:one:${id}`,
  caseActions: (caseId: string) => `actions:${caseId}`,
  /** How many cases are open and how many shut, for a tile that has no rows yet. */
  caseCount: (scope?: 'mine') => `caseCount:${scope ?? 'all'}`,
  /** What travelled with one shipment. Asked for when its row is opened. */
  docketPapers: (legId: string) => `docketPapers:${legId}`,
  chaseBoard: () => 'chase',
  /** Under the board's own prefix, so whatever refreshes the board refreshes this too. */
  chaseFor: (caseId: string) => `chase:case:${caseId}`,
  /** The purposes and their allowances. One key: it was `categories` on four screens and `reference:categories` on three. */
  categories: () => 'reference:categories',

  /**
   * The searches. Each is keyed on the *settled* term, so an answer to a query
   * the person has already typed past lands in its own entry and nothing on
   * screen reads it — which is what used to make a slow reply put a shorter
   * result back over a longer one.
   */
  assets: (term: string) => `assets:${term}`,
  customers: (term: string) => `customers:${term}`,
  people: (term: string) => `people:${term}`,
  places: (term: string) => `places:${term}`,
  search: (term: string) => `search:${term}`,
  products: (
    term: string,
    place: { city?: string | null; state?: string | null; pincode?: string | null },
    browse: { kind?: string | null; limit?: number } = {},
  ) =>
    `products:${term}:${place.city ?? ''}:${place.state ?? ''}:${place.pincode ?? ''}:${browse.kind ?? ''}:${browse.limit ?? 25}`,
  master: (dataset: string, lens: string, page: number, term: string, sort?: string | null, dir?: string, standing?: string) =>
    `master:${dataset}:${lens}:${standing ?? ''}:${page}:${sort ?? ''}:${dir ?? ''}:${term}`,
  audit: (term: string, entityType: string | null, skip: number) => `audit:${term}:${entityType ?? ''}:${skip}`,
} as const

/**
 * The prefixes a write invalidates.
 *
 * Named after what happened rather than after what to clear, so a screen says
 * `AFTER.legTransition` and never has to know that the chase board is derived
 * from cases. Getting that wrong is invisible — the screen simply shows the
 * old number until something else happens to refresh it.
 */
export const AFTER = {
  /** Anything that moves a movement: dispatch, delivery, installation, the lot. */
  legTransition: ['cases:', 'actions:', 'chase'],
  /** A paper attached or removed. Papers can draw a challan, so the case moves too. */
  legPapers: ['cases:', 'actions:', 'documents:'],
  /** A request created, submitted, withdrawn, cloned or deleted. */
  requestWrite: ['requests:', 'cases:'],
  /** An approval given or refused — which draws a challan, so a case appears. */
  decision: ['approvals', 'requests:', 'cases:'],
  /** A chase raised or an instrument blocked. */
  followUp: ['chase', 'cases:'],
} as const

export type InvalidationReason = keyof typeof AFTER
