/**
 * What can honestly be shown of a file, and what has to be said instead.
 *
 * The store keeps a content type, but the name is what a person is looking at
 * on the row, so the decision is made from the name: the two must agree, and
 * where they do not it is the name that has misled the reader.
 *
 * A spreadsheet has no honest preview in a browser. Saying so and offering the
 * download is one click; opening a blank panel and making somebody work out
 * why is several.
 */

export type Preview = 'image' | 'pdf' | 'page' | 'none'

const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']

function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
}

export function previewOf(fileName: string): Preview {
  const ext = extensionOf(fileName)
  if (IMAGES.includes(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  return 'none'
}

/** Said to somebody looking at a panel with no preview, so it names the format. */
export function noPreviewLine(fileName: string): string {
  const ext = extensionOf(fileName).toUpperCase()
  return ext ? `A ${ext} cannot be shown here.` : 'This cannot be shown here.'
}

// ---- what went in the envelope ----------------------------------------------

export interface SentPaper {
  readonly sentInDocketAt: string | null
  readonly sentCertain: boolean
}

/**
 * What a paper card says about the envelope, in one line.
 *
 * "Sent with the docket" used to be shown against every paper on the movement
 * the moment the docket went — so Part B of the e-way bill, attached
 * afterwards, wore a label saying it had been in it. A false statement in the
 * one place a person checks what an auditor will be given.
 *
 * It now comes off the paper. Three answers, and one of them admits to being
 * a guess: a movement whose docket went before the manifest existed knows only
 * that a paper uploaded afterwards cannot have been in it.
 */
export function sentLine(paper: SentPaper, docketHasGone: boolean): string | null {
  if (paper.sentInDocketAt) {
    return paper.sentCertain ? 'Sent with the docket' : 'Probably went with the docket'
  }
  return docketHasGone ? 'Attached after the docket went' : null
}

/** Whether this paper is part of a record that has already left the building. */
export function isSealed(paper: SentPaper): boolean {
  return Boolean(paper.sentInDocketAt)
}
