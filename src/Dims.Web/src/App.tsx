/**
 * What is on screen, for this address and this person.
 *
 * Every route maps to a component. While the rebuild is in progress some of
 * them are still the old screens, mounted inside the new chrome and marked
 * `data-legacy` so it is obvious which ones have not had their turn yet. They
 * are replaced one at a time, and each replacement is a commit that stands on
 * its own.
 */

import { lazy, Suspense, useEffect, useRef, type ComponentType } from 'react'
import { clearCache } from './app/cache'
import { useCounts } from './app/store/counts'
import { navigate, useRoute } from './app/router'
import { HOME, match, maySee, paths, type Persona, type RouteName } from './app/routes'
import { useSession } from './app/session'
import { useSplash } from './app/splash'
import { SignIn } from './screens/shared/SignIn'
import { AppShell } from './shell/AppShell'
import { ErrorBoundary } from './shell/ErrorBoundary'
import { visibleNav } from './shell/nav'
import { firstNameOf } from './domain/journey/names'
import { Cta } from './ui/Cta'
import { Opening, TruckLoader } from './ui/Truck'

/**
 * Every screen is fetched when somebody goes there.
 *
 * One bundle of 461 KB shipped the whole desk — the audit log, the chase
 * board, the master data tables — to a salesperson who has none of those
 * screens in their sidebar and cannot open them. `lazy` splits it along the
 * lines the personas already draw, and `vite.config.ts` groups the pieces so
 * this is four or five chunks rather than twenty-three.
 *
 * The named export is what each screen has, so every one of these is the same
 * two lines. `Wizard` is used by two routes and is one chunk either way.
 */
const screen = <T extends string>(load: () => Promise<Record<T, ComponentType>>, name: T) =>
  Object.assign(
    lazy(async () => ({ default: (await load())[name] })),
    // Its code, asked for early: the first screen's starts downloading beside "who you are".
    { preload: () => void load().catch(() => undefined) },
  )

const Approval = screen(() => import('./screens/approver/Approval'), 'Approval')
const Approvals = screen(() => import('./screens/approver/Approvals'), 'Approvals')
const Case = screen(() => import('./screens/admin/Case'), 'Case')
const Cases = screen(() => import('./screens/admin/Cases'), 'Cases')
const Decided = screen(() => import('./screens/approver/Decided'), 'Decided')
const DecisionRecord = screen(() => import('./screens/approver/DecisionRecord'), 'DecisionRecord')
const Extension = screen(() => import('./screens/approver/Extension'), 'Extension')
const Audit = screen(() => import('./screens/admin/Audit'), 'Audit')
const Bottlenecks = screen(() => import('./screens/admin/Bottlenecks'), 'Bottlenecks')
const Chase = screen(() => import('./screens/admin/Chase'), 'Chase')
const Dockets = screen(() => import('./screens/admin/Dockets'), 'Dockets')
const Instruments = screen(() => import('./screens/admin/Instruments'), 'Instruments')
const Review = screen(() => import('./screens/admin/Review'), 'Review')
const Mailbox = screen(() => import('./screens/admin/Mailbox'), 'Mailbox')
const MasterData = screen(() => import('./screens/admin/MasterData'), 'MasterData')
const Move = screen(() => import('./screens/admin/Move'), 'Move')
const OnwardMove = screen(() => import('./screens/admin/OnwardMove'), 'OnwardMove')
const WhereThingsAre = screen(() => import('./screens/admin/Map'), 'WhereThingsAre')
const Request = screen(() => import('./screens/requestor/Request'), 'Request')
const Requests = screen(() => import('./screens/requestor/Requests'), 'Requests')
const AllMyRequests = screen(() => import('./screens/requestor/AllMyRequests'), 'AllMyRequests')
const Wizard = screen(() => import('./screens/shared/Wizard'), 'Wizard')
const Settings = screen(() => import('./screens/admin/Settings'), 'Settings')
const Users = screen(() => import('./screens/admin/Users'), 'Users')
const ApprovalMatrix = screen(() => import('./screens/admin/ApprovalMatrix'), 'ApprovalMatrix')
const Today = screen(() => import('./screens/admin/Today'), 'Today')
const AllRequests = screen(() => import('./screens/admin/AllRequests'), 'AllRequests')

const SCREENS: Record<RouteName, ComponentType> = {
  today: Today,
  allRequests: AllRequests,
  review: Review,
  move: Move,
  cases: Cases,
  case: Case,
  onward: OnwardMove,
  instruments: Instruments,
  requests: Requests,
  allMyRequests: AllMyRequests,
  request: Request,
  newRequest: Wizard,
  editRequest: Wizard,
  approvals: Approvals,
  decided: Decided,
  decision: DecisionRecord,
  extension: Extension,
  approval: Approval,
  masterData: MasterData,
  settings: Settings,
  users: Users,
  approvalMatrix: ApprovalMatrix,
  ageing: AgeingMovedToChase,
  map: WhereThingsAre,
  chase: Chase,
  bottlenecks: Bottlenecks,
  audit: Audit,
  mailbox: Mailbox,
  dockets: Dockets,
}

// The first screen's code starts downloading now, beside "who you are", rather than after it.
const firstScreen = typeof window === 'undefined' ? null : match(window.location.pathname)
if (firstScreen) (SCREENS[firstScreen.route.name] as { preload?: () => void }).preload?.()

/**
 * The first screen: navy, the truck driving, the name, and what DIMS is doing. The same picture
 * the page draws before any script has loaded (`index.html`), so the one becomes the other
 * without a flash.
 */
function Splash({ detail, leaving, quick }: { detail: string; leaving: boolean; quick: boolean }) {
  return (
    <div className={`splash${leaving ? ' leaving' : ''}${quick ? ' quick' : ''}`}>
      <div className="splash-in" role="status">
        <TruckLoader size="lg" tone="navy" label="" />
        <div className="splash-name">DIMS</div>
        <div className="splash-full">Demo Inventory Movement System</div>
        <div className="splash-said">{detail}</div>
      </div>
    </div>
  )
}

/**
 * Ageing lives on the Chase board now. Its tiles' links answer there: the
 * statutory lens is the board's 180-day tile, and past-the-allowance is its
 * promise tile.
 */
function AgeingMovedToChase() {
  const route = useRoute()
  useEffect(() => {
    const open = route.query.get('open')
    const lens = open === 'statutory' ? 'statutory' : open === 'leg' ? 'promise' : undefined
    navigate(paths.chase(lens ? { open: lens } : undefined), { replace: true })
  }, [route.query])
  return null
}

function NotFound() {
  return (
    <div className="pane">
      <h1 className="h1">Nothing lives at this address.</h1>
      <div className="foot">
        <Cta href="/">Go home</Cta>
      </div>
    </div>
  )
}

function NotAllowed({ title }: { title: string }) {
  return (
    <div className="pane">
      <h1 className="h1">{title} is not one of your screens.</h1>
      <div className="foot">
        <Cta href="/">Go home</Cta>
      </div>
    </div>
  )
}

export function App() {
  const session = useSession()
  const route = useRoute()
  const persona = session.persona as Persona

  /*
   * Changing who you are changes what you can do, so it also changes where you
   * are, and what the shared lists hold.
   *
   * Arriving is not changing. The persona starts at 'admin' and settles to
   * whatever the account's roles say a moment later, and that settling used to
   * count as a switch -- so anybody who was not an admin lost the address they
   * had opened and landed on their home screen instead. Every deep link a
   * requestor or an approver was ever sent went the same way.
   */
  const last = useRef<Persona | null>(null)
  useEffect(() => {
    // Nothing has settled while the identity is still in the air, and counting
    // that first pass as an arrival spent the grace before it was needed.
    if (!session.me) return
    if (last.current === persona) return
    const arriving = last.current === null
    last.current = persona
    if (arriving) return
    clearCache()
    navigate(HOME[persona], { replace: true })
  }, [persona, session.me])

  // The root is not a screen; it is whichever screen this person starts on.
  useEffect(() => {
    if (route.path === '/' && !session.loading && session.me) navigate(HOME[persona], { replace: true })
  }, [route.path, persona, session.loading, session.me])

  const splash = useSplash(session.loading)
  const screen = session.loading ? null : !session.me ? <SignIn error={session.error} /> : <Shell persona={persona} />
  const name = firstNameOf(session.me?.displayName)

  return (
    <>
      {screen}
      {splash.phase === 'off' ? null : (
        <Splash
          detail={session.loading ? 'Checking who you are.' : session.me ? `Welcome, ${name || 'back'}.` : 'Sign in to carry on.'}
          leaving={splash.phase === 'leaving'}
          quick={!splash.first}
        />
      )}
    </>
  )
}

function Shell({ persona }: { persona: Persona }) {
  const route = useRoute()
  const session = useSession()
  const counts = useCounts(persona, session.me?.roles ?? [])
  const here = route.match

  let body
  if (!here) {
    body = route.path === '/' ? null : <NotFound />
  } else if (!maySee(here.route, persona)) {
    body = <NotAllowed title={here.route.title} />
  } else {
    const Screen = SCREENS[here.route.name]
    /*
     * The pause between pressing a nav entry and the chunk arriving.
     *
     * A blank pane would read as an empty screen, which is the one thing every
     * heading function in this app is careful not to say. This says what it is
     * doing, and `aria-busy` is the same word the screens use.
     */
    body = (
      <Suspense
        fallback={<Opening />}
      >
        <Screen />
      </Suspense>
    )
  }

  // A screen that is hidden from the sidebar is still reachable by link, so
  // only a persona check bounces anybody.
  void visibleNav(persona, session.hiddenScreens, session.me?.roles ?? [])

  return (
    <AppShell counts={counts}>
      <ErrorBoundary resetKey={route.path}>{body}</ErrorBoundary>
    </AppShell>
  )
}
