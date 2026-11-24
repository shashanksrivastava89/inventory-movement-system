/**
 * Request endpoints, including real attachment upload.
 *
 * Attachments are actual bytes: stored, hashed and sized. The prototype's
 * "Attach" toggle was a checkbox; this is a file, because the document gate is
 * only meaningful if there is something behind it to look at.
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Patch,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator'
import { Type } from 'class-transformer'
import type { Prisma } from '@prisma/client'
import type { Response } from 'express'
import { LIST_CAP, RequestsService } from './requests.service'
import { ApprovalsService } from '../approvals/approvals.service'
import { DeskService } from '../approvals/desk.service'
import { ApprovalsModule } from '../approvals/approvals.module'
import { CasesModule } from '../cases/cases.module'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { AuditService } from '../infrastructure/audit.service'
import { StorageService } from '../infrastructure/storage.service'
import { standsAtCustomer } from '../domain/availability'
import { Roles, User, type CurrentUser } from '../common/identity'
import { OwnerOr } from '../common/owner-or.guard'
import { assertMayAct, OwnershipError, readableRequestsWhere } from '../common/access'
import { CANDIDATE_PEOPLE, currentStepOf, isLiveCandidate, namesOnStep, type StepLike } from '../approvals/steps'
import { ChainService } from '../approvals/chain.service'

/**
 * Which bookings a caller means. A request is over once it has become a case
 * (FULFILLED) or been refused; everything else is still somebody's to move.
 */
const LIFE: Readonly<Record<string, Prisma.DemoRequestWhereInput>> = {
  all: {},
  live: { status: { notIn: ['FULFILLED', 'REJECTED', 'WITHDRAWN'] } },
  over: { status: { in: ['FULFILLED', 'REJECTED', 'WITHDRAWN'] } },
}
import { DomainError, NotFoundError } from '../common/domain-error'
import { isAcceptedUpload, normaliseFileName, UPLOAD_REFUSED_MESSAGE } from '../domain/uploads'
import { InventoryModule } from '../inventory/inventory.module'
import { CreateShipToDto } from '../customers/ship-to'
import { unitLabel } from '../domain/unit-label'

/**
 * Whether this person may add a paper to this request, or take one off.
 *
 * The people whose request it is, or the desk — and only while the papers are
 * still being gathered or checked. Attaching used to ask the second question
 * and not the first, and taking a paper off asked neither, so anybody signed
 * in could remove the evidence from a request that was not theirs, at any
 * stage. The removal is soft and audited, which made it recoverable; it did
 * not make it right.
 */
async function assertMayChangePapers(
  db: PrismaService | Tx,
  actor: CurrentUser,
  request: { id: string; status: string; currentRound: number; requestorUserId: string; raisedByUserId: string },
  doing: 'add' | 'take off',
): Promise<void> {
  /*
   * While the FAS reviewer has it, the papers are theirs to correct: a paper
   * swapped then is a change the desk has to see, and a paper swapped by
   * anybody else would be a change nobody is checking.
   */
  if (request.status === 'IN_REVIEW') {
    const review = await db.approvalTask.findFirst({
      where: { demoRequestId: request.id, round: request.currentRound, level: 'REVIEW', status: 'PENDING' },
      include: { candidates: CANDIDATE_PEOPLE },
    })
    if (review && actor.roles.includes('REVIEWER') && isLiveCandidate(review.candidates, actor)) return
    throw new OwnershipError('NOT_YOUR_REQUEST', `Only its FAS reviewer can ${doing} a paper while they have it.`)
  }
  assertMayAct(actor, request, 'request', `${doing} a paper`)
  if (request.status === 'DRAFT' || request.status === 'SUBMITTED' || request.status === 'RETURNED') return
  throw new DomainError(
    'LOCKED',
    doing === 'add'
      ? `Papers cannot be added once a request is ${request.status.toLowerCase()}.`
      : `Papers cannot be taken off once a request is ${request.status.toLowerCase()}.`,
  )
}

class RequestLineDto {
  @IsString() productId!: string
  @IsInt() @Min(1) quantityRequested!: number
  /** The slot picked on the form: an asset id underneath a city + return-by. */
  @IsOptional() @IsString() preferredAssetId?: string
}

class CreateRequestDto {
  /**
   * Present only for an onward move: the case this new leg attaches to. A
   * first-leg request creates its own case, so it never carries one.
   */
  @IsOptional() @IsString() demoCaseId?: string
  /** Sales Admin only; the API refuses it for anybody else. */
  @IsOptional() @IsString() requestorUserId?: string
  @IsString() @MaxLength(8) categoryCode!: string
  @IsIn(['LSG', 'CDG']) division!: 'LSG' | 'CDG'
  @IsString() @MaxLength(40) requestingFunction!: string
  @IsOptional() @IsString() customerId?: string
  @IsOptional() @IsString() shipToAddressId?: string
  /**
   * The address itself, written in the same transaction as the request, so a
   * refusal leaves no address behind. Instead of `shipToAddressId`, not with it.
   */
  @IsOptional() @ValidateNested() @Type(() => CreateShipToDto) shipTo?: CreateShipToDto
  @IsString() @MaxLength(40) shipToPartyType!: string
  @IsOptional() @IsString() @MaxLength(200) endUserLocation?: string
  @IsOptional() @IsString() requiredByDate?: string
  /**
   * The planned window: when the demo happens, and when they expect to be done.
   *
   * Both in the future, and the gap between them inside the category's
   * allowance. Checked in the service against the category, because the number
   * is data (AP-2) and a DTO cannot see it.
   */
  @IsOptional() @IsString() demoDate?: string
  @IsOptional() @IsString() expectedReturnDate?: string
  @IsOptional() @IsInt() @Min(0) boxCount?: number
  @IsOptional() @IsNumber() approxWeightKg?: number
  @IsOptional() @IsIn(['AIR', 'ROAD']) dispatchMode?: 'AIR' | 'ROAD'
  /**
   * Who hands it over at the pickup. An onward booking is collected from the
   * holder, and the desk knows them: the onward screen asks, prefilled.
   */
  @IsOptional() @IsString() @MaxLength(120) pickupContactName?: string
  @IsOptional() @IsString() @MaxLength(40) pickupContactPhone?: string
  @IsOptional() @IsString() @MaxLength(200) pickupContactEmail?: string
  @IsOptional() @IsString() @MaxLength(1000) remarks?: string
  @IsOptional() @IsString() @MaxLength(60) tenderNumber?: string
  @IsOptional() @IsString() demonstrationAt?: string
  @IsOptional() @IsString() @MaxLength(300) venue?: string
  @IsArray() @ValidateNested({ each: true }) @Type(() => RequestLineDto) lines!: RequestLineDto[]
}

class ReviewSwapDto {
  @IsString() lineId!: string
  @IsString() assetId!: string
}

class ReviewRateDto {
  @IsString() lineId!: string
  /** HSN codes are 4, 6 or 8 digits. Anything else is a typo. */
  @IsString() @Matches(/^\d{4}(\d{2})?(\d{2})?$/, { message: 'An HSN code is 4, 6 or 8 digits.' }) hsnCode!: string
  @IsNumber() @Min(0) @Max(28) gstRate!: number
  @IsOptional() @IsString() @MaxLength(200) reason?: string
}

/**
 * What the pickup form needs, answered at review because the challan is drawn
 * the moment approval lands and the pickup contact prints on it.
 */
class ReviewPickupDto {
  @IsOptional() @IsInt() @Min(0) boxCount?: number
  @IsOptional() @IsNumber() @Min(0) approxWeightKg?: number
  @IsOptional() @IsIn(['AIR', 'ROAD']) dispatchMode?: 'AIR' | 'ROAD'
  @IsOptional() @IsString() @MaxLength(120) pickupContactName?: string
  @IsOptional() @IsString() @MaxLength(40) pickupContactPhone?: string
  @IsOptional() @IsString() @MaxLength(200) pickupContactEmail?: string
}

class ReviewRequestDto {
  @IsIn(['PASS', 'REJECT']) decision!: 'PASS' | 'REJECT'
  @IsOptional() @IsString() @MaxLength(2000) reason?: string
  @IsOptional() @IsArray() @IsString({ each: true }) validatedDocumentIds?: string[]
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReviewSwapDto) swaps?: ReviewSwapDto[]
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ReviewRateDto) rates?: ReviewRateDto[]
  @IsOptional() @ValidateNested() @Type(() => ReviewPickupDto) pickup?: ReviewPickupDto
}

/** A resend says what changed; a first send says nothing. */
class SubmitDto {
  @IsOptional() @IsString() @MaxLength(1000) changeNote?: string
}

/** Sending a request back: the reason is the whole of the message. */
class SendBackDto {
  @IsOptional() @IsString() @MaxLength(2000) reason?: string
}

/** Who a request would be for, and — for the category table — what it is for. */
class RoutePreviewDto {
  @IsOptional() @IsString() requestorUserId?: string
  @IsOptional() @IsString() @MaxLength(8) categoryCode?: string
  @IsOptional() @IsIn(['LSG', 'CDG']) division?: 'LSG' | 'CDG'
  @IsOptional() @IsBoolean() isOnwardLeg?: boolean
}

/**
 * A change to a request. Absent means leave it; null clears an optional field.
 * Who it is for is not here: that decides who reviews and approves it.
 */
class EditRequestDto {
  @IsOptional() @IsString() @MaxLength(8) categoryCode?: string
  @IsOptional() @IsIn(['LSG', 'CDG']) division?: 'LSG' | 'CDG'
  @IsOptional() @IsString() @MaxLength(40) requestingFunction?: string
  @IsOptional() @IsString() customerId?: string | null
  @IsOptional() @IsString() shipToAddressId?: string | null
  /** A new address, written with the change. See `CreateRequestDto.shipTo`. */
  @IsOptional() @ValidateNested() @Type(() => CreateShipToDto) shipTo?: CreateShipToDto
  @IsOptional() @IsString() @MaxLength(40) shipToPartyType?: string
  @IsOptional() @IsString() @MaxLength(200) endUserLocation?: string | null
  @IsOptional() @IsString() requiredByDate?: string | null
  @IsOptional() @IsString() demoDate?: string | null
  @IsOptional() @IsString() expectedReturnDate?: string | null
  @IsOptional() @IsInt() @Min(0) boxCount?: number | null
  @IsOptional() @IsNumber() @Min(0) approxWeightKg?: number | null
  @IsOptional() @IsIn(['AIR', 'ROAD']) dispatchMode?: 'AIR' | 'ROAD' | null
  @IsOptional() @IsString() @MaxLength(120) pickupContactName?: string | null
  @IsOptional() @IsString() @MaxLength(40) pickupContactPhone?: string | null
  @IsOptional() @IsString() @MaxLength(200) pickupContactEmail?: string | null
  @IsOptional() @IsString() @MaxLength(1000) remarks?: string | null
  @IsOptional() @IsString() @MaxLength(60) tenderNumber?: string | null
  @IsOptional() @IsString() demonstrationAt?: string | null
  @IsOptional() @IsString() @MaxLength(300) venue?: string | null
  @IsOptional() @IsBoolean() noticePeriodAcknowledged?: boolean
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RequestLineDto) lines?: RequestLineDto[]
}

class UploadAttachmentDto {
  @IsString() @MaxLength(64) documentTypeCode!: string
}

/** 20 MB. Big enough for a scanned agreement, small enough to refuse a video. */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

/**
 * The wire shape of a request. One function, used by both the list and the
 * detail endpoint, so the two can never drift apart.
 */
type RequestRow = Awaited<ReturnType<RequestsService['listWhere']>>[number]

/**
 * Whoever at the desk has taken this on, or nobody.
 *
 * Neither the person it is for nor the person who typed it: both of those are
 * the far side of the hand-off, and naming one of them as the holder is how
 * "with Sales Admin" came to name the requestor.
 */
function claimedBy(r: {
  requestorUserId: string
  raisedByUserId: string
  reservations: { reservedByUserId: string; reservedBy: { displayName: string } }[]
}): string | null {
  const held = r.reservations[0]
  if (!held) return null
  const theirs = held.reservedByUserId === r.requestorUserId || held.reservedByUserId === r.raisedByUserId
  return theirs ? null : held.reservedBy.displayName
}

/** The latest round's approval step, which a request routed either way has once routed. */
function approveStepOf<T extends StepLike & { level: string }>(steps: readonly T[]): T | null {
  return [...steps].filter((step) => step.level === 'APPROVE').sort((a, b) => b.round - a.round)[0] ?? null
}

function stepView(step: (StepLike & { level: string; id: string }) | null) {
  if (!step) return null
  return {
    taskId: step.id,
    round: step.round,
    level: step.level,
    status: step.status,
    names: namesOnStep(step),
    since: step.activatedAt,
  }
}

function toSummary(r: RequestRow) {
  return {
    id: r.id,
    requestRef: r.requestRef,
    status: r.status,
    categoryCode: r.categoryCode,
    categoryName: r.category.name,
    division: r.division,
    requestor: r.requestor.displayName,
    /** Whose booking it is, by id: what a draft carried on is rebuilt around. */
    requestorUserId: r.requestorUserId,
    customer: r.customer?.name ?? null,
    city: r.customer?.city ?? null,
    isOnwardLeg: r.isOnwardLeg,
    // Once a leg exists the request has become a case, and screens that work
    // on one should stop offering the other.
    demoCaseId: r.demoCaseId,
    caseRef: r.demoCase?.caseRef ?? null,
    createdAt: r.createdAt,
    submittedAt: r.submittedAt,
    /** When anything last happened to the booking itself, for the lists' Last activity sort. */
    lastActivityAt: r.updatedAt,
    /**
     * When the requestor's obligation ended — the return was raised, or another
     * booking took the instrument onward from where it stood. The case may still
     * be open: the trip home is Sales Admin's.
     */
    fulfilledAt: r.fulfilledAt,
    requiredByDate: r.requiredByDate,
    /**
     * The promise the requestor booked against: category allowance, capped by
     * the statutory wall of any case the picked unit was already out on. The
     * only clock their side of the app ever shows.
     */
    returnByDate: r.returnByDate,

    /**
     * The plan, as opposed to the promise.
     *
     * A requestor types two dates in the wizard — the day the demo is meant to
     * happen and the day they expect to hand it back — and until now they were
     * stored and never shown again. Not on their own card, not to the reviewer,
     * not to the approver. The one person who could say "that is the wrong
     * week" was the one person who could not see it.
     *
     * Deliberately separate from `returnByDate`, which is a *fact* written at
     * installation and is what the clock counts against. These two are a plan:
     * refused at create if the gap exceeds the allowance, and read by nobody
     * downstream as anything but what somebody hoped for.
     */
    plannedDemoDate: r.demoDate,
    plannedReturnDate: r.expectedReturnDate,

    /**
     * What the requestor actually filled in.
     *
     * These were captured, stored and then never shown again, which meant the
     * one person who could spot a wrong delivery address was the one person
     * who could not see it. Sales Admin and the approver now read the same
     * words off the same projection.
     */
    requestingFunction: r.requestingFunction,
    shipToPartyType: r.shipToPartyType,
    endUserLocation: r.endUserLocation,
    tenderNumber: r.tenderNumber,
    demonstrationAt: r.demonstrationAt,
    venue: r.venue,
    boxCount: r.boxCount,
    approxWeightKg: r.approxWeightKg === null ? null : Number(r.approxWeightKg),
    dispatchMode: r.dispatchMode,
    pickupContactName: r.pickupContactName,
    pickupContactPhone: r.pickupContactPhone,
    pickupContactEmail: r.pickupContactEmail,
    remarks: r.remarks,
    requestorEmail: r.requestor.email,
    /**
     * Who raised it, when that is not the person it is for.
     *
     * Null when they are the same person, so a screen can say "raised by Jorja
     * Gupta for Arjun Pike" only when that is actually what happened.
     */
    raisedBy: r.raisedByUserId === r.requestorUserId ? null : r.raisedBy.displayName,
    shipTo: r.shipToAddress
      ? {
          name: r.shipToAddress.name,
          addressLines: r.shipToAddress.addressLines,
          city: r.shipToAddress.city,
          state: r.shipToAddress.state,
          pincode: r.shipToAddress.pincode,
          gstin: r.shipToAddress.gstin,
          contactName: r.shipToAddress.contactName,
          contactPhone: r.shipToAddress.contactPhone,
        }
      : null,
    /**
     * Enough to reopen the form.
     *
     * A draft used to be un-finishable: "Finish it" reopened a blank form,
     * because the projection said what the lines were but not which product or
     * which unit they were, so nothing could be put back on the screen.
     */
    customerId: r.customerId,
    shipToAddressId: r.shipToAddressId,
    clonedFromRequestId: r.clonedFromRequestId,
    lines: r.lines.map((l) => {
      const custody = l.preferredAsset?.status
      const inField =
        !!custody?.currentLeg?.shipToAddress &&
        standsAtCustomer(custody.currentLeg.status, custody.currentCase?.legs[0]?.status)
      const standing = inField ? custody!.currentLeg!.shipToAddress! : (custody?.currentLocation ?? null)
      return {
        id: l.id,
        productId: l.productId,
        catalogueNumber: l.product.catalogueNumber,
        description: l.product.description,
        quantity: l.quantityRequested,
        /** The slot the requestor picked. Never a serial — that stays internal. */
        slotId: l.preferredAssetId,
        /**
         * Where this unit would be collected from. The form shows the place and
         * uses the key to keep one request to one pickup point.
         */
        pickedFrom: standing
          ? {
              city: standing.city,
              stateCode: standing.stateCode ?? null,
              pincode: standing.pincode ?? null,
              pickupKey: inField
                ? `site:${custody!.currentLeg!.shipToAddressId}`
                : `loc:${custody!.currentLocation!.id}`,
              pickupLabel: `${standing.name}, ${standing.city}`,
              inField,
            }
          : null,
        /** Set when the line lost its unit to a competing booking at review. */
        struckAt: l.struckAt,
        struckReason: l.struckReason,
      }
    }),
    // A non-serialised unit — most accessories — has no serial, and filtering
    // those out left a held unit showing as nothing at all on every screen
    // that lists what is on hold. The asset number is what the warehouse
    // actually writes on the box in that case.
    reservedSerials: r.reservations.map((res) => unitLabel(res.asset)),
    /**
     * Who approves it, and where that step stands.
     *
     * The manager's step of the latest round, whatever it is doing: under the
     * approval matrix it exists from the moment the request is sent, so the
     * person it is for can see who signs before it gets there.
     */
    approver: namesOnStep(approveStepOf(r.approvalTasks)),
    approvalStatus: approveStepOf(r.approvalTasks)?.status ?? null,
    /** The step it is waiting on now: the review, the desk or the manager. */
    currentStep: stepView(currentStepOf(r.approvalTasks)),
    /** Routed by the business's matrix, or the category table — decided when it was sent. */
    routingMode: r.routingMode,
    currentRound: r.currentRound,
    /**
     * The Sales Admin who has it, once one has claimed it.
     *
     * Unclaimed and claimed-but-sitting are different problems, and until this
     * existed both read as "With Sales Admin".
     *
     * Read off the reservation, which is where the claim is recorded - but a
     * reservation is not always a claim. A requestor who picks a specific unit
     * in the catalogue holds one from the moment they submit, and the review
     * only promotes it, so the name on it stayed theirs. Reporting that as a
     * desk claim put "checked by Arjun Pike" under *Sales Admin* on Arjun's
     * own page, and told every list that the request was with the person
     * waiting for it. Nobody at the desk having claimed it is a true and
     * useful answer; the wrong name is not.
     */
    heldBy: claimedBy(r),
    // Enough to open the thing and to say where it came from. A list of file
    // names with no way to read them is the checkbox this replaced.
    attachments: r.attachments.map((a) => ({
      id: a.id,
      documentTypeCode: a.documentTypeCode,
      label: a.documentType.label,
      fileName: a.fileName,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      uploadedAt: a.uploadedAt,
      validatedAt: a.validatedAt,
    })),
  }
}

@Controller('requests')
export class RequestsController {
  constructor(
    private readonly requests: RequestsService,
    private readonly approvals: ApprovalsService,
    private readonly desk: DeskService,
    private readonly chain: ChainService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  /**
   * The bookings, filtered by whether they are still going on.
   *
   * A request's own life ends at FULFILLED: the case takes over and the
   * request is a record of how it started. On a database of 313 cases, 149 of
   * 200 requests were fulfilled -- three quarters of a 498 KB payload that the
   * desk's screens push past to find the five waiting on a review.
   *
   * `all` is the default, so a caller that has not thought about it gets what
   * it always got. See the same split on `GET /cases`.
   */
  @Get()
  async list(
    @Query('scope') scope: string | undefined,
    @Query('status') status: string | undefined,
    @Query('caseId') caseId: string | undefined,
    @User() actor: CurrentUser,
    @Res({ passthrough: true }) response?: Response,
  ) {
    // `?scope=mine` is the hub choosing its own rows; readableRequestsWhere is
    // the rule about what this person may see at all. See the same split on
    // GET /cases.
    const allowed = readableRequestsWhere(actor)
    const mine: Prisma.DemoRequestWhereInput =
      scope === 'mine' ? { requestorUserId: actor.id } : ((allowed as Prisma.DemoRequestWhereInput) ?? {})

    // One case's bookings, for the case page -- which loaded all two hundred
    // of them, 498 KB, to find the one whose `demoCaseId` matched.
    const forCase = caseId ? { demoCaseId: caseId } : {}
    const where = { ...mine, ...forCase, ...(LIFE[status ?? 'all'] ?? {}) }
    const rows = await this.requests.listWhere(where)
    /*
     * Say so when the cap bit. A list that quietly stops at two hundred is a
     * screen that quietly stops being true, and the only way anybody finds out
     * is by going looking for a booking that is not there.
     */
    if (response && rows.length >= LIST_CAP) {
      response.setHeader('X-Total-Count', String(await this.requests.countWhere(where)))
      response.setHeader('X-Truncated', String(LIST_CAP))
    }
    return rows.map(toSummary)
  }

  /**
   * Who sending would reach, before anybody presses Send.
   *
   * The same resolver submit calls. Under the category table there is nothing
   * to show; under the matrix it is the three steps in names, or the sentence
   * saying why this requester cannot be routed and who can fix it.
   */
  @Post('route-preview')
  routePreview(@Body() dto: RoutePreviewDto, @User() actor: CurrentUser) {
    const booking =
      dto.categoryCode && dto.division
        ? { categoryCode: dto.categoryCode, division: dto.division, isOnwardLeg: dto.isOnwardLeg ?? false }
        : undefined
    return this.chain.preview(dto.requestorUserId ?? actor.id, actor, booking)
  }

  @Get(':id')
  @OwnerOr({ subject: 'request' })
  async detail(@Param('id') id: string) {
    const rows = await this.requests.listWhere({ id })
    const request = rows[0]
    if (!request) throw new NotFoundError('That request')

    const [missing, missingReturn, valuation] = await Promise.all([
      this.requests.missingDocuments(this.prisma, id, 'REQUEST'),
      this.requests.missingDocuments(this.prisma, id, 'RETURN'),
      this.requests.valuationFor(id),
    ])

    // Deliberately the same projection as the list endpoint. Two shapes for
    // one resource is how a front end ends up rendering an object where it
    // expected a name, which is exactly what happened before this was shared.
    return {
      ...toSummary(request),
      missingDocuments: missing,
      missingReturnDocuments: missingReturn,
      valuation,
      ...(await this.approvalStory(id, request.currentRound)),
    }
  }

  /**
   * The approval, as the people looking at one request see it: the steps of
   * the round it is on, what the sender said changed, who sent it back last
   * and why, and the reviewer's corrections so far.
   *
   * On the detail only. A list draws one step; a card draws the lot.
   */
  private async approvalStory(demoRequestId: string, round: number) {
    const [steps, rounds, corrections] = await Promise.all([
      this.prisma.approvalTask.findMany({
        where: { demoRequestId, round },
        orderBy: { sequence: 'asc' },
        include: {
          candidates: CANDIDATE_PEOPLE,
          decisions: {
            orderBy: { decidedAt: 'asc' },
            select: { decision: true, reason: true, decidedAt: true, decidedBy: { select: { displayName: true } } },
          },
        },
      }),
      this.prisma.requestRound.findMany({
        where: { demoRequestId },
        orderBy: { round: 'desc' },
        take: 2,
        select: {
          round: true,
          changeNote: true,
          sentAt: true,
          sentBackAt: true,
          sentBackReason: true,
          sentBackBy: { select: { displayName: true } },
        },
      }),
      this.prisma.requestCorrection.findMany({
        where: { demoRequestId, round, discardedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { field: true, fromValue: true, toValue: true, createdAt: true, correctedBy: { select: { displayName: true } } },
      }),
    ])
    const current = rounds.find((one) => one.round === round) ?? null
    const lastSentBack = rounds.find((one) => one.sentBackAt) ?? null
    return {
      chain: steps.map((step) => ({
        taskId: step.id,
        level: step.level,
        status: step.status,
        names: step.level === 'DESK' && !step.candidates.length ? 'Sales Admin' : namesOnStep(step),
        skipReason: step.skipReason,
        since: step.activatedAt,
        decision: step.decisions.at(-1)
          ? {
              decision: step.decisions.at(-1)!.decision,
              reason: step.decisions.at(-1)!.reason,
              by: step.decisions.at(-1)!.decidedBy.displayName,
              at: step.decisions.at(-1)!.decidedAt,
            }
          : null,
      })),
      changeNote: current?.changeNote ?? null,
      sentBack: lastSentBack
        ? {
            round: lastSentBack.round,
            by: lastSentBack.sentBackBy?.displayName ?? null,
            at: lastSentBack.sentBackAt,
            reason: lastSentBack.sentBackReason,
          }
        : null,
      corrections: corrections.map((one) => ({
        field: one.field,
        from: one.fromValue,
        to: one.toValue,
        by: one.correctedBy.displayName,
        at: one.createdAt,
      })),
    }
  }

  @Post()
  async create(@Body() dto: CreateRequestDto, @User() actor: CurrentUser) {
    return this.requests.create(dto, actor)
  }

  /**
   * Attach a paper. The bytes are stored and hashed; the row records who
   * uploaded it and when, which is what makes the two-stage control real —
   * the system checks a document exists, Sales Admin checks what is inside it.
   */
  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  async attach(
    @Param('id') id: string,
    @Body() dto: UploadAttachmentDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @User() actor: CurrentUser,
  ) {
    if (!file) throw new DomainError('NO_FILE', 'No file was received.')
    /**
     * The name the person actually chose, not the one multer guessed at.
     *
     * Done once, here, before the name reaches the blob path, the row, the
     * audit detail and the docket body — all four of which used to carry the
     * mangled spelling independently.
     */
    const fileName = normaliseFileName(file.originalname)
    if (!isAcceptedUpload(file.mimetype, fileName)) {
      throw new DomainError('FILE_TYPE_REFUSED', `${fileName}: ${UPLOAD_REFUSED_MESSAGE}`, {
        received: file.mimetype,
      })
    }

    const request = await this.prisma.demoRequest.findUnique({ where: { id } })
    if (!request) throw new NotFoundError('That request')
    await assertMayChangePapers(this.prisma, actor, request, 'add')

    const documentType = await this.prisma.documentType.findUnique({ where: { code: dto.documentTypeCode } })
    if (!documentType) throw new NotFoundError('That document type')

    const stored = await this.storage.put(
      this.storage.pathForAttachment(request.requestRef, dto.documentTypeCode, fileName),
      file.buffer,
    )

    return this.prisma.runInTransaction(async (tx) => {
      const attachment = await tx.attachment.create({
        data: {
          demoRequestId: id,
          documentTypeCode: dto.documentTypeCode,
          fileName,
          contentType: file.mimetype,
          sizeBytes: stored.sizeBytes,
          blobPath: stored.blobPath,
          sha256: stored.sha256,
          uploadedByUserId: actor.id,
        },
      })
      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: id,
        action: 'DOCUMENT_ATTACHED',
        actor,
        detail: {
          documentTypeCode: dto.documentTypeCode,
          fileName,
          sha256: stored.sha256,
          sizeBytes: stored.sizeBytes,
        },
      })
      return attachment
    })
  }

  @Post(':id/attachments/:attachmentId/remove')
  async removeAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @User() actor: CurrentUser,
  ) {
    return this.prisma.runInTransaction(async (tx) => {
      const attachment = await tx.attachment.findUnique({ where: { id: attachmentId } })
      if (!attachment || attachment.demoRequestId !== id) throw new NotFoundError('That attachment')
      const request = await tx.demoRequest.findUniqueOrThrow({ where: { id } })
      await assertMayChangePapers(tx, actor, request, 'take off')

      // Soft delete: the bytes and the hash stay, because an auditor asking
      // what was on file when a decision was taken needs to be able to see it.
      const updated = await tx.attachment.update({ where: { id: attachmentId }, data: { isDeleted: true } })
      await this.audit.record(tx, {
        entityType: 'DemoRequest',
        entityId: id,
        action: 'DOCUMENT_REMOVED',
        actor,
        detail: { documentTypeCode: attachment.documentTypeCode, fileName: attachment.fileName },
      })
      return updated
    })
  }

  @Post(':id/submit')
  submit(@Param('id') id: string, @Body() dto: SubmitDto, @User() actor: CurrentUser) {
    return this.requests.submit(id, actor, { changeNote: dto.changeNote })
  }

  /**
   * Change a request: its people on a draft or a send-back, its FAS reviewer
   * while the review is theirs (every change kept as a correction).
   */
  @Patch(':id')
  edit(@Param('id') id: string, @Body() dto: EditRequestDto, @User() actor: CurrentUser) {
    return this.requests.edit(id, dto, actor)
  }

  /** The reviewer puts the request back the way it was when they got it. */
  @Post(':id/corrections/discard')
  @Roles('REVIEWER')
  discardCorrections(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.requests.discardCorrections(id, actor)
  }

  /** The desk sends it back to be changed, rather than passing or declining it. */
  @Post(':id/send-back')
  @Roles('SALES_ADMIN')
  sendBack(@Param('id') id: string, @Body() dto: SendBackDto, @User() actor: CurrentUser) {
    return this.chain.sendBackFromDesk(id, dto.reason, actor)
  }

  /** The requestor changes their mind before a decision. Stage-aware. */
  @Post(':id/withdraw')
  withdraw(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.requests.withdraw(id, actor)
  }

  /**
   * Start a second request from this one. The way out of "these units stand in
   * two different places": everything but the lines copies across.
   */
  @Post(':id/clone')
  clone(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.requests.cloneRequest(id, actor)
  }

  /** A draft dies completely; the audit line is what remains of it. */
  @Delete(':id')
  deleteDraft(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.requests.deleteDraft(id, actor)
  }

  /**
   * The review: pass awards the units, writes the checked rates and routes for
   * approval in one act; reject frees every claim, with a reason.
   */
  @Post(':id/review')
  @Roles('SALES_ADMIN')
  review(@Param('id') id: string, @Body() dto: ReviewRequestDto, @User() actor: CurrentUser) {
    return this.desk.review(
      id,
      {
        decision: dto.decision,
        reason: dto.reason,
        validatedDocumentIds: dto.validatedDocumentIds ?? [],
        swaps: dto.swaps,
        rates: dto.rates,
        pickup: dto.pickup,
      },
      actor,
    )
  }

  /**
   * Everything the review screen needs that the requestor must never see:
   * the bound serials, where each unit stands, who else asked for it, and
   * whether the challan the approval will stamp is ready to draw.
   */
  @Get(':id/review-panel')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async reviewPanel(@Param('id') id: string) {
    const request = await this.prisma.demoRequest.findUnique({
      where: { id },
      include: {
        lines: {
          include: {
            product: { select: { catalogueNumber: true, description: true, hsnCode: true, gstRate: true } },
            preferredAsset: {
              include: {
                status: {
                  include: {
                    currentLocation: { select: { name: true, city: true } },
                    currentLeg: { select: { status: true, shipToAddress: { select: { name: true, city: true } } } },
                    currentCase: { select: { caseRef: true } },
                  },
                },
              },
            },
          },
        },
      },
    })
    if (!request) throw new NotFoundError('That request')

    const readiness = await this.approvals.challanReadiness(this.prisma, id)

    /*
     * Who else has a live claim on each unit, in one query rather than one per
     * line.
     *
     * It was a `findMany` inside a `Promise.all` over the lines, which is the
     * shape that reads as parallel and is a query per row. Two or three lines
     * most of the time, and the fix is the same either way: ask once, group by
     * asset.
     */
    const wanted = request.lines.map((line) => line.preferredAsset?.id).filter((one): one is string => !!one)
    const claims = wanted.length
      ? await this.prisma.reservation.findMany({
          where: { assetId: { in: wanted }, status: 'REQUESTED', NOT: { demoRequestId: id } },
          include: {
            demoRequest: {
              select: {
                requestRef: true,
                submittedAt: true,
                requestor: { select: { displayName: true } },
                shipToAddress: { select: { city: true } },
              },
            },
          },
        })
      : []
    const claimsOn = new Map<string, typeof claims>()
    for (const claim of claims) claimsOn.set(claim.assetId, [...(claimsOn.get(claim.assetId) ?? []), claim])

    const lines = await Promise.all(
      request.lines.map(async (line) => {
        const asset = line.preferredAsset
        const standing = asset?.status?.currentLeg?.shipToAddress ?? asset?.status?.currentLocation ?? null
        const rivals = asset ? (claimsOn.get(asset.id) ?? []) : []

        return {
          lineId: line.id,
          catalogueNumber: line.product.catalogueNumber,
          description: line.product.description,
          struckAt: line.struckAt,
          struckReason: line.struckReason,
          unit: asset
            ? {
                assetId: asset.id,
                serialNumber: unitLabel(asset),
                place: standing?.name ?? null,
                city: standing && 'city' in standing ? standing.city : null,
                onCase: asset.status?.currentCase?.caseRef ?? null,
              }
            : null,
          contention: rivals.map((r) => ({
            requestRef: r.demoRequest.requestRef,
            requestor: r.demoRequest.requestor.displayName,
            city: r.demoRequest.shipToAddress?.city ?? null,
            askedAt: r.demoRequest.submittedAt,
          })),
          master: { hsnCode: line.product.hsnCode, gstRate: line.product.gstRate?.toString() ?? null },
          reviewed: line.reviewedHsnCode
            ? { hsnCode: line.reviewedHsnCode, gstRate: line.reviewedGstRate?.toString() ?? null, reason: line.reviewedRateReason }
            : null,
        }
      }),
    )

    /**
     * The pickup contact defaults to whoever stands at the pickup point: the
     * warehouse's named person on a first leg, because that is who the carrier
     * meets; for an onward booking, the person holding it. It was Murugan for
     * every booking, so an onward box in Pune was booked for collection by a
     * man in Chennai. Read straight from the rows: the controller has no
     * OriginService, and this is a display default, not a fact the direction
     * rule runs on.
     */
    const home = request.isOnwardLeg
      ? null
      : await this.prisma.location.findFirst({
          where: { isOriginWarehouse: true },
          select: { contactName: true, contactPhone: true, contactEmail: true },
        })
    const holder =
      request.isOnwardLeg && request.demoCaseId
        ? (
            await this.prisma.demoCase.findUnique({
              where: { id: request.demoCaseId },
              select: { requestor: { select: { displayName: true, email: true } } },
            })
          )?.requestor ?? null
        : null

    /*
     * Who a pass sends it to. Asked of the server rather than worked out in
     * the browser, which used to repeat the category table's scoring and
     * could not have known about the approval matrix at all.
     */
    const approveStep =
      request.routingMode === 'MATRIX'
        ? await this.prisma.approvalTask.findFirst({
            where: { demoRequestId: id, round: request.currentRound, level: 'APPROVE' },
            include: { candidates: CANDIDATE_PEOPLE },
          })
        : null
    const approverWillBe =
      request.routingMode === 'MATRIX'
        ? namesOnStep(approveStep)
        : await this.approvals.categoryApproverName(this.prisma, request)

    return {
      requestId: id,
      readiness,
      lines,
      approverWillBe,
      routingMode: request.routingMode,
      pickup: {
        boxCount: request.boxCount,
        approxWeightKg: request.approxWeightKg === null ? null : Number(request.approxWeightKg),
        dispatchMode: request.dispatchMode,
        pickupContactName: request.pickupContactName,
        pickupContactPhone: request.pickupContactPhone,
        pickupContactEmail: request.pickupContactEmail,
      },
      pickupDefault: holder
        ? { contactName: holder.displayName, contactPhone: null, contactEmail: holder.email }
        : {
            contactName: home?.contactName ?? null,
            contactPhone: home?.contactPhone ?? null,
            contactEmail: home?.contactEmail ?? null,
          },
    }
  }

  @Post(':id/hold-for-stock')
  @Roles('SALES_ADMIN')
  holdForStock(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.requests.holdForStock(id, actor)
  }
}

@Module({
  imports: [InventoryModule, ApprovalsModule, CasesModule],
  controllers: [RequestsController],
  providers: [RequestsService],
  exports: [RequestsService],
})
export class RequestsModule {}
