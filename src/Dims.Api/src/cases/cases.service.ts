/**
 * Cases and legs — the spine.
 *
 * A case is opened by the first dispatch and closed by GRN at the origin
 * warehouse. Between those two moments it accumulates legs, and the statutory
 * clock runs across all of them without resetting.
 *
 * Two rules are enforced here and nowhere else:
 *   C-11  direction is derived from the destination, never accepted from a
 *         client, because it selects the statutory number series.
 *   C-12  the case clock is written exactly twice — firstDispatchedAt and
 *         grnAt — and the database refuses to move either afterwards.
 */

import { Injectable } from '@nestjs/common'
import { Decimal } from 'decimal.js'
import { DomainError, NotFoundError } from '../common/domain-error'
import { assertIsTheDesk, assertMayAct } from '../common/access'
import { CASE_OWNERS_SELECT, ownersOfCase } from '../common/access.service'
import {
  LANE_DESKS,
  LEG_VIEW_INCLUDE,
  lastActivityOf,
  positionOf,
  previousStop,
  returnDocumentsMissing,
  standingLegOf,
  toLegView,
} from './case-views'
import type { CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { OutboxService } from '../infrastructure/outbox.service'
import { NotificationsService } from '../notifications/notifications.service'
import { OriginService } from '../infrastructure/origin.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { SettingsService } from '../infrastructure/settings.service'
import { NumberingService } from '../numbering/numbering.service'
import { StorageService } from '../infrastructure/storage.service'
import { ReservationService } from '../inventory/reservation.service'
import { deriveDirection, seriesCodeFor, resolveDestination } from '../domain/direction'
import type { PickupSheet } from '../domain/sheet-html'
import {
  addressDocket,
  composeDocketEmail,
  docketRecipients,
  laneDesk,
  renderDocket,
  type DocketWritten,
} from '../domain/docket-email'
import { carrierName, legalPartyName } from '../domain/carriers'
import { docketWarnings, sentInDocket, type DocketWarning } from '../domain/docket'
import {
  applyLegTransition,
  liveLegOf,
  OPEN_ONWARD_STATUSES,
  TERMINAL_LEG_STATUSES,
  type LegStatus,
  type LegTrigger,
  type PendingOnward,
} from '../domain/leg-state-machine'
import { actionsForLeg, type LegAction } from '../domain/leg-actions'
import { caseClock, legClock } from '../domain/clocks'
import { startTheDemoClock } from './demo-clock'
import { moveTheUnits, unitsOnMovement } from './custody'
import { ExtensionsService } from './extensions.service'
import { extendedTo, extensionOffer } from '../domain/extension'
import { effectivePlan } from '../domain/promise'
import { legLadder } from '../domain/stages'
import { composeChaseEmail } from '../domain/chase-email'
import { hasNotMovedYet } from '../domain/standing'
import { composeCaseLogEmail, mailtoLink, type CaseLogPurpose } from '../domain/case-log-email'
import {
  computeLineTax,
  placeOfSupplyOnChallan,
  requiresEwayBill,
  sumLegTotals,
  supplyType,
} from '../domain/tax'
import { resolveValuation } from '../domain/valuation'
import { formatCaseRef } from '../domain/numbering-format'
import { unitLabel } from '../domain/unit-label'
import { challanIssuerName, letterheadOf } from '../domain/letterhead'
import { historyLines } from '../domain/history'
import { isEwayBillNumber } from '../domain/eway'

/**
 * An HSN code or GST rate typed at challan time.
 *
 * Finance does not hold these codes — they belong to trade compliance, the HSN
 * can change, and the rate follows the HSN (1:14:07). The business cross-checks
 * MM03 in SAP before drawing a challan and needs to correct a mismatch there
 * and then: "better we can change it manually there only… but it should first
 * pick from master data and then if there is a difference then we can change"
 * (43:51–44:18).
 *
 * Per challan, not written back to the product master — that is the import's
 * job (AP-1). The rate that ends up on the line is the rate of record, whatever
 * the master says afterwards.
 */
/**
 * What each trigger may write onto the leg row, exhaustively. Everything else
 * in a payload is either input to the transition (a date the stamping logic
 * consumes, a block reason that belongs to the asset) or a stray key from a
 * client that thinks it is talking to a different version — and neither may
 * reach the UPDATE.
 */
const TRIGGER_WRITES: Partial<Record<LegTrigger, readonly string[]>> = {
  RECORD_CARRIER_TOKEN: ['carrierCode', 'carrierToken', 'awbNumber'],
  // The waybill comes on the slip the pickup person hands over, so it is
  // recorded with the dispatch — not at booking, when only a token exists.
  CONFIRM_DISPATCH: ['dispatchConfirmationRef', 'awbNumber'],
  RECORD_RETURN_DISPATCH: ['dispatchConfirmationRef', 'awbNumber'],
  RECORD_GRN: ['grnEvidenceRef', 'grnVerificationResult', 'grnConditionNote'],
  // installedAt is deliberately absent: it is the moment the demo window
  // opens, so it goes through recordedDate against the delivery rather than
  // straight from the payload. See the RECORD_INSTALLATION branch in advance().
  RECORD_INSTALLATION: ['workOrderNumber'],
}

/**
 * A recorded date: supplied when the event happened before the recording did,
 * today when it is not supplied, never in the future. The truth of a physical
 * event, not the moment somebody found time to type it.
 */
function recordedDate(supplied: unknown, notBefore?: Date | null): Date {
  if (supplied === undefined || supplied === null || supplied === '') return new Date()
  const at = new Date(String(supplied))
  if (Number.isNaN(at.getTime())) throw new DomainError('BAD_DATE', 'That is not a date.')
  if (at.getTime() > Date.now()) throw new DomainError('FUTURE_DATE', 'That date is in the future.')
  if (notBefore && at.getTime() < notBefore.getTime()) {
    throw new DomainError('DATE_BEFORE_PREDECESSOR', 'That date is before the step that has to come before it.')
  }
  return at
}

/**
 * A day somebody plans for -- the carrier's collection day -- which, unlike a
 * recorded date, may be ahead of today. Not more than sixty days either way:
 * a collection a season away is a typing slip, not a plan.
 */
function plannedDay(supplied: unknown): Date {
  const at = new Date(String(supplied))
  if (Number.isNaN(at.getTime())) throw new DomainError('BAD_DATE', 'That is not a date.')
  if (Math.abs(at.getTime() - Date.now()) > 60 * 86_400_000) {
    throw new DomainError('BAD_DATE', 'A collection day is within sixty days of today.')
  }
  return at
}

/** What a movement recorded after it had gone went without, in words: "a docket and an e-way bill". */
export function goneWithoutWords(codes: readonly string[]): string {
  const words: Readonly<Record<string, string>> = {
    NO_DOCKET: 'a docket on file',
    NO_EWAY_BILL: 'an e-way bill number',
    NO_PART_B: 'the e-way bill with Part B',
  }
  const said = codes.map((code) => words[code] ?? code.toLowerCase())
  return said.length <= 1 ? (said[0] ?? '') : `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`
}

export interface ChallanTaxOverride {
  readonly assetId: string
  readonly hsnCode?: string | undefined
  readonly gstRate?: string | undefined
  readonly reason?: string | undefined
}


@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly numbering: NumberingService,
    private readonly reservations: ReservationService,
    private readonly origin: OriginService,
    private readonly extensions: ExtensionsService,
  ) {}

  /**
   * Turns an approved request into a case (if it is a first leg) and a leg.
   *
   * The case does not start its clock here — it starts on dispatch. Creating
   * the leg only establishes what is going where, and from that, which series
   * its challan will draw from.
   */
  async openLegFromRequest(demoRequestId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction((tx) => this.openLegFromRequestInTx(tx, demoRequestId, actor))
  }

  /**
   * The transactional body, callable from the approval itself: the decision,
   * the leg and the challan commit together or not at all.
   */
  async openLegFromRequestInTx(tx: Tx, demoRequestId: string, actor: CurrentUser) {
    {
      const request = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        include: {
          category: true,
          shipToAddress: true,
          customer: true,
          reservations: {
            where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
            include: { asset: { include: { product: true } } },
          },
        },
      })
      if (!request) throw new NotFoundError('That request')
      if (request.status !== 'APPROVED') {
        throw new DomainError('NOT_APPROVED', `This request is ${request.status.toLowerCase()}, not approved.`)
      }
      if (!request.shipToAddress) {
        throw new DomainError('NO_SHIP_TO', 'This request has no ship-to address, so its destination is unknown.')
      }
      const reservation = request.reservations[0]
      if (!reservation) throw new DomainError('NO_UNIT', 'No unit is committed to this request.')

      const origin = await this.origin.originWarehouse(tx)

      // Case: reuse for an onward leg, create for a first leg.
      let demoCase = request.demoCaseId
        ? await tx.demoCase.findUnique({ where: { id: request.demoCaseId } })
        : null

      if (!demoCase) {
        demoCase = await tx.demoCase.create({
          data: {
            caseRef: await this.nextCaseRef(tx),
            categoryCode: request.categoryCode,
            division: request.division,
            requestorUserId: request.requestorUserId,
            assetId: reservation.assetId,
            customerId: request.customerId,
            originLocationId: origin.id,
            statutoryLimitDays: request.category.caseStatutoryLimitDays,
            status: 'OPEN',
          },
        })
        await tx.demoRequest.update({ where: { id: demoRequestId }, data: { demoCaseId: demoCase.id } })
        await tx.caseEvent.create({
          data: { demoCaseId: demoCase.id, eventType: 'CASE_OPENED', actorUserId: actor.id },
        })
      }

      // Direction, derived. The destination decides it and nothing else can.
      const { locationId: shipToLocationId } = await this.origin.resolveShipToLocation(tx, request.shipToAddress.id)
      const direction = deriveDirection(resolveDestination(shipToLocationId, origin.id))

      /**
       * A booking never creates a return leg.
       *
       * Sending an instrument home is `requestReturn`: no destination to pick,
       * no approval, its own number series. A request addressed to the
       * warehouse is somebody who could not find that door — refusing here,
       * rather than drawing a RET number against a booking, is what keeps the
       * two series honest. Checked again here because approval is where the
       * leg is created, and a draft can predate the rule.
       */
      if (direction === 'RETURN') {
        throw new DomainError(
          'RETURN_IS_NOT_A_BOOKING',
          'That address is the Chennai warehouse. To send an instrument back, use Send it home on the case.',
          { requestId: demoRequestId },
        )
      }

      const previousLegs = await tx.movementLeg.count({ where: { demoCaseId: demoCase.id } })
      /*
       * Whether anything has carried it yet: the legs that did not end in a
       * cancellation. The sequence still counts every leg — a number once used
       * is not used again — but a first movement cancelled by a rollback past
       * its approval carried nothing, and the one approved after it ships from
       * Chennai, not from the customer it never reached.
       */
      const carriedBy = await tx.movementLeg.count({
        where: { demoCaseId: demoCase.id, status: { notIn: ['CANCELLED', 'REJECTED'] } },
      })
      const shipFrom = carriedBy === 0 ? origin : null

      /**
       * Who is actually holding it, by name.
       *
       * An onward leg used to record its consigner as "Current holder", which
       * told the reader of every challan and every screen precisely nothing.
       * The holder is the previous leg's consignee — a fact the case already
       * knows — so the leg is stamped with the real name, GSTIN and address.
       */
      const previousLeg =
        carriedBy === 0
          ? null
          : await tx.movementLeg.findFirst({
              where: { demoCaseId: demoCase.id, status: { notIn: ['CANCELLED', 'REJECTED'] } },
              orderBy: { legSequence: 'desc' },
              include: { shipToAddress: true },
            })
      const holder = previousLeg?.shipToAddress ?? null

      /**
       * An onward move supersedes the leg it follows. Without this a case ends
       * up with two live legs, two running clocks and two sets of reminders for
       * one instrument that is only in one place.
       *
       * The guard is what stops an onward move addressed to Chennai: that is a
       * return, and it draws from a different statutory series.
       */
      if (request.isOnwardLeg) {
        const live = await tx.movementLeg.findFirst({
          where: {
            demoCaseId: demoCase.id,
            status: { notIn: [...TERMINAL_LEG_STATUSES] },
          },
          orderBy: { legSequence: 'desc' },
        })

        if (live) {
          applyLegTransition(live.status as LegStatus, 'RAISE_ONWARD_LEG', {
            caseIsOpen: demoCase.status === 'OPEN' || demoCase.status === 'AT_RISK',
            destinationIsOriginWarehouse: false,
            pendingOnward: await this.pendingOnward(tx, demoCase.id, request.id),
          })
          await tx.movementLeg.update({ where: { id: live.id }, data: { status: 'ONWARD_LEG_RAISED' } })
          await tx.legEvent.create({
            data: {
              movementLegId: live.id,
              eventType: 'RAISE_ONWARD_LEG',
              fromStatus: live.status,
              toStatus: 'ONWARD_LEG_RAISED',
              actorUserId: actor.id,
            },
          })
          // The demo here is over: more time asked for on it is asked for nothing.
          await this.extensions.withdrawWaitingInTx(tx, live.id, 'The instrument is going on to the next customer.', actor)
        }
      }

      const outbound = placeOfSupplyOnChallan(request.shipToAddress)

      const leg = await tx.movementLeg.create({
        data: {
          demoCaseId: demoCase.id,
          demoRequestId,
          legSequence: previousLegs + 1,
          direction,
          shipFromLocationId: shipFrom?.id ?? null,
          shipFromPartyName: shipFrom?.name ?? holder?.name ?? 'Current holder',
          shipToAddressId: request.shipToAddress.id,
          // On leg 1 Acme is both consigner and issuer. On a
          // customer-to-customer leg the consigner is the holding customer
          // while Acme remains the issuer.
          consignerPartyName: shipFrom?.name ?? holder?.name ?? 'Current holder',
          consignerGstin: shipFrom?.gstin ?? holder?.gstin ?? null,
          consignerAddress: shipFrom
            ? `${shipFrom.addressLines}, ${shipFrom.city}`
            : holder
              ? `${holder.addressLines}, ${holder.city}`
              : null,
          issuerGstin: origin.gstin ?? '',
          // Where this movement terminates, derived rather than copied: a
          // ship-to written before the place-of-supply rule was fixed can
          // still carry a state code that disagrees with its own state name.
          placeOfSupplyState: outbound?.state ?? request.shipToAddress.state,
          placeOfSupplyCode: outbound?.code ?? '',
          legMaxDurationDays: request.category.legMaxDurationDays,
          /**
           * What the pickup form needs, answered at review and copied here
           * because they are facts about this movement. The pickup contact
           * defaults to whoever stands at the pickup point: the warehouse's
           * named person on leg 1, the holding site's contact after that.
           */
          boxCount: request.boxCount,
          approxWeightKg: request.approxWeightKg,
          dispatchMode: request.dispatchMode,
          pickupContactName: request.pickupContactName ?? shipFrom?.contactName ?? holder?.contactName ?? null,
          pickupContactPhone: request.pickupContactPhone ?? shipFrom?.contactPhone ?? holder?.contactPhone ?? null,
          // Where the docket reaches whoever hands it over. Absent, the docket
          // goes to the demo room's contact out of Chennai, and to the
          // requestor who holds it anywhere else — see `docketRecipients`.
          pickupContactEmail: request.pickupContactEmail ?? null,
          status: 'APPROVED',
        },
      })

      await tx.legEvent.create({
        data: { movementLegId: leg.id, eventType: 'LEG_CREATED', toStatus: 'APPROVED', actorUserId: actor.id },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: leg.id,
        action: 'LEG_OPENED',
        actor,
        detail: { caseRef: demoCase.caseRef, legSequence: leg.legSequence, direction, derivedFrom: 'destination' },
      })

      return { caseId: demoCase.id, caseRef: demoCase.caseRef, legId: leg.id, direction }
    }
  }

  /**
   * Initiates the return.
   *
   * The forward leg does not turn into the return — it is superseded, exactly
   * as it is by an onward move, and a new leg is created going the other way.
   * That is not bookkeeping neatness: the return draws its own number from the
   * RET series, and a leg carries one challan number. One row cannot hold both
   * DEMO/006/26 and RET/010/26.
   *
   * The destination is the origin warehouse and this endpoint cannot address it
   * anywhere else, so the RETURN direction is derived, never passed in (C-11).
   *
   * Which papers are required is read from the category, not written here, so
   * the business changes the checklist without a release (AP-2).
   */
  async requestReturn(legId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: {
          demoCase: {
            include: {
              category: true,
              asset: { select: { description1: true, serialNumber: true } },
              requests: CASE_OWNERS_SELECT.requests,
            },
          },
          shipToAddress: true,
          attachments: { where: { isDeleted: false } },
        },
      })
      if (!leg) throw new NotFoundError('That leg')

      /**
       * Whose call this is, and it is not the holder's.
       *
       * Sending an instrument home is a movement, and a requestor never starts
       * one. It picks no destination, which is why the holder used to be
       * allowed it — but a movement is a truck, a challan, a waybill and a slot
       * somebody else may be waiting for, and the desk is the only place that
       * sees all of them at once. The holder says the demo is finished
       * (`RELEASE_FOR_MOVE`, which moves nothing) and Sales Admin takes it from
       * there.
       *
       * The clock still raises its own returns against the statutory wall: its
       * actor carries SALES_ADMIN, because it is doing the desk's job for them.
       */
      assertIsTheDesk(actor, 'send an instrument home')

      const origin = await this.origin.originWarehouse(tx)

      /**
       * No document gate here any more. Raising the return is how the missing
       * papers get chased — and the system raises returns itself when the
       * statutory wall is close. The papers gate the return challan instead:
       * nothing can move until they are in, but the intent to move is never
       * blocked.
       */
      /*
       * An onward booking still waiting on this case would send the same
       * instrument two ways at once. A person is refused and told to withdraw
       * it; the clock, raising the return because the 180 days are nearly
       * gone, withdraws it itself and says so — the statutory wall is not
       * something a pending booking can hold back.
       */
      let pending = await this.pendingOnward(tx, leg.demoCaseId)
      if (pending && actor.id.startsWith('system:')) {
        await this.withdrawPendingOnwardInTx(
          tx,
          leg.demoCaseId,
          actor,
          'The 180-day limit is close, so the instrument is coming home instead.',
        )
        pending = null
      }
      applyLegTransition(leg.status as LegStatus, 'REQUEST_RETURN', {
        destinationIsOriginWarehouse: true,
        pendingOnward: pending,
      })

      /**
       * The warehouse as a ship-to, found by id.
       *
       * A row written before the id existed is found by its name and stamped,
       * so it is not duplicated and never needs the name again. Safe to touch:
       * every issued challan copied its consignee into its own snapshot.
       */
      let warehouseAddress =
        (await tx.shipToAddress.findFirst({ where: { locationId: origin.id } })) ??
        (await tx.shipToAddress.findFirst({ where: { partyType: 'ACME', name: origin.name, locationId: null } }))
      if (warehouseAddress && !warehouseAddress.locationId) {
        warehouseAddress = await tx.shipToAddress.update({
          where: { id: warehouseAddress.id },
          data: { locationId: origin.id },
        })
      }
      if (!warehouseAddress) {
        warehouseAddress = await tx.shipToAddress.create({
          data: {
            partyType: 'ACME',
            locationId: origin.id,
            name: origin.name,
            addressLines: origin.addressLines,
            city: origin.city,
            state: origin.state,
            stateCode: origin.stateCode,
            pincode: origin.pincode,
            gstin: origin.gstin,
            contactName: origin.contactName,
            contactPhone: origin.contactPhone,
            contactEmail: origin.contactEmail,
          },
        })
      }

      const direction = deriveDirection({ locationId: origin.id, isOriginWarehouse: true })
      const previousLegs = await tx.movementLeg.count({ where: { demoCaseId: leg.demoCaseId } })
      const homeward = placeOfSupplyOnChallan(warehouseAddress)

      const returnLeg = await tx.movementLeg.create({
        data: {
          demoCaseId: leg.demoCaseId,
          demoRequestId: leg.demoRequestId,
          legSequence: previousLegs + 1,
          direction,
          shipFromLocationId: null,
          // On the way back the holder is the consigner and Acme remains
          // the issuer.
          shipFromPartyName: leg.shipToAddress?.name ?? 'Current holder',
          shipToAddressId: warehouseAddress.id,
          consignerPartyName: leg.shipToAddress?.name ?? 'Current holder',
          consignerGstin: leg.shipToAddress?.gstin ?? null,
          consignerAddress: leg.shipToAddress
            ? `${leg.shipToAddress.addressLines}, ${leg.shipToAddress.city}`
            : null,
          issuerGstin: origin.gstin ?? '',
          /*
           * The same rule as the way out: the place of supply is where this
           * movement terminates, which on the way home is the warehouse it is
           * going back to.
           *
           * It used to read `origin.state` -- the right answer, for the wrong
           * reason. The origin warehouse is where a return terminates only
           * because that is where returns happen to go, and nothing said so;
           * a return addressed to a second warehouse would have been taxed
           * against the first with nothing to catch it.
           */
          placeOfSupplyState: homeward?.state ?? warehouseAddress.state,
          placeOfSupplyCode: homeward?.code ?? '',
          legMaxDurationDays: leg.demoCase.category.legMaxDurationDays,
          // The person at the customer's site is who the carrier asks for.
          pickupContactName: leg.shipToAddress?.contactName ?? null,
          pickupContactPhone: leg.shipToAddress?.contactPhone ?? null,
          status: 'RETURN_REQUESTED',
        },
      })

      await tx.movementLeg.update({ where: { id: legId }, data: { status: 'RETURN_LEG_RAISED' } })
      // By a person or by the clock: either way the demo is over.
      await this.extensions.withdrawWaitingInTx(tx, legId, 'The instrument is being sent home.', actor)

      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'REQUEST_RETURN',
          fromStatus: leg.status,
          toStatus: 'RETURN_LEG_RAISED',
          actorUserId: actor.id,
          payload: { returnLegId: returnLeg.id },
        },
      })
      await tx.legEvent.create({
        data: {
          movementLegId: returnLeg.id,
          eventType: 'LEG_CREATED',
          toStatus: 'RETURN_REQUESTED',
          actorUserId: actor.id,
          payload: { supersedes: legId },
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: returnLeg.id,
        action: 'RETURN_INITIATED',
        actor,
        detail: {
          caseRef: leg.demoCase.caseRef,
          legSequence: returnLeg.legSequence,
          direction,
          derivedFrom: 'destination',
          supersedes: legId,
        },
      })

      /**
       * Zero-touch where the papers allow it: the return challan is attempted
       * in the same act, inside a savepoint so a refusal — the FSR not in yet
       * — leaves the raised return standing with the blocker named rather
       * than failing it.
       */
      let challanNumber: string | null = null
      let challanBlockedOn: string | null = null
      await tx.$executeRawUnsafe('SAVEPOINT dims_auto_return_challan')
      try {
        const stamped = await this.generateReturnChallanInTx(tx, returnLeg.id, actor)
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT dims_auto_return_challan')
        challanNumber = stamped.challanNumber as string
      } catch (error) {
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT dims_auto_return_challan')
        challanBlockedOn = error instanceof Error ? error.message : 'The return challan could not be drawn yet.'
      }

      /**
       * And the booking is finished with, right here.
       *
       * Not at the pickup, and not at the GRN: the requestor's obligation ends
       * when they hand the instrument back to the process. From this moment they
       * are storing it for Sales Admin, who owns the movement home — so their
       * clock stops, their queue clears, and the case stays open because the
       * statutory one has not.
       */
      if (leg.demoRequestId) {
        const fulfilled = await tx.demoRequest.updateMany({
          where: { id: leg.demoRequestId, status: 'APPROVED' },
          data: { status: 'FULFILLED', fulfilledAt: new Date() },
        })
        if (fulfilled.count) {
          await this.audit.record(tx, {
            entityType: 'DemoRequest',
            entityId: leg.demoRequestId,
            action: 'REQUEST_FULFILLED',
            actor,
            detail: { because: 'The return was raised; the instrument is on its way back.', caseRef: leg.demoCase.caseRef },
          })
        }
      }

      /**
       * Told after the challan attempt, not before it, so the notice can say
       * whether the papers are drawn or what they are waiting on. The return
       * leg is the subject: reminders belong to the leg that is live, and the
       * one this supersedes no longer is.
       */
      await this.notifications.notify(tx, 'RETURN_INITIATED', {
        legId: returnLeg.id,
        caseId: leg.demoCaseId,
        caseRef: leg.demoCase.caseRef,
        instrument: leg.demoCase.asset.description1,
        serialNumber: leg.demoCase.asset.serialNumber,
        challanNumber,
        stillMissing: challanBlockedOn,
        actorName: actor.displayName,
        currentlyAt: leg.shipToAddress?.name ?? null,
        city: leg.shipToAddress?.city ?? null,
      })

      return {
        challanNumber,
        challanBlockedOn,
        caseId: leg.demoCaseId,
        caseRef: leg.demoCase.caseRef,
        returnLegId: returnLeg.id,
        legSequence: returnLeg.legSequence,
        direction,
      }
    })
  }

  /**
   * Cancels a leg, and keeps its challan.
   *
   * The CANCEL transition has been in the table since the first migration with
   * nothing able to reach it, so a challan drawn for a demo that fell through
   * could not be cancelled at all — it simply sat there looking live.
   *
   * Three things do not happen here. The number is not released: a gap in a
   * statutory series is the thing a GST officer asks about, and it stays
   * allocated for good. The lines are not deleted: they are what makes the
   * document reproducible. And the stored document is not rewritten — it is
   * marked cancelled, because "keep the original file intact for audit" means
   * the bytes as issued, carrying the rates that stood that day.
   *
   * What DIMS cannot do is cancel the e-way bill or the carrier pickup, both of
   * which live outside it. So it refuses until somebody confirms those are
   * done, which is the whole point of the acknowledgement.
   */
  async cancelLeg(
    legId: string,
    input: { reasonCode: string; note?: string | undefined; externalCancellationsDone: boolean },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction((tx) => this.cancelLegInTx(tx, legId, input, actor))
  }

  /**
   * Cancelling a leg, from inside a transaction that may be doing more.
   *
   * The award of a unit whose return has been raised cancels that return in the
   * same act, and it must not commit one without the other.
   */
  async cancelLegInTx(
    tx: Tx,
    legId: string,
    input: { reasonCode: string; note?: string | undefined; externalCancellationsDone: boolean },
    actor: CurrentUser,
    /**
     * Keep the unit held for the booking. A rollback past the approval sends
     * the booking back to its approver with the same unit, so letting it go
     * would hand somebody else the instrument the approver is deciding about.
     */
    options: { keepReservation?: boolean } = {},
  ) {
    {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: { demoCase: { select: { caseRef: true, status: true } } },
      })
      if (!leg) throw new NotFoundError('That leg')

      const next = applyLegTransition(leg.status as LegStatus, 'CANCEL', {
        cancellationAcknowledgementsComplete: input.externalCancellationsDone,
      })

      const cancelledAt = new Date()
      await tx.movementLeg.update({
        where: { id: legId },
        data: { status: next, cancelledAt, cancelledReasonCode: input.reasonCode },
      })

      // The number stays allocated and is marked so the continuity report can
      // tell a cancelled number from a missing one.
      if (leg.challanNumber) {
        await tx.numberAllocation.updateMany({
          where: { movementLegId: legId },
          data: { status: 'CANCELLED', cancelledAt, cancelledReasonCode: input.reasonCode },
        })
      }

      /**
       * The document is marked, not replaced. Storage is write-once (AP-7), so
       * the bytes stay exactly as they were generated.
       */
      const marked = await tx.generatedDocument.updateMany({
        where: { movementLegId: legId, cancelledAt: null },
        data: {
          cancelledAt,
          cancelledReason: `${input.reasonCode}${input.note ? ` — ${input.note}` : ''} (cancelled by ${actor.displayName})`,
        },
      })

      /**
       * Cancelling a *return* is not the same act as cancelling a dispatch.
       *
       * A forward leg that never left is holding a unit at the warehouse, and
       * releasing its reservation is exactly right. A return leg holds nothing:
       * the instrument is standing at a customer, and the reservation being
       * released belongs to the forward movement that put it there — which is
       * still true. Releasing it marked the unit AVAILABLE on the Chennai shelf
       * while it sat in a lab in Delhi, because AssetStatus.currentLegId still
       * pointed at the forward leg and custody was returned against that.
       *
       * So a return cancellation leaves the reservation alone and instead puts
       * the forward leg back to RELEASED — through the table, like everything
       * else — so the holder is once again the holder.
       */
      const isReturn = leg.direction === 'RETURN'
      let reinstatedLegId: string | null = null

      /**
       * The same is true of an onward leg cancelled before it moved: the holder
       * still has the box. Their leg comes back to RELEASED first, so that when
       * the onward booking's reservation is released below, custody is left
       * where it is — `returnCustody` leaves a unit whose current leg is
       * RELEASED alone. Cancelling an onward leg used to strand the holder's
       * leg at ONWARD_LEG_RAISED and mark the unit available at Chennai.
       */
      const superseded = await tx.movementLeg.findFirst({
        where: {
          demoCaseId: leg.demoCaseId,
          direction: 'FORWARD',
          status: isReturn ? 'RETURN_LEG_RAISED' : 'ONWARD_LEG_RAISED',
          legSequence: { lt: leg.legSequence },
        },
        orderBy: { legSequence: 'desc' },
      })
      if (superseded) {
        const back = applyLegTransition(superseded.status as LegStatus, 'REINSTATE_HOLDER', {
          caseIsOpen: leg.demoCase.status === 'OPEN' || leg.demoCase.status === 'AT_RISK',
        })
        await tx.movementLeg.update({ where: { id: superseded.id }, data: { status: back } })
        await tx.legEvent.create({
          data: {
            movementLegId: superseded.id,
            eventType: 'REINSTATE_HOLDER',
            fromStatus: superseded.status,
            toStatus: back,
            actorUserId: actor.id,
            payload: {
              because: `The ${isReturn ? 'return' : 'onward move'} was cancelled: ${input.reasonCode}`,
              cancelledLegId: legId,
            },
          },
        })
        reinstatedLegId = superseded.id
      }
      if (!isReturn && leg.demoRequestId && !options.keepReservation) {
        await this.reservations.release(tx, leg.demoRequestId, `Leg cancelled: ${input.reasonCode}`)
      }

      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'CANCEL',
          fromStatus: leg.status,
          toStatus: next,
          actorUserId: actor.id,
          payload: { reasonCode: input.reasonCode, note: input.note ?? null, challanNumber: leg.challanNumber },
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'LEG_CANCELLED',
        actor,
        detail: {
          caseRef: leg.demoCase.caseRef,
          reasonCode: input.reasonCode,
          note: input.note ?? null,
          // Said explicitly, because it is the question asked later.
          challanNumber: leg.challanNumber,
          numberReleased: false,
          documentsMarkedCancelled: marked.count,
          ...(reinstatedLegId ? { holderReinstated: reinstatedLegId } : {}),
        },
      })

      return {
        legId,
        caseRef: leg.demoCase.caseRef,
        status: next,
        challanNumber: leg.challanNumber,
        cancelledAt,
        documentsKept: marked.count,
        reinstatedLegId,
      }
    }
  }

  /**
   * Writes an instrument off where it stands, and closes its case.
   *
   * From the business's own sheet: "Item can be marked dead at any stage during
   * a case with required Approvals -> Inventory -1, Case Closed." An instrument
   * dropped at a customer, or condemned by service, does not come back — and
   * until now the only way to record that was to pretend it had returned, which
   * would have stopped the statutory clock on a GRN that never happened.
   *
   * So: the asset leaves the register, the case closes with a reason that is not
   * "received", and the clock is left exactly as it was. A case closed this way
   * is visibly different from one closed by a GRN, because the two mean opposite
   * things to Finance.
   *
   * Sales Admin's to record, and it takes a reason and an acknowledgement — the
   * approval the sheet asks for is the acknowledgement that Finance has been
   * told, since writing an asset off the register is their entry to make.
   */
  async writeOffAsset(
    caseId: string,
    input: { reasonCode: string; note?: string | undefined; financeNotified: boolean },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const demoCase = await tx.demoCase.findUnique({
        where: { id: caseId },
        include: {
          asset: { select: { id: true, assetNumber: true, unitNumber: true, serialNumber: true, description1: true } },
          legs: {
            orderBy: { legSequence: 'asc' },
            select: { id: true, status: true, shipToAddress: { select: { name: true } } },
          },
        },
      })
      if (!demoCase) throw new NotFoundError('That case')
      if (demoCase.status === 'CLOSED') {
        throw new DomainError('ALREADY_CLOSED', `${demoCase.caseRef} is already closed.`)
      }
      if (!input.financeNotified) {
        throw new DomainError(
          'FINANCE_NOT_NOTIFIED',
          'Taking an instrument off the register is a Finance entry. Confirm they have been told before recording it here.',
        )
      }

      const where = demoCase.legs[demoCase.legs.length - 1]?.shipToAddress.name ?? 'an unknown location'

      /**
       * The asset leaves the register. INACTIVE rather than BLOCKED: blocked
       * means it will come back once somebody fixes it, and this one will not.
       *
       * Every unit on the movement the case stands on goes with it. A case
       * closes once, and a unit left behind would stand out on a closed case
       * with nothing left that could bring it home.
       */
      const live = liveLegOf(demoCase.legs)
      const assetIds = live ? await unitsOnMovement(tx, live.id) : [demoCase.assetId]
      await tx.assetStatus.updateMany({
        where: { assetId: { in: assetIds } },
        data: { status: 'INACTIVE', currentCaseId: null, currentLegId: null, blockReasonCode: input.reasonCode },
      })
      await tx.demoAsset.updateMany({ where: { id: { in: assetIds } }, data: { isActive: false } })
      const named = await tx.demoAsset.findMany({
        where: { id: { in: assetIds } },
        select: { id: true, serialNumber: true, assetNumber: true, unitNumber: true },
      })
      const units = assetIds.map((assetId) => unitLabel(named.find((one) => one.id === assetId)!))

      // The clock is not touched. grnAt stays null because nothing was received,
      // and the database would refuse to move it anyway (C-12).
      const closed = await tx.demoCase.update({
        where: { id: caseId },
        data: { status: 'CLOSED', closedAt: new Date(), closedReasonCode: input.reasonCode },
      })

      await tx.caseEvent.create({
        data: {
          demoCaseId: caseId,
          eventType: 'ASSET_WRITTEN_OFF',
          actorUserId: actor.id,
          payload: { reasonCode: input.reasonCode, note: input.note ?? null, lastKnownPlace: where },
        },
      })
      await this.audit.record(tx, {
        entityType: 'DemoCase',
        entityId: caseId,
        action: 'ASSET_WRITTEN_OFF',
        actor,
        detail: {
          caseRef: demoCase.caseRef,
          assetNumber: demoCase.asset.assetNumber,
          serialNumber: demoCase.asset.serialNumber,
          instrument: demoCase.asset.description1,
          // Every unit that left the register, the case's own first: Finance
          // makes an entry for each.
          units,
          reasonCode: input.reasonCode,
          note: input.note ?? null,
          lastKnownPlace: where,
          // Said explicitly: this case did not end with a GRN, and the
          // difference matters to whoever reads the trail later.
          closedWithoutReturn: true,
        },
      })

      await this.notifications.notify(tx, 'ASSET_WRITTEN_OFF', {
        caseId,
        caseRef: demoCase.caseRef,
        assetNumber: demoCase.asset.assetNumber,
        units,
        reason: input.reasonCode,
        currentlyAt: where,
      })

      return {
        caseId,
        caseRef: closed.caseRef,
        status: closed.status,
        closedReasonCode: closed.closedReasonCode,
        assetNumber: demoCase.asset.assetNumber,
        units,
        lastKnownPlace: where,
      }
    })
  }

  /**
   * Closes the case.
   *
   * Deliberately separate from the GRN. The GRN says the instrument is back
   * and stops the statutory clock; closing says the paperwork behind it is
   * complete. Collapsing the two would mean a case closes before anyone has
   * checked, which is exactly the gap the statutory limit exists to catch.
   */
  /**
   * The category's return papers that are still not on the case.
   *
   * Shared by `closeCase`, which refuses on it, and by the GRN, which closes
   * the case when it comes back empty. One query, so the two can never
   * disagree about what "finished" means.
   */
  private async closureEvidenceMissing(
    tx: Tx,
    caseId: string,
    categoryCode: string,
  ): Promise<{ documentTypeCode: string; label: string }[]> {
    const required = await tx.categoryDocumentRequirement.findMany({
      where: { categoryCode, phase: 'RETURN', isMandatory: true },
      include: { documentType: true },
    })
    if (!required.length) return []
    const attached = await tx.attachment.findMany({
      where: { isDeleted: false, movementLeg: { demoCaseId: caseId } },
      select: { documentTypeCode: true },
    })
    const have = new Set(attached.map((one) => one.documentTypeCode))
    return required
      .filter((one) => !have.has(one.documentTypeCode))
      .map((one) => ({ documentTypeCode: one.documentTypeCode, label: one.documentType.label }))
  }

  async closeCase(caseId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const demoCase = await tx.demoCase.findUnique({
        where: { id: caseId },
        include: { legs: { include: { attachments: { where: { isDeleted: false } } } } },
      })
      if (!demoCase) throw new NotFoundError('That case')
      if (demoCase.status === 'CLOSED') {
        throw new DomainError('ALREADY_CLOSED', `${demoCase.caseRef} is already closed.`)
      }
      if (!demoCase.grnAt) {
        throw new DomainError(
          'NOT_RECEIVED',
          'This case has not been received back at the warehouse, so it cannot be closed.',
        )
      }

      const missing = await this.closureEvidenceMissing(tx, caseId, demoCase.categoryCode)
      if (missing.length) {
        throw new DomainError(
          'CLOSURE_EVIDENCE_INCOMPLETE',
          `${missing.map((m) => m.label).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} still missing, so this case cannot be closed.`,
          { documentTypeCodes: missing.map((m) => m.documentTypeCode) },
        )
      }

      const updated = await tx.demoCase.update({
        where: { id: caseId },
        data: { status: 'CLOSED', closedAt: new Date() },
      })
      await tx.caseEvent.create({
        data: { demoCaseId: caseId, eventType: 'CASE_CLOSED', actorUserId: actor.id },
      })
      await this.audit.recordChanges(tx, {
        entityType: 'DemoCase',
        entityId: caseId,
        action: 'CASE_CLOSED',
        actor,
        changes: [{ field: 'status', from: demoCase.status, to: 'CLOSED' }],
      })

      return { id: updated.id, caseRef: updated.caseRef, status: updated.status, closedAt: updated.closedAt }
    })
  }

  /**
   * Generates the challan. This is where the number is allocated — not on
   * approval — so sequence order and challan issue date agree by construction,
   * which is precisely what Finance asked for.
   *
   * The lock is held for exactly this transaction: allocate, register, stamp,
   * queue the render, commit. The PDF is produced afterwards by the outbox.
   */
  async generateChallan(
    legId: string,
    actor: CurrentUser,
    overrides: readonly ChallanTaxOverride[] = [],
  ) {
    return this.prisma.runInTransaction((tx) => this.generateChallanInTx(tx, legId, actor, overrides))
  }

  async generateChallanInTx(
    tx: Tx,
    legId: string,
    actor: CurrentUser,
    overrides: readonly ChallanTaxOverride[] = [],
  ) {
    const leg = await this.legForChallan(tx, legId)
    const template = await tx.documentTemplate.findFirst({
      where: { templateCode: 'DELIVERY_CHALLAN', isActive: true },
      orderBy: { version: 'desc' },
    })
    const assets = this.assetsOnLeg(leg)

    applyLegTransition(leg.status as LegStatus, 'GENERATE_CHALLAN', {
      placeOfSupplyDerivable: !!leg.placeOfSupplyCode,
      issuerGstinResolved: !!leg.issuerGstin,
      templateActive: !!template,
      // An override counts: a product with nothing in the master can still be
      // challanned when the code is typed in, which is the whole point.
      everyLineHasHsnAndGst: this.missingHsnWithOverrides(assets, overrides).length === 0,
    })

    return this.stampChallan(tx, leg, assets, 'CHALLAN_GENERATED', actor, overrides)
  }

  /**
   * The return challan — paper, not movement.
   *
   * Same allocation, same tax, same stamping as a forward challan; it shares
   * stampChallan deliberately, because two copies of the tax computation is
   * two chances for a return challan to disagree with the forward one it
   * mirrors. And it mirrors it literally: the rates come from the forward
   * leg's stamped lines — the rates of record — never re-read from a master
   * that may have changed since.
   *
   * It lands at CHALLAN_GENERATED like its forward twin. The handover to the
   * carrier is a separate recorded fact, with the date the box actually left;
   * a challan that put the leg "in transit" the moment it was printed was a
   * lie with a timestamp. This is also where the moved document gate lives —
   * the de-installation report is what proves the instrument can be boxed.
   */
  async generateReturnChallan(legId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction((tx) => this.generateReturnChallanInTx(tx, legId, actor))
  }

  async generateReturnChallanInTx(tx: Tx, legId: string, actor: CurrentUser) {
    const leg = await this.legForChallan(tx, legId)
    const assets = this.assetsOnLeg(leg)

    // Which papers gate this is the category's decision, held as data (AP-2),
    // and a paper attached to any leg of the case counts — the FSR lands on
    // the forward leg, since that is where the instrument was de-installed.
    const required = await tx.categoryDocumentRequirement.findMany({
      where: { categoryCode: leg.demoCase.categoryCode, phase: 'RETURN', isMandatory: true },
      include: { documentType: true },
    })
    const attachedRows = await tx.attachment.findMany({
      where: { isDeleted: false, movementLeg: { demoCaseId: leg.demoCaseId } },
      select: { documentTypeCode: true },
    })
    const attached = new Set(attachedRows.map((a) => a.documentTypeCode))
    const missing = required.filter((r) => !attached.has(r.documentTypeCode))

    // Named first, so the refusal says which paper. The state machine still
    // has the final word on whether the transition exists at all.
    if (missing.length) {
      throw new DomainError(
        'RETURN_DOCUMENTS_MISSING',
        `${missing.map((m) => m.documentType.label).join(' and ')} ${missing.length === 1 ? 'has' : 'have'} to be attached before the return challan can be drawn.`,
        { documentTypeCodes: missing.map((m) => m.documentTypeCode) },
      )
    }

    /**
     * Out of the customer's rack before it can be in a crate.
     *
     * Where the instrument was installed, somebody has to have taken it out —
     * and that is a physical fact, not a paper. A unit nobody installed has
     * nothing to de-install, which is the plug-and-play case: gating it on an
     * engineer's visit would strand exactly the instrument that sits at a
     * customer for four months.
     *
     * The FSR is still required where the category asks for it — that is the
     * document check above, and the two are deliberately separate.
     */
    const heldLeg = await tx.movementLeg.findFirst({
      where: { demoCaseId: leg.demoCaseId, direction: 'FORWARD' },
      orderBy: { legSequence: 'desc' },
      select: { installedAt: true, deInstalledAt: true },
    })
    const deInstallationComplete = !heldLeg?.installedAt || !!heldLeg.deInstalledAt
    if (!deInstallationComplete) {
      throw new DomainError(
        'NOT_DEINSTALLED',
        'It is still installed at the customer. Record the de-installation and the return challan will draw itself.',
      )
    }

    // The rates of record: what the forward challan carried, asset by asset.
    const forward = await tx.movementLeg.findFirst({
      where: { demoCaseId: leg.demoCaseId, direction: 'FORWARD', challanNumber: { not: null } },
      orderBy: { legSequence: 'desc' },
      include: { lines: true },
    })
    const overrides: ChallanTaxOverride[] = (forward?.lines ?? [])
      .filter((l) => l.assetId)
      .map((l) => ({
        assetId: l.assetId!,
        hsnCode: l.hsnCode,
        gstRate: l.gstRate.toString(),
        reason: `Rates of record from ${forward!.challanNumber}`,
      }))

    applyLegTransition(leg.status as LegStatus, 'GENERATE_RETURN_CHALLAN', {
      deInstallationComplete, // proven above, by name
      placeOfSupplyDerivable: !!leg.placeOfSupplyCode,
      everyLineHasHsnAndGst: this.missingHsnWithOverrides(assets, overrides).length === 0,
    })

    return this.stampChallan(tx, leg, assets, 'CHALLAN_GENERATED', actor, overrides)
  }

  private async legForChallan(tx: Tx, legId: string) {
    const leg = await tx.movementLeg.findUnique({
      where: { id: legId },
      include: {
        demoCase: { include: { category: true, asset: { include: { product: true } } } },
        shipToAddress: true,
        demoRequest: {
          include: {
            reservations: {
              where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
              include: { asset: { include: { product: true } } },
            },
          },
        },
      },
    })
    if (!leg) throw new NotFoundError('That leg')
    if (leg.challanNumber) {
      throw new DomainError('ALREADY_GENERATED', `This leg already carries challan ${leg.challanNumber}.`)
    }
    return leg
  }

  private assetsOnLeg(leg: Awaited<ReturnType<CasesService['legForChallan']>>) {
    const reserved = leg.demoRequest?.reservations.map((r) => r.asset) ?? []
    return reserved.length ? reserved : [leg.demoCase.asset]
  }

  /**
   * Which assets still have no HSN and no GST rate — after overrides.
   *
   * An override satisfies the gate, because a code typed by Sales Admin from
   * SAP is as good a code as one that arrived in a spreadsheet, and refusing it
   * would mean waiting for a master-data upload to raise an urgent challan.
   */
  private missingHsnWithOverrides(
    assets: readonly { id: string; product: { catalogueNumber: string; hsnCode: string | null; gstRate: unknown } }[],
    overrides: readonly ChallanTaxOverride[],
  ) {
    return assets.filter((asset) => {
      const override = overrides.find((o) => o.assetId === asset.id)
      const hsn = override?.hsnCode ?? asset.product.hsnCode
      const rate = override?.gstRate ?? asset.product.gstRate
      return !hsn || rate === null || rate === undefined
    })
  }

  /**
   * Allocates the number, writes the lines and stamps the leg. Shared by the
   * forward and return challans so the tax and the document are produced by
   * one code path.
   */
  private async stampChallan(
    tx: Tx,
    leg: Awaited<ReturnType<CasesService['legForChallan']>>,
    assets: Awaited<ReturnType<CasesService['legForChallan']>>['demoCase']['asset'][],
    nextStatus: LegStatus,
    actor: CurrentUser,
    overrides: readonly ChallanTaxOverride[] = [],
  ) {
    const legId = leg.id
    const origin = await this.origin.originWarehouse(tx)
    const missingHsn = this.missingHsnWithOverrides(assets, overrides)

    if (missingHsn.length) {
      throw new DomainError(
        'HSN_MISSING',
        `HSN code missing for ${missingHsn.map((a) => a.product.catalogueNumber).join(', ')}. A challan cannot be generated without it.`,
        { catalogueNumbers: missingHsn.map((a) => a.product.catalogueNumber) },
      )
    }

    {
      // Tax is computed once, here, and stored per line — so the document is
      // reproducible byte-for-byte years later after rates have changed.
      const type = supplyType(leg.issuerGstin.slice(0, 2), leg.placeOfSupplyCode)


      const lines = assets.map((asset, index) => {
        const valuation = resolveValuation({
          netBookValue: asset.netBookValue.toString(),
          valueForMovement:
            asset.valueForMovement?.toString() ?? null,
        })

        /**
         * Typed value first, master second.
         *
         * Whatever lands on the line is the rate of record: the document has to
         * be reproducible years later, after the master has moved on and after
         * whoever typed this has left. So the override is stored on the line,
         * not resolved again at render time.
         */
        const override = overrides.find((o) => o.assetId === asset.id)
        const hsnCode = override?.hsnCode ?? asset.product!.hsnCode!
        const gstRate = override?.gstRate ?? asset.product!.gstRate!.toString()
        const overridden =
          (override?.hsnCode && override.hsnCode !== asset.product?.hsnCode) ||
          (override?.gstRate && override.gstRate !== asset.product?.gstRate?.toString())

        /*
         * Cess is the master's alone — it is not one of the two values a desk
         * may type at challan time, because nobody at a desk is in a position
         * to know that an HSN has acquired a compensation cess. Absent means
         * none, which is the answer for every instrument DIMS moves.
         */
        const cessRate = asset.product?.cessRate?.toString() ?? null
        const tax = computeLineTax({ taxableValue: valuation.unitValue, gstRate, cessRate }, type)
        return { asset, index, valuation, hsnCode, gstRate, tax, override, overridden: !!overridden }
      })

      const totals = sumLegTotals(
        lines.map((l) => ({ taxableValue: l.valuation.unitValue, tax: l.tax })),
      )

      // Allocate inside this transaction. A rollback below returns the number.
      const seriesCode = seriesCodeFor(leg.direction)
      const now = new Date()
      const allocation = await this.numbering.allocate(tx, {
        seriesCode,
        at: now,
        allocatedByUserId: actor.id,
        movementLegId: leg.id,
      })

      await tx.movementLegLine.createMany({
        data: lines.map((l) => ({
          movementLegId: leg.id,
          lineNumber: l.index + 1,
          assetId: l.asset.id,
          productId: l.asset.productId!,
          description: l.asset.description1,
          serialNumber: l.asset.serialNumber,
          quantity: 1,
          valuationSource: l.valuation.source,
          unitValue: l.valuation.unitValue.toString(),
          taxableValue: l.valuation.unitValue.toString(),
          hsnCode: l.hsnCode,
          gstRate: l.gstRate,
          /**
           * Why this line does not match the master.
           *
           * Blank when it does. When it does not, this is the sentence an
           * auditor reads two years later asking why the rate on the challan is
           * not the rate in the product master.
           */
          overrideReason: l.overridden
            ? `HSN ${l.hsnCode} at ${l.gstRate}% entered by ${actor.displayName}` +
              (l.override?.reason ? ` — ${l.override.reason}` : '') +
              ` (master held ${l.asset.product?.hsnCode ?? 'nothing'} at ${l.asset.product?.gstRate?.toString() ?? 'no rate'})`
            : null,
          cgstRate: l.tax.cgstRate.toString(),
          cgstAmount: l.tax.cgstAmount.toString(),
          sgstRate: l.tax.sgstRate.toString(),
          sgstAmount: l.tax.sgstAmount.toString(),
          igstRate: l.tax.igstRate.toString(),
          igstAmount: l.tax.igstAmount.toString(),
          lineTotal: l.tax.lineTotal.toString(),
        })),
      })

      const updated = await tx.movementLeg.update({
        where: { id: legId },
        data: {
          challanNumber: allocation.formattedNumber,
          challanDate: now,
          status: nextStatus,
          consignerPartyName: leg.consignerPartyName || origin?.name || 'Acme Life Sciences India Pvt Ltd',
          totalTaxable: totals.totalTaxable.toString(),
          totalCgst: totals.totalCgst.toString(),
          totalSgst: totals.totalSgst.toString(),
          totalIgst: totals.totalIgst.toString(),
          totalCess: totals.totalCess.toString(),
          totalInclTax: totals.totalInclTax.toString(),
        },
      })

      /**
       * The document as issued, written once and never rewritten.
       *
       * "Keep it as a record… the original file intact for audit" (46:57). The
       * PDF renderer does not exist yet, so what is stored is the challan's own
       * data — parties, lines, the HSN codes and rates that stood at this
       * moment, the totals and the remark — hashed, so it can be proved
       * unaltered years later. When the renderer lands it writes version 2
       * against this row via supersedesId rather than replacing it.
       *
       * This matters most for a cancelled challan: the rates on it may since
       * have changed in the master, and the question an auditor asks is what
       * the document said on the day it was issued.
       */
      const snapshot = {
        challanNumber: allocation.formattedNumber,
        seriesCode,
        issuedAt: now.toISOString(),
        issuedBy: actor.displayName,
        direction: leg.direction,
        caseRef: leg.demoCase.caseRef,
        legSequence: leg.legSequence,
        supplyType: type,
        placeOfSupply: { state: leg.placeOfSupplyState, code: leg.placeOfSupplyCode },
        // Three party blocks, not two: on a customer-to-customer leg the
        // consigner is the holding customer while Acme remains the issuer.
        consigner: {
          name: leg.consignerPartyName || origin?.name,
          gstin: leg.consignerGstin,
          address: leg.consignerAddress,
          // Who the carrier asks for at the pickup — the desk's answer, else
          // the warehouse's named person on a first leg.
          contactName: leg.pickupContactName ?? (leg.shipFromLocationId ? origin?.contactName : null) ?? null,
          contactPhone: leg.pickupContactPhone ?? (leg.shipFromLocationId ? origin?.contactPhone : null) ?? null,
        },
        /*
         * The letterhead the challan is drawn on, as it stood this moment:
         * copied, not referenced, so a challan prints the letterhead of the day
         * it was issued. See `domain/letterhead.ts`.
         */
        letterhead: letterheadOf(origin),
        issuer: {
          // Drawn at approval like the letterhead, so a change reaches the next challan only.
          name: origin ? challanIssuerName(origin) : undefined,
          gstin: leg.issuerGstin,
          address: origin ? `${origin.addressLines}, ${origin.city}, ${origin.state} ${origin.pincode ?? ''}`.trim() : null,
          contactName: origin?.contactName ?? null,
          contactPhone: origin?.contactPhone ?? null,
        },
        consignee: {
          name: leg.shipToAddress.name,
          gstin: leg.shipToAddress.gstin,
          address: `${leg.shipToAddress.addressLines}, ${leg.shipToAddress.city}, ${leg.shipToAddress.state} ${leg.shipToAddress.pincode ?? ''}`.trim(),
          contactName: leg.shipToAddress.contactName,
          contactPhone: leg.shipToAddress.contactPhone,
        },
        lines: lines.map((l) => ({
          lineNumber: l.index + 1,
          description: l.asset.description1,
          catalogueNumber: l.asset.product?.catalogueNumber ?? null,
          serialNumber: l.asset.serialNumber,
          hsnCode: l.hsnCode,
          gstRate: l.gstRate,
          quantity: 1,
          unitValue: l.valuation.unitValue.toString(),
          taxableValue: l.valuation.unitValue.toString(),
          cgstRate: l.tax.cgstRate.toString(),
          cgst: l.tax.cgstAmount.toString(),
          sgstRate: l.tax.sgstRate.toString(),
          sgst: l.tax.sgstAmount.toString(),
          igstRate: l.tax.igstRate.toString(),
          igst: l.tax.igstAmount.toString(),
          cessRate: l.tax.cessRate.toString(),
          cess: l.tax.cessAmount.toString(),
          lineTotal: l.tax.lineTotal.toString(),
          valuationSource: l.valuation.source,
          overriddenFromMaster: l.overridden,
        })),
        totals: {
          taxable: totals.totalTaxable.toString(),
          cgst: totals.totalCgst.toString(),
          sgst: totals.totalSgst.toString(),
          igst: totals.totalIgst.toString(),
          cess: totals.totalCess.toString(),
          inclTax: totals.totalInclTax.toString(),
        },
        remark:
          'This is a Demo Item for Demonstration purpose. Not for sale and mentioned value is depreciated and for transit purpose only',
      }

      const stored = await this.storage.put(
        this.storage.pathForChallan(allocation.formattedNumber, 1),
        Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8'),
      )

      await tx.generatedDocument.create({
        data: {
          entityType: 'MovementLeg',
          entityId: legId,
          movementLegId: legId,
          documentTypeCode: 'DELIVERY_CHALLAN',
          copyLabel: 'ORIGINAL',
          blobPath: stored.blobPath,
          // JSON until the renderer exists. The row, the hash and the version
          // chain are the same either way.
          contentType: 'application/json',
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
          generatedByUserId: actor.id,
          version: 1,
        },
      })

      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'CHALLAN_GENERATED',
          fromStatus: leg.status,
          toStatus: nextStatus,
          actorUserId: actor.id,
          payload: { challanNumber: allocation.formattedNumber, seriesCode, documentSha256: stored.sha256 },
        },
      })

      /**
       * An overridden rate gets its own audit line, not just a note on a line
       * item. "Who changed the GST on this challan and to what" is a question
       * with a statutory edge, and it should be answerable from the trail alone.
       */
      for (const line of lines.filter((l) => l.overridden)) {
        await this.audit.record(tx, {
          entityType: 'MovementLeg',
          entityId: legId,
          action: 'CHALLAN_TAX_OVERRIDDEN',
          actor,
          detail: {
            challanNumber: allocation.formattedNumber,
            catalogueNumber: line.asset.product?.catalogueNumber ?? line.asset.assetNumber,
            usedHsn: line.hsnCode,
            usedGstRate: line.gstRate,
            masterHsn: line.asset.product?.hsnCode ?? null,
            masterGstRate: line.asset.product?.gstRate?.toString() ?? null,
            reason: line.override?.reason ?? null,
          },
        })
      }
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'CHALLAN_GENERATED',
        actor,
        detail: {
          challanNumber: allocation.formattedNumber,
          seriesCode,
          direction: leg.direction,
          totalInclTax: totals.totalInclTax.toString(),
          supplyType: type,
        },
      })

      // Rendering happens after commit. If it fails the number is still
      // correctly allocated and the challan is regenerable from stored data.
      await this.outbox.enqueue(tx, 'RENDER_CHALLAN_PDF', { legId, challanNumber: allocation.formattedNumber })

      return {
        challanNumber: allocation.formattedNumber,
        direction: leg.direction,
        seriesCode,
        supplyType: type,
        totals: {
          taxable: totals.totalTaxable.toString(),
          cgst: totals.totalCgst.toString(),
          sgst: totals.totalSgst.toString(),
          igst: totals.totalIgst.toString(),
          inclTax: totals.totalInclTax.toString(),
        },
        requiresEwayBill: requiresEwayBill(totals.totalTaxable, await this.settings.ewayBillThreshold()),
        leg: updated,
      }
    }
  }

  /** Records the e-way bill number raised on the PwC portal. */
  /**
   * The e-way bill's number, written in the caller's transaction — the one that
   * files its paper. The controller holds both halves: the bytes go down first,
   * then the attachment and the number land together or not at all.
   */
  async recordEwayBillInTx(tx: Tx, legId: string, ewayBillNumber: string, actor: CurrentUser) {
    const leg = await tx.movementLeg.findUnique({ where: { id: legId } })
    if (!leg) throw new NotFoundError('That leg')
    if (leg.status === 'CANCELLED' || leg.status === 'REJECTED') {
      throw new DomainError('WRONG_STATE', 'This movement was cancelled, so its e-way bill cannot change.')
    }

    const updated = await tx.movementLeg.update({
      where: { id: legId },
      data: {
        ewayBillNumber,
        // When the portal actually gave us one. The stamp used to be written
        // at challan time, by a sheet the system raised asking somebody to go
        // and get a number; the number arriving is the real event.
        ...(leg.ewayBillRequestedAt ? {} : { ewayBillRequestedAt: new Date() }),
      },
    })
    await this.audit.recordChanges(tx, {
      entityType: 'MovementLeg',
      entityId: legId,
      action: 'EWAY_BILL_RECORDED',
      actor,
      changes: [{ field: 'ewayBillNumber', from: leg.ewayBillNumber, to: ewayBillNumber }],
    })
    return updated
  }

  /**
   * A requestor asking to cancel after dispatch. Nothing moves here: the ask
   * is stamped on the leg and Sales Admin resolves it — release the
   * instrument where it stands (available to promise from there) or bring it
   * straight back. "Available at the origin" is the return's end state, not a
   * third custody anybody can write.
   */
  async requestCancellation(legId: string, note: string | undefined, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: { demoCase: { select: { caseRef: true, requestorUserId: true, requests: CASE_OWNERS_SELECT.requests } } },
      })
      if (!leg) throw new NotFoundError('That leg')
      assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'ask to cancel it')
      const postDispatch = ['DISPATCHED', 'DELIVERED', 'INSTALLED', 'IN_USE', 'DUE_SOON', 'OVERDUE', 'RELEASED']
      if (!postDispatch.includes(leg.status)) {
        throw new DomainError(
          'NOT_CANCELLABLE_HERE',
          'Before dispatch a booking is withdrawn, not cancelled — use withdraw on the request itself.',
        )
      }
      if (leg.cancellationRequestedAt) {
        throw new DomainError('ALREADY_ASKED', 'A cancellation has already been asked for on this movement.')
      }

      const updated = await tx.movementLeg.update({
        where: { id: legId },
        data: {
          cancellationRequestedAt: new Date(),
          cancellationRequestedByUserId: actor.id,
          cancellationNote: note ?? null,
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'CANCELLATION_REQUESTED',
        actor,
        detail: { caseRef: leg.demoCase.caseRef, note: note ?? null },
      })
      await this.notifications.notify(tx, 'CANCELLATION_REQUESTED', {
        legId,
        caseId: leg.demoCaseId,
        caseRef: leg.demoCase.caseRef,
        actorName: actor.displayName,
        note: note ?? null,
      })
      return { legId: updated.id, caseRef: leg.demoCase.caseRef, cancellationRequestedAt: updated.cancellationRequestedAt }
    })
  }

  /**
   * Delivery, confirmed by the person who received it.
   *
   * Ownership is the guard: the case's requestor is standing next to the box,
   * Sales Admin can record it on their behalf, and nobody else has any
   * business saying an instrument arrived. The date is editable and honest —
   * never in the future, never before the dispatch it follows.
   */
  async confirmDelivery(
    legId: string,
    at: string | undefined,
    actor: CurrentUser,
    /**
     * The number Case Log India gave back, when there is one by now.
     *
     * Jorja: after "Confirm it arrived", always ask for it, as optional. The
     * arrival is the moment somebody is standing next to the box with the
     * engineer's visit on their mind, and the number is what that visit is
     * booked under.
     */
    serviceCaseNumber?: string | undefined,
    /**
     * The installation too, where the engineer has been by the time anybody
     * says it arrived (28-Sep: "Tell us what you know; the rest is worked
     * out"). An installation date alone sets the delivery to the same day.
     * One transaction, so a refused installation leaves the delivery unsaid.
     */
    installedOn?: string | undefined,
  ) {
    const leg = await this.prisma.movementLeg.findUnique({
      where: { id: legId },
      select: {
        demoCase: {
          select: {
            requestorUserId: true,
            requests: CASE_OWNERS_SELECT.requests,
            asset: { select: { product: { select: { requiresInstallation: true } } } },
          },
        },
      },
    })
    if (!leg) throw new NotFoundError('That leg')
    assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'confirm the delivery')
    const number = serviceCaseNumber?.trim()
    const arrived = at || installedOn
    // A plug-and-play unit is never installed: its clock started at the delivery.
    const installs = !!installedOn && leg.demoCase.asset.product?.requiresInstallation !== false
    if (installs && installedOn && at && new Date(installedOn).getTime() < new Date(at).getTime()) {
      throw new DomainError('DATE_BEFORE_PREDECESSOR', 'It cannot have been installed before it arrived.')
    }
    return this.prisma.runInTransaction(async (tx) => {
      const delivered = await this.advanceInTx(
        tx,
        legId,
        'CONFIRM_DELIVERY',
        { ...(arrived ? { at: arrived } : {}), ...(number ? { serviceCaseNumber: number } : {}) },
        actor,
      )
      if (!installs) return delivered
      return this.advanceInTx(tx, legId, 'RECORD_INSTALLATION', { installedAt: installedOn }, actor)
    })
  }

  /**
   * Installation complete, recorded by whoever actually knows.
   *
   * Either the requestor — they are standing next to it — or Sales Admin, who
   * chases it when the requestor has moved on to the next thing. Both, because
   * this event is what starts the demo clock, and a clock that only one person
   * can start is a clock that sometimes never starts.
   *
   * This used to be an unguarded route: any signed-in person could record an
   * installation against anybody's case.
   */
  async recordInstallation(
    legId: string,
    input: { at?: string | undefined; workOrderNumber?: string | undefined },
    actor: CurrentUser,
  ) {
    const leg = await this.prisma.movementLeg.findUnique({
      where: { id: legId },
      select: { demoCase: { select: { requestorUserId: true, requests: CASE_OWNERS_SELECT.requests } } },
    })
    if (!leg) throw new NotFoundError('That leg')
    assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'record the installation')
    return this.advance(
      legId,
      'RECORD_INSTALLATION',
      {
        ...(input.at ? { installedAt: input.at } : {}),
        // The work order the engineer raises. Quoted whenever anybody asks why
        // an instrument has been at a site for a month, so it belongs on the leg.
        ...(input.workOrderNumber ? { workOrderNumber: input.workOrderNumber } : {}),
      },
      actor,
    )
  }

  /** Moves a leg along its state machine, with the guards that apply. */
  async advance(
    legId: string,
    trigger: Parameters<typeof applyLegTransition>[1],
    payload: Record<string, unknown>,
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction((tx) => this.advanceInTx(tx, legId, trigger, payload, actor))
  }

  /**
   * The same move, in the caller's transaction.
   *
   * `late` is a movement recorded after it had gone ("It has already gone"):
   * the papers the dispatch gate asks for are not asked for again, because
   * refusing to record a box that has left leaves DIMS saying it is still
   * on the shelf. What it went without is kept as a flag by `recordGone`,
   * never waved away.
   */
  async advanceInTx(
    tx: Tx,
    legId: string,
    trigger: Parameters<typeof applyLegTransition>[1],
    payload: Record<string, unknown>,
    actor: CurrentUser,
    late?: { readonly bookedAt?: Date | undefined } | undefined,
  ) {
    const leg = await tx.movementLeg.findUnique({
      where: { id: legId },
      include: {
        /**
         * The product, because whether it needs installing decides which
         * event starts the demo allowance — and the requests, because a
         * return dispatch is the holder's to record and `ownersOfCase`
         * answers with the case's requestor alone when they are missing.
         */
        demoCase: {
          include: {
            asset: { select: { product: { select: { requiresInstallation: true } } } },
            requests: CASE_OWNERS_SELECT.requests,
            category: { select: { name: true, requiresInstallationCase: true } },
          },
        },
      },
    })
    if (!leg) throw new NotFoundError('That leg')

    /**
     * One dispatch door, two directions. The table needs two rows because
     * one (from, trigger) pair has one destination, but no caller should
     * have to know that — the leg's own direction picks the row (C-11: the
     * direction was derived once, at creation, and decides everything).
     */
    if (trigger === 'CONFIRM_DISPATCH' && leg.direction === 'RETURN') {
      trigger = 'RECORD_RETURN_DISPATCH'
    }

    /**
     * Who may say the box has gone.
     *
     * Recording a fact is not starting a movement, and on the way home the
     * person who watched the carrier take it away is the holder, standing
     * next to it. Making them wait for the desk to type what they saw is how
     * a return sits unrecorded for a week.
     *
     * Outbound is the desk's alone: that box leaves a warehouse nobody else
     * is standing in.
     */
    if (trigger === 'RECORD_RETURN_DISPATCH') {
      assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'record the dispatch')
    } else if (trigger === 'CONFIRM_DISPATCH') {
      assertIsTheDesk(actor, 'record a dispatch out of Chennai')
    }

    const threshold = await this.settings.ewayBillThreshold()
    const needsEway = new Decimal(leg.totalTaxable.toString()).greaterThan(threshold)

    /*
     * The papers the GRN looks for.
     *
     * Read once, here, rather than in the branch below: the transition table
     * is given every fact it may test, and a guard that could not be
     * answered would refuse for the wrong reason.
     */
    const filed = new Set(
      (
        await tx.attachment.findMany({
          where: { movementLegId: legId, isDeleted: false },
          select: { documentTypeCode: true },
        })
      ).map((one) => one.documentTypeCode),
    )

    const next = applyLegTransition(leg.status as LegStatus, trigger, {
      ewayBillRecordedIfRequired: !!late || !needsEway || !!leg.ewayBillNumber,
      docketSent: !!late || !!leg.docketSentAt,
      carrierAndTokenPresent:
        !!(payload.carrierCode ?? leg.carrierCode) &&
        !!(payload.awbNumber ?? leg.awbNumber ?? payload.carrierToken ?? leg.carrierToken),
      grnEvidenceRefPresent: !!payload.grnEvidenceRef,
      verificationResultRecorded: !!payload.grnVerificationResult,
      waybillSlipAttached: filed.has('WAYBILL_SLIP'),
      ewayBillOnFileIfRequired: !needsEway || filed.has('EWAY_BILL_COPY') || filed.has('EWAY_BILL_PART_B'),
      installationDateNotInFuture: !payload.installedAt || new Date(payload.installedAt as string) <= new Date(),
      uploadedFileIsPdf: true,
    })

    // Only the keys named here reach the leg row. Spreading the whole
    // payload meant an unknown key crashed Prisma — the GRN block reason did
    // exactly that. Keys not named are consumed by the transition logic
    // (dates, custody) or dropped.
    const allowedWrites = TRIGGER_WRITES[trigger] ?? []
    const data: Record<string, unknown> = { status: next }
    for (const key of allowedWrites) {
      if (payload[key] !== undefined) data[key] = payload[key]
    }
    const caseUpdates: Record<string, unknown> = {}

    if (trigger === 'CONFIRM_DISPATCH') {
      const at = recordedDate(payload.at)
      data.dispatchedAt = at
      // The demo window is NOT set here any more. It begins when the
      // instrument is installed and working, which is what the category's
      // allowance was always measured against; dispatching only starts the
      // statutory clock below. See RECORD_INSTALLATION.
      // Every unit in the box goes, not only the one the case is named for.
      await moveTheUnits(tx, leg.id, { status: 'IN_TRANSIT_OUT', currentCaseId: leg.demoCaseId, currentLegId: leg.id })
      // The case clock starts on the FIRST dispatch and never again (C-12).
      // A backdated dispatch starts it from the day the truck actually left
      // — the initial write is legal; the DB trigger refuses only changes.
      if (!leg.demoCase.firstDispatchedAt) {
        caseUpdates.firstDispatchedAt = at
        caseUpdates.statutoryDueDate = new Date(at.getTime() + leg.demoCase.statutoryLimitDays * 86_400_000)
      }
    }

    /**
     * The pickup, booked outside DIMS and recorded here.
     *
     * This stamp used to be written when the challan was drawn, as though
     * approving something booked a truck. Nothing was booked: somebody had to
     * go to the carrier and come back with a waybill number, which is exactly
     * what this trigger carries.
     */
    if (trigger === 'RECORD_CARRIER_TOKEN') {
      // The booking's own moment. The rail read the request's stamp as the
      // booking, so a pickup somebody had only asked for showed as booked.
      data.pickupBookedAt = late?.bookedAt ?? new Date()
      // The day the carrier said it would come: a plan, so it may be ahead.
      if (payload.pickupDate !== undefined && payload.pickupDate !== null && payload.pickupDate !== '') {
        data.pickupDate = plannedDay(payload.pickupDate)
      }
    }

    if (trigger === 'RECORD_RETURN_DISPATCH') {
      // The return twin: the box is with the carrier heading home. The case
      // clock is untouched — only the first dispatch and the GRN write it.
      data.dispatchedAt = recordedDate(payload.at)
      await moveTheUnits(tx, leg.id, { status: 'IN_TRANSIT_IN', currentCaseId: leg.demoCaseId, currentLegId: leg.id })
    }

    if (trigger === 'CONFIRM_DELIVERY') {
      const at = recordedDate(payload.at, leg.dispatchedAt)
      data.deliveredAt = at

      /*
       * The case log number, where the arrival brought one.
       *
       * A number means the call was logged, so a call nobody recorded is
       * stamped as logged now — when DIMS learned of it. Refused for a
       * purpose that needs no case log rather than kept, because a number
       * nobody will look for is a number somebody will one day trust.
       */
      if (typeof payload.serviceCaseNumber === 'string') {
        if (!leg.demoCase.category.requiresInstallationCase) {
          throw new DomainError('CASE_LOG_NOT_NEEDED', `${leg.demoCase.category.name} needs no case log.`)
        }
        data.serviceCaseNumber = payload.serviceCaseNumber
        if (!leg.caseLogRequestedAt) data.caseLogRequestedAt = new Date()
      }
      await moveTheUnits(tx, leg.id, { status: 'AT_DESTINATION' })

      /**
       * Delivery starts the clock on an instrument nobody has to install.
       *
       * A plug-and-play unit is a demo the moment it is unboxed — no engineer
       * is coming, so waiting for an installation that will never be recorded
       * means the allowance never starts and the requestor is never promised
       * anything. That is the case that sits at a customer for four months
       * with no date on it.
       *
       * Anything that does need installing keeps its clock at the
       * installation, and silence in the asset register reads as "needs
       * installing": a clock that starts late is a promise kept, one that
       * starts early is a promise broken.
       */
      if (leg.demoCase.asset.product?.requiresInstallation === false) {
        await startTheDemoClock(tx, this.settings, leg, at, data)
      }
    }

    /**
     * Installation complete — where the demo window actually begins.
     *
     * The category's allowance was never a shipping allowance: 45 days of a
     * trial means 45 days of somebody using the instrument, and the days it
     * spent in a truck or standing in a crate at reception are not that. So
     * this is the moment both promises are written — the leg's due date and
     * the one the requestor sees — and until it happens neither exists.
     *
     * Dated no earlier than the delivery and never in the future, which is
     * what makes the statutory clock structurally older than this one: it
     * started at dispatch, and dispatch cannot follow delivery either.
     */
    if (trigger === 'RECORD_INSTALLATION') {
      const at = recordedDate(payload.installedAt, leg.deliveredAt)
      data.installedAt = at
      await startTheDemoClock(tx, this.settings, leg, at, data)
    }

    let closedHere = false
    if (trigger === 'RECORD_GRN') {
      data.grnRecordedAt = new Date()
      // The GRN is the box's: a block reason recorded on it holds every unit
      // that came home in it, and each is released on its own afterwards.
      await moveTheUnits(tx, leg.id, {
        status: payload.blockReasonCode ? 'BLOCKED' : 'AVAILABLE',
        blockReasonCode: (payload.blockReasonCode as string) ?? null,
        currentCaseId: null,
        currentLegId: null,
      })
      /*
       * GRN at the origin warehouse stops the statutory clock, and closes
       * the case when there is nothing left owed.
       *
       * Closure is still a real gate on the category's return papers
       * (blueprint 5.2) — a case missing an engineer's report stays open, and
       * that queue is worth working. But a case whose papers are all in was
       * sitting received-but-not-closed waiting for somebody to press a
       * button that could not refuse, which made "what is still out" wrong
       * for as long as it took them. Jorja asked for it to close itself, and
       * the only honest reading of that is: when it can.
       */
      if (leg.direction === 'RETURN' && !leg.demoCase.grnAt) {
        caseUpdates.grnAt = new Date()
        const owed = await this.closureEvidenceMissing(tx, leg.demoCaseId, leg.demoCase.categoryCode)
        if (!owed.length && leg.demoCase.status !== 'CLOSED') {
          caseUpdates.status = 'CLOSED'
          caseUpdates.closedAt = new Date()
          closedHere = true
        }
      }
    }

    const updated = await tx.movementLeg.update({ where: { id: legId }, data: data as never })


    if (Object.keys(caseUpdates).length) {
      await tx.demoCase.update({ where: { id: leg.demoCaseId }, data: caseUpdates as never })
      await tx.caseEvent.create({
        data: {
          demoCaseId: leg.demoCaseId,
          eventType: caseUpdates.grnAt ? 'CASE_GRN_RECORDED' : 'CASE_CLOCK_STARTED',
          actorUserId: actor.id,
        },
      })
      if (closedHere) {
        await tx.caseEvent.create({
          data: { demoCaseId: leg.demoCaseId, eventType: 'CASE_CLOSED', actorUserId: actor.id },
        })
        await this.audit.recordChanges(tx, {
          entityType: 'DemoCase',
          entityId: leg.demoCaseId,
          action: 'CASE_CLOSED',
          actor,
          changes: [{ field: 'status', from: leg.demoCase.status, to: 'CLOSED' }],
        })
      }
    }

    await tx.legEvent.create({
      data: {
        movementLegId: legId,
        eventType: trigger,
        fromStatus: leg.status,
        toStatus: next,
        actorUserId: actor.id,
        payload: payload as never,
      },
    })
    await this.audit.recordChanges(tx, {
      entityType: 'MovementLeg',
      entityId: legId,
      action: trigger,
      actor,
      changes: [{ field: 'status', from: leg.status, to: next }],
    })

    return updated
  }

  /**
   * The pickup request, drawn by the desk and sent by a person.
   *
   * It is what Sales Admin sends to Blue Dart to be given a booking token, so
   * it exists before any carrier reference does — it cannot ride the docket,
   * which refuses until a booking is named. DIMS draws it because every fact on
   * it is already here; a person sends it because DIMS has not booked anything.
   *
   * The four facts the form carries and the leg did not — boxes, weight, air or
   * road, who to ask for — are written to the leg here, audited field by field.
   * The form is a stored snapshot like the challan: written once, hashed,
   * version-chained when it is drawn again with different facts.
   */
  async drawPickupForm(
    legId: string,
    facts: {
      boxCount?: number | null
      approxWeightKg?: number | null
      dispatchMode?: 'AIR' | 'ROAD' | null
      pickupContactName?: string | null
      pickupContactPhone?: string | null
      /** Where the docket reaches whoever hands it over. */
      pickupContactEmail?: string | null
      /** Who is being asked. The form prints our account code with them. */
      carrierCode?: string | null
    },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: {
          demoCase: { include: { asset: { select: { description1: true, serialNumber: true } } } },
          shipToAddress: true,
          documents: { where: { documentTypeCode: 'CARRIER_PICKUP_REQUEST' }, orderBy: { version: 'desc' }, take: 1 },
        },
      })
      if (!leg) throw new NotFoundError('That leg')
      if (!leg.challanNumber) {
        throw new DomainError('NO_CHALLAN_YET', 'Draw the challan first — the pickup request quotes it.')
      }
      if (leg.dispatchedAt) {
        throw new DomainError('ALREADY_DISPATCHED', 'This movement has already left. There is no pickup to ask for.')
      }

      const fields = [
        'boxCount',
        'approxWeightKg',
        'dispatchMode',
        'pickupContactName',
        'pickupContactPhone',
        'pickupContactEmail',
        'carrierCode',
      ] as const
      const data: Record<string, unknown> = {}
      const changes: { field: string; from: string | null; to: string | null }[] = []
      for (const field of fields) {
        const given = facts[field]
        if (given === undefined) continue
        const next = given === '' ? null : given
        const before = leg[field] === null || leg[field] === undefined ? null : String(leg[field])
        const after = next === null ? null : String(next)
        if (before === after) continue
        data[field] = next
        changes.push({ field, from: before, to: after })
      }
      if (changes.length) {
        await tx.movementLeg.update({ where: { id: legId }, data })
        await this.audit.recordChanges(tx, {
          entityType: 'MovementLeg',
          entityId: legId,
          action: 'PICKUP_FACTS_RECORDED',
          actor,
          changes,
        })
      }
      const fresh = { ...leg, ...data } as typeof leg

      const origin = await this.origin.originWarehouse(tx)
      const pickupAtWarehouse = leg.direction === 'FORWARD' && !!leg.shipFromLocationId
      const now = new Date()
      /*
       * Where a pickup from a customer is, in full: the address the leg before
       * this one delivered to. The leg's own consigner address is street and
       * city only, so an onward or return request went out with no state and
       * no pin code, which is the first thing a carrier asks for.
       */
      const standing = pickupAtWarehouse ? null : await this.pickupAddressOf(tx, leg)

      /*
       * The account code is the carrier's, not the warehouse's.
       *
       * It lived on the origin location, which was true while there was one
       * carrier. Acme has an account with each of them and the form prints
       * whichever one it is being sent to. The location keeps its code as the
       * answer for a form drawn before anybody chose a carrier.
       */
      const provider = fresh.carrierCode
        ? await tx.logisticsProvider.findUnique({ where: { key: fresh.carrierCode } })
        : null

      const sheet: PickupSheet = {
        challanNumber: leg.challanNumber,
        caseRef: leg.demoCase.caseRef,
        raisedAt: now.toISOString(),
        carrierClientCode: provider?.accountCode ?? origin.carrierClientCode,
        // Who the carrier bills: the company, not the demo room's GST label.
        clientName: legalPartyName(origin.name),
        carrierName: provider?.name ?? null,
        instrument: leg.demoCase.asset.description1,
        serialNumber: leg.demoCase.asset.serialNumber,
        pickup: {
          name: pickupAtWarehouse ? origin.name : leg.consignerPartyName,
          address: pickupAtWarehouse
            ? `${origin.addressLines}, ${origin.city}, ${origin.state} ${origin.pincode ?? ''}`.trim()
            : (standing ?? leg.consignerAddress),
          contactName: fresh.pickupContactName ?? (pickupAtWarehouse ? origin.contactName : null),
          contactPhone: fresh.pickupContactPhone ?? (pickupAtWarehouse ? origin.contactPhone : null),
          contactEmail: fresh.pickupContactEmail ?? (pickupAtWarehouse ? origin.contactEmail : null),
        },
        deliver: {
          name: leg.shipToAddress.name,
          address: `${leg.shipToAddress.addressLines}, ${leg.shipToAddress.city}, ${leg.shipToAddress.state} ${leg.shipToAddress.pincode ?? ''}`.trim(),
          contactName: leg.shipToAddress.contactName,
          contactPhone: leg.shipToAddress.contactPhone,
        },
        boxes: fresh.boxCount ?? null,
        approxWeightKg:
          fresh.approxWeightKg === null || fresh.approxWeightKg === undefined ? null : String(fresh.approxWeightKg),
        mode: fresh.dispatchMode ?? null,
        declaredValue: leg.totalTaxable.toString(),
      }

      const previous = leg.documents[0] ?? null
      const version = (previous?.version ?? 0) + 1
      const stored = await this.storage.put(
        this.storage.pathForLegSheet(leg.challanNumber, `pickup-request-v${version}`),
        Buffer.from(JSON.stringify(sheet, null, 2), 'utf8'),
      )
      const document = await tx.generatedDocument.create({
        data: {
          entityType: 'MovementLeg',
          entityId: legId,
          movementLegId: legId,
          documentTypeCode: 'CARRIER_PICKUP_REQUEST',
          blobPath: stored.blobPath,
          contentType: 'application/json',
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
          generatedByUserId: actor.id,
          version,
          supersedesId: previous?.id ?? null,
        },
      })
      if (!leg.pickupRequestedAt) {
        await tx.movementLeg.update({ where: { id: legId }, data: { pickupRequestedAt: now } })
      }
      await this.audit.record(tx, {
        entityType: 'GeneratedDocument',
        entityId: document.id,
        action: previous ? 'PICKUP_FORM_REDRAWN' : 'PICKUP_FORM_DRAWN',
        actor,
        detail: { movementLegId: legId, challanNumber: leg.challanNumber, version, sha256: stored.sha256 },
      })

      return {
        legId,
        challanNumber: leg.challanNumber,
        version,
        sha256: stored.sha256,
        pickupRequestedAt: leg.pickupRequestedAt ?? now,
      }
    })
  }

  /**
   * The booking, changed before the docket goes.
   *
   * Jorja booked Blue Dart, the pickup moved to Safexpress, and there was no
   * way to say so: the booking was a transition with no way back short of a
   * rollback, and the rollback takes the e-way bill with it. So the booking's
   * facts — the carrier, its token and waybill, the boxes, the weight, air or
   * road, who hands it over — can be changed while the movement rests at
   * PICKUP_BOOKED, each change audited and the movement's history told. Once
   * the docket has gone it names this booking, so the way back is the rail's
   * rollback. A recorded e-way bill names the old carrier in its Part B, and
   * the answer says so rather than leaving somebody to find out at a
   * checkpoint.
   */
  /**
   * "It has already gone": a movement booked, papered and sent from Outlook,
   * recorded after the box left (28-Sep).
   *
   * Sales Admin ships outside DIMS when DIMS is in the way, and a DIMS that
   * refuses to record a box that has left says it is still on the shelf. So
   * this records whatever is given -- the pickup request and the docket as
   * sent outside, the booking, the e-way bill number, the day it left and the
   * waybill -- in one transaction, and keeps what it went without as a flag on
   * the movement (`goneWithout`), told to the people whose case it is. No
   * paper is asked for again; the carrier and a reference it gave back are the
   * least a dispatch can be.
   */
  async recordGone(
    legId: string,
    input: {
      readonly pickupRequestSentOn?: string | undefined
      readonly carrierCode?: string | undefined
      readonly carrierToken?: string | undefined
      readonly pickupDate?: string | undefined
      readonly ewayBillNumber?: string | undefined
      readonly docketSentOn?: string | undefined
      readonly dispatchedOn: string
      readonly awbNumber?: string | undefined
    },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: {
          demoCase: {
            select: {
              caseRef: true,
              requestorUserId: true,
              requests: CASE_OWNERS_SELECT.requests,
              asset: { select: { description1: true, serialNumber: true } },
            },
          },
        },
      })
      if (!leg) throw new NotFoundError('That movement')
      if (leg.direction === 'RETURN') {
        assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'record the return after the event')
      } else {
        assertIsTheDesk(actor, 'record a dispatch out of Chennai')
      }
      if (!['CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED'].includes(leg.status)) {
        throw new DomainError(
          'NOT_ON_THE_DESK',
          leg.dispatchedAt
            ? 'This movement is already recorded as gone.'
            : 'There is no challan on this movement yet, so nothing can have gone with it.',
        )
      }

      const dispatchedAt = recordedDate(input.dispatchedOn)
      const carrierCode = (input.carrierCode ?? leg.carrierCode ?? '').trim()
      const token = input.carrierToken?.trim() || leg.carrierToken || null
      const awb = input.awbNumber?.trim() || leg.awbNumber || null
      if (!carrierCode) throw new DomainError('NOT_BOOKED', 'Say which carrier took it.')
      if (!token && !awb) throw new DomainError('NOT_BOOKED', 'Give the booking token, or the airway bill the carrier left.')
      const offered = await tx.logisticsProvider.findFirst({ where: { key: carrierCode, isActive: true } })
      if (!offered) throw new NotFoundError('That carrier')

      const ewayNumber = input.ewayBillNumber?.replace(/\s+/g, '') || null
      if (ewayNumber && !isEwayBillNumber(ewayNumber)) {
        throw new DomainError('EWAY_BILL_INVALID', 'An e-way bill number is twelve digits, as the portal gives it.')
      }
      const pickupSentAt = input.pickupRequestSentOn ? recordedDate(input.pickupRequestSentOn) : null
      const docketAt = input.docketSentOn ? recordedDate(input.docketSentOn) : null

      // The facts the dispatch stands on, before it is written.
      const first: Record<string, unknown> = {}
      if (pickupSentAt && !leg.pickupRequestedAt) {
        first.pickupRequestedAt = pickupSentAt
        first.pickupRequestOutside = true
      }
      if (ewayNumber && ewayNumber !== leg.ewayBillNumber) {
        first.ewayBillNumber = ewayNumber
        if (!leg.ewayBillRequestedAt) first.ewayBillRequestedAt = new Date()
      }
      if (docketAt && !leg.docketSentAt) {
        first.docketSentAt = docketAt
        first.docketSentOutside = true
      }
      if (Object.keys(first).length) await tx.movementLeg.update({ where: { id: legId }, data: first })

      if (leg.status !== 'PICKUP_BOOKED') {
        await this.advanceInTx(
          tx,
          legId,
          'RECORD_CARRIER_TOKEN',
          {
            carrierCode,
            ...(token ? { carrierToken: token } : {}),
            ...(!token && awb ? { awbNumber: awb } : {}),
            ...(input.pickupDate ? { pickupDate: input.pickupDate } : {}),
          },
          actor,
          { bookedAt: pickupSentAt ?? dispatchedAt },
        )
      }

      // What it went without, read after everything above has landed.
      const threshold = await this.settings.ewayBillThreshold()
      const needsEway = new Decimal(leg.totalTaxable.toString()).greaterThan(threshold)
      const filed = new Set(
        (
          await tx.attachment.findMany({
            where: { movementLegId: legId, isDeleted: false },
            select: { documentTypeCode: true },
          })
        ).map((one) => one.documentTypeCode),
      )
      const without: string[] = []
      if (!docketAt && !leg.docketSentAt) without.push('NO_DOCKET')
      if (needsEway && !(ewayNumber ?? leg.ewayBillNumber)) without.push('NO_EWAY_BILL')
      if (needsEway && !filed.has('EWAY_BILL_PART_B') && !filed.has('EWAY_BILL_COPY')) without.push('NO_PART_B')

      const gone = await this.advanceInTx(
        tx,
        legId,
        'CONFIRM_DISPATCH',
        { at: dispatchedAt.toISOString(), ...(awb ? { awbNumber: awb } : {}) },
        actor,
        {},
      )
      await tx.movementLeg.update({ where: { id: legId }, data: { goneWithout: without } })
      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'RECORDED_AFTER_THE_EVENT',
          fromStatus: leg.status,
          toStatus: gone.status,
          actorUserId: actor.id,
          payload: {
            without,
            pickupRequestOutside: !!pickupSentAt,
            docketSentOutside: !!docketAt,
            dispatchedAt: dispatchedAt.toISOString(),
          },
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'RECORDED_AFTER_THE_EVENT',
        actor,
        detail: { caseRef: leg.demoCase.caseRef, without, dispatchedAt: dispatchedAt.toISOString() },
      })
      await this.notifications.notify(tx, 'RECORDED_AFTER_THE_EVENT', {
        legId,
        caseId: leg.demoCaseId,
        caseRef: leg.demoCase.caseRef,
        challanNumber: leg.challanNumber,
        instrument: leg.demoCase.asset.description1,
        serialNumber: leg.demoCase.asset.serialNumber,
        actorName: actor.displayName,
        dueDate: dispatchedAt.toISOString(),
        note: without.length ? goneWithoutWords(without) : null,
      })
      return { legId, status: gone.status, dispatchedAt, without }
    })
  }

  /**
   * A pickup request or a docket sent from Outlook, recorded as sent.
   *
   * The desk works from its inbox as often as from DIMS, and a line that
   * waits for a mail DIMS never composed waits for ever. The paper's gate is
   * not moved: a docket recorded here still needs the booking before it, and
   * the dispatch after it still asks for the e-way bill.
   */
  async markSentOutside(legId: string, what: 'PICKUP_REQUEST' | 'DOCKET', sentOn: string | undefined, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: { demoCase: { select: { caseRef: true, requestorUserId: true, requests: CASE_OWNERS_SELECT.requests } } },
      })
      if (!leg) throw new NotFoundError('That movement')
      if (leg.direction === 'RETURN') {
        assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'record a paper sent from Outlook')
      } else {
        assertIsTheDesk(actor, 'record a paper sent from Outlook')
      }
      if (!['CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED'].includes(leg.status)) {
        throw new DomainError('NOT_ON_THE_DESK', 'This movement is past the desk, so there is nothing left to send for it.')
      }
      const at = recordedDate(sentOn)
      if (what === 'PICKUP_REQUEST') {
        if (leg.pickupRequestedAt) throw new DomainError('ALREADY_SENT', 'The pickup request has already gone.')
        await tx.movementLeg.update({ where: { id: legId }, data: { pickupRequestedAt: at, pickupRequestOutside: true } })
      } else {
        if (leg.status !== 'PICKUP_BOOKED') {
          throw new DomainError('NOT_BOOKED', 'Record the booking first: a docket names the carrier and the token it gave.')
        }
        if (leg.docketSentAt) throw new DomainError('DOCKET_ALREADY_SENT', 'The docket has already gone.')
        await tx.movementLeg.update({ where: { id: legId }, data: { docketSentAt: at, docketSentOutside: true } })
      }
      const eventType = what === 'PICKUP_REQUEST' ? 'PICKUP_REQUEST_SENT_OUTSIDE' : 'DOCKET_SENT_OUTSIDE'
      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType,
          fromStatus: leg.status,
          toStatus: leg.status,
          actorUserId: actor.id,
          payload: { at: at.toISOString() },
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: eventType,
        actor,
        detail: { caseRef: leg.demoCase.caseRef, at: at.toISOString() },
      })
      return { legId, what, at }
    })
  }

  async changeBooking(
    legId: string,
    facts: {
      carrierCode?: string
      carrierToken?: string | null
      awbNumber?: string | null
      boxCount?: number | null
      approxWeightKg?: number | null
      dispatchMode?: 'AIR' | 'ROAD' | null
      pickupContactName?: string | null
      pickupContactPhone?: string | null
      pickupContactEmail?: string | null
      /** The collection day; an empty string clears it. */
      pickupDate?: string | null
    },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({ where: { id: legId } })
      if (!leg) throw new NotFoundError('That movement')
      if (leg.status !== 'PICKUP_BOOKED') {
        throw new DomainError('NOT_BOOKED', 'There is no booking on this movement to change. Record the booking first.')
      }
      if (leg.docketSentAt) {
        throw new DomainError(
          'DOCKET_ALREADY_SENT',
          'The docket has gone with this booking, so it names the old one. Roll back to change it.',
        )
      }

      const fields = [
        'carrierCode',
        'carrierToken',
        'awbNumber',
        'boxCount',
        'approxWeightKg',
        'dispatchMode',
        'pickupContactName',
        'pickupContactPhone',
        'pickupContactEmail',
      ] as const
      const data: Record<string, unknown> = {}
      const changes: { field: string; from: string | null; to: string | null }[] = []
      for (const field of fields) {
        const given = facts[field]
        if (given === undefined) continue
        const trimmed = typeof given === 'string' ? given.trim() : given
        const next = trimmed === '' ? null : field === 'pickupContactEmail' && typeof trimmed === 'string' ? trimmed.toLowerCase() : trimmed
        const before = leg[field] === null || leg[field] === undefined ? null : String(leg[field])
        const after = next === null ? null : String(next)
        if (before === after) continue
        data[field] = next
        changes.push({ field, from: before, to: after })
      }

      // A carrier the master offers, by its key: the chips only offer those.
      if ('carrierCode' in data) {
        const offered = await tx.logisticsProvider.findFirst({ where: { key: String(data.carrierCode), isActive: true } })
        if (!offered) throw new NotFoundError('That carrier')
      }
      // Whatever changed, it is still a booking: a carrier, and its token or waybill.
      const carrier = (data.carrierCode ?? leg.carrierCode) as string | null
      const token = 'carrierToken' in data ? (data.carrierToken as string | null) : leg.carrierToken
      const waybill = 'awbNumber' in data ? (data.awbNumber as string | null) : leg.awbNumber
      if (!carrier || !(token || waybill)) {
        throw new DomainError('NOT_BOOKED', 'A booking names its carrier and the token or waybill it gave back.')
      }
      // The collection day, compared as a day: a plan moves more often than a carrier does.
      if (facts.pickupDate !== undefined) {
        const next = facts.pickupDate ? plannedDay(facts.pickupDate) : null
        const before = leg.pickupDate ? leg.pickupDate.toISOString().slice(0, 10) : null
        const after = next ? next.toISOString().slice(0, 10) : null
        if (before !== after) {
          data.pickupDate = next
          changes.push({ field: 'pickupDate', from: before, to: after })
        }
      }
      if (!changes.length) return { legId, changes: [], warnings: [] as string[] }

      await tx.movementLeg.update({ where: { id: legId }, data })
      await this.audit.recordChanges(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'BOOKING_CHANGED',
        actor,
        changes,
      })
      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'BOOKING_CHANGED',
          fromStatus: leg.status,
          toStatus: leg.status,
          actorUserId: actor.id,
          payload: { changes },
        },
      })

      const warnings: string[] = []
      if (leg.ewayBillNumber && 'carrierCode' in data) {
        // The provider's own name, where the master still has it.
        const was = leg.carrierCode
          ? await tx.logisticsProvider.findUnique({ where: { key: leg.carrierCode }, select: { name: true } })
          : null
        warnings.push(
          `E-way bill ${leg.ewayBillNumber} names ${was?.name ?? carrierName(leg.carrierCode)} in its Part B. Update it on the portal before the box goes.`,
        )
      }
      return { legId, changes, warnings }
    })
  }

  /**
   * Where a pickup from a customer stands, as an address a carrier can use:
   * the ship-to of the leg before this one that carried something, with its
   * state and pin code. Null when there is none, and the leg's own consigner
   * address is the fallback.
   */
  private async pickupAddressOf(
    tx: Tx,
    leg: { demoCaseId: string; legSequence: number },
  ): Promise<string | null> {
    const before = await tx.movementLeg.findFirst({
      where: {
        demoCaseId: leg.demoCaseId,
        legSequence: { lt: leg.legSequence },
        status: { notIn: ['CANCELLED', 'REJECTED'] },
      },
      orderBy: { legSequence: 'desc' },
      select: { shipToAddress: { select: { addressLines: true, city: true, state: true, pincode: true } } },
    })
    const at = before?.shipToAddress
    return at ? `${at.addressLines}, ${at.city}, ${at.state} ${at.pincode ?? ''}`.trim() : null
  }

  /**
   * The waybill, from the slip the pickup person handed over.
   *
   * Blue Dart gives a token when the pickup is booked and the airway bill only
   * when the box is collected, so this is recorded after the fact — usually
   * with the dispatch, sometimes days later when the slip turns up. Any leg
   * that has been booked may take it; nothing about the leg's state changes.
   */
  async recordWaybill(legId: string, awbNumber: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({ where: { id: legId } })
      if (!leg) throw new NotFoundError('That leg')
      if (!leg.carrierCode) {
        throw new DomainError('NOT_BOOKED', 'Record the pickup booking first — a waybill belongs to a booking.')
      }
      const value = awbNumber.trim()
      if (value === (leg.awbNumber ?? '')) return leg
      const updated = await tx.movementLeg.update({ where: { id: legId }, data: { awbNumber: value } })
      await this.audit.recordChanges(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'WAYBILL_RECORDED',
        actor,
        changes: [{ field: 'awbNumber', from: leg.awbNumber, to: value }],
      })
      return updated
    })
  }

  /**
   * The docket: gathered, checked, and sent because somebody said so.
   *
   * It used to leave by itself the instant a waybill number was typed, which
   * meant the person who typed it had never seen what went out. A docket is the
   * whole envelope — the challan DIMS drew, the waybill slip the carrier sent
   * back, the e-way bill from the portal — and the papers that come from
   * outside are uploaded, so whether the envelope is complete is a judgement
   * only the desk can make. So it is now a button, and re-sending is allowed:
   * the first waybill is sometimes the wrong one.
   *
   * It goes to the warehouse's own mailbox when the pickup is at the warehouse;
   * to the case's requestor when the box is collected in the field — they
   * arranged the demo and stand nearest to it — with the destination's contact
   * in copy where the booking captured one.
   *
   * @param attachmentIds papers already uploaded against this case, chosen by
   * the sender. Anything not on this leg or its case is refused rather than
   * silently dropped: a docket that quietly omits the e-way bill is worse than
   * one that refuses to go.
   */
  async sendDocket(
    legId: string,
    attachmentIds: readonly string[],
    actor: CurrentUser,
    written?: DocketWritten,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const sent = await this.sendDocketInTx(tx, legId, attachmentIds, actor, written)
      return sent
    })
  }

  /**
   * What the docket would say, without sending it.
   *
   * The composed text is a starting point, not a decree: the desk knows things
   * the composer does not — the gate closes at four, ask for Katie Gorman, this one is
   * going with the Tuesday run — and a body nobody can add that to is a body
   * people work around by sending a second email DIMS never sees. So it is shown
   * before it goes and it can be edited, which means it has to be previewable.
   *
   * Reads nothing it does not need and writes nothing at all.
   */
  async previewDocket(legId: string, attachmentIds: readonly string[], actor: CurrentUser, written?: string) {
    const email = await this.composeDocket(this.prisma, legId, attachmentIds, actor)
    /*
     * With the sender's own words, when the screen sends them: the mail they
     * are about to copy, rendered by the same function the send uses, so a
     * copy pasted into Outlook is exactly what DIMS would have sent.
     */
    const intro = written?.trim() || email.intro
    const rendered = written?.trim() ? renderDocket(intro, email.rows, actor.displayName) : email
    return {
      to: email.to,
      cc: email.cc,
      subject: email.subject,
      body: rendered.body,
      /** The mail as HTML, the facts as a table: what Copy puts on the clipboard. */
      html: rendered.html,
      /** The part the sender may rewrite. The send puts the rows under whatever it becomes. */
      intro,
      /** The facts, from the movement and the papers chosen — never typed. */
      rows: email.rows,
      spocMissing: email.spocMissing,
      papers: email.papers,
      /**
       * Why it is going where it is going: the rule that chose the address,
       * and a sentence when somebody stood in for a missing one.
       *
       * The docket for a box standing in Chennai went to Constance in Ahmedabad,
       * because the demo room has no mailbox on file and the requestor was the
       * fallback — chosen silently. The fallback is the lane's Sales Admin now,
       * and the preview says so in the server's own words, so the sender can
       * fix the cause on Master data instead of wondering.
       */
      recipient: {
        to: email.to,
        toName: email.toName,
        rule: email.rule,
        note: email.note,
        fallbackReason: email.spocMissing ? ('WAREHOUSE_MAILBOX_MISSING' as const) : null,
      },
      /**
       * What is wrong with the envelope, in the sender's words. Warnings, not
       * refusals: the desk sometimes has a reason, and a system that will not
       * send is a system somebody sends around. The send asks for them by name.
       */
      warnings: email.warnings,
    }
  }

  private async sendDocketInTx(
    tx: Tx,
    legId: string,
    attachmentIds: readonly string[],
    actor: CurrentUser,
    written?: DocketWritten,
  ) {
    const composed = await this.composeDocket(tx, legId, attachmentIds, actor)
    const leg = composed.leg
    const papers = composed.papers
    /*
     * What the sender wrote is the message; the facts under it are the
     * movement's, rendered here from the papers actually chosen. So an edited
     * message cannot carry a stale list of papers, and a change of papers
     * cannot undo an edit.
     */
    const intro = written?.body?.trim() || composed.intro
    const rendered = renderDocket(intro, composed.rows, actor.displayName)
    const email = {
      ...composed,
      subject: written?.subject?.trim() || composed.subject,
      body: rendered.body,
      html: rendered.html,
    }
    const edited =
      (!!written?.subject?.trim() && written.subject.trim() !== composed.subject) ||
      (!!written?.body?.trim() && written.body.trim() !== composed.intro.trim())

    /*
     * Who it went to: DIMS's choice unless the sender typed another. Any
     * address — the person handing over the box is sometimes not at Acme —
     * and whether it was readdressed is recorded beside what went.
     */
    const addressed = addressDocket({ to: [composed.to], cc: composed.cc }, written)
    const recipients = [...addressed.to, ...addressed.cc]

    /**
     * A warning goes through only when somebody names it.
     *
     * The difference between a decision and an accident. A ₹2,01,787
     * consignment left with the e-way number recorded and no copy of it in the
     * envelope, and nothing anywhere said so; now the sender is shown the
     * warning, and sending anyway is recorded as having been shown it.
     */
    const unacknowledged = composed.warnings.filter(
      (warning: DocketWarning) => warning.blocking || !(written?.acknowledge ?? []).includes(warning.code),
    )
    if (unacknowledged.length) {
      throw new DomainError(
        'DOCKET_INCOMPLETE',
        unacknowledged.map((warning: DocketWarning) => warning.message).join(' '),
        { warnings: unacknowledged.map((warning: DocketWarning) => warning.code) },
      )
    }

    // A docket that went before a rollback took the booking off still went: the next is a resend.
    const resent = !!leg.docketSentAt || (await tx.docketSend.count({ where: { movementLegId: legId } })) > 0
    const sentAt = new Date()
    await tx.movementLeg.update({ where: { id: legId }, data: { docketSentAt: sentAt } })

    /**
     * The manifest, as a row.
     *
     * "Sent with the docket" used to be inferred from `docketSentAt`, so every
     * paper on the movement wore it — including the ones attached afterwards.
     * What went is a fact and facts are rows: this one carries the recipients,
     * the words as sent, and each paper by name and by hash, because the
     * question later is always "which version of the waybill did they get".
     */
    await tx.docketSend.create({
      data: {
        movementLegId: legId,
        sentAt,
        sentByUserId: actor.id,
        resent,
        edited,
        subject: email.subject,
        body: email.body,
        recipients,
        acknowledged: [...(written?.acknowledge ?? [])],
        papers: {
          create: papers.map((paper) => ({
            attachmentId: paper.id,
            fileName: paper.fileName,
            sha256: paper.sha256,
          })),
        },
      },
    })

    await this.audit.record(tx, {
      entityType: 'MovementLeg',
      entityId: legId,
      action: resent ? 'DOCKET_RESENT' : 'DOCKET_SENT',
      actor,
      detail: {
        challanNumber: leg.challanNumber,
        recipients,
        readdressed: addressed.changed,
        /**
         * Whether a person changed the words, and what went out.
         *
         * The question afterwards is never "did DIMS compose something" — it is
         * "what did they actually read", so the sent subject and body are the
         * record, with a flag for whether they were edited at all.
         */
        edited,
        subject: email.subject,
        body: email.body,
        // What was in the envelope, by name and by hash: the question later is
        // always "which version of the waybill did they get".
        papers: papers.map((p) => ({ documentTypeCode: p.documentTypeCode, fileName: p.fileName, sha256: p.sha256 })),
      },
    })

    await tx.legEvent.create({
      data: {
        movementLegId: legId,
        eventType: resent ? 'DOCKET_RESENT' : 'DOCKET_SENT',
        fromStatus: leg.status,
        toStatus: leg.status,
        actorUserId: actor.id,
        payload: { paperCount: papers.length, recipients, edited, readdressed: addressed.changed },
      },
    })

    await this.notifications.notify(tx, 'DOCKET_SENT', {
      legId,
      caseId: leg.demoCaseId,
      caseRef: leg.demoCase.caseRef,
      challanNumber: leg.challanNumber!,
      instrument: leg.demoCase.asset.description1,
      serialNumber: leg.demoCase.asset.serialNumber,
      // The composer decided who this reaches; the audience only decides who
      // sees it in the app.
      emailsOverride: recipients,
      subject: email.subject,
      body: email.body,
      html: email.html,
      spocMissing: email.spocMissing,
    })

    return {
      legId,
      challanNumber: leg.challanNumber,
      docketSentAt: sentAt,
      resent,
      edited,
      readdressed: addressed.changed,
      recipients,
      papers: papers.map((p) => ({ label: p.documentType.label, fileName: p.fileName })),
    }
  }

  /**
   * The docket as DIMS would write it, and the facts behind it.
   *
   * One implementation for the preview and the send, because two would drift and
   * the drift would only show up as somebody swearing they sent something else.
   */
  private async composeDocket(
    db: Tx | PrismaService,
    legId: string,
    attachmentIds: readonly string[],
    actor: CurrentUser,
  ) {
    const tx = db as Tx
    const leg = await tx.movementLeg.findUnique({
      where: { id: legId },
      include: {
        demoCase: {
          include: {
            asset: { select: { description1: true, serialNumber: true } },
            requestor: { select: { displayName: true, email: true, routesAsRequester: LANE_DESKS } },
          },
        },
        shipToAddress: {
          select: {
            name: true,
            addressLines: true,
            city: true,
            state: true,
            pincode: true,
            contactName: true,
            contactPhone: true,
            contactEmail: true,
          },
        },
        shipFromLocation: { select: { name: true } },
        // Who passed the booking's desk step: the docket's last fallback.
        demoRequest: {
          select: {
            approvalTasks: {
              where: { level: 'DESK', status: 'PASSED' },
              orderBy: { round: 'desc' },
              take: 1,
              select: {
                decisions: {
                  where: { decision: 'PASS' },
                  take: 1,
                  select: { decidedBy: { select: { displayName: true, email: true } } },
                },
              },
            },
          },
        },
      },
    })
    if (!leg) throw new NotFoundError('That leg')
    if (!leg.challanNumber) {
      throw new DomainError('DOCKET_NOT_READY', 'There is no challan on this movement yet, so there is nothing to send.')
    }
    if (!leg.carrierCode || !(leg.awbNumber ?? leg.carrierToken)) {
      throw new DomainError(
        'DOCKET_NOT_READY',
        'Record the carrier and the waybill number first — the docket tells somebody a pickup is booked, so it has to name the booking.',
      )
    }

    /**
     * The uploaded papers, proven to belong here.
     *
     * Scoped to the case rather than the leg: the e-way bill for a return is
     * often the same document raised for the forward move, and the FSR arrives
     * against whichever leg was live when the engineer sent it.
     */
    const papers = attachmentIds.length
      ? await tx.attachment.findMany({
          where: {
            id: { in: [...attachmentIds] },
            isDeleted: false,
            OR: [
              { movementLeg: { demoCaseId: leg.demoCaseId } },
              { demoRequest: { demoCaseId: leg.demoCaseId } },
            ],
          },
          include: { documentType: { select: { label: true } } },
        })
      : []

    if (papers.length !== attachmentIds.length) {
      throw new DomainError(
        'PAPER_NOT_ON_THIS_CASE',
        'One of those papers does not belong to this case. Refresh the docket and choose again.',
      )
    }

    const origin = await this.origin.originWarehouse(tx)
    const pickupAtWarehouse = leg.direction === 'FORWARD' && !!leg.shipFromLocationId
    // The Sales Admin the matrix names for the requestor's lane: who the
    // docket reaches when the demo room has no mailbox. See `laneDesk`.
    const desk = laneDesk(
      leg.demoCase.requestor.routesAsRequester,
      leg.demoCase.division,
      leg.demoRequest?.approvalTasks[0]?.decisions[0]?.decidedBy ?? null,
    )
    // The provider's own name, where there is a row for it. The composer's
    // own lookup is the fallback for a code whose row has since gone.
    const provider = leg.carrierCode
      ? await tx.logisticsProvider.findUnique({ where: { key: leg.carrierCode }, select: { name: true } })
      : null

    const to = leg.shipToAddress
    const composed = composeDocketEmail({
      challanNumber: leg.challanNumber,
      caseRef: leg.demoCase.caseRef,
      instrument: leg.demoCase.asset.description1,
      serialNumber: leg.demoCase.asset.serialNumber,
      pickupAtWarehouse,
      pickupPlaceName: pickupAtWarehouse
        ? (leg.shipFromLocation?.name ?? origin.name)
        : (leg.consignerPartyName ?? 'the holder'),
      // Both ends in full, which is what a warehouse and a courier read first.
      pickupAddress: pickupAtWarehouse
        ? `${origin.addressLines}, ${origin.city}, ${origin.state} ${origin.pincode ?? ''}`.trim()
        : ((await this.pickupAddressOf(tx, leg)) ?? leg.consignerAddress),
      pickupContactPhone: leg.pickupContactPhone ?? (pickupAtWarehouse ? origin.contactPhone : null),
      destinationName: to.name,
      destinationCity: to.city,
      destinationAddress: `${to.addressLines}, ${to.city}, ${to.state} ${to.pincode ?? ''}`.trim(),
      destinationContactName: to.contactName,
      destinationContactPhone: to.contactPhone,
      declaredValue: leg.totalTaxable.toString(),
      carrierName: provider?.name ?? leg.carrierCode,
      awbNumber: leg.awbNumber,
      carrierToken: leg.carrierToken,
      ewayBillNumber: leg.ewayBillNumber,
      warehouseEmail: origin.contactEmail,
      warehouseContactName: origin.contactName,
      // Who is expecting it, for the trip home. A different person from the
      // one who packs the boxes going out.
      returnsEmail: origin.returnsContactEmail,
      homeward: leg.direction === 'RETURN',
      requestorName: leg.demoCase.requestor.displayName,
      requestorEmail: leg.demoCase.requestor.email,
      shipToContactEmail: leg.shipToAddress.contactEmail,
      pickupContactEmail: leg.pickupContactEmail,
      pickupContactName: leg.pickupContactName ?? (pickupAtWarehouse ? origin.contactName : null),
      desk,
      senderName: actor.displayName,
      papers: papers.map((p) => ({ label: p.documentType.label, fileName: p.fileName })),
      /**
       * Where this deployment lives, from the environment and nowhere else.
       *
       * A hostname is a deployment fact. Absent, the body carries no link,
       * which is the right answer for a deployment that does not know its own
       * address — better than a link to somewhere that is not it.
       */
      docketUrl: process.env.APP_BASE_URL
        ? `${process.env.APP_BASE_URL.replace(/\/+$/, '')}/api/legs/${legId}/docket.html`
        : null,
    })

    /*
     * Who it is going to, by name, and what is wrong with the envelope. Both
     * are computed here rather than in the preview, so the sender is warned
     * about exactly what the send will refuse — one composer, one answer.
     */
    const recipients = docketRecipients({
      pickupAtWarehouse,
      warehouseEmail: origin.contactEmail,
      warehouseContactName: origin.contactName,
      returnsEmail: origin.returnsContactEmail,
      homeward: leg.direction === 'RETURN',
      requestorEmail: leg.demoCase.requestor.email,
      requestorName: leg.demoCase.requestor.displayName,
      shipToContactEmail: leg.shipToAddress.contactEmail,
      pickupContactEmail: leg.pickupContactEmail,
      pickupContactName: leg.pickupContactName,
      desk,
    })

    const warnings = docketWarnings({
      chosen: papers.map((paper) => ({
        id: paper.id,
        documentTypeCode: paper.documentTypeCode,
        label: paper.documentType.label,
        source: paper.demoRequestId ? 'REQUEST' : 'DESK',
      })),
      available: [],
      ewayBillRequired: Number(leg.totalTaxable ?? 0) > Number(await this.settings.ewayBillThreshold()),
      ewayBillNumber: leg.ewayBillNumber,
      awbNumber: leg.awbNumber,
    })

    return { ...composed, leg, papers, toName: recipients.toName, rule: recipients.rule, note: recipients.note, warnings }
  }

  /** Case detail with both clocks, computed by the domain, not by a query. */
  /**
   * One case, in full.
   *
   * Its legs are `toLegView` *plus* this endpoint's own narrative fields — the
   * ladder, the leg clock, the priced lines. It used to be a separate,
   * narrower shape, and that is why five screens loaded the whole case list to
   * render one row: the endpoint that exists to describe a case could not
   * answer what the desk needed of it. The two can no longer drift, because
   * one is built out of the other.
   */
  async caseDetail(caseId: string) {
    const demoCase = await this.prisma.demoCase.findUnique({
      where: { id: caseId },
      include: {
        /**
         * The category whole, but its requirements filtered to the return
         * phase — which is the only set `returnDocumentsMissing` means.
         *
         * Taking them all made every request-phase paper read as a missing
         * return paper, so a case owing two said seven. The list endpoint had
         * the filter; this one lost it when the two projections were joined
         * up, and a snapshot of the response *shape* could not see it.
         */
        category: {
          include: {
            documentRequirements: {
              where: { phase: 'RETURN', isMandatory: true },
              include: { documentType: true },
            },
          },
        },
        asset: { include: { product: { select: { requiresInstallation: true } } } },
        requestor: { select: { id: true, displayName: true, email: true, routesAsRequester: LANE_DESKS } },
        /* The booking's own return date. See `domain/promise.ts`. */
        requests: { orderBy: { createdAt: 'asc' }, take: 1, select: { expectedReturnDate: true } },
        originLocation: true,
        legs: {
          orderBy: { legSequence: 'asc' },
          include: { ...LEG_VIEW_INCLUDE, shipToAddress: true, shipFromLocation: true, lines: true },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')

    const home = await this.origin.originWarehouse()
    const ewayThreshold = await this.settings.ewayBillThreshold()
    const extending = await this.extensions.terms()
    const standing = standingLegOf(demoCase as never) as (typeof demoCase.legs)[number] | undefined
    const now = new Date()
    const clock = caseClock(
      {
        firstDispatchedAt: demoCase.firstDispatchedAt,
        grnAt: demoCase.grnAt,
        statutoryLimitDays: demoCase.statutoryLimitDays,
      },
      now,
    )

    return {
      id: demoCase.id,
      caseRef: demoCase.caseRef,
      status: demoCase.status,
      categoryCode: demoCase.categoryCode,
      categoryName: demoCase.category.name,
      division: demoCase.division,
      requestor: demoCase.requestor.displayName,
      /** The same case-level facts the list carries, so a screen needs one or the other, never both. */
      requestorUserId: demoCase.requestor.id,
      requestorEmail: demoCase.requestor.email,
      requestorDivision: demoCase.division,
      instrument: demoCase.asset.description1,
      serialNumber: demoCase.asset.serialNumber,
      /** Its serial, else Finance's asset number, else DIMS's own: what the case is headed with. */
      unitLabel: unitLabel(demoCase.asset),
      currentlyAt: standing?.shipToAddress.name ?? home.name,
      currentCity: standing?.shipToAddress.city ?? home.city,
      legCount: demoCase.legs.length,
      createdAt: demoCase.createdAt,
      lastActivityAt: lastActivityOf(demoCase),
      requiresInstallation: demoCase.asset.product?.requiresInstallation ?? null,
      /** Half of the return promise, until more time is granted. See `effectivePlan`. */
      plannedReturnDate: effectivePlan(
        demoCase.requests[0]?.expectedReturnDate ?? null,
        standing ? extendedTo(standing) : null,
        standing?.legDueDate ?? null,
      ),
      /** How far granted extensions let the demo run, where any were granted. */
      extendedTo: standing ? extendedTo(standing) : null,
      returnDocumentsMissing: returnDocumentsMissing(demoCase as never),
      originLocation: demoCase.originLocation.name,
      /**
       * The reminders that went to the requester, by rule, oldest first (28-Sep):
       * what they have already been asked, before anybody asks again. See
       * `domain/reminders.ts` and the app's `domain/told.ts`.
       */
      told: (
        await this.prisma.notificationLog.findMany({
          where: { entityType: 'DemoCase', entityId: demoCase.id, ruleCode: { startsWith: 'REMINDER_' } },
          orderBy: { scheduledFor: 'asc' },
          select: { ruleCode: true, sentAt: true, scheduledFor: true },
        })
      ).map((row) => ({ rule: row.ruleCode.replace(/^REMINDER_/, ''), at: row.sentAt ?? row.scheduledFor })),
      caseClock: clock,
      legs: demoCase.legs.map((leg, i) => ({
        ...toLegView(leg, {
          ...previousStop(demoCase.legs, i),
          ...positionOf(demoCase.legs, i),
          requestorEmail: demoCase.requestor.email,
          requestorName: demoCase.requestor.displayName,
          home,
          ewayThreshold,
          lanes: demoCase.requestor.routesAsRequester,
          division: demoCase.division,
        }),
        /** And this endpoint's own additions: the narrative a case page tells. */
        challanDate: leg.challanDate,
        pickupRequestedAt: leg.pickupRequestedAt,
        totalTaxable: leg.totalTaxable.toString(),
        totalInclTax: leg.totalInclTax.toString(),
        legClock: legClock(
          {
            dispatchedAt: leg.dispatchedAt,
            installedAt: leg.installedAt,
            grnRecordedAt: leg.grnRecordedAt,
            deliveredAt: leg.deliveredAt,
            releasedAt: leg.releasedAt,
            maxDurationDays: leg.legMaxDurationDays,
            ageingBasis: demoCase.category.legAgeingBasis,
          },
          now,
        ),
        /**
         * Whether more time may be asked for, and if not, why not — null
         * outside a running demo, and with the matrix switched off. Worked out
         * here, live, because the hourly job that marks a movement overdue lags.
         */
        extension: extensionOffer({
          on: extending.on,
          direction: leg.direction,
          legStatus: leg.status,
          clock: legClock(
            {
              dispatchedAt: leg.dispatchedAt,
              installedAt: leg.installedAt,
              grnRecordedAt: leg.grnRecordedAt,
              deliveredAt: leg.deliveredAt,
              releasedAt: leg.releasedAt,
              maxDurationDays: leg.legMaxDurationDays,
              ageingBasis: demoCase.category.legAgeingBasis,
            },
            now,
          ),
          statutoryDueDate: demoCase.statutoryDueDate,
          autoReturnLeadDays: extending.autoReturnLeadDays,
          returnBufferDays: extending.returnBufferDays,
          waitingExtension: leg.extensions.some((one) => one.status === 'PENDING'),
        }),
        /**
         * The dated stages, with the gap between each pair.
         *
         * This is what both roles read after approval, in place of a status
         * chip. Computed in the domain and sent ready to render, like the
         * clocks, so no screen recomputes it and no two screens disagree.
         */
        ladder: legLadder(
          {
            direction: leg.direction,
            ageingBasis: demoCase.category.legAgeingBasis,
            expectsInstallation: demoCase.category.requiresInstallationCase,
            dispatchedAt: leg.dispatchedAt,
            deliveredAt: leg.deliveredAt,
            caseLogRequestedAt: leg.caseLogRequestedAt,
            serviceCaseNumber: leg.serviceCaseNumber,
            workOrderNumber: leg.workOrderNumber,
            installedAt: leg.installedAt,
            deInstalledAt: leg.deInstalledAt,
            releasedAt: leg.releasedAt,
            grnRecordedAt: leg.grnRecordedAt,
            grnEvidenceRef: leg.grnEvidenceRef,
            challanNumber: leg.challanNumber,
          },
          now,
        ),
        lines: leg.lines.map((line) => ({
          lineNumber: line.lineNumber,
          description: line.description,
          serialNumber: line.serialNumber,
          hsnCode: line.hsnCode,
          gstRate: line.gstRate.toString(),
          taxableValue: line.taxableValue.toString(),
          valuationSource: line.valuationSource,
          lineTotal: line.lineTotal.toString(),
        })),
      })),
    }
  }

  /**
   * The case-log request for a leg, composed from what is already on file.
   *
   * Today an account manager writes this by hand and remembers the fields, or
   * does not — the forwarded thread shows Case Log India replying "kindly check
   * and confirm is this a demo instrument", which cost a day. Everything the
   * mail needs is on the request already: the serial, the customer, the
   * address, and the recipient name and number the form now captures.
   *
   * Composed, not sent. There is no mail transport yet, so the requestor sends
   * it from their own Outlook — which is what they do today anyway — and the
   * same body goes through the outbox the moment Graph is configured.
   */
  async caseLogEmail(legId: string, actor: CurrentUser, call?: 'INSTALLATION' | 'DE_INSTALLATION') {
    const leg = await this.prisma.movementLeg.findUnique({
      where: { id: legId },
      include: {
        shipToAddress: true,
        demoCase: {
          include: {
            category: { select: { name: true, requiresInstallationCase: true } },
            asset: { select: { description1: true, serialNumber: true, assetNumber: true, unitNumber: true } },
            requestor: { select: { displayName: true, email: true } },
            requests: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { tenderNumber: true, demonstrationAt: true, venue: true, categoryCode: true },
            },
          },
        },
      },
    })
    if (!leg) throw new NotFoundError('That leg')

    const request = leg.demoCase.requests[0]
    const address = [
      leg.shipToAddress.addressLines,
      leg.shipToAddress.city,
      leg.shipToAddress.state,
      leg.shipToAddress.pincode,
    ]
      .filter(Boolean)
      .join(', ')

    /**
     * Which call, as the caller says, and only guessed where it does not.
     *
     * It used to be guessed every time — from whether the demo had been
     * released — so an installation call logged late, after the release,
     * went out asking Case Log India to take the instrument away. A tender
     * demonstration is a booking; everything else is an installation.
     */
    const takingItOut = call
      ? call === 'DE_INSTALLATION'
      : Boolean(leg.installedAt && !leg.deInstalledAt && leg.releasedAt)
    const purpose: CaseLogPurpose = takingItOut
      ? 'DE_INSTALLATION'
      : request?.tenderNumber
        ? 'TENDER_DEMONSTRATION'
        : 'INSTALLATION'

    const email = composeCaseLogEmail({
      purpose,
      instrument: leg.demoCase.asset.description1,
      serialNumber: unitLabel(leg.demoCase.asset),
      customerName: leg.shipToAddress.name,
      address,
      contactName: leg.shipToAddress.contactName,
      contactPhone: leg.shipToAddress.contactPhone,
      // Captured on the booking form now — the field service engineer's way
      // of reaching the site without a round trip through the requestor.
      contactEmail: leg.shipToAddress.contactEmail,
      tenderNumber: request?.tenderNumber ?? null,
      demonstrationAt: request?.demonstrationAt ?? null,
      venue: request?.venue ?? null,
      raisedByName: actor.displayName,
      raisedByEmail: actor.email,
      // The requestor is copied so the reply carrying the case number reaches
      // the person who has to record it.
      copyTo: [leg.demoCase.requestor.email].filter((e) => e !== actor.email),
    })

    return {
      legId,
      caseRef: leg.demoCase.caseRef,
      purpose,
      // Each call has its own record, so this says about the one being composed.
      alreadyLoggedAt: takingItOut ? leg.deInstallCaseLogRequestedAt : leg.caseLogRequestedAt,
      serviceCaseNumber: takingItOut ? leg.deInstallServiceCaseNumber : leg.serviceCaseNumber,
      email,
      mailto: mailtoLink(email),
    }
  }

  /**
   * Records something that happened during the stay without moving the leg.
   *
   * De-installation and the service call are both stages on the business's own
   * sequence and neither is a transition: the instrument is at the customer
   * before and after, and the leg status says so throughout. `deInstalledAt`
   * has existed as a column since the first migration with nothing able to
   * write it, which meant the one event that says an instrument is physically
   * ready to travel was unrecordable — and the FSR that a return cannot go
   * without had nothing to hang on.
   *
   * Who may record which is deliberate. The service call is the requestor's:
   * "only the salesperson located in that demo location would know" when the
   * site is ready and the customer available (1:03:03). The de-installation is
   * either theirs or Sales Admin's, because either may be the one who hears.
   */
  async recordStayFact(
    legId: string,
    what: 'DE_INSTALLED' | 'SERVICE_CALL_LOGGED' | 'DEINSTALL_CALL_LOGGED' | 'CASE_NUMBER_ADDED' | 'INSTALLED',
    payload: { at?: string | undefined; serviceCaseNumber?: string | undefined; workOrderNumber?: string | undefined },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: {
          demoCase: {
            select: {
              caseRef: true,
              status: true,
              requestorUserId: true,
              requests: CASE_OWNERS_SELECT.requests,
              category: { select: { name: true, requiresInstallationCase: true } },
            },
          },
        },
      })
      if (!leg) throw new NotFoundError('That leg')

      assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'record this')
      if (leg.demoCase.status !== 'OPEN' && leg.demoCase.status !== 'AT_RISK') {
        throw new DomainError('CASE_NOT_OPEN', `${leg.demoCase.caseRef} is not open.`)
      }

      /*
       * Case Log India is asked about four purposes — an evaluation, either
       * stand-by, a tender — and about the installation once the instrument is
       * on its way to the customer. Refused here as well as not offered, so a
       * stale screen cannot log a call that nobody should have been sent.
       */
      const aCall = what === 'SERVICE_CALL_LOGGED' || what === 'CASE_NUMBER_ADDED' || what === 'DEINSTALL_CALL_LOGGED'
      if (aCall && !leg.demoCase.category.requiresInstallationCase) {
        throw new DomainError('CASE_LOG_NOT_NEEDED', `${leg.demoCase.category.name} needs no case log.`)
      }
      if ((what === 'SERVICE_CALL_LOGGED' || what === 'CASE_NUMBER_ADDED') && (leg.direction !== 'FORWARD' || !leg.dispatchedAt)) {
        throw new DomainError(
          'CASE_LOG_NOT_YET',
          'Case Log India is asked once the instrument is on its way to the customer.',
        )
      }
      /**
       * Arrival gates the physical facts, but not the paperwork that precedes
       * them.
       *
       * Logging the installation call is a request to Case Log India to send an
       * engineer, and the whole point of it is to be in their queue *before* the
       * instrument lands — an engineer booked the day the box arrives is an
       * engineer a week late. So it can be raised from the moment the booking is
       * approved, by either the requestor or Sales Admin, whoever gets there
       * first; they see the same record, because there is only one.
       *
       * Installing and de-installing still need the instrument to be there.
       */
      const needsArrival = what === 'DE_INSTALLED' || what === 'INSTALLED'
      if (needsArrival && !leg.deliveredAt) {
        throw new DomainError(
          'NOT_DELIVERED',
          'Nothing can be recorded against a leg that has not arrived yet. Confirm the delivery first.',
        )
      }

      const at = payload.at ? new Date(payload.at) : new Date()
      if (at > new Date()) {
        throw new DomainError('FUTURE_DATE', 'That date is in the future.')
      }

      const data: Record<string, unknown> =
        what === 'DE_INSTALLED'
          ? { deInstalledAt: at }
          : what === 'INSTALLED'
            ? { installedAt: at, ...(payload.workOrderNumber ? { workOrderNumber: payload.workOrderNumber } : {}) }
            : what === 'DEINSTALL_CALL_LOGGED'
              ? {
                  deInstallCaseLogRequestedAt: at,
                  ...(payload.serviceCaseNumber ? { deInstallServiceCaseNumber: payload.serviceCaseNumber } : {}),
                }
              : what === 'CASE_NUMBER_ADDED'
                ? {
                    // The number alone; a call nobody recorded is stamped as logged now.
                    serviceCaseNumber: payload.serviceCaseNumber,
                    ...(leg.caseLogRequestedAt ? {} : { caseLogRequestedAt: at }),
                  }
                : {
                  caseLogRequestedAt: at,
                  ...(payload.serviceCaseNumber ? { serviceCaseNumber: payload.serviceCaseNumber } : {}),
                }

      const updated = await tx.movementLeg.update({ where: { id: legId }, data: data as never })

      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: what,
          fromStatus: leg.status,
          toStatus: leg.status,
          actorUserId: actor.id,
          payload: { at: at.toISOString(), ...payload },
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: what,
        actor,
        detail: { caseRef: leg.demoCase.caseRef, at: at.toISOString(), ...payload },
      })

      return {
        legId,
        caseRef: leg.demoCase.caseRef,
        installedAt: updated.installedAt,
        deInstalledAt: updated.deInstalledAt,
        caseLogRequestedAt: updated.caseLogRequestedAt,
        serviceCaseNumber: updated.serviceCaseNumber,
        workOrderNumber: updated.workOrderNumber,
      }
    })
  }

  /**
   * The holder says the demo is finished.
   *
   * This is the requestor's whole vocabulary for the end of a demo, and it is
   * deliberately one word: they wanted an instrument, they got it, they are
   * done with it. What happens next — back to Chennai, or straight on to the
   * next customer — is a routing decision that needs the whole country's
   * stock position in view, and the requestor cannot see that. So this records
   * the fact and hands the decision to Sales Admin.
   *
   * Nothing moves. No challan is drawn, no direction is derived, no number is
   * allocated. The instrument is exactly where it was; what changes is that
   * somebody is now waiting on Sales Admin rather than on the demo.
   */
  async releaseForMove(
    legId: string,
    note: string | undefined,
    actor: CurrentUser,
    /**
     * The engineer took it out while they were there.
     *
     * Very often the person declaring the demo over is the person who just
     * unplugged it, and making them come back to a second screen to say so is
     * how a de-installation sits unrecorded for a fortnight while the return
     * challan waits on it.
     */
    deInstalledOnSite = false,
    /**
     * The days, when they were not today (28-Sep): the demo finished on, and
     * the engineer took it out on. Never in the future; never before the
     * delivery, or the installation, they follow.
     */
    days: { readonly finishedOn?: string | undefined; readonly deInstalledOn?: string | undefined } = {},
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const leg = await tx.movementLeg.findUnique({
        where: { id: legId },
        include: {
          demoCase: {
            include: {
              requestor: { select: { id: true, displayName: true, email: true } },
              asset: { select: { description1: true, serialNumber: true } },
              requests: CASE_OWNERS_SELECT.requests,
              category: { select: { requiresInstallationCase: true } },
            },
          },
          shipToAddress: { select: { name: true, city: true, addressLines: true, contactName: true, contactPhone: true, contactEmail: true } },
        },
      })
      if (!leg) throw new NotFoundError('That leg')

      // Own case, or Sales Admin acting for somebody who is out of the office.
      assertMayAct(actor, ownersOfCase(leg.demoCase), 'case', 'end the demo')

      const next = applyLegTransition(leg.status as LegStatus, 'RELEASE_FOR_MOVE', {
        caseIsOpen: leg.demoCase.status === 'OPEN' || leg.demoCase.status === 'AT_RISK',
      })

      const releasedAt = days.finishedOn ? recordedDate(days.finishedOn, leg.installedAt ?? leg.deliveredAt) : new Date()

      /**
       * A demo that ends on an installed instrument owes a de-installation.
       *
       * Raised here, automatically, because it is the moment the need appears
       * and because nobody was raising it: the engineer's visit was arranged in
       * somebody's inbox and the return challan sat blocked meanwhile. Where the
       * holder says it came out on the spot, both facts land together.
       */
      const owesDeInstallation = !!leg.installedAt && !leg.deInstalledAt
      const deInstalledAt = !owesDeInstallation
        ? null
        : days.deInstalledOn
          ? recordedDate(days.deInstalledOn, leg.installedAt)
          : deInstalledOnSite
            ? releasedAt
            : null
      /*
       * Case Log India is asked for the engineer only for a purpose that has a
       * case log, and asking is logging the call — so the call is stamped,
       * and nobody is offered "Book the engineer" for an engineer already
       * booked. It was asked for every purpose and stamped for none.
       */
      const asksCaseLog =
        owesDeInstallation && !deInstalledAt && leg.demoCase.category.requiresInstallationCase && !leg.deInstallCaseLogRequestedAt

      await tx.movementLeg.update({
        where: { id: legId },
        data: {
          status: next,
          releasedAt,
          releaseNote: note ?? null,
          ...(owesDeInstallation ? { deInstallRequestedAt: releasedAt } : {}),
          ...(deInstalledAt ? { deInstalledAt } : {}),
          ...(asksCaseLog ? { deInstallCaseLogRequestedAt: releasedAt } : {}),
        },
      })

      await tx.legEvent.create({
        data: {
          movementLegId: legId,
          eventType: 'RELEASE_FOR_MOVE',
          fromStatus: leg.status,
          toStatus: next,
          actorUserId: actor.id,
          payload: { note: note ?? null, releasedFrom: leg.shipToAddress?.name ?? null },
        },
      })
      await this.extensions.withdrawWaitingInTx(tx, legId, 'The demo was marked finished.', actor)
      await this.audit.recordChanges(tx, {
        entityType: 'MovementLeg',
        entityId: legId,
        action: 'RELEASE_FOR_MOVE',
        actor,
        changes: [{ field: 'status', from: leg.status, to: next }],
      })

      /**
       * Sales Admin is the one this now waits on, so Sales Admin is the one
       * told. Queued rather than sent (C-4): the outbox owns delivery, and a
       * transaction that rolls back has not emailed anybody.
       */
      /**
       * The de-installation ask, composed as the case-log mail it has to be.
       *
       * Case Log India schedules the engineer, so the words are theirs — the
       * same composer the installation call uses, with the purpose that says
       * this instrument is coming out rather than going in.
       */
      if (asksCaseLog) {
        const email = composeCaseLogEmail({
          purpose: 'DE_INSTALLATION',
          instrument: leg.demoCase.asset.description1,
          serialNumber: leg.demoCase.asset.serialNumber,
          customerName: leg.shipToAddress?.name ?? 'the customer',
          address: [leg.shipToAddress?.addressLines, leg.shipToAddress?.city].filter(Boolean).join(', '),
          contactName: leg.shipToAddress?.contactName ?? null,
          contactPhone: leg.shipToAddress?.contactPhone ?? null,
          contactEmail: leg.shipToAddress?.contactEmail ?? null,
          raisedByName: actor.displayName,
          raisedByEmail: actor.email,
          // The requestor hears about it either way; the mail says so.
          copyTo: [leg.demoCase.requestor.email].filter((e) => e && e !== actor.email),
        })
        await this.notifications.notify(tx, 'DEINSTALL_REQUESTED', {
          legId,
          caseId: leg.demoCaseId,
          caseRef: leg.demoCase.caseRef,
          instrument: leg.demoCase.asset.description1,
          serialNumber: leg.demoCase.asset.serialNumber,
          currentlyAt: leg.shipToAddress?.name ?? null,
          city: leg.shipToAddress?.city ?? null,
          subject: email.subject,
          body: email.body,
        })
      }

      await this.notifications.notify(tx, 'READY_TO_MOVE', {
        legId,
        caseId: leg.demoCaseId,
        caseRef: leg.demoCase.caseRef,
        instrument: leg.demoCase.asset.description1,
        serialNumber: leg.demoCase.asset.serialNumber,
        actorName: actor.displayName,
        currentlyAt: leg.shipToAddress?.name ?? 'unknown',
        city: leg.shipToAddress?.city ?? null,
        note: note ?? null,
      })

      return {
        legId,
        caseId: leg.demoCaseId,
        caseRef: leg.demoCase.caseRef,
        status: next,
        releasedAt,
        /** So the screen can say the engineer has been asked for — only where one was. */
        deInstallationRequested: asksCaseLog,
        deInstalledOnSite: !!deInstalledAt,
        currentlyAt: leg.shipToAddress?.name ?? null,
      }
    })
  }

  /**
   * Chases somebody, and records that it happened.
   *
   * This is the answer to “how does this beat the spreadsheet”. A
   * spreadsheet can hold where everything is. It cannot hold that Sales Admin
   * asked for the de-installation report on Tuesday, asked again on Friday and
   * has had no reply — which is the fact that decides whether the next call
   * is a reminder or an escalation. That history is the product.
   */
  /**
   * The facts the chase email is written from, and the email itself.
   *
   * One composer serves both the preview (shown to the sender before anything
   * is recorded) and the send (carried in the outbox payload), so what was
   * approved is what goes out — the same sentence, byte for byte.
   */
  private async composeChase(
    tx: Tx,
    caseId: string,
    input: { kind: string; note?: string | null | undefined },
    actor: CurrentUser,
  ) {
    const demoCase = await tx.demoCase.findUnique({
      where: { id: caseId },
      include: {
        requestor: { select: { displayName: true, email: true } },
        asset: { select: { description1: true, serialNumber: true } },
        legs: {
          orderBy: { legSequence: 'asc' },
          include: { shipToAddress: { select: { name: true } } },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')

    const live = [...demoCase.legs]
      .reverse()
      .find((l) => !['GRN_RECORDED', 'CANCELLED', 'REJECTED'].includes(l.status))
    const inTransit = live && ['DISPATCHED', 'RETURN_IN_TRANSIT'].includes(live.status)
    // An undispatched non-first leg has not moved anything: the instrument
    // stands where the previous leg left it. Telling the requestor their
    // instrument is "at Chennai" while it sits in their own lab is how an
    // email loses its reader in the first line.
    const placeName = live
      ? hasNotMovedYet(live)
        ? (demoCase.legs.find((l) => l.legSequence === live.legSequence - 1)?.shipToAddress.name ??
          live.shipToAddress.name)
        : live.shipToAddress.name
      : (await this.origin.originWarehouse(tx)).name

    const clock = caseClock(
      {
        firstDispatchedAt: demoCase.firstDispatchedAt,
        grnAt: demoCase.grnAt,
        statutoryLimitDays: demoCase.statutoryLimitDays,
      },
      new Date(),
    )

    const email = composeChaseEmail({
      kind: input.kind,
      caseRef: demoCase.caseRef,
      challanNumber: live?.challanNumber ?? null,
      instrument: demoCase.asset.description1,
      serialNumber: demoCase.asset.serialNumber,
      wherePhrase: inTransit ? `on its way to ${placeName}` : `at ${placeName}`,
      requestorName: demoCase.requestor.displayName,
      requestorEmail: demoCase.requestor.email,
      elapsedDays: clock.started ? clock.elapsedDays : null,
      limitDays: demoCase.statutoryLimitDays,
      breached: clock.breached,
      note: input.note,
      senderName: actor.displayName,
    })
    return { demoCase, email }
  }

  /** The email a chase would send, for the sender to read before it exists. */
  async chaseEmailPreview(caseId: string, kind: string, note: string | undefined, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const { email } = await this.composeChase(tx, caseId, { kind, note }, actor)
      return email
    })
  }

  async raiseFollowUp(
    caseId: string,
    input: { legId?: string | undefined; kind: string; note?: string | undefined },
    actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const { email } = await this.composeChase(tx, caseId, input, actor)

      const demoCase = await tx.demoCase.findUnique({
        where: { id: caseId },
        include: {
          requestor: { select: { displayName: true, email: true } },
          legs: { orderBy: { legSequence: 'asc' }, select: { id: true, status: true, legSequence: true } },
        },
      })
      if (!demoCase) throw new NotFoundError('That case')

      if (input.legId && !demoCase.legs.some((l) => l.id === input.legId)) {
        throw new DomainError('LEG_NOT_ON_CASE', 'That leg does not belong to this case.')
      }
      const legId = input.legId ?? demoCase.legs[demoCase.legs.length - 1]?.id ?? null

      // Who DIMS can actually reach. Customer and carrier contacts are not in
      // the model yet, so a chase aimed at either goes to the requestor, who
      // holds the relationship — and the note says which it was.
      const recipients = demoCase.requestor.email

      const followUp = await tx.followUp.create({
        data: {
          demoCaseId: caseId,
          movementLegId: legId,
          kind: input.kind,
          note: input.note ?? null,
          recipients,
          raisedByUserId: actor.id,
          raisedByName: actor.displayName,
        },
      })

      await tx.caseEvent.create({
        data: {
          demoCaseId: caseId,
          eventType: 'FOLLOW_UP_RAISED',
          actorUserId: actor.id,
          payload: { kind: input.kind, note: input.note ?? null, recipients },
        },
      })
      await this.audit.record(tx, {
        entityType: 'DemoCase',
        entityId: caseId,
        action: 'FOLLOW_UP_RAISED',
        actor,
        detail: { kind: input.kind, recipients, legId, note: input.note ?? null },
      })

      await this.notifications.notify(tx, 'FOLLOW_UP', {
        caseId,
        legId,
        caseRef: demoCase.caseRef,
        kind: input.kind,
        note: input.note ?? null,
        // The words the sender approved, byte for byte. The transport sends
        // these, not a re-rendering.
        subject: email.subject,
        body: email.body,
        actorName: actor.displayName,
      })

      const total = await tx.followUp.count({ where: { demoCaseId: caseId } })

      return {
        id: followUp.id,
        caseId,
        caseRef: demoCase.caseRef,
        kind: followUp.kind,
        note: followUp.note,
        recipients,
        raisedAt: followUp.raisedAt,
        raisedByName: followUp.raisedByName,
        totalOnThisCase: total,
      }
    })
  }

  /**
   * Every paper on a case, whichever leg or request it arrived with.
   *
   * A case that has run three legs has papers attached to three different
   * requests as well as to the legs themselves, and the person deciding on leg
   * three has to be able to read the agreement that came in with leg one.
   * Hanging a document off the thing it arrived with is right; making somebody
   * hunt across four screens for it is not.
   */
  /**
   * What happened on a case, newest first (note 16): every event its
   * movements and the case itself recorded, and every field somebody changed
   * on them, read back as lines. It was all written down and nothing read it.
   */
  async caseHistory(caseId: string) {
    const demoCase = await this.prisma.demoCase.findUnique({
      where: { id: caseId },
      select: {
        id: true,
        events: { orderBy: { occurredAt: 'desc' }, take: 200, select: { eventType: true, occurredAt: true, actorUserId: true } },
        legs: {
          orderBy: { legSequence: 'asc' },
          select: {
            id: true,
            direction: true,
            legSequence: true,
            challanNumber: true,
            events: {
              orderBy: { occurredAt: 'desc' },
              take: 200,
              select: { eventType: true, occurredAt: true, actorUserId: true },
            },
          },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')

    // Which movement a line is about: its challan, or what it was.
    const about = new Map(
      demoCase.legs.map((leg) => [
        leg.id,
        leg.challanNumber ?? (leg.direction === 'RETURN' ? 'the return' : `movement ${leg.legSequence}`),
      ]),
    )
    const changes = await this.prisma.auditEvent.findMany({
      where: {
        fieldName: { not: null },
        OR: [
          { entityType: 'DemoCase', entityId: demoCase.id },
          { entityType: 'MovementLeg', entityId: { in: demoCase.legs.map((leg) => leg.id) } },
        ],
      },
      orderBy: { occurredAt: 'desc' },
      take: 200,
    })
    const actorIds = [
      ...new Set(
        [...demoCase.events, ...demoCase.legs.flatMap((leg) => leg.events)]
          .map((event) => event.actorUserId)
          .filter((id): id is string => !!id),
      ),
    ]
    const people = new Map(
      (await this.prisma.appUser.findMany({ where: { id: { in: actorIds } }, select: { id: true, displayName: true } })).map(
        (person) => [person.id, person.displayName],
      ),
    )
    const nameOf = (id: string | null) => (id ? (people.get(id) ?? null) : null)

    return historyLines({
      events: [
        ...demoCase.events.map((event) => ({ ...event, who: nameOf(event.actorUserId), about: null })),
        ...demoCase.legs.flatMap((leg) =>
          leg.events.map((event) => ({ ...event, who: nameOf(event.actorUserId), about: about.get(leg.id) ?? null })),
        ),
      ],
      changes: changes.map((change) => ({
        action: change.action,
        fieldName: change.fieldName ?? '',
        oldValue: change.oldValue,
        newValue: change.newValue,
        occurredAt: change.occurredAt,
        who: change.actorName,
        about: change.entityType === 'MovementLeg' ? (about.get(change.entityId) ?? null) : null,
      })),
    }).slice(0, 200)
  }

  async caseDocuments(caseId: string) {
    const demoCase = await this.prisma.demoCase.findUnique({
      where: { id: caseId },
      select: {
        id: true,
        caseRef: true,
        legs: {
          orderBy: { legSequence: 'asc' },
          select: {
            id: true,
            legSequence: true,
            direction: true,
            /** When the last envelope went, for movements that predate the manifest. */
            docketSentAt: true,
            docketSends: { select: { id: true } },
            attachments: {
              where: { isDeleted: false },
              include: { documentType: true, docketPapers: { select: { docketSend: { select: { sentAt: true } } } } },
            },
            demoRequest: {
              select: {
                requestRef: true,
                attachments: {
                  where: { isDeleted: false },
                  include: {
                    documentType: true,
                    docketPapers: { select: { docketSend: { select: { sentAt: true } } } },
                  },
                },
              },
            },
          },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')

    interface Paper {
      id: string
      documentTypeCode: string
      label: string
      fileName: string
      contentType: string
      sizeBytes: number
      sha256: string
      uploadedAt: Date
      uploadedByUserId: string
      uploadedBy: string | null
      validatedAt: Date | null
      /** Where it arrived: with the request, or against the leg afterwards. */
      arrivedWith: string
      /**
       * Which of the two sets it belongs to. A request's papers are the
       * requestor's -- the authorisation, the declaration, the forms somebody
       * signed before any of this moved. A leg's are the desk's: waybills,
       * e-way bills, what the courier handed back. They are all papers, but
       * mixing them into one list makes the desk hunt for its own work, so
       * the screens keep them apart and this says which is which.
       */
      source: 'REQUEST' | 'DESK'
      legSequence: number
      /**
       * When this paper actually went out with a docket, and whether that is
       * recorded or inferred.
       *
       * "Sent with the docket" used to be shown against every paper on the
       * movement the moment `docketSentAt` was set, so Part B of the e-way
       * bill — attached *afterwards* — carried a label saying it had been in
       * the envelope. Now it comes from the manifest. For a movement whose
       * docket went before the manifest existed, `sentCertain` is false and
       * the screen says "probably" rather than claiming.
       */
      sentInDocketAt: Date | null
      sentCertain: boolean
    }

    const papers: Paper[] = []
    const seen = new Set<string>()

    const collect = (
      rows: readonly {
        id: string
        documentTypeCode: string
        fileName: string
        contentType: string
        sizeBytes: number
        sha256: string
        uploadedAt: Date
        uploadedByUserId: string
        validatedAt: Date | null
        documentType: { label: string }
        docketPapers: { docketSend: { sentAt: Date } }[]
      }[],
      arrivedWith: string,
      source: 'REQUEST' | 'DESK',
      legSequence: number,
      envelope: { docketSentAt: Date | null; hasManifest: boolean },
    ) => {
      for (const a of rows) {
        // A request's papers are reachable through every leg that request
        // opened, so the same row can be met twice.
        if (seen.has(a.id)) continue
        seen.add(a.id)
        papers.push({
          id: a.id,
          documentTypeCode: a.documentTypeCode,
          label: a.documentType.label,
          fileName: a.fileName,
          contentType: a.contentType,
          sizeBytes: a.sizeBytes,
          sha256: a.sha256,
          uploadedAt: a.uploadedAt,
          uploadedByUserId: a.uploadedByUserId,
          uploadedBy: null,
          validatedAt: a.validatedAt,
          arrivedWith,
          source,
          legSequence,
          ...(() => {
            const verdict = sentInDocket({
              uploadedAt: a.uploadedAt,
              inSends: a.docketPapers.map((row) => ({ sentAt: row.docketSend.sentAt })),
              legDocketSentAt: envelope.docketSentAt,
              legHasManifest: envelope.hasManifest,
            })
            return { sentInDocketAt: verdict.at, sentCertain: verdict.certain }
          })(),
        })
      }
    }

    for (const leg of demoCase.legs) {
      const envelope = { docketSentAt: leg.docketSentAt, hasManifest: leg.docketSends.length > 0 }
      if (leg.demoRequest)
        collect(
          leg.demoRequest.attachments,
          `Request ${leg.demoRequest.requestRef}`,
          'REQUEST',
          leg.legSequence,
          envelope,
        )
      collect(leg.attachments, `Leg ${leg.legSequence}`, 'DESK', leg.legSequence, envelope)
    }

    // One lookup for the names rather than a join per attachment.
    const uploaders = await this.prisma.appUser.findMany({
      where: { id: { in: [...new Set(papers.map((paper) => paper.uploadedByUserId))] } },
      select: { id: true, displayName: true },
    })
    const nameFor = new Map(uploaders.map((u) => [u.id, u.displayName]))
    for (const paper of papers) paper.uploadedBy = nameFor.get(paper.uploadedByUserId) ?? null

    return { caseId: demoCase.id, caseRef: demoCase.caseRef, documents: papers }
  }

  /**
   * What can be done to each leg of a case right now, asked of the transition
   * table rather than of a list of statuses kept inside a screen.
   */
  async legActions(caseId: string): Promise<Record<string, readonly LegAction[]>> {
    const demoCase = await this.prisma.demoCase.findUnique({
      where: { id: caseId },
      select: {
        status: true,
        category: { select: { requiresInstallationCase: true } },
        legs: {
          select: {
            id: true,
            status: true,
            direction: true,
            totalTaxable: true,
            ewayBillNumber: true,
            dispatchedAt: true,
            deliveredAt: true,
            installedAt: true,
            deInstalledAt: true,
            caseLogRequestedAt: true,
            serviceCaseNumber: true,
            deInstallCaseLogRequestedAt: true,
            docketSentAt: true,
            lines: { select: { hsnCode: true } },
            attachments: { where: { isDeleted: false }, select: { documentTypeCode: true } },
          },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')

    const threshold = await this.settings.ewayBillThreshold()
    const caseIsOpen = demoCase.status === 'OPEN' || demoCase.status === 'AT_RISK'
    const pendingOnward = await this.pendingOnward(this.prisma, caseId)
    const out: Record<string, readonly LegAction[]> = {}

    /**
     * The forward leg a return is bringing home.
     *
     * The newest forward leg that was installed: its de-installation is still
     * owed after the return is raised, and it is recorded against that leg
     * rather than against the return. Found once, outside the loop.
     */
    const heldLeg = [...demoCase.legs]
      .reverse()
      .find((leg) => leg.direction === 'FORWARD' && !!leg.installedAt)

    for (const leg of demoCase.legs) {
      out[leg.id] = actionsForLeg({
        status: leg.status as LegStatus,
        direction: leg.direction as 'FORWARD' | 'RETURN',
        ...(leg.direction === 'RETURN' && heldLeg
          ? {
              heldLeg: {
                id: heldLeg.id,
                installed: true,
                deInstalled: !!heldLeg.deInstalledAt,
                deInstallCallLogged: !!heldLeg.deInstallCaseLogRequestedAt,
              },
            }
          : {}),
        caseIsOpen,
        docketSent: !!leg.docketSentAt,
        alreadyDispatched: !!leg.dispatchedAt,
        installed: !!leg.installedAt,
        attachedDocumentTypeCodes: leg.attachments.map((a) => a.documentTypeCode),
        // A leg that has been stamped carries its HSN codes on the line, which
        // is the point of storing them there rather than reading the product
        // again; a leg with no lines yet has nothing to fail on.
        everyLineHasHsnAndGst: leg.lines.every((l) => !!l.hsnCode),
        hasEwayBill: !!leg.ewayBillNumber,
        requiresEwayBill: new Decimal(leg.totalTaxable.toString()).greaterThan(threshold),
        delivered: !!leg.deliveredAt,
        deInstalled: !!leg.deInstalledAt,
        serviceCallLogged: !!leg.caseLogRequestedAt,
        caseNumberRecorded: !!leg.serviceCaseNumber,
        deInstallCallLogged: !!leg.deInstallCaseLogRequestedAt,
        expectsInstallation: demoCase.category.requiresInstallationCase,
        pendingOnward,
      })
    }

    return out
  }

  /**
   * The onward booking still waiting on this case, if any.
   *
   * An onward move makes its movement only when it is approved, so until then
   * the request is its only trace. `except` leaves out the request being sent
   * or approved, which is not waiting on itself.
   */
  async pendingOnward(db: Tx | PrismaService, caseId: string, except: string | null = null): Promise<PendingOnward | null> {
    const request = await db.demoRequest.findFirst({
      where: {
        demoCaseId: caseId,
        isOnwardLeg: true,
        status: { in: [...OPEN_ONWARD_STATUSES] },
        ...(except ? { id: { not: except } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: { requestRef: true, shipToAddress: { select: { city: true } } },
    })
    return request ? { requestRef: request.requestRef, toCity: request.shipToAddress?.city ?? null } : null
  }

  /**
   * Whether an onward booking may be raised, or sent, on this case now.
   *
   * It used to be checked only at approval, so a booking could be raised and
   * sent to its reviewer for an instrument already on its way home, or on top
   * of another onward booking still waiting. The same guard the approval runs,
   * run at the door.
   */
  async assertMayGoOnward(tx: Tx, caseId: string, except: string | null): Promise<void> {
    const demoCase = await tx.demoCase.findUnique({
      where: { id: caseId },
      select: {
        status: true,
        legs: {
          where: { status: { notIn: [...TERMINAL_LEG_STATUSES] } },
          orderBy: { legSequence: 'desc' },
          take: 1,
          select: { status: true },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')
    const live = demoCase.legs[0]
    if (!live) return
    applyLegTransition(live.status as LegStatus, 'RAISE_ONWARD_LEG', {
      caseIsOpen: demoCase.status === 'OPEN' || demoCase.status === 'AT_RISK',
      destinationIsOriginWarehouse: false,
      pendingOnward: await this.pendingOnward(tx, caseId, except),
    })
  }

  /**
   * Withdraw the onward booking waiting on this case, inside the caller's
   * transaction: its steps cancelled, its claims let go, the people told.
   */
  async withdrawPendingOnwardInTx(tx: Tx, caseId: string, actor: CurrentUser, reason: string): Promise<string | null> {
    const request = await tx.demoRequest.findFirst({
      where: { demoCaseId: caseId, isOnwardLeg: true, status: { in: [...OPEN_ONWARD_STATUSES] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, requestRef: true, status: true },
    })
    if (!request) return null
    await tx.approvalTask.updateMany({
      where: { demoRequestId: request.id, status: { in: ['PENDING', 'WAITING'] } },
      data: { status: 'CANCELLED' },
    })
    await this.reservations.release(tx, request.id, reason)
    await tx.demoRequest.update({ where: { id: request.id }, data: { status: 'WITHDRAWN' } })
    await this.audit.recordChanges(tx, {
      entityType: 'DemoRequest',
      entityId: request.id,
      action: 'REQUEST_WITHDRAWN',
      actor,
      changes: [{ field: 'status', from: request.status, to: 'WITHDRAWN' }],
    })
    await this.notifications.notify(tx, 'REQUEST_WITHDRAWN', {
      requestId: request.id,
      requestRef: request.requestRef,
      actorName: actor.displayName,
      reason,
      cancelledChallan: null,
    })
    return request.requestRef
  }

  private async nextCaseRef(tx: Tx): Promise<string> {
    const now = new Date()
    const rows = await tx.$queryRaw<{ nextValue: number; periodKey: string }[]>`
      SELECT "nextValue", "periodKey" FROM "NumberingSeries" WHERE "seriesCode" = 'CASE_REF' FOR UPDATE`
    const series = rows[0]
    if (!series) throw new DomainError('NUMBERING_SERIES_MISSING', 'The case reference series is not configured.')
    const periodKey = `CY${now.getUTCFullYear()}`
    const value = series.periodKey === periodKey ? series.nextValue : 1
    await tx.numberingSeries.update({
      where: { seriesCode: 'CASE_REF' },
      data: { nextValue: value + 1, periodKey },
    })
    return formatCaseRef(value, now)
  }

}
