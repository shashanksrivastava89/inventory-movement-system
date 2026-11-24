import {
  Body,
  Controller,
  Get,
  Header,
  Module,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import { FileInterceptor } from '@nestjs/platform-express'
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator'
import { AuditService } from '../infrastructure/audit.service'
import { OriginService } from '../infrastructure/origin.service'
import { SettingsService } from '../infrastructure/settings.service'
import { StorageService } from '../infrastructure/storage.service'
import { DomainError, NotFoundError } from '../common/domain-error'
import { contentDisposition, isAcceptedUpload, normaliseFileName, UPLOAD_REFUSED_MESSAGE } from '../domain/uploads'
import { renderChallanHtml, type ChallanSnapshot } from '../domain/challan-html'
import { renderChallanPdf } from '../domain/challan-pdf'
import { renderPickupSheetPdf } from '../domain/pickup-pdf'
import { escapeHtml as esc, safeHref } from '../domain/html'
import { renderEwbSheetHtml, renderPickupSheetHtml, type EwbSheet, type PickupSheet } from '../domain/sheet-html'
import { composePickupMail } from '../domain/pickup-mail'
import { CasesService } from './cases.service'
import { EWAY_PAPER, EWAY_PAPERS, isEwayBillNumber } from '../domain/eway'
import { ExtensionsController } from './extensions.controller'
import { ExtensionsService } from './extensions.service'
import { extendedTo } from '../domain/extension'
import { effectivePlan } from '../domain/promise'
import { CASE_VIEW_INCLUDE, lastActivityOf, returnDocumentsMissing, standingLegOf, toLegRows } from './case-views'
import { PrismaService, type Tx } from '../infrastructure/prisma.service'
import { Roles, User, type CurrentUser } from '../common/identity'
import { OwnerOr } from '../common/owner-or.guard'
import { readableCasesWhere } from '../common/access'

/**
 * Which cases a caller means, as a `where` fragment.
 *
 * `OPEN` and `AT_RISK` are both live -- at risk is a case past the statutory
 * wall, which is the last case anybody should be hiding. `CLOSED` and
 * `CONVERTED_TO_SALE` are both over.
 */
const LIFE: Readonly<Record<string, { status?: { in: ('OPEN' | 'AT_RISK' | 'CLOSED' | 'CONVERTED_TO_SALE')[] } }>> = {
  all: {},
  open: { status: { in: ['OPEN', 'AT_RISK'] } },
  shut: { status: { in: ['CLOSED', 'CONVERTED_TO_SALE'] } },
}
import { NumberingModule } from '../numbering/numbering.module'
import { InventoryModule } from '../inventory/inventory.module'
import { caseClock } from '../domain/clocks'
import { buildZip, safeEntryName } from '../domain/zip'
import ExcelJS from 'exceljs'
import {
  auditManifest,
  DOCUMENT_HEADERS,
  INSTRUMENT_HEADERS,
  LOGISTICS_HEADERS,
  type ManifestCase,
  type ManifestLeg,
  type ManifestPaper,
} from '../domain/audit-manifest'
import { unitLabel } from '../domain/unit-label'

class CarrierDto {
  @IsString() @MaxLength(40) carrierCode!: string
  /** What the carrier returns when the pickup is booked. The waybill comes later, on the slip. */
  @IsString() @MaxLength(60) carrierToken!: string
  @IsOptional() @IsString() @MaxLength(60) awbNumber?: string
  /** The day the carrier said it would collect: a plan, recorded with the booking. */
  @IsOptional() @IsString() @MaxLength(40) pickupDate?: string
}

/** A booking, changed before the docket goes. Absent means leave it; an empty string clears it. */
class ChangeBookingDto {
  @IsOptional() @IsString() @MaxLength(40) carrierCode?: string
  @IsOptional() @IsString() @MaxLength(60) carrierToken?: string
  @IsOptional() @IsString() @MaxLength(60) awbNumber?: string
  @IsOptional() @IsInt() @Min(0) boxCount?: number
  @IsOptional() @IsNumber() @Min(0) approxWeightKg?: number
  @IsOptional() @IsIn(['AIR', 'ROAD']) dispatchMode?: 'AIR' | 'ROAD'
  @IsOptional() @IsString() @MaxLength(120) pickupContactName?: string
  @IsOptional() @IsString() @MaxLength(40) pickupContactPhone?: string
  @IsOptional() @IsString() @MaxLength(200) pickupContactEmail?: string
  @IsOptional() @IsString() @MaxLength(40) pickupDate?: string
}

/**
 * "It has already gone": what happened, typed after the event. Only the day it
 * left is required; whatever is left blank is what it went without.
 */
class GoneDto {
  @IsOptional() @IsString() @MaxLength(40) pickupRequestSentOn?: string
  @IsOptional() @IsString() @MaxLength(40) carrierCode?: string
  @IsOptional() @IsString() @MaxLength(60) carrierToken?: string
  @IsOptional() @IsString() @MaxLength(40) pickupDate?: string
  @IsOptional() @IsString() @MaxLength(40) ewayBillNumber?: string
  @IsOptional() @IsString() @MaxLength(40) docketSentOn?: string
  @IsString() @MaxLength(40) dispatchedOn!: string
  @IsOptional() @IsString() @MaxLength(60) awbNumber?: string
}

/** A paper sent from Outlook, and the day it went. Today when absent. */
class SentOutsideDto {
  @IsOptional() @IsString() @MaxLength(40) sentOn?: string
}

/** What the pickup form carries and the leg did not. Each is optional; only what is sent is written. */
class PickupFactsDto {
  @IsOptional() @IsInt() @Min(0) boxCount?: number
  @IsOptional() @IsNumber() @Min(0) approxWeightKg?: number
  @IsOptional() @IsIn(['AIR', 'ROAD']) dispatchMode?: 'AIR' | 'ROAD'
  @IsOptional() @IsString() @MaxLength(120) pickupContactName?: string
  @IsOptional() @IsString() @MaxLength(40) pickupContactPhone?: string
  /** Where the docket reaches whoever hands it over. */
  @IsOptional() @IsString() @MaxLength(200) pickupContactEmail?: string
  /**
   * Who the request is being sent to.
   *
   * Recorded at the draw rather than at the booking, because the form prints
   * Acme's account code *with that carrier* and there is one per carrier.
   * The booking token still arrives later; this is only who was asked.
   */
  @IsOptional() @IsString() @MaxLength(40) carrierCode?: string
}

class WaybillDto {
  @IsString() @MaxLength(60) awbNumber!: string
}

/**
 * What travels with the docket beyond the challan.
 *
 * The papers are chosen, not inferred: the desk decides whether the waybill
 * slip that came back is the right one and whether the e-way bill is the
 * current version, and an empty list is a legal answer.
 */
class AuditExportDto {
  /** Inclusive, ISO dates. The window is judged on when a movement dispatched. */
  @IsString() from!: string
  @IsString() to!: string
  /**
   * Only journeys that are finished — out of Chennai and booked back in.
   *
   * The default is everything in the window, because "what was out in March" is
   * as real a question as "what completed in March".
   */
  @IsOptional() @IsBoolean() completedOnly?: boolean
}

class DocketBundleDto {
  /** The movements whose papers to bundle. One is the common case. */
  @IsArray() @IsString({ each: true }) legIds!: string[]
}

class DocketDto {
  @IsOptional() @IsArray() @IsString({ each: true }) attachmentIds?: string[]
  /**
   * The words, when the sender changed them.
   *
   * Absent means "send what DIMS composed". A body nobody can add to is a body
   * people work around by sending a second email DIMS never sees, so this is
   * open — and what actually went out is what the audit records, not the
   * template. Links go in as [label](https://…) and are rendered wherever the
   * body is read.
   */
  @IsOptional() @IsString() @MaxLength(300) subject?: string
  @IsOptional() @IsString() @MaxLength(8000) body?: string
  /**
   * Warnings the sender was shown and chose to go ahead with, by code.
   *
   * The send refuses on an unacknowledged one — not to be difficult, but
   * because a ₹2,01,787 consignment left with the e-way number recorded and no
   * copy of it in the envelope, and nothing anywhere said so. Naming the
   * warning is the difference between a decision and an accident, and which
   * ones were waved through is kept on the manifest.
   */
  @IsOptional() @IsArray() @IsString({ each: true }) acknowledge?: string[]
  /**
   * Who it goes to, when the sender changed it.
   *
   * DIMS composes the To and Cc from whoever stands next to the box, and is
   * sometimes wrong about who that is: the docket for a pickup Murugan was
   * handling had to reach Murugan, who is not at Acme. So any address is
   * taken — the screen says which are outside Acme — and what actually went
   * is what the manifest and the audit record. Absent means DIMS's own choice.
   */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @IsEmail({}, { each: true }) to?: string[]
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsEmail({}, { each: true }) cc?: string[]
}

class EwayBillDto {
  @IsString() @MaxLength(40) ewayBillNumber!: string
}

class DispatchDto {
  @IsOptional() @IsString() @MaxLength(120) dispatchConfirmationRef?: string
  /** The waybill from the slip the pickup person handed over, if it is to hand. */
  @IsOptional() @IsString() @MaxLength(60) awbNumber?: string
  /** The date it actually left, when that is not today. Never in the future. */
  @IsOptional() @IsString() at?: string
}

class DeliveryDto {
  /** The date it actually arrived. Never in the future, never before dispatch. */
  @IsOptional() @IsString() at?: string
  /** Case Log India's number, where it has come back by now. Optional, always. */
  @IsOptional() @IsString() @MaxLength(60) serviceCaseNumber?: string
  /** The engineer has been as well. Alone, it says the delivery was the same day. */
  @IsOptional() @IsString() @MaxLength(40) installedOn?: string
}

/** The number Case Log India gave back, on its own. */
class CaseNumberDto {
  @IsString() @MinLength(1) @MaxLength(60) serviceCaseNumber!: string
}

class AttachToLegDto {
  @IsString() @MaxLength(40) documentTypeCode!: string
}

/**
 * Ending a demo takes a note and nothing else.
 *
 * There is deliberately no destination on this DTO. The requestor's question
 * is "am I finished with it", and the answer to "where does it go now" needs a
 * view of the whole country's stock that only Sales Admin has. A field here
 * would be a field somebody fills in wrongly.
 */
class ReleaseDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string
  /**
   * The engineer unplugged it while they were there. Very often true, and
   * saying so here saves a de-installation sitting unrecorded for a fortnight
   * with the return challan waiting on it.
   */
  @IsOptional() @IsBoolean() deInstalledOnSite?: boolean
  /** The day it finished, when that was not today. */
  @IsOptional() @IsString() @MaxLength(40) finishedOn?: string
  /** The day the engineer took it out, where they have been. */
  @IsOptional() @IsString() @MaxLength(40) deInstalledOn?: string
}

/** A stage recorded against the stay, with the number that came back with it. */
class StayFactDto {
  @IsOptional() @IsString() at?: string
  @IsOptional() @IsString() @MaxLength(60) serviceCaseNumber?: string
  @IsOptional() @IsString() @MaxLength(60) workOrderNumber?: string
}

/**
 * Writing an instrument off where it stands.
 *
 * The acknowledgement is the approval the business's sheet asks for: taking an
 * asset off the register is Finance's entry, and this only records that it has
 * happened.
 */
class WriteOffDto {
  @IsString() @MaxLength(40) reasonCode!: string
  @IsOptional() @IsString() @MaxLength(500) note?: string
  @IsBoolean() financeNotified!: boolean
}

/** The kinds of chase the board can raise. Fixed, so it can be grouped. */
const FOLLOW_UP_KINDS = [
  'RETURN_PICKUP',
  'DOCUMENTS',
  'DELIVERY_CONFIRMATION',
  'DEMO_STATUS',
  'STATUTORY_LIMIT',
  'GENERAL',
] as const

class FollowUpDto {
  @IsIn(FOLLOW_UP_KINDS) kind!: (typeof FOLLOW_UP_KINDS)[number]
  @IsOptional() @IsString() legId?: string
  @IsOptional() @IsString() @MaxLength(500) note?: string
}

/** 20 MB, matching the request upload. */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

/**
 * Cancelling a leg.
 *
 * The acknowledgement is not a formality. DIMS cannot cancel an e-way bill or a
 * carrier pickup — both live outside it — so the transition refuses until
 * somebody states those are done. A cancellation recorded here while a live
 * e-way bill sits on the PwC portal is worse than no cancellation at all.
 */
class CancelLegDto {
  @IsString() @MaxLength(40) reasonCode!: string
  @IsOptional() @IsString() @MaxLength(500) note?: string
  @IsBoolean() externalCancellationsDone!: boolean
}

class GrnDto {
  @IsString() @MaxLength(120) grnEvidenceRef!: string
  @IsString() @MaxLength(40) grnVerificationResult!: string
  @IsOptional() @IsString() @MaxLength(500) grnConditionNote?: string
  @IsOptional() @IsString() @MaxLength(40) blockReasonCode?: string
}

@Controller()
export class CasesController {
  constructor(
    private readonly cases: CasesService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    private readonly origin: OriginService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * A transaction that writes a row about bytes already on disk.
   *
   * The bytes go down first, which is the right order: a row pointing at
   * nothing is a broken document and a blob nothing points at is only litter.
   * But only if the litter is swept — and a rolled-back transaction used to
   * leave its blob behind for ever, which on a metered container is a slow
   * leak and in an audit is a file with no provenance.
   */
  private async inTransactionOrSweep<T>(blobPath: string, work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.runInTransaction(work)
    } catch (error) {
      await this.storage.discard(blobPath)
      throw error
    }
  }

  /** R2 and A5 both read this; scope decides whose cases come back. */
  /**
   * The cases, filtered by what the caller is actually going to do with them.
   *
   * Measured on a database of 313 cases: 887 KB, of which 763 KB is the 256
   * that are shut. A closed case cannot be acted on and appears in no pile on
   * Today, in no count on the sidebar and on no chase board -- it is history,
   * and history is a thing you go and look at rather than a thing that is
   * pushed at every screen every sixty seconds.
   *
   * So the question the caller has to answer is which of the two it wants.
   * `all` stays the default, because a caller that has not thought about it
   * should get what it always got; the screens that only work the live set
   * ask for `open` and get 124 KB instead of 887 KB. The gap widens with every
   * case that closes, which is the point: the open set is roughly constant
   * and the shut set only grows.
   */
  /**
   * How many are open and how many are shut, without sending either.
   *
   * The Cases screen has a Closed pile, so it asked for every case ever to put
   * a number on a tile: 887 KB at three hundred cases, of which 811 KB was the
   * pile nobody had opened. Two counts answer the tile; the rows arrive when
   * somebody presses it.
   */
  @Get('cases/count')
  async caseCount(@Query('scope') scope: string | undefined, @User() actor: CurrentUser) {
    const allowed = readableCasesWhere(actor)
    const mine = scope === 'mine' ? { requestorUserId: actor.id } : (allowed ?? {})
    const [open, shut] = await Promise.all([
      this.prisma.demoCase.count({ where: { ...mine, ...LIFE['open'] } }),
      this.prisma.demoCase.count({ where: { ...mine, ...LIFE['shut'] } }),
    ])
    return { open, shut }
  }

  @Get('cases')
  async list(
    @Query('scope') scope: string | undefined,
    @Query('status') status: string | undefined,
    @User() actor: CurrentUser,
  ) {
    /**
     * Two different filters, and they used to be one.
     *
     * `?scope=mine` is a *choice* — the requestor hub asking for its own rows
     * even when the reader could see more. `readableCasesWhere` is a *rule*:
     * what this person is allowed to see at all. Rolled together as "not
     * SALES_ADMIN means own cases only", an approver could not see the case
     * they had approved and Finance could not see anything, while every
     * signed-in requestor could read any case through `GET /cases/:id`
     * because that endpoint had no filter of its own.
     */
    const allowed = readableCasesWhere(actor)
    const mine = scope === 'mine' ? { requestorUserId: actor.id } : (allowed ?? {})
    const where = { ...mine, ...(LIFE[status ?? 'all'] ?? {}) }

    const rows = await this.prisma.demoCase.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: CASE_VIEW_INCLUDE,
    })

    // Once per request, not once per case: both are settings, and looking them
    // up inside the map turns three hundred cases into six hundred queries.
    const context = { home: await this.origin.originWarehouse(), ewayThreshold: await this.settings.ewayBillThreshold() }
    const now = new Date()

    return rows.map((demoCase) => {
      const standing = standingLegOf(demoCase)
      return {
        id: demoCase.id,
        caseRef: demoCase.caseRef,
        status: demoCase.status,
        categoryName: demoCase.category.name,
        division: demoCase.division,
        requestor: demoCase.requestor.displayName,
        /**
         * Who holds it, by id. An onward move is a new booking and somebody
         * has to own it; the holder is the honest default, and naming them
         * needs their id rather than their name.
         */
        requestorUserId: demoCase.requestor.id,
        requestorEmail: demoCase.requestor.email,
        requestorDivision: demoCase.division,
        instrument: demoCase.asset.description1,
        serialNumber: demoCase.asset.serialNumber,
        /** Its serial, else Finance's asset number, else DIMS's own: what the case is headed with. */
        unitLabel: unitLabel(demoCase.asset),
        currentlyAt: standing?.shipToAddress.name ?? context.home.name,
        /** Location is a city first, everywhere. The name is the fourth fact. */
        currentCity: standing?.shipToAddress.city ?? context.home.city,
        caseClock: caseClock(
          {
            firstDispatchedAt: demoCase.firstDispatchedAt,
            grnAt: demoCase.grnAt,
            statutoryLimitDays: demoCase.statutoryLimitDays,
          },
          now,
        ),
        legCount: demoCase.legs.length,
        /** When it was opened and when anything last happened, for the lists' two sorts. */
        createdAt: demoCase.createdAt,
        lastActivityAt: lastActivityOf(demoCase),
        requiresInstallation: demoCase.asset.product?.requiresInstallation ?? null,
        /**
         * The date the requestor gave at booking — until more time is granted.
         *
         * It was captured, stored and read by nobody: the promise everything
         * measured against was the category allowance, which does not exist
         * until the engineer has been. See `domain/promise.ts`, and
         * `effectivePlan` for what a granted extension does to it.
         */
        plannedReturnDate: effectivePlan(
          demoCase.requests[0]?.expectedReturnDate ?? null,
          standing ? extendedTo(standing) : null,
          standing?.legDueDate ?? null,
        ),
        /** How far granted extensions let the demo run, where any were granted. */
        extendedTo: standing ? extendedTo(standing) : null,
        returnDocumentsMissing: returnDocumentsMissing(demoCase),
        /**
         * Enough of each leg for a screen to draw the route as a route.
         * Fetching them per leg afterwards is what made the requestor's view a
         * list of statuses rather than a journey.
         */
        // A list draws one leg and used to be sent every field of every one.
        legs: toLegRows(demoCase, context),
      }
    })
  }


  @Get('cases/:id')
  @OwnerOr({ subject: 'case' })
  detail(@Param('id') id: string) {
    return this.cases.caseDetail(id)
  }

  /**
   * One movement, found by its own id.
   *
   * The desk works in movements — a challan number, a pickup, a docket — and
   * had no way to ask for one. `Move.tsx` loaded every case the reader could
   * see and searched them for a leg, which is 46 KB and a full second to
   * render a page about a single box. It answers with the case as well,
   * because every screen that wants a movement also wants its clocks and its
   * instrument, and two round trips for one page is the thing this replaces.
   */
  @Get('legs/:id')
  @OwnerOr({ subject: 'leg' })
  async legDetail(@Param('id') id: string) {
    const leg = await this.prisma.movementLeg.findUnique({ where: { id }, select: { demoCaseId: true } })
    if (!leg) throw new NotFoundError('That movement')

    const demoCase = await this.cases.caseDetail(leg.demoCaseId)
    const one = demoCase.legs.find((row) => row.id === id)
    if (!one) throw new NotFoundError('That movement')

    return { case: demoCase, leg: one }
  }

  /**
   * The e-way bill: its number, and its paper when there is one.
   *
   * Raised on the PwC portal. Part B -- the vehicle -- often comes a day or two
   * after the number, so the number alone moves the booking on (28-Sep-2026,
   * Shashank: "allow moving forward with just the e-way bill number"), and the
   * paper is attached with it or later, under Papers. Recording again corrects
   * the number: people mistype twelve digits, and the audit keeps the old one.
   * With a file, the bytes go down first and the attachment and the number land
   * in one transaction, audited because this is what a GST officer asks about
   * (AP-5). The GRN still wants the paper on file before a journey closes.
   */
  @Post('legs/:id/eway-bill')
  @Roles('SALES_ADMIN')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  async recordEwayBill(
    @Param('id') id: string,
    @Body() dto: EwayBillDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @User() actor: CurrentUser,
  ) {
    const ewayBillNumber = dto.ewayBillNumber.trim()
    if (!isEwayBillNumber(ewayBillNumber)) {
      throw new DomainError('EWAY_BILL_INVALID', 'An e-way bill number is twelve digits, as the portal gives it.')
    }
    if (!file) {
      const updated = await this.prisma.runInTransaction((tx) =>
        this.cases.recordEwayBillInTx(tx, id, ewayBillNumber, actor),
      )
      return { ewayBillNumber: updated.ewayBillNumber, attachment: null }
    }
    const fileName = normaliseFileName(file.originalname)
    if (!isAcceptedUpload(file.mimetype, fileName)) {
      throw new DomainError('FILE_TYPE_REFUSED', `${fileName}: ${UPLOAD_REFUSED_MESSAGE}`, { received: file.mimetype })
    }

    const leg = await this.prisma.movementLeg.findUnique({
      where: { id },
      include: { demoCase: { select: { caseRef: true } } },
    })
    if (!leg) throw new NotFoundError('That leg')
    const documentType = await this.prisma.documentType.findUniqueOrThrow({ where: { code: EWAY_PAPER } })

    const stored = await this.storage.put(
      this.storage.pathForAttachment(`${leg.demoCase.caseRef}-leg${leg.legSequence}`, EWAY_PAPER, fileName),
      file.buffer,
    )
    return this.inTransactionOrSweep(stored.blobPath, async (tx) => {
      const attachment = await tx.attachment.create({
        data: {
          movementLegId: id,
          documentTypeCode: EWAY_PAPER,
          fileName,
          contentType: file.mimetype,
          sizeBytes: stored.sizeBytes,
          blobPath: stored.blobPath,
          sha256: stored.sha256,
          uploadedByUserId: actor.id,
        },
      })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: id,
        action: 'DOCUMENT_ATTACHED',
        actor,
        detail: { documentTypeCode: EWAY_PAPER, fileName, sha256: stored.sha256, sizeBytes: stored.sizeBytes },
      })
      const updated = await this.cases.recordEwayBillInTx(tx, id, ewayBillNumber, actor)
      return {
        ewayBillNumber: updated.ewayBillNumber,
        attachment: {
          id: attachment.id,
          documentTypeCode: attachment.documentTypeCode,
          label: documentType.label,
          fileName: attachment.fileName,
          sizeBytes: attachment.sizeBytes,
        },
      }
    })
  }

  /**
   * The pickup, recorded once the carrier has it booked: carrier and waybill
   * number, both of which come from the carrier's own system.
   *
   * This used to send the docket as a side effect, which meant nobody ever saw
   * what went out before it went. Sending is its own act now — see below.
   */
  @Post('legs/:id/pickup')
  @Roles('SALES_ADMIN')
  bookPickup(@Param('id') id: string, @Body() dto: CarrierDto, @User() actor: CurrentUser) {
    return this.cases.advance(id, 'RECORD_CARRIER_TOKEN', { ...dto }, actor)
  }

  /**
   * Change the booking — a different carrier, a new token, a corrected weight —
   * while the movement rests at pickup booked and before its docket goes.
   */
  @Post('legs/:id/booking')
  @Roles('SALES_ADMIN')
  changeBooking(@Param('id') id: string, @Body() dto: ChangeBookingDto, @User() actor: CurrentUser) {
    return this.cases.changeBooking(id, { ...dto }, actor)
  }

  /**
   * Draw the pickup request — the form Sales Admin sends to the carrier to be
   * given a booking token. Drawn by DIMS, sent by a person; it exists before
   * any carrier reference does, so it cannot ride the docket. The facts on it
   * are written to the leg in the same act.
   */
  @Post('legs/:id/pickup-form')
  @Roles('SALES_ADMIN')
  drawPickupForm(@Param('id') id: string, @Body() dto: PickupFactsDto, @User() actor: CurrentUser) {
    return this.cases.drawPickupForm(id, { ...dto }, actor)
  }

  /** The pickup request, sent from Outlook rather than from DIMS. */
  @Post('legs/:id/pickup-request/outside')
  pickupRequestSentOutside(@Param('id') id: string, @Body() dto: SentOutsideDto, @User() actor: CurrentUser) {
    return this.cases.markSentOutside(id, 'PICKUP_REQUEST', dto.sentOn, actor)
  }

  /** The docket, sent from Outlook rather than from DIMS. The dispatch still asks for the e-way bill. */
  @Post('legs/:id/docket/outside')
  docketSentOutside(@Param('id') id: string, @Body() dto: SentOutsideDto, @User() actor: CurrentUser) {
    return this.cases.markSentOutside(id, 'DOCKET', dto.sentOn, actor)
  }

  /**
   * "It has already gone": booked, papered and sent outside DIMS, recorded
   * after the box left. What it went without is kept as a flag, not refused.
   * The desk's out of Chennai; the holder's or the desk's on the way home.
   */
  @Post('legs/:id/gone')
  recordGone(@Param('id') id: string, @Body() dto: GoneDto, @User() actor: CurrentUser) {
    return this.cases.recordGone(id, { ...dto }, actor)
  }

  /** The waybill, once the slip has come back. Recorded after the fact, audited. */
  @Post('legs/:id/waybill')
  @Roles('SALES_ADMIN')
  recordWaybill(@Param('id') id: string, @Body() dto: WaybillDto, @User() actor: CurrentUser) {
    return this.cases.recordWaybill(id, dto.awbNumber, actor)
  }

  /**
   * Send the docket. The papers are named by the sender, and re-sending is
   * allowed — the first waybill slip is sometimes the wrong one.
   */
  @Post('legs/:id/docket')
  @Roles('SALES_ADMIN')
  sendDocket(@Param('id') id: string, @Body() dto: DocketDto, @User() actor: CurrentUser) {
    return this.cases.sendDocket(id, dto.attachmentIds ?? [], actor, {
      subject: dto.subject,
      body: dto.body,
      acknowledge: dto.acknowledge ?? [],
      ...(dto.to ? { to: dto.to } : {}),
      ...(dto.cc ? { cc: dto.cc } : {}),
    })
  }

  /**
   * What the docket would say, before it says it.
   *
   * A POST because the papers chosen decide the words and a list does not belong
   * in a query string — but it writes nothing, and the same composer answers
   * this and the send, so the preview cannot drift from what goes out.
   */
  @Post('legs/:id/docket/preview')
  @Roles('SALES_ADMIN')
  previewDocket(@Param('id') id: string, @Body() dto: DocketDto, @User() actor: CurrentUser) {
    return this.cases.previewDocket(id, dto.attachmentIds ?? [], actor, dto.body)
  }

  /**
   * Dispatch is recorded on the strength of a 3PL email, because the Chennai
   * demo room has no account. The date is editable — the truck often leaves
   * before the recording happens — but never in the future. Return legs go
   * through the same door; the leg's own direction picks the transition.
   *
   * No blanket role here, because the two directions have different answers.
   * Out of Chennai is the desk's: that box leaves a warehouse nobody else is
   * standing in. On the way home the holder watched the carrier take it away,
   * and recording what you saw is not starting a movement. The service decides,
   * because only it knows which way the leg is going.
   */
  @Post('legs/:id/dispatch')
  confirmDispatch(@Param('id') id: string, @Body() dto: DispatchDto, @User() actor: CurrentUser) {
    return this.cases.advance(id, 'CONFIRM_DISPATCH', { ...dto }, actor)
  }

  /** Confirmed by the person who received it, with the date it actually arrived. */
  @Post('legs/:id/deliver')
  confirmDelivery(@Param('id') id: string, @Body() dto: DeliveryDto, @User() actor: CurrentUser) {
    return this.cases.confirmDelivery(id, dto.at, actor, dto.serviceCaseNumber, dto.installedOn)
  }

  @Post('legs/:id/install')
  recordInstallation(@Param('id') id: string, @Body() dto: StayFactDto, @User() actor: CurrentUser) {
    return this.cases.recordInstallation(id, { at: dto.at, workOrderNumber: dto.workOrderNumber }, actor)
  }

  /**
   * The de-installation, and the service call that precedes an installation.
   *
   * Neither moves the leg: the instrument is at the customer before and after,
   * so neither is a transition. Both are stages on the business's sequence and
   * both were unrecordable — `deInstalledAt` has been a column with no writer
   * since the first migration.
   */
  @Post('legs/:id/de-install')
  async recordDeInstallation(@Param('id') id: string, @Body() dto: StayFactDto, @User() actor: CurrentUser) {
    const result = await this.cases.recordStayFact(id, 'DE_INSTALLED', { at: dto.at }, actor)

    /**
     * The engineer coming is usually the last thing a blocked return challan
     * was waiting on, so it is re-attempted here for the same reason an
     * uploaded paper triggers one: the next step should not need a person to
     * notice it became possible.
     *
     * Its own transaction, idempotent, and never the reason recording the
     * de-installation fails.
     */
    const waitingReturn = await this.prisma.movementLeg.findFirst({
      where: { demoCase: { legs: { some: { id } } }, status: 'RETURN_REQUESTED' },
      select: { id: true },
    })
    if (waitingReturn) {
      try {
        await this.cases.generateReturnChallan(waitingReturn.id, actor)
      } catch {
        // Still short a paper, or drawn by a concurrent hand. The
        // de-installation itself is recorded, which is what was asked.
      }
    }

    return result
  }

  /**
   * The case-log request, composed from what is already on file.
   *
   * A GET because it writes nothing: it hands back the exact subject and body
   * so the requestor can send it from Outlook and see what they are sending.
   * Recording that it went is the POST below.
   */
  @Get('legs/:id/case-log-email')
  @OwnerOr({ subject: 'leg' })
  caseLogEmail(@Param('id') id: string, @User() actor: CurrentUser, @Query('call') call?: string) {
    // Which call: `deinstall` for the engineer who takes it out, anything else the installation.
    const which = call === 'deinstall' ? 'DE_INSTALLATION' : call === 'install' ? 'INSTALLATION' : undefined
    return this.cases.caseLogEmail(id, actor, which)
  }

  /**
   * The case log number, for a call logged without one.
   *
   * It comes back from Case Log India days after the mail. The delivery asks
   * for it; this takes it whenever it lands after that.
   */
  @Post('legs/:id/case-number')
  addCaseNumber(@Param('id') id: string, @Body() dto: CaseNumberDto, @User() actor: CurrentUser) {
    return this.cases.recordStayFact(id, 'CASE_NUMBER_ADDED', { serviceCaseNumber: dto.serviceCaseNumber.trim() }, actor)
  }

  @Post('legs/:id/service-call')
  recordServiceCall(@Param('id') id: string, @Body() dto: StayFactDto, @User() actor: CurrentUser) {
    return this.cases.recordStayFact(
      id,
      'SERVICE_CALL_LOGGED',
      { at: dto.at, serviceCaseNumber: dto.serviceCaseNumber },
      actor,
    )
  }

  /**
   * The second call: an engineer to take it out again.
   *
   * The same queue and the same lead time as the installation call, and its own
   * number — which is why it has its own columns and its own door. One pair
   * meant this could not be logged once the installation call had been, so the
   * de-installation waited on an engineer nobody had asked for.
   */
  @Post('legs/:id/deinstall-call')
  recordDeInstallCall(@Param('id') id: string, @Body() dto: StayFactDto, @User() actor: CurrentUser) {
    return this.cases.recordStayFact(
      id,
      'DEINSTALL_CALL_LOGGED',
      { at: dto.at, serviceCaseNumber: dto.serviceCaseNumber },
      actor,
    )
  }

  @Post('legs/:id/in-use')
  enterUse(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.cases.advance(id, 'ENTER_USE', {}, actor)
  }

  @Post('legs/:id/grn')
  @Roles('SALES_ADMIN')
  recordGrn(@Param('id') id: string, @Body() dto: GrnDto, @User() actor: CurrentUser) {
    return this.cases.advance(id, 'RECORD_GRN', { ...dto }, actor)
  }

  /**
   * Attaches a paper to a leg — the de-installation report and the carrier
   * pickup request that a return cannot go without.
   *
   * These arrive after the request is long closed, so they cannot hang off the
   * request the way the submission papers do. Same bytes, same hash, same
   * audit line; a different parent.
   */
  @Post('legs/:id/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }))
  async attachToLeg(
    @Param('id') id: string,
    @Body() dto: AttachToLegDto,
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

    const leg = await this.prisma.movementLeg.findUnique({
      where: { id },
      include: { demoCase: { select: { caseRef: true } } },
    })
    if (!leg) throw new NotFoundError('That leg')

    const documentType = await this.prisma.documentType.findUnique({ where: { code: dto.documentTypeCode } })
    if (!documentType) throw new NotFoundError('That document type')

    const stored = await this.storage.put(
      this.storage.pathForAttachment(`${leg.demoCase.caseRef}-leg${leg.legSequence}`, dto.documentTypeCode, fileName),
      file.buffer,
    )

    /*
     * The bytes go down before the row, which is the right order — a row
     * pointing at nothing is a broken document, a blob nothing points at is
     * litter — but only if the litter is swept. A transaction that rolled back
     * after this used to leave the blob behind for ever.
     */
    const result = await this.inTransactionOrSweep(stored.blobPath, async (tx) => {
      const attachment = await tx.attachment.create({
        data: {
          movementLegId: id,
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
        entityType: 'MovementLeg',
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
      return {
        id: attachment.id,
        documentTypeCode: attachment.documentTypeCode,
        label: documentType.label,
        fileName: attachment.fileName,
        sizeBytes: attachment.sizeBytes,
      }
    })

    /**
     * A paper landing may be the last thing a blocked return challan was
     * waiting on, so it is re-attempted — its own transaction, idempotent
     * (ALREADY_GENERATED and still-missing-papers both just mean "not yet"),
     * and never the reason an upload fails.
     */
    const waitingReturn = await this.prisma.movementLeg.findFirst({
      where: { demoCase: { legs: { some: { id } } }, status: 'RETURN_REQUESTED' },
      select: { id: true },
    })
    if (waitingReturn) {
      try {
        await this.cases.generateReturnChallan(waitingReturn.id, actor)
      } catch {
        // Still blocked, or already drawn by a concurrent hand. The upload
        // itself succeeded, which is what the caller asked about.
      }
    }

    return result
  }

  /**
   * The holder declares the demo finished.
   *
   * The one movement-shaped thing a requestor can do, and it moves nothing.
   * From their side the instrument is on its way back; from the system's side
   * it is free to go wherever Sales Admin sends it, which may well be the next
   * customer. Both readings are true, and keeping them in one status is what
   * stops a requestor routing stock around the country by accident.
   */
  /**
   * Take a paper off a movement, before the movement has told anybody about it.
   *
   * Soft delete, like the request-level one: the bytes and the hash stay,
   * because an auditor asking what was on file when a decision was taken has
   * to be able to see it. Only the row is marked.
   *
   * The guard the request version does not need: once the docket has gone,
   * this list is the record of what was sent, and the people who received it
   * cannot un-receive it. Before that, a wrong file is a mistake being
   * corrected and there is nothing to preserve.
   */
  @Post('legs/:id/attachments/:attachmentId/remove')
  @Roles('SALES_ADMIN')
  async removeLegAttachment(
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @User() actor: CurrentUser,
  ) {
    const leg = await this.prisma.movementLeg.findUnique({ where: { id } })
    if (!leg) throw new NotFoundError('That leg')
    if (leg.docketSentAt) {
      throw new DomainError(
        'DOCKET_ALREADY_SENT',
        'The docket has gone, so this list is what was sent. Attach a corrected copy instead.',
        { docketSentAt: leg.docketSentAt },
      )
    }

    return this.prisma.runInTransaction(async (tx) => {
      const attachment = await tx.attachment.findUnique({ where: { id: attachmentId } })
      if (!attachment || attachment.movementLegId !== id || attachment.isDeleted) {
        throw new NotFoundError('That attachment')
      }

      const updated = await tx.attachment.update({ where: { id: attachmentId }, data: { isDeleted: true } })
      await this.audit.record(tx, {
        entityType: 'MovementLeg',
        entityId: id,
        action: 'DOCUMENT_REMOVED',
        actor,
        detail: {
          documentTypeCode: attachment.documentTypeCode,
          fileName: attachment.fileName,
          sha256: attachment.sha256,
        },
      })
      return updated
    })
  }

  @Post('legs/:id/release')
  release(@Param('id') id: string, @Body() dto: ReleaseDto, @User() actor: CurrentUser) {
    return this.cases.releaseForMove(id, dto.note, actor, dto.deInstalledOnSite ?? false, {
      finishedOn: dto.finishedOn,
      deInstalledOn: dto.deInstalledOn,
    })
  }

  /**
   * Sends it back to Chennai. Sales Admin's call, not the requestor's.
   *
   * No destination is accepted: a return goes to the Chennai warehouse and
   * nowhere else, so there is nothing here for a client to get wrong (C-11).
   * The onward alternative is a new request against the same case, which is
   * the other half of the same decision — and that half stays Sales Admin's,
   * because it needs a view of the whole country's stock.
   *
   * This half does not either, and for the same reason: a requestor never
   * starts a movement. Sending an instrument home picks no destination, which
   * is why the holder used to be allowed it — but it is still a truck, a
   * challan and a slot somebody may be waiting for, and Sales Admin is the one
   * desk that sees all of them. The holder says the demo is finished; the desk
   * takes it from there.
   */
  @Post('legs/:id/request-return')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  requestReturn(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.cases.requestReturn(id, actor)
  }

  /**
   * Raises a chase and records it.
   *
   * Sales Admin is the control tower: they are the ones who know an instrument
   * is sitting somewhere it should not be, and until now the chasing itself
   * lived in Outlook where nobody else could see it. This puts the chase in
   * the case's history, which is what makes "we have asked twice already"
   * checkable by the next person to pick the case up.
   */
  /**
   * The email a chase would send — for the confirmation dialog, before the
   * chase exists. Same composer as the send, so the preview cannot lie.
   */
  @Get('cases/:id/chase-email')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  chaseEmail(
    @Param('id') id: string,
    @Query('kind') kind: string,
    @Query('note') note: string | undefined,
    @User() actor: CurrentUser,
  ) {
    return this.cases.chaseEmailPreview(id, kind || 'GENERAL', note || undefined, actor)
  }

  @Post('cases/:id/follow-up')
  @Roles('SALES_ADMIN')
  followUp(@Param('id') id: string, @Body() dto: FollowUpDto, @User() actor: CurrentUser) {
    return this.cases.raiseFollowUp(id, { legId: dto.legId, kind: dto.kind, note: dto.note }, actor)
  }

  /** What happened on the case, newest first: its events and every field somebody changed. */
  @Get('cases/:id/history')
  @OwnerOr({ subject: 'case' })
  caseHistory(@Param('id') id: string) {
    return this.cases.caseHistory(id)
  }

  /** Every paper on the case, whichever leg or request it arrived with. */
  @Get('cases/:id/documents')
  @OwnerOr({ subject: 'case' })
  caseDocuments(@Param('id') id: string) {
    return this.cases.caseDocuments(id)
  }

  /** What the transition table says can be done to each leg of this case. */
  @Get('cases/:id/actions')
  @OwnerOr({ subject: 'case' })
  caseActions(@Param('id') id: string) {
    return this.cases.legActions(id)
  }

  /**
   * Every docket ever put together, newest first.
   *
   * The audit question is never about a case, it is about a shipment: "show me
   * everything that travelled with DEMO/016/26". So the unit here is the
   * movement, the challan number leads because that is what every other system
   * and every officer quotes, and the papers hang off it.
   *
   * Forward and return are kept apart because they are different consignments
   * with different challans, different values and often different carriers —
   * folding them together is how a return challan ends up answering a question
   * about the way out.
   */
  @Get('dockets')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async dockets() {
    const legs = await this.prisma.movementLeg.findMany({
      where: { challanNumber: { not: null } },
      orderBy: [{ challanDate: 'desc' }, { legSequence: 'desc' }],
      include: {
        /**
         * The challan document itself.
         *
         * It is a stored snapshot rather than an uploaded file — rendered on
         * demand so a two-year-old challan prints with the rates that stood
         * that day — which is exactly why it was missing from a list built out
         * of attachments. It is the most important paper on the shipment and it
         * was the one the audit could not take away.
         */
        documents: {
          where: { documentTypeCode: 'DELIVERY_CHALLAN' },
          orderBy: { version: 'desc' },
          take: 1,
          select: { id: true },
        },
        demoCase: {
          select: {
            id: true,
            caseRef: true,
            /** Out of Chennai and back again: the journey, not the leg. */
            grnAt: true,
            status: true,
            firstDispatchedAt: true,
            assetId: true,
            asset: { select: { description1: true, serialNumber: true, assetNumber: true, unitNumber: true } },
            requestor: { select: { displayName: true } },
            customer: { select: { name: true } },
          },
        },
        shipToAddress: { select: { name: true, city: true } },
        shipFromLocation: { select: { name: true } },
        /*
         * Counted, not listed.
         *
         * Every paper's name, size, hash and upload date rode on every row:
         * 40% of a 903 KB response for 583 shipments, and none of it drawn
         * until somebody opens a row. The count is what the collapsed row
         * says; `GET /dockets/:legId/papers` is what opening one asks for.
         */
        _count: { select: { attachments: { where: { isDeleted: false } } } },
      },
    })

    return legs.map((leg) => ({
      legId: leg.id,
      caseId: leg.demoCase.id,
      caseRef: leg.demoCase.caseRef,
      /**
       * The instrument, by id and by number, so a screen can gather every
       * movement one unit has ever made.
       */
      assetId: leg.demoCase.assetId,
      assetNumber: leg.demoCase.asset.assetNumber,
      unitNumber: leg.demoCase.asset.unitNumber,
      /**
       * The round trip is finished: it went out of Chennai and it is back.
       *
       * A property of the case, not of this leg — a return leg that has been
       * received closes the journey that the forward leg opened, and both of
       * them belong to it.
       */
      journeyComplete: !!leg.demoCase.grnAt,
      journeyStarted: !!leg.demoCase.firstDispatchedAt,
      caseStatus: leg.demoCase.status,
      /** The hero. Everything else on the row is context for it. */
      challanNumber: leg.challanNumber,
      challanDate: leg.challanDate,
      direction: leg.direction,
      legSequence: leg.legSequence,
      status: leg.status,
      instrument: leg.demoCase.asset.description1,
      serialNumber: leg.demoCase.asset.serialNumber,
      requestor: leg.demoCase.requestor.displayName,
      customer: leg.demoCase.customer?.name ?? null,
      from: leg.shipFromLocation?.name ?? leg.shipFromPartyName,
      to: leg.shipToAddress.name,
      toCity: leg.shipToAddress.city,
      ewayBillNumber: leg.ewayBillNumber,
      carrierCode: leg.carrierCode,
      awbNumber: leg.awbNumber,
      docketSentAt: leg.docketSentAt,
      dispatchedAt: leg.dispatchedAt,
      grnRecordedAt: leg.grnRecordedAt,
      /** A cancelled number stays allocated and its document stays as issued. */
      cancelledAt: leg.cancelledAt,
      movementValue: Number(leg.totalTaxable) > 0 ? leg.totalTaxable.toString() : null,
      /**
       * Whether the challan document itself is in this environment's store.
       *
       * The number is on the leg either way, and saying so is better than a
       * row that silently lists everything except the important one.
       */
      hasChallan: !!leg.documents[0],
      /** Everything that travelled, counting the challan, which always does. */
      paperCount: leg._count.attachments + (leg.documents[0] ? 1 : 0),
    }))
  }

  /**
   * The papers on one shipment, fetched when somebody opens its row.
   *
   * The list used to carry all of them on every row. See the comment on the
   * `_count` above: 40% of the response, for the one row in twenty that gets
   * opened.
   */
  @Get('dockets/:legId/papers')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async docketPapers(@Param('legId') legId: string) {
    const leg = await this.prisma.movementLeg.findUnique({
      where: { id: legId },
      select: {
        documents: {
          where: { documentTypeCode: 'DELIVERY_CHALLAN' },
          orderBy: { version: 'desc' },
          take: 1,
          select: { id: true, sha256: true, generatedAt: true, cancelledAt: true, version: true },
        },
        attachments: {
          where: { isDeleted: false },
          orderBy: { uploadedAt: 'asc' },
          select: {
            id: true,
            documentTypeCode: true,
            fileName: true,
            sizeBytes: true,
            uploadedAt: true,
            sha256: true,
            documentType: { select: { label: true } },
          },
        },
      },
    })
    if (!leg) throw new NotFoundError('That movement')

    const challan = leg.documents[0]
    return {
      challan: challan
        ? {
            documentId: challan.id,
            sha256: challan.sha256,
            generatedAt: challan.generatedAt,
            cancelledAt: challan.cancelledAt,
            version: challan.version,
          }
        : null,
      papers: leg.attachments.map((a) => ({
        id: a.id,
        documentTypeCode: a.documentTypeCode,
        label: a.documentType.label,
        fileName: a.fileName,
        sizeBytes: a.sizeBytes,
        uploadedAt: a.uploadedAt,
        sha256: a.sha256,
      })),
    }
  }

  /**
   * The papers for one or many dockets, in one file.
   *
   * The bulk operation an audit actually needs. Offering forty links and asking
   * somebody to click each one is not a way to hand over a shipment file, so
   * this streams a zip: one folder per challan, the papers inside it, and a
   * manifest naming every file with its hash so the bundle can be checked
   * against the system it came from.
   *
   * Reading them is recorded, one audit row per document, because who took
   * which paper away is exactly what an auditor asks next.
   */
  @Post('dockets/bundle')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async docketBundle(@Body() dto: DocketBundleDto, @User() actor: CurrentUser) {
    const legs = await this.prisma.movementLeg.findMany({
      where: { id: { in: dto.legIds } },
      include: {
        demoCase: { select: { caseRef: true } },
        // The challan is a stored snapshot, not an upload, which is exactly why
        // it went missing from a bundle built out of attachments.
        documents: {
          where: { documentTypeCode: { in: ['DELIVERY_CHALLAN', 'CARRIER_PICKUP_REQUEST'] } },
          orderBy: { version: 'desc' },
        },
        attachments: {
          where: { isDeleted: false },
          include: { documentType: { select: { label: true } } },
        },
      },
    })
    if (!legs.length) throw new NotFoundError('Those movements')

    const entries: { name: string; bytes: Buffer; at?: Date }[] = []
    /*
     * What is in the zip, for the person who opens it: which paper, for which
     * challan, filed when. The byte counts and hashes it carried were for a
     * checksum nobody outside the audit export runs, and read as noise
     * (27-Sep-2026); the audit workbook keeps them.
     */
    const manifest = [['Challan', 'Case', 'Direction', 'Document', 'File', 'Recorded'].join(',')]
    const csvRow = (cells: readonly string[]) =>
      cells.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(',')
    const opened: { id: string; fileName: string }[] = []

    for (const leg of legs) {
      const folder = safeEntryName(leg.challanNumber ?? leg.demoCase.caseRef)

      /**
       * The challan first, because it is the document the bundle is *for*.
       *
       * Rendered here from the same snapshot the print view reads, so what an
       * auditor opens out of the zip is byte-for-byte the challan DIMS shows on
       * screen — including the cancellation watermark, and including the rates
       * that stood on the day it was issued rather than today's.
       */
      const challan = leg.documents.find((d) => d.documentTypeCode === 'DELIVERY_CHALLAN')
      if (challan && (await this.storage.has(challan.blobPath))) {
        const snapshot = JSON.parse((await this.storage.get(challan.blobPath)).toString('utf8')) as ChallanSnapshot
        // A PDF, since 27-Sep-2026: the HTML is what the browser prints from, not a file anybody can open.
        const pdf = await renderChallanPdf(snapshot, {
          ...(challan.copyLabel ? { copyLabel: challan.copyLabel } : {}),
          cancelledAt: (challan.cancelledAt ?? leg.cancelledAt)?.toISOString() ?? null,
        })
        const name = `${folder} - Delivery challan.pdf`
        entries.push({ name, bytes: pdf, at: challan.generatedAt })
        manifest.push(
          csvRow([
            leg.challanNumber ?? '',
            leg.demoCase.caseRef,
            leg.direction,
            'Delivery challan',
            name,
            challan.generatedAt.toISOString(),
          ]),
        )
        await this.prisma.runInTransaction((tx) =>
          this.audit.record(tx, {
            entityType: 'GeneratedDocument',
            entityId: challan.id,
            action: 'DOCUMENT_OPENED',
            actor,
            detail: { movementLegId: leg.id, sha256: challan.sha256, via: 'docket bundle' },
          }),
        )
      }

      // The pickup request DIMS drew, when it did. A paper an auditor asks for
      // second, after the challan — so it comes second.
      const pickupForm = leg.documents.find((d) => d.documentTypeCode === 'CARRIER_PICKUP_REQUEST')
      if (pickupForm && (await this.storage.has(pickupForm.blobPath))) {
        const sheet = JSON.parse((await this.storage.get(pickupForm.blobPath)).toString('utf8')) as PickupSheet
        const pdf = await renderPickupSheetPdf(sheet)
        const name = `${folder} - Pickup request.pdf`
        entries.push({ name, bytes: pdf, at: pickupForm.generatedAt })
        manifest.push(
          csvRow([
            leg.challanNumber ?? '',
            leg.demoCase.caseRef,
            leg.direction,
            'Pickup request',
            name,
            pickupForm.generatedAt.toISOString(),
          ]),
        )
        await this.prisma.runInTransaction((tx) =>
          this.audit.record(tx, {
            entityType: 'GeneratedDocument',
            entityId: pickupForm.id,
            action: 'DOCUMENT_OPENED',
            actor,
            detail: { movementLegId: leg.id, sha256: pickupForm.sha256, via: 'docket bundle' },
          }),
        )
      }

      for (const paper of leg.attachments) {
        manifest.push(
          csvRow([
            leg.challanNumber ?? '',
            leg.demoCase.caseRef,
            leg.direction,
            paper.documentType.label,
            paper.fileName,
            paper.uploadedAt.toISOString(),
          ]),
        )

        // A row whose bytes are not in this environment is named in the
        // manifest and left out of the bundle, rather than failing the lot.
        if (!(await this.storage.has(paper.blobPath))) continue
        /**
         * Challan, then what the paper *is*, then its own name.
         *
         * Two papers on one movement are often two scans called image (1).png,
         * and a bundle where the waybill and the e-way bill are distinguishable
         * only by opening the manifest is a bundle somebody has to sort by hand.
         */
        entries.push({
          name: `${folder} - ${safeEntryName(paper.documentType.label)} - ${safeEntryName(paper.fileName)}`,
          bytes: await this.storage.get(paper.blobPath),
          at: paper.uploadedAt,
        })
        opened.push({ id: paper.id, fileName: paper.fileName })
      }
    }

    entries.push({ name: 'manifest.csv', bytes: Buffer.from(`${manifest.join('\n')}\n`, 'utf8') })
    const zip = buildZip(entries)

    await this.prisma.runInTransaction(async (tx) => {
      for (const paper of opened) {
        await this.audit.record(tx, {
          entityType: 'Attachment',
          entityId: paper.id,
          action: 'DOCUMENT_OPENED',
          actor,
          detail: { fileName: paper.fileName, via: 'docket bundle', challans: legs.length },
        })
      }
    })

    const stamp = new Date().toISOString().slice(0, 10)
    const what =
      legs.length === 1 ? safeEntryName(legs[0]!.challanNumber ?? 'docket') : `${legs.length}-shipments`
    return new StreamableFile(zip, {
      type: 'application/zip',
      disposition: `attachment; filename="dims-dockets-${what}-${stamp}.zip"`,
      length: zip.length,
    })
  }

  /**
   * Everything that moved in a window, as one file.
   *
   * The other bundle answers "give me this shipment". This answers "give me
   * March", which is the question an audit actually opens with — and it is a
   * different shape: a period has journeys in it, journeys have legs, and the
   * papers belong to the legs.
   *
   * The workbook has three sheets because there are two audits reading it.
   * External wants logistics — when it left, when it came back, how long it was
   * out of the warehouse, where it was taken, under which challan and which
   * e-way bill. Internal wants usage — which unit, to which customer, for what
   * purpose, asked for by whom, installed when, against which service call. The
   * third sheet is the evidence: every file with its hash.
   *
   * Judged on the dispatch date, not the challan date. A challan can be drawn in
   * one month and the truck leave in the next, and what an auditor means by
   * "March" is the goods moving.
   */
  @Post('dockets/export')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async auditExport(@Body() dto: AuditExportDto, @User() actor: CurrentUser) {
    const from = new Date(`${dto.from.slice(0, 10)}T00:00:00.000Z`)
    const to = new Date(`${dto.to.slice(0, 10)}T23:59:59.999Z`)
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new DomainError('BAD_WINDOW', 'Those are not two dates.')
    }
    if (from > to) {
      throw new DomainError('BAD_WINDOW', 'The window starts after it ends.')
    }

    /**
     * Whole journeys, not loose legs.
     *
     * A case with one leg in the window comes out entire — the forward challan,
     * the return challan and the GRN — because half a journey answers nothing.
     * That is the whole complaint about listing legs: the auditor wants the
     * round trip.
     */
    const cases = await this.prisma.demoCase.findMany({
      where: {
        legs: { some: { dispatchedAt: { gte: from, lte: to } } },
        ...(dto.completedOnly ? { grnAt: { not: null } } : {}),
      },
      orderBy: { caseRef: 'asc' },
      include: {
        category: { select: { name: true } },
        customer: { select: { name: true } },
        requestor: { select: { displayName: true } },
        asset: { select: { description1: true, serialNumber: true, assetNumber: true, unitNumber: true } },
        legs: {
          orderBy: { legSequence: 'asc' },
          include: {
            shipToAddress: { select: { name: true, city: true } },
            shipFromLocation: { select: { name: true } },
            documents: {
              where: { documentTypeCode: { in: ['DELIVERY_CHALLAN', 'CARRIER_PICKUP_REQUEST'] } },
              orderBy: { version: 'desc' },
            },
            attachments: {
              where: { isDeleted: false },
              include: { documentType: { select: { label: true } } },
            },
          },
        },
      },
    })

    const entries: { name: string; bytes: Buffer; at?: Date }[] = []
    const manifestCases: ManifestCase[] = []
    const opened: { entityType: string; id: string; what: string }[] = []

    for (const demoCase of cases) {
      const legs: ManifestLeg[] = []

      for (const leg of demoCase.legs) {
        const folder = safeEntryName(leg.challanNumber ?? `${demoCase.caseRef} leg ${leg.legSequence}`)
        const papers: ManifestPaper[] = []

        // The challan, rendered from its snapshot the same way the print view
        // reads it — so the file in the bundle is the challan, not a summary.
        const challan = leg.documents.find((d) => d.documentTypeCode === 'DELIVERY_CHALLAN')
        if (challan && (await this.storage.has(challan.blobPath))) {
          const snapshot = JSON.parse((await this.storage.get(challan.blobPath)).toString('utf8')) as ChallanSnapshot
          const pdf = await renderChallanPdf(snapshot, {
            ...(challan.copyLabel ? { copyLabel: challan.copyLabel } : {}),
            cancelledAt: (challan.cancelledAt ?? leg.cancelledAt)?.toISOString() ?? null,
          })
          const name = `${demoCase.caseRef}/${folder} - Delivery challan.pdf`
          entries.push({ name, bytes: pdf, at: challan.generatedAt })
          papers.push({
            label: leg.direction === 'RETURN' ? 'Return delivery challan' : 'Delivery challan',
            fileName: name,
            sizeBytes: pdf.length,
            sha256: challan.sha256,
            uploadedAt: challan.generatedAt,
            generated: true,
          })
          opened.push({ entityType: 'GeneratedDocument', id: challan.id, what: leg.challanNumber ?? demoCase.caseRef })
        }

        const pickupForm = leg.documents.find((d) => d.documentTypeCode === 'CARRIER_PICKUP_REQUEST')
        if (pickupForm && (await this.storage.has(pickupForm.blobPath))) {
          const sheet = JSON.parse((await this.storage.get(pickupForm.blobPath)).toString('utf8')) as PickupSheet
          const pdf = await renderPickupSheetPdf(sheet)
          const name = `${demoCase.caseRef}/${folder} - Pickup request.pdf`
          entries.push({ name, bytes: pdf, at: pickupForm.generatedAt })
          papers.push({
            label: 'Pickup request',
            fileName: name,
            sizeBytes: pdf.length,
            sha256: pickupForm.sha256,
            uploadedAt: pickupForm.generatedAt,
            generated: true,
          })
          opened.push({ entityType: 'GeneratedDocument', id: pickupForm.id, what: `${leg.challanNumber} pickup request` })
        }

        for (const paper of leg.attachments) {
          const name = `${demoCase.caseRef}/${folder} - ${safeEntryName(paper.documentType.label)} - ${safeEntryName(paper.fileName)}`
          papers.push({
            label: paper.documentType.label,
            fileName: name,
            sizeBytes: paper.sizeBytes,
            sha256: paper.sha256,
            uploadedAt: paper.uploadedAt,
            generated: false,
          })
          // Named in the manifest either way; only bundled if the bytes are here.
          if (!(await this.storage.has(paper.blobPath))) continue
          entries.push({ name, bytes: await this.storage.get(paper.blobPath), at: paper.uploadedAt })
          opened.push({ entityType: 'Attachment', id: paper.id, what: paper.fileName })
        }

        legs.push({
          legId: leg.id,
          challanNumber: leg.challanNumber,
          challanDate: leg.challanDate,
          direction: leg.direction as 'FORWARD' | 'RETURN',
          legSequence: leg.legSequence,
          status: leg.status,
          // An onward leg has no origin location — it comes from whoever was
          // holding it, whose name the leg carries.
          from: leg.shipFromLocation?.name ?? leg.shipFromPartyName ?? 'the previous holder',
          to: leg.shipToAddress.name,
          toCity: leg.shipToAddress.city,
          carrierCode: leg.carrierCode,
          awbNumber: leg.awbNumber,
          ewayBillNumber: leg.ewayBillNumber,
          movementValue: Number(leg.totalTaxable) > 0 ? leg.totalTaxable.toString() : null,
          dispatchedAt: leg.dispatchedAt,
          deliveredAt: leg.deliveredAt,
          installedAt: leg.installedAt,
          deInstalledAt: leg.deInstalledAt,
          releasedAt: leg.releasedAt,
          grnRecordedAt: leg.grnRecordedAt,
          cancelledAt: leg.cancelledAt,
          serviceCaseNumber: leg.serviceCaseNumber,
          papers,
        })
      }

      manifestCases.push({
        caseRef: demoCase.caseRef,
        caseStatus: demoCase.status,
        instrument: demoCase.asset.description1,
        serialNumber: demoCase.asset.serialNumber,
        assetNumber: demoCase.asset.assetNumber,
        unitNumber: demoCase.asset.unitNumber,
        customer: demoCase.customer?.name ?? null,
        requestor: demoCase.requestor.displayName,
        division: demoCase.division,
        purpose: demoCase.category.name,
        firstDispatchedAt: demoCase.firstDispatchedAt,
        grnAt: demoCase.grnAt,
        statutoryLimitDays: demoCase.statutoryLimitDays,
        legs,
      })
    }

    const runAt = new Date()
    const tables = auditManifest(manifestCases, runAt)

    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'Acme DIMS'
    workbook.created = runAt

    /**
     * A cover sheet, because a spreadsheet with no provenance is a spreadsheet
     * somebody can argue with. What was asked for, when it was run, and by whom.
     */
    const cover = workbook.addWorksheet('About this export')
    cover.addRows([
      ['Acme DIMS — movement audit export'],
      [],
      ['Window from', dto.from.slice(0, 10)],
      ['Window to', dto.to.slice(0, 10)],
      ['Judged on', 'The date each movement was dispatched'],
      ['Scope', dto.completedOnly ? 'Journeys that are out of Chennai and back' : 'Every journey that moved in the window'],
      ['Journeys', manifestCases.length],
      ['Movements', tables.logistics.length],
      ['Documents in this file', entries.length],
      [],
      ['Run at', runAt.toISOString()],
      ['Run by', `${actor.displayName} (${actor.email})`],
      [],
      ['Logistics', 'One row per movement: when it left, when it arrived, how long it was out.'],
      ['Instruments', 'One row per journey: which unit, whose, what for, installed when.'],
      ['Documents', 'Every file in this zip, with its SHA-256 as DIMS holds it.'],
    ])
    cover.getColumn(1).width = 26
    cover.getColumn(2).width = 72
    cover.getRow(1).font = { bold: true, size: 13 }

    const sheet = (name: string, headers: readonly string[], rows: readonly (string | number)[][]) => {
      const ws = workbook.addWorksheet(name)
      ws.addRow([...headers]).font = { bold: true }
      for (const row of rows) ws.addRow([...row])
      ws.views = [{ state: 'frozen', ySplit: 1 }]
      headers.forEach((h, i) => {
        const longest = rows.reduce((n, r) => Math.max(n, String(r[i] ?? '').length), h.length)
        ws.getColumn(i + 1).width = Math.min(46, Math.max(12, longest + 2))
      })
      if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } }
      return ws
    }

    sheet('Logistics', LOGISTICS_HEADERS, tables.logistics)
    sheet('Instruments', INSTRUMENT_HEADERS, tables.instruments)
    sheet('Documents', DOCUMENT_HEADERS, tables.documents)

    entries.push({
      name: 'manifest.xlsx',
      bytes: Buffer.from(await workbook.xlsx.writeBuffer()),
      at: runAt,
    })

    await this.prisma.runInTransaction(async (tx) => {
      for (const item of opened) {
        await this.audit.record(tx, {
          entityType: item.entityType,
          entityId: item.id,
          action: 'DOCUMENT_OPENED',
          actor,
          detail: { what: item.what, via: 'audit export', from: dto.from.slice(0, 10), to: dto.to.slice(0, 10) },
        })
      }
    })

    const zip = buildZip(entries)
    return new StreamableFile(zip, {
      type: 'application/zip',
      disposition: `attachment; filename="dims-audit-${dto.from.slice(0, 10)}-to-${dto.to.slice(0, 10)}.zip"`,
      length: zip.length,
    })
  }

  /**
   * The document itself.
   *
   * Until this existed the front end could list what had been attached but
   * nobody could open it, which made the whole document gate a checkbox with
   * extra steps. Reading one is recorded: who opened which paper is exactly
   * the question an auditor asks about a decision.
   */
  @Get('attachments/:id/file')
  @OwnerOr({ subject: 'attachment' })
  async attachment(@Param('id') id: string, @User() actor: CurrentUser) {
    const attachment = await this.prisma.attachment.findUnique({
      where: { id },
      include: { documentType: { select: { label: true } } },
    })
    if (!attachment || attachment.isDeleted) throw new NotFoundError('That document')

    if (!(await this.storage.has(attachment.blobPath))) {
      /*
       * The row is real and the file is not. Say so, rather than failing.
       *
       * Not a `NotFoundError`, which appends "could not be found" to whatever
       * it is given and so wants a noun phrase. It was handed a whole sentence,
       * and every reader of a missing paper got "…does not hold it could not be
       * found." — two sentences run together at the seam.
       */
      throw new DomainError(
        'NOT_FOUND',
        `${attachment.fileName} is not in this environment's document store. It was uploaded to a store ` +
          'this environment no longer reads, and the file did not come across.',
        { attachmentId: id },
      )
    }

    const bytes = await this.storage.get(attachment.blobPath)

    await this.prisma.runInTransaction((tx) =>
      this.audit.record(tx, {
        entityType: 'Attachment',
        entityId: id,
        action: 'DOCUMENT_OPENED',
        actor,
        detail: { fileName: attachment.fileName, documentTypeCode: attachment.documentTypeCode },
      }),
    )

    // Inline, because the point is to read it without a round trip through the
    // downloads folder. The file name is quoted and comes from a stored row.
    return new StreamableFile(bytes, {
      type: attachment.contentType,
      disposition: contentDisposition('inline', attachment.fileName),
      length: attachment.sizeBytes,
    })
  }

  /**
   * Draws the return challan from the RET series — paper only. Usually fires
   * itself when the return is raised or the last paper lands; this door
   * remains for re-attempting a blocked one by hand.
   */
  @Post('legs/:id/return-challan')
  @Roles('SALES_ADMIN')
  generateReturnChallan(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.cases.generateReturnChallan(id, actor)
  }

  /**
   * A requestor's post-dispatch change of mind. Nothing moves until Sales
   * Admin resolves it — release it where it stands, or bring it back now.
   */
  @Post('legs/:id/cancellation-request')
  requestCancellation(@Param('id') id: string, @Body() dto: ReleaseDto, @User() actor: CurrentUser) {
    return this.cases.requestCancellation(id, dto.note, actor)
  }

  /**
   * Cancels a leg and keeps its challan as a cancelled record.
   *
   * The number is never released — a gap in a statutory series is what a GST
   * officer asks about — and the stored document is marked rather than
   * rewritten, so the bytes carry the rates that stood on the day it was drawn.
   */
  @Post('legs/:id/cancel')
  @Roles('SALES_ADMIN')
  cancelLeg(@Param('id') id: string, @Body() dto: CancelLegDto, @User() actor: CurrentUser) {
    return this.cases.cancelLeg(
      id,
      { reasonCode: dto.reasonCode, note: dto.note, externalCancellationsDone: dto.externalCancellationsDone },
      actor,
    )
  }

  /**
   * The challan as it was issued.
   *
   * Written once when the number was drawn and never rewritten, so this is the
   * document as it stood — including a rate that has since changed in the
   * master, and including a challan that was later cancelled. Reading one is
   * audited, like any other document.
   */
  @Get('legs/:id/challan-document')
  @OwnerOr({ subject: 'leg' })
  async challanDocument(@Param('id') id: string, @User() actor: CurrentUser) {
    const document = await this.prisma.generatedDocument.findFirst({
      where: { movementLegId: id, documentTypeCode: 'DELIVERY_CHALLAN' },
      orderBy: { version: 'desc' },
    })
    if (!document) throw new NotFoundError('A challan document for that leg')

    if (!(await this.storage.has(document.blobPath))) {
      throw new NotFoundError(
        `The stored challan for that leg. It was generated in another environment, and this one's document store does not hold it`,
      )
    }

    const bytes = await this.storage.get(document.blobPath)

    await this.prisma.runInTransaction((tx) =>
      this.audit.record(tx, {
        entityType: 'GeneratedDocument',
        entityId: document.id,
        action: 'DOCUMENT_OPENED',
        actor,
        detail: { movementLegId: id, sha256: document.sha256, cancelled: !!document.cancelledAt },
      }),
    )

    return new StreamableFile(bytes, {
      type: document.contentType,
      disposition: `inline; filename="challan-${id}.json"`,
      length: document.sizeBytes,
    })
  }

  /**
   * The challan, printable — rendered from the stored snapshot and nothing
   * else, so a two-year-old challan prints with the rates that stood that
   * day, and a cancelled one prints exactly as issued under a watermark.
   */
  @Get('legs/:id/challan.html')
  @OwnerOr({ subject: 'leg' })
  @Header('Content-Type', 'text/html; charset=utf-8')
  async challanPrintable(@Param('id') id: string, @User() actor: CurrentUser) {
    const { snapshot, options } = await this.challanOf(id, actor, 'print')
    return renderChallanHtml(snapshot, options)
  }

  /**
   * The same challan as a PDF -- the file that leaves DIMS, attached to a mail
   * or handed to an auditor, where the HTML is what prints from the browser
   * (27-Sep-2026: "after download, PDF is not opening as it is in .htm format").
   * Inline to read, `?download=1` to save.
   */
  @Get('legs/:id/challan.pdf')
  @OwnerOr({ subject: 'leg' })
  async challanPdf(
    @Param('id') id: string,
    @User() actor: CurrentUser,
    @Query('download') download?: string,
  ): Promise<StreamableFile> {
    const { snapshot, options } = await this.challanOf(id, actor, 'pdf')
    const pdf = await renderChallanPdf(snapshot, options)
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: contentDisposition(
        download ? 'attachment' : 'inline',
        `${safeEntryName(snapshot.challanNumber)} - Delivery challan.pdf`,
      ),
      length: pdf.length,
    })
  }

  /** The stored challan, read for either rendering, and the opening recorded. */
  private async challanOf(
    id: string,
    actor: CurrentUser,
    rendering: 'print' | 'pdf',
  ): Promise<{ snapshot: ChallanSnapshot; options: { copyLabel?: string; cancelledAt: string | null } }> {
    const [document, leg] = await Promise.all([
      this.prisma.generatedDocument.findFirst({
        where: { movementLegId: id, documentTypeCode: 'DELIVERY_CHALLAN' },
        orderBy: { version: 'desc' },
      }),
      this.prisma.movementLeg.findUnique({ where: { id }, select: { cancelledAt: true } }),
    ])
    if (!document) throw new NotFoundError('A challan document for that leg')
    if (!(await this.storage.has(document.blobPath))) {
      throw new NotFoundError(
        `The stored challan for that leg. It was generated in another environment, and this one's document store does not hold it`,
      )
    }

    const snapshot = JSON.parse((await this.storage.get(document.blobPath)).toString('utf8')) as ChallanSnapshot
    await this.prisma.runInTransaction((tx) =>
      this.audit.record(tx, {
        entityType: 'GeneratedDocument',
        entityId: document.id,
        action: 'DOCUMENT_OPENED',
        actor,
        detail: { movementLegId: id, sha256: document.sha256, cancelled: !!document.cancelledAt, rendering },
      }),
    )

    return {
      snapshot,
      options: {
        ...(document.copyLabel ? { copyLabel: document.copyLabel } : {}),
        cancelledAt: (document.cancelledAt ?? leg?.cancelledAt)?.toISOString() ?? null,
      },
    }
  }

  /** The carrier pickup request sheet, printable, from its stored snapshot. */
  /**
   * The pickup request, to open or to save.
   *
   * `?download=1` sends it as a file rather than as a page, because this is
   * the one sheet whose whole purpose is to leave DIMS: somebody attaches it
   * to a mail asking the carrier for a booking token. Opening it in a tab and
   * leaving them to find the browser's own save was a step nobody found.
   */
  @Get('legs/:id/pickup-request.html')
  @OwnerOr({ subject: 'leg' })
  @Header('Content-Type', 'text/html; charset=utf-8')
  async pickupSheetPrintable(
    @Param('id') id: string,
    @User() actor: CurrentUser,
    @Query('download') download?: string,
  ): Promise<string | StreamableFile> {
    const sheet = await this.pickupSheetOf(id, actor, 'print')
    const html = renderPickupSheetHtml(sheet)
    if (!download) return html
    return new StreamableFile(Buffer.from(html, 'utf8'), {
      type: 'text/html; charset=utf-8',
      disposition: contentDisposition('attachment', `pickup-request-${sheet.challanNumber}.html`),
    })
  }

  /** The pickup request as a PDF: the paper that goes to the carrier by mail. Inline to read, `?download=1` to save. */
  @Get('legs/:id/pickup-request.pdf')
  @OwnerOr({ subject: 'leg' })
  async pickupSheetPdf(
    @Param('id') id: string,
    @User() actor: CurrentUser,
    @Query('download') download?: string,
  ): Promise<StreamableFile> {
    const sheet = await this.pickupSheetOf(id, actor, 'pdf')
    const pdf = await renderPickupSheetPdf(sheet)
    return new StreamableFile(pdf, {
      type: 'application/pdf',
      disposition: contentDisposition(
        download ? 'attachment' : 'inline',
        `${safeEntryName(sheet.challanNumber)} - Pickup request.pdf`,
      ),
      length: pdf.length,
    })
  }

  /**
   * The stored pickup sheet, for either rendering, and the opening recorded.
   *
   * Opening a document of record is an event. The challan printable has
   * recorded it since it was written; the sheets did not, and they had no
   * `@User()` either — so a paper naming a customer, an address and a price
   * could be printed by anybody signed in, and afterwards nobody could say who.
   * Both halves of that are fixed here: the guard decides whether it may be
   * opened, and this says that it was.
   */
  private async pickupSheetOf(id: string, actor: CurrentUser, rendering: 'print' | 'pdf'): Promise<PickupSheet> {
    const document = await this.prisma.generatedDocument.findFirst({
      where: { movementLegId: id, documentTypeCode: 'CARRIER_PICKUP_REQUEST', contentType: 'application/json' },
      orderBy: { generatedAt: 'desc' },
    })
    if (!document || !(await this.storage.has(document.blobPath))) {
      throw new NotFoundError('A pickup request sheet for that leg')
    }
    const sheet = JSON.parse((await this.storage.get(document.blobPath)).toString('utf8')) as PickupSheet
    await this.prisma.runInTransaction((tx) =>
      this.audit.record(tx, {
        entityType: 'GeneratedDocument',
        entityId: document.id,
        action: 'DOCUMENT_OPENED',
        actor,
        detail: { movementLegId: id, sha256: document.sha256, rendering },
      }),
    )
    return sheet
  }

  /**
   * The pickup request as the body of a mail, to paste into one.
   *
   * The request goes to the carrier by mail, and a page that only printed had
   * to be retyped into one — Jorja's note from UAT. The same stored snapshot
   * as the printable, so the two cannot disagree; opened, and recorded as
   * opened, like the printable.
   */
  @Get('legs/:id/pickup-request/mail')
  @Roles('SALES_ADMIN')
  async pickupRequestMail(@Param('id') id: string, @User() actor: CurrentUser) {
    const document = await this.prisma.generatedDocument.findFirst({
      where: { movementLegId: id, documentTypeCode: 'CARRIER_PICKUP_REQUEST', contentType: 'application/json' },
      orderBy: { generatedAt: 'desc' },
    })
    if (!document || !(await this.storage.has(document.blobPath))) {
      throw new NotFoundError('A pickup request for that leg')
    }
    const sheet = JSON.parse((await this.storage.get(document.blobPath)).toString('utf8')) as PickupSheet
    await this.prisma.runInTransaction((tx) =>
      this.audit.record(tx, {
        entityType: 'GeneratedDocument',
        entityId: document.id,
        action: 'DOCUMENT_OPENED',
        actor,
        detail: { movementLegId: id, sha256: document.sha256, rendering: 'mail' },
      }),
    )
    return composePickupMail(sheet, actor.displayName)
  }

  /** The e-way bill request sheet, printable — only exists over the threshold. */
  @Get('legs/:id/ewb-request.html')
  @OwnerOr({ subject: 'leg' })
  @Header('Content-Type', 'text/html; charset=utf-8')
  async ewbSheetPrintable(@Param('id') id: string, @User() actor: CurrentUser) {
    const document = await this.prisma.generatedDocument.findFirst({
      where: { movementLegId: id, documentTypeCode: 'EWB_REQUEST' },
      orderBy: { generatedAt: 'desc' },
    })
    if (!document || !(await this.storage.has(document.blobPath))) {
      throw new NotFoundError('An e-way bill sheet for that leg — the movement may be under the threshold')
    }
    const sheet = JSON.parse((await this.storage.get(document.blobPath)).toString('utf8')) as EwbSheet

    /**
     * Opening a document of record is an event.
     *
     * The challan printable has recorded it since it was written; these three
     * did not, and they had no `@User()` either — so a paper naming a customer,
     * an address and a price could be printed by anybody signed in, and
     * afterwards nobody could say who. Both halves of that are fixed here: the
     * guard decides whether it may be opened, and this says that it was.
     */
    await this.prisma.runInTransaction((tx) =>
      this.audit.record(tx, {
        entityType: 'GeneratedDocument',
        entityId: document.id,
        action: 'DOCUMENT_OPENED',
        actor,
        detail: { movementLegId: id, sha256: document.sha256, rendering: 'print' },
      }),
    )
    return renderEwbSheetHtml(sheet)
  }

  /**
   * The docket: one printable cover holding everything the box travels with.
   * Assembled live from the leg — the pieces themselves stay immutable.
   */
  @Get('legs/:id/docket.html')
  @OwnerOr({ subject: 'leg' })
  @Header('Content-Type', 'text/html; charset=utf-8')
  async docketPrintable(@Param('id') id: string) {
    const leg = await this.prisma.movementLeg.findUnique({
      where: { id },
      include: {
        demoCase: {
          select: {
            caseRef: true,
            asset: { select: { description1: true, serialNumber: true } },
            // Papers arriving from outside DIMS live against whichever leg of
            // the case was current when they came in.
            legs: {
              select: {
                attachments: {
                  where: { isDeleted: false, documentTypeCode: { in: ['WAYBILL_SLIP', ...EWAY_PAPERS] } },
                  select: { id: true, fileName: true, documentTypeCode: true },
                },
              },
            },
          },
        },
        shipToAddress: { select: { name: true, city: true } },
        // The sheets the system used to draw itself. Only old legs have them.
        documents: {
          where: { documentTypeCode: { in: ['CARRIER_PICKUP_REQUEST', 'EWB_REQUEST'] } },
          select: { documentTypeCode: true },
        },
      },
    })
    if (!leg?.challanNumber) throw new NotFoundError('A challan for that leg')

    const uploaded = leg.demoCase.legs.flatMap((l) => l.attachments)
    const drewSheet = (code: string) => leg.documents.some((d) => d.documentTypeCode === code)

    /**
     * The link is escaped as an attribute and checked for its scheme.
     *
     * This copy of `esc` was the only one of four that left out the double
     * quote, and `href` went in with no escaping at all — so a value carrying
     * one would have closed the attribute and a `javascript:` URL would have
     * been a link that ran. Every value here is written by DIMS today, which
     * is why it has never mattered; it stops being true the first time a
     * customer's own name reaches this page.
     */
    const row = (label: string, value: string, href?: string) =>
      `<tr><td class="l">${esc(label)}</td><td>${
        href ? `<a href="${safeHref(href)}">${esc(value)} ↗</a>` : esc(value)
      }</td></tr>`

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Docket ${esc(leg.challanNumber)}</title>
<style>
  body { font: 14px/1.55 'Segoe UI', Arial, sans-serif; color: #16211C; padding: 28px; }
  .sheet { max-width: 640px; margin: 0 auto; }
  h1 { font-size: 17px; border-bottom: 2px solid #16211C; padding-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 14px; }
  td { padding: 8px 6px; border-bottom: 1px solid #DFE6E2; }
  td.l { width: 190px; color: #5B6A63; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
  a { color: #1E6B45; font-weight: 700; text-decoration: none; }
  .note { font-size: 12px; color: #5B6A63; margin-top: 16px; line-height: 1.6; }
</style></head><body><div class="sheet">
  <h1>Docket — ${esc(leg.challanNumber)}</h1>
  <table>
    ${row('Case', leg.demoCase.caseRef)}
    ${row('Consignment', `${leg.demoCase.asset.description1}${leg.demoCase.asset.serialNumber ? ` (${leg.demoCase.asset.serialNumber})` : ''}`)}
    ${row('Going to', `${leg.shipToAddress.name}, ${leg.shipToAddress.city}`)}
    ${row('Delivery challan', leg.challanNumber, `/api/legs/${leg.id}/challan.html`)}
    ${leg.ewayBillNumber ? row('E-way bill', leg.ewayBillNumber) : ''}
    ${leg.awbNumber ? row(`${leg.carrierCode ?? 'Carrier'} waybill`, leg.awbNumber) : ''}
    ${uploaded
      .map((a) =>
        row(
          a.documentTypeCode === 'WAYBILL_SLIP' ? 'Waybill slip' : 'E-way bill copy',
          a.fileName,
          `/api/attachments/${a.id}/file`,
        ),
      )
      .join('')}
    ${drewSheet('CARRIER_PICKUP_REQUEST') ? row('Pickup request', 'print the sheet', `/api/legs/${leg.id}/pickup-request.html`) : ''}
    ${!leg.ewayBillNumber && drewSheet('EWB_REQUEST') ? row('E-way bill', 'number pending — sheet attached', `/api/legs/${leg.id}/ewb-request.html`) : ''}
  </table>
  <p class="note">Print the challan and hand it over with the box — it travels. The rest is the pickup request DIMS
  drew and what came back from outside: the waybill slip from the carrier, the e-way bill from the portal. Nothing
  is listed that is not actually attached.</p>
</div></body></html>`
  }

  /**
   * Writes the instrument off and closes the case without a return.
   *
   * A case closed this way is deliberately distinguishable from one closed by a
   * GRN: the statutory clock is left where it stopped being relevant, and the
   * reason says the instrument never came back.
   */
  @Post('cases/:id/write-off')
  @Roles('SALES_ADMIN')
  writeOff(@Param('id') id: string, @Body() dto: WriteOffDto, @User() actor: CurrentUser) {
    return this.cases.writeOffAsset(
      id,
      { reasonCode: dto.reasonCode, note: dto.note, financeNotified: dto.financeNotified },
      actor,
    )
  }

  /** Closes the case, once it is back and the closure evidence is complete. */
  @Post('cases/:id/close')
  @Roles('SALES_ADMIN')
  closeCase(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.cases.closeCase(id, actor)
  }
}

@Module({
  // InventoryModule for ReservationService: cancelling a leg frees the unit,
  // and "free the unit" already has one implementation worth reusing.
  imports: [NumberingModule, InventoryModule],
  controllers: [CasesController, ExtensionsController],
  providers: [CasesService, ExtensionsService],
  exports: [CasesService, ExtensionsService],
})
export class CasesModule {}
