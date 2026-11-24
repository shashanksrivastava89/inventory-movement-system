/**
 * The chrome: a navy bar across the top, a white rail down the side.
 *
 * The bar carries the brand -- the DIMS truck, the Acme lockup as its
 * container -- beside the search, the bell and who you are; it is navy so that
 * DIMS is never mistaken for Sample Ordering, whose geometry it shares. The
 * rail below it is the job's list, every entry led by its glyph in the rail's
 * own hue, which says which screen and never what state.
 *
 * The truck is the way home. On a deep screen the bar offers the way back to
 * the place it was reached from; on a home it offers nothing, because there is
 * nowhere above it. While DIMS is writing something, the truck drives in a pill
 * under the bar (`TruckBusy`).
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, MAIN_ID, navigate, useDocumentTitle, useRoute } from '../app/router'
import { HOME, match, parentOf, type Persona } from '../app/routes'
import { useSession } from '../app/session'
import { Icon } from '../ui/Icon'
import { useSheet } from '../ui/Sheet'
import { useToast } from '../ui/Toast'
import { DimsTruck, TruckBusy } from '../ui/Truck'
import { FlightLayer, useFlying } from '../ui/motion'
import { useTheme } from '../app/theme'
import { Bell } from './Bell'
import { Search } from './Search'
import { visibleNav, type NavEntry } from './nav'
import { openMenuSheet, openWhoSheet } from './sheets'
import type { Counts } from '../app/store/counts'

export function AppShell({ children, counts }: { children: ReactNode; counts: Counts }) {
  const route = useRoute()
  const session = useSession()
  const sheet = useSheet()
  const persona = session.persona as Persona
  const entries = visibleNav(persona, session.hiddenScreens, session.me?.roles ?? [])
  const here = route.match
  const parent = here ? parentOf(here, persona) : null
  const title = here?.route.title ?? ''
  const flying = useFlying()
  // The route's own title, unless the screen inside knows something better.
  useDocumentTitle()

  const who = () => {
    void openWhoSheet(sheet, session)
  }

  /*
   * A switch that did not happen, said once.
   *
   * The sheet has closed by the time the API answers, so there is nowhere on
   * the switcher to put this. Silence was the old behaviour and it is what
   * made a failed switch look like a working one.
   */
  const toast = useToast()
  const told = useRef<string | null>(null)
  useEffect(() => {
    if (!session.switchFailed || told.current === session.switchFailed) return
    told.current = session.switchFailed
    toast.toast(session.switchFailed)
  }, [session.switchFailed, toast])

  return (
    <div className="shell">
      {/* First in tab order, invisible until it has the keyboard. Without it,
          reaching the page means tabbing past every nav entry, every time. */}
      <a href={`#${MAIN_ID}`} className="skip">
        Skip to the page
      </a>
      <header className="bar" data-print-shell>
        <button
          type="button"
          className="menu"
          aria-label="Menu"
          onClick={() => void openMenuSheet(sheet, entries, counts, persona)}
        >
          <Icon name="menu" size={18} />
        </button>
        <Link href={HOME[persona]} className="brand" aria-label="DIMS, home">
          <DimsTruck height={30} tone="navy" label="" />
          <span className="wordmark">
            <b>DIMS</b>
          </span>
        </Link>
        {parent ? (
          <Link href={parent} className="back" aria-label={`Back to ${parentTitle(parent)}`}>
            <Icon name="chevL" size={15} />
            <span className="back-to">{parentTitle(parent)}</span>
          </Link>
        ) : null}
        <span className="title">{title}</span>
        <Search />
        <span className="spacer" />
        <Bell />
        <ThemeSwitch />
        {/* Who you are, said rather than drawn as a glyph (28-Sep): the persona a
            person is wearing is the first thing a switch of desks gets wrong. */}
        <button
          type="button"
          className="me"
          aria-label={`Who you are: ${session.me?.displayName ?? 'signed out'}, ${PERSONA_WORDS[persona] ?? ''}`}
          onClick={who}
        >
          <span className="me-av" aria-hidden="true">
            {initialsOf(session.me?.displayName ?? '')}
          </span>
          <span className="me-words" aria-hidden="true">
            <b>{session.me?.displayName ?? 'Signed out'}</b>
            <span>{PERSONA_WORDS[persona] ?? ''}</span>
          </span>
        </button>
      </header>
      {/* One truck at a time: while a confirmation drives across, the working pill waits. */}
      {flying ? null : <TruckBusy />}
      <FlightLayer />
      <aside className="side" data-print-shell>
        <Nav entries={entries} counts={counts} activeHref={activeHref(route.path, parent, entries)} />
        {session.settings?.requestsFrozen ? (
          <div className="pause">
            New requests are paused
            {session.settings.requestsFrozenUntil ? ` until ${session.settings.requestsFrozenUntil}` : ''}.
          </div>
        ) : null}
        <button type="button" className="who" onClick={who}>
          <span className="who-av">{initialsOf(session.me?.displayName ?? '')}</span>
          <span style={{ minWidth: 0 }}>
            <span className="nm">{session.me?.displayName ?? 'Signed out'}</span>
            <span className="rl">{roleWords(session.me?.roles ?? [])}</span>
          </span>
        </button>
      </aside>

      <div className="main">
        {/* `tabIndex={-1}` so a navigation can put the keyboard here: it is
            not in the tab order, it can only be focused deliberately. */}
        <main className="content" id={MAIN_ID} tabIndex={-1} data-screen={here?.route.name ?? ''}>
          <div className={here?.route.width === 'wizard' ? 'wrap' : 'wrap wide'}>{children}</div>
        </main>
      </div>
    </div>
  )
}

/**
 * A deep screen lights the entry it was reached from; a screen that has an
 * entry of its own lights that one. Decided is reached from the queue, and it
 * is also in the sidebar, where it used to light the queue instead of itself.
 */
function activeHref(path: string, parent: string | null, entries: readonly NavEntry[]): string {
  if (path === '/' || entries.some((entry) => sameHref(entry.href, path))) return path
  return parent ?? path
}

/** The way back, named after where it goes: "Decided", "Cases" -- any page the table knows. */
function parentTitle(href: string): string {
  return match(href.split('?')[0] ?? href)?.route.title ?? 'Back'
}

function Nav({
  entries,
  counts,
  activeHref,
}: {
  entries: readonly NavEntry[]
  counts: Counts
  activeHref: string
}) {
  // An undecided group follows the screen, so a folded group never hides the
  // item you are looking at.
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const groups = splitIntoGroups(entries)

  return (
    <>
      {groups.map((group) => {
        const holdsActive = group.entries.some((entry) => sameHref(entry.href, activeHref))
        const isOpen = group.foldable ? (opened[group.section ?? ''] ?? holdsActive) : true
        return (
          <div key={group.section ?? 'main'}>
            {group.section ? (
              <button
                type="button"
                className={`navsec${isOpen ? '' : ' folded'}`}
                onClick={() =>
                  setOpened((current) => ({ ...current, [group.section ?? '']: !isOpen }))
                }
                aria-expanded={isOpen}
              >
                {group.section}
                {group.foldable ? (
                  <span className="cv">
                    <Icon name="chevD" size={12} />
                  </span>
                ) : null}
              </button>
            ) : null}
            {isOpen ? (
              <nav className="nav">
                {group.entries.map((entry) => {
                  const count = entry.count ? counts[entry.count] : null
                  return (
                    <Link
                      key={entry.href}
                      href={entry.href}
                      className={sameHref(entry.href, activeHref) ? 'on' : ''}
                      {...(sameHref(entry.href, activeHref) ? { 'aria-current': 'page' as const } : {})}
                    >
                      <span className={`glyph ${entry.hue}`} aria-hidden="true">
                        <Icon name={entry.icon} size={15} />
                      </span>
                      {entry.label}
                      {count ? <span className="n">{count}</span> : null}
                    </Link>
                  )
                })}
              </nav>
            ) : null}
          </div>
        )
      })}
    </>
  )
}

function sameHref(href: string, active: string): boolean {
  return (href.split('?')[0] ?? href) === (active.split('?')[0] ?? active)
}

interface Group {
  section?: string
  foldable?: boolean
  entries: NavEntry[]
}

function splitIntoGroups(entries: readonly NavEntry[]): Group[] {
  const groups: Group[] = []
  let current: Group = { entries: [] }
  for (const entry of entries) {
    if (entry.section) {
      if (current.entries.length) groups.push(current)
      current = {
        section: entry.section,
        ...(entry.foldable ? { foldable: true } : {}),
        entries: [entry],
      }
    } else {
      current.entries.push(entry)
    }
  }
  if (current.entries.length) groups.push(current)
  return groups
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  const first = parts[0]?.[0] ?? ''
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : ''
  return (first + last).toUpperCase()
}

/** The desk a person is sitting at, as the bar's pill says it. */
const PERSONA_WORDS: Readonly<Record<string, string>> = {
  admin: 'Sales Admin',
  requestor: 'Requester',
  approver: 'Approver',
  finance: 'Finance',
  sysadmin: 'IT',
  everything: 'Every desk',
}

const ROLE_WORDS: Record<string, string> = {
  REQUESTOR: 'Requestor',
  REVIEWER: 'FAS reviewer',
  SALES_ADMIN: 'Sales Admin',
  APPROVER: 'Approver',
  FINANCE_ASSETS: 'Finance assets',
  FINANCE_INDIA: 'Finance India',
  SYS_ADMIN: 'Sys Admin',
}

export function roleWords(roles: readonly string[]): string {
  return roles.map((role) => ROLE_WORDS[role] ?? role).join(', ')
}

export { navigate }

/**
 * Light or dark, one press from anywhere. The glyph is where it would take you -- a moon on a
 * light page -- and the press is an explicit choice; "Who you are" also offers going back to
 * following the system.
 */
function ThemeSwitch() {
  const theme = useTheme()
  const next = theme.shown === 'dark' ? 'light' : 'dark'
  return (
    <button
      type="button"
      className="ico theme-switch"
      aria-label={next === 'dark' ? 'Use the dark theme' : 'Use the light theme'}
      onClick={() => theme.set(next)}
    >
      <Icon name={next === 'dark' ? 'moon' : 'sun'} size={16} />
    </button>
  )
}
