/**
 * The fields of a request that can be changed after it was sent, as a sheet
 * body.
 *
 * Shared by the two people who change one: the person it is for, answering a
 * send-back — who also says what changed — and the FAS reviewer, correcting
 * it while the review is theirs.
 */

import type { RequestSummary } from '../../api/client'
import { requestFormOf, type RequestForm } from '../../domain/request-edit'
import { Field, Input, useForm, type SheetCtl } from '../../ui'

export function RequestFieldsBody({
  ctl,
  request,
  askWhatChanged,
}: {
  ctl: SheetCtl<RequestForm>
  request: RequestSummary
  askWhatChanged: boolean
}) {
  const form = useForm<RequestForm>(requestFormOf(request), [], ctl)
  return (
    <>
      <Field label="Demo date" optional>
        <Input type="date" value={form.values.demoDate} onChange={(value) => form.set({ demoDate: value })} />
      </Field>
      <Field label="Expected back" optional>
        <Input
          type="date"
          value={form.values.expectedReturnDate}
          onChange={(value) => form.set({ expectedReturnDate: value })}
        />
      </Field>
      <Field label="Where it will be used" optional>
        <Input value={form.values.endUserLocation} onChange={(value) => form.set({ endUserLocation: value })} />
      </Field>
      <Field label="Remarks" optional>
        <Input multiline value={form.values.remarks} onChange={(value) => form.set({ remarks: value })} />
      </Field>
      {askWhatChanged ? (
        <Field label="What you changed">
          <Input
            multiline
            value={form.values.changeNote}
            placeholder="The people who see it again read this first."
            onChange={(value) => form.set({ changeNote: value })}
          />
        </Field>
      ) : null}
    </>
  )
}
