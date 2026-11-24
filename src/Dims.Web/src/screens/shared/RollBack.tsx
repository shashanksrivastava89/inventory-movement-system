/**
 * Rolling a movement back from its rail, for the desk and IT.
 *
 * Every stop on a movement's rail opens a sheet already; for Sales Admin and
 * IT, an earlier stop's sheet offers "Roll back here", and the latest done
 * stop offers "Undo this" (back to the stage before it) — or either says, in
 * words, why it cannot. Pressing it lists everything that goes, one line each, before
 * anybody says yes, and asks why. The server decides all of it
 * (`GET /legs/:id/rollback`): the plan is asked for when a stop is opened, so
 * it is never older than the press, and a page of movements costs nothing
 * until somebody looks.
 *
 * Never on the requester's side of the app.
 */

import { loadRollback, rollBack } from '../../app/store/actions'
import type { RailNode } from '../../domain/journey/rail'
import { BigInput, Field, FORM, Icon, Rail, useForm, useSheet, useToast, type RailStop, type SheetCtl } from '../../ui'
import type { RailRollback } from '../../ui/Rail'

/** "On its way" is the same stage as "Picked up": one event, two stops. */
const SAME_STAGE: Readonly<Record<string, string>> = { transit: 'picked' }

export function useRollback(legId: string | null, allowed: boolean, onDone: () => void): RailRollback | undefined {
  const sheet = useSheet()
  const toast = useToast()
  if (!allowed || !legId) return undefined

  return {
    lookup: async (stopKey, latest) => {
      const plan = await loadRollback(legId)
      const key = SAME_STAGE[stopKey] ?? stopKey
      const here = plan.targets.find((one) => one.key === key) ?? null
      if (here || !latest) return { target: here, why: plan.why ?? null, undo: false }
      // The stop it stands at: undone by going back to the stage just before.
      return { target: plan.targets[plan.targets.length - 1] ?? null, why: plan.why ?? null, undo: true }
    },
    onRollBack: (target, undoing) => {
      void (async () => {
        const answer = await sheet.open<{ reason: string }>({
          eyebrow: undoing ? 'Undo' : 'Roll back',
          title: undoing
            ? `Undo ${undoing.toLowerCase()}? Back to ${target.label.toLowerCase()}.`
            : `Back to ${target.label.toLowerCase()}?`,
          sub: 'This is what goes. The papers stay, and the trail keeps what was recorded.',
          body: (ctl) => <LossesBody ctl={ctl} loses={target.loses} />,
          actions: [
            { label: 'Keep it as it is', value: null, tone: 'sec' },
            { label: 'Roll back', value: FORM, tone: 'dark' },
          ],
          validate: (value) => (value && value.reason.trim().length >= 6 ? null : 'Say why, in a sentence.'),
        })
        if (!answer) return
        try {
          await rollBack(legId, target.key, answer.reason.trim())
          toast.toast(`Rolled back to ${target.label.toLowerCase()}.`)
          onDone()
        } catch (error) {
          toast.showError(error)
        }
      })()
    },
  }
}

/** A movement's rail, with the rollback on its stops where the viewer may use it. */
export function RollbackRail({
  legId,
  allowed,
  onDone,
  nodes,
  eyebrow,
  detail,
}: {
  legId: string
  allowed: boolean
  onDone: () => void
  nodes: readonly RailNode[]
  eyebrow?: string | undefined
  detail?: ((node: RailNode) => RailStop | null) | undefined
}) {
  const rollback = useRollback(legId, allowed, onDone)
  return <Rail nodes={nodes} eyebrow={eyebrow} detail={detail} rollback={rollback} />
}

function LossesBody({ ctl, loses }: { ctl: SheetCtl<{ reason: string }>; loses: readonly string[] }) {
  const form = useForm<{ reason: string }>({ reason: '' }, [], ctl)
  return (
    <>
      <div className="walls">
        {loses.map((line) => (
          <div key={line} className="wall">
            <Icon name="bang" size={14} />
            <span>{line}</span>
          </div>
        ))}
      </div>
      <Field label="Why is it going back?">
        <BigInput
          value={form.values.reason}
          onChange={(reason) => form.set({ reason })}
          placeholder="What was recorded, and what was actually true"
        />
      </Field>
    </>
  )
}
