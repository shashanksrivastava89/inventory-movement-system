/**
 * Every address in the app, and the matcher that resolves one.
 *
 * Pure: no React, no browser. `router.tsx` is the only thing that turns a
 * match into a rendered screen, and `routes.test.ts` holds the whole table to
 * the two rules that can break a deployment:
 *
 *   1. No dot in any path. The API serves index.html for anything that is not
 *      /api, /health or /approve **and has no dot in it** (Dims.Api
 *      src/main.ts). A route containing a dot 404s on reload rather than
 *      reaching the app.
 *   2. Static segments before parameters. /approvals/decided has to be matched
 *      before /approvals/:taskId, or the list of past decisions is read as a
 *      task whose id is the word "decided".
 *
 * Screens never write a path by hand — `paths` builds them, so a rename is one
 * edit here rather than a search across twenty files.
 */

/**
 * `everything` is not a job. It is a way of looking: every screen every other
 * persona has, plus the ones Settings has put away, so somebody demonstrating
 * or supporting the system does not have to know which switch hid what. The
 * API still decides what it will actually do — this widens the sidebar, not
 * the permissions.
 */
export type Persona = 'requestor' | 'admin' | 'approver' | 'finance' | 'sysadmin' | 'everything'

export type RouteName =
  | 'today'
  | 'allRequests'
  | 'review'
  | 'move'
  | 'cases'
  | 'case'
  | 'onward'
  | 'instruments'
  | 'requests'
  | 'allMyRequests'
  | 'request'
  | 'newRequest'
  | 'editRequest'
  | 'approvals'
  | 'decided'
  | 'decision'
  | 'extension'
  | 'approval'
  | 'masterData'
  | 'settings'
  | 'users'
  | 'approvalMatrix'
  | 'ageing'
  | 'map'
  | 'chase'
  | 'bottlenecks'
  | 'audit'
  | 'mailbox'
  | 'dockets'

/**
 * The keys the API's HIDDEN_SCREENS setting speaks. Six screens can be kept
 * out of the sidebar; the ones the job runs on never can. Hidden means out of
 * the sidebar, not unreachable — Settings is the way back. `x1` was Ageing,
 * which the Chase board took in (24-Sep-2026); a stored `x1` is ignored.
 */
/** `x3` was the Chase board's, which left the sidebar for the Delayed tab (28-Sep); a stored one is ignored. */
export type HideKey = 'x2' | 'x4' | 's2' | 's3' | 's4'

export interface RouteDef {
  readonly name: RouteName
  readonly pattern: string
  /** One or two words, shown in the top bar. There is no subtitle. */
  readonly title: string
  /** 720px for one-question-at-a-time screens, 1180px for everything else. */
  readonly width: 'page' | 'wizard'
  readonly personas: readonly Persona[]
  readonly hideKey?: HideKey
  /** Where the bar's back link goes. Absent on a persona's home. */
  readonly parent?: (params: Readonly<Record<string, string>>, persona: Persona) => string
  /**
   * What the truck says after "Opening" while this screen, or its first answer, is on its
   * way: "the case". Absent, the title -- "Opening Cases." -- which reads for a list and not
   * for one thing ("Opening Decide."), so every route that opens one thing says its own.
   */
  readonly opening?: string
}

/** The words beside the truck while a screen opens (`ui/Truck.tsx Opening`). */
export function openingWords(route: Pick<RouteDef, 'title' | 'opening'>): string {
  return `Opening ${route.opening ?? route.title}.`
}

const ADMINS: readonly Persona[] = ['admin', 'sysadmin', 'everything']

export const ROUTES: readonly RouteDef[] = [
  /*
   * The desk's dashboard of what is still going (it was "Today", then
   * "Requests"; the address stays, so every link and notice that pointed here
   * still lands), and the record of every request beside it.
   */
  { name: 'today', pattern: '/today', title: 'Active requests', width: 'page', personas: ['admin'] },
  { name: 'allRequests', pattern: '/all-requests', title: 'All requests', width: 'page', personas: ['admin', 'everything'] },
  {
    name: 'review',
    pattern: '/requests/:id/review',
    title: 'Review',
    opening: 'the request',
    width: 'page',
    personas: ['admin'],
    parent: () => '/today',
  },
  {
    name: 'move',
    pattern: '/moves/:legId',
    title: 'Movement',
    opening: 'the movement',
    width: 'page',
    personas: ['admin'],
    parent: () => '/today',
  },
  { name: 'cases', pattern: '/cases', title: 'Cases', width: 'page', personas: ADMINS },
  {
    name: 'case',
    pattern: '/cases/:id',
    title: 'Case',
    opening: 'the case',
    width: 'page',
    personas: ADMINS,
    parent: () => '/cases',
  },
  {
    name: 'onward',
    pattern: '/cases/:id/move',
    title: 'Move it on',
    opening: 'the case',
    width: 'wizard',
    personas: ['admin'],
    parent: (p) => `/cases/${p['id'] ?? ''}`,
  },
  { name: 'instruments', pattern: '/instruments', title: 'Inventory', width: 'page', personas: ['admin', 'finance', 'sysadmin', 'requestor'] },

  /*
   * A requester's two lists, as the desk has two: what is still going, and
   * everything they have raised. `/requests/all` sits before `/requests/:id`,
   * or "all" would be read as a request's id.
   */
  { name: 'requests', pattern: '/requests', title: 'Your requests', width: 'page', personas: ['requestor', 'admin'] },
  { name: 'allMyRequests', pattern: '/requests/all', title: 'All your requests', width: 'page', personas: ['requestor', 'admin'] },
  {
    name: 'newRequest',
    pattern: '/requests/new/:step',
    title: 'New request',
    opening: 'the new request',
    width: 'wizard',
    personas: ['requestor', 'admin'],
    parent: (_p, persona) => HOME[persona],
  },
  {
    name: 'editRequest',
    pattern: '/requests/:id/edit/:step',
    title: 'New request',
    opening: 'the draft',
    width: 'wizard',
    personas: ['requestor', 'admin'],
    parent: (p) => `/requests/${p['id'] ?? ''}`,
  },
  {
    name: 'request',
    pattern: '/requests/:id',
    title: 'Request',
    opening: 'the request',
    width: 'page',
    personas: ['requestor', 'admin', 'approver'],
    parent: (_p, persona) => (persona === 'admin' ? '/today' : persona === 'approver' ? '/approvals' : '/requests'),
  },

  /*
   * A requester reaches these too, because every FAS reviewer is one. The
   * sidebar offers them only to a requester who holds REVIEWER; anybody else
   * typing the address meets the API's refusal, the same rule as a hidden
   * screen — out of the sidebar, never pretended away.
   */
  { name: 'approvals', pattern: '/approvals', title: 'Waiting on you', width: 'page', personas: ['approver', 'requestor'] },
  {
    name: 'decided',
    pattern: '/approvals/decided',
    title: 'Decided',
    width: 'page',
    personas: ['approver', 'requestor'],
    parent: () => '/approvals',
  },
  /*
   * One decision, opened again (25-Sep-2026: "allow the approver to open exactly the request
   * they approved or rejected"): the decision, stamped on the request it was about.
   */
  {
    name: 'decision',
    pattern: '/approvals/decided/:decisionId',
    title: 'Decision',
    opening: 'the decision',
    width: 'wizard',
    personas: ['approver', 'requestor'],
    parent: () => '/approvals/decided',
  },
  /*
   * More time on an overrun demo, decided by the person the matrix names. The
   * desk opens it too: the chase adds Sales Admin on its later rungs, and the
   * notice has to land somewhere they can read.
   */
  {
    name: 'extension',
    pattern: '/approvals/extensions/:extensionId',
    title: 'More time',
    opening: 'the ask for more time',
    width: 'wizard',
    personas: ['approver', 'admin', 'sysadmin'],
    parent: () => '/approvals',
  },
  {
    name: 'approval',
    pattern: '/approvals/:taskId',
    title: 'Decide',
    opening: 'the request',
    width: 'wizard',
    personas: ['approver', 'requestor'],
    parent: () => '/approvals',
  },

  { name: 'masterData', pattern: '/master-data', title: 'Master data', width: 'page', personas: ['admin', 'finance', 'sysadmin'] },
  { name: 'settings', pattern: '/settings', title: 'Settings', width: 'page', personas: ADMINS },
  // IT's: who has access, what they may do, and who their requests go to.
  { name: 'users', pattern: '/users', title: 'User Management', width: 'page', personas: ADMINS },
  // The business's matrix, the way Sample Ordering draws its own: a row per lane.
  { name: 'approvalMatrix', pattern: '/approval-matrix', title: 'Approval matrix', width: 'page', personas: ADMINS },

  /*
   * Ageing and the Chase board said the same thing twice -- what is late, and
   * who to ring -- and disagreed about what late meant, so the board took the
   * other in. The address stays and opens the board.
   */
  { name: 'ageing', pattern: '/ageing', title: 'Chase board', width: 'page', personas: ADMINS },
  { name: 'map', pattern: '/map', title: 'Where things are', width: 'page', personas: ADMINS, hideKey: 'x2' },
  { name: 'chase', pattern: '/chase', title: 'Chase board', width: 'page', personas: ADMINS },
  { name: 'bottlenecks', pattern: '/bottlenecks', title: 'Bottlenecks', width: 'page', personas: ADMINS, hideKey: 'x4' },
  { name: 'audit', pattern: '/audit', title: 'Audit log', width: 'page', personas: ADMINS, hideKey: 's2' },
  { name: 'mailbox', pattern: '/mailbox', title: 'Mailbox', width: 'page', personas: ADMINS, hideKey: 's3' },
  { name: 'dockets', pattern: '/dockets', title: 'Docket history', width: 'page', personas: ADMINS, hideKey: 's4' },
]

/** Where the logo goes, and where a persona lands when they switch. */
export const HOME: Readonly<Record<Persona, string>> = {
  admin: '/today',
  requestor: '/requests',
  approver: '/approvals',
  finance: '/master-data',
  sysadmin: '/master-data',
  everything: '/today',
}

/**
 * Whether this persona may open this screen.
 *
 * One place, so `everything` is a wildcard here rather than a sixth entry
 * appended to twenty `personas` arrays that would then drift apart.
 */
export function maySee(route: RouteDef, persona: Persona): boolean {
  return persona === 'everything' || route.personas.includes(persona)
}

export interface Match {
  readonly route: RouteDef
  readonly params: Readonly<Record<string, string>>
}

interface Compiled {
  readonly regex: RegExp
  readonly keys: readonly string[]
}

export function compile(pattern: string): Compiled {
  const keys: string[] = []
  const body = pattern
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      if (!segment.startsWith(':')) return escapeRegex(segment)
      keys.push(segment.slice(1))
      return '([^/]+)'
    })
    .join('/')
  return { regex: new RegExp(`^/${body}/?$`), keys }
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const COMPILED = new Map<string, Compiled>(ROUTES.map((route) => [route.pattern, compile(route.pattern)]))

export function match(pathname: string, routes: readonly RouteDef[] = ROUTES): Match | null {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  for (const route of routes) {
    const compiled = COMPILED.get(route.pattern) ?? compile(route.pattern)
    const found = compiled.regex.exec(path)
    if (!found) continue
    const params: Record<string, string> = {}
    compiled.keys.forEach((key, index) => {
      params[key] = safeDecode(found[index + 1] ?? '')
    })
    return { route, params }
  }
  return null
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function parentOf(found: Match, persona: Persona): string | null {
  return found.route.parent ? found.route.parent(found.params, persona) : null
}

export function routeByName(name: RouteName): RouteDef {
  const found = ROUTES.find((route) => route.name === name)
  if (!found) throw new Error(`No route named ${name}`)
  return found
}

/** Screens build every address through this, so a rename is one edit. */
export const paths = {
  today: () => '/today',
  allRequests: (query?: { open?: string | undefined; q?: string | undefined }) => withQuery('/all-requests', query),
  review: (requestId: string) => `/requests/${requestId}/review`,
  /** Takes a leg id, or a case id — the screen resolves a case to its live leg. */
  move: (legOrCaseId: string) => `/moves/${legOrCaseId}`,
  cases: (query?: { open?: string; q?: string; focus?: string }) => withQuery('/cases', query),
  case: (caseId: string) => `/cases/${caseId}`,
  onward: (caseId: string) => `/cases/${caseId}/move`,
  instruments: (query?: { status?: string; q?: string; focus?: string }) => withQuery('/instruments', query),
  requests: (query?: { open?: string; focus?: string; kind?: 'request' | 'case' | 'leg'; q?: string }) =>
    withQuery('/requests', query),
  allMyRequests: (query?: { open?: string | undefined; q?: string | undefined }) => withQuery('/requests/all', query),
  request: (requestId: string) => `/requests/${requestId}`,
  newRequest: (step: number | string = 1) => `/requests/new/${step}`,
  editRequest: (requestId: string, step: number | string) => `/requests/${requestId}/edit/${step}`,
  approvals: (query?: { request?: string }) => withQuery('/approvals', query),
  decided: () => '/approvals/decided',
  decision: (decisionId: string) => `/approvals/decided/${decisionId}`,
  approval: (taskId: string) => `/approvals/${taskId}`,
  extension: (extensionId: string) => `/approvals/extensions/${extensionId}`,
  masterData: (query?: { tab?: string; dataset?: string }) => withQuery('/master-data', query),
  settings: () => '/settings',
  users: (query?: { tab?: string; q?: string }) => withQuery('/users', query),
  approvalMatrix: (query?: { tab?: string; q?: string; person?: string }) => withQuery('/approval-matrix', query),
  map: (query?: { state?: string; case?: string }) => withQuery('/map', query),
  chase: (query?: { open?: string; case?: string; q?: string }) => withQuery('/chase', query),
  bottlenecks: () => '/bottlenecks',
  audit: (query?: { q?: string; type?: string }) => withQuery('/audit', query),
  mailbox: (query?: { kind?: string }) => withQuery('/mailbox', query),
  dockets: (query?: { dir?: string; q?: string }) => withQuery('/dockets', query),
} as const

function withQuery(path: string, query?: Record<string, string | undefined>): string {
  if (!query) return path
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') search.set(key, value)
  }
  const text = search.toString()
  return text ? `${path}?${text}` : path
}
