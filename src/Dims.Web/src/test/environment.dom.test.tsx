/**
 * Proves the jsdom half of the suite is actually wired up.
 *
 * Without this, a DOM test added later that silently ran under Node would fail
 * with "document is not defined" and read as a broken test rather than a
 * broken config. This one fails the same way, but it says what it is.
 */

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

describe('the jsdom environment', () => {
  it('renders a component and finds it by its accessible name', () => {
    render(<button type="button">Send the docket</button>)
    expect(screen.getByRole('button', { name: 'Send the docket' })).toBeInTheDocument()
  })

  it('has jest-dom matchers, which the Node half does not need', () => {
    render(<input aria-label="Waybill number" defaultValue="123" />)
    expect(screen.getByLabelText('Waybill number')).toHaveValue('123')
  })
})
