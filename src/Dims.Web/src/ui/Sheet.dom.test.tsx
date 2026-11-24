/**
 * What a sheet does with your typing, your keyboard and your focus.
 *
 * Every assertion here is a thing the walk did by accident and lost work to:
 * a click three centimetres outside a sheet that threw away a typed subject
 * line, an Enter that did nothing in a one-line form, and a Tab that walked
 * out of the sheet into a page hidden behind the backdrop.
 *
 * None of it can be seen outside a render loop, which is why it went unnoticed
 * through two rounds of domain tests.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FORM, SheetProvider, useSheet, type SheetCtl } from './Sheet'
import { Field, Input } from './Form'
import { useForm } from './useForm'

interface Answer {
  readonly note: string
}

/** A sheet with one text field, opened by a button — the commonest shape. */
function Harness({ onDone, sub }: { onDone?: ((value: Answer | null) => void) | undefined; sub?: string }) {
  const sheet = useSheet()
  const open = async () => {
    const value = await sheet.open<Answer>({
      eyebrow: 'Docket',
      title: 'What should it say?',
      ...(sub ? { sub } : {}),
      body: (ctl) => <NoteBody ctl={ctl} />,
      actions: [
        { label: 'Not now', value: null, tone: 'sec' },
        { label: 'Send it', value: FORM, tone: 'primary' },
      ],
    })
    onDone?.(value)
  }
  return (
    <button type="button" onClick={open}>
      Compose the docket
    </button>
  )
}

function NoteBody({ ctl }: { ctl: SheetCtl<Answer> }) {
  const form = useForm<Answer>({ note: '' }, [], ctl)
  return (
    <>
      <Field label="Subject">
        <Input value={form.values.note} onChange={(note) => form.set({ note })} />
      </Field>
      {/* What the pickup request's Compose does: the answers are kept somewhere now. */}
      <button type="button" onClick={() => ctl.saved()}>
        Keep what is typed
      </button>
    </>
  )
}

const app = (props: Parameters<typeof Harness>[0] = {}) =>
  render(
    <SheetProvider>
      <Harness {...props} />
    </SheetProvider>,
  )

const openIt = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Compose the docket' }))
  await screen.findByRole('dialog')
}

describe('a stray click on the backdrop', () => {
  /**
   * The bug, exactly as it happened: type into Subject, click outside, the
   * sheet closes and the text is gone with no way to get it back.
   */
  it('asks before throwing away something typed', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app({ onDone })
    await openIt(user)

    await user.type(screen.getByLabelText('Subject'), 'Consignment for AIIMS')
    await user.click(document.querySelector('.backdrop') as HTMLElement)

    expect(screen.getByText('You have typed something.')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('keeps the typing when the answer is to keep editing', async () => {
    const user = userEvent.setup()
    app()
    await openIt(user)

    await user.type(screen.getByLabelText('Subject'), 'Consignment')
    await user.click(document.querySelector('.backdrop') as HTMLElement)
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))

    expect(screen.getByLabelText('Subject')).toHaveValue('Consignment')
  })

  it('closes on discard, and says so to whoever opened it', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app({ onDone })
    await openIt(user)

    await user.type(screen.getByLabelText('Subject'), 'Consignment')
    await user.click(document.querySelector('.backdrop') as HTMLElement)
    await user.click(screen.getByRole('button', { name: 'Discard it' }))

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null))
  })

  /**
   * The guard only fires when there is something to lose. A sheet somebody
   * opened and read has to close on one click, or the guard becomes the thing
   * people complain about.
   */
  it('closes straight away when nothing has been typed', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app({ onDone })
    await openIt(user)

    await user.click(document.querySelector('.backdrop') as HTMLElement)

    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null))
    expect(screen.queryByText('You have typed something.')).not.toBeInTheDocument()
  })
})

describe('a sheet whose answers were kept', () => {
  /*
   * The pickup request composes a mail from what is typed and writes it to the
   * movement; closing it afterwards asked "You have typed something", which
   * read as the work being unfinished (28-Sep-2026).
   */
  it('closes without asking, and asks again once something changes after', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app({ onDone })
    await openIt(user)

    await user.type(screen.getByLabelText('Subject'), 'Consignment')
    await user.click(screen.getByRole('button', { name: 'Keep what is typed' }))
    await user.type(screen.getByLabelText('Subject'), ' for AIIMS')
    await user.click(document.querySelector('.backdrop') as HTMLElement)
    expect(screen.getByText('You have typed something.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))

    await user.click(screen.getByRole('button', { name: 'Keep what is typed' }))
    await user.click(document.querySelector('.backdrop') as HTMLElement)
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null))
  })
})

describe('Escape', () => {
  it('asks the same question a stray click does', async () => {
    const user = userEvent.setup()
    app()
    await openIt(user)

    await user.type(screen.getByLabelText('Subject'), 'Consignment')
    await user.keyboard('{Escape}')

    expect(screen.getByText('You have typed something.')).toBeInTheDocument()
  })

  it('closes an untouched sheet', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app({ onDone })
    await openIt(user)

    await user.keyboard('{Escape}')
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(null))
  })
})

describe('Enter', () => {
  /**
   * Enter submitted only in `askText`. In the one-line "Record the e-way bill
   * number" sheet — a single box and one verb — it did nothing, and the
   * automated walk sat there with the value typed and the focus in the input
   * wondering why nothing had happened.
   */
  it('presses the verb from inside a single-line field', async () => {
    const user = userEvent.setup()
    const onDone = vi.fn()
    app({ onDone })
    await openIt(user)

    await user.type(screen.getByLabelText('Subject'), '123456789012{Enter}')

    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ note: '123456789012' }))
  })
})

describe('the keyboard', () => {
  it('names the sheet by its own title and its consequence line', async () => {
    const user = userEvent.setup()
    app({ sub: 'It goes to the warehouse.' })
    await openIt(user)

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAccessibleName('What should it say?')
    expect(dialog).toHaveAccessibleDescription('It goes to the warehouse.')
  })

  it('starts in the field rather than on a button', async () => {
    const user = userEvent.setup()
    app()
    await openIt(user)

    expect(screen.getByLabelText('Subject')).toHaveFocus()
  })

  /**
   * Tab used to walk out of the sheet and into the page behind the backdrop,
   * where the focus ring cannot be seen. Four Tabs is more than the sheet has
   * controls, so this ends where it started.
   */
  it('keeps Tab inside the sheet', async () => {
    const user = userEvent.setup()
    app()
    await openIt(user)

    await user.tab()
    await user.tab()
    await user.tab()
    await user.tab()

    const dialog = screen.getByRole('dialog')
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('gives the keyboard back to whatever opened it', async () => {
    const user = userEvent.setup()
    app()
    const opener = screen.getByRole('button', { name: 'Compose the docket' })
    await openIt(user)
    await user.keyboard('{Escape}')

    await waitFor(() => expect(opener).toHaveFocus())
  })
})

describe('a label', () => {
  /**
   * `<label>` had no `htmlFor` and did not wrap its input, so clicking it did
   * nothing and every box in every sheet was unlabelled to a screen reader.
   * `getByLabelText` above is the proof; this is the click.
   */
  it('puts the cursor in its own field when clicked', async () => {
    const user = userEvent.setup()
    app()
    await openIt(user)

    await user.click(screen.getByRole('button', { name: 'Send it' }).parentElement as HTMLElement)
    expect(screen.getByLabelText('Subject')).not.toHaveFocus()

    await user.click(screen.getByText('Subject'))

    expect(screen.getByLabelText('Subject')).toHaveFocus()
  })
})
