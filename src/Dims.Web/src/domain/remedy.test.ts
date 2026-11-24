import { describe, expect, it } from 'vitest'
import { isOffline, remedyFor } from './remedy'

describe('a dropped connection, told apart from a refusal', () => {
  it('knows the browser talking to itself', () => {
    expect(isOffline({ message: 'Failed to fetch' })).toBe(true)
    expect(isOffline({ message: 'NetworkError when attempting to fetch resource.' })).toBe(true)
    expect(isOffline({ message: 'Load failed' })).toBe(true)
    expect(isOffline({ status: 0 })).toBe(true)
  })

  it('does not mistake a rule for a network fault', () => {
    expect(isOffline({ status: 409, message: 'It is still installed at the customer.' })).toBe(false)
    expect(isOffline(null)).toBe(false)
  })

  it('answers it with the only thing worth offering', () => {
    expect(remedyFor({ message: 'Failed to fetch' })).toEqual({ label: 'Try again', trigger: 'RETRY' })
  })
})

describe('the way out of a refusal', () => {
  /*
   * The codes are the API's real ones — NOT_DEINSTALLED is what
   * cases.service.ts throws under the sentence the screen shows.
   */
  it('turns the de-installation wall into the act that clears it', () => {
    expect(remedyFor({ status: 409, code: 'NOT_DEINSTALLED' })).toEqual({
      label: 'Record the de-installation',
      trigger: 'RECORD_DEINSTALLATION',
    })
  })

  it('answers a refused file with another file, not with a retry', () => {
    expect(remedyFor({ status: 422, code: 'FILE_TYPE_REFUSED' })?.trigger).toBe('ATTACH')
    expect(remedyFor({ status: 422, code: 'EMPTY_FILE' })?.label).toBe('Choose another file')
  })

  it('answers a unit that went elsewhere with a different unit', () => {
    expect(remedyFor({ status: 409, code: 'ASSET_RESERVED' })?.trigger).toBe('PICK_UNIT')
  })

  it('sends a booking addressed to the warehouse to the return instead', () => {
    expect(remedyFor({ status: 422, code: 'RETURN_IS_NOT_A_BOOKING' })?.label).toBe('Send it home instead')
  })

  it('gives the arrival wall the act that clears it', () => {
    expect(remedyFor({ status: 409, code: 'NOT_DELIVERED' })).toEqual({
      label: 'Confirm it arrived',
      trigger: 'CONFIRM_DELIVERY',
    })
  })

  it('matches on the code, never the sentence', () => {
    // The words are the server's to reword; a screen that read them would
    // break quietly the day somebody improved one.
    expect(remedyFor({ status: 409, message: 'It is still installed at the customer.' })?.trigger).not.toBe(
      'RECORD_DEINSTALLATION',
    )
  })
})

describe('the screen being out of date, which is its own class of error', () => {
  /*
   * Nothing is wrong with what was pressed — somebody else moved it on, or the
   * tab has been open a while. Looking again is the answer, and it needs no
   * screen knowledge, so whatever is showing the message can do it.
   */
  it('answers every already-done refusal by looking again', () => {
    for (const code of ['ALREADY_SUBMITTED', 'ALREADY_CLOSED', 'ALREADY_DISPATCHED', 'TASK_STALE', 'WRONG_STATE']) {
      expect(remedyFor({ status: 409, code })).toEqual({ label: 'Refresh', trigger: 'REFRESH' })
    }
  })

  it('treats an unmapped conflict the same way, because it usually is one', () => {
    expect(remedyFor({ status: 409, code: 'SOMETHING_NEW' })?.trigger).toBe('REFRESH')
  })
})

describe('a refusal nobody has mapped', () => {
  it('offers somewhere to go when the surface knows one', () => {
    expect(remedyFor({ status: 422, code: 'SOMETHING_NEW' }, { movePath: '/moves/leg-1' })).toEqual({
      label: 'Open the movement',
      href: '/moves/leg-1',
    })
    expect(remedyFor({ status: 422, code: 'SOMETHING_NEW' }, { casePath: '/cases/c1' })?.href).toBe('/cases/c1')
  })

  it('offers nothing rather than something useless when it knows nowhere', () => {
    expect(remedyFor({ status: 422, code: 'SOMETHING_NEW' })).toBeNull()
  })

  it('treats the server falling over as worth trying again', () => {
    expect(remedyFor({ status: 503, code: 'BOOM' })?.trigger).toBe('RETRY')
  })

  it('sends a lapsed session somewhere it can start again', () => {
    expect(remedyFor({ status: 401 }, { homePath: '/today' })).toEqual({ label: 'Sign in again', href: '/today' })
  })
})

describe('a refusal the transition table has already answered', () => {
  const refused = (trigger: string, actor: string) => ({
    status: 422,
    code: 'TRANSITION_REFUSED',
    message: 'Sending it to another customer comes later.',
    detail: { step: { trigger, actor } },
  })

  it('makes a button of the step the table named', () => {
    expect(remedyFor(refused('GENERATE_RETURN_CHALLAN', 'SALES_ADMIN'))).toEqual({
      label: 'Draw the return challan',
      trigger: 'GENERATE_RETURN_CHALLAN',
    })
  })

  it('names the person whose step it is, since the desk may take it for them', () => {
    expect(remedyFor(refused('RELEASE_FOR_MOVE', 'HOLDER'), { holder: 'Arjun Pike' })).toEqual({
      label: 'Mark the demo finished for Arjun Pike',
      trigger: 'RELEASE_FOR_MOVE',
    })
  })

  it('offers nothing at all when the table found no way through', () => {
    expect(remedyFor({ status: 422, code: 'TRANSITION_REFUSED', message: 'No.', detail: { step: null } })).toBeNull()
  })
})
