import { describe, expect, it } from 'vitest'
import { HOME, maySee, ROUTES, match, parentOf, paths, type Persona } from './routes'
import { landingForHit, landingForNotification, legacyPath } from './legacy'

const PERSONAS: Persona[] = ['requestor', 'admin', 'approver', 'finance', 'sysadmin', 'everything']

describe('the route table', () => {
  // The API serves index.html for any path without a dot in it, and hands
  // anything else to the static file handler. A dotted route 404s on reload.
  it('has no dot in any pattern', () => {
    for (const route of ROUTES) expect(route.pattern).not.toContain('.')
  })

  it('has no dot in any built path', () => {
    const built = [
      paths.today(),
      paths.review('req-1'),
      paths.move('leg-1'),
      paths.cases({ q: 'AIIMS' }),
      paths.case('case-1'),
      paths.onward('case-1'),
      paths.instruments({ focus: 'asset-1' }),
      paths.requests({ focus: 'case-1', kind: 'case' }),
      paths.request('req-1'),
      paths.newRequest(3),
      paths.editRequest('req-1', 'papers'),
      paths.approvals({ request: 'req-1' }),
      paths.decided(),
      paths.decision('dec-1'),
      paths.approval('task-1'),
      paths.masterData(),
      paths.settings(),
      paths.approvalMatrix({ tab: 'lanes' }),
      paths.users({ tab: 'groups' }),
      paths.map({ state: 'DL' }),
      paths.chase({ case: 'case-1' }),
      paths.bottlenecks(),
      paths.audit({ q: 'DEMO' }),
      paths.mailbox(),
      paths.dockets({ dir: 'return' }),
    ]
    for (const path of built) {
      const [pathname = ''] = path.split('?')
      expect(pathname, path).not.toContain('.')
      expect(path.startsWith('/')).toBe(true)
    }
  })

  it('every route names personas that exist, and every persona has a home', () => {
    for (const route of ROUTES) {
      expect(route.personas.length).toBeGreaterThan(0)
      for (const persona of route.personas) expect(PERSONAS).toContain(persona)
    }
    for (const persona of PERSONAS) expect(match(HOME[persona])).not.toBeNull()
  })

  /*
   * `everything` is a wildcard rather than a sixth entry on every route, so
   * the guarantee is that it opens every screen — including the seven the
   * Settings switch can put away.
   */
  it('lets the all-seeing view open every screen there is', () => {
    for (const route of ROUTES) expect(maySee(route, 'everything')).toBe(true)
  })

  it('does not widen anybody else', () => {
    const requestorOnly = ROUTES.filter((route) => !route.personas.includes('admin'))
    expect(requestorOnly.every((route) => maySee(route, 'admin'))).toBe(false)
  })

  it('every home is a route that persona may see', () => {
    for (const persona of PERSONAS) {
      const found = match(HOME[persona])
      // The rule is maySee, not membership: `everything` is a wildcard.
      expect(found && maySee(found.route, persona)).toBe(true)
    }
  })
})

describe('matching', () => {
  it('reads a parameter', () => {
    const found = match('/moves/abc')
    expect(found?.route.name).toBe('move')
    expect(found?.params['legId']).toBe('abc')
  })

  it('accepts a trailing slash and decodes a parameter', () => {
    expect(match('/cases/abc/')?.route.name).toBe('case')
    expect(match('/cases/a%20b')?.params['id']).toBe('a b')
  })

  // If the parameter route won, the list of past decisions would be read as a
  // task whose id is the word "decided".
  it('prefers a static segment to a parameter', () => {
    expect(match('/approvals/decided')?.route.name).toBe('decided')
    expect(match('/approvals/task-1')?.route.name).toBe('approval')
    // One decision opened again is a record, not a task to decide.
    expect(match('/approvals/decided/dec-1')?.route.name).toBe('decision')
    expect(match('/approvals/decided/dec-1')?.params['decisionId']).toBe('dec-1')
  })

  it('tells the request routes apart', () => {
    expect(match('/requests')?.route.name).toBe('requests')
    expect(match('/requests/new/2')?.route.name).toBe('newRequest')
    expect(match('/requests/abc')?.route.name).toBe('request')
    expect(match('/requests/abc/review')?.route.name).toBe('review')
    expect(match('/requests/abc/edit/papers')?.route.name).toBe('editRequest')
    expect(match('/requests/abc/edit/papers')?.params['step']).toBe('papers')
  })

  it('tells the case routes apart', () => {
    expect(match('/cases')?.route.name).toBe('cases')
    expect(match('/cases/abc')?.route.name).toBe('case')
    expect(match('/cases/abc/move')?.route.name).toBe('onward')
  })

  it('has nothing at the root or at an unknown path', () => {
    expect(match('/')).toBeNull()
    expect(match('/nowhere')).toBeNull()
    expect(match('/cases/abc/nowhere')).toBeNull()
  })
})

describe('going back', () => {
  it('sends a deep screen to the place it was reached from', () => {
    expect(parentOf(match('/requests/abc/review')!, 'admin')).toBe('/today')
    expect(parentOf(match('/moves/abc')!, 'admin')).toBe('/today')
    expect(parentOf(match('/cases/abc/move')!, 'admin')).toBe('/cases/abc')
    expect(parentOf(match('/approvals/task-1')!, 'approver')).toBe('/approvals')
  })

  it('sends one request page to three different places', () => {
    const found = match('/requests/abc')!
    expect(parentOf(found, 'requestor')).toBe('/requests')
    expect(parentOf(found, 'admin')).toBe('/today')
    expect(parentOf(found, 'approver')).toBe('/approvals')
  })

  it('offers no way back from a home', () => {
    expect(parentOf(match('/today')!, 'admin')).toBeNull()
    expect(parentOf(match('/requests')!, 'requestor')).toBeNull()
    expect(parentOf(match('/approvals')!, 'approver')).toBeNull()
  })
})

describe('what the API still calls things', () => {
  const hit = (over: Partial<Parameters<typeof landingForHit>[0]>) => ({
    kind: 'request' as const,
    label: 'REQ-2026-00006',
    screen: 'a2',
    focusId: 'req-1',
    ...over,
  })

  it('opens an unapproved request where each person can act on it', () => {
    expect(landingForHit(hit({}), 'admin')).toBe('/requests/req-1/review')
    expect(landingForHit(hit({}), 'requestor')).toBe('/requests/req-1')
    expect(landingForHit(hit({}), 'approver')).toBe('/approvals?request=req-1')
  })

  // An approved request's hit carries a case id, not a request id.
  it('reads an approved request hit as the case it became', () => {
    const approved = hit({ screen: 'a3', focusId: 'case-1' })
    expect(landingForHit(approved, 'admin')).toBe('/cases/case-1')
    expect(landingForHit(approved, 'requestor')).toBe('/requests?focus=case-1&kind=case')
  })

  it('opens a challan on its movement and a case on its case', () => {
    expect(landingForHit(hit({ kind: 'challan', screen: 'a6', focusId: 'leg-1' }), 'admin')).toBe('/moves/leg-1')
    expect(landingForHit(hit({ kind: 'case', screen: 'x3', focusId: 'case-1' }), 'sysadmin')).toBe('/cases/case-1')
  })

  it('turns a customer hit into a filter, because nothing is keyed by customer', () => {
    const customer = hit({ kind: 'customer', screen: 'a5', focusId: 'cust-1', label: 'AVM LABS CLOUD LIMITED' })
    expect(landingForHit(customer, 'admin')).toBe('/cases?q=AVM+LABS+CLOUD+LIMITED')
  })

  it('sends a person to their own home rather than to a page that would refuse them', () => {
    expect(landingForHit(hit({ kind: 'unit', screen: 'a4', focusId: 'asset-1' }), 'approver')).toBe('/approvals')
    expect(landingForHit(hit({}), 'finance')).toBe('/master-data')
  })

  it('opens a notification on the thing it is about', () => {
    expect(landingForNotification({ entityType: 'MovementLeg', entityId: 'leg-1' }, 'admin')).toBe('/moves/leg-1')
    expect(landingForNotification({ entityType: 'DemoCase', entityId: 'case-1' }, 'admin')).toBe('/cases/case-1')
    expect(landingForNotification({ entityType: 'DemoRequest', entityId: 'req-1' }, 'requestor')).toBe('/requests/req-1')
    expect(landingForNotification({ entityType: 'DemoRequest', entityId: 'req-1' }, 'admin')).toBe('/requests/req-1/review')
  })

  it('sends a notification with nothing behind it home', () => {
    expect(landingForNotification({ entityType: null, entityId: null }, 'admin')).toBe('/today')
    expect(landingForNotification({ entityType: 'Something', entityId: 'x' }, 'requestor')).toBe('/requests')
  })

  it('knows where every old screen id went', () => {
    expect(legacyPath('a1', null, 'admin')).toBe('/today')
    expect(legacyPath('a2', 'req-1', 'admin')).toBe('/requests/req-1/review')
    expect(legacyPath('a3', 'leg-1', 'admin')).toBe('/moves/leg-1')
    expect(legacyPath('a6', 'leg-1', 'admin')).toBe('/moves/leg-1')
    expect(legacyPath('r4', 'case-1', 'admin')).toBe('/cases/case-1/move')
    expect(legacyPath('x3', 'case-1', 'admin')).toBe('/chase?case=case-1')
    expect(legacyPath('s4', null, 'sysadmin')).toBe('/dockets')
    for (const screen of ['r1', 'r2', 'a4', 'a5', 'a7', 'p1', 'p2', 'x1', 'x2', 'x4', 's1', 's2', 's3'] as const) {
      expect(match(legacyPath(screen, null, 'admin').split('?')[0] ?? ''), screen).not.toBeNull()
    }
  })
})
