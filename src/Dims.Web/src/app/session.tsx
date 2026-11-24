/**
 * The signed-in session.
 *
 * Identity comes from the API, which gets it from Easy Auth. The persona
 * switcher only exists where the environment is deliberately open — in a
 * secured environment the platform decides who you are and the switcher is
 * not rendered at all.
 *
 * Roles drive what the UI offers. They are advisory here: the API enforces
 * them, and a hidden button is a courtesy, not a control.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { dims, getActingAs, setActingAs, type Me, type OperationalSettings } from '../api/client'
import { prefetchFirstScreen } from './prefetch'
import type { Persona } from './routes'
import { clearCache } from './cache'
import { HELD_PREFIX } from '../domain/wizard'

/**
 * The route table owns the list. This was a second copy of it, and the two
 * drifted the moment a sixth persona was added.
 */
export type PersonaKey = Persona

/**
 * Who each persona is in the seeded organisation. Used only to drive the
 * open-environment switcher; the API resolves the real user from the email.
 * `everything` is absent on purpose: it is a way of looking rather than a
 * person, and it borrows an account.
 */
export const PERSONA_ACCOUNTS: Record<Exclude<PersonaKey, 'everything'>, { email: string; label: string }> = {
  requestor: { email: 'arjun.pike@example.com', label: 'Sales — Arjun Pike' },
  admin: { email: 'jorja_dornan@example.com', label: 'Sales Admin — Jorja Dornan' },
  approver: { email: 'feargal_butala@example.com', label: 'Approver, LSG — Feargal Butala' },
  finance: { email: 'ebony.caffrey@example.com', label: 'Finance Assets — Ebony Caffrey' },
  /*
   * Master data used to be Kirstin's; she has moved to another group. It
   * belongs to whoever runs the system, which is the same account that sees
   * everything -- one person, not two entries pretending to be two jobs.
   */
  sysadmin: { email: 'shashank_srivastava@example.com', label: 'Master data — Shashank Srivastava' },
}

/**
 * Everyone the switcher offers. Approval routes by division, so the approver
 * persona needs a person from each chain — a CDG booking routed to Beauden Vasquez
 * and there was nobody to switch to who could approve it.
 */
export const PERSONA_SWITCHES: readonly { key: string; persona: PersonaKey; email: string; label: string }[] = [
  { key: 'requestor', persona: 'requestor', ...PERSONA_ACCOUNTS.requestor },
  { key: 'admin', persona: 'admin', ...PERSONA_ACCOUNTS.admin },
  { key: 'approver-lsg', persona: 'approver', ...PERSONA_ACCOUNTS.approver },
  { key: 'approver-cdg', persona: 'approver', email: 'beauden_vasquez@example.com', label: 'Approver, CDG — Beauden Vasquez' },
  /*
   * The approval matrix's own people, for walking its chain: a sales rep it
   * names, the FAS colleague who cross-checks his requests, and the person
   * who decides an extension once a demo overruns.
   */
  { key: 'matrix-rep', persona: 'requestor', email: 'jairaj_ware@example.com', label: 'Sales, on the matrix — Jairaj Ware' },
  {
    key: 'matrix-reviewer',
    persona: 'requestor',
    email: 'beauden_ganga_kerlin@example.com',
    label: 'FAS reviewer — Beauden Ganga Kerlin',
  },
  { key: 'matrix-extension', persona: 'approver', email: 'manus_ware@example.com', label: 'Extensions — Manus Ware' },
  { key: 'finance', persona: 'finance', ...PERSONA_ACCOUNTS.finance },
  { key: 'sysadmin', persona: 'sysadmin', ...PERSONA_ACCOUNTS.sysadmin },
  /*
   * Not a job — a way of looking, for demonstrating and supporting the system:
   * every screen, including the seven Settings can put away. It runs on an
   * account that genuinely holds every role, so the API grants exactly what it
   * always would and only the sidebar is wider. Two entries therefore share an
   * email, which is why these carry a key of their own.
   */
  {
    key: 'everything',
    persona: 'everything',
    email: PERSONA_ACCOUNTS.sysadmin.email,
    label: 'See everything — every screen, nothing hidden',
  },
  {
    key: 'everything-jorja',
    persona: 'everything',
    email: PERSONA_ACCOUNTS.admin.email,
    label: 'See everything — as Jorja Dornan',
  },
]

export interface Session {
  me: Me | null
  settings: OperationalSettings | null
  loading: boolean
  error: string | null
  /** True where the environment runs without sign-in, so the switcher shows. */
  openAccess: boolean
  /** Screens Settings has put away. The shell filters on this; nothing else reads it. */
  hiddenScreens: ReadonlySet<string>
  persona: PersonaKey
  switchPersona: (persona: PersonaKey, email?: string) => void
  /**
   * Become somebody by their address, and take whatever screens their own
   * roles give them. The switcher's fixed cast names a persona; anybody else
   * in the directory has roles of their own and they are the answer.
   */
  becomePerson: (email: string) => void
  /** Whose account the switcher has chosen, when open access is on. */
  actingAs: string | null
  /**
   * Why the last switch did not happen, or null.
   *
   * A switch to an account the environment does not hold used to leave the
   * shell showing the new persona's screens over the old person's identity,
   * and every request behind it answering 401. It now goes back to who you
   * were and says this instead.
   */
  switchFailed: string | null
  refresh: () => void
  can: (role: string) => boolean
}

const SessionContext = createContext<Session | null>(null)

/** Maps the roles a person holds onto the persona whose screens they see. */
export function personaForRoles(roles: readonly string[]): PersonaKey {
  if (roles.includes('SALES_ADMIN')) return 'admin'
  if (roles.includes('APPROVER')) return 'approver'
  if (roles.includes('FINANCE_ASSETS')) return 'finance'
  return 'requestor'
}

/**
 * Whether an account may look through this persona's screens.
 *
 * A remembered persona is restored on reload, and the tab may have been
 * restored into an environment that has been reseeded since -- so the persona
 * is checked against the roles that actually came back rather than trusted. A
 * persona the account cannot wear is not a refusal; it falls back to the one
 * its roles give it, because the shell would bounce it anyway and a bounce
 * with no explanation reads as a broken link.
 */
export function personaAllowed(persona: PersonaKey, roles: readonly string[]): boolean {
  if (persona === personaForRoles(roles)) return true
  if (persona === 'everything' || persona === 'sysadmin') return roles.includes('SYS_ADMIN')
  if (persona === 'admin') return roles.includes('SALES_ADMIN')
  if (persona === 'approver') return roles.includes('APPROVER')
  if (persona === 'finance') return roles.includes('FINANCE_ASSETS')
  return roles.includes('REQUESTOR')
}

/** What to say when a switch lands on nobody. */
function whyNot(failure: { code?: string; message?: string }, email: string): string {
  if (failure.code === 'SIGN_IN_REQUIRED') {
    return `There is no account for ${email} here. Still signed in as before.`
  }
  // A group mailbox: the API names who reads it, and they sign in as themselves.
  if (failure.code === 'GROUP_CANNOT_SIGN_IN' && failure.message) return failure.message
  return failure.message ?? 'That switch did not go through. Still signed in as before.'
}

/**
 * `?devUser=someone@example.com` — a link that opens as that person.
 *
 * Sign-in is not wired yet and the point of a UAT round is that people open
 * it themselves rather than watching somebody drive. A link that lands them
 * already as themselves is the difference between "have a look at this" and
 * "open the switcher, find yourself in a list of sixty-eight, then look at
 * this".
 *
 * It is not a security control and must never be read as one: open access is
 * what makes it work at all, and where the platform sets the identity this
 * never fires. The parameter is taken off the address afterwards so a copied
 * link does not carry somebody else's name into a colleague's browser.
 */
const DEV_USER = 'devUser'

function askedToBe(): string | null {
  if (typeof window === 'undefined') return null
  const asked = new URLSearchParams(window.location.search).get(DEV_USER)?.trim().toLowerCase()
  if (!asked) return null
  const url = new URL(window.location.href)
  url.searchParams.delete(DEV_USER)
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  return asked.includes('@') ? asked : null
}

/**
 * Who this tab is, kept across a reload.
 *
 * Without this the switcher lasted exactly as long as the document did: the
 * address went into a module variable, so F5, a restored tab or any link that
 * reloaded the page put you back to whoever `DEV_USER_EMAIL` names -- Jorja,
 * on UAT. Somebody who had switched to themselves was silently somebody else
 * again, which is worse than not being able to switch at all, because the
 * screens still said the name they had chosen.
 *
 * Per tab rather than per browser: two tabs as two people is how a handover
 * actually gets tested, and closing the browser goes back to the default.
 */
const HELD = 'dims.actingAs'

interface Acting {
  readonly email: string
  readonly persona: PersonaKey
}

function remembered(): Acting | null {
  try {
    const raw = window.sessionStorage.getItem(HELD)
    if (!raw) return null
    const held = JSON.parse(raw) as Partial<Acting>
    return held.email ? { email: held.email, persona: (held.persona ?? 'admin') as PersonaKey } : null
  } catch {
    return null
  }
}

function remember(acting: Acting | null): void {
  try {
    if (acting) window.sessionStorage.setItem(HELD, JSON.stringify(acting))
    else window.sessionStorage.removeItem(HELD)
  } catch {
    /* a private window, or storage turned off: the switch still holds for now */
  }
}

/**
 * Who this tab starts as. A `?devUser=` link wins over what the tab was doing,
 * because a link somebody has just followed is the newer instruction.
 */
function startingActor(): Acting | null {
  const asked = askedToBe()
  const start = asked ? { email: asked, persona: 'admin' as PersonaKey } : remembered()
  // Set before anything is fetched, so the very first `me` comes back as them.
  if (start) setActingAs(start.email)
  /*
   * A link is a choice, so it is remembered like one. Without this the address
   * lasted exactly one page load: somebody opened their own link, pressed a
   * nav entry, and was whoever this tab had been before -- which is the fault
   * the remembering was added to fix, arriving by a different door.
   */
  if (asked) remember(start)
  return start
}

export function SessionProvider({ children }: { children: ReactNode }) {
  // Read once, on the first render, because it takes `?devUser=` off the address.
  const [started] = useState(startingActor)
  const [me, setMe] = useState<Me | null>(null)
  const [settings, setSettings] = useState<OperationalSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [persona, setPersona] = useState<PersonaKey>(started?.persona ?? 'admin')
  const [actingAs, setActing] = useState<string | null>(started?.email ?? null)
  const [switchFailed, setSwitchFailed] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // A one-shot flag, not render state: nothing on screen depends on it.
  const followRoles = useRef(false)
  /** Who to go back to, when a switch turns out to be to nobody. */
  const before = useRef<Acting | null>(null)
  /** So a remembered address that no longer resolves is dropped once, not looped. */
  const dropped = useRef(false)
  /**
   * The persona as of now, for the fetch to settle against.
   *
   * Reading `persona` inside the effect would read it as of the render the
   * effect was scheduled in, which is one behind a switch that sets both.
   */
  const wearing = useRef(persona)
  wearing.current = persona
  /** The first screen's data starts beside "who you are", once: see `app/prefetch.ts`. */
  const firstLoad = useRef(true)

  useEffect(() => {
    let alive = true
    setLoading(true)
    if (firstLoad.current) {
      firstLoad.current = false
      // The acting address was settled on the first render, so these go out as the right person.
      prefetchFirstScreen(window.location.pathname, wearing.current)
    }

    Promise.all([dims.me(), dims.settings()])
      .then(([identity, operational]) => {
        if (!alive) return
        setMe(identity)
        setSettings(operational)
        setError(null)
        setSwitchFailed(null)
        before.current = null

        /*
         * Follow the account's own roles unless a persona was chosen -- and a
         * persona remembered from before a reload counts as chosen, provided
         * the roles that just came back still allow it. A tab restored into a
         * reseeded environment must not keep showing screens its account no
         * longer has.
         */
        const settled =
          followRoles.current || !personaAllowed(wearing.current, identity.roles)
            ? personaForRoles(identity.roles)
            : wearing.current
        followRoles.current = false
        setPersona(settled)

        // The address the API actually resolved, so the header, the row and
        // what this tab remembers are all the same string -- and the persona
        // beside it is the one that settled, not the one that was asked for.
        if (getActingAs()) {
          const resolved = identity.email.toLowerCase()
          setActing(resolved)
          setActingAs(resolved)
          remember({ email: resolved, persona: settled })
        }
      })
      .catch((e: unknown) => {
        if (!alive) return
        const failure = e as { code?: string; message?: string }
        const going = getActingAs() ?? ''

        /*
         * A switch to somebody this environment does not hold. Go back rather
         * than leave the shell drawing one person's screens over another
         * person's identity with every request behind them answering 401 --
         * which is what it did, and what made the switcher look like it
         * always went back to Jorja.
         */
        const back = before.current
        if (back) {
          before.current = null
          setPersona(back.persona)
          setActing(back.email || null)
          setActingAs(back.email || null)
          remember(back.email ? back : null)
          setSwitchFailed(whyNot(failure, going))
          return
        }

        // A remembered address that no longer resolves -- or a link to a
        // group mailbox, which nobody signs in as: forget it and ask again as
        // whoever this environment signs us in as, and say why.
        const unusable = failure.code === 'SIGN_IN_REQUIRED' || failure.code === 'GROUP_CANNOT_SIGN_IN'
        if (unusable && going && !dropped.current) {
          dropped.current = true
          remember(null)
          setActing(null)
          setActingAs(null)
          if (failure.code === 'GROUP_CANNOT_SIGN_IN') setSwitchFailed(whyNot(failure, going))
          setTick((t) => t + 1)
          return
        }

        setError(failure.message ?? 'Something went wrong.')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [tick])

  /**
   * Become somebody.
   *
   * Everything held belongs to whoever this was a moment ago, so the cache
   * goes -- all of it. That used to happen only for a person picked out of the
   * directory, so switching to one of the named desks showed the previous
   * person's lists until each one happened to ask again.
   */
  const become = useCallback(
    (email: string, next: PersonaKey | null) => {
      before.current = { email: actingAs ?? '', persona }
      const wearing = next ?? persona
      if (next) setPersona(next)
      setActing(email)
      setActingAs(email)
      remember({ email, persona: wearing })
      setSwitchFailed(null)
      clearCache()
      forgetHeldAnswers()
      setTick((t) => t + 1)
    },
    [actingAs, persona],
  )

  const becomePerson = useCallback(
    (email: string) => {
      followRoles.current = true
      become(email, null)
    },
    [become],
  )

  const switchPersona = useCallback(
    (next: PersonaKey, email?: string) => {
      // `everything` has no account of its own; the switcher hands one over.
      const account = email ?? (next === 'everything' ? PERSONA_ACCOUNTS.sysadmin.email : PERSONA_ACCOUNTS[next].email)
      become(account, next)
    },
    [become],
  )

  const value = useMemo<Session>(
    () => ({
      me,
      settings,
      loading,
      error,
      openAccess: me?.authMode === 'open',
      hiddenScreens: new Set(settings?.hiddenScreens ?? []),
      persona,
      actingAs,
      switchFailed,
      switchPersona,
      becomePerson,
      refresh: () => setTick((t) => t + 1),
      can: (role: string) => !!me?.roles.includes(role),
    }),
    [me, settings, loading, error, persona, actingAs, switchFailed, switchPersona, becomePerson],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): Session {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside <SessionProvider>')
  return session
}

/**
 * A booking half-written belongs to whoever was writing it. The wizard keys
 * what it holds by person and persona, and a switch drops the lot anyway: the
 * tab is about to be somebody else's.
 */
function forgetHeldAnswers(): void {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key === HELD_PREFIX || key.startsWith(`${HELD_PREFIX}:`)) sessionStorage.removeItem(key)
    }
  } catch {
    // Storage refused: nothing was held to leak.
  }
}
