/**
 * What the first screen will ask for, asked for while the app asks who you are.
 *
 * From India a request to UAT spends about 240 ms on the wire before the
 * server does anything (28-Sep-2026, measured there). A page opened from a
 * link -- a mail, Teams, a bookmark -- used to ask who you are, wait, fetch the
 * screen's code, and only then ask for the screen's data: one round trip laid
 * end to end with another. These start the screen's data beside "who you are",
 * under the screens' own cache keys, so each screen finds its answer already
 * on the way and asks for nothing twice.
 *
 * Only the first screen, and only what does not depend on an answer yet to
 * come: a movement's case waits for the movement, as it always has. A guess
 * that turns out unneeded costs one request and changes nothing on screen.
 */

import { dims } from '../api/client'
import { prefetch } from './cache'
import { match } from './routes'
import { KEYS } from './store/keys'

export function prefetchFirstScreen(pathname: string, persona: string): void {
  const found = match(pathname)
  if (!found) return
  const id = found.params.id ?? ''
  const categories = () => prefetch(KEYS.categories(), () => dims.categories(), 300_000)

  switch (found.route.name) {
    case 'today':
      prefetch(KEYS.requests(undefined, 'live'), () => dims.requests(undefined, 'live'))
      prefetch(KEYS.cases(undefined, 'open'), () => dims.cases(undefined, 'open'))
      prefetch(KEYS.chaseBoard(), () => dims.chaseBoard(), 30_000)
      categories()
      return
    case 'requests':
      prefetch(KEYS.requests('mine', 'all'), () => dims.requests('mine', undefined))
      prefetch(KEYS.cases('mine', 'all'), () => dims.cases('mine', undefined))
      categories()
      return
    case 'case':
      if (!id) return
      prefetch(KEYS.case(id), () => dims.case(id))
      prefetch(KEYS.caseActions(id), () => dims.caseActions(id), 5_000)
      prefetch(KEYS.caseHistory(id), () => dims.caseHistory(id))
      prefetch(`caseDocs:${id}`, () => dims.caseDocuments(id))
      prefetch(KEYS.requestsForCase(id), () => dims.requestsForCase(id))
      prefetch(KEYS.chaseFor(id), () => dims.chaseFor(id), 30_000)
      categories()
      return
    case 'move': {
      const legId = found.params.legId ?? ''
      if (!legId) return
      prefetch(KEYS.leg(legId), () => dims.leg(legId))
      categories()
      return
    }
    case 'request':
      if (!id) return
      prefetch(`request:${id}`, () => dims.request(id))
      categories()
      return
    case 'approvals':
      prefetch(KEYS.approvals(), () => dims.approvals())
      if (persona === 'approver') prefetch(KEYS.extensions(), () => dims.extensions())
      return
    default:
      return
  }
}
