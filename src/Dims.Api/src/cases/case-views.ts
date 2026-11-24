/**
 * What a case and a movement look like from outside.
 *
 * There were six leg mappers and five case mappers, and the trouble was not
 * the repetition — it was that they disagreed. `GET /cases` computed
 * `ewayBillRequired` per leg from the value and the threshold; `GET /cases/:id`
 * did not, although it is the endpoint that exists to describe one case. So
 * five screens loaded the whole case list, 46 KB of it, to render a single
 * row — not out of carelessness but because the endpoint for one case could
 * not answer what they needed.
 *
 * This is the one leg projection and the one case projection. The detail view
 * is the summary *plus* its narrative fields, by construction, so the two can
 * never drift apart again: a field added here appears in both, and a field
 * only the detail has is visibly in the detail's own block.
 */

import { Decimal } from 'decimal.js'
import type { Prisma } from '@prisma/client'
import { docketRecipients, laneDesk } from '../domain/docket-email'
import { isOnwardLeg } from '../domain/direction'
import { hasNotMovedYet } from '../domain/standing'
import { addressBlock, type AddressBlock, type AddressSource } from '../domain/address-block'

/**
 * Everything a leg projection reads, as a Prisma include.
 *
 * Exported so a caller cannot load half of it and get `undefined` where a
 * field should be — which is a silent wrong answer rather than an error.
 */
export const LEG_VIEW_INCLUDE = {
  /*
   * Who approved the booking this movement came from — read off the
   * decision, not guessed from the category's list of approvers, which is
   * what the movement page used to do and which named the wrong person
   * the first time a category had two.
   */
  demoRequest: {
    select: {
      /*
       * And who passed its desk step, where the matrix routed it: the last
       * name a docket can fall back to when the demo room has no mailbox and
       * the requestor's lane names no Sales Admin. See `laneDesk`.
       */
      approvalTasks: {
        where: { OR: [{ level: 'APPROVE', status: 'APPROVED' }, { level: 'DESK', status: 'PASSED' }] },
        orderBy: { round: 'desc' },
        select: {
          level: true,
          decisions: {
            where: { decision: { in: ['APPROVE', 'PASS'] } },
            take: 1,
            select: { decidedBy: { select: { displayName: true, email: true } } },
          },
        },
      },
    },
  },
  // The whole address at both ends, because an itinerary is read at a door with a box (note 15).
  shipToAddress: {
    select: { name: true, addressLines: true, city: true, state: true, pincode: true, contactEmail: true },
  },
  shipFromLocation: { select: { name: true, addressLines: true, city: true, state: true, pincode: true } },
  attachments: { where: { isDeleted: false }, select: { documentTypeCode: true } },
  documents: { where: { documentTypeCode: 'CARRIER_PICKUP_REQUEST' }, select: { id: true } },
  /* How many units travel on it: a list row names the first and says how many more. */
  _count: { select: { lines: true } },
  /* More time asked for on this demo, newest first. See `extensions.service.ts`. */
  extensions: {
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      status: true,
      runsTo: true,
      askedTo: true,
      days: true,
      reason: true,
      createdAt: true,
      decidedAt: true,
      decisionNote: true,
      raisedBy: { select: { displayName: true } },
      decidedBy: { select: { displayName: true } },
      candidates: { select: { user: { select: { displayName: true, isActive: true } } } },
    },
  },
} satisfies Prisma.MovementLegInclude

/**
 * The requestor's lanes on the approval matrix, with the Sales Admin each
 * names — who a docket falls back to. Active rows and active people only: a
 * row IT retired, or a person who may no longer sign in, is nobody to send to.
 */
export const LANE_DESKS = {
  where: { isActive: true, desk: { isActive: true } },
  orderBy: [{ division: 'asc' }, { team: 'asc' }, { region: 'asc' }],
  select: { division: true, desk: { select: { email: true, displayName: true } } },
} satisfies Prisma.ApprovalRouteFindManyArgs

export const CASE_VIEW_INCLUDE = {
  category: {
    select: {
      name: true,
      documentRequirements: {
        where: { phase: 'RETURN', isMandatory: true },
        select: { documentTypeCode: true, documentType: { select: { label: true } } },
      },
    },
  },
  asset: {
    select: {
      description1: true,
      serialNumber: true,
      assetNumber: true,
      unitNumber: true,
      product: { select: { requiresInstallation: true } },
    },
  },
  requestor: { select: { id: true, displayName: true, email: true, routesAsRequester: LANE_DESKS } },
  /**
   * The booking's own return date — half of the return promise.
   *
   * The first request, because that is the one that opened the case; an onward
   * move raises a second and the customer who was told a date was the first
   * one's. See `domain/promise.ts`.
   */
  requests: { orderBy: { createdAt: 'asc' }, take: 1, select: { expectedReturnDate: true } },
  legs: { orderBy: { legSequence: 'asc' }, include: LEG_VIEW_INCLUDE },
} satisfies Prisma.DemoCaseInclude

type LegRow = Prisma.MovementLegGetPayload<{ include: typeof LEG_VIEW_INCLUDE }>
type CaseRow = Prisma.DemoCaseGetPayload<{ include: typeof CASE_VIEW_INCLUDE }>

/**
 * The facts a projection needs that are not on the row.
 *
 * Read once per request rather than per case: the origin warehouse and the
 * e-way threshold are settings, and looking them up inside the map is how a
 * list of three hundred cases becomes six hundred queries.
 */
export interface ViewContext {
  readonly home: {
    name: string
    city: string
    contactName: string | null
    contactEmail: string | null
    returnsContactEmail: string | null
  }
  readonly ewayThreshold: Decimal
}

/** A requestor's lanes as `LANE_DESKS` reads them. */
export type LaneDesks = readonly { division: string; desk: { email: string; displayName: string } | null }[]

/**
 * One movement, as every screen sees it.
 *
 * The shape is the SPA's `LegSummary`, field for field. Changing it means
 * changing that type, and the golden snapshot will say so.
 */
export function toLegView(
  leg: LegRow,
  context: {
    readonly previousConsignee: string | null
    /** Where the previous leg ended, which is where this one starts. */
    readonly previousCity: string | null
    /** And the whole of that address, for the itinerary's FROM end. */
    readonly previousAddress?: AddressBlock | null | undefined
    readonly requestorEmail: string
    readonly requestorName: string
    readonly home: ViewContext['home']
    readonly ewayThreshold: Decimal
    /** The requestor's matrix lanes and the case's division, for the docket's fallback. */
    readonly lanes?: LaneDesks | undefined
    readonly division?: string | null | undefined
    /** Which hop of the journey this is, among the legs that carried something. See `positionOf`. */
    readonly hop?: number | null | undefined
    readonly hops?: number | undefined
  },
) {
  const tasks = leg.demoRequest?.approvalTasks ?? []
  const decidedAt = (level: string) => tasks.find((task) => task.level === level)?.decisions[0]?.decidedBy ?? null

  /*
   * The same rule the send reads, both ways round, with the same facts —
   * which is why the lanes are here: a rail that named the requestor while
   * the send went to the Sales Admin would be the drift this exists to stop.
   */
  const who = docketRecipients({
    pickupAtWarehouse: leg.direction === 'FORWARD' && !!leg.shipFromLocationId,
    warehouseEmail: context.home.contactEmail,
    warehouseContactName: context.home.contactName,
    returnsEmail: context.home.returnsContactEmail,
    homeward: leg.direction === 'RETURN',
    requestorEmail: context.requestorEmail,
    requestorName: context.requestorName,
    shipToContactEmail: leg.shipToAddress.contactEmail,
    pickupContactEmail: leg.pickupContactEmail,
    pickupContactName: leg.pickupContactName,
    desk: laneDesk(context.lanes ?? [], context.division ?? null, decidedAt('DESK')),
  })

  return {
    id: leg.id,
    legSequence: leg.legSequence,
    direction: leg.direction,
    /**
     * On from one customer to the next: forward, and not out of one of our
     * locations. Screens used to guess it from `legSequence > 1`, which a
     * return and a first movement drawn again after a rollback both satisfy.
     */
    isOnward: isOnwardLeg(leg),
    /**
     * Which hop of the journey this is, and how many there are, counting the
     * legs that carried something: "Leg 2 of 3". A cancelled leg has no hop.
     * The desk's words — the requestor's side says Forward and Return only.
     */
    hop: context.hop ?? null,
    hops: context.hops ?? null,
    challanNumber: leg.challanNumber,
    /**
     * When it was drawn. The approval's own moment, and the last stamp a
     * movement has before anything physical happens - which is what
     * `lastStamp` falls through to when a desk asks how long a row has sat
     * there. It was on the detail and not on the list, so it answered nothing.
     */
    challanDate: leg.challanDate,
    /**
     * The number it was first issued as, where the series was started at the
     * paper's number over it. The paper that travelled may carry this one.
     */
    renumberedFrom: leg.voidedChallanNumber ?? null,
    status: leg.status,
    /** Who approved the booking it came from. Null for a return, which is never approved. */
    approvedBy: decidedAt('APPROVE')?.displayName ?? null,
    /**
     * Older onward legs were stamped "Current holder", which is the rule and
     * not the answer. The holder is the previous leg's consignee and the case
     * knows who that is, so it says the name.
     */
    from:
      leg.shipFromLocation?.name ??
      (leg.shipFromPartyName === 'Current holder'
        ? (context.previousConsignee ?? leg.shipFromPartyName)
        : leg.shipFromPartyName),
    /**
     * The city this movement starts from, which `from` cannot carry.
     *
     * `from` is a party name — "Chennai demo room" for the warehouse, and the
     * customer's full registered name for a return or an onward leg, which on
     * one real case is fifty-seven characters. Every screen that draws a
     * journey wants the city at that end, the same way it has always had
     * `toCity` at the other. Our own locations know theirs; for anywhere else
     * it is where the leg before this one ended.
     */
    fromCity: leg.shipFromLocation?.city ?? context.previousCity,
    to: leg.shipToAddress.name,
    toCity: leg.shipToAddress.city,
    /**
     * Both ends, whole: the street, the state and the pin code as well as the
     * city (note 15). Where it starts is our own location for a first
     * movement, and the previous movement's ship-to for an onward one or a
     * return -- the consigner address a leg stores has only the street and
     * the city, so it is the last resort rather than the answer.
     */
    fromAddress: leg.shipFromLocation
      ? addressBlock(leg.shipFromLocation)
      : (context.previousAddress ??
        (leg.consignerAddress ? addressBlock({ name: leg.consignerPartyName, addressLines: leg.consignerAddress }) : null)),
    toAddress: addressBlock(leg.shipToAddress),
    ewayBillNumber: leg.ewayBillNumber,
    /**
     * Whether this movement owes an e-way bill at all, from its own value
     * against the current threshold.
     *
     * The desk used to key its panel on a stamp written when DIMS drew a
     * request sheet, so a movement whose sheet was never drawn showed no
     * panel and nobody could record the number the portal had given them.
     * The threshold is the fact; ask it directly.
     */
    ewayBillRequired: context.ewayThreshold.lessThan(leg.totalTaxable.toString()),
    ewayBillRequestedAt: leg.ewayBillRequestedAt,
    carrierCode: leg.carrierCode,
    carrierToken: leg.carrierToken,
    awbNumber: leg.awbNumber,
    boxCount: leg.boxCount,
    approxWeightKg: leg.approxWeightKg === null ? null : Number(leg.approxWeightKg),
    dispatchMode: leg.dispatchMode,
    pickupContactName: leg.pickupContactName,
    pickupContactPhone: leg.pickupContactPhone,
    pickupContactEmail: leg.pickupContactEmail,
    pickupFormDrawn: leg.documents.length > 0,
    /** Units on this movement. The case is headed by one; a booking can carry more. */
    unitCount: leg._count.lines,
    /** When the booking was recorded — the rail's "Pick-up booked", which used to read the request's stamp. */
    pickupBookedAt: leg.pickupBookedAt,
    /**
     * When the pickup request went, so a row can say how long the carrier has
     * had it: "Waiting on Blue Dart · 2 days".
     */
    pickupRequestedAt: leg.pickupRequestedAt,
    /** The day the carrier said it would collect: "Blue Dart collects 28-Sep". A plan. */
    pickupDate: leg.pickupDate,
    /** Sent from Outlook and recorded after the event. */
    pickupRequestOutside: leg.pickupRequestOutside,
    docketSentOutside: leg.docketSentOutside,
    /** What a movement recorded after it had gone went without: NO_DOCKET, NO_EWAY_BILL, NO_PART_B. */
    goneWithout: [...leg.goneWithout],
    docketSentAt: leg.docketSentAt,
    /**
     * Who the docket will reach, decided by the same function the send uses,
     * so the screen cannot promise one recipient and the mail reach another.
     */
    docketTo: { ...who, cc: [...who.cc] },
    /**
     * What is moving, in rupees. Null rather than zero until the challan is
     * stamped, because "₹0" reads as a fact and "no challan yet" is the fact.
     */
    movementValue: Number(leg.totalTaxable) > 0 ? leg.totalTaxable.toString() : null,
    dispatchedAt: leg.dispatchedAt,
    deliveredAt: leg.deliveredAt,
    installedAt: leg.installedAt,
    cancellationRequestedAt: leg.cancellationRequestedAt,
    cancellationNote: leg.cancellationNote,
    deInstallRequestedAt: leg.deInstallRequestedAt,
    deInstalledAt: leg.deInstalledAt,
    caseLogRequestedAt: leg.caseLogRequestedAt,
    /** Case Log India's number for the installation call, so a sheet does not ask for it twice. */
    serviceCaseNumber: leg.serviceCaseNumber,
    /** The engineer asked for to take it out again, and when. */
    deInstallCaseLogRequestedAt: leg.deInstallCaseLogRequestedAt,
    releasedAt: leg.releasedAt,
    /** When this movement was raised: a return the desk raised itself ends the demo there. */
    raisedAt: leg.createdAt,
    releaseNote: leg.releaseNote,
    grnRecordedAt: leg.grnRecordedAt,
    legDueDate: leg.legDueDate,
    /**
     * Part B of the e-way bill: the vehicle. Part A declares the consignment
     * and can be raised days early; a consignment that moves without Part B is
     * the one that gets stopped at a checkpoint. Per leg, because each
     * movement has its own vehicle.
     */
    ewayBillPartBAttached: leg.attachments.some((a) => a.documentTypeCode === 'EWAY_BILL_PART_B'),
    documentTypeCodes: leg.attachments.map((a) => a.documentTypeCode),
    /**
     * More time asked for, newest first: who asked, for how long, and what
     * became of it. The movement page's, not a list's — `LIST_LEG_FIELDS`
     * leaves it out.
     */
    /** The extension still waiting on its approver, if one is. */
    waitingExtension: waitingExtensionOf(leg),
    extensions: leg.extensions.map((one) => ({
      id: one.id,
      status: one.status,
      runsTo: one.runsTo,
      askedTo: one.askedTo,
      days: one.days,
      reason: one.reason,
      askedAt: one.createdAt,
      askedBy: one.raisedBy.displayName,
      decidedAt: one.decidedAt,
      decidedBy: one.decidedBy?.displayName ?? null,
      decisionNote: one.decisionNote,
      /** Who it is waiting on, while it waits. */
      waitingOn:
        one.status === 'PENDING'
          ? one.candidates
              .filter((c) => c.user.isActive)
              .map((c) => c.user.displayName)
              .join(' or ') || null
          : null,
    })),
  }
}

export type LegView = ReturnType<typeof toLegView>

/**
 * More time asked for and not yet decided, as a list row says it: "14 more
 * days asked · with Feargal Butala". Null when nothing waits.
 */
function waitingExtensionOf(leg: LegRow): { days: number; askedAt: Date; waitingOn: string | null } | null {
  const one = leg.extensions.find((extension) => extension.status === 'PENDING')
  if (!one) return null
  return {
    days: one.days,
    askedAt: one.createdAt,
    waitingOn:
      one.candidates
        .filter((c) => c.user.isActive)
        .map((c) => c.user.displayName)
        .join(' or ') || null,
  }
}

/**
 * Where the leg before this one ended — skipping the ones that never happened.
 *
 * A cancelled leg still carries a destination, and reading it as "where the
 * thing stands now" is how a movement came to say `Bhatinda -> Bhatinda`: the
 * booking before it was withdrawn after its challan had been drawn, so the leg
 * was cancelled with Bhatinda on it, and the next leg took that as its origin
 * while the instrument had never left Ahmedabad.
 */
/**
 * Which hop of its journey a leg is, among the legs that carried something.
 *
 * The sequence counts every leg ever drawn, cancelled ones too, so "leg 3" of
 * a case whose second movement was cancelled is its second hop. A cancelled
 * leg has no hop of its own.
 */
export function positionOf(legs: readonly { status: string }[], i: number): { hop: number | null; hops: number } {
  const carried = (one: { status: string } | undefined) => !!one && one.status !== 'CANCELLED' && one.status !== 'REJECTED'
  const hops = legs.filter(carried).length
  if (!carried(legs[i])) return { hop: null, hops }
  return { hop: legs.slice(0, i + 1).filter(carried).length, hops }
}

export function previousStop(
  legs: readonly { status: string; shipToAddress: AddressSource & { city: string } }[],
  i: number,
): { previousConsignee: string | null; previousCity: string | null; previousAddress: AddressBlock | null } {
  for (let at = i - 1; at >= 0; at -= 1) {
    const one = legs[at]
    if (!one || one.status === 'CANCELLED' || one.status === 'REJECTED') continue
    return {
      previousConsignee: one.shipToAddress.name,
      previousCity: one.shipToAddress.city,
      previousAddress: addressBlock(one.shipToAddress),
    }
  }
  return { previousConsignee: null, previousCity: null, previousAddress: null }
}

/**
 * The fields a *list* of cases reads off a movement.
 *
 * Three quarters of a 927 KB `GET /cases` response at three hundred cases was
 * `legs`: every movement of every case, all thirty-eight fields, when a list
 * draws one. Most of them belong to the movement page - who the docket
 * reached, the carrier's token, the boxes and the weight, the pickup contact,
 * every paper's type code - and no list has ever asked.
 *
 * The SPA's `CaseLegRow` is this list, and `LegSummary` is a superset of it,
 * so the domain functions the lists share take the narrower shape and a screen
 * that reaches for `docketTo` off a list row stops compiling.
 */
const LIST_LEG_FIELDS = [
  'id',
  'legSequence',
  'direction',
  // Onward or not, and which hop: what a list row says in place of counting legs.
  'isOnward',
  'hop',
  'hops',
  'status',
  'challanNumber',
  'challanDate',
  'from',
  'to',
  'fromCity',
  'toCity',
  'docketSentAt',
  'dispatchedAt',
  'deliveredAt',
  'installedAt',
  'releasedAt',
  'raisedAt',
  'deInstalledAt',
  'grnRecordedAt',
  'cancellationRequestedAt',
  'legDueDate',
  'ewayBillNumber',
  'awbNumber',
  // What `domain/desk.ts` reads to say what a row's next step is.
  'carrierCode',
  'carrierToken',
  'pickupBookedAt',
  'dispatchMode',
  'ewayBillRequired',
  'ewayBillPartBAttached',
  // The pickup request comes before the booking, so a row that has not drawn
  // one says so rather than offering the step after it.
  'pickupFormDrawn',
  // A booking can carry two units; the row names the first and counts the rest.
  'unitCount',
  // What the journey's words need (28-Sep): how long the carrier has had the
  // request, the day it collects, whether the engineer has been asked for at
  // either end, what the holder said when the demo ended, more time waiting on
  // an approver, and what a movement recorded after it had gone went without.
  'pickupRequestedAt',
  'pickupDate',
  'caseLogRequestedAt',
  'serviceCaseNumber',
  'deInstallRequestedAt',
  'deInstallCaseLogRequestedAt',
  'releaseNote',
  'waitingExtension',
  'docketSentOutside',
  'goneWithout',
] as const

export type LegRowView = Pick<LegView, (typeof LIST_LEG_FIELDS)[number]>

/** Every leg of a case as a list row reads it. */
export function toLegRows(demoCase: CaseRow, context: ViewContext): LegRowView[] {
  return toLegViews(demoCase, context).map((leg) => {
    const row = {} as Record<string, unknown>
    for (const field of LIST_LEG_FIELDS) row[field] = leg[field]
    return row as LegRowView
  })
}

/** Every leg of a case, each told who stood before it. */
export function toLegViews(demoCase: CaseRow, context: ViewContext): LegView[] {
  return demoCase.legs.map((leg, i) =>
    toLegView(leg, {
      ...previousStop(demoCase.legs, i),
      ...positionOf(demoCase.legs, i),
      requestorEmail: demoCase.requestor.email,
      requestorName: demoCase.requestor.displayName,
      home: context.home,
      ewayThreshold: context.ewayThreshold,
      lanes: demoCase.requestor.routesAsRequester,
      division: demoCase.division,
    }),
  )
}

/**
 * Where the instrument physically stands.
 *
 * An undispatched leg that is not the first has moved nothing, so the box is
 * still wherever the leg before it left it. Getting this wrong makes a unit at
 * a customer read as free at Chennai.
 */
/**
 * When anything last happened to a case: the case row, or any of its movements.
 *
 * Every act DIMS records writes one of those rows, so their `updatedAt` is the
 * answer without a second query — and a list sorted by it puts the thing
 * somebody just touched at the top, which is what Jorja asked the landing
 * views to do instead of sorting by urgency.
 */
export function lastActivityOf(demoCase: { updatedAt: Date; legs: readonly { updatedAt: Date }[] }): Date {
  return demoCase.legs.reduce((latest, leg) => (leg.updatedAt > latest ? leg.updatedAt : latest), demoCase.updatedAt)
}

export function standingLegOf(demoCase: CaseRow) {
  const current = demoCase.legs[demoCase.legs.length - 1]
  if (current && hasNotMovedYet(current)) return demoCase.legs[demoCase.legs.length - 2] ?? current
  return current
}

/**
 * The return papers this purpose wants that the case does not have yet.
 *
 * Asked across the case rather than per leg: the de-installation report
 * arrives against the *forward* leg, because that is where the engineer was,
 * and the return challan is what wants it.
 */
export function returnDocumentsMissing(demoCase: CaseRow) {
  const onCase = new Set(demoCase.legs.flatMap((leg) => leg.attachments.map((a) => a.documentTypeCode)))
  return demoCase.category.documentRequirements
    .filter((r) => !onCase.has(r.documentTypeCode))
    .map((r) => ({ documentTypeCode: r.documentTypeCode, label: r.documentType.label }))
}
