/**
 * Reference data the front end needs to render a form: the purposes of
 * issuance and what each one requires, reason-code lists, locations, and the
 * operational switches.
 *
 * All of it is configuration in the database (AP-2), so the request form's
 * behaviour changes when the business changes a rule, not when we ship.
 */

import { ACME_ADDRESS } from '../domain/names'
import { Body, Controller, Get, Module, Param, Patch, Post, Query } from '@nestjs/common'
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator'
import { PrismaService } from '../infrastructure/prisma.service'
import { SettingsService } from '../infrastructure/settings.service'
import { STATE_CODES } from '../domain/tax'
import { rankPlaces } from '../domain/places'
import { AuditService } from '../infrastructure/audit.service'
import { forgetPerson, isOpenAccess, Roles, User, type CurrentUser } from '../common/identity'
import { DomainError, NotFoundError } from '../common/domain-error'
import { ReasonCodesDto } from '../common/queries'

/**
 * Only a Acme address may own a case.
 *
 * Deliberately narrow: the sub-domains people actually have are covered by the
 * optional label, and anything else is a typo worth stopping rather than a case
 * quietly owned by somebody outside the company.
 */
/**
 * Code to state name, inverted once.
 *
 * The master stores SAP's two-letter state on customers but the GST numeric code
 * is what tax runs on, and the form shows a name — so all three have to line up
 * from one table rather than three lookups written three ways.
 */
const STATE_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(STATE_CODES).map(([name, code]) => [
    code,
    name.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()),
  ]),
)

const ACME_EMAIL = ACME_ADDRESS

/**
 * What may change on one of our own locations. Its name, address, registration
 * and the people to ask for — the things that print on a challan and on the
 * pickup form. Never its code, nor the flag that says which one is home.
 *
 * An empty box arrives as null or as an empty string, and both clear the field
 * where a field may be cleared.
 */
class UpdateLocationDto {
  /** The office's name: the consigner on a first movement's challan, and the place on screen. */
  @IsOptional() @IsString() @MaxLength(160) name?: string | null
  /** Printed under "Issuer of Delivery Challan". */
  @IsOptional() @IsString() @MaxLength(160) challanIssuerName?: string | null
  @IsOptional() @IsString() @MaxLength(200) addressLines?: string
  @IsOptional() @IsString() @MaxLength(80) city?: string
  @IsOptional() @IsString() @MaxLength(80) state?: string
  @IsOptional() @IsString() @MaxLength(2) stateCode?: string
  @IsOptional() @IsString() @MaxLength(10) pincode?: string
  @IsOptional() @IsString() @MaxLength(15) gstin?: string
  @IsOptional() @IsString() @MaxLength(120) contactName?: string
  @IsOptional() @IsString() @MaxLength(40) contactPhone?: string
  @IsOptional() @IsString() @MaxLength(200) contactEmail?: string
  @IsOptional() @IsString() @MaxLength(200) returnsContactEmail?: string
  @IsOptional() @IsString() @MaxLength(40) carrierClientCode?: string
  // The letterhead a challan prints at its head.
  @IsOptional() @IsString() @MaxLength(160) legalName?: string
  @IsOptional() @IsString() @MaxLength(120) legalNote?: string
  @IsOptional() @IsString() @MaxLength(40) phone?: string
  @IsOptional() @IsString() @MaxLength(200) salesEmail?: string
  @IsOptional() @IsString() @MaxLength(80) supportPhones?: string
  @IsOptional() @IsString() @MaxLength(120) website?: string
  @IsOptional() @IsString() @MaxLength(40) cin?: string
  @IsOptional() @IsString() @MaxLength(120) drugLicence?: string
  @IsOptional() @IsString() @MaxLength(120) certification?: string
}

/**
 * A logistics provider, as the screen edits it: a name and an account code.
 *
 * The key a movement stores is generated from the name and is not here — a
 * stored value that followed a display name around is how a two-year-old
 * challan stops saying who carried it.
 */
class CarrierDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string
  @IsOptional() @IsString() @MaxLength(40) accountCode?: string
  @IsOptional() @IsBoolean() isActive?: boolean
}

/**
 * The key a movement stores, from the name it was added under.
 *
 * Upper case, letters and digits only, so it reads like the codes already in
 * the column — BLUEDART, EXPEDITORS — and cannot collide with a URL or a CSV.
 */
function keyForCarrier(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 40) || 'CARRIER'
}

class AddPersonDto {
  @IsString() @MinLength(2) name!: string
  @IsString() email!: string
  @IsOptional() @IsIn(['LSG', 'CDG']) division?: 'LSG' | 'CDG'
}

interface DocumentRequirementView {
  documentTypeCode: string
  label: string
  isMandatory: boolean
  /** Null means it always applies; otherwise the condition that switches it on. */
  appliesWhen: unknown
  phase: string
}

@Controller('reference')
export class ReferenceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * The purposes of issuance, each with its durations, its approver and the
   * papers it needs. This is what drives the live rule panel on R1 — the
   * single most important element on that screen, and the reason it is served
   * rather than hardcoded.
   */
  @Get('categories')
  async categories(@Query('shipToPartyType') shipToPartyType?: string) {
    const categories = await this.prisma.categoryMaster.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
      include: {
        documentRequirements: { include: { documentType: true } },
        approvalMatrix: {
          where: { effectiveTo: null },
          include: {},
        },
      },
    })

    const approverIds = categories.flatMap((c) => c.approvalMatrix.map((m) => m.approverUserId).filter(Boolean))
    const delegateIds = categories.flatMap((c) => c.approvalMatrix.map((m) => m.delegateUserId).filter(Boolean))
    const people = await this.prisma.appUser.findMany({
      where: { id: { in: [...new Set([...approverIds, ...delegateIds])] as string[] } },
      select: { id: true, displayName: true, division: true },
    })
    const nameOf = (id: string | null) => people.find((p) => p.id === id)?.displayName ?? null

    return categories.map((category) => {
      const applies = (r: (typeof category.documentRequirements)[number]) => {
        if (!r.appliesWhen) return true
        const condition = r.appliesWhen as { field?: string; in?: string[] }
        if (condition.field === 'shipToPartyType' && Array.isArray(condition.in)) {
          return !!shipToPartyType && condition.in.includes(shipToPartyType)
        }
        return true
      }

      const documents: DocumentRequirementView[] = category.documentRequirements
        .filter(applies)
        .map((r) => ({
          documentTypeCode: r.documentTypeCode,
          label: r.documentType.label,
          isMandatory: r.isMandatory,
          appliesWhen: r.appliesWhen,
          phase: r.phase,
        }))
        .sort((a, b) => a.label.localeCompare(b.label))

      return {
        categoryCode: category.categoryCode,
        name: category.name,
        orderType: category.orderType,
        legMaxDurationDays: category.legMaxDurationDays,
        legAgeingBasis: category.legAgeingBasis,
        caseStatutoryLimitDays: category.caseStatutoryLimitDays,
        requiresEvaluationAgreement: category.requiresEvaluationAgreement,
        /** Whether Case Log India is asked about this purpose: A, C, G and H. */
        needsCaseLog: category.requiresInstallationCase,
        onwardLegRequiresApproval: category.onwardLegRequiresApproval,
        onwardLegRequiresDocuments: category.onwardLegRequiresDocuments,
        approver: category.approvalMatrix.map((m) => ({
          division: m.division,
          approverName: nameOf(m.approverUserId),
          delegateName: nameOf(m.delegateUserId),
          escalateAfterHours: m.escalateAfterHours,
        })),
        requestDocuments: documents.filter((d) => d.phase === 'REQUEST'),
        returnDocuments: documents.filter((d) => d.phase === 'RETURN'),
      }
    })
  }

  @Get('document-types')
  documentTypes() {
    return this.prisma.documentType.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } })
  }

  @Get('reason-codes')
  reasonCodes(@Query() query: ReasonCodesDto) {
    return this.prisma.reasonCode.findMany({
      where: { isActive: true, ...(query.domain ? { domain: query.domain } : {}) },
      orderBy: [{ domain: 'asc' }, { sortOrder: 'asc' }],
    })
  }

  /**
   * The 36 GST states and their codes. Served rather than duplicated in the
   * front end because the code decides the CGST/SGST-versus-IGST split, and a
   * second copy of that list is a second chance to get a challan wrong.
   */
  /**
   * People a request can be raised for.
   *
   * Sales Admin files requests on behalf of sales people who are standing in
   * front of a customer, and the sheet is explicit that a Acme email is
   * required — so this is a list of accounts, never free text. Names and emails
   * only: it answers "who is this for", not "what may they do".
   */
  @Get('people')
  async people(@Query('q') q?: string) {
    const term = (q ?? '').trim()
    const people = await this.prisma.appUser.findMany({
      where: {
        isActive: true,
        // A request is raised for a person. A group mailbox owns nothing.
        isGroup: false,
        ...(term
          ? {
              OR: [
                { displayName: { contains: term, mode: 'insensitive' as const } },
                { email: { contains: term, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      orderBy: { displayName: 'asc' },
      take: 40,
      select: { id: true, displayName: true, email: true, division: true },
    })
    return people
  }

  /**
   * Everybody the switcher can become, with what each may do and where the
   * approval matrix names them.
   *
   * Sample Ordering's persona picker is one list: everyone, searched, each
   * row saying what they are on the sheet. DIMS had two -- six named desks and
   * "anybody else" -- and the same person could be in both under different
   * words. Only where the environment is open: in a secured one the platform
   * decides who you are and there is nothing to pick.
   */
  @Get('people/everyone')
  async everyone() {
    if (!isOpenAccess()) throw new NotFoundError('That list')
    const people = await this.prisma.appUser.findMany({
      where: { isActive: true, isGroup: false },
      orderBy: { displayName: 'asc' },
      select: {
        id: true,
        displayName: true,
        email: true,
        division: true,
        roles: { select: { roleKey: true } },
        memberships: {
          where: { group: { isActive: true, isGroup: true } },
          select: { group: { select: { displayName: true, email: true, roles: { select: { roleKey: true } } } } },
        },
        _count: {
          select: {
            routesAsRequester: { where: { isActive: true } },
            routesAsReviewer: { where: { isActive: true } },
            routesAsDesk: { where: { isActive: true } },
            routesAsManager: { where: { isActive: true } },
            routesAsExtension: { where: { isActive: true } },
          },
        },
      },
    })
    return people.map((person) => {
      const own = person.roles.map((role) => role.roleKey)
      const through = person.memberships.flatMap((one) => one.group.roles.map((role) => role.roleKey))
      return {
        id: person.id,
        displayName: person.displayName,
        email: person.email,
        division: person.division,
        roles: [...new Set([...own, ...through])],
        groups: person.memberships.map((one) => ({ displayName: one.group.displayName, email: one.group.email })),
        matrix: {
          requester: person._count.routesAsRequester,
          reviewer: person._count.routesAsReviewer,
          desk: person._count.routesAsDesk,
          manager: person._count.routesAsManager,
          extension: person._count.routesAsExtension,
        },
      }
    })
  }

  /**
   * Name somebody who is not in DIMS yet.
   *
   * Sales Admin files requests for sales people who are standing in front of a
   * customer, and the person they name owns the case afterwards — so they have
   * to exist as a row before the request can point at them. Until Entra is
   * wired in there is no directory to pick from, so the desk types a name and a
   * Acme address and DIMS makes the row.
   *
   * Two things hold the line. The address must be a Acme one, because the
   * case owner is a colleague by definition and a typo that creates a customer
   * contact as a requestor would put statutory reminders outside the company.
   * And the row carries no entraObjectId, which is precisely what marks it as
   * typed rather than known: when the directory arrives, those are the rows to
   * reconcile, and everything else is already matched.
   *
   * It is a find-or-create, never an edit. Naming somebody who is already here
   * returns them untouched — this endpoint cannot rename a colleague or change
   * their division. Correcting a person, or what they may do, is IT's, in
   * User Management (`admin/users.controller.ts`).
   */
  @Post('people')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async addPerson(@Body() dto: AddPersonDto, @User() actor: CurrentUser) {
    const email = dto.email.trim().toLowerCase()
    if (!ACME_EMAIL.test(email)) {
      throw new DomainError(
        'NOT_A_ACME_ADDRESS',
        'That has to be a Acme address. Whoever a request is raised for owns the case and receives every reminder about it, including the statutory one — those cannot go outside the company.',
        { email },
      )
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.appUser.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true, displayName: true, email: true, division: true },
      })
      if (existing) return { ...existing, created: false }

      const person = await tx.appUser.create({
        data: {
          email,
          displayName: dto.name.trim(),
          ...(dto.division ? { division: dto.division } : {}),
          // A requestor and nothing more. Sales Admin cannot mint an approver
          // or another desk from a request form.
          roles: { create: [{ roleKey: 'REQUESTOR' }] },
        },
        select: { id: true, displayName: true, email: true, division: true },
      })
      // Nothing is cached for somebody who did not exist, but this is the
      // seam, and a seam that is only wired up the day it is needed is a seam
      // that is wrong the day it is needed. See `common/identity.ts`.
      forgetPerson(person.email)

      await this.audit.record(tx, {
        entityType: 'AppUser',
        entityId: person.id,
        action: 'PERSON_ADDED_AD_HOC',
        actor,
        detail: { email: person.email, displayName: person.displayName, division: person.division },
      })

      return { ...person, created: true }
    })
  }

  @Get('states')
  states() {
    return Object.entries(STATE_CODES)
      .map(([name, code]) => ({
        code,
        // Stored upper-case for matching; shown title-cased.
        name: name.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Places the master already knows, for the pin/city/state type-ahead.
   *
   * Gathered across the three tables that hold real addresses — the customer
   * master, the ship-to addresses DIMS has written, and its own locations —
   * because between them they are the record of where Acme actually sends
   * instruments. A pin code decides how near free stock is and the state decides
   * the GST split, so both are worth getting from a list rather than from
   * memory.
   *
   * Suggestions only. Typing a pin code nothing has ever shipped to is normal
   * and always allowed: a new site is not an error, and this endpoint has no
   * opinion about it.
   */
  @Get('places')
  async places(@Query('q') q?: string) {
    const term = (q ?? '').trim()
    if (term.length < 2) return []

    const digits = term.replace(/\D/g, '')
    const byPin = digits.length >= 3 ? { pincode: { startsWith: digits } } : null
    const byCity = { city: { contains: term, mode: 'insensitive' as const } }
    const where = byPin ? { OR: [byPin, byCity] } : byCity
    const select = { city: true, stateCode: true, pincode: true }

    /**
     * Deliberately generous: the rows repeat heavily — one busy customer
     * accounts for dozens of identical triples — and the ranking needs the
     * repeats to know which spelling is the one in common use.
     */
    const [customers, shipTos, locations] = await Promise.all([
      this.prisma.customer.findMany({ where, select, take: 400 }),
      this.prisma.shipToAddress.findMany({ where, select, take: 400 }),
      this.prisma.location.findMany({ where: { isActive: true, ...where }, select, take: 100 }),
    ])

    return rankPlaces([...customers, ...shipTos, ...locations], term).map((place) => ({
      ...place,
      stateName: STATE_NAMES[place.stateCode] ?? null,
    }))
  }

  /**
   * The carriers DIMS can book with, in the order the picker shows them.
   *
   * Everybody may read it — it is two words and an account number, and the
   * picker on the movement screen needs it. Changing it is the desk's.
   */
  @Get('carriers')
  carriers() {
    return this.prisma.logisticsProvider.findMany({
      where: { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, key: true, name: true, accountCode: true },
    })
  }

  /** Every one, active or not, for the screen that edits them. */
  @Get('carriers/all')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  allCarriers() {
    return this.prisma.logisticsProvider.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    })
  }

  /**
   * A new carrier.
   *
   * The key is generated from the name and never shown or edited: it is what
   * a movement stores, and a stored value that follows a display name around
   * is how a two-year-old challan stops saying who carried it.
   */
  @Post('carriers')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async addCarrier(@Body() dto: CarrierDto, @User() actor: CurrentUser) {
    const name = (dto.name ?? '').trim()
    if (!name) throw new DomainError('REQUIRED', 'A logistics provider needs a name.')
    const key = keyForCarrier(name)
    const taken = await this.prisma.logisticsProvider.findUnique({ where: { key } })
    if (taken) {
      throw new DomainError('ALREADY_EXISTS', `${taken.name} is already on the list.`, { key })
    }
    const last = await this.prisma.logisticsProvider.findFirst({ orderBy: { sortOrder: 'desc' } })

    return this.prisma.runInTransaction(async (tx) => {
      const made = await tx.logisticsProvider.create({
        data: {
          key,
          name,
          accountCode: dto.accountCode?.trim() || null,
          sortOrder: (last?.sortOrder ?? -1) + 1,
        },
      })
      await this.audit.record(tx, {
        entityType: 'LogisticsProvider',
        entityId: made.id,
        action: 'CARRIER_ADDED',
        actor,
        detail: { key, name, hasAccountCode: !!made.accountCode },
      })
      return made
    })
  }

  /** The name, the account code, and whether it is still offered. */
  @Patch('carriers/:id')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async updateCarrier(@Param('id') id: string, @Body() dto: CarrierDto, @User() actor: CurrentUser) {
    const before = await this.prisma.logisticsProvider.findUnique({ where: { id } })
    if (!before) throw new DomainError('NOT_FOUND', 'That logistics provider could not be found.')

    const changes: { field: string; from: string | null; to: string | null }[] = []
    const data: Record<string, string | boolean | null> = {}

    const name = dto.name?.trim()
    if (name !== undefined && name !== before.name) {
      if (!name) throw new DomainError('REQUIRED', 'A logistics provider needs a name.')
      data['name'] = name
      changes.push({ field: 'name', from: before.name, to: name })
    }
    if (dto.accountCode !== undefined) {
      const code = dto.accountCode.trim() || null
      if (code !== before.accountCode) {
        data['accountCode'] = code
        changes.push({ field: 'accountCode', from: before.accountCode, to: code })
      }
    }
    if (dto.isActive !== undefined && dto.isActive !== before.isActive) {
      data['isActive'] = dto.isActive
      changes.push({ field: 'isActive', from: String(before.isActive), to: String(dto.isActive) })
    }
    if (!changes.length) return before

    return this.prisma.runInTransaction(async (tx) => {
      const after = await tx.logisticsProvider.update({ where: { id }, data })
      await this.audit.recordChanges(tx, {
        entityType: 'LogisticsProvider',
        entityId: id,
        action: 'CARRIER_CHANGED',
        actor,
        changes,
      })
      return after
    })
  }

  @Get('locations')
  locations() {
    return this.prisma.location.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } })
  }

  /**
   * The demo room's address, registration and contact — what prints as the
   * issuer on every challan and as the pickup contact on every form. It was
   * seeded and then invisible; the person who signs for the box could not find
   * where his own name came from. Master data, so role-guarded and audited.
   */
  @Patch('locations/:id')
  @Roles('SALES_ADMIN', 'SYS_ADMIN')
  async updateLocation(@Param('id') id: string, @Body() dto: UpdateLocationDto, @User() actor: CurrentUser) {
    const before = await this.prisma.location.findUnique({ where: { id } })
    if (!before) throw new DomainError('NOT_FOUND', 'That location could not be found.')

    const fields = [
      'name', 'addressLines', 'city', 'state', 'stateCode', 'pincode', 'gstin',
      'contactName', 'contactPhone', 'contactEmail', 'returnsContactEmail', 'carrierClientCode',
      'challanIssuerName',
      'legalName', 'legalNote', 'phone', 'salesEmail', 'supportPhones', 'website', 'cin', 'drugLicence', 'certification',
    ] as const
    const data: Record<string, string | null> = {}
    const changes: { field: string; from: string | null; to: string | null }[] = []
    for (const field of fields) {
      const next = (dto as Record<string, string | null | undefined>)[field]
      if (next === undefined) continue
      // The screen sends null for a box left empty; `.trim()` on it was a 500.
      const value = (next ?? '').trim() || null
      if (value === (before[field] ?? null)) continue
      if (['name', 'addressLines', 'city', 'state', 'stateCode'].includes(field) && value === null) {
        throw new DomainError('REQUIRED', `${field === 'name' ? 'The office name' : field} cannot be blank on a location.`)
      }
      data[field] = value
      changes.push({ field, from: before[field] ?? null, to: value })
    }
    if (!changes.length) return before

    return this.prisma.runInTransaction(async (tx) => {
      const after = await tx.location.update({ where: { id }, data })
      await this.audit.recordChanges(tx, {
        entityType: 'Location',
        entityId: id,
        action: 'LOCATION_CHANGED',
        actor,
        changes,
      })
      return after
    })
  }

  /** Operational state the chrome shows: the freeze banner and the hold time. */
  @Get('settings')
  async operationalSettings() {
    const freeze = await this.settings.requestsFrozen()
    return {
      requestsFrozen: freeze.frozen,
      requestsFrozenUntil: freeze.until,
      reservationHoldHours: await this.settings.reservationHoldHours(),
      ewayBillThreshold: (await this.settings.ewayBillThreshold()).toString(),
      hiddenScreens: await this.settings.hiddenScreens(),
      // Whether a new request goes through the approval matrix, so the wizard
      // can show its route and a demo past its allowance offers an extension.
      approvalChain: await this.settings.approvalChain(),
    }
  }
}

@Module({ controllers: [ReferenceController] })
export class ReferenceModule {}
