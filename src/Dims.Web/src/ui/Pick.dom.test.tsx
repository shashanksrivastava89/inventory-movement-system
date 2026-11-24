/**
 * What a row that selects does when it is pressed.
 *
 * The catalogue row this replaces did four things wrong at once and none of
 * them was visible to a domain test: pressing it changed nothing on the row,
 * pressing an unavailable one did nothing at all, the assistive tree heard
 * "link, link, link", and the chevron on the right promised a page. All four
 * need a render loop to see, which is why two rounds of tests passed over
 * them.
 */

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Pick, PickBar, PickList } from './Pick'

function one(over: Partial<Parameters<typeof Pick>[0]> = {}) {
  return (
    <Pick
      chosen={false}
      onToggle={() => {}}
      name="FORKLIFT A819. 25557543. 3 free at Chennai demo room"
      title="FORKLIFT A819"
      facts="25557543 · Instrument · LSG"
      stat="3 free"
      statNote="Chennai demo room"
      {...over}
    />
  )
}

describe('pressing a row', () => {
  it('tells the caller, once', async () => {
    const toggle = vi.fn()
    render(one({ onToggle: toggle }))
    await userEvent.click(screen.getByRole('checkbox'))
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  /**
   * The whole complaint in one assertion: after the press, the row says so.
   * It used to look exactly as it had, with the only evidence four hundred
   * pixels below the fold.
   */
  it('shows on the row itself that it has been chosen', () => {
    render(one({ chosen: true }))
    expect(screen.getByRole('checkbox')).toBeChecked()
  })

  it('answers the keyboard as a checkbox does', async () => {
    const toggle = vi.fn()
    render(one({ onToggle: toggle }))
    screen.getByRole('checkbox').focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{Enter}')
    expect(toggle).toHaveBeenCalledTimes(2)
  })
})

describe('a row with nothing to choose', () => {
  /** `add()` returned early and said nothing. Now the row cannot be pressed. */
  it('cannot be pressed', async () => {
    const toggle = vi.fn()
    render(one({ onToggle: toggle, refuse: 'All of them are out on demo' }))
    await userEvent.click(screen.getByRole('checkbox'))
    expect(toggle).not.toHaveBeenCalled()
  })

  /** Never in a `title`: a reason nobody on a phone ever receives. */
  it('says why, on the row, in words', () => {
    render(one({ refuse: 'All of them are out on demo' }))
    expect(screen.getByText('All of them are out on demo')).toBeTruthy()
  })

  it('drops a note about a gap nobody can act on here', () => {
    render(one({ refuse: 'All of them are out on demo', note: 'No HSN yet.' }))
    expect(screen.queryByText('No HSN yet.')).toBeNull()
  })
})

describe('what it is called out loud', () => {
  it('is the title, the facts and the count', () => {
    render(one())
    expect(screen.getByRole('checkbox', { name: /FORKLIFT A819\. 25557543\. 3 free/ })).toBeTruthy()
  })

  /** A chevron is a promise of a page, and this row does not open one. */
  it('offers no way through to somewhere else', () => {
    const { container } = render(one())
    expect(container.querySelector('.chev')).toBeNull()
    expect(screen.queryAllByRole('link')).toEqual([])
  })
})

describe('the bar under the list', () => {
  /**
   * Present at zero as well as at three: the first press then changes a
   * sentence already on screen rather than conjuring a section below it.
   */
  it('is on screen before anything has been chosen', () => {
    render(
      <PickBar quiet lead="Nothing chosen yet">
        Press a row to add it.
      </PickBar>,
    )
    expect(screen.getByRole('status').textContent).toContain('Nothing chosen yet')
  })

  it('counts what has been chosen', () => {
    render(<PickBar lead="2 chosen">GELVIEW GO, GELIMAGER GO</PickBar>)
    expect(screen.getByRole('status').textContent).toContain('2 chosen')
  })
})

describe('an empty list', () => {
  it('says so rather than showing nothing', () => {
    render(<PickList empty="Nothing matches.">{[]}</PickList>)
    expect(screen.getByText('Nothing matches.')).toBeTruthy()
  })
})

/**
 * Naming a colleague or a consignee is one choice, consumed the moment it is
 * made: the list vanishes and a card takes its place. A checkbox there is a
 * control that lies twice — about what the press does, and about how much room
 * the row needs. Eight directory entries with a box each filled the screen and
 * pushed the rest of the form off the bottom.
 */
describe('a list where only one may be chosen', () => {
  it('is a listbox of options, not a column of checkboxes', () => {
    render(
      <PickList one empty="Nobody matches.">
        <Pick one chosen={false} onToggle={() => {}} name="Ebony Caffrey" title="Ebony Caffrey" facts="ebony@x" />
      </PickList>,
    )
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(screen.getByRole('option')).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('draws no box', () => {
    const { container } = render(
      <Pick one chosen={false} onToggle={() => {}} name="Ebony Caffrey" title="Ebony Caffrey" facts="ebony@x" />,
    )
    expect(container.querySelector('.box')).toBeNull()
  })
})
