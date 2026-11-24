/**
 * Which screens an account may look through.
 *
 * The switcher remembers a persona across a reload, and the tab may come back
 * in an environment that has been reseeded since. So the persona that comes
 * out of storage is checked against the roles that came back, rather than
 * trusted — otherwise the shell draws screens the account cannot use and every
 * request behind them is refused.
 */

import { describe, expect, it } from 'vitest'
import { personaAllowed, personaForRoles, PERSONA_ACCOUNTS, PERSONA_SWITCHES } from './session'

describe('the persona an account lands on', () => {
  it('reads the roles in order of what the person mostly does', () => {
    expect(personaForRoles(['SALES_ADMIN', 'REQUESTOR'])).toBe('admin')
    expect(personaForRoles(['APPROVER'])).toBe('approver')
    expect(personaForRoles(['FINANCE_ASSETS'])).toBe('finance')
    expect(personaForRoles(['REQUESTOR'])).toBe('requestor')
    // Nothing at all is still somebody who can raise a request.
    expect(personaForRoles([])).toBe('requestor')
  })
})

describe('a persona restored from before a reload', () => {
  const everything = ['SALES_ADMIN', 'SYS_ADMIN', 'APPROVER', 'FINANCE_ASSETS', 'REQUESTOR']

  /**
   * The case this exists for: "See everything" and "Master data" both run on
   * an account that holds every role, and neither is what `personaForRoles`
   * would pick for it. Without this they lasted until the first reload.
   */
  it('keeps a wider way of looking that the account can hold', () => {
    expect(personaAllowed('everything', everything)).toBe(true)
    expect(personaAllowed('sysadmin', everything)).toBe(true)
    expect(personaAllowed('finance', everything)).toBe(true)
    expect(personaAllowed('requestor', everything)).toBe(true)
  })

  it('refuses one the account cannot hold', () => {
    expect(personaAllowed('everything', ['REQUESTOR'])).toBe(false)
    expect(personaAllowed('sysadmin', ['SALES_ADMIN'])).toBe(false)
    expect(personaAllowed('admin', ['APPROVER'])).toBe(false)
    expect(personaAllowed('finance', ['REQUESTOR'])).toBe(false)
  })

  it('always allows the persona the roles themselves give', () => {
    for (const roles of [['SALES_ADMIN'], ['APPROVER'], ['FINANCE_ASSETS'], ['REQUESTOR'], []]) {
      expect(`${roles}: ${personaAllowed(personaForRoles(roles), roles)}`).toBe(`${roles}: true`)
    }
  })
})

describe('the switcher’s cast', () => {
  /**
   * Two entries deliberately share an address — "See everything" borrows the
   * account that holds every role — so the key is what tells them apart, and
   * a duplicate key would make React draw one of them and the other never.
   */
  it('gives every entry a key of its own', () => {
    const keys = PERSONA_SWITCHES.map((one) => one.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('names an account for every persona it offers', () => {
    for (const one of PERSONA_SWITCHES) {
      expect(`${one.key}: ${one.email.includes('@')}`).toBe(`${one.key}: true`)
    }
    // `everything` is a way of looking rather than a job, so it has no account.
    expect(Object.keys(PERSONA_ACCOUNTS)).not.toContain('everything')
  })
})
