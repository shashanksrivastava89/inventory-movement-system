/**
 * The arrival sheet, which all three screens now open.
 *
 * Jorja, after walking UAT: after "Confirm it arrived", always ask for the case
 * log number, as optional — on the four purposes Case Log India is told
 * about, and nowhere else. The desk's page recorded the arrival as today with
 * no sheet at all; this is the sheet it opens now.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SheetProvider } from '../../ui/Sheet'
import { ToastProvider } from '../../ui/Toast'
import { noon, useHolderSheets, type ArrivalAnswer } from './HolderSheets'

function Harness({ askCaseNumber, onDone }: { askCaseNumber: boolean; onDone: (value: ArrivalAnswer | null) => void }) {
  const holder = useHolderSheets()
  return (
    <button
      type="button"
      onClick={() => void holder.askArrival({ plugAndPlay: false, askCaseNumber }).then(onDone)}
    >
      It came
    </button>
  )
}

const app = (askCaseNumber: boolean, onDone: (value: ArrivalAnswer | null) => void) =>
  render(
    <ToastProvider>
      <SheetProvider>
        <Harness askCaseNumber={askCaseNumber} onDone={onDone} />
      </SheetProvider>
    </ToastProvider>,
  )

describe('confirming an arrival', () => {
  it('asks for the case log number, optional, where the purpose has one', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app(true, onDone)
    await user.click(screen.getByRole('button', { name: 'It came' }))
    await screen.findByRole('dialog')

    await user.type(screen.getByLabelText(/Case log number/), '  CL-2026-00481 ')
    await user.click(screen.getByRole('button', { name: 'Confirm the delivery' }))

    const today = new Date().toISOString().slice(0, 10)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ at: noon(today), serviceCaseNumber: 'CL-2026-00481' }))
  })

  it('goes without the number when there is none yet', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app(true, onDone)
    await user.click(screen.getByRole('button', { name: 'It came' }))
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'Confirm the delivery' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ at: expect.any(String) }))
  })

  it('takes the installation too, where the engineer has been (28-Sep)', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app(false, onDone)
    await user.click(screen.getByRole('button', { name: 'It came' }))
    await screen.findByRole('dialog')
    const today = new Date().toISOString().slice(0, 10)
    await user.type(screen.getByLabelText(/Installed on/), today)
    await user.click(screen.getByRole('button', { name: 'Confirm the delivery' }))
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ at: noon(today), installedOn: noon(today) }))
  })

  it('does not ask where Case Log India is never told', async () => {
    const user = userEvent.setup()
    app(false, vi.fn())
    await user.click(screen.getByRole('button', { name: 'It came' }))
    await screen.findByRole('dialog')
    expect(screen.getByLabelText('Delivered on')).toBeTruthy()
    expect(screen.queryByLabelText(/Case log number/)).toBeNull()
  })
})
