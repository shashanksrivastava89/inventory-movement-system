import { describe, expect, it } from 'vitest'
import { isSealed, sentLine, noPreviewLine, previewOf } from './papers'

describe('what can be shown of a paper', () => {
  it('shows the picture formats a scan actually arrives in', () => {
    for (const name of ['scan.png', 'photo.JPG', 'a.jpeg', 'x.gif', 'y.webp', 'z.bmp', 'logo.svg']) {
      expect(previewOf(name)).toBe('image')
    }
  })

  it('shows a PDF, which is most of what the business signs', () => {
    expect(previewOf('fsr_deinstall.pdf')).toBe('pdf')
    expect(previewOf('FSR_DEINSTALL.PDF')).toBe('pdf')
  })

  it('refuses to pretend it can render a workbook or a mail', () => {
    for (const name of ['manifest.xlsx', 'old.xls', 'letter.docx', 'note.doc', 'thread.eml', 'thread.msg']) {
      expect(previewOf(name)).toBe('none')
    }
  })

  /*
   * "image (1).png" and "SSO-Blocked-access.png" are both real rows in the
   * seed: a name can carry spaces, brackets and hyphens, and a file can have
   * no extension at all.
   */
  it('reads the extension off a name that has other punctuation in it', () => {
    expect(previewOf('image (1).png')).toBe('image')
    expect(previewOf('SSO-Blocked-access.png')).toBe('image')
    expect(previewOf('report.final.v2.pdf')).toBe('pdf')
  })

  it('treats a name with no extension, and a dotfile, as unshowable', () => {
    expect(previewOf('scan')).toBe('none')
    expect(previewOf('.gitignore')).toBe('none')
  })

  it('names the format rather than saying only that it cannot be shown', () => {
    expect(noPreviewLine('manifest.xlsx')).toBe('A XLSX cannot be shown here.')
    expect(noPreviewLine('scan')).toBe('This cannot be shown here.')
  })
})

describe('what a paper card says about the envelope', () => {
  /**
   * The bug: Part B of the e-way bill was attached *after* the docket went and
   * the card said "Sent with the docket", because the label came off the
   * movement rather than off the paper.
   */
  it('does not claim a paper that was attached after the envelope went', () => {
    expect(sentLine({ sentInDocketAt: null, sentCertain: true }, true)).toBe('Attached after the docket went')
  })

  it('says so when the manifest names it', () => {
    expect(sentLine({ sentInDocketAt: '2026-09-20T09:00:00Z', sentCertain: true }, true)).toBe('Sent with the docket')
  })

  it('admits to guessing for a movement that predates the manifest', () => {
    expect(sentLine({ sentInDocketAt: '2026-09-20T09:00:00Z', sentCertain: false }, true)).toBe(
      'Probably went with the docket',
    )
  })

  it('says nothing at all before any docket has gone', () => {
    expect(sentLine({ sentInDocketAt: null, sentCertain: true }, false)).toBeNull()
  })

  /** A paper that left the building is part of a record, and records do not change. */
  it('seals only what actually went', () => {
    expect(isSealed({ sentInDocketAt: '2026-09-20T09:00:00Z', sentCertain: true })).toBe(true)
    expect(isSealed({ sentInDocketAt: null, sentCertain: true })).toBe(false)
  })
})
