/**
 * The two cues, and the rule that keeps them apart.
 *
 * "Wherever we are mentioning Location it should precede with a location pin
 * icon — easy to spot where at any moment. A similar design language for
 * Status. These 2 visual cues are key for any logistic system."
 *
 * So the pair has a contract, and it is the kind that only a render can check:
 * a place carries a glyph and never a *tone*, a state carries a tone *and* a
 * glyph, and the two wear different shapes so neither is mistaken for the
 * other or for an ordinary chip. The pin's own colour is a third thing again —
 * an index of which city, stable everywhere, off the state palette. The asserts below are that contract. If
 * somebody gives `.where` a tone or drops the glyph off `.state`, this fails
 * rather than the screens quietly going back to a wall of middots.
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Ident, Status, Where } from './Cues'
import { Trip } from './Trip'

const glyphs = (element: HTMLElement) => element.querySelectorAll('svg').length

describe('a place', () => {
  it('is a pin and a name', () => {
    const { container } = render(<Where>Jodhpur</Where>)
    const where = container.querySelector('.where') as HTMLElement
    expect(where.textContent).toBe('at Jodhpur')
    expect(glyphs(where)).toBe(1)
  })

  /**
   * Tone means state in this app. A coloured place would say that Jodhpur was
   * a state of affairs, which is the confusion the pair exists to end.
   */
  it('never wears a tone', () => {
    const { container } = render(<Where>Jodhpur</Where>)
    const classes = (container.querySelector('.where') as HTMLElement).className
    for (const tone of ['green', 'blue', 'yellow', 'red', 'grey']) {
      expect(classes).not.toContain(tone)
    }
  })

  /*
   * "Wherever we show location, it is still confusing — there can be 3
   * possibilities: the material is AT the location, it is GOING TO the
   * location, or it is COMING FROM a location."
   *
   * So the place says which, twice over: in the word in front of the name and
   * in the colour on both the glyph and the name. A place that is simply where
   * the thing stands says neither, which is what leaves the two directions
   * legible.
   */
  it('says whether it is at, going to, or coming from', () => {
    const { container: at } = render(<Where>Hyderabad</Where>)
    expect((at.querySelector('.where') as HTMLElement).textContent).toBe('at Hyderabad')

    const { container: to } = render(<Where role="to">Jodhpur</Where>)
    expect((to.querySelector('.where') as HTMLElement).textContent).toBe('to Jodhpur')
    expect((to.querySelector('.where') as HTMLElement).className).toContain('to')

    const { container: from } = render(<Where role="from">Chennai</Where>)
    expect((from.querySelector('.where') as HTMLElement).textContent).toBe('from Chennai')
    expect((from.querySelector('.where') as HTMLElement).className).toContain('from')
  })

  /** Two directions and no more, so the pair stays learnable — at wears none. */
  it('has exactly two coloured directions', () => {
    const classOf = (node: HTMLElement) => node.className.split(' ')
    const { container: at } = render(<Where>Hyderabad</Where>)
    expect(classOf(at.querySelector('.where') as HTMLElement)).toEqual(['where'])
  })

  /** Inside an itinerary the FROM and TO labels say it, so the word would be twice. */
  it('drops the word where something above already says it', () => {
    const { container } = render(
      <Where role="to" bare>
        Jodhpur
      </Where>,
    )
    const where = container.querySelector('.where') as HTMLElement
    expect(where.textContent).toBe('Jodhpur')
    expect(where.className).toContain('to')
  })

  it('has a second, quieter voice for where it came from', () => {
    const { container } = render(<Where quiet>Chennai</Where>)
    expect((container.querySelector('.where') as HTMLElement).className).toContain('quiet')
  })
})

describe('a state', () => {
  it('is a colour, a glyph and the word', () => {
    const { container } = render(<Status tone="yellow">Review it</Status>)
    const state = container.querySelector('.state') as HTMLElement
    expect(state.className).toContain('yellow')
    expect(state.textContent).toBe('Review it')
    expect(glyphs(state)).toBe(1)
  })

  /**
   * The glyph is not optional, because the rule is that a state carries one —
   * and a rule with an optional argument is a suggestion. Every tone has a
   * default shape, so a caller cannot produce a bare coloured word.
   */
  it('draws a glyph even when the caller names none', () => {
    for (const tone of ['green', 'blue', 'yellow', 'red', 'grey'] as const) {
      const { container } = render(<Status tone={tone}>Something</Status>)
      expect(glyphs(container.querySelector('.state') as HTMLElement)).toBe(1)
    }
  })

  /** Given a place, the tone and the words come from the one table. */
  it('says what a place means without being told', () => {
    const { container } = render(<Status place="outbound" />)
    const state = container.querySelector('.state') as HTMLElement
    expect(state.textContent).toBe('On its way')
    expect(state.className).toContain('blue')
  })

  /** A rectangle, so it is never read as one more fact-carrying pill. */
  it('is not shaped like a tag', () => {
    const { container } = render(
      <>
        <Status tone="green">Back home</Status>
      </>,
    )
    expect(container.querySelector('.tag')).toBeNull()
    expect(container.querySelector('.state')).not.toBeNull()
  })
})

describe('a row identity', () => {
  it('leads with the place', () => {
    const { container } = render(
      <span>
        <Ident where="Bhatinda">Arjun Pike · 728BR77990</Ident>
      </span>,
    )
    expect(container.textContent).toBe('at Bhatinda · Arjun Pike · 728BR77990')
    expect(container.querySelector('.where')).not.toBeNull()
  })

  /**
   * Under way, the row says both ends. "To Jodhpur" on its own leaves out the
   * half a desk books a van against, and the two colours mean the words can
   * come off and an arrow can do the work.
   */
  it('draws both ends of a movement that is under way', () => {
    const { container } = render(
      <span>
        <Ident where="Jodhpur" role="to" from="Chennai">
          Arjun Pike
        </Ident>
      </span>,
    )
    expect(container.querySelector('.trip-sm')).not.toBeNull()
    expect(container.textContent).toBe('Chennai to Jodhpur · Arjun Pike')
    expect(container.querySelectorAll('.where')).toHaveLength(2)
  })

  /** Standing still, there is one place and it is where the thing is. */
  it('draws one end when nothing is moving', () => {
    const { container } = render(
      <span>
        <Ident where="Hyderabad" from="Chennai">
          Arjun Pike
        </Ident>
      </span>,
    )
    expect(container.querySelector('.trip-sm')).toBeNull()
    expect(container.textContent).toBe('at Hyderabad · Arjun Pike')
  })

  it('draws no pin where nothing is known about the place', () => {
    const { container } = render(
      <span>
        <Ident where={null}>Arjun Pike</Ident>
      </span>,
    )
    expect(container.textContent).toBe('Arjun Pike')
    expect(container.querySelector('.where')).toBeNull()
  })
})

describe('an itinerary', () => {
  const trip = (
    <Trip
      from={{ place: 'Chennai', name: 'Chennai demo room' }}
      to={{ place: 'Jodhpur', name: 'AIIMS Jodhpur' }}
      badge={<Status tone="yellow">Review it</Status>}
      note="air · 9 days with it"
      mode="AIR"
    />
  )

  it('names both ends, in the order they happen', () => {
    render(trip)
    const text = (screen.getByText('Chennai').closest('.trip') as HTMLElement).textContent ?? ''
    expect(text.indexOf('Chennai')).toBeLessThan(text.indexOf('Jodhpur'))
    expect(text).toContain('From')
    expect(text).toContain('To')
  })

  it('puts the state between them rather than beside the heading', () => {
    const { container } = render(trip)
    expect(container.querySelector('.tleg .state')?.textContent).toBe('Review it')
  })

  /** Both ends are places, so both ends get a pin. */
  it('pins both ends', () => {
    const { container } = render(trip)
    expect(container.querySelectorAll('.tend .where')).toHaveLength(2)
  })

  /*
   * The vehicle used to be flipped on a return leg, which was meant to say
   * "homeward" and instead contradicted the drawing it sat in: the line reads
   * left to right from FROM to TO, and a truck pointing left inside it asks
   * whether the thing is going back to where it started.
   */
  it('always points the vehicle at the destination', () => {
    const { container } = render(<Trip from={{ place: 'Jodhpur' }} to={{ place: 'Chennai' }} mode="ROAD" />)
    expect((container.querySelector('.trip') as HTMLElement).className).toBe('trip')
  })
})
