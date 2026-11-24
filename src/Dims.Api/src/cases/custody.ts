/**
 * Custody follows the box: every unit a movement carries moves with it.
 *
 * A booking can carry more than the unit its case is headed by. Its challan
 * draws a line for every unit held for it and approving it commits every one,
 * but each custody write after that named `demoCase.assetId` alone -- so the
 * second unit on a booking stood "being packed" at Chennai while the box was
 * on the road, at the customer and home again, and every count of the register
 * (`domain/register.ts`) counted it there (29-Sep-2026).
 *
 * So what a movement does to custody is written here, for all of its units at
 * once: the dispatch either way, the arrival, the GRN, a write-off and a
 * rollback. The holds a booking takes and gives back are the reservation
 * service's, unit by unit, as before.
 */

import type { Prisma } from '@prisma/client'
import type { Tx } from '../infrastructure/prisma.service'

/**
 * The units a movement carries, the case's own first where it is one of them.
 *
 * The lines of its challan, once it is drawn. Before that, the units its
 * booking holds, which is what the challan will draw -- a return waiting on
 * its papers has no lines yet and is already the box it will be. Only where it
 * has neither, the case's own unit, which is all a movement with no lines (the
 * seed's history) ever carried.
 *
 * Never the case's own unit on top of the lines: a booking that takes one unit
 * of a released pair from the field continues the pair's case without the
 * unit the case is named for, and moving that one with it put it on the road
 * while it stood in the first customer's lab.
 */
export async function unitsOnMovement(tx: Tx, legId: string): Promise<string[]> {
  const leg = await tx.movementLeg.findUniqueOrThrow({
    where: { id: legId },
    select: {
      demoCase: { select: { assetId: true } },
      lines: { orderBy: { lineNumber: 'asc' }, select: { assetId: true } },
      demoRequest: {
        select: { reservations: { where: { status: { in: ['ACTIVE', 'CONSUMED'] } }, select: { assetId: true } } },
      },
    },
  })
  const onLines = leg.lines.map((line) => line.assetId).filter((assetId): assetId is string => !!assetId)
  const carried = onLines.length ? onLines : (leg.demoRequest?.reservations ?? []).map((held) => held.assetId)
  if (!carried.length) return [leg.demoCase.assetId]
  // The case's own unit first, where it travels: the write-off names it first.
  const head = leg.demoCase.assetId
  return [...new Set(carried.includes(head) ? [head, ...carried] : carried)]
}

/** One custody change, written for every unit the movement carries. Says which units it wrote. */
export async function moveTheUnits(
  tx: Tx,
  legId: string,
  data: Prisma.AssetStatusUncheckedUpdateManyInput,
): Promise<string[]> {
  const assetIds = await unitsOnMovement(tx, legId)
  await tx.assetStatus.updateMany({ where: { assetId: { in: assetIds } }, data })
  return assetIds
}
