/**
 * The three things that make the system inspectable rather than merely usable:
 * the audit trail, the operational settings, and the ageing view.
 *
 * The audit trail is append-only in the database — a trigger refuses UPDATE and
 * DELETE on AuditEvent (AP-5) — so this only ever reads. It is deliberately
 * readable by anyone who can sign in: a trail only a few people can see is not
 * a control, it is a rumour.
 *
 * Settings are business rules held as data (AP-2). Changing one here is
 * audited like any other mutation, which is the point — "who paused requests
 * and when" is a question that gets asked.
 */

import { Body, Controller, Delete, Get, Module, Param, Patch, Post, Query } from '@nestjs/common'
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator'
import { Type } from 'class-transformer'
import { OriginService } from '../infrastructure/origin.service'
import { PrismaService } from '../infrastructure/prisma.service'
import { DEFAULT_HIDDEN_SCREENS, SettingsService } from '../infrastructure/settings.service'
import { DirectoryService } from '../infrastructure/directory.service'
import { custodyOf, masterOrderBy } from '../domain/master-sort'
import { wordForCategory } from '../domain/demo-inventory-sheet'
import { readUnitNumber, unitNumberWord } from '../domain/unit-label'
import { MasterUnitsService } from './master-units.service'
import { Roles, User, type CurrentUser } from '../common/identity'
import { DomainError, NotFoundError } from '../common/domain-error'
import { effectivePlan, returnPromise } from '../domain/promise'
import { extendedTo } from '../domain/extension'
import { caseClock, legClock } from '../domain/clocks'
import { stateNameFor } from '../domain/tax'
import { expandSearchTerms } from '../domain/customer-search'
import { hasNotMovedYet } from '../domain/standing'
import { countRegister, standingOf } from '../domain/register'
import { isOnwardLeg } from '../domain/direction'
import { positionOf } from '../cases/case-views'
import { attentionFlags, worstSeverity, type AttentionFlag } from '../domain/attention'
import { UsersController } from './users.controller'
import { actionsForLeg } from '../domain/leg-actions'
import {
  HEADLINES,
  STAGES,
  headline,
  itemUtilization,
  spread,
  stageSpans,
  stuckAt,
  type CaseTimeline,
} from '../domain/stage-times'
import {
  liveLegOf,
  OPEN_ONWARD_STATUSES,
  openLegOf,
  TERMINAL_LEG_STATUSES,
  type LegStatus,
} from '../domain/leg-state-machine'
import { unitLabel } from '../domain/unit-label'

/**
 * Only these can be changed through the API, and each is named. A settings
 * screen that can write any key is a way to break the system by typo.
 */
const WRITABLE_SETTINGS: Record<string, { label: string; kind: 'boolean' | 'number' | 'text' }> = {
  REQUESTS_FROZEN: { label: 'Pause new requests', kind: 'boolean' },
  REQUESTS_FROZEN_UNTIL: { label: 'Paused until', kind: 'text' },
  RESERVATION_HOLD_HOURS: { label: 'How long a reservation is held', kind: 'number' },
  EWAY_BILL_THRESHOLD: { label: 'E-way bill threshold', kind: 'number' },
  DEFAULT_GST_RATE: { label: 'Default GST rate', kind: 'number' },
  RETURN_BUFFER_DAYS: { label: 'Return buffer before the statutory wall', kind: 'number' },
  AUTO_RETURN_LEAD_DAYS: { label: 'Auto-return lead time', kind: 'number' },
  BLOCK_BOOKING_PAST_STATUTORY: { label: 'Block booking past the statutory limit', kind: 'boolean' },
  HIDDEN_SCREENS: { label: 'Screens kept out of the sidebar', kind: 'text' },
  APPROVAL_CHAIN: { label: 'Approval by the business matrix', kind: 'boolean' },
}

/**
 * What may be corrected on one unit.
 *
 * Absent means "leave it": a form that sends only what the person touched
 * cannot clear something by not mentioning it. An empty string means "clear
 * it", and only the fields that are allowed to be empty accept one.
 */
class EditUnitDto {
  /** Files the unit under another catalogue number DIMS already carries. */
  @IsOptional() @IsString() @MaxLength(40) catalogueNumber?: string
  @IsOptional() @IsIn(['Instrument', 'Accessories', 'Software']) category?: string
  @IsOptional() @IsIn(['LSG', 'CDG', '']) division?: string
  @IsOptional() @IsString() @MaxLength(60) serialNumber?: string
  @IsOptional() @IsString() @MaxLength(120) description?: string
  @IsOptional() @IsNumber() @Min(0) netBookValue?: number
  @IsOptional() @IsNumber() @Min(0) movementValue?: number | null
}

/** A catalogue number DIMS does not carry yet, made with the unit that is its first. */
class NewProductDto {
  @IsString() @MinLength(1) @MaxLength(40) catalogueNumber!: string
  @IsString() @MinLength(1) @MaxLength(120) description!: string
  @IsOptional()
  @IsString()
  @Matches(/^(\d{4}(\d{2})?(\d{2})?)?$/, { message: 'An HSN code is 4, 6 or 8 digits.' })
  hsnCode?: string
  @IsOptional() @IsNumber() @Min(0) @Max(28) gstRate?: number | null
  @IsOptional() @IsNumber() @Min(0) @Max(100) cessRate?: number | null
  @IsOptional() @IsBoolean() requiresInstallation?: boolean | null
}

/**
 * A unit DIMS did not have. Of a catalogue number it carries (`productId`), or
 * of a new one (`newProduct`) -- exactly one, which the service insists on.
 */
class AddUnitDto {
  @IsOptional() @IsUUID() productId?: string
  @IsOptional() @ValidateNested() @Type(() => NewProductDto) newProduct?: NewProductDto
  @IsOptional() @IsString() @MaxLength(60) serialNumber?: string
  @IsOptional() @IsString() @MaxLength(120) description?: string
  @IsOptional() @IsIn(['Instrument', 'Accessories', 'Software']) category?: string
  @IsOptional() @IsIn(['LSG', 'CDG', '']) division?: string
  @IsOptional() @IsNumber() @Min(0) netBookValue?: number
  @IsOptional() @IsNumber() @Min(0) movementValue?: number | null
  @IsOptional() @IsUUID() locationId?: string
}

class RetireUnitDto {
  @IsString() @MinLength(3) @MaxLength(300) reason!: string
}

/**
 * What may be corrected on one catalogue number, which is every unit of it.
 *
 * The rates live here rather than on the unit because that is where the tax is
 * decided: an HSN is a property of the thing, not of the copy of it standing
 * in the warehouse. The screen says so before it saves.
 */
class EditProductDto {
  /** A respelling, which every unit of it follows. */
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) catalogueNumber?: string
  @IsOptional() @IsString() @MaxLength(120) description?: string
  /** HSN codes are 4, 6 or 8 digits. Anything else is a typo. */
  @IsOptional()
  @IsString()
  @Matches(/^(\d{4}(\d{2})?(\d{2})?)?$/, { message: 'An HSN code is 4, 6 or 8 digits.' })
  hsnCode?: string
  @IsOptional() @IsNumber() @Min(0) @Max(28) gstRate?: number | null
  @IsOptional() @IsNumber() @Min(0) @Max(100) cessRate?: number | null
  @IsOptional() @IsBoolean() requiresInstallation?: boolean | null
}

class ChangeSettingDto {
  @IsString() @IsIn(Object.keys(WRITABLE_SETTINGS)) key!: string
  @IsString() @MaxLength(120) value!: string
}

/**
 * Master data, the audit log, settings, and every board the desk works from.
 *
 * The class-level @Roles is the whole of SEC-2. There was none, and `@Roles`
 * resolves with `getAllAndOverride([handler, class])` — so a handler that
 * named no roles was open to every signed-in account. Four handlers named
 * theirs; the other eight did not, which put the customer master, the audit
 * log, the ageing board, the chase board and every instrument's whereabouts in
 * front of sixty people.
 *
 * A handler that needs a *wider* audience than this says so itself, and
 * because the handler overrides rather than adds, each of those repeats the
 * desk roles alongside the ones it is widening to. That repetition is the
 * price of the override rule and it is worth paying: a reader can see the
 * whole audience for a route on the route.
 */
/**
 * A composed mail, as the mailbox may show it.
 *
 * The approval request carries two one-time links, and each is the whole of
 * the credential: whoever holds one can decide as the approver it names. The
 * mailbox is for reading what DIMS composes, which the words are enough for,
 * so the token in each link is shown as an ellipsis.
 */
export function withoutLinkTokens(body: string): string {
  return body.replace(/([?&]token=)[^&\s)\]]+/g, '$1…')
}

@Controller('admin')
@Roles('SALES_ADMIN', 'SYS_ADMIN')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly origin: OriginService,
    private readonly units: MasterUnitsService,
  ) {}

  /**
   * The masters, whole, a page at a time.
   *
   * The master-data screen showed a file-drop and a history of imports, which
   * is everything about the data except the data. Somebody comes here to
   * answer "is the D-100 on the list", "what HSN does it carry", "do we have
   * this customer" -- and none of that could be seen at all.
   *
   * Every column here is one the business supplied rather than one DIMS
   * decided. Two of the datasets can be corrected from the screen as well --
   * see `editUnit` below for which, and why those two and not the others.
   */
  /**
   * A master table, a page at a time.
   *
   * Sorting is here rather than in the browser because the paging is: fifty
   * rows out of several hundred, so ordering the fifty that arrived would put
   * the right order on the wrong rows — which is worse than no sorting,
   * because it looks like it worked. `domain/master-sort.ts` holds which
   * columns may be named.
   */
  @Get('master/:dataset')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async master(
    @Param('dataset') dataset: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('lens') lens?: string,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('standing') standing?: string,
  ) {
    const size = 50
    const at = Math.max(0, Number(page ?? 0) || 0)
    const needle = (q ?? '').trim()
    const orderBy = masterOrderBy(dataset, sort, dir)

    if (dataset === 'assets') {
      // "DIMS-00042" or "42" names a unit by its own number.
      const byNumber = readUnitNumber(needle)
      const where = {
        isActive: true,
        ...(lens === 'instruments' ? { category: 'INSTRUMENT' as const } : {}),
        ...(lens === 'accessories' ? { category: 'ACCESSORY' as const } : {}),
        ...(lens === 'software' ? { category: 'SOFTWARE' as const } : {}),
        ...(lens === 'no-hsn' ? { product: { is: { hsnCode: null } } } : {}),
        // Where it is standing (29-Sep-2026: "Standing filter needed"): custody, a value or several,
        // a unit with no custody row on the shelf, as the register's one rule has it.
        ...(custodyOf(standing).length
          ? {
              AND: [
                {
                  OR: [
                    { status: { is: { status: { in: custodyOf(standing) } } } },
                    ...(custodyOf(standing).includes('AVAILABLE') ? [{ status: { is: null } }] : []),
                  ],
                },
              ],
            }
          : {}),
        ...(needle
          ? {
              OR: [
                { description1: { contains: needle, mode: 'insensitive' as const } },
                { serialNumber: { contains: needle, mode: 'insensitive' as const } },
                { inventoryNumber: { contains: needle, mode: 'insensitive' as const } },
                { assetNumber: { contains: needle, mode: 'insensitive' as const } },
                ...(typeof byNumber === 'number' ? [{ unitNumber: byNumber }] : []),
              ],
            }
          : {}),
      }
      const [total, rows] = await Promise.all([
        this.prisma.demoAsset.count({ where }),
        this.prisma.demoAsset.findMany({
          where,
          skip: at * size,
          take: size,
          orderBy,
          include: {
            /*
             * Everything the catalogue number decides, because the Catalogue
             * tab is gone: one grid holds the register's ten columns and one
             * sheet corrects them, and it has to say which of them belong to
             * the thing rather than to this copy of it.
             */
            product: {
              select: {
                id: true,
                catalogueNumber: true,
                hsnCode: true,
                gstRate: true,
                cessRate: true,
                hsnSource: true,
                requiresInstallation: true,
              },
            },
            status: { select: { status: true, currentLocation: { select: { name: true, city: true } } } },
            /*
             * Whether it has ever been on a booking, which decides what taking
             * it off means: a row typed by mistake is deleted, one with a
             * history is retired and keeps its record.
             */
            _count: { select: { cases: true, legLines: true, reservations: true, requestLines: true } },
          },
        }),
      ])
      return {
        dataset,
        total,
        page: at,
        pageSize: size,
        rows: rows.map((a) => ({
          id: a.id,
          unitNumber: a.unitNumber,
          unitNo: unitNumberWord(a.unitNumber),
          catalogueNumber: a.product.catalogueNumber,
          description: a.description1,
          serialNumber: a.serialNumber,
          category: wordForCategory(a.category),
          division: a.division,
          hsnCode: a.product?.hsnCode ?? null,
          gstRate: a.product?.gstRate?.toString() ?? null,
          netBookValue: a.netBookValue.toString(),
          currency: a.currency,
          movementValue: a.valueForMovement?.toString() ?? null,
          assetNumber: a.assetNumber,
          // The catalogue number's own, carried on every unit of it so one
          // sheet can correct both without a second round trip.
          productId: a.product?.id ?? null,
          cessRate: a.product?.cessRate?.toString() ?? null,
          hsnSource: a.product?.hsnSource ?? null,
          requiresInstallation: a.product?.requiresInstallation ?? null,
          custody: a.status?.status ?? 'AVAILABLE',
          standingAt: a.status?.currentLocation?.name ?? null,
          city: a.status?.currentLocation?.city ?? null,
          booked: a._count.cases + a._count.legLines + a._count.reservations + a._count.requestLines > 0,
        })),
      }
    }

    if (dataset === 'customers') {
      const where = {
        isActive: true,
        ...(lens === 'sap' ? { isSapSourced: true } : {}),
        ...(lens === 'typed' ? { isSapSourced: false } : {}),
        ...(lens === 'no-gstin' ? { gstin: null } : {}),
        /*
         * The same alias expansion the picker uses. The master holds SAP's
         * spelling -- ALL INDIA INST OF MED SCI - JODHPUR -- and everybody
         * says AIIMS. A browse that answers "no customer matches that" to a
         * name we plainly have is worse than no browse at all.
         */
        ...(needle
          ? {
              OR: expandSearchTerms(needle).flatMap((term) => [
                { name: { contains: term, mode: 'insensitive' as const } },
                { city: { contains: term, mode: 'insensitive' as const } },
                { sapCustomerCode: { contains: term, mode: 'insensitive' as const } },
                { gstin: { contains: term, mode: 'insensitive' as const } },
              ]),
            }
          : {}),
      }
      const [total, rows] = await Promise.all([
        this.prisma.customer.count({ where }),
        this.prisma.customer.findMany({ where, skip: at * size, take: size, orderBy }),
      ])
      return {
        dataset,
        total,
        page: at,
        pageSize: size,
        rows: rows.map((c) => ({
          id: c.id,
          sapCustomerCode: c.sapCustomerCode,
          name: c.name,
          city: c.city,
          stateCode: c.stateCode,
          stateName: c.stateCode ? stateNameFor(c.stateCode) : null,
          pincode: c.pincode,
          gstin: c.gstin,
          addressLines: c.addressLines,
          isSapSourced: c.isSapSourced,
        })),
      }
    }

    if (dataset === 'products') {
      const where = {
        isActive: true,
        ...(lens === 'no-hsn' ? { hsnCode: null } : {}),
        ...(needle
          ? {
              OR: [
                { description: { contains: needle, mode: 'insensitive' as const } },
                { catalogueNumber: { contains: needle, mode: 'insensitive' as const } },
                { hsnCode: { contains: needle, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      }
      const [total, rows] = await Promise.all([
        this.prisma.product.count({ where }),
        this.prisma.product.findMany({
          where,
          skip: at * size,
          take: size,
          orderBy,
          include: { _count: { select: { assets: true } } },
        }),
      ])
      return {
        dataset,
        total,
        page: at,
        pageSize: size,
        rows: rows.map((p) => ({
          id: p.id,
          catalogueNumber: p.catalogueNumber,
          description: p.description,
          hsnCode: p.hsnCode,
          gstRate: p.gstRate?.toString() ?? null,
          // Almost always null, and shown only in the edit sheet: a column of
          // 189 dashes says less than a field that can be filled.
          cessRate: p.cessRate?.toString() ?? null,
          hsnSource: p.hsnSource,
          requiresInstallation: p.requiresInstallation,
          units: p._count.assets,
        })),
      }
    }

    if (dataset === 'people') {
      const where = {
        isActive: true,
        ...(needle
          ? {
              OR: [
                { displayName: { contains: needle, mode: 'insensitive' as const } },
                { email: { contains: needle, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      }
      const [total, rows] = await Promise.all([
        this.prisma.appUser.count({ where }),
        this.prisma.appUser.findMany({
          where,
          skip: at * size,
          take: size,
          orderBy,
          include: { roles: { select: { roleKey: true } } },
        }),
      ])
      return {
        dataset,
        total,
        page: at,
        pageSize: size,
        rows: rows.map((u) => ({
          id: u.id,
          displayName: u.displayName,
          email: u.email,
          division: u.division,
          roles: u.roles.map((r) => r.roleKey),
          /** Null until Entra reconciles them: these are the rows we typed. */
          known: u.entraObjectId !== null,
        })),
      }
    }

    throw new NotFoundError('That dataset')
  }

  /**
   * Correcting one unit of the demo inventory.
   *
   * Master data is not written from an operational screen (AP-1), and this is
   * not one: it is the Master data screen, the write is role-guarded, and
   * every field lands in the audit trail carrying what it said before. What
   * has changed is the standing of two datasets. Nothing upstream owns the
   * demo inventory -- the register is a workbook somebody maintains by hand --
   * so "the import is the only way in" meant, for a serial typed wrong once,
   * "send a spreadsheet and wait". That is a queue, not a control.
   *
   * Customers and the people list are untouched: SAP owns the first, Entra the
   * second, and DIMS is the system of record for neither. Every field here is
   * one the register carries, written through the same names the import and
   * the export use, so a correction typed here comes back out in the next
   * download.
   */
  @Patch('master/assets/:id')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  editUnit(@Param('id') id: string, @Body() dto: EditUnitDto, @User() actor: CurrentUser) {
    return this.units.editUnit(id, dto, actor)
  }

  /**
   * Adding a unit, which the import could never do: it matched rows to units
   * Finance had already numbered and refused the rest. DIMS keeps the demo
   * inventory now, so a unit that is on the shelf and not on the list is
   * typed in here -- with a new catalogue number if it is the first of one.
   */
  @Post('master/assets')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  addUnit(@Body() dto: AddUnitDto, @User() actor: CurrentUser) {
    return this.units.addUnit(dto, actor)
  }

  /** Taking off a unit that was never booked: a row typed in by mistake. */
  @Delete('master/assets/:id')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  removeUnit(@Param('id') id: string, @User() actor: CurrentUser) {
    return this.units.removeUnit(id, actor)
  }

  /** Retiring a unit that has a history: off the list, its record kept. */
  @Post('master/assets/:id/retire')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  retireUnit(@Param('id') id: string, @Body() dto: RetireUnitDto, @User() actor: CurrentUser) {
    return this.units.retireUnit(id, dto.reason, actor)
  }

  /**
   * Correcting one catalogue number, which is every unit of it -- the one
   * writer of an HSN or a rate outside the import (`MasterUnitsService`).
   */
  @Patch('master/products/:id')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  editProduct(@Param('id') id: string, @Body() dto: EditProductDto, @User() actor: CurrentUser) {
    return this.units.editProduct(id, dto, actor)
  }

  /**
   * The audit trail (S2).
   *
   * Filters are deliberately few and blunt: who, what kind of thing, and free
   * text. The trail is read when something has gone wrong, and a search that
   * needs to be learned is a search nobody uses.
   */
  @Get('audit')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async audit(
    @Query('q') q?: string,
    @Query('entityType') entityType?: string,
    @Query('actor') actor?: string,
    @Query('take') take?: string,
    @Query('skip') skip?: string,
  ) {
    const needle = q?.trim()
    const limit = Math.min(Math.max(Number(take) || 100, 1), 500)
    const offset = Math.max(Number(skip) || 0, 0)

    const where = {
      ...(entityType ? { entityType } : {}),
      ...(actor ? { actorName: { contains: actor, mode: 'insensitive' as const } } : {}),
      ...(needle
        ? {
            OR: [
              { action: { contains: needle, mode: 'insensitive' as const } },
              { entityId: { contains: needle, mode: 'insensitive' as const } },
              { actorName: { contains: needle, mode: 'insensitive' as const } },
              { fieldName: { contains: needle, mode: 'insensitive' as const } },
              { newValue: { contains: needle, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    }

    const [total, rows, types] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      this.prisma.auditEvent.groupBy({ by: ['entityType'], _count: { entityType: true } }),
    ])

    return {
      total,
      shown: rows.length,
      skip: offset,
      entityTypes: types
        .map((t) => ({ entityType: t.entityType, count: t._count.entityType }))
        .sort((a, b) => b.count - a.count),
      rows: rows.map((r) => ({
        id: r.id,
        occurredAt: r.occurredAt,
        actorName: r.actorName ?? 'System',
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        fieldName: r.fieldName,
        oldValue: r.oldValue,
        newValue: r.newValue,
      })),
    }
  }

  /**
   * The mailbox: every message DIMS composed, and whether it went anywhere.
   *
   * No mail transport is configured in this environment, so every email is
   * composed in full, addressed, and recorded rather than sent. That was
   * reviewable only by reading the database, which meant nobody reviewed it —
   * and "what exactly will land in a customer's inbox" is the question worth
   * asking before a single real mail leaves the building.
   *
   * Read straight off the outbox, because that is where the composed words
   * live. The delivery record beside it says what the channel did with them.
   */
  @Get('mailbox')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async mailbox(@Query('scope') scope?: string) {
    const rows = await this.prisma.outboxMessage.findMany({
      where: { messageType: { not: 'RENDER_CHALLAN_PDF' } },
      orderBy: { createdAt: 'desc' },
      take: 120,
    })

    const messages = rows.map((row) => {
      const payload = (row.payload ?? {}) as Record<string, unknown>
      // Two shapes: the current envelope, and the flat payloads queued before
      // notifications were centralised. Both carried their words; only the
      // field names differ.
      const facts = (payload.facts ?? {}) as Record<string, unknown>
      return {
        id: row.id,
        kind: String(payload.kind ?? row.messageType),
        channel: String(payload.channel ?? 'EMAIL'),
        to: String(payload.emails ? (payload.emails as string[]).join(', ') : (payload.recipients ?? 'unresolved')),
        subject: String(payload.title ?? facts.subject ?? payload.subject ?? row.messageType),
        body: withoutLinkTokens(String(payload.body ?? facts.body ?? '')),
        // The composed HTML where the mail has a table — the docket — so a copy
        // pastes the table and not a paragraph of it.
        html: typeof facts.html === 'string' ? withoutLinkTokens(facts.html) : null,
        entityType: payload.entityType ? String(payload.entityType) : null,
        entityId: payload.entityId ? String(payload.entityId) : null,
        status: row.status,
        attempts: row.attempts,
        lastError: row.lastError,
        composedAt: row.createdAt,
        handledAt: row.processedAt,
      }
    })

    const filtered =
      scope === 'email' ? messages.filter((m) => m.channel === 'EMAIL') : messages

    /*
     * The counts come from the whole table, not from the page above it.
     *
     * The screen read "51 emails composed" over four tiles that each said 10,
     * because the tiles were counting the 120 rows fetched and the fetch had
     * a cap. A tile that counts its own page is a tile that lies quietly as
     * soon as there is more than a page, and the mailbox is the one screen
     * whose whole job is to say how much went out.
     *
     * Grouped in SQL because the kind lives inside the payload, which is
     * where the notification registry writes it; `messageType` is the
     * transport's word for the same thing and only agrees for the older rows.
     */
    const onlyEmail = scope === 'email'
    const grouped = await this.prisma.$queryRaw<{ kind: string; n: bigint }[]>`
      SELECT COALESCE(m."payload"->>'kind', m."messageType") AS kind, COUNT(*) AS n
      FROM "OutboxMessage" m
      WHERE m."messageType" <> 'RENDER_CHALLAN_PDF'
        AND (${onlyEmail} = false OR COALESCE(m."payload"->>'channel', 'EMAIL') = 'EMAIL')
      GROUP BY 1
      ORDER BY 2 DESC
    `
    const kinds = grouped.map((row) => ({ kind: row.kind, n: Number(row.n) }))

    return {
      /**
       * Said plainly rather than left for somebody to infer from an empty
       * inbox: these were composed and recorded, and nothing was sent.
       */
      transport: 'RECORDED_NOT_SENT',
      total: kinds.reduce((sum, one) => sum + one.n, 0),
      /** Every kind and its true count, whatever the page below holds. */
      kinds,
      /** The newest page of them, which is what a person reads. */
      messages: filtered,
    }
  }

  /**
   * Where the days go (X4).
   *
   * The system holds eighteen timestamps per case and could not answer "what is
   * slow". This assembles each case into a timeline, hands it to the pure
   * measurement in domain/stage-times.ts, and reports the spread per stage plus
   * what is stuck right now and who owns it.
   *
   * Read-only and unfiltered by design: the first question is always "where is
   * the time going overall", and a screen that opens on a filtered view answers
   * a question nobody asked yet.
   */
  @Get('stage-times')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async stageTimes() {
    const cases = await this.prisma.demoCase.findMany({
      orderBy: { createdAt: 'desc' },
      take: 400,
      include: {
        asset: { select: { description1: true } },
        requestor: { select: { displayName: true } },
        legs: { orderBy: { legSequence: 'asc' } },
        requests: {
          orderBy: { createdAt: 'asc' },
          include: {
            // The manager's step of the round that was approved: the review
            // and the desk are steps too now, and the first task of a request
            // routed by the matrix is the FAS review, which would move every
            // figure on this board without anybody noticing.
            approvalTasks: {
              where: { level: { in: ['REVIEW', 'APPROVE'] }, activatedAt: { not: null } },
              orderBy: [{ round: 'desc' }, { sequence: 'desc' }],
              include: { decisions: { orderBy: { decidedAt: 'asc' }, take: 1 } },
            },
          },
        },
      },
    })

    const now = new Date()

    const timelines: CaseTimeline[] = cases.map((demoCase) => {
      const first = demoCase.requests[0]
      /**
       * The review's own moment is the manager's step becoming theirs.
       *
       * Not the line's reviewedAt: that is only written when a reviewer types a
       * rate, so a plain pass leaves it null. Routing happens in the same
       * transaction as every pass, so the step's activation is the honest
       * stamp — its creation is not, once a step is written at submit and
       * reached days later.
       */
      const task = first?.approvalTasks.find((step) => step.level === 'APPROVE')
      // The cross-check of the same round, where the request had one.
      const review = first?.approvalTasks.find((step) => step.level === 'REVIEW' && step.round === task?.round)
      const crossChecked = review?.decisions[0]?.decision === 'PASS' ? review.decisions[0].decidedAt : null
      const firstForward = demoCase.legs.find((l) => l.direction === 'FORWARD')
      const held = [...demoCase.legs].reverse().find((l) => l.direction === 'FORWARD' && l.installedAt) ?? firstForward
      const returnLeg = demoCase.legs.find((l) => l.direction === 'RETURN')

      return {
        caseId: demoCase.id,
        caseRef: demoCase.caseRef,
        instrument: demoCase.asset.description1,
        requestor: demoCase.requestor.displayName,
        currentStatus: demoCase.status,
        submittedAt: first?.submittedAt ?? null,
        ...(review ? { crossCheckedAt: crossChecked } : {}),
        deskReachedAt: review ? crossChecked : (first?.submittedAt ?? null),
        routedAt: task?.activatedAt ?? null,
        decidedAt: task?.decisions[0]?.decidedAt ?? null,
        docketSentAt: firstForward?.docketSentAt ?? null,
        dispatchedAt: demoCase.firstDispatchedAt,
        deliveredAt: firstForward?.deliveredAt ?? null,
        installedAt: held?.installedAt ?? null,
        releasedAt: held?.releasedAt ?? null,
        // A return leg's own creation is when somebody raised it.
        returnRaisedAt: returnLeg?.createdAt ?? null,
        returnDispatchedAt: returnLeg?.dispatchedAt ?? null,
        grnAt: demoCase.grnAt,
        closedAt: demoCase.closedAt,
      }
    })

    // Per stage, across every case that completed it.
    const perStage = STAGES.map((stage) => {
      const days: number[] = []
      let worst: { caseRef: string; caseId: string; days: number } | null = null
      let outOfOrder = 0

      for (const timeline of timelines) {
        const span = stageSpans(timeline).find((sp) => sp.key === stage.key)
        if (!span) continue
        days.push(span.days)
        if (span.outOfOrder) outOfOrder += 1
        if (!worst || span.days > worst.days) {
          worst = { caseRef: timeline.caseRef, caseId: timeline.caseId, days: span.days }
        }
      }

      return { key: stage.key, label: stage.label, owner: stage.owner, ...spread(days), worst, outOfOrder }
    })

    const tiles = HEADLINES.map((h) => ({
      key: h.key,
      label: h.label,
      ...headline(timelines, h.from, h.to),
    }))

    // What is waiting on somebody right now, worst first.
    const stuck = timelines
      .map((timeline) => {
        const where = stuckAt(timeline, now)
        return where
          ? {
              caseId: timeline.caseId,
              caseRef: timeline.caseRef,
              instrument: timeline.instrument,
              requestor: timeline.requestor,
              stage: where.key,
              stageLabel: where.label,
              owner: where.owner,
              days: where.days,
            }
          : null
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((a, b) => b.days - a.days)
      .slice(0, 40)

    return { measuredCases: timelines.length, tiles, stages: perStage, stuck }
  }

  /**
   * What each instrument did with the time it has been in the fleet (X4).
   *
   * Three buckets — working, travelling, idle — because those are the three
   * things a fleet owner can act on: buy more, ship smarter, chase harder. A
   * unit that has never moved is reported as exactly that rather than left out,
   * since those are the ones worth finding.
   */
  @Get('utilization')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async utilization() {
    const assets = await this.prisma.demoAsset.findMany({
      where: { isActive: true },
      orderBy: { assetNumber: 'asc' },
      select: {
        id: true,
        assetNumber: true,
        serialNumber: true,
        unitNumber: true,
        description1: true,
        status: { select: { status: true, currentLocation: { select: { city: true } } } },
        cases: {
          select: {
            legs: {
              select: {
                direction: true,
                dispatchedAt: true,
                deliveredAt: true,
                installedAt: true,
                deInstalledAt: true,
                releasedAt: true,
                grnRecordedAt: true,
              },
            },
          },
        },
      },
    })

    const now = new Date()
    const rows = assets.map((asset) => {
      const legs = asset.cases.flatMap((c) =>
        c.legs.map((l) => ({
          direction: l.direction as 'FORWARD' | 'RETURN',
          dispatchedAt: l.dispatchedAt,
          deliveredAt: l.deliveredAt,
          installedAt: l.installedAt,
          deInstalledAt: l.deInstalledAt,
          releasedAt: l.releasedAt,
          grnRecordedAt: l.grnRecordedAt,
        })),
      )
      const u = itemUtilization(legs, now)
      return {
        assetId: asset.id,
        assetNumber: asset.assetNumber,
        unitNumber: asset.unitNumber,
        serialNumber: asset.serialNumber,
        instrument: asset.description1,
        status: asset.status?.status ?? 'AVAILABLE',
        city: asset.status?.currentLocation?.city ?? null,
        trips: legs.filter((l) => l.direction === 'FORWARD' && l.dispatchedAt).length,
        observedDays: u.observedDays,
        inUseDays: u.inUseDays,
        onRoadDays: u.onRoadDays,
        idleDays: u.idleDays,
        utilisation: u.utilisation,
      }
    })

    const moved = rows.filter((r) => r.utilisation !== null)
    return {
      fleet: rows.length,
      neverMoved: rows.length - moved.length,
      /** The fleet's own figure: working days over observed days, pooled. */
      fleetUtilisation:
        moved.reduce((sum, r) => sum + r.observedDays, 0) > 0
          ? moved.reduce((sum, r) => sum + r.inUseDays, 0) / moved.reduce((sum, r) => sum + r.observedDays, 0)
          : null,
      // Worst first: the point of the screen is finding the idle ones.
      rows: rows.sort((a, b) => (a.utilisation ?? -1) - (b.utilisation ?? -1)),
    }
  }

  /** Everything the settings screen shows, with its current value (S1). */
  @Get('settings')
  async listSettings() {
    const stored = await this.prisma.systemSetting.findMany()
    const byKey = new Map(stored.map((s) => [s.key, s]))

    const people = await this.prisma.appUser.findMany({ select: { id: true, displayName: true } })
    const nameOf = (id: string | null | undefined) => people.find((p) => p.id === id)?.displayName ?? null

    return Object.entries(WRITABLE_SETTINGS).map(([key, meta]) => {
      const row = byKey.get(key)
      return {
        key,
        label: meta.label,
        kind: meta.kind,
        // An unset row still has an effect, and the screen should show it.
        value: row?.value ?? (key === 'HIDDEN_SCREENS' ? DEFAULT_HIDDEN_SCREENS.join(',') : ''),
        updatedAt: row?.updatedAt ?? null,
        updatedBy: nameOf(row?.updatedByUserId),
      }
    })
  }

  /**
   * Changes one setting. Restricted to Sys Admin because these are the levers
   * that alter what the system will and will not allow.
   */
  @Post('settings')
  @Roles('SYS_ADMIN')
  async changeSetting(@Body() dto: ChangeSettingDto, @User() actor: CurrentUser) {
    const meta = WRITABLE_SETTINGS[dto.key]
    if (!meta) throw new DomainError('UNKNOWN_SETTING', `${dto.key} is not a setting that can be changed here.`)

    const value = dto.value.trim()
    if (meta.kind === 'number' && !/^\d+(\.\d+)?$/.test(value)) {
      throw new DomainError('NOT_A_NUMBER', `${meta.label} has to be a number.`)
    }
    if (meta.kind === 'boolean' && !['true', 'false'].includes(value.toLowerCase())) {
      throw new DomainError('NOT_A_FLAG', `${meta.label} is either true or false.`)
    }

    await this.prisma.runInTransaction(async (tx) => {
      await this.settings.set(tx, dto.key, meta.kind === 'boolean' ? value.toLowerCase() : value, actor)
    })

    return { key: dto.key, value, label: meta.label }
  }


  /**
   * Where every instrument physically is (X2).
   *
   * With 371 units in the register and a case that can run to any number of
   * legs, "where is it" stops being answerable from a list of cases — the
   * answer is spread across the last leg of each one. This gathers it by place,
   * because that is the question: what is sitting in Delhi, and how long has
   * it been there.
   *
   * The place is the destination of the leg that is currently live. A unit at
   * the warehouse has no live leg, which is why stock is counted separately
   * rather than being made to look like a location on a case.
   */
  @Get('whereabouts')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async whereabouts() {
    const [cases, units, origin] = await Promise.all([
      this.prisma.demoCase.findMany({
        where: { status: { in: ['OPEN', 'AT_RISK'] } },
        include: {
          category: { select: { name: true, legAgeingBasis: true } },
          requestor: { select: { displayName: true } },
          customer: { select: { name: true } },
          legs: {
            orderBy: { legSequence: 'asc' },
            include: {
              shipToAddress: { select: { name: true, city: true, state: true, stateCode: true } },
              shipFromLocation: { select: { name: true, city: true } },
            },
          },
        },
      }),
      /*
       * Every unit, by its custody -- the register's one rule (`domain/register.ts`),
       * so this board, Inventory and Master data count the same units the same way
       * (29-Sep-2026). It counted open cases by their movement's status, which put a
       * booking being packed at Chennai "on the road" and a movement carrying two
       * units down as one.
       */
      this.prisma.demoAsset.findMany({
        where: { isActive: true },
        select: {
          id: true,
          assetNumber: true,
          unitNumber: true,
          description1: true,
          serialNumber: true,
          status: { select: { status: true, currentCaseId: true, currentLegId: true } },
        },
      }),
      this.origin.originWarehouse(),
    ])

    const now = new Date()
    const register = countRegister(units.map((unit) => unit.status?.status))
    const openCases = new Map(cases.map((demoCase) => [demoCase.id, demoCase]))

    interface Placed {
      /** The unit this row is: a movement carrying two is two rows. */
      assetId: string
      caseId: string
      caseRef: string
      status: string
      instrument: string
      serialNumber: string | null
      assetNumber: string | null
      unitNumber: number
      requestor: string
      customer: string | null
      categoryName: string
      place: string
      city: string | null
      stateCode: string | null
      stateName: string | null
      legSequence: number
      legCount: number
      legStatus: string
      legDirection: 'FORWARD' | 'RETURN'
      /** On from one customer to the next: forward, not out of our own location. */
      legIsOnward: boolean
      /** Which hop, among the legs that carried something: "leg 2 of 3". */
      legHop: number | null
      legHops: number
      challanNumber: string | null
      daysAtThisPlace: number | null
      caseClock: ReturnType<typeof caseClock>
    }

    const placed: Placed[] = []
    const inTransit: Placed[] = []
    /** Out by its custody with no open case to say where: counted and said, never dropped. */
    let unplaced = 0

    for (const unit of units) {
      const standing = standingOf(unit.status?.status)
      if (standing !== 'customer' && standing !== 'road') continue
      const demoCase = unit.status?.currentCaseId ? openCases.get(unit.status.currentCaseId) : undefined
      // The movement that took it where it is -- the one custody names -- else the case's story.
      const leg = demoCase
        ? (demoCase.legs.find((one) => one.id === unit.status?.currentLegId) ?? liveLegOf(demoCase.legs))
        : undefined
      if (!demoCase || !leg) {
        unplaced += 1
        continue
      }

      // How long it has been sitting where it is, as opposed to how long the
      // case has been running. A unit three weeks into its second leg is a
      // different conversation from one three weeks into its first.
      const since = leg.deliveredAt ?? leg.dispatchedAt
      const daysAtThisPlace = since ? Math.floor((now.getTime() - since.getTime()) / 86_400_000) : null

      const row: Placed = {
        assetId: unit.id,
        caseId: demoCase.id,
        caseRef: demoCase.caseRef,
        status: demoCase.status,
        instrument: unit.description1,
        serialNumber: unit.serialNumber,
        assetNumber: unit.assetNumber,
        unitNumber: unit.unitNumber,
        requestor: demoCase.requestor.displayName,
        customer: demoCase.customer?.name ?? null,
        categoryName: demoCase.category.name,
        place: leg.shipToAddress.name,
        city: leg.shipToAddress.city,
        stateCode: leg.shipToAddress.stateCode,
        stateName: leg.shipToAddress.state,
        legSequence: leg.legSequence,
        legCount: demoCase.legs.length,
        legStatus: leg.status,
        // Which way it is going: a unit on its way home is heading for Chennai.
        legDirection: leg.direction,
        legIsOnward: isOnwardLeg(leg),
        ...hopOf(demoCase.legs, leg),
        challanNumber: leg.challanNumber,
        daysAtThisPlace,
        caseClock: caseClock(
          {
            firstDispatchedAt: demoCase.firstDispatchedAt,
            grnAt: demoCase.grnAt,
            statutoryLimitDays: demoCase.statutoryLimitDays,
          },
          now,
        ),
      }

      // On the road is not a place. Showing a courier's load as though it were
      // sitting in Delhi is how a system starts lying about custody.
      if (standing === 'customer') placed.push(row)
      else inTransit.push(row)
    }

    const byState = new Map<string, { stateCode: string; stateName: string; items: Placed[] }>()
    for (const row of placed) {
      const code = row.stateCode ?? '??'
      const entry = byState.get(code) ?? {
        stateCode: code,
        stateName: row.stateName ?? stateNameFor(code) ?? 'Unknown',
        items: [],
      }
      entry.items.push(row)
      byState.set(code, entry)
    }

    return {
      warehouse: {
        name: origin.name,
        city: origin.city,
        stateCode: origin.stateCode,
        available: register.shelf,
        /** Out of action: blocked or with service, as Inventory's lens counts it. */
        blocked: register.blocked,
        /** Claimed and being packed at Chennai: out of the register, not yet on the road. */
        packing: register.packing,
      },
      /** The whole register by the one rule, for a screen that says all of it. */
      register,
      outCount: placed.length,
      inTransitCount: inTransit.length,
      unplaced,
      states: [...byState.values()]
        .map((entry) => ({
          stateCode: entry.stateCode,
          stateName: entry.stateName,
          count: entry.items.length,
          // Worst statutory position in that state, which is what makes one
          // bubble worth looking at before another.
          worstRemainingDays: Math.min(
            ...entry.items.map((i) => (i.caseClock.started ? i.caseClock.remainingDays : 9999)),
          ),
          breached: entry.items.some((i) => i.caseClock.breached),
          cities: [...new Set(entry.items.map((i) => i.city ?? 'Unknown'))].sort(),
          items: entry.items.sort((a, b) => a.caseClock.remainingDays - b.caseClock.remainingDays),
        }))
        .sort((a, b) => b.count - a.count),
      inTransit: inTransit.sort((a, b) => a.caseClock.remainingDays - b.caseClock.remainingDays),
    }
  }

  /**
   * One case, as a journey rather than a list of rows.
   *
   * A case with four legs has been in four places, and the thing a person wants
   * is the line: warehouse, then Delhi, then Pune, then back. Each hop carries
   * its own challan and its own dates, and the case clock runs across all of
   * them.
   */
  @Get('whereabouts/:caseId')
  async journey(@Param('caseId') caseId: string) {
    const demoCase = await this.prisma.demoCase.findUnique({
      where: { id: caseId },
      include: {
        category: { select: { name: true } },
        asset: { select: { assetNumber: true, unitNumber: true, description1: true, serialNumber: true } },
        originLocation: { select: { name: true, city: true } },
        legs: {
          orderBy: { legSequence: 'asc' },
          include: {
            shipToAddress: { select: { name: true, city: true, state: true } },
            shipFromLocation: { select: { name: true, city: true } },
          },
        },
      },
    })
    if (!demoCase) throw new NotFoundError('That case')

    const home = await this.origin.originWarehouse()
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
      caseId: demoCase.id,
      caseRef: demoCase.caseRef,
      status: demoCase.status,
      instrument: demoCase.asset.description1,
      serialNumber: unitLabel(demoCase.asset),
      categoryName: demoCase.category.name,
      caseClock: clock,
      origin: demoCase.originLocation?.name ?? home.name,
      hops: demoCase.legs.map((leg) => ({
        legSequence: leg.legSequence,
        direction: leg.direction,
        status: leg.status,
        from: leg.shipFromLocation?.name ?? leg.shipFromPartyName,
        to: leg.shipToAddress.name,
        toCity: leg.shipToAddress.city,
        toState: leg.shipToAddress.state,
        challanNumber: leg.challanNumber,
        dispatchedAt: leg.dispatchedAt,
        deliveredAt: leg.deliveredAt,
        grnRecordedAt: leg.grnRecordedAt,
        dueDate: leg.legDueDate,
        // The live leg is the one nothing has closed yet.
        isLive: !TERMINAL_LEG_STATUSES.includes(leg.status as LegStatus),
      })),
    }
  }

  /**
   * Ageing (X1).
   *
   * Both clocks on one line, because they answer different questions and the
   * spreadsheet this replaces could only ever show one: the leg clock is a
   * commercial promise the category made, the case clock is a statutory limit
   * that never resets no matter how many legs the case runs to.
   */
  @Get('ageing')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async ageing(@Query('scope') scope?: string) {
    const cases = await this.prisma.demoCase.findMany({
      where: scope === 'open' ? { status: { in: ['OPEN', 'AT_RISK'] } } : {},
      include: {
        category: { select: { name: true, legAgeingBasis: true, legMaxDurationDays: true } },
        asset: { select: { description1: true, serialNumber: true } },
        customer: { select: { name: true } },
        requestor: { select: { displayName: true } },
        legs: {
          orderBy: { legSequence: 'asc' },
          include: { shipToAddress: { select: { name: true, city: true } } },
        },
      },
      orderBy: { firstDispatchedAt: 'asc' },
    })

    const home = await this.origin.originWarehouse()
    const now = new Date()

    const rows = cases.map((demoCase) => {
      const clock = caseClock(
        {
          firstDispatchedAt: demoCase.firstDispatchedAt,
          grnAt: demoCase.grnAt,
          statutoryLimitDays: demoCase.statutoryLimitDays,
        },
        now,
      )

      // What is open, or - for a case with nothing open - the last thing that
      // happened, because this row is about how long a clock has been running.
      const live = openLegOf(demoCase.legs) ?? demoCase.legs[demoCase.legs.length - 1]

      const leg = live
        ? legClock(
            {
              dispatchedAt: live.dispatchedAt,
              installedAt: live.installedAt,
              grnRecordedAt: live.grnRecordedAt,
              deliveredAt: live.deliveredAt,
              releasedAt: live.releasedAt,
              maxDurationDays: live.legMaxDurationDays,
              ageingBasis: demoCase.category.legAgeingBasis,
            },
            now,
          )
        : null

      return {
        caseId: demoCase.id,
        caseRef: demoCase.caseRef,
        status: demoCase.status,
        categoryName: demoCase.category.name,
        ageingBasis: demoCase.category.legAgeingBasis,
        division: demoCase.division,
        requestor: demoCase.requestor.displayName,
        customer: demoCase.customer?.name ?? null,
        instrument: demoCase.asset.description1,
        serialNumber: demoCase.asset.serialNumber,
        // An undispatched non-first leg has not moved anything: the
        // instrument stands where the previous leg left it. Its own ship-to
        // is a destination, not a location.
        currentlyAt: live
          ? hasNotMovedYet(live)
            ? (demoCase.legs.find((l) => l.legSequence === live.legSequence - 1)?.shipToAddress.name ??
              live.shipToAddress.name)
            : live.shipToAddress.name
          : home.name,
        // The city, same standing rule. Location is a city first everywhere;
        // the customer's name is the fourth fact, not the first.
        currentCity: live
          ? hasNotMovedYet(live)
            ? (demoCase.legs.find((l) => l.legSequence === live.legSequence - 1)?.shipToAddress.city ??
              live.shipToAddress.city)
            : live.shipToAddress.city
          : home.city,
        legSequence: live?.legSequence ?? null,
        legStatus: live?.status ?? null,
        legDirection: live?.direction ?? null,
        legIsOnward: live ? isOnwardLeg(live) : false,
        ...(live ? hopOf(demoCase.legs, live) : { legHop: null, legHops: positionOf(demoCase.legs, -1).hops }),
        legCount: demoCase.legs.length,
        caseClock: clock,
        legClock: leg,
      }
    })

    const live = rows.filter((r) => r.caseClock.started && !r.caseClock.stopped)
    return {
      total: rows.length,
      breached: live.filter((r) => r.caseClock.breached).length,
      nearLimit: live.filter((r) => !r.caseClock.breached && r.caseClock.remainingDays <= 30).length,
      legOverdue: live.filter((r) => r.legClock?.overdue).length,
      rows,
    }
  }

  /**
   * The chase board (X3).
   *
   * Everything that needs a person, worst first, with the reason in words and
   * the action on the same row. Nothing green appears — a list of everything is
   * the spreadsheet this replaces, and the spreadsheet is easier to open.
   *
   * Three things are on the row deliberately:
   *
   *  - the journey, so a two-leg case reads as a route rather than as a status;
   *  - what is legal to do next, asked of the transition table rather than of a
   *    list of statuses kept in the screen, so a button never appears that the
   *    domain will then refuse;
   *  - how many times this has already been chased, and when. That is the fact
   *    that decides whether the next contact is a reminder or an escalation,
   *    and it is the one thing no spreadsheet has ever held.
   */
  /**
   * Cancelled challans, kept rather than deleted.
   *
   * Asked for directly: "we can keep it both generated delivery challan and the
   * cancelled one" (46:57). A number that was issued and then cancelled has to
   * be distinguishable from a number that was never issued at all, because the
   * second is a gap and the first is not.
   */
  @Get('cancelled-challans')
  @Roles('SALES_ADMIN', 'SYS_ADMIN', 'FINANCE_INDIA', 'FINANCE_ASSETS')
  async cancelledChallans() {
    const legs = await this.prisma.movementLeg.findMany({
      where: { status: 'CANCELLED', challanNumber: { not: null } },
      orderBy: { cancelledAt: 'desc' },
      take: 200,
      include: {
        demoCase: {
          select: {
            caseRef: true,
            asset: { select: { description1: true, serialNumber: true, assetNumber: true, unitNumber: true } },
            requestor: { select: { displayName: true } },
          },
        },
        shipToAddress: { select: { name: true, city: true } },
        documents: {
          where: { documentTypeCode: 'DELIVERY_CHALLAN' },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    })

    return {
      total: legs.length,
      rows: legs.map((leg) => {
        const document = leg.documents[0]
        return {
          legId: leg.id,
          caseRef: leg.demoCase.caseRef,
          challanNumber: leg.challanNumber,
          direction: leg.direction,
          challanDate: leg.challanDate,
          cancelledAt: leg.cancelledAt,
          cancelledReasonCode: leg.cancelledReasonCode,
          instrument: leg.demoCase.asset.description1,
          serialNumber: unitLabel(leg.demoCase.asset),
          requestor: leg.demoCase.requestor.displayName,
          wasGoingTo: [leg.shipToAddress.name, leg.shipToAddress.city].filter(Boolean).join(', '),
          totalTaxable: leg.totalTaxable.toString(),
          /** The document as issued is still readable, and says why it stopped. */
          documentSha256: document?.sha256 ?? null,
          documentCancelledReason: document?.cancelledReason ?? null,
        }
      }),
    }
  }

  /**
   * `?all=1` is the board the Ageing report was folded into (24-Sep-2026): every
   * case still out, the ones on track included, so "where is everything and is
   * it inside its promise" and "who do I chase" are one screen rather than two
   * that disagreed about what late meant. Without it, only the rows that need
   * somebody -- what the landing and the case page read.
   */
  @Get('follow-ups')
  async followUps(@Query('all') all?: string, @Query('caseId') caseId?: string) {
    /*
     * One case's row, for the case page, which read the whole board -- every
     * open case, 30 KB on UAT -- to find its own (28-Sep-2026). A case on track
     * still answers, with no flags, so the page can say it has never been chased.
     */
    const everything = all === '1' || all === 'true' || !!caseId
    const [cases, threshold] = await Promise.all([
      this.prisma.demoCase.findMany({
        where: { status: { in: ['OPEN', 'AT_RISK'] }, ...(caseId ? { id: caseId } : {}) },
        include: {
          category: {
            select: {
              name: true,
              legAgeingBasis: true,
              requiresInstallationCase: true,
              documentRequirements: {
                where: { phase: 'RETURN', isMandatory: true },
                include: { documentType: { select: { code: true, label: true } } },
              },
            },
          },
          asset: { select: { assetNumber: true, unitNumber: true, description1: true, serialNumber: true } },
          requestor: { select: { displayName: true, email: true } },
          customer: { select: { name: true } },
          followUps: { orderBy: { raisedAt: 'desc' }, take: 5 },
          /* The date the requestor gave at booking, which is half of the
             return promise. See `domain/promise.ts`. */
          requests: {
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: { expectedReturnDate: true },
          },
          legs: {
            orderBy: { legSequence: 'asc' },
            include: {
              shipToAddress: { select: { name: true, city: true, state: true, stateCode: true } },
              shipFromLocation: { select: { name: true, city: true } },
              attachments: { where: { isDeleted: false }, select: { documentTypeCode: true } },
              lines: { select: { hsnCode: true } },
              extensions: { where: { status: 'GRANTED' }, select: { status: true, askedTo: true } },
            },
          },
        },
      }),
      this.settings.ewayBillThreshold(),
    ])

    const now = new Date()
    const sinceDays = (at: Date | null): number | null =>
      at ? Math.floor((now.getTime() - at.getTime()) / 86_400_000) : null

    /*
     * Onward bookings raised and not yet approved, by case: the desk has
     * decided where these go. The case page reads the same statuses.
     */
    const onwards = await this.prisma.demoRequest.findMany({
      where: {
        demoCaseId: { in: cases.map((one) => one.id) },
        isOnwardLeg: true,
        status: { in: [...OPEN_ONWARD_STATUSES] },
      },
      orderBy: { createdAt: 'desc' },
      select: { demoCaseId: true, requestRef: true, shipToAddress: { select: { city: true } } },
    })
    const onwardOf = new Map<string, { requestRef: string; toCity: string | null }>()
    for (const one of onwards) {
      if (one.demoCaseId && !onwardOf.has(one.demoCaseId)) {
        onwardOf.set(one.demoCaseId, { requestRef: one.requestRef, toCity: one.shipToAddress?.city ?? null })
      }
    }


    const rows = []

    for (const demoCase of cases) {
      // The leg that tells the story, which keeps a received one: a case
      // sitting back at Chennai and unclosed needs a row, and that row is its
      // trip home.
      const live = liveLegOf(demoCase.legs)
      if (!live) continue

      const clock = caseClock(
        {
          firstDispatchedAt: demoCase.firstDispatchedAt,
          grnAt: demoCase.grnAt,
          statutoryLimitDays: demoCase.statutoryLimitDays,
        },
        now,
      )

      const leg = legClock(
        {
          dispatchedAt: live.dispatchedAt,
          installedAt: live.installedAt,
          grnRecordedAt: live.grnRecordedAt,
          deliveredAt: live.deliveredAt,
          releasedAt: live.releasedAt,
          maxDurationDays: live.legMaxDurationDays,
          ageingBasis: demoCase.category.legAgeingBasis,
        },
        now,
      )

      // Papers the category demands on the way back, measured against every
      // leg of the case rather than only the live one: an FSR attached on leg
      // one is still the FSR, and asking for it twice is how a system loses
      // the benefit of the doubt.
      const attachedAnywhere = new Set(
        demoCase.legs.flatMap((l) => l.attachments.map((a) => a.documentTypeCode)),
      )
      const missingReturnDocuments = demoCase.category.documentRequirements
        .filter((r) => !attachedAnywhere.has(r.documentTypeCode))
        .map((r) => r.documentType.label)

      /*
       * The earlier of the date the requestor gave and the allowance. The
       * board measured only the allowance, which does not exist until the
       * engineer has been -- so a unit out since September against a plan of
       * "back by 20 November" was flagged by nothing at all.
       */
      const promise = returnPromise(
        {
          // Until more time is granted: see `effectivePlan`.
          plannedReturnDate: effectivePlan(
            demoCase.requests?.[0]?.expectedReturnDate ?? null,
            extendedTo(live),
            live.legDueDate,
          ),
          legDueDate: live.legDueDate,
          dispatchedAt: live.dispatchedAt,
          releasedAt: live.releasedAt,
          grnRecordedAt: live.grnRecordedAt,
          direction: live.direction,
        },
        now,
      )

      const flags: readonly AttentionFlag[] = attentionFlags({
        legStatus: live.status as LegStatus,
        direction: live.direction,
        caseStatus: demoCase.status,
        caseClosed: demoCase.status === 'CLOSED',
        daysSinceRelease: sinceDays(live.releasedAt),
        daysSinceLegCreated: sinceDays(live.createdAt),
        daysSinceDispatch: sinceDays(live.dispatchedAt),
        daysSinceDelivery: sinceDays(live.deliveredAt),
        daysSinceGrn: sinceDays(live.grnRecordedAt),
        legElapsedDays: leg.elapsedDays,
        legAllowanceDays: live.legMaxDurationDays,
        promise,
        caseRemainingDays: clock.started ? clock.remainingDays : null,
        caseLimitDays: demoCase.statutoryLimitDays,
        caseBreached: clock.breached,
        caseClockStarted: clock.started,
        missingReturnDocuments,
        challanNumber: live.challanNumber,
        lastFollowUpDaysAgo: sinceDays(demoCase.followUps[0]?.raisedAt ?? null),
        onwardPending: onwardOf.get(demoCase.id) ?? null,
      })

      const severity = worstSeverity(flags) ?? null
      if (!severity && !everything) continue

      rows.push({
        caseId: demoCase.id,
        caseRef: demoCase.caseRef,
        caseStatus: demoCase.status,
        categoryName: demoCase.category.name,
        division: demoCase.division,
        instrument: demoCase.asset.description1,
        serialNumber: unitLabel(demoCase.asset),
        requestor: demoCase.requestor.displayName,
        requestorEmail: demoCase.requestor.email,
        customer: demoCase.customer?.name ?? null,

        legId: live.id,
        legSequence: live.legSequence,
        legCount: demoCase.legs.length,
        legStatus: live.status,
        legDirection: live.direction,
        legIsOnward: isOnwardLeg(live),
        ...hopOf(demoCase.legs, live),
        challanNumber: live.challanNumber,
        from:
          live.shipFromLocation?.name ??
          (live.shipFromPartyName === 'Current holder'
            ? (demoCase.legs.find((l) => l.legSequence === live.legSequence - 1)?.shipToAddress.name ??
              live.shipFromPartyName)
            : live.shipFromPartyName),
        // An undispatched non-first leg has not moved anything: the
        // instrument stands where the previous leg left it.
        place: hasNotMovedYet(live)
          ? (demoCase.legs.find((l) => l.legSequence === live.legSequence - 1)?.shipToAddress.name ??
            live.shipToAddress.name)
          : live.shipToAddress.name,
        city: hasNotMovedYet(live)
          ? (demoCase.legs.find((l) => l.legSequence === live.legSequence - 1)?.shipToAddress.city ?? null)
          : live.shipToAddress.city,
        stateCode: live.shipToAddress.stateCode,
        stateName: live.shipToAddress.state ?? stateNameFor(live.shipToAddress.stateCode),
        releasedAt: live.releasedAt,
        releaseNote: live.releaseNote,
        /** The requestor asked to cancel; Sales Admin resolves it here. */
        cancellationRequestedAt: live.cancellationRequestedAt,
        cancellationNote: live.cancellationNote,
        // From, to and what it is worth: the three facts a routing decision
        // actually turns on.
        movementValue: Number(live.totalTaxable) > 0 ? live.totalTaxable.toString() : null,

        severity,
        flags,
        caseClock: clock,
        legClock: leg,
        /*
         * The date it is promised back by, and which promise that is: the day
         * the requestor gave at booking, or the purpose's allowance from the
         * installation -- whichever comes first (`domain/promise.ts`). Null
         * before it has left, and once it is released or on its way home.
         */
        promise: promise
          ? {
              dueDate: promise.dueDate,
              kind: promise.kind,
              daysLeft: promise.daysLeft,
              overdue: promise.overdue,
              otherDate: promise.otherDate,
              otherKind: promise.otherKind,
            }
          : null,
        /** What the requestor typed at booking, whether or not it still binds. */
        plannedReturnDate: demoCase.requests?.[0]?.expectedReturnDate ?? null,

        // Legal next moves, from the transition table (never from a list of
        // statuses written into a screen).
        actions: actionsForLeg({
          status: live.status as LegStatus,
          direction: live.direction as 'FORWARD' | 'RETURN',
          caseIsOpen: demoCase.status === 'OPEN' || demoCase.status === 'AT_RISK',
          docketSent: !!live.docketSentAt,
          alreadyDispatched: !!live.dispatchedAt,
          installed: !!live.installedAt,
          // This leg's own papers, as the actions endpoint reads them: a Part B
          // filed against another leg does not let this one's truck go.
          attachedDocumentTypeCodes: live.attachments.map((a) => a.documentTypeCode),
          everyLineHasHsnAndGst: live.lines.every((l) => !!l.hsnCode),
          hasEwayBill: !!live.ewayBillNumber,
          requiresEwayBill: Number(live.totalTaxable) > Number(threshold),
          delivered: !!live.deliveredAt,
          deInstalled: !!live.deInstalledAt,
          serviceCallLogged: !!live.caseLogRequestedAt,
          caseNumberRecorded: !!live.serviceCaseNumber,
          deInstallCallLogged: !!live.deInstallCaseLogRequestedAt,
          expectsInstallation: demoCase.category.requiresInstallationCase,
        }),

        // The chase history. Count first, because "third time asking" is the
        // number that changes what you say.
        followUpCount: demoCase.followUps.length,
        lastFollowUpAt: demoCase.followUps[0]?.raisedAt ?? null,
        followUps: demoCase.followUps.map((f) => ({
          id: f.id,
          kind: f.kind,
          note: f.note,
          raisedAt: f.raisedAt,
          raisedByName: f.raisedByName,
          recipients: f.recipients,
        })),

        // The route, so the tracking strip renders without a second call.
        hops: demoCase.legs.map((l) => ({
          legSequence: l.legSequence,
          direction: l.direction,
          status: l.status,
          from: l.shipFromLocation?.name ?? l.shipFromPartyName,
          to: l.shipToAddress.name,
          toCity: l.shipToAddress.city,
          challanNumber: l.challanNumber,
          dispatchedAt: l.dispatchedAt,
          deliveredAt: l.deliveredAt,
          releasedAt: l.releasedAt,
          grnRecordedAt: l.grnRecordedAt,
          dueDate: l.legDueDate,
          isLive: l.id === live.id,
        })),
      })
    }

    /**
     * Worst first, and within that the one that has been ignored longest.
     * Sorting by case reference would be tidier and useless: this list is read
     * top-down until the morning runs out.
     */
    const rank = (severity: string | null) => (severity === 'RED' ? 0 : severity === 'AMBER' ? 1 : 2)
    rows.sort((a, b) => {
      if (a.severity !== b.severity) return rank(a.severity) - rank(b.severity)
      const aWorst = a.caseClock.started ? a.caseClock.remainingDays : 9_999
      const bWorst = b.caseClock.started ? b.caseClock.remainingDays : 9_999
      return aWorst - bWorst
    })

    return {
      /** The rows that need somebody. With `?all=1` the others ride along, and are not counted here. */
      total: rows.filter((r) => r.severity !== null).length,
      red: rows.filter((r) => r.severity === 'RED').length,
      amber: rows.filter((r) => r.severity === 'AMBER').length,
      /** Never chased, and red. The ones that have fallen through entirely. */
      neverChased: rows.filter((r) => r.severity === 'RED' && r.followUpCount === 0).length,
      /** Out, and inside every clock and promise. Only with `?all=1`. */
      onTrack: rows.filter((r) => r.severity === null).length,
      rows,
    }
  }
}

@Module({
  controllers: [AdminController, UsersController],
  providers: [MasterUnitsService, DirectoryService],
  // The import makes a new catalogue number through the same writer as the Add sheet.
  exports: [MasterUnitsService],
})
export class AdminModule {}

/** Which hop of its case a leg is, for a report row: "leg 2 of 3", cancelled legs not counted. */
function hopOf(legs: readonly { id: string; status: string }[], leg: { id: string }): { legHop: number | null; legHops: number } {
  const { hop, hops } = positionOf(legs, legs.findIndex((one) => one.id === leg.id))
  return { legHop: hop, legHops: hops }
}

