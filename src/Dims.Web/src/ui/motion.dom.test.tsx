/**
 * The truck, driving: which acts send it, where it leaves from, and that it tidies up after
 * itself -- and never drives for somebody who asked their system for stillness.
 */

import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { driveOff, FlightLayer, paceOf } from './motion'

/** jsdom has no Web Animations; this is just enough of one to finish on demand. */
type FakeRun = { finish: () => void; cancel: () => void; keyframes: Keyframe[] }
let runs: FakeRun[] = []

function stubAnimate() {
  runs = []
  const animate = function (this: Element, keyframes: Keyframe[]) {
    const listeners: Record<string, (() => void)[]> = {}
    const fire = (type: string) => (listeners[type] ?? []).slice().forEach((listener) => listener())
    const run = {
      keyframes,
      addEventListener: (type: string, listener: () => void) => {
        ;(listeners[type] ??= []).push(listener)
      },
      removeEventListener: (type: string, listener: () => void) => {
        listeners[type] = (listeners[type] ?? []).filter((one) => one !== listener)
      },
      finish: () => fire('finish'),
      cancel: () => fire('cancel'),
    }
    runs.push(run)
    return run
  }
  Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true, writable: true })
}

function stillness(asked: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: asked && query.includes('reduced-motion') }))
}

describe('which acts drive', () => {
  it('sends a box leaving, dashes a step forward, pulls in at the end of a trip', () => {
    expect(paceOf('DOCKET')).toBe('send')
    expect(paceOf('CONFIRM_DISPATCH')).toBe('send')
    expect(paceOf('RECORD_RETURN_DISPATCH')).toBe('send')
    expect(paceOf('RECORD_CARRIER_TOKEN')).toBe('dash')
    expect(paceOf('REQUEST_RETURN')).toBe('dash')
    expect(paceOf('CONFIRM_DELIVERY')).toBe('arrive')
    expect(paceOf('RECORD_GRN')).toBe('arrive')
  })

  it('leaves paperwork, and anything that takes something back, standing still', () => {
    for (const trigger of ['EWAY', 'RECORD_INSTALLATION', 'ADD_CASE_NUMBER', 'CANCEL', 'CLOSE', 'CHANGE_BOOKING']) {
      expect(paceOf(trigger), trigger).toBeNull()
    }
  })
})

describe('a flight', () => {
  beforeEach(() => {
    stubAnimate()
    stillness(false)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete (Element.prototype as { animate?: unknown }).animate
  })

  it('drives nowhere when there is no road to drive on', async () => {
    await driveOff('send')
    expect(document.querySelector('.fly')).toBeNull()
  })

  it('draws the branded truck, moving, leaves from the press, and clears the road when it is done', () => {
    render(<FlightLayer />)
    window.dispatchEvent(new MouseEvent('pointerdown', { clientX: 300, clientY: 400 }))
    act(() => {
      void driveOff('send')
    })
    const fly = document.querySelector('.flylayer .fly.fly-send')
    expect(fly).not.toBeNull()
    expect(fly?.querySelector('.dt.dt-light.dt-moving .dt-pill')).not.toBeNull()
    expect(document.querySelector('.flylayer')?.getAttribute('aria-hidden')).toBe('true')

    const flight = runs.at(-1)
    expect(String(flight?.keyframes[0]?.transform)).toContain('translate(300px, 400px)')
    act(() => flight?.finish())
    expect(document.querySelector('.fly')).toBeNull()
  })

  it('shrinks the thing being sent, settles when it has gone, and gives it back afterwards', async () => {
    render(<FlightLayer />)
    const card = document.createElement('div')
    document.body.appendChild(card)
    let settled = false
    act(() => {
      void driveOff('send', card).then(() => {
        settled = true
      })
    })
    const [shrink, truck] = [runs[0], runs.at(-1)]
    expect(shrink?.keyframes.at(-1)).toMatchObject({ opacity: 0 })
    await act(async () => shrink?.finish())
    expect(settled).toBe(true)

    const cancelled = vi.spyOn(shrink as FakeRun, 'cancel')
    act(() => truck?.finish())
    expect(cancelled).toHaveBeenCalled()
    card.remove()
  })

  it('stands still for somebody who asked for less movement', async () => {
    stillness(true)
    render(<FlightLayer />)
    await act(async () => driveOff('dash'))
    expect(document.querySelector('.fly')).toBeNull()
  })
})
