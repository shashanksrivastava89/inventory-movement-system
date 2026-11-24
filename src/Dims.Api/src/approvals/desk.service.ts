/**
 * The desk's review, as a service of its own.
 *
 * Sales Admin's one human gate before the manager: the award, the rates
 * checked against MM03, the papers read, and the routing that follows in the
 * same act. It lived inside the requests service, which was fine while submit
 * was the only thing that ever ran it on its own. Under the approval matrix a
 * FAS reviewer's pass can bring a request to the desk, and when the desk raised
 * it and nothing changed, the desk's checks run then — so the review has to be
 * reachable from the approval steps without the two services reaching into
 * each other.
 */

import { Injectable } from '@nestjs/common'
import { DomainError, NotFoundError } from '../common/domain-error'
import { actsFor, type CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { OriginService } from '../infrastructure/origin.service'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { ReservationService } from '../inventory/reservation.service'
import { CasesService } from '../cases/cases.service'
import { unitsOnMovement } from '../cases/custody'
import { standsAtCustomer, travelsWithSentence } from '../domain/availability'
import { applyLegTransition } from '../domain/leg-state-machine'
import { resolveValuation } from '../domain/valuation'
import { ApprovalsService } from './approvals.service'
import { unitLabel } from '../domain/unit-label'

@Injectable()
export class DeskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly origin: OriginService,
    private readonly notifications: NotificationsService,
    private readonly reservations: ReservationService,
    private readonly approvals: ApprovalsService,
    private readonly cases: CasesService,
  ) {}

  /**
   * Where each of these units would be collected from, and a refusal when that
   * is more than one place.
   *
   * A booking is one pickup: one waybill, one docket, one person standing next
   * to one box. Two units in different cities is two of all of those, and the
   * request form has room for exactly one of each — so rather than let it
   * through and discover the problem at the dispatch desk, it is refused here
   * with both places named and the way out spelled out.
   *
   * Checked at submit, and again at review, because a reviewer can swap the
   * bound unit for another serial and that swap can move the pickup.
   */
  async onePickupPointOrRefuse(tx: Tx, assetIds: readonly string[]): Promise<void> {
    if (assetIds.length < 2) return

    const home = await this.origin.originWarehouse(tx)
    const rows = await tx.assetStatus.findMany({
      where: { assetId: { in: [...assetIds] } },
      select: {
        assetId: true,
        currentLocation: { select: { id: true, name: true, city: true } },
        currentLeg: {
          select: {
            status: true,
            shipToAddressId: true,
            shipToAddress: { select: { name: true, city: true } },
          },
        },
        // A return already drawn does not move the box; the unit is still at
        // the customer, and that is where it would be collected from.
        currentCase: {
          select: {
            legs: {
              where: { direction: 'RETURN', status: { notIn: ['CANCELLED', 'REJECTED'] } },
              orderBy: { legSequence: 'desc' },
              take: 1,
              select: { status: true },
            },
          },
        },
      },
    })

    const places = new Map<string, string>()
    for (const row of rows) {
      const inField =
        !!row.currentLeg?.shipToAddress &&
        standsAtCustomer(row.currentLeg.status, row.currentCase?.legs[0]?.status)
      const key = inField
        ? `site:${row.currentLeg!.shipToAddressId}`
        : `loc:${row.currentLocation?.id ?? home.id}`
      const label = inField
        ? `${row.currentLeg!.shipToAddress!.name}, ${row.currentLeg!.shipToAddress!.city}`
        : `${row.currentLocation?.name ?? home.name}, ${row.currentLocation?.city ?? home.city}`
      places.set(key, label)
    }

    if (places.size > 1) {
      const [first, second] = [...places.values()]
      throw new DomainError(
        'ONE_PICKUP_LOCATION',
        `One request, one pickup point. These units stand at ${first} and at ${second} — keep the ones from a single place and raise a second request for the rest. Your details copy across.`,
        { places: [...places.values()] },
      )
    }
  }

  /**
   * A unit taken from the field takes every unit its movement carries, or the
   * booking is refused, naming the rest.
   *
   * A released booking of two units is one box at one customer. Another
   * booking taking one of them on would hand the movement on and leave the
   * rest standing on a movement nothing can send home any more (29-Sep-2026,
   * Shashank: refuse the pick; the desk sends the pair on together, and an
   * onward booking carries every unit). Checked beside the pickup point: at
   * submit, and again at review, where a swap can pick a unit up from the field.
   */
  async wholeMovementOrRefuse(tx: Tx, assetIds: readonly string[]): Promise<void> {
    if (!assetIds.length) return
    const asked = new Set(assetIds)
    const rows = await tx.assetStatus.findMany({
      where: { assetId: { in: [...assetIds] } },
      select: {
        assetId: true,
        currentLegId: true,
        currentLeg: { select: { status: true } },
        currentCase: {
          select: {
            caseRef: true,
            legs: {
              where: { direction: 'RETURN', status: { notIn: ['CANCELLED', 'REJECTED'] } },
              orderBy: { legSequence: 'desc' },
              take: 1,
              select: { status: true },
            },
          },
        },
      },
    })

    for (const row of rows) {
      if (!row.currentLegId || !standsAtCustomer(row.currentLeg?.status, row.currentCase?.legs[0]?.status)) continue
      const rest = (await unitsOnMovement(tx, row.currentLegId)).filter((assetId) => !asked.has(assetId))
      if (!rest.length) continue

      const named = await tx.demoAsset.findMany({
        where: { id: { in: [row.assetId, ...rest] } },
        select: { id: true, serialNumber: true, assetNumber: true, unitNumber: true },
      })
      const label = (assetId: string) => unitLabel(named.find((one) => one.id === assetId)!)
      throw new DomainError(
        'TRAVELS_WITH_OTHERS',
        travelsWithSentence(rest.map(label), row.currentCase?.caseRef ?? null, label(row.assetId)),
        { assetId: row.assetId, travelsWith: rest },
      )
    }
  }

  /**
   * The review: Sales Admin's one human gate before approval.
   *
   * Passing a review is the award — the booking's soft claims become the
   * exclusive holds, competitors' claims on the same units are struck, the
   * rates the reviewer checked against MM03 are written down, and the whole
   * thing routes for approval in the same transaction. Nothing rests at
   * VALIDATED except on failure. Rejecting frees every claim and demands a
   * reason, exactly as an approver's rejection does.
   */
  async review(
    demoRequestId: string,
    input: {
      decision: 'PASS' | 'REJECT'
      reason?: string | undefined
      validatedDocumentIds: string[]
      swaps?: { lineId: string; assetId: string }[] | undefined
      rates?: { lineId: string; hsnCode: string; gstRate: number; reason?: string | undefined }[] | undefined
      pickup?:
        | {
            boxCount?: number | undefined
            approxWeightKg?: number | undefined
            dispatchMode?: 'AIR' | 'ROAD' | undefined
            pickupContactName?: string | undefined
            pickupContactPhone?: string | undefined
            pickupContactEmail?: string | undefined
          }
        | undefined
    },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      /**
       * The desk's answers for the pickup form, written whatever the decision.
       * A passed booking carries them onto the leg at approval; a rejected one
       * keeps them harmlessly. Only what was sent is written.
       */
      if (input.pickup) {
        const given = input.pickup
        await tx.demoRequest.update({
          where: { id: demoRequestId },
          data: {
            ...(given.boxCount !== undefined ? { boxCount: given.boxCount } : {}),
            ...(given.approxWeightKg !== undefined ? { approxWeightKg: given.approxWeightKg } : {}),
            ...(given.dispatchMode !== undefined ? { dispatchMode: given.dispatchMode } : {}),
            ...(given.pickupContactName !== undefined ? { pickupContactName: given.pickupContactName.trim() || null } : {}),
            ...(given.pickupContactPhone !== undefined ? { pickupContactPhone: given.pickupContactPhone.trim() || null } : {}),
            ...(given.pickupContactEmail !== undefined
              ? { pickupContactEmail: given.pickupContactEmail.trim().toLowerCase() || null }
              : {}),
          },
        })
      }

      const request = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        select: { id: true, status: true, requestRef: true, routingMode: true, currentRound: true },
      })
      if (!request) throw new NotFoundError('That request')
      if (request.status !== 'SUBMITTED') {
        throw new DomainError('WRONG_STATE', `This request is ${request.status.toLowerCase()}, not awaiting review.`)
      }

      // Under the matrix the desk's check is a step of the round, and it is
      // closed by the decision taken here — on the condition that it is open.
      if (request.routingMode === 'MATRIX') {
        await this.closeDeskStep(tx, request, input.decision, input.reason, actor)
      }

      if (input.decision === 'REJECT') {
        applyLegTransition('SUBMITTED', 'REJECT', {
          rejectionReasonProvided: !!input.reason?.trim(),
        })
        const updated = await tx.demoRequest.update({ where: { id: demoRequestId }, data: { status: 'REJECTED' } })
        await this.reservations.release(tx, demoRequestId, `Declined at review: ${input.reason ?? 'no reason given'}`)
        await this.audit.record(tx, {
          entityType: 'DemoRequest',
          entityId: demoRequestId,
          action: 'REQUEST_REJECTED',
          actor,
          detail: { at: 'review', reason: input.reason ?? null },
        })
        return { request: updated, routed: false as const }
      }

      return this.passReview(tx, demoRequestId, input, actor)
    })
  }

  /**
   * The desk's step of a matrix-routed round, decided by a person at the desk.
   *
   * Two refusals the chain's shape cannot rule out once User Management can
   * change a pool: somebody who cross-checked this round, and somebody who
   * approves it as its manager. Either would be one person signing twice —
   * and the second would leave the manager's step with nobody to decide it.
   */
  private async closeDeskStep(
    tx: Tx,
    request: { id: string; currentRound: number },
    decision: 'PASS' | 'REJECT',
    reason: string | undefined,
    actor: CurrentUser,
  ): Promise<void> {
    const steps = await tx.approvalTask.findMany({
      where: { demoRequestId: request.id, round: request.currentRound },
      include: { candidates: { select: { userId: true } }, decisions: { select: { decidedByUserId: true } } },
    })
    const desk = steps.find((step) => step.level === 'DESK')
    if (!desk || desk.status !== 'PENDING') {
      throw new DomainError('WRONG_STATE', 'This request is not waiting on the desk.')
    }
    if (steps.some((step) => step.level === 'REVIEW' && step.decisions.some((d) => d.decidedByUserId === actor.id))) {
      throw new DomainError('NOT_TWICE', 'You cross-checked this round, so the desk’s check is somebody else’s.')
    }
    if (steps.some((step) => step.level === 'APPROVE' && step.candidates.some((c) => actsFor(actor, c.userId)))) {
      throw new DomainError('NOT_TWICE', 'You approve this request as its manager, so the desk’s check is somebody else’s.')
    }
    const closed = await tx.approvalTask.updateMany({
      where: { id: desk.id, status: 'PENDING' },
      data: { status: decision === 'PASS' ? 'PASSED' : 'REJECTED' },
    })
    if (closed.count === 0) throw new DomainError('WRONG_STATE', 'This request is not waiting on the desk.')
    await tx.approvalDecision.create({
      data: { approvalTaskId: desk.id, decision, reason: reason ?? null, channel: 'APP', decidedByUserId: actor.id },
    })
    if (decision === 'REJECT') {
      // Declined at the desk: the manager's step is never reached.
      await tx.approvalTask.updateMany({
        where: { demoRequestId: request.id, round: request.currentRound, status: 'WAITING' },
        data: { status: 'CANCELLED' },
      })
    }
  }

  /**
   * The pass path, shared by the review endpoint and the skip-review that a
   * Sales Admin's own submit runs. Must be called inside a transaction.
   */
  async passReview(
    tx: Tx,
    demoRequestId: string,
    input: {
      validatedDocumentIds: string[]
      swaps?: { lineId: string; assetId: string }[] | undefined
      rates?: { lineId: string; hsnCode: string; gstRate: number; reason?: string | undefined }[] | undefined
    },
    actor: CurrentUser,
  ) {
    const request = await tx.demoRequest.findUnique({
      where: { id: demoRequestId },
      include: {
        lines: { include: { product: true } },
        attachments: { where: { isDeleted: false } },
      },
    })
    if (!request) throw new NotFoundError('That request')

    /**
     * Swaps first: the reviewer picking a different serial from the lot —
     * or picking one at all, for a line the booking left unbound. The old
     * claim is let go; the award loop below takes the new unit directly.
     */
    for (const swap of input.swaps ?? []) {
      const line = request.lines.find((l) => l.id === swap.lineId)
      if (!line) throw new NotFoundError('That line')
      if (line.struckAt) throw new DomainError('LINE_STRUCK', 'That line already lost its unit; strike stands.')

      const asset = await tx.demoAsset.findUnique({ where: { id: swap.assetId }, select: { productId: true, isActive: true } })
      if (!asset?.isActive) throw new NotFoundError('That unit')
      if (asset.productId !== line.productId) {
        throw new DomainError('SLOT_WRONG_PRODUCT', 'That unit is not the product on this line.')
      }

      if (line.preferredAssetId && line.preferredAssetId !== swap.assetId) {
        await tx.reservation.updateMany({
          where: { demoRequestId, assetId: line.preferredAssetId, status: { in: ['REQUESTED', 'ACTIVE'] } },
          data: { status: 'RELEASED', releaseReason: 'Swapped at review', releasedAt: new Date() },
        })
      }
      await tx.demoRequestLine.update({ where: { id: line.id }, data: { preferredAssetId: swap.assetId } })
      line.preferredAssetId = swap.assetId
    }

    const surviving = request.lines.filter((l) => !l.struckAt)
    if (!surviving.length) {
      throw new DomainError(
        'EVERY_LINE_STRUCK',
        'Every line on this booking lost its unit to another request. Swap in different units, or decline it.',
      )
    }
    const unbound = surviving.filter((l) => !l.preferredAssetId)
    if (unbound.length) {
      throw new DomainError(
        'NO_UNIT_ON_LINE',
        `Pick a unit for ${unbound.map((l) => l.product.catalogueNumber).join(', ')} before passing this.`,
        { lineIds: unbound.map((l) => l.id) },
      )
    }

    /**
     * Re-checked after the swaps, not only at submit.
     *
     * Swapping in a different serial is exactly the move that can split a
     * booking across two pickup points — the reviewer is choosing between units
     * without necessarily noticing where each one stands.
     */
    await this.onePickupPointOrRefuse(
      tx,
      surviving.map((l) => l.preferredAssetId!),
    )
    // Before the award, and before a pending return is cancelled for a unit taken from where it stands.
    await this.wholeMovementOrRefuse(
      tx,
      surviving.map((l) => l.preferredAssetId!),
    )

    /** The reviewer's rates, written down before the readiness check reads them. */
    for (const rate of input.rates ?? []) {
      const line = request.lines.find((l) => l.id === rate.lineId)
      if (!line) throw new NotFoundError('That line')
      await tx.demoRequestLine.update({
        where: { id: line.id },
        data: {
          reviewedHsnCode: rate.hsnCode,
          reviewedGstRate: rate.gstRate,
          reviewedRateReason: rate.reason ?? null,
          reviewedByUserId: actor.id,
          reviewedAt: new Date(),
        },
      })
    }

    // Valuation, refused now rather than at the challan: an asset with no book
    // value and no Finance substitute cannot be put on a challan at any price.
    const boundAssets = await tx.demoAsset.findMany({
      where: { id: { in: surviving.map((l) => l.preferredAssetId!) } },
    })
    const valuationProblems: string[] = []
    for (const asset of boundAssets) {
      try {
        resolveValuation({
          netBookValue: asset.netBookValue.toString(),
          valueForMovement:
            asset.valueForMovement?.toString() ?? null,
        })
      } catch (error) {
        valuationProblems.push(`${unitLabel(asset)}: ${(error as Error).message}`)
      }
    }

    // Every paper on file has to have been read — and none is not a failure.
    const unread = request.attachments.filter((a) => !input.validatedDocumentIds.includes(a.id))

    applyLegTransition('SUBMITTED', 'VALIDATE_AND_RESERVE', {
      documentsValidated: unread.length === 0,
      assetReserved: true, // the award below is what actually decides it
      valuationResolved: valuationProblems.length === 0,
    })

    /**
     * The award. A soft claim this booking already holds is promoted; a
     * swapped-in unit is reserved outright. Either way the ACTIVE-only unique
     * index arbitrates, and two reviewers passing competing bookings at once
     * lose exactly like two admins racing a fresh reserve.
     */
    /**
     * A unit whose return was already raised, taken from where it stands.
     *
     * The box has not moved: it is at a customer, papers drawn, waiting on a
     * carrier. Another booking in that city is a better use of it than a trip
     * to Chennai and back, and the business explicitly wants it offered. So the
     * pending return is cancelled — its challan number burnt and its document
     * kept, the established rule — and the holder is put back where they were,
     * which is what lets this request adopt the case and carry on from there.
     *
     * The cut-off is a booked pickup. Paper is reversible; a van with a date on
     * it is somebody else's morning.
     */
    for (const line of surviving) {
      const custody = await tx.assetStatus.findUnique({
        where: { assetId: line.preferredAssetId! },
        select: { currentCaseId: true, currentLeg: { select: { status: true } } },
      })
      if (custody?.currentLeg?.status !== 'RETURN_LEG_RAISED' || !custody.currentCaseId) continue

      const pending = await tx.movementLeg.findFirst({
        where: {
          demoCaseId: custody.currentCaseId,
          direction: 'RETURN',
          status: { notIn: ['CANCELLED', 'REJECTED', 'GRN_RECORDED'] },
        },
        orderBy: { legSequence: 'desc' },
      })
      if (!pending) continue

      if (!['RETURN_REQUESTED', 'CHALLAN_GENERATED'].includes(pending.status) || pending.ewayBillNumber) {
        throw new DomainError(
          'PENDING_RETURN_TOO_FAR',
          'That unit is already booked onto a carrier for its trip home. Let it come back, or pick another unit.',
          { legId: pending.id, status: pending.status },
        )
      }

      await this.cases.cancelLegInTx(
        tx,
        pending.id,
        {
          reasonCode: 'SUPERSEDED_BY_REQUEST',
          note: `${request.requestRef} takes the instrument from where it stands.`,
          // Nothing external to unwind: no pickup was booked and no e-way bill
          // raised — both are refused above.
          externalCancellationsDone: true,
        },
        actor,
      )
    }

    const onward = request.isOnwardLeg && request.demoCaseId ? { onwardOnCaseId: request.demoCaseId } : {}
    const softHolds = await tx.reservation.findMany({
      where: { demoRequestId, status: 'REQUESTED' },
      select: { id: true, assetId: true },
    })
    const softByAsset = new Map(softHolds.map((s) => [s.assetId, s.id]))

    const holds = []
    for (const line of surviving) {
      const assetId = line.preferredAssetId!
      const already = await tx.reservation.findFirst({
        where: { demoRequestId, assetId, status: { in: ['ACTIVE', 'CONSUMED'] } },
        select: { id: true },
      })
      if (already) continue // a re-run after a partial failure elsewhere
      const softId = softByAsset.get(assetId)
      holds.push(
        softId
          ? await this.reservations.promote(tx, softId, onward)
          : await this.reservations.reserve(tx, {
              assetId,
              demoRequestId,
              reservedByUserId: actor.id,
              holdHours: null,
              ...onward,
            }),
      )
    }

    const caseIds = [...new Set(holds.map((h) => h.continuesCaseId).filter(Boolean))]
    if (caseIds.length > 1) {
      throw new DomainError(
        'UNITS_FROM_DIFFERENT_CASES',
        'Those units are out on different cases, so they cannot move on one request. Raise one request per case.',
        { caseIds },
      )
    }
    const continuesCaseId = caseIds[0] ?? null

    /**
     * A unit picked up from the field continues its own case. The request is
     * adopted into it so the statutory clock carries forward — opening a
     * fresh case for leg two is exactly what the case model exists to prevent.
     */
    if (continuesCaseId && continuesCaseId !== request.demoCaseId) {
      const continuing = await tx.demoCase.findUnique({
        where: { id: continuesCaseId },
        select: { caseRef: true },
      })
      await tx.demoRequest.update({
        where: { id: demoRequestId },
        data: { demoCaseId: continuesCaseId, isOnwardLeg: true },
      })
      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: 'ADOPTED_INTO_CASE',
        actor,
        detail: {
          caseId: continuesCaseId,
          caseRef: continuing?.caseRef ?? null,
          because: 'the unit picked was released in the field and continues its own case',
        },
      })
    }

    /**
     * The strike: every competing claim on an awarded unit loses it, visibly.
     * Their line is marked, their claim released, their requestor told — and
     * the rest of their booking carries on without it.
     */
    for (const line of surviving) {
      const assetId = line.preferredAssetId!
      const competitors = await tx.reservation.findMany({
        where: { assetId, status: 'REQUESTED', NOT: { demoRequestId } },
        include: {
          demoRequest: {
            select: { id: true, requestRef: true, requestor: { select: { displayName: true, email: true } } },
          },
        },
      })
      for (const rival of competitors) {
        await tx.reservation.update({
          where: { id: rival.id },
          data: {
            status: 'RELEASED',
            releaseReason: `Assigned to ${request.requestRef}`,
            releasedAt: new Date(),
          },
        })
        await tx.demoRequestLine.updateMany({
          where: { demoRequestId: rival.demoRequestId, preferredAssetId: assetId, struckAt: null },
          data: {
            struckAt: new Date(),
            struckReason: `The unit went to ${request.requestRef} at review`,
          },
        })
        await this.audit.record(tx, {
          entityType: 'DemoRequest',
          entityId: rival.demoRequestId,
          action: 'SLOT_LOST',
          actor,
          detail: { assetId, wonBy: request.requestRef },
        })
        await this.notifications.notify(tx, 'SLOT_LOST', {
          requestId: rival.demoRequestId,
          requestRef: rival.demoRequest.requestRef,
          lostTo: request.requestRef,
          line: line.product.description,
        })
      }
    }

    for (const attachmentId of input.validatedDocumentIds) {
      await tx.attachment.update({
        where: { id: attachmentId },
        data: { validatedByUserId: actor.id, validatedAt: new Date() },
      })
    }

    await tx.demoRequest.update({ where: { id: demoRequestId }, data: { status: 'VALIDATED' } })
    await this.audit.recordChanges(tx, {
      entityType: 'DemoRequest',
      entityId: demoRequestId,
      action: 'REQUEST_VALIDATED',
      actor,
      changes: [{ field: 'status', from: 'SUBMITTED', to: 'VALIDATED' }],
    })
    await this.audit.record(tx, {
      entityType: 'DemoRequest',
      entityId: demoRequestId,
      action: 'UNITS_RESERVED',
      actor,
      detail: { serials: boundAssets.map((a) => unitLabel(a)) },
    })

    // A passed review routes itself. Nothing rests at VALIDATED.
    const routed = await this.approvals.routeInTx(tx, demoRequestId, actor)
    const after = await tx.demoRequest.findUnique({ where: { id: demoRequestId } })
    return { request: after, routed: true as const, ...routed }
  }
}
