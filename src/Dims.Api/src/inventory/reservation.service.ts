/**
 * Critical Design 2 — reservation and concurrency. Blueprint section 7.
 *
 * The business described the failure precisely: several Sales Admins working
 * simultaneously, a single available unit of a popular instrument, and no
 * mechanism to stop two of them committing it.
 *
 * The arbiter is the partial unique index on Reservation(assetId) WHERE
 * status = 'ACTIVE', created in the init migration. Application code does not
 * check-then-insert — it inserts and handles the violation. That is the whole
 * point: a read-then-write check has a race window and this does not.
 */

import { Injectable, Logger } from '@nestjs/common'
import { DomainError } from '../common/domain-error'
import { isUniqueViolation, type Tx } from '../infrastructure/prisma.service'
import { isReleasedInTheField } from '../domain/availability'

export interface ReserveRequest {
  readonly assetId: string
  readonly demoRequestId: string
  readonly reservedByUserId: string
  /**
   * Null means the hold does not expire. A hold that backs a submitted
   * booking has to survive until the review or the approval decides;
   * the timed expiry only ever made sense for screen-side holds.
   */
  readonly holdHours: number | null
  /**
   * Set only for an onward move raised against a known case.
   *
   * Naming the case rather than passing a boolean means the exemption cannot be
   * used to reserve a unit out on somebody else's case. It is not the only way
   * a unit in the field becomes reservable — a released one is reservable by
   * anybody — but it is the way an onward move mid-demo is authorised.
   */
  readonly onwardOnCaseId?: string | undefined
}

@Injectable()
export class ReservationService {
  private readonly logger = new Logger(ReservationService.name)

  /**
   * Reserves one asset.
   *
   * Two guards, in this order:
   *
   *  1. Custody. Blocked, with service, or in somebody's hands mid-demo — none
   *     of those is reservable. A unit whose holder has *finished* with it is,
   *     wherever it is standing, and reserving it continues its existing case
   *     rather than opening a new one; the return value says which case.
   *  2. Exclusivity. The insert either succeeds or violates the partial unique
   *     index, and the loser is told who holds it and since when.
   */
  async reserve(tx: Tx, request: ReserveRequest) {
    /**
     * The holder-has-finished path inside custodyOf is the change the business
     * asked for on 20 August: stock is available across the whole chain, not
     * only on the Chennai shelf. A released unit is still physically at a
     * customer and still on its case, so reserving it does not open a new
     * case — it continues the existing one, and the caller is told which so
     * the request can be attached to it.
     */
    const { released, guard } = await this.custodyOf(tx, request.assetId, request.onwardOnCaseId)
    if (guard) throw guard
    const continuesCaseId = released.continuesCaseId

    const expiresAt = request.holdHours === null ? null : new Date(Date.now() + request.holdHours * 3_600_000)

    // A constraint violation aborts the whole Postgres transaction, which
    // would leave us unable to read who won the race. A savepoint scopes the
    // failure to this insert, so the transaction survives and can still
    // report something useful.
    await tx.$executeRawUnsafe('SAVEPOINT dims_reserve_attempt')

    try {
      const reservation = await tx.reservation.create({
        data: {
          assetId: request.assetId,
          demoRequestId: request.demoRequestId,
          reservedByUserId: request.reservedByUserId,
          status: 'ACTIVE',
          expiresAt,
        },
      })

      /**
       * A released unit keeps its custody, not RESERVED.
       *
       * It is still physically at the customer and still counted as out; what
       * has changed is that a new request has claimed it. Overwriting
       * AT_DESTINATION with RESERVED here would say the instrument had come
       * back, and every screen reading custody would start lying.
       */
      if (!released.isReleased) {
        await tx.assetStatus.update({
          where: { assetId: request.assetId },
          data: { status: 'RESERVED' },
        })
      }

      await tx.$executeRawUnsafe('RELEASE SAVEPOINT dims_reserve_attempt')
      return { reservation, continuesCaseId }
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT dims_reserve_attempt')
      throw await this.describeHolder(tx, request.assetId)
    }
  }

  /**
   * A soft reserve: the booking's claim, not a lock.
   *
   * Made the moment a booking is submitted. Non-exclusive by design — four
   * people can ask for the same unit and every slot shows every name — and it
   * touches neither custody nor the unique index. The tie-breaker is Sales
   * Admin's review: promote() turns exactly one of these into the real hold.
   */
  async softReserve(
    tx: Tx,
    request: { assetId: string; demoRequestId: string; reservedByUserId: string },
  ) {
    const asset = await tx.demoAsset.findUnique({ where: { id: request.assetId }, select: { id: true, isActive: true } })
    if (!asset?.isActive) {
      throw new DomainError('ASSET_UNKNOWN', 'That unit is not in the asset register.', { assetId: request.assetId })
    }
    /*
     * Once per unit per request. A request sent back and sent again still
     * holds the claim it made the first time — or, having been passed by the
     * desk before it was sent back, the hold — and a second claim beside it
     * would be the request competing with itself at the next review.
     */
    const held = await tx.reservation.findFirst({
      where: { assetId: request.assetId, demoRequestId: request.demoRequestId, status: { in: ['REQUESTED', 'ACTIVE'] } },
    })
    if (held) return held
    return tx.reservation.create({
      data: {
        assetId: request.assetId,
        demoRequestId: request.demoRequestId,
        reservedByUserId: request.reservedByUserId,
        status: 'REQUESTED',
        expiresAt: null,
      },
    })
  }

  /**
   * The award: a soft reserve becomes the real, exclusive hold.
   *
   * Runs the same custody guards as a fresh reserve — the unit may have gone
   * out of action since the booking — and then flips REQUESTED to ACTIVE,
   * where the partial unique index arbitrates. Two Sales Admins passing
   * competing reviews at once: the second flip violates the index and is told
   * who won, exactly like a fresh reserve losing its race.
   */
  async promote(tx: Tx, reservationId: string, opts: { onwardOnCaseId?: string | undefined } = {}) {
    const soft = await tx.reservation.findUnique({ where: { id: reservationId } })
    if (!soft || soft.status !== 'REQUESTED') {
      throw new DomainError('HOLD_NOT_PROMOTABLE', 'That reserve is no longer waiting to be awarded.', {
        reservationId,
      })
    }

    const { released, guard } = await this.custodyOf(tx, soft.assetId, opts.onwardOnCaseId)
    if (guard) throw guard

    await tx.$executeRawUnsafe('SAVEPOINT dims_reserve_attempt')
    try {
      const reservation = await tx.reservation.update({
        where: { id: reservationId },
        data: { status: 'ACTIVE' },
      })
      if (!released.isReleased) {
        await tx.assetStatus.update({ where: { assetId: soft.assetId }, data: { status: 'RESERVED' } })
      }
      await tx.$executeRawUnsafe('RELEASE SAVEPOINT dims_reserve_attempt')
      return { reservation, continuesCaseId: released.continuesCaseId }
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
      await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT dims_reserve_attempt')
      throw await this.describeHolder(tx, soft.assetId)
    }
  }

  /**
   * The custody guards, shared by reserve() and promote() so a promotion
   * cannot accept a unit a fresh reserve would refuse.
   */
  private async custodyOf(tx: Tx, assetId: string, onwardOnCaseId?: string | undefined) {
    const status = await tx.assetStatus.findUnique({
      where: { assetId },
      include: {
        currentCase: { select: { caseRef: true, status: true } },
        currentLeg: { select: { status: true } },
      },
    })

    if (!status) {
      return {
        released: { isReleased: false, continuesCaseId: null as string | null },
        guard: new DomainError('ASSET_UNKNOWN', 'That unit is not in the asset register.', { assetId }),
      }
    }

    const movingOnItsOwnCase = !!onwardOnCaseId && status.currentCaseId === onwardOnCaseId
    const isReleased = isReleasedInTheField({
      status: status.status,
      currentCaseId: status.currentCaseId,
      liveLegStatus: status.currentLeg?.status ?? null,
      caseIsOpen: status.currentCase?.status === 'OPEN' || status.currentCase?.status === 'AT_RISK',
    })
    const continuesCaseId = isReleased ? status.currentCaseId : movingOnItsOwnCase ? (onwardOnCaseId ?? null) : null

    let guard: DomainError | null = null
    if (status.status === 'AT_DESTINATION' && status.currentCaseId && !movingOnItsOwnCase && !isReleased) {
      guard = new DomainError(
        'ASSET_IN_USE',
        `This unit is in use on ${status.currentCase?.caseRef ?? 'a live case'}. It comes free when the holder says the demo is finished.`,
        { assetId, caseRef: status.currentCase?.caseRef },
      )
    } else if (status.status === 'BLOCKED' || status.status === 'WITH_SERVICE') {
      guard = new DomainError('ASSET_BLOCKED', `This unit is blocked: ${status.blockNote ?? 'no reason recorded'}.`, {
        assetId,
        blockReasonCode: status.blockReasonCode,
      })
    } else if (status.status !== 'AVAILABLE' && status.status !== 'RESERVED' && !movingOnItsOwnCase && !isReleased) {
      guard = new DomainError('ASSET_NOT_AVAILABLE', `This unit is ${status.status.toLowerCase().replace(/_/g, ' ')}.`, {
        assetId,
        status: status.status,
      })
    }

    return { released: { isReleased, continuesCaseId }, guard }
  }

  /**
   * Turns the unique violation into something a Sales Admin can act on.
   * Transparency defuses most of the conflict this rule causes on day one.
   */
  private async describeHolder(tx: Tx, assetId: string): Promise<DomainError> {
    const holder = await tx.reservation.findFirst({
      where: { assetId, status: 'ACTIVE' },
      include: {
        reservedBy: { select: { displayName: true } },
        demoRequest: { select: { requestRef: true } },
        asset: { select: { serialNumber: true } },
      },
    })

    if (!holder) {
      // The holder released it between the violation and this read. The caller
      // should simply try again.
      return new DomainError('ASSET_RESERVED', 'Another request took this unit a moment ago. Try again.', { assetId })
    }

    const minutes = Math.max(1, Math.round((Date.now() - holder.reservedAt.getTime()) / 60_000))
    const serial = holder.asset.serialNumber ?? 'This unit'

    return new DomainError(
      'ASSET_RESERVED',
      `Already reserved. ${serial} was reserved by ${holder.reservedBy.displayName} ` +
        `${minutes} minute${minutes === 1 ? '' : 's'} ago for ${holder.demoRequest.requestRef}. ` +
        'First come, first served.',
      {
        assetId,
        heldBy: holder.reservedBy.displayName,
        heldForRequestRef: holder.demoRequest.requestRef,
        heldSince: holder.reservedAt.toISOString(),
        minutesAgo: minutes,
      },
    )
  }

  /**
   * Reserves every line of a request in one transaction. Partial reservation
   * is worse than none, so any failure rolls the whole set back and reports
   * exactly which asset was unavailable.
   */
  async reserveAll(tx: Tx, requests: readonly ReserveRequest[]) {
    const created = []
    for (const request of requests) created.push(await this.reserve(tx, request))

    /**
     * Every unit on one request has to continue at most one case.
     *
     * A request is one leg, and a leg belongs to one case. Two released units
     * from two different cases on a single request has no representation, and
     * silently picking one of them would put an instrument on somebody else's
     * statutory clock.
     */
    const cases = [...new Set(created.map((c) => c.continuesCaseId).filter(Boolean))]
    if (cases.length > 1) {
      throw new DomainError(
        'UNITS_FROM_DIFFERENT_CASES',
        'Those units are out on different cases, so they cannot move on one request. Raise one request per case.',
        { caseIds: cases },
      )
    }

    return { reservations: created.map((c) => c.reservation), continuesCaseId: cases[0] ?? null }
  }

  /** Approval consumes the hold: the asset moves from RESERVED to COMMITTED. */
  async consume(tx: Tx, demoRequestId: string): Promise<void> {
    const active = await tx.reservation.findMany({ where: { demoRequestId, status: 'ACTIVE' } })
    for (const reservation of active) {
      await tx.reservation.update({ where: { id: reservation.id }, data: { status: 'CONSUMED' } })
      const custody = await tx.assetStatus.findUnique({
        where: { assetId: reservation.assetId },
        select: { currentLeg: { select: { status: true } } },
      })
      // A unit still at a customer stays AT_DESTINATION until it is dispatched
      // onward; only stock at the warehouse becomes COMMITTED.
      if (custody?.currentLeg?.status !== 'RELEASED') {
        await tx.assetStatus.update({ where: { assetId: reservation.assetId }, data: { status: 'COMMITTED' } })
      }
    }
  }

  /**
   * Rejection or cancellation puts the unit back in stock.
   *
   * Both ACTIVE and CONSUMED, because approval turns a hold into a commitment
   * and a leg cancelled after approval must still free its unit. Looking only
   * at ACTIVE meant a cancelled challan left the instrument at COMMITTED for
   * good — invisible to every availability count and impossible to send to
   * anybody else.
   */
  async release(tx: Tx, demoRequestId: string, reason: string): Promise<void> {
    const active = await tx.reservation.findMany({
      where: { demoRequestId, status: { in: ['REQUESTED', 'ACTIVE', 'CONSUMED'] } },
    })
    for (const reservation of active) {
      await tx.reservation.update({
        where: { id: reservation.id },
        data: { status: 'RELEASED', releaseReason: reason, releasedAt: new Date() },
      })
      // Only a hold that owned custody gives custody back. A soft reserve
      // never touched it — flipping it here would stomp whoever actually
      // holds the unit now.
      if (reservation.status !== 'REQUESTED') {
        await this.returnCustody(tx, reservation.assetId)
      }
    }
  }

  /**
   * One unit let go by one request, when a line that asked for it is changed.
   *
   * The same rule as releasing the whole request: a hold that owned custody
   * gives it back, a claim never had it.
   */
  async releaseUnit(tx: Tx, demoRequestId: string, assetId: string, reason: string): Promise<void> {
    const held = await tx.reservation.findMany({
      where: { demoRequestId, assetId, status: { in: ['REQUESTED', 'ACTIVE'] } },
    })
    for (const reservation of held) {
      await tx.reservation.update({
        where: { id: reservation.id },
        data: { status: 'RELEASED', releaseReason: reason, releasedAt: new Date() },
      })
      if (reservation.status === 'ACTIVE') await this.returnCustody(tx, reservation.assetId)
    }
  }

  /**
   * Puts custody back where it was before the hold.
   *
   * AVAILABLE for a unit that was in stock; untouched for one that was
   * released in the field, because it never stopped being at the customer.
   */
  private async returnCustody(tx: Tx, assetId: string): Promise<void> {
    const status = await tx.assetStatus.findUnique({
      where: { assetId },
      select: { status: true, currentLeg: { select: { status: true } } },
    })
    if (status?.currentLeg?.status === 'RELEASED') return
    await tx.assetStatus.update({ where: { assetId }, data: { status: 'AVAILABLE' } })
  }

  /**
   * Releases holds past their expiry. Run by a scheduled job — a request that
   * never progresses must not hold an instrument indefinitely.
   */
  /**
   * A sent-back request's units, kept for a while and no longer.
   *
   * Everything it holds or claims gets an expiry; a resend inside it keeps
   * them (`keep`), and after it the job below lets them go. Releasing at the
   * send-back would punish the raiser for somebody else's question; holding
   * for ever would strand a unit on a request nobody sends again.
   */
  async holdFor(tx: Tx, demoRequestId: string, hours: number): Promise<void> {
    await tx.reservation.updateMany({
      where: { demoRequestId, status: { in: ['REQUESTED', 'ACTIVE'] } },
      data: { expiresAt: new Date(Date.now() + hours * 3_600_000) },
    })
  }

  /** A request sent again keeps what it holds: the send-back's expiry comes off. */
  async keep(tx: Tx, demoRequestId: string): Promise<void> {
    await tx.reservation.updateMany({
      where: { demoRequestId, status: { in: ['REQUESTED', 'ACTIVE'] }, expiresAt: { not: null } },
      data: { expiresAt: null },
    })
  }

  async expireStale(tx: Tx, now: Date): Promise<number> {
    const stale = await tx.reservation.findMany({
      where: { status: { in: ['ACTIVE', 'REQUESTED'] }, expiresAt: { lt: now } },
      select: { id: true, assetId: true, status: true },
    })

    for (const reservation of stale) {
      await tx.reservation.update({
        where: { id: reservation.id },
        data: { status: 'EXPIRED', releaseReason: 'Hold expired', releasedAt: now },
      })
      // A claim never took the unit, so there is no custody to give back.
      if (reservation.status === 'ACTIVE') await this.returnCustody(tx, reservation.assetId)
    }

    if (stale.length) this.logger.log(`Released ${stale.length} expired reservation(s)`)
    return stale.length
  }
}
