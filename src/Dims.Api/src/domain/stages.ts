/**
 * A leg as a ladder of dated stages, with the days between each pair.
 *
 * After approval there is no requestor-specific status left: what happens is
 * physical, and both roles read the same thing. The 20 August review asked for
 * days counted from picked-up, from delivered *and* from installed — not
 * because three clocks are wanted, but because plug-and-play instruments are
 * never installed and the 90-day promise has to run from something. Showing
 * every stage with the gap to the next one answers all three at once, and
 * replaces the status chip as the thing a person reads.
 *
 * The sequence is the business's own, from their case sheet:
 *
 *   Picked up → Delivered → [Work order logged] → Installed → De-installed
 *   → Picked up → Delivered → GRN
 *
 * That is two legs' worth. A forward leg carries the first five, a return leg
 * the last three, and a case laid end to end reads exactly as their sheet does.
 *
 * Pure (C-1). Dates in, ladder out.
 */

import { daysBetween, type LegAgeingBasis } from './clocks'

export interface Stage {
  readonly key: string
  /** The business's word for it, not the enum's. */
  readonly label: string
  readonly at: Date | null
  readonly reached: boolean
  /** Days from the previous reached stage. Null until this one is reached. */
  readonly daysFromPrevious: number | null
  /**
   * This rung's date is earlier than the one before it.
   *
   * `daysBetween` floors at zero, so an installation back-dated before the
   * delivery it followed rendered as "same day" — a data problem disguised as
   * an ordinary one. Somebody will back-date an installation; when they get it
   * wrong the screen should say so rather than smooth it over.
   */
  readonly outOfOrder: boolean
  /** Days since this stage, when it is the last one reached. */
  readonly daysSince: number | null
  /** True where the stage does not apply to every leg. */
  readonly optional: boolean
  /** The last stage reached — where the leg is sitting now. */
  readonly current: boolean
  /** The stage the category's allowance is counted from. */
  readonly clockStartsHere: boolean
  /** A number worth carrying on the rung: a challan, a case log, a GRN ref. */
  readonly note: string | null
}

export interface LadderInput {
  readonly direction: 'FORWARD' | 'RETURN'
  readonly ageingBasis: LegAgeingBasis
  /** True only where the category expects an installation call (category A). */
  readonly expectsInstallation: boolean

  readonly dispatchedAt: Date | null
  readonly deliveredAt: Date | null
  readonly caseLogRequestedAt: Date | null
  readonly serviceCaseNumber: string | null
  readonly workOrderNumber: string | null
  readonly installedAt: Date | null
  readonly deInstalledAt: Date | null
  readonly releasedAt: Date | null
  readonly grnRecordedAt: Date | null
  readonly grnEvidenceRef: string | null
  readonly challanNumber: string | null
}

export interface LegLadder {
  readonly stages: readonly Stage[]
  /**
   * Which date the category allowance is actually counting from, and why.
   *
   * Named rather than implied: an instrument counted from delivery because
   * nobody installed it is a different fact from one counted from installation,
   * and a screen that shows a number without saying which is inviting an
   * argument nobody can settle.
   */
  readonly clockFrom: { readonly stage: string; readonly at: Date | null; readonly because: string }
  /** How long it has sat at the stage it is at. */
  readonly daysAtCurrentStage: number | null
}

/**
 * Where the category allowance counts from, in practice.
 *
 * A category that counts from installation and never got one would otherwise
 * have a clock that never starts — which is precisely the instrument that goes
 * missing. "In some instruments there is plug and play… in that case we have to
 * consider from the delivered date" (54:37). So installation when there is one,
 * delivery when there is not, and the ladder says which.
 */
export function effectiveClockStart(input: {
  ageingBasis: LegAgeingBasis
  dispatchedAt: Date | null
  deliveredAt: Date | null
  installedAt: Date | null
}): { stage: string; at: Date | null; because: string } {
  if (input.ageingBasis !== 'INSTALLATION') {
    return {
      stage: 'PICKED_UP',
      at: input.dispatchedAt,
      because: 'this purpose counts from the day it left Chennai',
    }
  }

  if (input.installedAt) {
    return { stage: 'INSTALLED', at: input.installedAt, because: 'this purpose counts from installation' }
  }

  if (input.deliveredAt) {
    return {
      stage: 'DELIVERED',
      at: input.deliveredAt,
      because: 'this purpose counts from installation, and nothing has been installed — so it counts from delivery',
    }
  }

  return { stage: 'INSTALLED', at: null, because: 'this purpose counts from installation, which has not happened' }
}

export function legLadder(input: LadderInput, now: Date): LegLadder {
  const forward = input.direction === 'FORWARD'

  /**
   * The rungs. A forward leg ends at de-installation, because the instrument
   * then leaves on a leg of its own; a return leg ends at the GRN, which is
   * what stops the statutory clock.
   */
  const raw: { key: string; label: string; at: Date | null; optional: boolean; note: string | null }[] = forward
    ? [
        { key: 'PICKED_UP', label: 'Picked up', at: input.dispatchedAt, optional: false, note: input.challanNumber },
        { key: 'DELIVERED', label: 'Delivered', at: input.deliveredAt, optional: false, note: null },
        {
          key: 'CALL_LOGGED',
          label: 'Service call logged',
          at: input.caseLogRequestedAt,
          // Only Sales Evaluation needs one. "Mostly not there" for the rest.
          optional: !input.expectsInstallation,
          note: input.serviceCaseNumber,
        },
        {
          key: 'INSTALLED',
          label: 'Installed',
          at: input.installedAt,
          optional: !input.expectsInstallation,
          note: input.workOrderNumber,
        },
        { key: 'DE_INSTALLED', label: 'De-installed', at: input.deInstalledAt, optional: !input.expectsInstallation, note: null },
        { key: 'RELEASED', label: 'Free to move', at: input.releasedAt, optional: false, note: null },
      ]
    : [
        { key: 'PICKED_UP', label: 'Picked up', at: input.dispatchedAt, optional: false, note: input.challanNumber },
        { key: 'DELIVERED', label: 'Delivered', at: input.deliveredAt, optional: false, note: null },
        { key: 'GRN', label: 'Received at Chennai', at: input.grnRecordedAt, optional: false, note: input.grnEvidenceRef },
      ]

  const clockFrom = effectiveClockStart(input)

  /**
   * The last rung with a date on it. Not the last rung reached in order —
   * stages are sometimes recorded out of order (an installation date entered
   * after the de-installation call), and the honest answer to "where is it" is
   * the furthest point it has demonstrably got to.
   */
  let lastReachedIndex = -1
  raw.forEach((stage, index) => {
    if (stage.at) lastReachedIndex = index
  })

  let previousAt: Date | null = null

  const stages: Stage[] = raw.map((stage, index) => {
    const reached = !!stage.at
    const daysFromPrevious = reached && previousAt ? daysBetween(previousAt, stage.at!) : null
    const outOfOrder = reached && !!previousAt && stage.at!.getTime() < previousAt.getTime()
    if (reached) previousAt = stage.at

    return {
      key: stage.key,
      label: stage.label,
      at: stage.at,
      reached,
      daysFromPrevious,
      outOfOrder,
      daysSince: reached && index === lastReachedIndex ? daysBetween(stage.at!, now) : null,
      optional: stage.optional,
      current: index === lastReachedIndex,
      clockStartsHere: stage.key === clockFrom.stage && !!clockFrom.at,
      note: stage.note,
    }
  })

  return {
    stages,
    clockFrom,
    daysAtCurrentStage: stages[lastReachedIndex]?.daysSince ?? null,
  }
}
