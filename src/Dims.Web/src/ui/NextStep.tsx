/**
 * The one next step, with everything it is waiting on visible.
 *
 * The green button is the first thing that can be done. Anything that cannot
 * is shown too, greyed, with the server's sentence as text — not a tooltip,
 * which nobody on a phone can read, and not hidden, which leaves a person
 * wondering where the button went.
 */

import type { LegAction } from '../api/client'
import { deriveNextStep, STAY_WHY, verbFor, type Viewer } from '../domain/journey/nextStep'
import { Cta, LinkButton, PillButton } from './Cta'
import { Tag } from './Row'
import { EmptyState } from './Text'

export function NextStep({
  actions,
  viewer,
  onAct,
  busy,
  nothing,
  extra,
  instead,
}: {
  actions: readonly LegAction[]
  viewer: Viewer
  onAct: (action: LegAction) => void
  /** The trigger currently running. */
  busy?: string | null | undefined
  /** One sentence for when there is genuinely nothing to do. */
  nothing?: string | undefined
  /** A control this screen adds beside the alternatives. */
  extra?: React.ReactNode | undefined
  /**
   * A control that takes the primary's place.
   *
   * Some walls are not transitions — a missing paper, an unrecorded number —
   * so the button that clears one is not in the table. The screen passes it
   * here, and everything the table does say stays where it was.
   */
  instead?: React.ReactNode | undefined
}) {
  const plan = deriveNextStep(actions, viewer)

  /**
   * "Nothing to do here" has to be true when it is said.
   *
   * It used to be decided on the primary alone, which was safe while there was
   * always one. Now there is deliberately none where the only thing left is a
   * choice between peers, and none where all that remains is something to
   * record — so the sentence asks about everything the panel can show.
   */
  const hasSomething =
    plan.primary ||
    plan.alternatives.length ||
    plan.stay.length ||
    plan.blocked.length ||
    plan.destructive.length ||
    extra

  if (!instead && !hasSomething) {
    return <EmptyState>{nothing ?? 'Nothing to do here.'}</EmptyState>
  }

  return (
    <div>
      {instead ?? null}
      {!instead && plan.primary ? (
        <Cta
          reason={plan.primaryBlocked ? plan.primary.blockedReason : null}
          busy={busy === plan.primary.trigger}
          onClick={() => plan.primary && onAct(plan.primary)}
        >
          {verbFor(plan.primary)}
        </Cta>
      ) : null}

      {/* A recording that has become the next step still says why it matters,
          because the reason is the whole of what makes it worth doing now. */}
      {!instead && plan.primary?.kind === 'stay' && STAY_WHY[plan.primary.trigger] ? (
        <p className="why">{STAY_WHY[plan.primary.trigger]}</p>
      ) : null}

      {plan.alternatives.length || extra ? (
        <div className="chips mt-16">
          {plan.alternatives.map((action) => (
            <PillButton
              key={action.trigger}
              busy={busy === action.trigger}
              onClick={() => onAct(action)}
            >
              {verbFor(action)}
            </PillButton>
          ))}
          {extra}
        </div>
      ) : null}

      {/*
        * What to record about where it already is.
        *
        * Never the next step, so never the green button — but each one says in
        * a line why it is worth doing, because a requestor asked to "log the
        * installation call" with no explanation is being handed a piece of
        * internal process as a personal task.
        */}
      {plan.stay.length ? (
        <div className="meanwhile">
          <p className="sect">Meanwhile</p>
          {plan.stay.map((action) => (
            <div className="blocked" key={action.trigger}>
              <PillButton busy={busy === action.trigger} onClick={() => onAct(action)}>
                {verbFor(action)}
              </PillButton>
              {STAY_WHY[action.trigger] ? <span className="r">{STAY_WHY[action.trigger]}</span> : null}
            </div>
          ))}
        </div>
      ) : null}

      {(instead ? actions.filter((a) => a.blockedReason !== null && a.trigger !== 'CANCEL') : plan.blocked).map((action) => (
        <div className="blocked" key={action.trigger}>
          <PillButton disabled>{verbFor(action)}</PillButton>
          <span className="r">{action.blockedReason}</span>
        </div>
      ))}

      {plan.destructive.length ? (
        <div className="mt-18">
          {plan.destructive.map((action) => (
            <LinkButton key={action.trigger} quiet onClick={() => onAct(action)}>
              {verbFor(action)}
            </LinkButton>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** The chip a row carries: one thing, and the whole sentence behind it. */
export function OneThing({ chip }: { chip: { text: string; tone: 'green' | 'blue' | 'yellow' | 'red' | 'grey'; icon: Parameters<typeof Tag>[0]['icon']; title?: string | undefined } | null }) {
  if (!chip) return null
  return (
    <Tag tone={chip.tone} icon={chip.icon} title={chip.title}>
      {chip.text}
    </Tag>
  )
}
