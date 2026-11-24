/**
 * The request lifecycle, up to the point a leg exists.
 *
 * Draft → Submitted → Validated (a unit is reserved) → Pending approval.
 * Approval and everything after it belongs to the approvals and cases modules.
 *
 * The document gate lives here and it is hard, because the business asked for
 * it to be: "otherwise it will give us an error". Submit is refused, by name,
 * for every paper still missing.
 */

import { Injectable } from '@nestjs/common'
import { Decimal } from 'decimal.js'
import type { Prisma, RequestStatus } from '@prisma/client'
import { DomainError, NotFoundError } from '../common/domain-error'
import { assertMayAct, OwnershipError } from '../common/access'
import type { CurrentUser } from '../common/identity'
import { AuditService } from '../infrastructure/audit.service'
import { OriginService } from '../infrastructure/origin.service'
import { NotificationsService } from '../notifications/notifications.service'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { SettingsService } from '../infrastructure/settings.service'
import { ReservationService } from '../inventory/reservation.service'
import { CANDIDATE_PEOPLE, isLiveCandidate } from '../approvals/steps'
import { DeskService } from '../approvals/desk.service'
import {
  asFieldValue,
  asJson,
  EDITABLE_REQUEST_FIELDS,
  requestContent,
  type EditableRequestField,
  type FieldValue,
  type RequestSnapshot,
} from '../approvals/request-content'
import { ChainService } from '../approvals/chain.service'
import { CasesService } from '../cases/cases.service'
import { unitsOnMovement } from '../cases/custody'
import { applyLegTransition, openLegOf, TERMINAL_LEG_STATUSES } from '../domain/leg-state-machine'
import { demoWindowProblems } from '../domain/demo-window'
import { resolveValuation } from '../domain/valuation'
import { formatRequestRef } from '../domain/numbering-format'
import { createShipToInTx, type ShipToFacts } from '../customers/ship-to'

/** What `edit` may change: the editable fields, and the lines. Absent means leave it. */
export type EditRequestInput = {
  [K in EditableRequestField]?: K extends 'boxCount' | 'approxWeightKg'
    ? number | null
    : K extends 'noticePeriodAcknowledged'
      ? boolean
      : string | null
} & {
  lines?: { productId: string; quantityRequested: number; preferredAssetId?: string | null }[]
  /** A new address, written in the edit's own transaction. See `ship-to.ts`. */
  shipTo?: ShipToFacts
}

/** The editable fields that hold a date. */
const DATE_FIELDS: ReadonlySet<string> = new Set(['requiredByDate', 'demoDate', 'expectedReturnDate', 'demonstrationAt'])

export interface CreateRequestInput {
  /** Set only for an onward move; a first leg creates its own case. */
  demoCaseId?: string | null
  /**
   * Who the request is *for*, when that is not the person raising it.
   *
   * Sales Admin raises requests on behalf of sales people who are with a
   * customer and cannot stop to fill a form ("sometimes they are busy in the
   * customer and then they need urgently", 5:49). Both facts are kept: the
   * actor is always `raisedByUserId`, and this becomes `requestorUserId` — the
   * field every reminder, chase and statutory alert resolves against, so
   * getting it wrong points the whole follow-up machinery at the wrong person.
   */
  requestorUserId?: string | null
  categoryCode: string
  division: 'LSG' | 'CDG'
  requestingFunction: string
  customerId?: string | null
  shipToAddressId?: string | null
  /** The address itself, instead of an id: written in the create's own transaction. */
  shipTo?: ShipToFacts
  shipToPartyType: string
  endUserLocation?: string | null
  requiredByDate?: string | null
  /** When the demo is meant to happen, and when they expect to be finished. */
  demoDate?: string | null
  expectedReturnDate?: string | null
  boxCount?: number | null
  approxWeightKg?: number | null
  dispatchMode?: 'AIR' | 'ROAD' | null
  /** Who hands it over at the pickup, where the booking already knows. */
  pickupContactName?: string | null
  pickupContactPhone?: string | null
  pickupContactEmail?: string | null
  remarks?: string | null
  /** Category H only: a tender demonstration is booked, not just addressed. */
  tenderNumber?: string | null
  demonstrationAt?: string | null
  venue?: string | null
  /**
   * `preferredAssetId` is the slot the requestor picked — a city and a
   * return-by date on the form, an asset id underneath. One line per unit;
   * quantity-tracked accessories carry a quantity and no binding.
   */
  lines: { productId: string; quantityRequested: number; preferredAssetId?: string | null }[]
}

/**
 * How many rows a list will return before it stops.
 *
 * Five hundred rather than two hundred, and named rather than typed inline,
 * because the endpoint has to be able to say when it bit.
 */
export const LIST_CAP = 500

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly origin: OriginService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly reservations: ReservationService,
    private readonly cases: CasesService,
    private readonly desk: DeskService,
    private readonly chain: ChainService,
  ) {}

  /**
   * Which papers this request still owes, evaluated against the stored
   * requirements rather than a hardcoded list, so a rule change is a data
   * change (AP-2).
   */
  async missingDocuments(tx: Tx, demoRequestId: string, phase = 'REQUEST') {
    const request = await tx.demoRequest.findUnique({
      where: { id: demoRequestId },
      include: {
        attachments: { where: { isDeleted: false } },
        category: { include: { documentRequirements: { include: { documentType: true } } } },
      },
    })
    if (!request) throw new NotFoundError('That request')

    const attached = new Set(request.attachments.map((a) => a.documentTypeCode))

    // Some purposes waive the paperwork on an onward move, on the grounds that
    // the papers were taken at the first leg and the instrument has not been
    // back since. That is a business decision held as configuration (AP-2), and
    // it was being ignored — the flag existed and nothing read it.
    if (request.isOnwardLeg && !request.category.onwardLegRequiresDocuments) return []

    const applicable = request.category.documentRequirements.filter((requirement) => {
      if (requirement.phase !== phase || !requirement.isMandatory) return false
      if (!requirement.appliesWhen) return true
      const condition = requirement.appliesWhen as { field?: string; in?: string[] }
      if (condition.field === 'shipToPartyType' && Array.isArray(condition.in)) {
        return condition.in.includes(request.shipToPartyType)
      }
      return true
    })

    // Category A accepts either the evaluation agreement or a tender document.
    // Modelled as an either-or pair rather than two separate obligations.
    const EITHER_OR: Record<string, string> = { SALES_EVAL_AGREEMENT: 'TENDER_DOCUMENT' }

    return applicable
      .filter((requirement) => {
        if (attached.has(requirement.documentTypeCode)) return false
        const alternative = EITHER_OR[requirement.documentTypeCode]
        return !(alternative && attached.has(alternative))
      })
      .map((requirement) => ({
        documentTypeCode: requirement.documentTypeCode,
        label: requirement.documentType.label,
      }))
  }

  async create(input: CreateRequestInput, actor: CurrentUser) {
    const freeze = await this.settings.requestsFrozen()

    return this.prisma.runInTransaction(async (tx) => {
      // The freeze is a guard on the state machine, not a UI concern.
      applyLegTransition(null, 'CREATE_DRAFT', { requestsFrozen: freeze.frozen })

      const category = await tx.categoryMaster.findUnique({ where: { categoryCode: input.categoryCode } })
      if (!category?.isActive) throw new NotFoundError('That purpose of issuance')

      let lines = input.lines

      // An onward move attaches to a case that is already running. The case
      // clock carries forward untouched — that is the whole point of the case
      // being the unit the statutory limit is measured against.
      if (input.demoCaseId) {
        /**
         * Only Sales Admin decides where an instrument goes next.
         *
         * A requestor's vocabulary for the end of a demo is one word: they are
         * finished with it. Sending it on to a second customer instead of back
         * to Chennai is a stock-routing decision that needs the whole
         * country's position in view, and it changes who is answerable for an
         * instrument that then goes missing. Enforced here rather than only in
         * the UI, because a rule that lives in a screen is not a rule.
         */
        if (!actor.roles.includes('SALES_ADMIN')) {
          throw new DomainError(
            'ONWARD_IS_ADMIN_ONLY',
            'Only Sales Admin can send an instrument on to another location. Mark the demo finished and they will arrange it.',
          )
        }

        const demoCase = await tx.demoCase.findUnique({
          where: { id: input.demoCaseId },
          include: {
            asset: { select: { productId: true, description1: true } },
            legs: { orderBy: { legSequence: 'asc' }, select: { id: true, status: true } },
          },
        })
        if (!demoCase) throw new NotFoundError('That case')
        if (demoCase.status === 'CLOSED' || demoCase.status === 'CONVERTED_TO_SALE') {
          throw new DomainError(
            'CASE_NOT_OPEN',
            `${demoCase.caseRef} is ${demoCase.status.toLowerCase().replace(/_/g, ' ')}, so nothing further can move on it.`,
          )
        }

        /*
         * On an onward move there is nothing to choose: it is the box already
         * out on the case, every unit in it, moving to a new address
         * (29-Sep-2026, Shashank: "Every unit"). Deriving the lines here rather
         * than trusting the client is what stops an onward move quietly
         * becoming a request for a different product -- and what stops it
         * taking the case's own unit alone, which left the second unit of a
         * pair on a movement nothing could send home.
         */
        const live = openLegOf(demoCase.legs)
        const carried = live ? await unitsOnMovement(tx, live.id) : [demoCase.assetId]
        const products = await tx.demoAsset.findMany({
          where: { id: { in: carried } },
          select: { id: true, productId: true },
        })
        lines = carried.map((assetId) => {
          const productId = products.find((one) => one.id === assetId)?.productId
          if (!productId) {
            throw new DomainError(
              'NO_PRODUCT_ON_CASE',
              `A unit on ${demoCase.caseRef} is not linked to a catalogue product, so it cannot be moved on.`,
            )
          }
          return { productId, quantityRequested: 1, preferredAssetId: assetId }
        })

        // Only while it can go on from where it stands, and only once.
        await this.cases.assertMayGoOnward(tx, demoCase.id, null)
      }

      if (!lines.length) throw new DomainError('NO_LINES', 'A request needs at least one product on it.')

      /**
       * A slot has to be a unit of the product on its own line. The slot ids
       * come from the slots endpoint, but ids in a request body are claims,
       * not facts — and a claim that binds a thermal cycler to an imaging
       * system line would surface two steps later as a very confusing challan.
       */
      const boundAssetIds = lines.map((l) => l.preferredAssetId).filter((v): v is string => !!v)
      if (boundAssetIds.length) {
        const bound = await tx.demoAsset.findMany({
          where: { id: { in: boundAssetIds } },
          select: { id: true, productId: true, isActive: true },
        })
        for (const line of lines) {
          if (!line.preferredAssetId) continue
          const asset = bound.find((a) => a.id === line.preferredAssetId)
          if (!asset?.isActive) throw new NotFoundError('One of the units picked')
          if (asset.productId !== line.productId) {
            throw new DomainError('SLOT_WRONG_PRODUCT', 'That slot is not a unit of the product on this line.', {
              productId: line.productId,
              preferredAssetId: line.preferredAssetId,
            })
          }
        }
      }

      /**
       * Raising it for somebody else is Sales Admin's privilege, not everyone's.
       *
       * Without the role check any requestor could file a request in a
       * colleague's name and hand them an instrument they have never heard of,
       * along with every reminder that follows it.
       */
      let requestorUserId = actor.id
      if (input.requestorUserId && input.requestorUserId !== actor.id) {
        if (!actor.roles.includes('SALES_ADMIN')) {
          throw new DomainError(
            'ON_BEHALF_IS_ADMIN_ONLY',
            'Only Sales Admin can raise a request on somebody else\u2019s behalf.',
          )
        }
        const owner = await tx.appUser.findUnique({ where: { id: input.requestorUserId } })
        if (!owner?.isActive) throw new NotFoundError('That person')
        requestorUserId = owner.id
      }

      /**
       * The planned window, checked against what this purpose allows.
       *
       * Refused here rather than at approval: a 90-day window under a 45-day
       * purpose is not something an approver can fix, and finding out two days
       * later wastes both their time and the requestor's. The dates bind
       * nothing — what binds is stamped from what actually happens — so this is
       * the one moment the plan can be sanity-checked at all.
       */
      const windowProblems = demoWindowProblems(
        {
          demoDate: input.demoDate ? new Date(input.demoDate) : null,
          expectedReturnDate: input.expectedReturnDate ? new Date(input.expectedReturnDate) : null,
        },
        category.legMaxDurationDays,
        new Date(),
      )
      if (windowProblems.length) {
        throw new DomainError('DEMO_WINDOW_INVALID', windowProblems.map((p) => p.message).join(' '), {
          problems: windowProblems.map((p) => p.code),
        })
      }

      /*
       * The address, written here when it came with the request, so that a
       * refusal anywhere in this transaction takes it with it.
       */
      if (input.shipTo && input.shipToAddressId) {
        throw new DomainError('ADDRESS_TWICE', 'Send the address or its id, not both.')
      }
      const shipToAddressId = input.shipTo
        ? (await createShipToInTx(tx, this.audit, input.shipTo, actor)).id
        : (input.shipToAddressId ?? null)
      await this.refuseIfAddressedHome(tx, shipToAddressId)

      const requestRef = await this.nextRequestRef(tx)

      const request = await tx.demoRequest.create({
        data: {
          requestRef,
          demoCaseId: input.demoCaseId ?? null,
          isOnwardLeg: !!input.demoCaseId,
          categoryCode: input.categoryCode,
          division: input.division,
          requestingFunction: input.requestingFunction,
          requestorUserId: requestorUserId,
          raisedByUserId: actor.id,
          customerId: input.customerId ?? null,
          shipToAddressId,
          shipToPartyType: input.shipToPartyType,
          endUserLocation: input.endUserLocation ?? null,
          requiredByDate: input.requiredByDate ? new Date(input.requiredByDate) : null,
          demoDate: input.demoDate ? new Date(input.demoDate) : null,
          expectedReturnDate: input.expectedReturnDate ? new Date(input.expectedReturnDate) : null,
          boxCount: input.boxCount ?? null,
          approxWeightKg: input.approxWeightKg ?? null,
          dispatchMode: input.dispatchMode ?? null,
          pickupContactName: input.pickupContactName?.trim() || null,
          pickupContactPhone: input.pickupContactPhone?.trim() || null,
          pickupContactEmail: input.pickupContactEmail?.trim().toLowerCase() || null,
          remarks: input.remarks ?? null,
          tenderNumber: input.tenderNumber ?? null,
          demonstrationAt: input.demonstrationAt ? new Date(input.demonstrationAt) : null,
          venue: input.venue ?? null,
          status: 'DRAFT',
          lines: {
            create: lines.map((line) => ({
              productId: line.productId,
              quantityRequested: line.quantityRequested,
              preferredAssetId: line.preferredAssetId ?? null,
            })),
          },
        },
        include: { lines: true },
      })

      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: request.id,
        action: 'REQUEST_CREATED',
        actor,
        detail: { requestRef, categoryCode: input.categoryCode, lines: input.lines.length },
      })

      return request
    })
  }

  /**
   * A booking is never how an instrument goes home.
   *
   * That is `requestReturn`: no destination, no approval, the RET series. A
   * request addressed to the warehouse is somebody who could not find that
   * door, so it is refused at the front — before a draft, a review and an
   * approval have been spent on it — and told where the door is.
   */
  private async refuseIfAddressedHome(tx: Tx, shipToAddressId: string | null) {
    if (!shipToAddressId) return
    const origin = await this.origin.originWarehouse(tx)
    const { locationId } = await this.origin.resolveShipToLocation(tx, shipToAddressId)
    if (locationId === origin.id) {
      throw new DomainError(
        'RETURN_IS_NOT_A_BOOKING',
        'That address is the Chennai warehouse. To send an instrument back, use Send it home on the case.',
        { shipToAddressId },
      )
    }
  }

  /**
   * Send a request — the first time, or again after it was sent back.
   *
   * Which way it goes is decided here, once, and written on the request: by
   * the business's approval matrix when IT has turned it on (to the FAS
   * reviewer first, or straight to the desk when there is nobody else to
   * cross-check it), by the category table otherwise. Nothing after this reads
   * the switch again, so turning it over never reroutes a request in flight.
   *
   * Sending again is the same act, and it asks one more thing: a sentence
   * saying what changed, because everybody who sees it next saw it before.
   */
  async submit(demoRequestId: string, actor: CurrentUser, input: { changeNote?: string | undefined } = {}) {
    const freeze = await this.settings.requestsFrozen()
    const matrixOn = await this.settings.approvalChain()

    return this.prisma.runInTransaction(async (tx) => {
      const request = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        include: {
          lines: { include: { product: { select: { description: true } } } },
          category: { select: { legMaxDurationDays: true } },
          requestor: { select: { email: true, displayName: true } },
          shipToAddress: { select: { city: true } },
        },
      })
      if (!request) throw new NotFoundError('That request')
      const from = request.status
      if (from !== 'DRAFT' && from !== 'RETURNED') {
        throw new DomainError('ALREADY_SUBMITTED', `This request is already ${request.status.toLowerCase()}.`)
      }
      assertMayAct(actor, request, 'request', 'submit this')

      /**
       * A booking without a reachable requestor is a docket with no address.
       * The requestor's mailbox is where the pickup papers land when the
       * instrument later moves on from their site, so it is checked at the
       * front door rather than discovered at the first return.
       */
      if (!request.requestor.email?.trim()) {
        throw new DomainError(
          'REQUESTOR_EMAIL_MISSING',
          `${request.requestor.displayName} has no email on file, and the booking's papers would have nowhere to go.`,
        )
      }

      await this.refuseIfAddressedHome(tx, request.shipToAddressId)
      if (request.isOnwardLeg && request.demoCaseId) await this.cases.assertMayGoOnward(tx, request.demoCaseId, request.id)

      const missing = await this.missingDocuments(tx, demoRequestId)

      /*
       * The chain is resolved before anything moves, so a requester the
       * matrix does not name is refused with the fix spelled out — not given
       * an invented approver, and not left half-sent.
       */
      const routingMode = matrixOn ? 'MATRIX' : 'CATEGORY'
      const chain = matrixOn ? await this.chain.resolve(tx, request.requestorUserId, actor) : null
      if (chain?.kind === 'refused') {
        throw chain.code === 'NOT_ON_MATRIX'
          ? new DomainError('NOT_ON_MATRIX', chain.message)
          : new DomainError('MATRIX_INCOMPLETE', chain.message)
      }
      const steps = chain?.kind === 'chain' ? chain.steps : null
      const toReview = !!steps && !steps[0]?.skip
      const changeNote = input.changeNote?.trim() || null

      const to = applyLegTransition(from, toReview ? 'SUBMIT_FOR_REVIEW' : 'SUBMIT', {
        requestsFrozen: freeze.frozen,
        mandatoryDocumentsAttached: missing.length === 0,
        mandatoryFieldsPresent: !!request.customerId || !!request.shipToAddressId,
        changeNoteProvided: from !== 'RETURNED' || !!changeNote,
      })

      /**
       * The soft reserves: this booking's claim on the units it picked.
       *
       * Nothing is blocked and nobody is raced — four bookings can claim the
       * same unit and every one of them lands here. The award happens at
       * review, where Sales Admin sees the contention and passes exactly one.
       */
      const boundAssetIds = request.lines.map((l) => l.preferredAssetId).filter((v): v is string => !!v)
      /**
       * The same unit cannot be asked for twice.
       *
       * Soft reserves do not block each other, so nothing here would have
       * complained — the request would sail through review and die at the
       * award, where the reservation index refuses the second claim on one
       * instrument. Refusing it at submit is the difference between a form
       * somebody can fix and a booking that quietly cannot be fulfilled.
       */
      if (new Set(boundAssetIds).size !== boundAssetIds.length) {
        throw new DomainError(
          'SAME_UNIT_TWICE',
          'Two lines are asking for the same instrument. Each line is one unit, so pick a different one for the second — or ask for one fewer.',
        )
      }
      await this.desk.onePickupPointOrRefuse(tx, boundAssetIds)
      await this.desk.wholeMovementOrRefuse(tx, boundAssetIds)
      for (const assetId of boundAssetIds) {
        await this.reservations.softReserve(tx, {
          assetId,
          demoRequestId,
          reservedByUserId: request.requestorUserId,
        })
      }
      // Sent again inside the send-back's hold: it keeps what it held.
      if (from === 'RETURNED') await this.reservations.keep(tx, demoRequestId)

      /**
       * No return-by promise here.
       *
       * It used to be stamped at submit, from today plus the category's
       * allowance — and it was wrong every time, because the allowance measures
       * the demo and the demo has not begun. Between booking and a working
       * instrument sit an approval, a courier and an engineer, and that stretch
       * is exactly the part nobody could predict. So the date is written the
       * moment installation is recorded; until then the requestor is told what
       * it depends on rather than a number that will move.
       */
      /*
       * On the condition that it is still a draft. Read-then-write let two
       * clicks on Send both pass the check above and both write SUBMITTED —
       * and both reserve, and both notify. Exactly one of them changes a row
       * here.
       */
      const round = request.currentRound + 1
      const sent = await tx.demoRequest.updateMany({
        where: { id: demoRequestId, status: from },
        data: { status: to as RequestStatus, submittedAt: new Date(), routingMode, currentRound: round },
      })
      if (sent.count === 0) {
        throw new DomainError('ALREADY_SUBMITTED', 'This request has already been sent.')
      }
      const updated = await tx.demoRequest.findUniqueOrThrow({ where: { id: demoRequestId } })

      // Every send is a round, whichever way it is routed: what it said, and who sent it.
      const content = await requestContent(tx, demoRequestId)
      await tx.requestRound.create({
        data: {
          demoRequestId,
          round,
          routingMode,
          snapshot: asJson(content.snapshot),
          contentHash: content.hash,
          changeNote,
          sentByUserId: actor.id,
        },
      })

      await this.audit.recordChanges(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: from === 'RETURNED' ? 'REQUEST_RESUBMITTED' : 'REQUEST_SUBMITTED',
        actor,
        changes: [
          { field: 'status', from, to },
          ...(changeNote ? [{ field: 'changeNote', from: null, to: changeNote }] : []),
        ],
      })

      if (steps) {
        await this.chain.materialise(tx, demoRequestId, round, steps)
        if (toReview) {
          await this.chain.askForReview(tx, demoRequestId, actor)
          return updated
        }
        // Nobody else to cross-check it: it is at the desk now.
        const arrived = await this.chain.arriveAtDesk(tx, demoRequestId)
        const after = await tx.demoRequest.findUniqueOrThrow({ where: { id: demoRequestId } })
        return arrived.autoReview ? { ...after, autoReview: arrived.autoReview } : after
      }

      await this.notifications.notify(tx, 'REQUEST_SUBMITTED', {
        requestId: demoRequestId,
        requestRef: request.requestRef,
        actorName: actor.displayName,
        instrument: request.lines[0]?.product.description ?? null,
        city: request.shipToAddress?.city ?? null,
      })

      /**
       * Skip-review: when the person submitting is themselves a reviewer,
       * making them review their own booking is ceremony. The same pass runs
       * — award, rates from the master, route — inside a savepoint, so a
       * booking the auto-pass cannot carry (a missing HSN, a contested unit)
       * simply rests at SUBMITTED in the review queue with the reason
       * attached, instead of failing the submit.
       */
      if (actor.roles.includes('SALES_ADMIN')) {
        await tx.$executeRawUnsafe('SAVEPOINT dims_auto_review')
        try {
          const passed = await this.desk.passReview(
            tx,
            demoRequestId,
            { validatedDocumentIds: request.lines.length ? (await tx.attachment.findMany({ where: { demoRequestId, isDeleted: false }, select: { id: true } })).map((a) => a.id) : [] },
            actor,
          )
          await tx.$executeRawUnsafe('RELEASE SAVEPOINT dims_auto_review')
          return { ...passed.request!, autoReview: { passed: true as const } }
        } catch (error) {
          await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT dims_auto_review')
          const note = error instanceof Error ? error.message : 'The review could not run automatically.'
          return { ...updated, autoReview: { passed: false as const, note } }
        }
      }

      return updated
    })
  }

  /**
   * Change a request after it exists.
   *
   * Nothing could, until the approval matrix needed it: the wizard wrote a
   * draft once and afterwards only attached papers, so a send-back could only
   * be answered with a paper or a clone. Three people may change one now, at
   * three moments:
   *
   *   its own people   on a draft, and when it has been sent back
   *   its reviewer     while the FAS cross-check is theirs — Japan's review
   *                    window — where every change is kept as a correction
   *                    and all of them can be discarded at once
   *
   * Only the fields in `EDITABLE_REQUEST_FIELDS`, and the lines. Who it is for
   * is not one of them: that decides who reviews and approves it, and a
   * different person is a different request. Every check the create makes is
   * made again on what changed — the window against the purpose's allowance,
   * the address not being the warehouse, each unit a unit of its line's
   * product, one pickup point.
   */
  async edit(demoRequestId: string, input: EditRequestInput, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const request = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        include: { lines: { where: { struckAt: null }, orderBy: { id: 'asc' } }, category: true },
      })
      if (!request) throw new NotFoundError('That request')

      const correcting = await this.mayChange(tx, request, actor)
      if (input.lines && request.isOnwardLeg) {
        throw new DomainError('WRONG_STATE', 'An onward move carries the units already out on its case; its lines cannot change.')
      }

      const categoryCode = input.categoryCode ?? request.categoryCode
      const category =
        categoryCode === request.categoryCode
          ? request.category
          : await tx.categoryMaster.findUnique({ where: { categoryCode } })
      if (!category?.isActive) throw new NotFoundError('That purpose of issuance')

      const next = <K extends keyof EditRequestInput>(field: K, stored: unknown) =>
        input[field] === undefined ? stored : input[field]
      const asDate = (value: unknown): Date | null => (value ? new Date(String(value)) : null)

      if (input.demoDate !== undefined || input.expectedReturnDate !== undefined || input.categoryCode !== undefined) {
        const problems = demoWindowProblems(
          {
            demoDate: asDate(next('demoDate', request.demoDate)),
            expectedReturnDate: asDate(next('expectedReturnDate', request.expectedReturnDate)),
          },
          category.legMaxDurationDays,
          new Date(),
        )
        if (problems.length) {
          throw new DomainError('DEMO_WINDOW_INVALID', problems.map((p) => p.message).join(' '), {
            problems: problems.map((p) => p.code),
          })
        }
      }
      /*
       * A new address comes with the change and is written with it: a change
       * refused below takes the address with it. It becomes the id the edit
       * sets, so everything after this reads one field.
       */
      if (input.shipTo && input.shipToAddressId) {
        throw new DomainError('ADDRESS_TWICE', 'Send the address or its id, not both.')
      }
      if (input.shipTo) {
        const { shipTo, ...rest } = input
        input = { ...rest, shipToAddressId: (await createShipToInTx(tx, this.audit, shipTo, actor)).id }
      }
      if (input.shipToAddressId) await this.refuseIfAddressedHome(tx, input.shipToAddressId)
      if (input.lines) await this.refuseLines(tx, input.lines)

      const data: Record<string, unknown> = {}
      const changes: { field: string; from: FieldValue; to: FieldValue }[] = []
      for (const field of EDITABLE_REQUEST_FIELDS) {
        const given = input[field]
        if (given === undefined) continue
        const stored = DATE_FIELDS.has(field) ? asDate(given) : given
        const before = asFieldValue(request[field])
        const after = asFieldValue(stored)
        if (before === after) continue
        data[field] = stored
        changes.push({ field, from: before, to: after })
      }
      if (Object.keys(data).length) {
        await tx.demoRequest.update({ where: { id: demoRequestId }, data: data as Prisma.DemoRequestUpdateInput })
      }

      if (input.lines) {
        const moved = await this.replaceLines(tx, request, input.lines, actor, correcting ? 'claim' : 'wait')
        if (moved) changes.push(moved)
      }
      if (!changes.length) return tx.demoRequest.findUniqueOrThrow({ where: { id: demoRequestId } })

      if (correcting) {
        await tx.requestCorrection.createMany({
          data: changes.map((change) => ({
            demoRequestId,
            round: request.currentRound,
            field: change.field,
            fromValue: change.from as Prisma.InputJsonValue,
            toValue: change.to as Prisma.InputJsonValue,
            correctedByUserId: actor.id,
          })),
        })
      }
      await this.audit.recordChanges(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: correcting ? 'REQUEST_CORRECTED' : 'REQUEST_EDITED',
        actor,
        changes: changes.map((change) => ({
          field: change.field,
          from: change.from === null ? null : String(change.from),
          to: change.to === null ? null : String(change.to),
        })),
      })
      return tx.demoRequest.findUniqueOrThrow({ where: { id: demoRequestId } })
    })
  }

  /**
   * Put a request back the way it was when its reviewer got it.
   *
   * From the round's own snapshot, taken when it was sent — the fields and
   * the lines. The corrections stay on the record, marked discarded, so the
   * trail says what was tried; and a request put back is a request unchanged,
   * so a desk that raised it is skipped again as if nothing had happened.
   */
  async discardCorrections(demoRequestId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const request = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        include: { lines: { where: { struckAt: null }, orderBy: { id: 'asc' } }, category: true },
      })
      if (!request) throw new NotFoundError('That request')
      if (!(await this.mayChange(tx, request, actor))) {
        throw new DomainError('WRONG_STATE', 'Corrections are a reviewer’s, while the review is theirs.')
      }
      const round = await tx.requestRound.findUnique({
        where: { demoRequestId_round: { demoRequestId, round: request.currentRound } },
        select: { snapshot: true },
      })
      if (!round) throw new NotFoundError('What this request said when it was sent')
      const snapshot = round.snapshot as unknown as RequestSnapshot

      const data: Record<string, unknown> = {}
      for (const field of EDITABLE_REQUEST_FIELDS) {
        const value = snapshot.fields[field]
        data[field] = DATE_FIELDS.has(field) && typeof value === 'string' ? new Date(value) : value
      }
      await tx.demoRequest.update({ where: { id: demoRequestId }, data: data as Prisma.DemoRequestUpdateInput })
      await this.replaceLines(
        tx,
        request,
        snapshot.lines.map((line) => ({
          productId: line.productId,
          quantityRequested: line.quantity,
          preferredAssetId: line.preferredAssetId,
        })),
        actor,
        'claim',
      )
      const discarded = await tx.requestCorrection.updateMany({
        where: { demoRequestId, round: request.currentRound, discardedAt: null },
        data: { discardedAt: new Date() },
      })
      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: 'CORRECTIONS_DISCARDED',
        actor,
        detail: { round: request.currentRound, corrections: discarded.count },
      })
      return tx.demoRequest.findUniqueOrThrow({ where: { id: demoRequestId } })
    })
  }

  /**
   * Whether this person may change this request now — and whether what they
   * change is a correction (a reviewer's, while the review is theirs).
   */
  private async mayChange(
    tx: Tx,
    request: { id: string; status: string; currentRound: number; requestorUserId: string; raisedByUserId: string },
    actor: CurrentUser,
  ): Promise<boolean> {
    if (request.status === 'DRAFT' || request.status === 'RETURNED') {
      assertMayAct(actor, request, 'request', 'change it')
      return false
    }
    if (request.status === 'IN_REVIEW') {
      const review = await tx.approvalTask.findFirst({
        where: { demoRequestId: request.id, round: request.currentRound, level: 'REVIEW', status: 'PENDING' },
        include: { candidates: CANDIDATE_PEOPLE },
      })
      if (review && actor.roles.includes('REVIEWER') && isLiveCandidate(review.candidates, actor)) return true
      throw new OwnershipError('NOT_YOUR_REQUEST', 'Only its FAS reviewer can change a request while they have it.')
    }
    throw new DomainError(
      'LOCKED',
      'A request is changed while it is a draft or sent back — or by its reviewer, while they have it.',
    )
  }

  /** The line checks the create makes: each unit its line's product, never one unit twice, one pickup point. */
  private async refuseLines(
    tx: Tx,
    lines: readonly { productId: string; quantityRequested: number; preferredAssetId?: string | null | undefined }[],
  ): Promise<void> {
    if (!lines.length) throw new DomainError('NO_LINES', 'A request needs at least one product on it.')
    const bound = lines.map((l) => l.preferredAssetId).filter((v): v is string => !!v)
    if (new Set(bound).size !== bound.length) {
      throw new DomainError(
        'SAME_UNIT_TWICE',
        'Two lines are asking for the same instrument. Each line is one unit, so pick a different one for the second — or ask for one fewer.',
      )
    }
    if (bound.length) {
      const assets = await tx.demoAsset.findMany({
        where: { id: { in: bound } },
        select: { id: true, productId: true, isActive: true },
      })
      for (const line of lines) {
        if (!line.preferredAssetId) continue
        const asset = assets.find((a) => a.id === line.preferredAssetId)
        if (!asset?.isActive) throw new NotFoundError('One of the units picked')
        if (asset.productId !== line.productId) {
          throw new DomainError('SLOT_WRONG_PRODUCT', 'That slot is not a unit of the product on this line.', {
            productId: line.productId,
            preferredAssetId: line.preferredAssetId,
          })
        }
      }
    }
    await this.desk.onePickupPointOrRefuse(tx, bound)
    await this.desk.wholeMovementOrRefuse(tx, bound)
  }

  /**
   * New lines in place of the old, and the claims to match.
   *
   * A unit no longer asked for is let go. A newly asked-for one is claimed at
   * once when the request is with its reviewer — it is already on its way —
   * and at the next send when it is not.
   */
  private async replaceLines(
    tx: Tx,
    request: {
      id: string
      requestorUserId: string
      lines: readonly { productId: string; quantityRequested: number; preferredAssetId: string | null }[]
    },
    lines: readonly { productId: string; quantityRequested: number; preferredAssetId?: string | null | undefined }[],
    actor: CurrentUser,
    claim: 'claim' | 'wait',
  ): Promise<{ field: string; from: FieldValue; to: FieldValue } | null> {
    const describe = (set: readonly { productId: string; quantityRequested: number; preferredAssetId?: string | null | undefined }[]) =>
      set
        .map((line) => `${line.productId}×${line.quantityRequested}${line.preferredAssetId ? `@${line.preferredAssetId}` : ''}`)
        .sort()
        .join(', ')
    const before = describe(request.lines)
    const after = describe(lines)
    if (before === after) return null

    await tx.demoRequestLine.deleteMany({ where: { demoRequestId: request.id, struckAt: null } })
    await tx.demoRequestLine.createMany({
      data: lines.map((line) => ({
        demoRequestId: request.id,
        productId: line.productId,
        quantityRequested: line.quantityRequested,
        preferredAssetId: line.preferredAssetId ?? null,
      })),
    })
    const kept = new Set(lines.map((line) => line.preferredAssetId).filter((v): v is string => !!v))
    for (const old of request.lines) {
      if (old.preferredAssetId && !kept.has(old.preferredAssetId)) {
        await this.reservations.releaseUnit(tx, request.id, old.preferredAssetId, `Line changed by ${actor.displayName}`)
      }
    }
    if (claim === 'claim') {
      for (const assetId of kept) {
        await this.reservations.softReserve(tx, { assetId, demoRequestId: request.id, reservedByUserId: request.requestorUserId })
      }
    }
    return { field: 'lines', from: before, to: after }
  }

  /**
   * The requestor changes their mind before anything has been decided.
   *
   * SUBMITTED: it simply leaves the review queue — no review needed to undo a
   * booking nobody has touched. PENDING_APPROVAL: the approval mail is dead —
   * the task is cancelled, so the emailed buttons land on "withdrawn by the
   * requester" instead of a decision, and the approver and Sales Admin are
   * told. Every soft or hard hold is released either way. Later stages belong
   * to the leg: a drawn challan is cancelled (number burnt, document kept),
   * and after dispatch the ask becomes a cancellation request Sales Admin
   * resolves.
   */
  async withdraw(demoRequestId: string, actor: CurrentUser) {
    const request = await this.prisma.demoRequest.findUnique({
      where: { id: demoRequestId },
      include: {
        requestor: { select: { displayName: true, email: true } },
        approvalTasks: { select: { id: true, status: true } },
        legs: {
          where: {
            status: {
              notIn: [...TERMINAL_LEG_STATUSES],
            },
          },
          select: { id: true, status: true, challanNumber: true },
        },
      },
    })
    if (!request) throw new NotFoundError('That request')
    assertMayAct(actor, request, 'request', 'withdraw this')

    let cancelledChallan: string | null = null
    if (request.status === 'APPROVED') {
      /**
       * Approval already issued the movement, so withdrawing now cancels the
       * leg: the challan number stays burnt, the document stays as issued and
       * is marked, and the unit goes back on offer — the standing rules for a
       * cancelled challan, triggered by the requestor's change of mind. Once
       * the box is with the carrier this door closes; that ask becomes a
       * cancellation request Sales Admin resolves. An approved request whose
       * movement never happened at all — or was already cancelled — simply
       * withdraws.
       */
      const live = request.legs[0]
      const preDispatch =
        live && ['APPROVED', 'CHALLAN_GENERATED', 'SIGNED', 'PICKUP_BOOKED'].includes(live.status)
      if (live && !preDispatch) {
        throw new DomainError(
          'NOT_WITHDRAWABLE',
          'The instrument has already been dispatched. Ask for a cancellation instead — Sales Admin decides whether it comes straight back or stays where it lands.',
        )
      }
      if (live && preDispatch) {
        const cancelled = await this.cases.cancelLeg(
          live.id,
          {
            reasonCode: 'WITHDRAWN_BY_REQUESTOR',
            note: `Withdrawn by ${actor.displayName}`,
            externalCancellationsDone: true,
          },
          actor,
        )
        cancelledChallan = cancelled.challanNumber
      }
    } else if (!['IN_REVIEW', 'RETURNED', 'SUBMITTED', 'AWAITING_STOCK', 'VALIDATED', 'PENDING_APPROVAL'].includes(request.status)) {
      throw new DomainError(
        'NOT_WITHDRAWABLE',
        request.status === 'DRAFT'
          ? 'A draft is deleted, not withdrawn.'
          : `This request is ${request.status.toLowerCase().replace(/_/g, ' ')} — there is nothing to withdraw.`,
      )
    }

    const hadOpenApproval = request.status === 'PENDING_APPROVAL'
    const wasIssued = request.status === 'APPROVED'

    return this.prisma.runInTransaction(async (tx) => {
      // The step being asked and any still waiting to be reached: none of
      // them has anything left to decide.
      await tx.approvalTask.updateMany({
        where: { id: { in: request.approvalTasks.map((t) => t.id) }, status: { in: ['PENDING', 'WAITING'] } },
        data: { status: 'CANCELLED' },
      })

      // For a cancelled leg this already happened inside cancelLeg; releasing
      // again finds nothing and is harmless. For the earlier stages it is the
      // act itself.
      await this.reservations.release(tx, demoRequestId, `Withdrawn by ${actor.displayName}`)

      const updated = await tx.demoRequest.update({
        where: { id: demoRequestId },
        data: { status: 'WITHDRAWN' },
      })

      await this.audit.recordChanges(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: 'REQUEST_WITHDRAWN',
        actor,
        changes: [{ field: 'status', from: request.status, to: 'WITHDRAWN' }],
      })

      if (hadOpenApproval || wasIssued) {
        await this.notifications.notify(tx, 'REQUEST_WITHDRAWN', {
          requestId: demoRequestId,
          requestRef: request.requestRef,
          actorName: actor.displayName,
          cancelledChallan: cancelledChallan ?? null,
        })
      }

      return updated
    })
  }

  /**
   * A draft dies completely. Nothing was generated, nothing was promised —
   * the rows go, the audit line stays.
   */
  /**
   * A second request, with the first one's details already in it.
   *
   * The escape hatch for the one-pickup-point rule: told "these two units stand
   * in different cities", the honest answer is two bookings, and re-typing the
   * customer, the ship-to, the purpose and the papers is how people decide not
   * to bother. So everything except the lines copies across — including the
   * uploaded papers, which point at the same stored bytes rather than asking
   * somebody to find the PDF again.
   *
   * Deliberately no lines. Which units the second request wants is the whole
   * question it exists to answer.
   */
  async cloneRequest(demoRequestId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const source = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        include: { attachments: { where: { isDeleted: false } } },
      })
      if (!source) throw new NotFoundError('That request')
      assertMayAct(actor, source, 'request', 'copy this request')

      const requestRef = await this.nextRequestRef(tx)
      const copy = await tx.demoRequest.create({
        data: {
          requestRef,
          clonedFromRequestId: source.id,
          // Never an onward leg: that is a routing decision about a specific
          // case, and copying one would attach this booking to a journey it
          // has nothing to do with.
          categoryCode: source.categoryCode,
          division: source.division,
          requestingFunction: source.requestingFunction,
          requestorUserId: source.requestorUserId,
          raisedByUserId: actor.id,
          customerId: source.customerId,
          shipToAddressId: source.shipToAddressId,
          shipToPartyType: source.shipToPartyType,
          endUserLocation: source.endUserLocation,
          requiredByDate: source.requiredByDate,
          boxCount: source.boxCount,
          approxWeightKg: source.approxWeightKg,
          remarks: source.remarks,
          tenderNumber: source.tenderNumber,
          demonstrationAt: source.demonstrationAt,
          venue: source.venue,
          status: 'DRAFT',
        },
      })

      /**
       * The papers come too, pointing at the same bytes.
       *
       * A new row per copy rather than a shared one: each request validates its
       * own papers at its own review, and a shared row would mean one reviewer's
       * tick silently answering for another booking.
       */
      for (const paper of source.attachments) {
        await tx.attachment.create({
          data: {
            demoRequestId: copy.id,
            documentTypeCode: paper.documentTypeCode,
            fileName: paper.fileName,
            contentType: paper.contentType,
            sizeBytes: paper.sizeBytes,
            blobPath: paper.blobPath,
            sha256: paper.sha256,
            uploadedByUserId: actor.id,
          },
        })
      }

      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: copy.id,
        action: 'REQUEST_CLONED',
        actor,
        detail: { from: source.requestRef, papersCopied: source.attachments.length },
      })

      return { id: copy.id, requestRef: copy.requestRef, papersCopied: source.attachments.length }
    })
  }

  async deleteDraft(demoRequestId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const request = await tx.demoRequest.findUnique({
        where: { id: demoRequestId },
        select: { id: true, requestRef: true, status: true, requestorUserId: true, raisedByUserId: true },
      })
      if (!request) throw new NotFoundError('That request')
      assertMayAct(actor, request, 'request', 'delete this draft')
      if (request.status !== 'DRAFT') {
        throw new DomainError('NOT_A_DRAFT', 'Only a draft can be deleted. A submitted booking is withdrawn instead.')
      }

      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: 'REQUEST_DELETED',
        actor,
        detail: { requestRef: request.requestRef },
      })

      // Lines, reservations and attachments cascade with the row; the audit
      // line above is the surviving record that the ref ever existed.
      await tx.demoRequest.delete({ where: { id: demoRequestId } })

      return { deleted: true, requestRef: request.requestRef }
    })
  }

  /** Hold for stock — first legs only; an onward leg already has its unit. */
  async holdForStock(demoRequestId: string, actor: CurrentUser) {
    return this.prisma.runInTransaction(async (tx) => {
      const request = await tx.demoRequest.findUnique({ where: { id: demoRequestId }, include: { lines: true } })
      if (!request) throw new NotFoundError('That request')

      applyLegTransition('SUBMITTED', 'HOLD_FOR_STOCK', { isFirstLeg: !request.isOnwardLeg })

      const updated = await tx.demoRequest.update({
        where: { id: demoRequestId },
        data: { status: 'AWAITING_STOCK' },
      })

      for (const line of request.lines) {
        await tx.availabilitySubscription.create({
          data: { productId: line.productId, demoRequestId, subscriberUserId: actor.id },
        })
      }

      await this.audit.recordChanges(tx, {
        entityType: 'DemoRequest',
        entityId: demoRequestId,
        action: 'REQUEST_AWAITING_STOCK',
        actor,
        changes: [{ field: 'status', from: request.status, to: 'AWAITING_STOCK' }],
      })
      return updated
    })
  }

  /** REQ-2026-00184. Non-statutory, so it is allocated at creation. */
  private async nextRequestRef(tx: Tx): Promise<string> {
    const now = new Date()
    const rows = await tx.$queryRaw<{ nextValue: number; periodKey: string }[]>`
      SELECT "nextValue", "periodKey" FROM "NumberingSeries" WHERE "seriesCode" = 'REQ_REF' FOR UPDATE`
    const series = rows[0]
    if (!series) throw new DomainError('NUMBERING_SERIES_MISSING', 'The request reference series is not configured.')

    const periodKey = `CY${now.getUTCFullYear()}`
    const value = series.periodKey === periodKey ? series.nextValue : 1
    await tx.numberingSeries.update({
      where: { seriesCode: 'REQ_REF' },
      data: { nextValue: value + 1, periodKey },
    })
    return formatRequestRef(value, now)
  }

  /** Movement value for the request as it stands — what A2's panel shows. */
  async valuationFor(demoRequestId: string) {
    const reservations = await this.prisma.reservation.findMany({
      where: { demoRequestId, status: { in: ['ACTIVE', 'CONSUMED'] } },
      include: { asset: { include: { product: true } } },
    })


    const lines = reservations.map((reservation) => {
      const asset = reservation.asset
      const valuation = resolveValuation({
        netBookValue: asset.netBookValue.toString(),
        valueForMovement:
          asset.valueForMovement?.toString() ?? null,
      })
      return {
        assetId: asset.id,
        serialNumber: asset.serialNumber,
        description: asset.description1,
        catalogueNumber: asset.product?.catalogueNumber ?? asset.inventoryNumber,
        hsnCode: asset.product?.hsnCode ?? null,
        gstRate: asset.product?.gstRate?.toString() ?? null,
        source: valuation.source,
        explanation: valuation.explanation,
        unitValue: valuation.unitValue.toString(),
      }
    })

    const taxable = lines.reduce((sum, l) => sum.plus(l.unitValue), new Decimal(0))
    const threshold = await this.settings.ewayBillThreshold()

    return {
      lines,
      totalTaxable: taxable.toString(),
      requiresEwayBill: taxable.greaterThan(threshold),
      ewayBillThreshold: threshold.toString(),
      missingHsn: lines.filter((l) => !l.hsnCode).map((l) => l.catalogueNumber),
    }
  }

  /**
   * A cap, and an honest one.
   *
   * This took 200 rows, newest first, and said nothing about it. On a database
   * of 324 requests the desk simply could not see 124 of them -- and because
   * the order is newest first, the ones that fell off the end were the oldest,
   * which is exactly where a booking stuck for thirty-one days lives. A cap
   * that drops the rows most likely to need somebody is worse than no cap.
   *
   * It is still a cap rather than paging, because a caller now says which
   * slice it wants and the live set is a tenth of the whole. What is different
   * is that the caller is told when it bit: `listWhere` returns the rows and
   * the count, and the endpoint puts the count on a header.
   */
  /** How many there really are, asked only when the cap bit. */
  countWhere(where: Prisma.DemoRequestWhereInput) {
    return this.prisma.demoRequest.count({ where })
  }

  async listWhere(where: Prisma.DemoRequestWhereInput, take = LIST_CAP) {
    return this.prisma.demoRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        category: { select: { name: true, legMaxDurationDays: true } },
        customer: { select: { name: true, city: true } },
        requestor: { select: { displayName: true, email: true } },
        // What was typed on the form, so the person who typed it can read it
        // back and the people acting on it see the same words.
        shipToAddress: {
          select: {
            name: true,
            addressLines: true,
            city: true,
            state: true,
            pincode: true,
            gstin: true,
            contactName: true,
            contactPhone: true,
          },
        },
        raisedBy: { select: { displayName: true, email: true } },
        demoCase: { select: { caseRef: true } },
        /**
         * Lines carry enough to rebuild the form, including where each bound
         * unit stands — so a draft can be reopened and finished, and so the
         * one-pickup-point rule can be shown before submit rather than only
         * refused at it.
         */
        lines: {
          include: {
            product: { select: { catalogueNumber: true, description: true } },
            preferredAsset: {
              select: {
                status: {
                  select: {
                    currentLocation: { select: { id: true, name: true, city: true, stateCode: true, pincode: true } },
                    currentLeg: {
                      select: {
                        status: true,
                        shipToAddressId: true,
                        shipToAddress: { select: { name: true, city: true, stateCode: true, pincode: true } },
                      },
                    },
                    currentCase: {
                      select: {
                        statutoryDueDate: true,
                        // A drawn-but-uncollected return leaves the unit where
                        // it is; that is still the pickup point.
                        legs: {
                          where: { direction: 'RETURN', status: { notIn: ['CANCELLED', 'REJECTED'] } },
                          orderBy: { legSequence: 'desc' },
                          take: 1,
                          select: { status: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        reservations: {
          where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
          include: {
            asset: { select: { serialNumber: true, assetNumber: true, unitNumber: true } },
            // Which Sales Admin actually picked this up. "With Sales Admin" is
            // a person-shaped fact with the person left out.
            reservedBy: { select: { displayName: true } },
          },
        },
        // Every step of every round, few as they are: which one a request is
        // waiting on is `currentStepOf`'s answer, not the newest row's.
        approvalTasks: {
          orderBy: [{ round: 'desc' }, { sequence: 'desc' }],
          include: { candidates: CANDIDATE_PEOPLE },
        },
        attachments: { where: { isDeleted: false }, include: { documentType: true } },
      },
    })
  }
}
