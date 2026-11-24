/**
 * Changing a request after it was sent: what the form holds, and what a save
 * actually changes.
 *
 * Two people use it at two moments — the person it is for, answering a
 * send-back, and the FAS reviewer, correcting it while the review is theirs —
 * and both send only what moved. The reviewer's changes are kept as
 * corrections one row per field, so a form that sent everything would make
 * every correction look like it changed everything.
 */

import type { RequestEdit, RequestSummary } from '../api/client'

export interface RequestForm {
  readonly remarks: string
  readonly endUserLocation: string
  readonly demoDate: string
  readonly expectedReturnDate: string
  /** What changed, in the sender's words. Asked only when sending again. */
  readonly changeNote: string
}

/** A stored date as a date input holds it. */
const day = (iso: string | null | undefined): string => (iso ? iso.slice(0, 10) : '')

export function requestFormOf(request: RequestSummary): RequestForm {
  return {
    remarks: request.remarks ?? '',
    endUserLocation: request.endUserLocation ?? '',
    demoDate: day(request.plannedDemoDate),
    expectedReturnDate: day(request.plannedReturnDate),
    changeNote: '',
  }
}

/** Only what moved. An emptied box clears the field. */
export function requestEditOf(request: RequestSummary, form: RequestForm): RequestEdit {
  const edit: RequestEdit = {}
  const text = (value: string) => value.trim() || null
  if (text(form.remarks) !== (request.remarks ?? null)) edit.remarks = text(form.remarks)
  if (text(form.endUserLocation) !== (request.endUserLocation ?? null)) edit.endUserLocation = text(form.endUserLocation)
  if (form.demoDate !== day(request.plannedDemoDate)) edit.demoDate = form.demoDate || null
  if (form.expectedReturnDate !== day(request.plannedReturnDate)) edit.expectedReturnDate = form.expectedReturnDate || null
  return edit
}

/** Why sending again cannot happen yet, or null. */
export function sendAgainProblem(form: RequestForm | null): string | null {
  if (!form) return null
  return form.changeNote.trim() ? null : 'Say what you changed, so the people who see it again know.'
}
