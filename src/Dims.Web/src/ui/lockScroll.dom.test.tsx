/**
 * The page has to scroll again afterwards.
 *
 * Two layers can be open at once — a rail stop, and the paper it produced —
 * and the lock used to capture `body.style.overflow` on mount and put it back
 * on unmount. With one layer that is fine. With two it depends on the order
 * React cleans them up in:
 *
 *   open a stop    lock A captures ''        sets hidden
 *   open a paper   lock B captures 'hidden'  sets hidden
 *   both close     A restores ''  ...then B restores 'hidden'
 *
 * and the page never scrolls again, with nothing on screen to explain it. It
 * is the kind of fault nobody reports as a bug — they reload.
 */

import { render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { releaseScrollLock, useLockScroll } from './lockScroll'

function Layer({ on = true }: { on?: boolean }) {
  useLockScroll(on)
  return null
}

afterEach(() => {
  releaseScrollLock()
  document.body.style.overflow = ''
})

describe('holding the page still', () => {
  it('holds it while one thing is open', () => {
    const view = render(<Layer />)
    expect(document.body.style.overflow).toBe('hidden')
    view.unmount()
    expect(document.body.style.overflow).toBe('')
  })

  /** The bug, in the order that produced it. */
  it('lets go when two layers close together', () => {
    const view = render(
      <>
        <Layer />
        <Layer />
      </>,
    )
    expect(document.body.style.overflow).toBe('hidden')
    view.unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('keeps holding while the outer one is still open', () => {
    const outer = render(<Layer />)
    const inner = render(<Layer />)
    inner.unmount()
    expect(document.body.style.overflow).toBe('hidden')
    outer.unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('does nothing at all when it is not active', () => {
    render(<Layer on={false} />)
    expect(document.body.style.overflow).toBe('')
  })

  /** The valve, for a layer whose tree an error boundary threw away. */
  it('can be let go whatever is still counting', () => {
    render(
      <>
        <Layer />
        <Layer />
      </>,
    )
    releaseScrollLock()
    expect(document.body.style.overflow).toBe('')
  })
})
