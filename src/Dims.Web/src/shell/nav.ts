/**
 * The sidebar, per persona.
 *
 * Fourteen flat entries is a list somebody reads top to bottom every time. So:
 * the things this person does, then the things they look up, then the things
 * they touch when something is wrong — and that last group starts folded.
 *
 * Six of the entries are optional; the API keeps only the Audit log out of the
 * sidebar by default (settings.service.ts), since Jorja asked for the look-up
 * screens back at the desk. Hidden means out of the sidebar, not unreachable:
 * Settings is the way back, and a link from anywhere still opens them.
 *
 * Every entry carries a glyph in a hue of the rail's own ("icons on the left
 * panel, preferably coloured, as a visual cue"). The hues are cues for finding
 * a screen, never a state: see `styles/chrome.css`.
 */

import { routeByName, type Persona, type RouteName } from '../app/routes'
import type { IconName } from '../ui/Icon'

/** The rail's hues, named in `styles/chrome.css`. */
export type NavHue = 'amber' | 'sky' | 'mint' | 'coral' | 'lilac' | 'rose' | 'aqua' | 'sand'

export interface NavEntry {
  readonly name: RouteName
  readonly label: string
  readonly href: string
  readonly icon: IconName
  readonly hue: NavHue
  /** Starts a group under this heading. */
  readonly section?: string
  /** Starts a group that is folded until somebody asks for it. */
  readonly foldable?: boolean
  /** Which live count sits on the right of the entry. */
  readonly count?: 'today' | 'requests' | 'approvals'
}

/**
 * The desk's record and its stock, beside its two lists (28-Sep): Cases and
 * Inventory are where the desk works, not things it looks up once a month.
 * Inventory was "Instruments" until 29-Sep-2026 (Shashank: "instruments as
 * well as accessories and software are in this section"); the address stays
 * `/instruments`, so every link and bookmark still lands.
 */
const CASES: NavEntry = { name: 'cases', label: 'Cases', href: '/cases', icon: 'folder', hue: 'mint' }
const INVENTORY: NavEntry = { name: 'instruments', label: 'Inventory', href: '/instruments', icon: 'box', hue: 'lilac' }

/**
 * The look-up screens, the same for everybody who has them.
 *
 * The Chase board is not one of them any more: what it held is the Delayed tab
 * on Active requests, where the desk already is. Its address still opens it.
 */
const LOOK_UP: readonly NavEntry[] = [
  { name: 'map', label: 'Where things are', href: '/map', icon: 'map', hue: 'aqua', section: 'Look up' },
  { name: 'bottlenecks', label: 'Bottlenecks', href: '/bottlenecks', icon: 'chart', hue: 'coral' },
  { name: 'dockets', label: 'Docket history', href: '/dockets', icon: 'archive', hue: 'sand' },
]

const MASTER: NavEntry = { name: 'masterData', label: 'Master data', href: '/master-data', icon: 'database', hue: 'mint' }
const MATRIX: NavEntry = { name: 'approvalMatrix', label: 'Approval matrix', href: '/approval-matrix', icon: 'table', hue: 'amber' }
const SETTINGS: NavEntry = { name: 'settings', label: 'Settings', href: '/settings', icon: 'gear', hue: 'lilac' }
const USERS: NavEntry = { name: 'users', label: 'User Management', href: '/users', icon: 'users', hue: 'rose' }
const AUDIT: NavEntry = { name: 'audit', label: 'Audit log', href: '/audit', icon: 'shield', hue: 'sand' }
const MAILBOX: NavEntry = { name: 'mailbox', label: 'Mailbox', href: '/mailbox', icon: 'mail', hue: 'aqua' }

/**
 * The landings. There is no separate "Raise a request" or "New request": each
 * landing has the button for a new one at its head, and an entry beside it
 * that did the same thing made two ways into one place. The desk's is two
 * entries -- what is still going, and every request there has been -- because
 * one screen for both needed six tiles.
 */
const DESK_HOME: NavEntry = { name: 'today', label: 'Active requests', href: '/today', icon: 'list', hue: 'amber', count: 'today' }
const ALL_REQUESTS: NavEntry = { name: 'allRequests', label: 'All requests', href: '/all-requests', icon: 'table', hue: 'sky' }
const WAITING: NavEntry = { name: 'approvals', label: 'Waiting on you', href: '/approvals', icon: 'inbox', hue: 'coral', count: 'approvals' }
const DECIDED: NavEntry = { name: 'decided', label: 'Decided', href: '/approvals/decided', icon: 'tick', hue: 'mint' }

/** A requester's two lists: what is still going, and everything they have raised. */
const MINE_ACTIVE: NavEntry = { name: 'requests', label: 'Your requests', href: '/requests', icon: 'list', hue: 'amber', count: 'requests' }
const MINE_ALL: NavEntry = { name: 'allMyRequests', label: 'All your requests', href: '/requests/all', icon: 'table', hue: 'sky' }

/**
 * Three groups for the desk (28-Sep): the work, what it looks up, and what it
 * sets up -- "The desk", "Look up", "Set up". The requester's two: their demos,
 * and the stock they may look up.
 */
export const NAV: Readonly<Record<Persona, readonly NavEntry[]>> = {
  requestor: [{ ...MINE_ACTIVE, section: 'Your demos' }, MINE_ALL, { ...INVENTORY, section: 'Look up' }],
  admin: [
    { ...DESK_HOME, section: 'The desk' },
    ALL_REQUESTS,
    CASES,
    INVENTORY,
    ...LOOK_UP,
    MAILBOX,
    { ...MASTER, section: 'Set up' },
    MATRIX,
    SETTINGS,
    AUDIT,
  ],
  approver: [WAITING, DECIDED],
  /**
   * Finance keeps the asset master and nothing else. The tax codes are trade
   * compliance's, not theirs, so they belong to master data.
   */
  finance: [{ ...MASTER, label: 'Asset master' }],
  sysadmin: [{ ...MASTER, section: 'Set up' }, SETTINGS, USERS, MATRIX, ...LOOK_UP, CASES, INVENTORY, AUDIT, MAILBOX],
  /**
   * Every screen there is, in the order the job runs: what is waiting, the
   * things you look up, the other two desks, then the admin bench. Nothing is
   * hidden from it -- that is the point of it.
   */
  everything: [
    { ...DESK_HOME, section: 'The desk' },
    ALL_REQUESTS,
    CASES,
    INVENTORY,
    ...LOOK_UP,
    // Named apart from the desk's two, which lead this sidebar under the same words.
    { ...MINE_ACTIVE, section: 'The other desks' },
    MINE_ALL,
    WAITING,
    DECIDED,
    { ...MASTER, section: 'Set up', foldable: true },
    MATRIX,
    SETTINGS,
    USERS,
    AUDIT,
    MAILBOX,
  ],
}

/**
 * A requester who is also somebody's FAS reviewer gets the queue too.
 *
 * Every reviewer on the approval matrix is a requester as well, and a person
 * wears one persona — so rather than a sixth persona that would lose them
 * their own requests, the requester's sidebar gains the two entries a
 * cross-check needs.
 */
const REVIEWER_ENTRIES: readonly NavEntry[] = [{ ...WAITING, section: 'Your cross-checks' }, DECIDED]

/**
 * What this person sees, minus whatever Settings has hidden.
 *
 * A heading declared on a hidden entry moves down to the next visible one, so
 * hiding the first screen in a group never takes the group's name with it.
 */
export function visibleNav(
  persona: Persona,
  hidden: ReadonlySet<string>,
  roles: readonly string[] = [],
): readonly NavEntry[] {
  // The all-seeing view is the one place Settings does not reach.
  if (persona === 'everything') return NAV.everything
  const out: NavEntry[] = []
  let carried: { section: string; foldable: boolean | undefined } | null = null

  for (const entry of NAV[persona]) {
    const hideKey = routeByName(entry.name).hideKey
    const isHidden = hideKey !== undefined && hidden.has(hideKey)
    const heading = entry.section ? { section: entry.section, foldable: entry.foldable } : null

    if (isHidden) {
      if (heading) carried = heading
      continue
    }
    if (carried && !heading) {
      out.push({ ...entry, ...(carried.section ? { section: carried.section } : {}), ...(carried.foldable ? { foldable: true } : {}) })
      carried = null
      continue
    }
    carried = null
    out.push(entry)
  }
  if (persona === 'requestor' && roles.includes('REVIEWER')) out.push(...REVIEWER_ENTRIES)
  /*
   * IT's screen, for whoever holds the role, whichever persona they wear:
   * an administrator who is also on the desk signs in as the desk, and with
   * no switcher in production the screen would otherwise be nowhere.
   */
  if (roles.includes('SYS_ADMIN') && !out.some((entry) => entry.name === 'users')) {
    const at = out.findIndex((entry) => entry.name === 'settings')
    const entry: NavEntry = USERS
    if (at >= 0) out.splice(at + 1, 0, entry)
    else out.push({ ...entry, section: 'Admin' })
  }
  return out
}
