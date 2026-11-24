/**
 * The two promises that measure a demo, written from the moment it started.
 *
 * One writer for both, and one place that decides what "started" means: the
 * installation for an instrument that needs one, the delivery for a
 * plug-and-play unit. The leg's own due date and the date the requestor is
 * shown are the same fact in two vocabularies, and they were only ever going
 * to stay in step if one function wrote both.
 *
 * Its own file because three things call it: recording an installation,
 * confirming the delivery of a unit nobody installs, and granting an
 * extension — which restates both promises from the same start with more days
 * on the allowance, rather than writing a date of its own.
 */

import type { Tx } from '../infrastructure/prisma.service'
import type { SettingsService } from '../infrastructure/settings.service'
import { returnByDate } from '../domain/slotting'

export interface DemoClockLeg {
  readonly legMaxDurationDays: number | null
  readonly demoRequestId: string | null
  readonly demoCase: { readonly statutoryDueDate: Date | null }
}

/**
 * Sets `legDueDate` on the caller's pending leg update, and writes the
 * requestor's return-by date on the booking.
 *
 * The leg column goes into `data` rather than being written here, so it lands
 * in the same UPDATE as whatever else the caller is recording.
 */
export async function startTheDemoClock(
  tx: Tx,
  settings: Pick<SettingsService, 'returnBufferDays'>,
  leg: DemoClockLeg,
  at: Date,
  data: Record<string, unknown>,
): Promise<void> {
  data.legDueDate = leg.legMaxDurationDays ? new Date(at.getTime() + leg.legMaxDurationDays * 86_400_000) : null

  /**
   * And the requestor's own date, in the only vocabulary their side of the
   * app has. Capped by the statutory wall less its buffer, because a category
   * allowance that would outlive the case is not a promise anybody can keep.
   */
  if (leg.demoRequestId) {
    const bufferDays = await settings.returnBufferDays()
    const promised = returnByDate({
      today: at,
      categoryDays: leg.legMaxDurationDays,
      caseDueDate: leg.demoCase.statutoryDueDate,
      bufferDays,
    })
    await tx.demoRequest.update({ where: { id: leg.demoRequestId }, data: { returnByDate: promised } })
  }
}

/**
 * The day the demo clock started, by the same rule its two callers use, or
 * null where nothing has started it: an installation, or the delivery of a
 * unit the asset register says nobody installs.
 */
export function demoClockStartedAt(leg: {
  readonly installedAt: Date | null
  readonly deliveredAt: Date | null
  readonly requiresInstallation: boolean | null
}): Date | null {
  if (leg.installedAt) return leg.installedAt
  return leg.requiresInstallation === false ? leg.deliveredAt : null
}
