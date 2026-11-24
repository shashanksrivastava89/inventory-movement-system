/**
 * The truck: DIMS's mark parked, and what DIMS shows while it is doing something.
 *
 * Every write passes `client.ts`, which counts it, and the truck drives under the bar while
 * one has been going for longer than a glance (24-Sep-2026: "this style animation carries
 * throughout various actions -- submitting a request, Send docket, booking Pickup, every
 * stage final action click"). These hold the count to the writes a person waits on, and the
 * pill to the moments it should be seen.
 */

import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginWrite } from '../api/activity'
import { api } from '../api/client'
import { DimsTruck, TruckBusy } from './Truck'

describe('the truck, parked and moving', () => {
  it('carries the lockup and says who it is, unless words beside it already do', () => {
    const { container, rerender } = render(<DimsTruck />)
    expect(screen.getByRole('img', { name: 'Acme DIMS' })).toBeTruthy()
    expect(container.querySelector('.dt-pill')).toBeTruthy()
    rerender(<DimsTruck label="" />)
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('leaves the speed lines off when parked, where they read as a menu button', () => {
    const { container, rerender } = render(<DimsTruck label="" />)
    expect(container.querySelector('.dt-speed')).toBeNull()
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('70 0 490 150')
    rerender(<DimsTruck label="" moving />)
    expect(container.querySelectorAll('.dt-speed line')).toHaveLength(3)
    expect(container.querySelector('.dt-moving')).toBeTruthy()
  })
})

describe('DIMS at work', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('drives only once a write has taken longer than a glance, and stops when it ends', () => {
    render(<TruckBusy />)
    let end = () => {}
    act(() => {
      end = beginWrite()
    })
    expect(screen.queryByText('Working on it…')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(260)
    })
    expect(screen.getByRole('status').textContent).toContain('Working on it…')
    act(() => end())
    expect(screen.queryByText('Working on it…')).toBeNull()
  })

  it('never shows for a write that answers at once', () => {
    render(<TruckBusy />)
    act(() => {
      const end = beginWrite()
      vi.advanceTimersByTime(100)
      end()
      vi.advanceTimersByTime(400)
    })
    expect(screen.queryByText('Working on it…')).toBeNull()
  })

  it('counts an ending once, so a second write in flight still shows', () => {
    render(<TruckBusy />)
    let second = () => {}
    act(() => {
      const first = beginWrite()
      second = beginWrite()
      first()
      first()
    })
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(screen.getByText('Working on it…')).toBeTruthy()
    act(() => second())
    expect(screen.queryByText('Working on it…')).toBeNull()
  })
})

describe('what counts as a write', () => {
  const pending: Array<(response: Response) => void> = []
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve))),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    pending.length = 0
  })

  const answerAll = async () => {
    for (const resolve of pending.splice(0)) resolve(new Response('{}', { status: 200 }))
    await vi.runAllTimersAsync()
  }

  it('drives for a docket being sent, and not for a read or a preview', async () => {
    render(<TruckBusy />)
    await act(async () => {
      void api.get('/cases')
      void api.post('/legs/leg-1/docket/preview', {})
    })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect(screen.queryByText('Working on it…')).toBeNull()

    await act(async () => {
      void api.post('/legs/leg-1/docket', {})
    })
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect(screen.getByText('Working on it…')).toBeTruthy()

    await act(answerAll)
    expect(screen.queryByText('Working on it…')).toBeNull()
  })
})
