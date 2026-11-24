/**
 * What a copy puts on the clipboard.
 *
 * The HTML is the part nobody can see land — it goes to Outlook, not to the
 * page — so this is where it is checked: both flavours, in one write, from
 * the words shown or from the words composed again.
 */

import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CopyMail } from './CopyMail'
import { ToastProvider } from './Toast'

class FakeItem {
  constructor(readonly parts: Record<string, Promise<Blob>>) {}
}

const written: FakeItem[][] = []
const texts: string[] = []

beforeEach(() => {
  written.length = 0
  texts.length = 0
  vi.stubGlobal('ClipboardItem', FakeItem)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: vi.fn(async (items: FakeItem[]) => {
        written.push(items)
      }),
      writeText: vi.fn(async (text: string) => {
        texts.push(text)
      }),
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** What one flavour holds. Through a reader, because jsdom's Blob has no `text()`. */
const flavour = async (item: FakeItem, type: string) => {
  const blob = (await item.parts[type])!
  return new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })
}

describe('copying a mail for Outlook', () => {
  it('writes the message as HTML and as plain text, together', async () => {
    render(
      <ToastProvider>
        <CopyMail to={['a@example.com']} subject="Papers" body={'Hello,\nOpen [it](https://dims.example/d).'} />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Copy the message' }))
    await waitFor(() => expect(written).toHaveLength(1))
    const item = written[0]![0]!
    expect(await flavour(item, 'text/html')).toContain('Hello,<br>Open <a href="https://dims.example/d"')
    expect(await flavour(item, 'text/plain')).toBe('Hello,\nOpen it (https://dims.example/d).')
  })

  it('copies To and the subject on their own, each as its box takes it', async () => {
    render(
      <ToastProvider>
        <CopyMail to={['a@example.com', 'murugan@carrier.example']} subject="Papers" body="Hello" />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Copy the To line' }))
    await userEvent.click(screen.getByRole('button', { name: 'Copy the subject' }))
    await waitFor(() => expect(texts).toEqual(['a@example.com; murugan@carrier.example', 'Papers']))
  })

  it('copies what the server would send now, where the words have changed since', async () => {
    const fresh = vi.fn(async () => ({ subject: 'Chase', body: 'Hello\n\nThe line somebody added' }))
    render(
      <ToastProvider>
        <CopyMail subject="Chase" body="Hello" fresh={fresh} />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Copy the message' }))
    await waitFor(() => expect(written).toHaveLength(1))
    expect(fresh).toHaveBeenCalledOnce()
    expect(await flavour(written[0]![0]!, 'text/plain')).toContain('The line somebody added')
  })

  it('falls back to the words alone where the browser has no rich clipboard', async () => {
    vi.stubGlobal('ClipboardItem', undefined)
    render(
      <ToastProvider>
        <CopyMail subject="Papers" body="Hello" compact />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Copy the message' }))
    await waitFor(() => expect(texts).toEqual(['Hello']))
    expect(written).toHaveLength(0)
  })
})
