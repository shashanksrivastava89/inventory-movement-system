/**
 * The access matrix, as a table.
 *
 * Every row here is a question somebody will ask during UAT — "can Alison
 * see Arjun's case?", "can Feargal see the one Beauden approved?" — and the answer
 * has to be the same in every one of the forty-odd places it is asked. That is
 * only possible because the decision is a pure function; an integration test
 * per endpoint would prove the endpoints, not the rule.
 */

import { describe, expect, it } from 'vitest'
import type { RoleKey } from '@prisma/client'
import {
  assertMayAct,
  assertMayRead,
  isOwner,
  mayAct,
  mayRead,
  OwnershipError,
  readableCasesWhere,
  type Actor,
  type Subject,
} from './access'
import { NotFoundError } from './domain-error'

const who = (id: string, ...roles: RoleKey[]): Actor => ({ id, roles })

const AMAN = who('u-arjun', 'REQUESTOR')
const CONSTANCE = who('u-constance', 'REQUESTOR')
const ALISON = who('u-alison', 'REQUESTOR')
const JORJA = who('u-jorja', 'SALES_ADMIN')
const FEARGAL = who('u-feargal', 'APPROVER')
const AJAY = who('u-ajay', 'APPROVER')
const EBONY = who('u-ebony', 'FINANCE_ASSETS')
const SHASHANK = who('u-shashank', 'SYS_ADMIN')

/** Arjun's booking, raised by Jorja for Constance, decided by Feargal. */
const RAISED_FOR_SOMEBODY_ELSE: Subject = {
  requestorUserId: 'u-constance',
  raisedByUserId: 'u-jorja',
  approverUserIds: ['u-feargal'],
}

/** The ordinary case: Arjun raised it for himself, Feargal decided it. */
const OWN_BOOKING: Subject = {
  requestorUserId: 'u-arjun',
  raisedByUserId: 'u-arjun',
  approverUserIds: ['u-feargal'],
}

/**
 * A case two people have booked on.
 *
 * Constance's demo finished and the instrument stayed at his customer. Arjun
 * booked it from where it stands, which the rules allow and which joins
 * Constance's case rather than opening a second one, because the statutory clock
 * does not restart when an instrument changes hands in the field.
 */
const SHARED_CASE: Subject = {
  requestorUserId: 'u-constance',
  raisedByUserId: 'u-constance',
  alsoOwnerUserIds: ['u-constance', 'u-constance', 'u-arjun', 'u-arjun'],
  approverUserIds: ['u-feargal'],
}

describe('a case more than one person has booked on', () => {
  /**
   * The customer is expecting Arjun's instrument and Arjun confirms it arrived.
   * He was told "this instrument is out on another requestor's case" about his
   * own movement, because the case's requestor is still Constance and the only
   * other name it carried was whoever raised the *first* booking.
   */
  it('lets the second requestor act on the movement they raised', () => {
    expect(mayAct(AMAN, SHARED_CASE)).toBe(true)
    expect(mayRead(AMAN, SHARED_CASE)).toBe(true)
  })

  it('still lets the first one act, and still keeps everybody else out', () => {
    expect(mayAct(CONSTANCE, SHARED_CASE)).toBe(true)
    expect(mayAct(ALISON, SHARED_CASE)).toBe(false)
    expect(mayRead(ALISON, SHARED_CASE)).toBe(false)
  })
})

describe('who may read a case', () => {
  const table: [string, Actor, boolean][] = [
    ['the person it is for', AMAN, true],
    ['a requestor with nothing to do with it', ALISON, false],
    ['the person who raised it for somebody else', JORJA, true],
    ['the approver who decided it', FEARGAL, true],
    ['an approver in another division', AJAY, false],
    ['Finance', EBONY, true],
    ['a system administrator', SHASHANK, true],
  ]

  for (const [description, actor, expected] of table) {
    it(`${expected ? 'lets' : 'does not let'} ${description} read it`, () => {
      expect(mayRead(actor, OWN_BOOKING)).toBe(expected)
    })
  }

  it('counts the person who typed it as an owner, not only the person it is for', () => {
    expect(isOwner(JORJA, RAISED_FOR_SOMEBODY_ELSE)).toBe(true)
    expect(isOwner(CONSTANCE, RAISED_FOR_SOMEBODY_ELSE)).toBe(true)
    expect(isOwner(AMAN, RAISED_FOR_SOMEBODY_ELSE)).toBe(false)
  })

  /**
   * A stranger is told the case does not exist, not that they may not see it.
   * "Forbidden" confirms it is there, and a case reference is four digits.
   */
  it('answers a stranger with not-found rather than forbidden', () => {
    expect(() => assertMayRead(ALISON, OWN_BOOKING, 'That case')).toThrow(NotFoundError)
    expect(() => assertMayRead(AMAN, OWN_BOOKING, 'That case')).not.toThrow()
  })
})

describe('who may act on a case', () => {
  const table: [string, Actor, boolean][] = [
    ['the person it is for', AMAN, true],
    ['a stranger', ALISON, false],
    ['the desk', JORJA, true],
    ['the approver who decided it', FEARGAL, false],
    ['Finance', EBONY, false],
    ['a system administrator', SHASHANK, false],
  ]

  for (const [description, actor, expected] of table) {
    it(`${expected ? 'lets' : 'does not let'} ${description} act on it`, () => {
      expect(mayAct(actor, OWN_BOOKING)).toBe(expected)
    })
  }

  /**
   * Reading and acting are different questions, and Finance is the case that
   * proves it: they may read every case for the audit and may not end
   * somebody's demo.
   */
  it('lets Finance read what it may not touch', () => {
    expect(mayRead(EBONY, OWN_BOOKING)).toBe(true)
    expect(mayAct(EBONY, OWN_BOOKING)).toBe(false)
  })

  it('refuses an action with a 403 that says who can do it instead', () => {
    let thrown: OwnershipError | undefined
    try {
      assertMayAct(ALISON, OWN_BOOKING, 'case', 'send it home')
    } catch (error) {
      thrown = error as OwnershipError
    }

    expect(thrown).toBeInstanceOf(OwnershipError)
    expect(thrown?.getStatus()).toBe(403)
    expect(thrown?.code).toBe('NOT_YOUR_CASE')
    expect(thrown?.message).toContain('send it home')
    expect(thrown?.message).toContain('Sales Admin')
  })

  it('names the request rather than the case where that is what was refused', () => {
    try {
      assertMayAct(ALISON, OWN_BOOKING, 'request', 'submit this')
      expect.unreachable('should have refused')
    } catch (error) {
      expect((error as OwnershipError).code).toBe('NOT_YOUR_REQUEST')
    }
  })
})

describe('scoping a list', () => {
  it('asks for no filter at all when the reader sees everything', () => {
    expect(readableCasesWhere(JORJA)).toBeUndefined()
    expect(readableCasesWhere(EBONY)).toBeUndefined()
  })

  /**
   * A requestor's list holds what is theirs, what they raised, and what they
   * were asked to decide — the same three rules `mayRead` applies to one case,
   * expressed as a query so the database does the filtering rather than the
   * API fetching everything and throwing most of it away. "Asked" is being a
   * candidate on a step that has reached you: an approver and a delegate are
   * both candidates, so they are one way in rather than two.
   */
  it('covers the same ways in as mayRead, for somebody who does not', () => {
    const where = readableCasesWhere(FEARGAL)
    expect(where?.OR).toHaveLength(3)
    expect(JSON.stringify(where)).toContain('u-feargal')
    expect(JSON.stringify(where)).toContain('candidates')
    expect(JSON.stringify(where)).toContain('activatedAt')
  })
})
